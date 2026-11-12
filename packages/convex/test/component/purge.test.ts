// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076 on the component under convex-test with transaction limits on: the schema holds purgeAt, eventsUntil and
// by_purgeAt and no sessions.by_expiresAt; eventsUntil follows the events that name the session; purgeAt at creation and after each kind of revocation, before and after expiresAt; revoke-all
// and ban leave it; a changed retention rewrites no row; a row is kept one millisecond before its purgeAt and deleted
// at it; no event outlives its session; a deleted row's token matches nothing; two triggers, in one mutation or two,
// and a trigger committed during a run leave one chain; a full batch continues it; an empty table clears the guard; and
// a fixed history gives the same results here as on the in-memory adapter.

import { afterEach, describe, expect, it, vi } from "vitest";
import { flows, type StorageSettings } from "@evo-auth/core/storage";
import { DEFAULT_CLOCK_START, createMemoryAdapter, createMemoryClock, type StorageContractAdapter } from "@evo-auth/core/testing";
import schema from "../../src/component/schema.js";
import { mutationTransaction } from "../../src/component/transaction.js";
import { createComponentAdapter, type ComponentAdapter } from "./harness.js";
import { candidateFor, hashOf, newProfile, randomNonce, randomSessionId, subjectOf } from "./helpers.js";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LIFETIME_SECONDS = 3_600;
const RETENTION_SECONDS = 86_400;
const LIFETIME = LIFETIME_SECONDS * SECOND;
const RETENTION = RETENTION_SECONDS * SECOND;
const SETTINGS: Partial<StorageSettings> = {
  sessionLifetimeSeconds: LIFETIME_SECONDS,
  authEventsRetentionSeconds: RETENTION_SECONDS,
  refreshReuseGraceSeconds: 0,
};

const realSetTimeout = globalThis.setTimeout;
const tick = (): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, 0));

function adapterWithSettings(): ComponentAdapter {
  return createComponentAdapter({ settings: SETTINGS });
}

interface Browser {
  readonly sessionId: string;
  readonly userId: string;
  readonly profile: ReturnType<typeof newProfile>;
  current: { generation: number; nonce: string };
  previous: { generation: number; nonce: string } | null;
}

async function signIn(adapter: StorageContractAdapter, profile = newProfile("purge"), replaced: { sessionId: string; generation: number; nonce: string } | null = null): Promise<Browser> {
  const sessionId = randomSessionId();
  const nonce = randomNonce();
  const result = await adapter.completeSignIn(
    profile,
    await subjectOf(profile),
    "purge-agent",
    replaced === null ? null : { sessionId: replaced.sessionId, candidates: [await candidateFor(replaced.generation, replaced.nonce)] },
    sessionId,
    await hashOf(nonce),
  );
  if (result.outcome !== "signed_in") throw new Error(`sign-in gave ${result.outcome}`);
  return { sessionId, userId: result.userId, profile, current: { generation: 0, nonce }, previous: null };
}

async function rotate(adapter: StorageContractAdapter, browser: Browser): Promise<void> {
  const nonce = randomNonce();
  const result = await adapter.exchangeRefresh(browser.sessionId, [await candidateFor(browser.current.generation, browser.current.nonce)], await hashOf(nonce));
  if (result.outcome !== "rotated") throw new Error(`rotation gave ${result.outcome}`);
  browser.previous = browser.current;
  browser.current = { generation: result.generation, nonce };
}

async function sessions(adapter: StorageContractAdapter): Promise<Any[]> {
  return adapter.transact((tx) => tx.query("sessions", "by_creationTime"));
}

async function rowOf(adapter: StorageContractAdapter, sessionId: string): Promise<Any> {
  return (await sessions(adapter)).find((row) => row.sessionId === sessionId);
}

async function pendingSweeps(adapter: ComponentAdapter) {
  return (await adapter.jobRows()).filter((row) => row.state.kind === "pending" && row.name === "jobs:sweepSessions");
}

async function guards(adapter: ComponentAdapter) {
  return (await adapter.dump("cleanupJobs")).filter((row) => row.key === "sessions_sweep");
}

function expectBroughtForward(row: Any, at: number, reason: string): void {
  expect([row.revokedAt, row.revokeReason, row.purgeAt]).toEqual([at, reason, at + RETENTION]);
}

describe("component schema for the session sweep", () => {
  it("holds purgeAt as a required number and the index by_purgeAt, and no sessions.by_expiresAt", () => {
    const shape = (schema as Any).tables.sessions.export();
    expect(shape.documentType.value.purgeAt).toEqual({ fieldType: { type: "number" }, optional: false });
    expect(shape.documentType.value.eventsUntil).toEqual({ fieldType: { type: "number" }, optional: false });
    const indexes = Object.fromEntries((shape.indexes as { indexDescriptor: string; fields: string[] }[]).map((index) => [index.indexDescriptor, index.fields]));
    expect(indexes.by_purgeAt).toEqual(["purgeAt"]);
    expect(indexes.by_expiresAt).toBeUndefined();
  });
});

describe("component: purgeAt at creation and on revocation", () => {
  it("is expiresAt plus the retention at sign-in", async () => {
    const adapter = adapterWithSettings();
    const start = adapter.clock.now();
    const browser = await signIn(adapter);
    const row = await rowOf(adapter, browser.sessionId);
    expect([row.expiresAt, row.purgeAt]).toEqual([start + LIFETIME, start + LIFETIME + RETENTION]);
  });

  it("has eventsUntil at the sign_in event's expiry, raised to each later event's expiry, and purgeAt never earlier", async () => {
    const adapter = adapterWithSettings();
    const browser = await signIn(adapter);
    const signedIn = await rowOf(adapter, browser.sessionId);
    const signInEvent = (await adapter.dump("authEvents")).find((event) => event.type === "sign_in" && event.sessionId === browser.sessionId) as Any;
    expect(signedIn.eventsUntil).toBe(signInEvent.expiresAt);
    adapter.clock.advance(10 * MINUTE);
    await adapter.revokeSession(browser.sessionId, "admin");
    const revoked = await rowOf(adapter, browser.sessionId);
    const latest = Math.max(...((await adapter.dump("authEvents")) as Any[]).filter((event) => event.sessionId === browser.sessionId).map((event) => event.expiresAt));
    expect([revoked.eventsUntil, revoked.purgeAt]).toEqual([latest, latest]);
  });

  it("is brought forward by sign-out", async () => {
    const adapter = adapterWithSettings();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    expect((await adapter.signOut(browser.sessionId, [await candidateFor(0, browser.current.nonce)])).outcome).toBe("signed_out");
    expectBroughtForward(await rowOf(adapter, browser.sessionId), adapter.clock.now(), "sign_out");
  });

  it("is brought forward by refresh reuse at an exchange, at sign-out and at reverification start", async () => {
    for (const route of ["exchange", "signOut", "reverifyStart"] as const) {
      const adapter = adapterWithSettings();
      const browser = await signIn(adapter);
      await rotate(adapter, browser);
      adapter.clock.advance(10 * MINUTE);
      const old = await candidateFor(0, browser.previous!.nonce);
      const outcome =
        route === "exchange"
          ? await adapter.exchangeRefresh(browser.sessionId, [old], await hashOf(randomNonce()))
          : route === "signOut"
            ? await adapter.signOut(browser.sessionId, [old])
            : await adapter.reverifyStart(browser.sessionId, [old]);
      expect([route, outcome.outcome]).toEqual([route, "reuse"]);
      expectBroughtForward(await rowOf(adapter, browser.sessionId), adapter.clock.now(), "refresh_reuse");
    }
  });

  it("is brought forward for a session replaced at sign-in, and for refresh reuse at sign-in", async () => {
    const adapter = adapterWithSettings();
    const replaced = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    await signIn(adapter, replaced.profile, { sessionId: replaced.sessionId, ...replaced.current });
    expectBroughtForward(await rowOf(adapter, replaced.sessionId), adapter.clock.now(), "replaced");

    const reused = await signIn(adapter);
    await rotate(adapter, reused);
    adapter.clock.advance(10 * MINUTE);
    await signIn(adapter, reused.profile, { sessionId: reused.sessionId, ...reused.previous! });
    expectBroughtForward(await rowOf(adapter, reused.sessionId), adapter.clock.now(), "refresh_reuse");
  });

  it("is brought forward by revokeSession for self, admin and sign_failed before expiresAt; after it nothing is written", async () => {
    for (const reason of ["self", "admin", "sign_failed"] as const) {
      const adapter = adapterWithSettings();
      const before = await signIn(adapter);
      const after = await signIn(adapter);
      const created = await rowOf(adapter, after.sessionId);
      adapter.clock.advance(10 * MINUTE);
      await adapter.revokeSession(before.sessionId, reason);
      expectBroughtForward(await rowOf(adapter, before.sessionId), adapter.clock.now(), reason);
      adapter.clock.advance(LIFETIME);
      const events = (await adapter.dump("authEvents")).length;
      // The session has expired: already_ended, with no flag, no purgeAt change and no event.
      expect(await adapter.revokeSession(after.sessionId, reason)).toEqual({ outcome: "already_ended", userId: after.userId });
      expect(await rowOf(adapter, after.sessionId)).toEqual(created);
      expect((await adapter.dump("authEvents")).length).toBe(events);
    }
  });

  it("is left as created by revoke-all and ban", async () => {
    const adapter = adapterWithSettings();
    const a = await signIn(adapter);
    const b = await signIn(adapter);
    const created = [await rowOf(adapter, a.sessionId), await rowOf(adapter, b.sessionId)];
    adapter.clock.advance(10 * MINUTE);
    await adapter.revokeAllSessions(a.userId);
    await adapter.banUser(b.userId);
    expect([await rowOf(adapter, a.sessionId), await rowOf(adapter, b.sessionId)]).toEqual(created);
  });

  it("comes from the retention the mutation is given; a changed setting rewrites no row", async () => {
    const adapter = adapterWithSettings();
    const old = await signIn(adapter);
    const kept = await rowOf(adapter, old.sessionId);
    adapter.clock.advance(MINUTE);
    const context = await adapter.context();
    const profile = newProfile("changed");
    const sessionId = randomSessionId();
    const longer = 3 * RETENTION_SECONDS;
    await adapter.call(() =>
      adapter.t.mutation(adapter.component.mutations.completeSignIn, {
        ...context,
        settings: { ...context.settings, authEventsRetentionSeconds: longer },
        profile,
        accountSubject: "changed-subject",
        userAgent: "purge-agent",
        replaced: null,
        newSessionId: sessionId,
        newNonceHash: "changed-hash",
      }),
    );
    expect(await rowOf(adapter, old.sessionId)).toEqual(kept);
    const newer = await rowOf(adapter, sessionId);
    expect(newer.purgeAt).toBe(newer.expiresAt + longer * SECOND);
    adapter.clock.set(newer.expiresAt + RETENTION);
    await adapter.sweepSessions();
    expect(await rowOf(adapter, old.sessionId)).toBeUndefined();
    expect(await rowOf(adapter, sessionId)).toBeDefined();
  });
});

describe("component: the session sweep", () => {
  it("keeps a row one millisecond before its purgeAt and deletes it at its purgeAt", async () => {
    const adapter = adapterWithSettings();
    const browser = await signIn(adapter);
    const { purgeAt } = await rowOf(adapter, browser.sessionId);
    adapter.clock.set(purgeAt - 1);
    expect((await adapter.sweepSessions()).deleted).toBe(0);
    expect(await rowOf(adapter, browser.sessionId)).toBeDefined();
    adapter.clock.set(purgeAt);
    expect((await adapter.sweepSessions()).deleted).toBe(1);
    expect(await rowOf(adapter, browser.sessionId)).toBeUndefined();
  });

  it("deletes each session row no earlier than the expiresAt of every event naming it, with both sweeps running", async () => {
    const adapter = adapterWithSettings();
    const browsers = [await signIn(adapter), await signIn(adapter), await signIn(adapter)];
    await rotate(adapter, browsers[0]!);
    adapter.clock.advance(5 * MINUTE);
    await adapter.signOut(browsers[1]!.sessionId, [await candidateFor(0, browsers[1]!.current.nonce)]);
    adapter.clock.advance(5 * MINUTE);
    await adapter.revokeSession(browsers[2]!.sessionId, "admin");
    const named = (await adapter.dump("authEvents")).filter((event) => event.sessionId !== undefined) as Any[];
    expect(named.length).toBeGreaterThanOrEqual(6);

    const deletedAt = new Map<string, number>();
    const ids = browsers.map((browser) => browser.sessionId);
    const end = Math.max(...(await sessions(adapter)).map((row) => row.purgeAt), ...named.map((event) => event.expiresAt)) + MINUTE;
    while (adapter.clock.now() < end) {
      adapter.clock.advance(4 * 3_600_000);
      while ((adapter.jobs.list()[0]?.runAt ?? Number.POSITIVE_INFINITY) <= adapter.clock.now()) await adapter.jobs.runNext();
      const left = new Set((await sessions(adapter)).map((row) => row.sessionId));
      for (const id of ids) if (!left.has(id) && !deletedAt.has(id)) deletedAt.set(id, adapter.clock.now());
    }
    expect(await sessions(adapter)).toEqual([]);
    expect(await adapter.dump("authEvents")).toEqual([]);
    for (const event of named) expect(deletedAt.get(event.sessionId)).toBeGreaterThanOrEqual(event.expiresAt);
  });

  it("gives a deleted row's token nothing to match: no exchange, no sign-out, no reverification start, no revocation at sign-in", async () => {
    const adapter = adapterWithSettings();
    const browser = await signIn(adapter);
    adapter.clock.set((await rowOf(adapter, browser.sessionId)).purgeAt);
    await adapter.sweepSessions();
    expect(await rowOf(adapter, browser.sessionId)).toBeUndefined();
    const events = (await adapter.dump("authEvents")).length;
    const token = await candidateFor(0, browser.current.nonce);
    expect((await adapter.exchangeRefresh(browser.sessionId, [token], await hashOf(randomNonce()))).outcome).toBe("invalid_refresh");
    expect((await adapter.signOut(browser.sessionId, [token])).outcome).toBe("no_match");
    expect((await adapter.reverifyStart(browser.sessionId, [token])).outcome).toBe("refused");
    expect((await adapter.dump("authEvents")).length).toBe(events);
    const next = await signIn(adapter, browser.profile, { sessionId: browser.sessionId, ...browser.current });
    expect((await adapter.dump("authEvents")).filter((event) => event.type === "session_revoked")).toEqual([]);
    expect((await sessions(adapter)).map((row) => row.sessionId)).toEqual([next.sessionId]);
  });
});

describe("component: one session sweep chain", () => {
  it("is left by two triggers in one mutation", async () => {
    const adapter = adapterWithSettings();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < 2; i += 1) {
        const profile = newProfile("same-mutation");
        await flows.completeSignIn(tx, profile, await subjectOf(profile), "purge-agent", null, randomSessionId(), await hashOf(randomNonce()));
      }
    });
    expect((await sessions(adapter)).length).toBe(2);
    const pending = await pendingSweeps(adapter);
    expect(pending.length).toBe(1);
    expect((await guards(adapter)).map((row) => row.jobId)).toEqual([pending[0]?._id]);
  });

  it("is left by two concurrent triggers in two mutations", async () => {
    const adapter = adapterWithSettings();
    await Promise.all([signIn(adapter), signIn(adapter)]);
    const pending = await pendingSweeps(adapter);
    expect(pending.length).toBe(1);
    expect((await guards(adapter)).map((row) => row.jobId)).toEqual([pending[0]?._id]);
  });

  it("is left by a trigger committed while a run is in progress", async () => {
    const adapter = adapterWithSettings();
    await signIn(adapter);
    // Sign-in schedules the rate-limit sweep first; run it, so the earliest held timer is the session sweep's.
    expect((await adapter.jobs.runNext())?.name).toBe("jobs:sweepRateLimits");
    const [first] = await pendingSweeps(adapter);
    const { settings, hooks } = await adapter.context();

    let release: () => void = () => undefined;
    const holding = adapter.inComponent(() => new Promise<null>((resolve) => (release = () => resolve(null))));
    await tick();
    const fired = adapter.fireNextJob();
    expect(fired).not.toBeNull();
    const observed = adapter.inComponent(async (ctx: Any) => ({
      state: (await ctx.db.system.get(first?._id)).state.kind,
      pending: await mutationTransaction(ctx, settings, hooks).jobPending(first?._id as string),
    }));
    const trigger = signIn(adapter);
    await tick();
    release();
    await holding;
    expect(await observed).toEqual({ state: "inProgress", pending: true });
    await trigger;
    await fired?.done;

    expect((await adapter.jobRows()).find((row) => row._id === first?._id)?.state.kind).toBe("success");
    const pending = await pendingSweeps(adapter);
    expect(pending.length).toBe(1);
    expect((await guards(adapter)).map((row) => row.jobId)).toEqual([pending[0]?._id]);
    expect((await sessions(adapter)).length).toBe(2);
  });

  it("continues after a full batch of 1,000, then clears its guard once the table is empty", async () => {
    const adapter = adapterWithSettings();
    const { userId, sessionId } = await signIn(adapter);
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < 1_000; i += 1) {
        await tx.insert("sessions", {
          sessionId: randomSessionId(),
          userId,
          createdAt: now,
          lastActiveAt: now,
          expiresAt: now + LIFETIME,
          purgeAt: now - 1,
          eventsUntil: now - 1,
          userAgent: "purge-agent",
          currentGeneration: 0,
          currentNonceHashes: ["h"],
        });
      }
    });
    adapter.clock.advance(1_000);
    let ran = await adapter.jobs.runNext();
    while (ran?.name !== "jobs:sweepSessions") ran = await adapter.jobs.runNext();
    expect((await sessions(adapter)).map((row) => row.sessionId)).toEqual([sessionId]);
    const [next] = await pendingSweeps(adapter);
    // runAfter(0): due at once, not 600 s on (convex-test may stamp it a millisecond after the run's time).
    expect(next?.scheduledTime).toBeGreaterThanOrEqual(adapter.clock.now());
    expect(next?.scheduledTime).toBeLessThan(adapter.clock.now() + 1_000);
    expect((await guards(adapter)).map((row) => row.jobId)).toEqual([next?._id]);

    adapter.clock.set((await rowOf(adapter, sessionId)).purgeAt);
    while ((await pendingSweeps(adapter)).length > 0) await adapter.jobs.runNext();
    expect(await sessions(adapter)).toEqual([]);
    expect(await guards(adapter)).toEqual([]);
  });
});

describe("component: the same results as the in-memory adapter", () => {
  /** A fixed history; returns each row's purgeAt from the start and the rows left after each sweep. */
  async function history(adapter: StorageContractAdapter): Promise<unknown> {
    const start = adapter.clock.now();
    // A second apart, so no two mutations share a millisecond (convex-test moves a second one on by 1 ms).
    const browsers: Browser[] = [];
    for (let i = 0; i < 4; i += 1) {
      adapter.clock.advance(SECOND);
      browsers.push(await signIn(adapter));
    }
    const [a, b, c, d] = browsers;
    const label = new Map([a, b, c, d].map((browser, i) => [browser!.sessionId, "abcd"[i]]));
    adapter.clock.advance(10 * MINUTE);
    await adapter.signOut(a!.sessionId, [await candidateFor(0, a!.current.nonce)]);
    await adapter.revokeSession(b!.sessionId, "admin");
    adapter.clock.advance(LIFETIME);
    await adapter.revokeSession(c!.sessionId, "self");
    const rows = await sessions(adapter);
    const purgeAt = Object.fromEntries(rows.map((row) => [label.get(row.sessionId), row.purgeAt - start]));
    const sweeps: unknown[] = [];
    for (const at of [...new Set(rows.map((row) => row.purgeAt))].sort((x, y) => x - y)) {
      for (const time of [at - 1, at]) {
        adapter.clock.set(time);
        const result = await adapter.sweepSessions();
        const left = (await sessions(adapter)).map((row) => label.get(row.sessionId)).sort();
        sweeps.push([time - start, result.outcome, result.deleted, result.more, left]);
      }
    }
    return { purgeAt, sweeps };
  }

  it("for sign-ins, a sign-out, revocations before and after expiresAt and sweeps at each purgeAt", async () => {
    const memory = createMemoryAdapter({ clock: createMemoryClock(DEFAULT_CLOCK_START), settings: SETTINGS });
    const expected = await history(memory);
    const actual = await history(adapterWithSettings());
    expect(actual).toEqual(expected);
    expect((expected as { purgeAt: Record<string, number> }).purgeAt).toEqual({
      a: 4 * SECOND + 10 * MINUTE + RETENTION,
      b: 4 * SECOND + 10 * MINUTE + RETENTION,
      c: 3 * SECOND + LIFETIME + RETENTION,
      d: 4 * SECOND + LIFETIME + RETENTION,
    });
  });
});

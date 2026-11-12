// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, the session sweep: a row is kept one millisecond before its purgeAt and deleted at it; rows keep the
// purgeAt they were written with when the setting changes; no auth event outlives the session it names; two triggers,
// in one operation or in two, and a trigger committed while a run is in progress leave one scheduled chain; a full
// batch of 1,000 continues the chain at once; an empty table clears the guard record; and each run asks again for the
// rows due now instead of paging with a cursor.

import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import {
  SESSION_SWEEP_BATCH_SIZE,
  SESSION_SWEEP_GUARD_KEY,
  SESSION_SWEEP_IDLE_DELAY_MS,
  sweepSessions,
} from "../../src/storage/flows/purge.js";
import { createSession } from "../../src/storage/flows/session.js";
import type { IndexRange, Transaction } from "../../src/storage/index.js";
import {
  LIFETIME,
  RETENTION,
  RETENTION_SECONDS,
  SECOND,
  START,
  candidate,
  makeAdapter,
  requireRow,
  rotate,
  row,
  runDueJobs,
  sessionGuards,
  sessionSweepJobs,
  signIn,
  withSettings,
} from "./support.js";

const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Fields of a session row written directly, for the cases that need many rows or exact times. */
function sessionFields(userId: string, now: number, purgeAt: number) {
  return {
    sessionId: newSessionId(),
    userId,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: now + LIFETIME,
    purgeAt,
    eventsUntil: now,
    userAgent: "Purge Browser/1.0",
    currentGeneration: 0,
    currentNonceHashes: ["h"],
  };
}

/** A user and one session made directly with createSession, so the session sweep is the only job pending. */
async function directSession(adapter: ReturnType<typeof makeAdapter>): Promise<{ userId: string; sessionId: string }> {
  const sessionId = newSessionId();
  const userId = await adapter.transact(async (tx) => {
    const id = await tx.insert("users", { displayName: "", avatarUrl: null, createdAt: tx.now(), updatedAt: tx.now(), publicMetadata: {}, privateMetadata: {} });
    await createSession(tx, { sessionId, userId: id, userAgent: "", nonceHash: await nonceHash(newNonce()) });
    return id;
  });
  return { userId, sessionId };
}

describe("the session sweep deletes at purgeAt", () => {
  it("keeps an expired row one millisecond before its purgeAt and deletes it at its purgeAt", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    const { purgeAt, expiresAt } = requireRow(adapter, browser.sessionId);
    adapter.clock.set(purgeAt - 1);
    expect(adapter.clock.now()).toBeGreaterThan(expiresAt);
    expect(await adapter.sweepSessions()).toEqual({ outcome: "swept", deleted: 0, more: false });
    expect(row(adapter, browser.sessionId)).toBeDefined();
    adapter.clock.set(purgeAt);
    expect(await adapter.sweepSessions()).toEqual({ outcome: "swept", deleted: 1, more: false });
    expect(row(adapter, browser.sessionId)).toBeUndefined();
  });

  it("keeps a revoked row one millisecond before its purgeAt and deletes it at its purgeAt", async () => {
    const adapter = makeAdapter();
    const browser = await signIn(adapter);
    adapter.clock.advance(10 * MINUTE);
    await adapter.revokeSession(browser.sessionId, "self");
    const { purgeAt } = requireRow(adapter, browser.sessionId);
    adapter.clock.set(purgeAt - 1);
    await adapter.sweepSessions();
    expect(row(adapter, browser.sessionId)).toBeDefined();
    adapter.clock.set(purgeAt);
    await adapter.sweepSessions();
    expect(row(adapter, browser.sessionId)).toBeUndefined();
  });

  it("sweeps rows written before the setting changed at their own purgeAt, and newer rows at theirs", async () => {
    const adapter = makeAdapter();
    const before = await signIn(adapter);
    adapter.clock.advance(MINUTE);
    const longer = 3 * RETENTION_SECONDS;
    const sessionId = newSessionId();
    await adapter.transact(async (tx) => {
      await createSession(withSettings(tx, { authEventsRetentionSeconds: longer }), {
        sessionId,
        userId: before.userId,
        userAgent: "Purge Browser/1.0",
        nonceHash: await nonceHash(newNonce()),
      });
    });
    const old = requireRow(adapter, before.sessionId);
    const newer = requireRow(adapter, sessionId);
    expect(newer.purgeAt).toBe(newer.expiresAt + longer * SECOND);

    // Past the newer row's expiresAt plus the adapter's own retention, but before its purgeAt.
    adapter.clock.set(newer.expiresAt + RETENTION);
    expect(adapter.clock.now()).toBeGreaterThan(old.purgeAt);
    await adapter.sweepSessions();
    expect(row(adapter, before.sessionId)).toBeUndefined();
    expect(row(adapter, sessionId)).toBeDefined();
    adapter.clock.set(newer.purgeAt);
    await adapter.sweepSessions();
    expect(row(adapter, sessionId)).toBeUndefined();
  });
});

describe("no auth event outlives the session it names", () => {
  it("deletes each session row no earlier than the expiresAt of every event naming it", async () => {
    const adapter = makeAdapter();
    const plain = await signIn(adapter);
    const rotated = await signIn(adapter);
    await rotate(adapter, rotated);
    adapter.clock.advance(5 * MINUTE);
    const signedOut = await signIn(adapter);
    await adapter.signOut(signedOut.sessionId, [await candidate(signedOut.sessionId, signedOut.current)]);
    const reused = await signIn(adapter);
    await rotate(adapter, reused);
    adapter.clock.advance(5 * MINUTE);
    await adapter.exchangeRefresh(reused.sessionId, [await candidate(reused.sessionId, reused.previous!)], await nonceHash(newNonce()));
    const replaced = await signIn(adapter);
    adapter.clock.advance(5 * MINUTE);
    await signIn(adapter, replaced.who, replaced);
    const revoked = await signIn(adapter);
    adapter.clock.advance(LIFETIME / 2);
    await adapter.revokeSession(revoked.sessionId, "admin");

    const named = adapter.dump("authEvents").filter((event) => event.sessionId !== undefined);
    const sessionIds = new Set(adapter.dump("sessions").map((session) => session.sessionId));
    expect(named.length).toBeGreaterThan(10);
    for (const browser of [plain, rotated, signedOut, reused, replaced, revoked]) expect(sessionIds.has(browser.sessionId)).toBe(true);

    // Step past every purgeAt and every event's expiresAt, running the due jobs of both sweeps at each step.
    const deletedAt = new Map<string, number>();
    const end = Math.max(...adapter.dump("sessions").map((session) => session.purgeAt), ...named.map((event) => event.expiresAt)) + HOUR;
    while (adapter.clock.now() < end) {
      adapter.clock.advance(10 * MINUTE);
      await runDueJobs(adapter);
      const left = new Set(adapter.dump("sessions").map((session) => session.sessionId));
      for (const id of sessionIds) if (!left.has(id) && !deletedAt.has(id)) deletedAt.set(id, adapter.clock.now());
    }
    expect(adapter.dump("sessions")).toEqual([]);
    expect(adapter.dump("authEvents")).toEqual([]);
    expect([...deletedAt.keys()].sort()).toEqual([...sessionIds].sort());
    for (const event of named) expect(deletedAt.get(event.sessionId as string)).toBeGreaterThanOrEqual(event.expiresAt);
  });
});

describe("one scheduled chain", () => {
  it("is left by two triggers in one operation", async () => {
    const adapter = makeAdapter();
    await adapter.transact(async (tx) => {
      const userId = await tx.insert("users", { displayName: "", avatarUrl: null, createdAt: START, updatedAt: START, publicMetadata: {}, privateMetadata: {} });
      for (let i = 0; i < 2; i += 1) {
        await createSession(tx, { sessionId: newSessionId(), userId, userAgent: "Purge Browser/1.0", nonceHash: await nonceHash(newNonce()) });
      }
    });
    expect(adapter.dump("sessions").length).toBe(2);
    expect(sessionSweepJobs(adapter).length).toBe(1);
    expect(sessionGuards(adapter).map((guard) => guard.jobId)).toEqual(sessionSweepJobs(adapter).map((pending) => pending.id));
  });

  it("is left by the first trigger on an empty table, and by two triggers in two operations", async () => {
    const adapter = makeAdapter();
    const { userId } = await signIn(adapter);
    expect(sessionSweepJobs(adapter).map((pending) => pending.runAt)).toEqual([START]);
    await adapter.transact((tx) => createSession(tx, { sessionId: newSessionId(), userId, userAgent: "", nonceHash: "h2" }));
    await signIn(adapter);
    expect(sessionSweepJobs(adapter).length).toBe(1);
    expect(sessionGuards(adapter).map((guard) => [guard.key, guard.jobId])).toEqual([[SESSION_SWEEP_GUARD_KEY, sessionSweepJobs(adapter)[0]?.id]]);
  });

  it("is left by a trigger committed while a run is in progress", async () => {
    const adapter = makeAdapter();
    const { userId } = await directSession(adapter);
    const [first] = sessionSweepJobs(adapter);
    expect(adapter.jobs.list().map((pending) => pending.id)).toEqual([first?.id]);
    // The run starts first: the adapter takes its job off the list as it starts. The trigger is queued behind it and
    // commits after the run recorded its successor, which it then finds pending.
    const run = adapter.jobs.runNext();
    const trigger = adapter.transact((tx) => createSession(tx, { sessionId: newSessionId(), userId, userAgent: "", nonceHash: "h2" }));
    expect((await run)?.id).toBe(first?.id);
    await trigger;
    const pending = sessionSweepJobs(adapter);
    expect(pending.length).toBe(1);
    expect(pending[0]?.id).not.toBe(first?.id);
    expect(pending[0]?.runAt).toBe(START + SESSION_SWEEP_IDLE_DELAY_MS);
    expect(sessionGuards(adapter).map((guard) => guard.jobId)).toEqual([pending[0]?.id]);
  });

  it("continues at once after a full batch of 1,000, waits 600 s after a short one, and clears the guard on an empty table", async () => {
    const adapter = makeAdapter();
    const { userId, sessionId } = await directSession(adapter);
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < SESSION_SWEEP_BATCH_SIZE; i += 1) await tx.insert("sessions", sessionFields(userId, now, now - 1));
    });
    expect(SESSION_SWEEP_BATCH_SIZE).toBe(1_000);

    await adapter.jobs.runNext();
    expect(adapter.dump("sessions").map((session) => session.sessionId)).toEqual([sessionId]);
    const [next] = sessionSweepJobs(adapter);
    expect(next?.runAt).toBe(now);
    expect(sessionGuards(adapter).map((guard) => guard.jobId)).toEqual([next?.id]);

    await adapter.jobs.runNext();
    const [idle] = sessionSweepJobs(adapter);
    expect(idle?.runAt).toBe(now + 600_000);
    expect(sessionGuards(adapter).map((guard) => guard.jobId)).toEqual([idle?.id]);

    adapter.clock.set(requireRow(adapter, sessionId).purgeAt);
    while (sessionSweepJobs(adapter).length > 0) await adapter.jobs.runNext();
    expect(adapter.dump("sessions")).toEqual([]);
    expect(sessionGuards(adapter)).toEqual([]);
  });
});

describe("each run asks again for the rows due now", () => {
  it("reads through by_purgeAt with an upper bound of now and never pages with a cursor", async () => {
    const adapter = makeAdapter();
    const { userId } = await signIn(adapter);
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < 3; i += 1) await tx.insert("sessions", sessionFields(userId, now, now));
    });
    const asked: [string, string, IndexRange | undefined][] = [];
    await adapter.transact((tx) => {
      const watched = new Proxy(tx, {
        get(target, prop) {
          if (prop === "query") {
            return (table: string, index: string, range?: IndexRange) => {
              asked.push([table, index, range]);
              return (target.query as (...a: unknown[]) => unknown)(table, index, range);
            };
          }
          const value: unknown = Reflect.get(target, prop, target);
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      }) as Transaction;
      return sweepSessions(watched);
    });
    const sessionQueries = asked.filter(([table]) => table === "sessions");
    expect(sessionQueries).toEqual([
      ["sessions", "by_purgeAt", { lte: now, limit: 1_000 }],
      ["sessions", "by_purgeAt", { limit: 1 }],
    ]);
    expect(asked.every(([, , range]) => range?.after === undefined)).toBe(true);
  });
});

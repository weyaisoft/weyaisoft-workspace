// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// TST-0014: the component cases beyond the storage contract, each on a fresh convex-test deployment with transaction
// limits on. The rollback case runs through the test app, as an app's own mutation would call the component.

import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultStorageSettings } from "@evo-auth/core/testing";
import { mutationTransaction } from "../../src/component/transaction.js";
import { internal } from "./app/_generated/api.js";
import { clearReceived, receivedEvents } from "./bridge.js";
import { createComponentAdapter, type ComponentAdapter } from "./harness.js";
import { candidateFor, hashOf, newProfile, randomNonce, randomSessionId, subjectOf } from "./helpers.js";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  clearReceived();
});

const realSetTimeout = globalThis.setTimeout;
const tick = (): Promise<void> => new Promise((resolve) => realSetTimeout(resolve, 0));

async function signIn(adapter: ComponentAdapter, profile = newProfile(), sessionId = randomSessionId()) {
  const nonce = randomNonce();
  const result = await adapter.completeSignIn(profile, await subjectOf(profile), "component-agent", null, sessionId, await hashOf(nonce));
  if (result.outcome !== "signed_in") throw new Error(`sign-in gave ${result.outcome}`);
  return { sessionId, nonce, userId: result.userId, profile };
}

async function signInArguments(adapter: ComponentAdapter, profile = newProfile()) {
  return {
    ...(await adapter.context()),
    profile,
    accountSubject: await subjectOf(profile),
    userAgent: "component-agent",
    replaced: null,
    newSessionId: randomSessionId(),
    newNonceHash: await hashOf(randomNonce()),
  };
}

async function pendingJobs(adapter: ComponentAdapter, name?: string) {
  return (await adapter.jobRows()).filter((row) => row.state.kind === "pending" && (name === undefined || row.name === name));
}

/** Runs jobs in order until one named `name` has run, and returns that job. */
async function runUntil(adapter: ComponentAdapter, name: string) {
  for (let i = 0; i < 10; i += 1) {
    const job = await adapter.jobs.runNext();
    if (job === null) break;
    if (job.name === name) return job;
  }
  throw new Error(`no ${name} job ran`);
}

async function guard(adapter: ComponentAdapter, key: string) {
  return (await adapter.dump("cleanupJobs")).filter((row) => row.key === key);
}

/** The prototype of the component's transaction, for spying on its methods. */
function transactionPrototype(): Any {
  const fake = { db: {}, scheduler: {}, runMutation: async () => null } as Any;
  return Object.getPrototypeOf(mutationTransaction(fake, defaultStorageSettings(), {}));
}

describe("component: sessions", () => {
  it("refuses a sign-in whose session id already exists, leaving the existing session alone", async () => {
    const adapter = createComponentAdapter();
    const first = await signIn(adapter);
    const before = await adapter.dump("sessions");
    const other = newProfile();
    const again = await adapter.completeSignIn(other, await subjectOf(other), "component-agent", null, first.sessionId, await hashOf(randomNonce()));
    expect(again.outcome).toBe("session_exists");
    expect(await adapter.dump("sessions")).toEqual(before);
    await expect(
      adapter.transact((tx) =>
        tx.insert("sessions", { ...(before[0] as Any), _id: undefined, _creationTime: undefined, userId: "someone-else" }),
      ),
    ).rejects.toThrow(/unique index by_sessionId/);
  });

  it("stamps a session from the settings argument, not from anywhere else", async () => {
    const short = createComponentAdapter({ settings: { sessionLifetimeSeconds: 600 } });
    const long = createComponentAdapter({ settings: { sessionLifetimeSeconds: 7_200 } });
    for (const [adapter, seconds] of [[short, 600], [long, 7_200]] as const) {
      adapter.clock.set(1_800_000_000_000);
      await signIn(adapter);
      const [session] = await adapter.dump("sessions");
      expect(session?.expiresAt).toBe(1_800_000_000_000 + seconds * 1_000);
    }
  });
});

describe("component: hooks", () => {
  it("runs each hook inside the mutation with exactly what core passes, and calls no absent hook", async () => {
    const seen: string[] = [];
    const adapter = createComponentAdapter({
      hooks: {
        onUserCreated: () => {
          seen.push("onUserCreated");
        },
        onSignIn: () => {
          seen.push("onSignIn");
        },
      },
    });
    const who = newProfile();
    const { sessionId, userId } = await signIn(adapter, who);
    expect(seen).toEqual(["onUserCreated", "onSignIn"]);
    const [user] = await adapter.dump("users");
    const events = receivedEvents();
    expect(events.map((event) => event.hook)).toEqual(["onUserCreated", "onSignIn"]);
    const [created, signedIn] = events.map((event) => event.event as Any);
    expect(Object.keys(created).sort()).toEqual(["user"]);
    expect(Object.keys(signedIn).sort()).toEqual(["sessionId", "user"]);
    expect(created.user).toEqual(user);
    expect(signedIn.user).toEqual(user);
    expect(signedIn.sessionId).toBe(sessionId);
    expect(user?._id).toBe(userId);
    // onUserUpdated is absent: a profile change does not call it.
    await adapter.completeSignIn({ ...who, displayName: "Renamed" }, await subjectOf(who), "component-agent", null, randomSessionId(), await hashOf(randomNonce()));
    expect(receivedEvents().map((event) => event.hook)).toEqual(["onUserCreated", "onSignIn", "onSignIn"]);
  });

  it("rolls back the component's writes and the calling app mutation's own write when a hook throws", async () => {
    const boom = new Error("the app's onSignIn refuses this sign-in");
    const adapter = createComponentAdapter({
      hooks: {
        onUserCreated: () => undefined,
        onSignIn: () => {
          throw boom;
        },
      },
    });
    const args = await signInArguments(adapter);
    await expect(adapter.call(() => adapter.t.mutation(internal.flows.signInAfterAppWrite, { entry: "app write", signIn: args }))).rejects.toBe(boom);
    expect(receivedEvents().map((event) => event.hook)).toEqual(["onUserCreated", "onSignIn"]);
    expect(await adapter.t.run((ctx: Any) => ctx.db.query("appLog").collect())).toEqual([]);
    expect(await adapter.t.run((ctx: Any) => ctx.db.query("hookLog").collect())).toEqual([]);
    for (const table of ["users", "accounts", "sessions", "authEvents", "rateLimits", "cleanupJobs"] as const) {
      expect(await adapter.dump(table), table).toEqual([]);
    }
    expect(await adapter.jobRows()).toEqual([]);
  });

  it("commits the app's write, the hooks' writes and the component's writes together when no hook throws", async () => {
    const adapter = createComponentAdapter({ hooks: { onUserCreated: () => undefined, onSignIn: () => undefined } });
    const args = await signInArguments(adapter);
    const result = await adapter.call(() => adapter.t.mutation(internal.flows.signInAfterAppWrite, { entry: "app write", signIn: args }));
    expect(result.outcome).toBe("signed_in");
    expect((await adapter.t.run((ctx: Any) => ctx.db.query("appLog").collect())).map((row: Any) => row.entry)).toEqual(["app write"]);
    expect((await adapter.t.run((ctx: Any) => ctx.db.query("hookLog").collect())).map((row: Any) => row.hook)).toEqual(["onUserCreated", "onSignIn"]);
    expect((await adapter.dump("users")).length).toBe(1);
  });
});

describe("component: sweep chains", () => {
  it("leaves one scheduled rate-limit sweep after two concurrent triggers", async () => {
    const adapter = createComponentAdapter();
    const [a, b] = await Promise.all([adapter.hitRateLimit("first:key", 5, 60), adapter.hitRateLimit("second:key", 5, 60)]);
    expect([a.outcome, b.outcome]).toEqual(["allowed", "allowed"]);
    const pending = await pendingJobs(adapter, "jobs:sweepRateLimits");
    expect(pending.length).toBe(1);
    expect((await guard(adapter, "ratelimit_sweep")).map((row) => row.jobId)).toEqual([pending[0]?._id]);
  });

  it("leaves one scheduled auth event sweep after two concurrent triggers", async () => {
    const adapter = createComponentAdapter();
    await Promise.all([adapter.recordEvent({ type: "redirect_fallback" }), adapter.recordEvent({ type: "redirect_fallback" })]);
    const pending = await pendingJobs(adapter, "jobs:sweepAuthEvents");
    expect(pending.length).toBe(1);
    expect((await guard(adapter, "authevents_sweep")).map((row) => row.jobId)).toEqual([pending[0]?._id]);
  });

  it("leaves one chain when a trigger commits while a sweep run is in progress", async () => {
    const adapter = createComponentAdapter();
    await adapter.hitRateLimit("first:key", 5, 60);
    const [first] = await pendingJobs(adapter, "jobs:sweepRateLimits");
    const { settings, hooks } = await adapter.context();

    // Hold the deployment's one transaction slot, so the run's start, the observation and the trigger queue in order.
    let release: () => void = () => undefined;
    const holding = adapter.inComponent(() => new Promise<null>((resolve) => (release = () => resolve(null))));
    await tick();
    const fired = adapter.fireNextJob();
    expect(fired).not.toBeNull();
    const observed = adapter.inComponent(async (ctx: Any) => ({
      state: (await ctx.db.system.get(first?._id)).state.kind,
      pending: await mutationTransaction(ctx, settings, hooks).jobPending(first?._id as string),
    }));
    const trigger = adapter.hitRateLimit("second:key", 5, 60);
    await tick();
    release();
    await holding;
    expect(await observed).toEqual({ state: "inProgress", pending: true });
    expect((await trigger).outcome).toBe("allowed");
    await fired?.done;

    const rows = await adapter.jobRows();
    expect(rows.find((row) => row._id === first?._id)?.state.kind).toBe("success");
    const pending = await pendingJobs(adapter, "jobs:sweepRateLimits");
    expect(pending.length).toBe(1);
    expect((await guard(adapter, "ratelimit_sweep")).map((row) => row.jobId)).toEqual([pending[0]?._id]);
    expect((await adapter.dump("rateLimits")).map((row) => row.key).sort()).toEqual(["first:key", "second:key"]);
  });

  it("continues a rate-limit sweep chain after a full batch, then ends it", async () => {
    const adapter = createComponentAdapter();
    await adapter.hitRateLimit("trigger:key", 5, 60);
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < 1_000; i += 1) await tx.insert("rateLimits", { key: `old:${i}`, windowStart: now - 120_000, count: 1, expiresAt: now - 60_000 });
    });
    adapter.clock.advance(61_000);
    const first = await adapter.jobs.runNext();
    expect(first?.name).toBe("jobs:sweepRateLimits");
    expect((await adapter.dump("rateLimits")).length).toBe(1);
    const [next] = await pendingJobs(adapter, "jobs:sweepRateLimits");
    expect(next?.scheduledTime).toBe(adapter.clock.now());
    expect((await guard(adapter, "ratelimit_sweep")).map((row) => row.jobId)).toEqual([next?._id]);
    adapter.clock.advance(1_000);
    expect((await adapter.jobs.runNext())?.id).toBe(next?._id);
    expect(await adapter.dump("rateLimits")).toEqual([]);
    expect(await pendingJobs(adapter)).toEqual([]);
    expect(await guard(adapter, "ratelimit_sweep")).toEqual([]);
  });

  it("continues an account cleanup chain after a full batch, then anonymises the user, clearing its passkey user handle", async () => {
    const adapter = createComponentAdapter();
    const { userId } = await signIn(adapter);
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      // As a passkey sign-up leaves the user (TST-0201).
      await tx.patch("users", userId, { passkeyUserHandle: "AAAAAAAAAAAAAAAAAAAAAA" });
      for (let i = 0; i < 1_000; i += 1) {
        await tx.insert("sessions", {
          sessionId: randomSessionId(),
          userId,
          createdAt: now,
          lastActiveAt: now,
          expiresAt: now + 60_000,
          purgeAt: now + 120_000,
          eventsUntil: now,
          userAgent: "component-agent",
          currentGeneration: 0,
          currentNonceHashes: ["h"],
        });
      }
    });
    adapter.clock.advance(1_000);
    expect((await adapter.deleteUserStart(userId)).outcome).toBe("started");
    adapter.clock.advance(1_000);
    await runUntil(adapter, "jobs:cleanupBatch");
    expect((await adapter.dump("sessions")).length).toBe(1);
    const [next] = await pendingJobs(adapter, "jobs:cleanupBatch");
    expect(next?.args[0]?.userId).toBe(userId);
    adapter.clock.advance(1_000);
    expect((await runUntil(adapter, "jobs:cleanupBatch")).id).toBe(next?._id);
    expect(await adapter.dump("sessions")).toEqual([]);
    expect(await adapter.dump("accounts")).toEqual([]);
    expect((await adapter.dump("authEvents")).filter((row) => row.userId === userId)).toEqual([]);
    expect(await pendingJobs(adapter, "jobs:cleanupBatch")).toEqual([]);
    const user = await adapter.getUser(userId);
    expect([user?.displayName, user?.avatarUrl, user?.publicMetadata, typeof user?.deletedAt]).toEqual(["", null, {}, "number"]);
    const [row] = await adapter.dump("users");
    expect([row?._id, "passkeyUserHandle" in (row ?? {})]).toEqual([userId, false]);
  });

  it("keeps one rate-limit row for two concurrent first hits on one key", async () => {
    const adapter = createComponentAdapter();
    const results = await Promise.all([adapter.hitRateLimit("shared:key", 5, 60), adapter.hitRateLimit("shared:key", 5, 60)]);
    expect(results.map((result) => (result.outcome === "allowed" ? result.count : null)).sort()).toEqual([1, 2]);
    const rows = await adapter.dump("rateLimits");
    expect(rows.map((row) => [row.key, row.count])).toEqual([["shared:key", 2]]);
  });
});

describe("component: recordEvent", () => {
  it("records the redirect_fallback event through core's flow, with expiresAt and the event sweep's guard", async () => {
    const adapter = createComponentAdapter({ settings: { authEventsRetentionSeconds: 86_400 } });
    const at = adapter.clock.now();
    expect(await adapter.recordEvent({ type: "redirect_fallback" })).toEqual({ outcome: "recorded" });
    const rows = await adapter.dump("authEvents");
    expect(rows.map(({ _id, _creationTime, ...fields }) => fields)).toEqual([{ type: "redirect_fallback", at, expiresAt: at + 86_400_000 }]);
    const pending = await pendingJobs(adapter, "jobs:sweepAuthEvents");
    expect(pending.length).toBe(1);
    expect((await guard(adapter, "authevents_sweep")).map((row) => row.jobId)).toEqual([pending[0]?._id]);
  });
});

describe("component: jobs", () => {
  it("reads a job it scheduled, in the same mutation and a later one, as pending until it has run", async () => {
    const adapter = createComponentAdapter();
    const id = await adapter.transact(async (tx) => {
      const scheduled = await tx.schedule(0, { operation: "sweepAuthEvents" });
      expect(await tx.jobPending(scheduled)).toBe(true);
      return scheduled;
    });
    expect((await adapter.jobRows()).map((row) => [row._id, row.state.kind])).toEqual([[id, "pending"]]);
    expect(await adapter.transact((tx) => tx.jobPending(id))).toBe(true);
    await adapter.jobs.runNext();
    expect((await adapter.jobRows()).find((row) => row._id === id)?.state.kind).toBe("success");
    expect(await adapter.transact((tx) => tx.jobPending(id))).toBe(false);
  });

  it("reads a failed, a cancelled and a missing job as not pending", async () => {
    const adapter = createComponentAdapter();
    const { userId } = await signIn(adapter);
    // cleanupBatch refuses a user not marked deleted, so this job fails.
    const failing = await adapter.transact((tx) => tx.schedule(0, { operation: "cleanupBatch", userId }));
    const cancelled = await adapter.transact((tx) => tx.schedule(60_000, { operation: "sweepRateLimits" }));
    await adapter.inComponent(async (ctx: Any) => ctx.scheduler.cancel(cancelled));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Only the jobs already due: a sweep with rows left schedules its successor ten minutes on.
    while ((adapter.jobs.list()[0]?.runAt ?? Number.POSITIVE_INFINITY) <= adapter.clock.now()) await adapter.jobs.runNext();
    errors.mockRestore();
    const states = Object.fromEntries((await adapter.jobRows()).map((row) => [row._id, row.state.kind]));
    expect([states[failing], states[cancelled]]).toEqual(["failed", "canceled"]);
    const [user] = await adapter.dump("users");
    const missing = `${"0".repeat(10)}_scheduled_functions`;
    const answers = await adapter.transact(async (tx) => [
      await tx.jobPending(failing),
      await tx.jobPending(cancelled),
      await tx.jobPending(missing),
      await tx.jobPending(user?._id as string),
      await tx.jobPending("not an id"),
    ]);
    expect(answers).toEqual([false, false, false, false, false]);
  });

  it("refuses a job outside its table and returns the scheduled function's id", async () => {
    const adapter = createComponentAdapter();
    await expect(adapter.transact((tx) => tx.schedule(0, { operation: "deleteEverything" } as Any))).rejects.toThrow("schedule: unknown job");
    const id = await adapter.transact((tx) => tx.schedule(0, { operation: "sweepRateLimits" }));
    const [row] = await adapter.jobRows();
    expect([row?._id, row?.name]).toEqual([id, "jobs:sweepRateLimits"]);
    expect(row?.args[0]).toEqual(await adapter.context());
  });

  it("never asks about the job that is running", async () => {
    const adapter = createComponentAdapter();
    const asked: string[] = [];
    const proto = transactionPrototype();
    const original = proto.jobPending;
    vi.spyOn(proto, "jobPending").mockImplementation(function (this: unknown, jobId: unknown) {
      asked.push(jobId as string);
      return original.call(this, jobId);
    });
    const { userId } = await signIn(adapter);
    await adapter.hitRateLimit("some:key", 5, 60);
    await adapter.deleteUserStart(userId);
    const running: string[] = [];
    for (let i = 0; i < 6 && (await pendingJobs(adapter)).length > 0; i += 1) {
      const before = asked.length;
      const job = await adapter.jobs.runNext();
      running.push(job?.name as string);
      expect(asked.slice(before)).not.toContain(job?.id);
    }
    expect(new Set(running)).toEqual(new Set(["jobs:sweepRateLimits", "jobs:sweepAuthEvents", "jobs:sweepSessions", "jobs:cleanupBatch"]));
    expect(asked.length).toBeGreaterThan(0);
  });
});

describe("component: ids", () => {
  it("answers an id of another table as a missing row and never reads it", async () => {
    const adapter = createComponentAdapter();
    const { userId } = await signIn(adapter);
    const [session] = await adapter.dump("sessions");
    const [account] = await adapter.dump("accounts");
    const foreign = session?._id as string;
    const before = await Promise.all((["users", "sessions", "accounts", "authEvents"] as const).map((table) => adapter.dump(table)));

    expect(await adapter.getUser(foreign)).toBeNull();
    expect((await adapter.banUser(foreign)).outcome).toBe("not_found");
    expect((await adapter.unbanUser(account?._id as string)).outcome).toBe("not_found");
    expect((await adapter.revokeAllSessions(foreign)).outcome).toBe("not_found");
    expect((await adapter.deleteUserStart(foreign)).outcome).toBe("not_found");
    expect((await adapter.setPublicMetadata(foreign, { plan: "pro" })).outcome).toBe("not_found");
    expect((await adapter.setPrivateMetadata(account?._id as string, { note: "x" })).outcome).toBe("not_found");
    expect(await adapter.cleanupBatch(foreign)).toEqual({ outcome: "done", deleted: 0 });
    const after = await Promise.all((["users", "sessions", "accounts", "authEvents"] as const).map((table) => adapter.dump(table)));
    expect(after).toEqual(before);

    const asCursor = (id: string) => `users.${btoa(id).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
    await expect(adapter.listUsers(asCursor(foreign), 10)).rejects.toThrow(/listUsers: cursor must be the nextCursor of an earlier page/);
    const page = await adapter.listUsers(null, 10);
    expect(page.users.map((user) => user._id)).toEqual([userId]);

    await expect(adapter.transact((tx) => tx.get("users", foreign))).resolves.toBeNull();
    await expect(adapter.transact((tx) => tx.patch("users", foreign, { displayName: "x" }))).rejects.toThrow("patch: no users row has that id");
    await expect(adapter.transact((tx) => tx.delete("users", foreign))).rejects.toThrow("delete: no users row has that id");
    await expect(adapter.transact((tx) => tx.query("users", "by_creationTime", { after: foreign }))).rejects.toThrow("the cursor row is not in the range");
  });
});

describe("component: validators", () => {
  async function refusedWithNothingWritten(adapter: ComponentAdapter, call: () => Promise<unknown>): Promise<void> {
    const before = await Promise.all((["users", "sessions", "accounts", "authEvents", "rateLimits"] as const).map((table) => adapter.dump(table)));
    await expect(adapter.call(call)).rejects.toThrow(/Validator error|Unexpected field|ArgumentValidationError/i);
    const after = await Promise.all((["users", "sessions", "accounts", "authEvents", "rateLimits"] as const).map((table) => adapter.dump(table)));
    expect(after).toEqual(before);
  }

  it("refuses an argument with an extra field, at the top level and inside each argument object", async () => {
    const adapter = createComponentAdapter({ hooks: { onSignIn: () => undefined } });
    const { userId, sessionId, nonce } = await signIn(adapter);
    const context = await adapter.context();
    const { component, t } = adapter;
    const signInArgs = await signInArguments(adapter);
    const candidate = { generation: 0, nonceHash: await hashOf(nonce) };
    const cases: [string, () => Promise<unknown>][] = [
      ["top level", () => t.mutation(component.mutations.banUser, { ...context, userId, extra: "x" })],
      ["settings", () => t.mutation(component.mutations.banUser, { ...context, settings: { ...context.settings, extra: 1 }, userId })],
      ["rate-limit setting", () => t.mutation(component.mutations.banUser, { ...context, settings: { ...context.settings, signInAccountLimit: { limit: 1, windowSeconds: 1, extra: 1 } }, userId })],
      ["hooks", () => t.mutation(component.mutations.banUser, { ...context, hooks: { ...context.hooks, onBan: "function://;hooks:onSignIn" }, userId })],
      ["profile", () => t.mutation(component.mutations.completeSignIn, { ...signInArgs, profile: { ...signInArgs.profile, loginLower: "a" } })],
      ["replaced session", () => t.mutation(component.mutations.completeSignIn, { ...signInArgs, replaced: { sessionId, candidates: [candidate], extra: 1 } })],
      ["candidate", () => t.mutation(component.mutations.exchangeRefresh, { ...context, sessionId, candidates: [{ ...candidate, token: "x" }], newNonceHash: candidate.nonceHash })],
      ["provider account", () => t.mutation(component.mutations.reverify, { ...context, sessionId, account: { provider: "github", providerUserId: "1", login: "x" } })],
      ["query", () => t.query(component.queries.getUser, { userId, extra: 1 })],
      ["internal job", () => t.mutation(component.jobs.sweepRateLimits, { ...context, extra: 1 })],
      ["a bad reason", () => t.mutation(component.mutations.revokeSession, { ...context, sessionId, reason: "because" })],
      ["another event type", () => t.mutation(component.mutations.recordEvent, { ...context, event: { type: "sign_in" } })],
      ["an event with a user id", () => t.mutation(component.mutations.recordEvent, { ...context, event: { type: "redirect_fallback", userId } })],
      ["an event with an extra field", () => t.mutation(component.mutations.recordEvent, { ...context, event: { type: "redirect_fallback", note: "x" } })],
      ["an event at the top level", () => t.mutation(component.mutations.recordEvent, { ...context, type: "redirect_fallback" })],
    ];
    for (const [, call] of cases) await refusedWithNothingWritten(adapter, call);
  });
});

describe("component: same results as the in-memory adapter", () => {
  it("gives the same outcomes and tables for one script, and stores and sends no raw nonce", async () => {
    const { createMemoryAdapter } = await import("@evo-auth/core/testing");
    const settings = { refreshReuseGraceSeconds: 30 };
    const component = createComponentAdapter({ settings, hooks: { onUserCreated: () => undefined, onSignIn: () => undefined, onUserDeleted: () => undefined, onUserUpdated: () => undefined } });
    const memory = createMemoryAdapter({ settings, hooks: { onUserCreated: () => undefined, onSignIn: () => undefined, onUserDeleted: () => undefined, onUserUpdated: () => undefined } });
    const fixed = {
      p: newProfile("alice"),
      q: newProfile("bob"),
      sessions: Array.from({ length: 6 }, () => randomSessionId()),
      nonces: Array.from({ length: 10 }, () => randomNonce()),
    };

    async function script(adapter: Any) {
      const out: unknown[] = [];
      const step = async (value: Promise<unknown>) => {
        out.push(await value);
        adapter.clock.advance(1_000);
      };
      const [s1, s2, s3, s4, s5] = fixed.sessions as [string, string, string, string, string];
      const n = fixed.nonces;
      const hash = (i: number) => hashOf(n[i] as string);
      const cand = (generation: number, i: number) => candidateFor(generation, n[i] as string);
      adapter.clock.set(1_800_000_000_000);
      const first = await adapter.completeSignIn(fixed.p, await subjectOf(fixed.p), "agent", null, s1, await hash(0));
      out.push(first);
      adapter.clock.advance(1_000);
      const userId = first.userId;
      await step(adapter.exchangeRefresh(s1, [await cand(0, 0)], await hash(1)));
      adapter.clock.advance(31_000);
      await step(adapter.exchangeRefresh(s1, [await cand(0, 0)], await hash(2)));
      await step(adapter.checkSession(s1));
      await step(adapter.completeSignIn(fixed.p, await subjectOf(fixed.p), "agent", null, s2, await hash(3)));
      await step(adapter.reverifyStart(s2, [await cand(0, 3)]));
      await step(adapter.reverify(s2, { provider: fixed.p.provider, providerUserId: fixed.p.providerUserId }));
      await step(adapter.getSelf(s2));
      await step(adapter.listSessions(s2));
      await step(adapter.setPublicMetadata(userId, { plan: "pro", seats: [1, 2] }));
      await step(adapter.setPrivateMetadata(userId, { note: "kept server side" }));
      for (let i = 0; i < 3; i += 1) await step(adapter.hitRateLimit("script:key", 2, 60));
      await step(adapter.hitRateLimit("script:key", 2, 60, true));
      await step(adapter.revokeSession(s2, "admin"));
      await step(adapter.revokeSession(s2, "admin"));
      await step(adapter.completeSignIn(fixed.p, await subjectOf(fixed.p), "agent", null, s3, await hash(4)));
      await step(adapter.completeSignIn(fixed.p, await subjectOf(fixed.p), "agent", { sessionId: s3, candidates: [await cand(0, 4)] }, s4, await hash(5)));
      await step(adapter.signOut(s4, [await cand(0, 5)]));
      const second = await adapter.completeSignIn(fixed.q, await subjectOf(fixed.q), "agent", null, s5, await hash(6));
      out.push(second);
      adapter.clock.advance(1_000);
      await step(adapter.banUser(second.userId));
      await step(adapter.unbanUser(second.userId));
      await step(adapter.revokeAllSessions(userId));
      const page = await adapter.listUsers(null, 1);
      out.push(page);
      await step(adapter.listUsers(page.nextCursor, 1));
      await step(adapter.deleteUserStart(second.userId));
      while (adapter.jobs.list().length > 0 && (adapter.jobs.list()[0] as Any).runAt <= adapter.clock.now()) {
        const job = await adapter.jobs.runNext();
        out.push({ ran: job.job?.operation ?? job.name });
        adapter.clock.advance(1_000);
      }
      await step(adapter.getUser(second.userId));
      const tables: Record<string, unknown> = {};
      for (const table of ["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents"] as const) {
        tables[table] = await adapter.transact((tx: Any) => tx.query(table, "by_creationTime"));
      }
      return { out, tables };
    }

    const fromMemory = await script(memory);
    const fromComponent = await script(component);

    // Ids differ between adapters: name each by its table and order of first appearance, and drop _creationTime,
    // which Convex spaces by a thousandth of a millisecond within one mutation.
    function normalise(value: { out: unknown[]; tables: Record<string, unknown> }): unknown {
      const names = new Map<string, string>();
      const counts: Record<string, number> = {};
      const jobNames = (name: string) => name.replace(/^jobs:/, "");
      for (const [table, rows] of Object.entries(value.tables)) {
        for (const row of rows as Any[]) {
          counts[table] = (counts[table] ?? 0) + 1;
          names.set(row._id, `${table}#${counts[table]}`);
        }
      }
      let jobs = 0;
      const walk = (inner: unknown, key?: string): unknown => {
        if (typeof inner === "string") {
          if (names.has(inner)) return names.get(inner);
          if (key === "jobId") return `job#${(jobs += 1)}`;
          if (key === "nextCursor" && inner.startsWith("users.")) {
            const id = atob(inner.slice(6).replace(/-/g, "+").replace(/_/g, "/"));
            return `cursor(${names.get(id) ?? "unknown"})`;
          }
          if (key === "ran") return jobNames(inner);
          return inner;
        }
        if (Array.isArray(inner)) return inner.map((item) => walk(item));
        if (inner !== null && typeof inner === "object") {
          return Object.fromEntries(
            Object.entries(inner)
              .filter(([k]) => k !== "_creationTime")
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, v]) => [k, walk(v, k)]),
          );
        }
        return inner;
      };
      return walk(value);
    }
    const ran = (fromMemory.out as Any[]).filter((entry) => entry?.ran !== undefined).map((entry) => entry.ran);
    expect(ran).toContain("cleanupBatch");
    expect((fromMemory.tables.users as unknown[]).length).toBe(2);
    expect(normalise(fromComponent)).toEqual(normalise(fromMemory));

    const stored = JSON.stringify(fromComponent.tables);
    const sent = JSON.stringify(component.sentArguments);
    for (const nonce of fixed.nonces) {
      expect(stored).not.toContain(nonce);
      expect(sent).not.toContain(nonce);
    }
  });
});

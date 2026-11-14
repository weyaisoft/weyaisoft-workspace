// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0023 REQ-0034 REQ-0035 REQ-0076 TST-0009 TST-0046
// TST-0009 and the deletion half of TST-0046: deleteUserStart ends access with its first write, records its events
// and calls the hook in the same operation and deletes nothing; cleanupBatch then removes the user's sessions, accounts
// and auth events in runs of at most 1,000 deletes, reading no more of those rows than it deletes, and anonymises the
// user row last. It never touches a row of a user who has not been deleted.

import { describe, expect, it } from "vitest";
import { flows, type UserDoc } from "../../src/storage/index.js";
import type { MemoryAdapter } from "../../src/testing/index.js";
import {
  addAccount,
  addEvent,
  addSessions,
  addUser,
  batchCounts,
  cleanupJobs,
  counted,
  countedFailure,
  createFixture,
  liveSessions,
  rowsOf,
  snapshot,
  userRow,
  writesTo,
  type Call,
} from "./support.js";

const BATCH = 1000;

/** A user with the given numbers of sessions and accounts, and a bystander with sessions, an account and events. */
async function seed(adapter: MemoryAdapter, sessions: number, accounts: number): Promise<{ userId: string; otherId: string }> {
  const userId = await addUser(adapter);
  const otherId = await addUser(adapter, { displayName: "Bystander" });
  await addSessions(adapter, userId, sessions);
  for (let i = 0; i < accounts; i += 1) await addAccount(adapter, userId);
  await addSessions(adapter, otherId, 3);
  await addAccount(adapter, otherId);
  await addEvent(adapter, otherId);
  await addEvent(adapter, otherId);
  await adapter.revokeSession(adapter.dump("sessions").find((session) => session.userId === otherId)!.sessionId, "self");
  return { userId, otherId };
}

/** Every row carrying the bystander's id, and their user row, as JSON. */
function bystander(adapter: MemoryAdapter, otherId: string): string {
  return JSON.stringify([rowsOf(adapter, otherId), userRow(adapter, otherId)]);
}

/** Runs pending jobs from the adapter's job list until no cleanupBatch job is left, and counts the cleanup runs. */
async function drainCleanup(adapter: MemoryAdapter, userId: string): Promise<number> {
  let runs = 0;
  for (let guard = 0; guard < 100 && cleanupJobs(adapter).length > 0; guard += 1) {
    // The job list never holds more than one cleanup chain for the user.
    expect(cleanupJobs(adapter)).toHaveLength(1);
    const ran = await adapter.jobs.runNext();
    if (ran?.job.operation === "cleanupBatch") {
      expect(ran.job.userId).toBe(userId);
      runs += 1;
    }
  }
  expect(cleanupJobs(adapter)).toEqual([]);
  return runs;
}

function expectAnonymised(user: UserDoc, before: UserDoc): void {
  expect(user._id).toBe(before._id);
  expect(user.createdAt).toBe(before.createdAt);
  expect(user.deletedAt).toBe(before.deletedAt);
  expect(user.displayName).toBe("");
  expect(user.avatarUrl).toBeNull();
  expect(user.publicMetadata).toEqual({});
  expect(user.privateMetadata).toEqual({});
}

describe("deleteUserStart", () => {
  it("ends access with its first write, records both events, runs the hook once, schedules one cleanup and deletes nothing", async () => {
    const seen: UserDoc[] = [];
    const adapter = createFixture({ hooks: { onUserDeleted: ({ user }) => void seen.push(user) } });
    const { userId } = await seed(adapter, 50, 2);
    adapter.clock.advance(1000);
    expect(liveSessions(adapter, userId)).toHaveLength(50);
    const eventsBefore = adapter.dump("authEvents").length;

    const { result, calls } = await counted(adapter, (tx) => flows.deleteUserStart(tx, userId));

    expect(result).toEqual({ outcome: "started" });
    const now = adapter.clock.now();
    expect(userRow(adapter, userId).deletedAt).toBe(now);
    expect(liveSessions(adapter, userId)).toEqual([]);
    const ids = rowsOf(adapter, userId).sessions.map((session) => session.sessionId);
    for (const sessionId of [ids[0]!, ids[25]!, ids[49]!]) expect(await adapter.checkSession(sessionId)).toMatchObject({ outcome: "not_live" });

    // The events are written in this same operation, ids and reason only.
    expect(writesTo(calls, "authEvents")).toEqual([
      { kind: "insert", table: "authEvents" },
      { kind: "insert", table: "authEvents" },
    ]);
    const added = adapter.dump("authEvents").slice(eventsBefore);
    expect(added.map(({ type, userId: id, sessionId, reason, at }) => ({ type, userId: id, sessionId, reason, at }))).toEqual([
      { type: "user_deleted", userId, sessionId: undefined, reason: undefined, at: now },
      { type: "session_revoked", userId, sessionId: undefined, reason: "delete", at: now },
    ]);

    // The hook ran once with the user row as it now is.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(userRow(adapter, userId));

    // One cleanup job for this user, due at once; nothing deleted yet.
    expect(cleanupJobs(adapter)).toEqual([{ runAt: now, userId }]);
    expect(calls.filter((call) => call.kind === "delete")).toEqual([]);
    expect(rowsOf(adapter, userId).sessions).toHaveLength(50);
    expect(rowsOf(adapter, userId).accounts).toHaveLength(2);
    // The flag is the operation's first write.
    expect(calls.find((call) => call.kind === "insert" || call.kind === "patch" || call.kind === "delete" || call.kind === "schedule")).toEqual({
      kind: "patch",
      table: "users",
    });
  });

  it("leaves no flag, no event and no job when the hook throws", async () => {
    const failure = new Error("hook failed");
    const adapter = createFixture({
      hooks: {
        onUserDeleted: () => {
          throw failure;
        },
      },
    });
    const { userId } = await seed(adapter, 4, 1);
    const before = snapshot(adapter);
    await expect(adapter.deleteUserStart(userId)).rejects.toBe(failure);
    expect(snapshot(adapter)).toBe(before);
    expect(userRow(adapter, userId).deletedAt).toBeUndefined();
    expect(cleanupJobs(adapter)).toEqual([]);
    expect(liveSessions(adapter, userId)).toHaveLength(4);
  });

  it("answers already_deleted to a second call and schedules nothing", async () => {
    let calls = 0;
    const adapter = createFixture({ hooks: { onUserDeleted: () => void (calls += 1) } });
    const { userId } = await seed(adapter, 2, 1);
    await adapter.deleteUserStart(userId);
    adapter.clock.advance(1000);
    const before = snapshot(adapter);
    expect(await adapter.deleteUserStart(userId)).toEqual({ outcome: "already_deleted" });
    expect(snapshot(adapter)).toBe(before);
    expect(cleanupJobs(adapter)).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it("answers not_found for an unknown user and writes nothing", async () => {
    const adapter = createFixture();
    await seed(adapter, 1, 1);
    const before = snapshot(adapter);
    expect(await adapter.deleteUserStart("users:999")).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  it("refuses a bad user id with a TypeError before any read", async () => {
    const adapter = createFixture();
    for (const bad of ["", undefined, null, 3]) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.deleteUserStart(tx, bad as string));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("userId");
      expect(calls).toEqual([]);
    }
  });
});

describe("cleanupBatch", () => {
  it("removes every session, account and auth event of a user with 50 sessions through the job list, and anonymises the user row", async () => {
    let hookRuns = 0;
    const adapter = createFixture({ hooks: { onUserDeleted: () => void (hookRuns += 1) } });
    const { userId, otherId } = await seed(adapter, 50, 2);
    const other = bystander(adapter, otherId);

    await adapter.deleteUserStart(userId);
    expect(hookRuns).toBe(1);
    expect(liveSessions(adapter, userId)).toEqual([]);
    expect(rowsOf(adapter, userId).events.map((event) => [event.type, event.reason])).toEqual([
      ["user_deleted", undefined],
      ["session_revoked", "delete"],
    ]);
    const marked = userRow(adapter, userId);

    expect(await drainCleanup(adapter, userId)).toBe(1);

    expect(rowsOf(adapter, userId)).toEqual({ sessions: [], accounts: [], events: [] });
    expectAnonymised(userRow(adapter, userId), marked);
    expect(bystander(adapter, otherId)).toBe(other);
  });

  it("takes exactly three runs of 1,000, 1,000 and 503 deletes for one account, 2,500 sessions and the two deletion events", async () => {
    const adapter = createFixture();
    const { userId, otherId } = await seed(adapter, 2500, 1);
    const other = bystander(adapter, otherId);
    await adapter.deleteUserStart(userId);
    const marked = userRow(adapter, userId);
    expect(rowsOf(adapter, userId).events).toHaveLength(2);

    const runs: { outcome: string; deleted: number; calls: Call[] }[] = [];
    for (let guard = 0; guard < 10; guard += 1) {
      adapter.clock.advance(1);
      const { result, calls } = await counted(adapter, (tx) => flows.cleanupBatch(tx, userId));
      runs.push({ ...result, calls });

      // Each run: at most 1,000 deletes, no more rows read than deleted, the user row read once, and each query asks
      // for no more rows than the deletes left in the run.
      const counts = batchCounts(calls);
      expect(counts.deletes).toBeLessThanOrEqual(BATCH);
      expect(counts.deletes).toBe(result.deleted);
      expect(counts.readRows).toBeLessThanOrEqual(counts.deletes);
      expect(counts.userReads).toBe(1);
      let deletedSoFar = 0;
      for (const call of calls) {
        if (call.kind === "delete") deletedSoFar += 1;
        if (call.kind === "query") {
          expect(call.limit).toBeDefined();
          expect(call.limit!).toBeLessThanOrEqual(BATCH - deletedSoFar);
        }
      }

      // Between runs access is already ended.
      expect(liveSessions(adapter, userId)).toEqual([]);
      const remaining = rowsOf(adapter, userId).sessions[0];
      if (remaining !== undefined) expect(await adapter.checkSession(remaining.sessionId)).toMatchObject({ outcome: "not_live" });
      if (result.outcome === "done") break;
      // The user row keeps its profile until the last run.
      expect(userRow(adapter, userId).displayName).toBe(marked.displayName);
    }

    expect(runs.map(({ outcome, deleted }) => [outcome, deleted])).toEqual([
      ["more", 1000],
      ["more", 1000],
      ["done", 503],
    ]);
    // A run that used its batch schedules the next at once; the last schedules nothing.
    expect(runs.map((run) => run.calls.filter((call) => call.kind === "schedule"))).toEqual([
      [{ kind: "schedule", job: { operation: "cleanupBatch", userId } }],
      [{ kind: "schedule", job: { operation: "cleanupBatch", userId } }],
      [],
    ]);
    // Order: sessions, then accounts, then auth events, then the anonymising write.
    const order = runs.flatMap((run) =>
      run.calls.flatMap((call) => (call.kind === "delete" || call.kind === "patch" ? [`${call.kind} ${call.table}`] : [])),
    );
    const collapsed = order.filter((step, i) => step !== order[i - 1]);
    expect(collapsed).toEqual(["delete sessions", "delete accounts", "delete authEvents", "patch users"]);
    expect(order.filter((step) => step === "delete sessions")).toHaveLength(2500);
    expect(runs[2]!.calls.filter((call) => call.kind === "delete").map((call) => (call as { table: string }).table)).toEqual([
      ...Array<string>(500).fill("sessions"),
      "accounts",
      "authEvents",
      "authEvents",
    ]);

    expect(rowsOf(adapter, userId)).toEqual({ sessions: [], accounts: [], events: [] });
    expectAnonymised(userRow(adapter, userId), marked);
    expect(bystander(adapter, otherId)).toBe(other);
  });

  it("finishes in the next run with 0 deleted when a run ends exactly on the last row", async () => {
    const adapter = createFixture();
    const { userId } = await seed(adapter, 998, 0);
    await adapter.deleteUserStart(userId);
    expect(await adapter.cleanupBatch(userId)).toEqual({ outcome: "more", deleted: 1000 });
    expect(userRow(adapter, userId).displayName).toBe("Revoke Tester");
    expect(await adapter.cleanupBatch(userId)).toEqual({ outcome: "done", deleted: 0 });
    expect(userRow(adapter, userId).displayName).toBe("");
  });

  it("deletes and anonymises nothing for a user row without deletedAt", async () => {
    const adapter = createFixture();
    const { userId } = await seed(adapter, 5, 1);
    await addEvent(adapter, userId);
    const before = snapshot(adapter);
    const { error, calls } = await countedFailure(adapter, (tx) => flows.cleanupBatch(tx, userId));
    expect(error).toBeInstanceOf(TypeError);
    expect(calls).toEqual([{ kind: "get", table: "users", rows: 1 }]);
    expect(snapshot(adapter)).toBe(before);
    expect(rowsOf(adapter, userId).sessions).toHaveLength(5);
  });

  it("answers done with 0 deleted for a missing user row and leaves rows carrying that id alone", async () => {
    const adapter = createFixture();
    await addSessions(adapter, "users:999", 2);
    await addAccount(adapter, "users:999");
    const before = snapshot(adapter);
    expect(await adapter.cleanupBatch("users:999")).toEqual({ outcome: "done", deleted: 0 });
    expect(snapshot(adapter)).toBe(before);
  });

  it("changes nothing when run again after done", async () => {
    const adapter = createFixture();
    const { userId } = await seed(adapter, 10, 1);
    await adapter.deleteUserStart(userId);
    await drainCleanup(adapter, userId);
    adapter.clock.advance(60_000);
    const before = snapshot(adapter);
    const { result, calls } = await counted(adapter, (tx) => flows.cleanupBatch(tx, userId));
    expect(result).toEqual({ outcome: "done", deleted: 0 });
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    expect(snapshot(adapter)).toBe(before);
  });

  it("refuses a bad user id with a TypeError before any read", async () => {
    const adapter = createFixture();
    for (const bad of ["", undefined, null, 9]) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.cleanupBatch(tx, bad as string));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("userId");
      expect(calls).toEqual([]);
    }
  });
});

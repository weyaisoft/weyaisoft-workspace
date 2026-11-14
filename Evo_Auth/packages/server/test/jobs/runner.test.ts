// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0117 TST-0114
// TST-0114: the stored jobs across a restart, once only, and the lease. Each job kind is scheduled through core's
// flows and the storage is closed before any runs; on the reopened file a runner runs each once, its row gone and its
// effects present once, with jobPending true until then. A job that throws is retried with backoff that survives a
// restart and is logged by name, without its arguments, and it does not hold up the jobs due behind it. A second
// runner on the same file refuses to start, naming the lease, while the first holds it, and takes it once it has
// expired or been released; the first then runs nothing more and reports the loss.
//
// The tests move the adapter's clock and drive the runner with step() and renew(); the one test of the timers waits
// only a moment of real time.

import { describe, expect, it, vi } from "vitest";
import { flows } from "@evo-auth/core/storage";
import { createMemoryClock } from "@evo-auth/core/testing";
import { LEASE_LIFETIME_MS, RETRY_STEADY_MS, RUNNER_EVENTS, createJobRunner, retryDelayMs } from "../../src/jobs/runner.js";
import { closeAfter, context, freshPath, openAdapter, secondConnection } from "../storage/support.js";
import { countRows, jobCounts, jobRows, runnerOver, signedInUser } from "./support.js";

const IDLE_DELAY_MS = 600_000;

function userRow(path: string, userId: string): Record<string, unknown> {
  const row = secondConnection(path).get(`SELECT "doc" FROM "users" WHERE "_id" = ?`, [userId]);
  return JSON.parse(row?.["doc"] as string) as Record<string, unknown>;
}

describe("the retry schedule", () => {
  it("waits 1 s, 5 s, 30 s and 2 min, then 10 min for every later attempt", () => {
    expect([1, 2, 3, 4, 5, 6, 50].map(retryDelayMs)).toEqual([1_000, 5_000, 30_000, 120_000, 600_000, 600_000, 600_000]);
    expect(RETRY_STEADY_MS).toBe(600_000);
  });
});

describe("jobs across a restart", () => {
  it("runs every job kind scheduled through the flows once after the file is opened again", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const first = openAdapter(clock, path);
    const storage = first.operations(context());

    // sweepSessions and sweepAuthEvents from the sign-in, sweepRateLimits from a new limiter row, cleanupBatch from
    // the deletion, and sweepAuthCodes from a code sweep that leaves a code in place and schedules its next run.
    const userId = await signedInUser(storage);
    const other = await signedInUser(storage);
    await storage.hitRateLimit("test-bucket", 5, 60);
    expect(await storage.deleteUserStart(userId)).toEqual({ outcome: "started" });
    await first.transact(context(), async (tx) => {
      const now = tx.now();
      await tx.insert("authCodes", { codeHash: "h", clientId: "c", redirectUri: "https://app.example.com/cb", codeChallenge: "x", nonce: "n", userId: other, authTime: now, expiresAt: now + 60_000 });
      return flows.sweepAuthCodes(tx);
    });
    const before = jobRows(path);
    expect(before.map((row) => row.operation).sort()).toEqual(["cleanupBatch", "sweepAuthCodes", "sweepAuthEvents", "sweepRateLimits", "sweepSessions"]);
    await first.close();

    const second = openAdapter(clock, path);
    const pending = (id: string) => second.transact(context(), (tx) => tx.jobPending(id));
    for (const row of before) expect(await pending(row.id), row.operation).toBe(true);
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(1);

    const { runner, events } = runnerOver(second);
    await runner.start();
    await runner.step();

    // The four due at once have run; the code sweep is not due for ten minutes and is still pending.
    for (const row of before) expect(await pending(row.id), row.operation).toBe(row.operation === "sweepAuthCodes");
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(0);
    expect(countRows(path, "accounts", `"userId" = ?`, [userId])).toBe(0);
    expect(countRows(path, "authEvents", `"userId" = ? AND "actorUserId" IS NULL`, [userId])).toBe(0);
    expect(userRow(path, userId)["displayName"]).toBe("");
    expect(countRows(path, "sessions", `"userId" = ?`, [other])).toBe(1);
    // Each sweep that ran left exactly one successor, which its guard names; the clean-up left none.
    expect(jobCounts(path)).toEqual({ sweepAuthCodes: 1, sweepAuthEvents: 1, sweepRateLimits: 1, sweepSessions: 1 });
    for (const key of ["sessions_sweep", "authevents_sweep", "ratelimit_sweep"]) {
      const guard = secondConnection(path).get(`SELECT "doc" FROM "cleanupJobs" WHERE "key" = ?`, [key]);
      const jobId = (JSON.parse(guard?.["doc"] as string) as { jobId: string }).jobId;
      expect(await pending(jobId), key).toBe(true);
    }

    clock.advance(IDLE_DELAY_MS);
    await runner.step();
    const codeSweep = before.find((row) => row.operation === "sweepAuthCodes");
    expect(await pending(codeSweep?.id as string)).toBe(false);
    // By then the code has expired: the sweep deleted it and, with no code left, ended its chain.
    expect(countRows(path, "authCodes")).toBe(0);
    expect(jobCounts(path)["sweepAuthCodes"]).toBeUndefined();
    expect(events).toEqual([]);
  });

  it("never runs a job before its runAt", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const adapter = openAdapter(clock, path);
    await adapter.transact(context(), (tx) => tx.schedule(5_000, { operation: "sweepRateLimits" }));
    const { runner } = runnerOver(adapter);
    await runner.start();
    expect((await runner.step()).next).toBe(clock.now() + 5_000);
    expect(jobCounts(path)).toEqual({ sweepRateLimits: 1 });
    clock.advance(4_999);
    await runner.step();
    expect(jobCounts(path)).toEqual({ sweepRateLimits: 1 });
    clock.advance(1);
    await runner.step();
    expect(jobCounts(path)).toEqual({});
  });
});

describe("a job that throws", () => {
  it("is retried with backoff that survives a restart, logged by name only, and holds up no other job", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const first = openAdapter(clock, path);
    const storage = first.operations(context());
    const userId = await signedInUser(storage);
    await storage.deleteUserStart(userId);
    // cleanupBatch throws for a user not marked deleted: the clean-up fails until the mark is back.
    const setDeleted = (adapter: typeof first, deletedAt: number | undefined) => adapter.transact(context(), (tx) => tx.patch("users", userId, { deletedAt }));
    const deletedAt = userRow(path, userId)["deletedAt"] as number;
    await setDeleted(first, undefined);

    const one = runnerOver(first);
    await one.runner.start();
    await one.runner.step();
    // The sweeps due beside it ran; the clean-up failed once and waits 1 s, its row and the user's rows untouched.
    const cleanup = () => jobRows(path).find((row) => row.operation === "cleanupBatch");
    expect(cleanup()).toMatchObject({ attempts: 1, runAt: clock.now() + 1_000 });
    expect(jobCounts(path)).toEqual({ cleanupBatch: 1, sweepAuthEvents: 1, sweepRateLimits: 1, sweepSessions: 1 });
    expect(jobRows(path).filter((row) => row.operation !== "cleanupBatch").every((row) => row.runAt === clock.now() + IDLE_DELAY_MS)).toBe(true);
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(1);

    clock.advance(999);
    await one.runner.step();
    expect(cleanup()?.attempts).toBe(1);
    clock.advance(1);
    await one.runner.step();
    expect(cleanup()).toMatchObject({ attempts: 2, runAt: clock.now() + 5_000 });
    expect(one.events).toEqual([RUNNER_EVENTS.failed.cleanupBatch, RUNNER_EVENTS.failed.cleanupBatch]);
    expect(one.events.join(" ")).not.toContain(userId);

    // The count and the next attempt are on disk: a new server on the file carries on from them.
    await one.runner.stop();
    await first.close();
    const second = openAdapter(clock, path);
    expect(cleanup()).toMatchObject({ attempts: 2, runAt: clock.now() + 5_000 });
    await setDeleted(second, deletedAt);
    const two = runnerOver(second);
    await two.runner.start();
    clock.advance(4_999);
    await two.runner.step();
    expect(cleanup()?.attempts).toBe(2);
    clock.advance(1);
    await two.runner.step();
    expect(cleanup()).toBeUndefined();
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(0);
    expect(userRow(path, userId)["displayName"]).toBe("");
    expect(two.events).toEqual([]);
  });

  it("names a job whose row it cannot read as unknown, and retries it the same way", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const adapter = openAdapter(clock, path);
    secondConnection(path).run(`INSERT INTO "jobs" ("id", "runAt", "job") VALUES (?, ?, ?)`, ["bad-job", clock.now(), JSON.stringify({ operation: "dropEverything", secret: "s" })]);
    const { runner, events } = runnerOver(adapter);
    await runner.start();
    await runner.step();
    expect(jobRows(path)).toEqual([{ id: "bad-job", runAt: clock.now() + 1_000, operation: "dropEverything", attempts: 1 }]);
    expect(events).toEqual([RUNNER_EVENTS.unknownFailed]);
  });

  it("waits 10 minutes between attempts after the fourth retry", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const adapter = openAdapter(clock, path);
    secondConnection(path).run(`INSERT INTO "jobs" ("id", "runAt", "job", "attempts") VALUES (?, ?, ?, ?)`, ["late", clock.now(), JSON.stringify({ operation: "cleanupBatch", userId: 7 }), 4]);
    const { runner, events } = runnerOver(adapter);
    await runner.start();
    await runner.step();
    expect(jobRows(path)).toEqual([{ id: "late", runAt: clock.now() + 600_000, operation: "cleanupBatch", attempts: 5 }]);
    expect(events).toEqual([RUNNER_EVENTS.failed.cleanupBatch]);
  });
});

// Two adapters on one file in one process stand for two servers. A write transaction of one blocks the thread while it
// waits for the other, so each runner's pass is let finish (step) before the other adapter writes; two servers are two
// processes, where this cannot happen.
describe("the lease", () => {
  it("refuses a second runner while it is held and renewed, and lets one take it once it has expired", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const first = openAdapter(clock, path);
    const second = openAdapter(clock, path);
    const one = runnerOver(first);
    const two = runnerOver(second);
    await one.runner.start();
    await one.runner.step();
    const holder = secondConnection(path).get(`SELECT "holder", "expiresAt" FROM "runner_lease"`, []);
    expect(holder?.["expiresAt"]).toBe(clock.now() + LEASE_LIFETIME_MS);

    const refusal = await two.runner.start().catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toMatch(/^runner_lease: another server is running on this database file/);
    expect((refusal as Error).message).not.toContain(holder?.["holder"] as string);
    expect(two.runner.state).toBe("new");

    // Renewed at 20 s, the lease lasts until 50 s: still held at 40 s.
    clock.advance(20_000);
    await one.runner.renew();
    clock.advance(20_000);
    await expect(two.runner.start()).rejects.toThrow(/runner_lease/);

    // The first server stops renewing (a suspended process); at 50 s its lease has expired and the second takes it.
    clock.advance(10_000);
    await two.runner.start();
    await two.runner.step();
    expect(two.runner.state).toBe("running");

    // The first runner's next renewal finds the lease is not its own: it stops and reports it once.
    await one.runner.renew();
    expect(one.runner.state).toBe("lost");
    expect(one.lost()).toBe(1);
    expect(one.events).toEqual([RUNNER_EVENTS.leaseLost]);

    // Stopping the first leaves the second's lease in place.
    await one.runner.stop();
    const third = runnerOver(openAdapter(clock, path));
    await expect(third.runner.start()).rejects.toThrow(/runner_lease/);
  });

  it("checks the lease with each job: a runner whose lease was taken runs nothing more", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const first = openAdapter(clock, path);
    const second = openAdapter(clock, path);
    const one = runnerOver(first);
    await one.runner.start();
    await one.runner.step();
    clock.advance(LEASE_LIFETIME_MS);
    const two = runnerOver(second);
    await two.runner.start();
    await two.runner.step();

    await first.transact(context(), (tx) => tx.schedule(0, { operation: "sweepRateLimits" }));
    await one.runner.step();
    expect(one.runner.state).toBe("lost");
    expect(one.lost()).toBe(1);
    expect(jobCounts(path)).toEqual({ sweepRateLimits: 1 });

    await two.runner.step();
    expect(jobCounts(path)).toEqual({});
  });

  it("is released by stop(), so another runner can start at once", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const one = runnerOver(openAdapter(clock, path));
    await one.runner.start();
    await one.runner.stop();
    expect(countRows(path, "runner_lease")).toBe(0);
    const two = runnerOver(openAdapter(clock, path));
    await two.runner.start();
    expect(countRows(path, "runner_lease")).toBe(1);
  });

  it("takes a lease left behind by a server that stopped without releasing it, once it has expired", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    openAdapter(clock, path);
    secondConnection(path).run(`INSERT INTO "runner_lease" ("id", "holder", "expiresAt") VALUES (1, ?, ?)`, ["gone", clock.now() + 1]);
    const { runner } = runnerOver(openAdapter(clock, path));
    await expect(runner.start()).rejects.toThrow(/runner_lease/);
    clock.advance(1);
    await runner.start();
    expect(runner.state).toBe("running");
  });
});

describe("waking", () => {
  it("runs a job an operation of this process commits, and one due later, with no step from the test", async () => {
    const path = freshPath();
    const adapter = openAdapter({ now: () => Date.now() }, path);
    const { runner, events } = runnerOver(adapter);
    await runner.start();
    const storage = adapter.operations(context());
    const userId = await signedInUser(storage);
    await storage.deleteUserStart(userId);
    // The commit wakes the runner, which runs the clean-up in an operation of its own.
    await vi.waitFor(() => expect(jobCounts(path)["cleanupBatch"]).toBeUndefined(), { timeout: 2_000, interval: 10 });
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(0);

    // A job due in 100 ms is run by the timer the runner set.
    const id = await adapter.transact(context(), (tx) => tx.schedule(100, { operation: "sweepAuthCodes" }));
    await vi.waitFor(async () => expect(await adapter.transact(context(), (tx) => tx.jobPending(id))).toBe(false), { timeout: 2_000, interval: 10 });
    expect(events).toEqual([]);
  });

  it("refuses options it does not take", () => {
    const adapter = closeAfter(openAdapter());
    expect(() => createJobRunner({ storage: adapter, context: context(), logger: () => {}, interval: 5 } as never)).toThrow(/interval is not one of them/);
    expect(() => createJobRunner({ storage: adapter, context: context(), logger: "console" } as never)).toThrow(/options.logger/);
  });
});

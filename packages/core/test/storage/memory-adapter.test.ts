// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 TST-0039
// TST-0039: the in-memory adapter's own behaviour beyond the contract suite: the settings it hands to a flow, the
// rows it stores, the transaction's life, and its job list.

import { describe, expect, it } from "vitest";
import { flows, isNotBuilt, isNotBuiltError } from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, defaultStorageSettings } from "../../src/testing/index.js";

describe("in-memory adapter", () => {
  it("hands flows the configuration defaults, with overrides and hooks applied", async () => {
    expect(defaultStorageSettings()).toEqual({
      sessionLifetimeSeconds: 2_592_000,
      refreshReuseGraceSeconds: 30,
      authEventsRetentionSeconds: 7_776_000,
      signInAccountLimit: { limit: 10, windowSeconds: 600 },
      sessionRefreshLimit: { limit: 60, windowSeconds: 600 },
      secondFactor: { enabled: false, required: false, passkeys: false },
    });
    const onSignIn = (): void => undefined;
    const adapter = createMemoryAdapter({ settings: { refreshReuseGraceSeconds: 0 }, hooks: { onSignIn } });
    const seen = await adapter.transact(async (tx) => ({ settings: tx.settings, hooks: tx.hooks }));
    expect(seen.settings).toEqual({ ...defaultStorageSettings(), refreshReuseGraceSeconds: 0 });
    expect(seen.hooks.onSignIn).toBe(onSignIn);
  });

  it("stores a frozen copy of a row, so neither side can change the other", async () => {
    const adapter = createMemoryAdapter();
    const fields = { sessionId: "s", userId: "u", createdAt: 1, lastActiveAt: 1, expiresAt: 2, purgeAt: 3, eventsUntil: 1, userAgent: "a", currentGeneration: 0, currentNonceHashes: ["h"] };
    const id = await adapter.transact((tx) => tx.insert("sessions", fields));
    fields.currentNonceHashes.push("changed after the insert");
    const row = await adapter.transact((tx) => tx.get("sessions", id));
    expect(row?.currentNonceHashes).toEqual(["h"]);
    expect(Object.isFrozen(row)).toBe(true);
    expect(() => {
      (row as unknown as { userId: string }).userId = "other";
    }).toThrow(TypeError);
    const hashes = (row?.currentNonceHashes ?? []) as string[];
    expect(hashes).toHaveLength(1);
    expect(() => hashes.push("x")).toThrow(TypeError);
  });

  it("removes a field a patch sets to undefined, and refuses a patch or delete of a row that is not there", async () => {
    const adapter = createMemoryAdapter();
    const id = await adapter.transact((tx) =>
      tx.insert("sessions", { sessionId: "s", userId: "u", createdAt: 1, lastActiveAt: 1, expiresAt: 2, purgeAt: 3, eventsUntil: 1, revokedAt: 5, userAgent: "a", currentGeneration: 0, currentNonceHashes: [] }),
    );
    await adapter.transact((tx) => tx.patch("sessions", id, { revokedAt: undefined, lastActiveAt: 3 }));
    const row = await adapter.transact((tx) => tx.get("sessions", id));
    expect(row && "revokedAt" in row).toBe(false);
    expect(row?.lastActiveAt).toBe(3);
    await expect(adapter.transact((tx) => tx.patch("sessions", "sessions:999", { lastActiveAt: 1 }))).rejects.toThrow(/no sessions row/);
    await expect(adapter.transact((tx) => tx.delete("sessions", "sessions:999"))).rejects.toThrow(/no sessions row/);
    await expect(adapter.transact((tx) => tx.patch("sessions", id, { _id: "x" } as never))).rejects.toThrow(/cannot be changed/);
  });

  it("refuses a patch that makes a unique index repeat, and leaves the row as it was", async () => {
    const adapter = createMemoryAdapter();
    const account = { userId: "u", provider: "github", providerUserId: "1", login: "a", linkedAt: 1 };
    await adapter.transact((tx) => tx.insert("accounts", account));
    const second = await adapter.transact((tx) => tx.insert("accounts", { ...account, providerUserId: "2" }));
    const error = await adapter.transact((tx) => tx.patch("accounts", second, { providerUserId: "1" })).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/unique index by_provider_providerUserId/);
    expect((error as Error).message).not.toContain('"1"');
    expect((await adapter.transact((tx) => tx.get("accounts", second)))?.providerUserId).toBe("2");
  });

  it("refuses an unknown table, an over-long eq, a range with no field left and a bad limit", async () => {
    const adapter = createMemoryAdapter();
    await expect(adapter.transact((tx) => tx.get("nothing" as never, "x"))).rejects.toThrow(/unknown table/);
    await expect(adapter.transact((tx) => tx.query("rateLimits", "by_key", { eq: ["a", "b"] }))).rejects.toThrow(/has 1 fields/);
    await expect(adapter.transact((tx) => tx.query("rateLimits", "by_key", { eq: ["a"], gt: 1 }))).rejects.toThrow(/no field left/);
    await expect(adapter.transact((tx) => tx.query("rateLimits", "by_key", { limit: 0 }))).rejects.toThrow(/limit/);
    await expect(adapter.transact((tx) => tx.query("rateLimits", "by_key", { after: "rateLimits:404" }))).rejects.toThrow(/cursor/);
  });

  it("sorts a missing field before every value, and equal values in insertion order", async () => {
    const adapter = createMemoryAdapter();
    await adapter.transact(async (tx) => {
      const base = { userId: "u", createdAt: 1, lastActiveAt: 1, expiresAt: 9, purgeAt: 9, eventsUntil: 1, userAgent: "a", currentGeneration: 0, currentNonceHashes: [] };
      await tx.insert("sessions", { ...base, sessionId: "b" });
      await tx.insert("sessions", { ...base, sessionId: "a" });
      await tx.insert("sessions", { ...base, sessionId: "c" });
    });
    const order = await adapter.transact(async (tx) => (await tx.query("sessions", "by_purgeAt")).map((row) => row.sessionId));
    expect(order).toEqual(["b", "a", "c"]);
    const bySessionId = await adapter.transact(async (tx) => (await tx.query("sessions", "by_sessionId")).map((row) => row.sessionId));
    expect(bySessionId).toEqual(["a", "b", "c"]);
  });

  it("ends a transaction when its operation returns", async () => {
    const adapter = createMemoryAdapter();
    const leaked = await adapter.transact(async (tx) => tx);
    await expect(leaked.get("users", "users:1")).rejects.toThrow(/transaction has ended/);
    expect(() => leaked.now()).toThrow(/transaction has ended/);
  });

  it("orders the job list by due time, runs the earliest on demand and drops a job that fails", async () => {
    const clock = createMemoryClock(1_000);
    const adapter = createMemoryAdapter({ clock });
    const later = await adapter.transact((tx) => tx.schedule(600_000, { operation: "sweepRateLimits" }));
    const sooner = await adapter.transact((tx) => tx.schedule(0, { operation: "cleanupBatch", userId: "users:1" }));
    expect(adapter.jobs.list().map((job) => [job.id, job.runAt])).toEqual([
      [sooner, 1_000],
      [later, 601_000],
    ]);
    // The job runs the registry's flow for its operation; a stub's error names that operation.
    const run = adapter.jobs.runNext();
    if (isNotBuilt(flows.cleanupBatch)) {
      const error = await run.catch((e: unknown) => e);
      expect(isNotBuiltError(error)).toBe(true);
      expect((error as Error).message).toContain("cleanupBatch");
    } else {
      await run;
    }
    expect(await adapter.transact((tx) => tx.jobPending(sooner))).toBe(false);
    expect(await adapter.transact((tx) => tx.jobPending(later))).toBe(true);
    await expect(adapter.transact((tx) => tx.schedule(-1, { operation: "sweepRateLimits" }))).rejects.toThrow(/delay/);
  });

  it("gives one operation one time, even when the clock moves while it is suspended", async () => {
    const clock = createMemoryClock(1_000);
    const adapter = createMemoryAdapter({ clock });
    let moved: () => void = () => undefined;
    const suspended = new Promise<void>((resolve) => {
      moved = resolve;
    });
    const seen = adapter.transact(async (tx) => {
      const first = tx.now();
      const before = await tx.insert("rateLimits", { key: "a", windowStart: 0, count: 1, expiresAt: 1 });
      await suspended;
      const second = tx.now();
      const after = await tx.insert("rateLimits", { key: "b", windowStart: 0, count: 1, expiresAt: 1 });
      await tx.schedule(500, { operation: "sweepRateLimits" });
      return { first, second, created: [(await tx.get("rateLimits", before))?._creationTime, (await tx.get("rateLimits", after))?._creationTime] };
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock.advance(7_000);
    moved();
    expect(await seen).toEqual({ first: 1_000, second: 1_000, created: [1_000, 1_000] });
    expect(adapter.jobs.list().map((job) => job.runAt)).toEqual([1_500]);
    // The next operation reads the clock afresh.
    expect(await adapter.transact(async (tx) => tx.now())).toBe(8_000);
  });

  it("refuses a clock set to a time that is not a number", () => {
    const clock = createMemoryClock();
    expect(() => clock.set(Number.NaN)).toThrow(TypeError);
    expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => createMemoryClock(Number.NaN)).toThrow(TypeError);
  });
});

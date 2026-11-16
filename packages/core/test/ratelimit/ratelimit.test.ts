// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 ARC-0011 ARC-0036 TST-0007 IMP-0012 REQ-0035
// TST-0007: the rate limiter on the in-memory adapter and its fake clock. Each case is one named line of the
// test: trips at the configured count, Retry-After, reset at the end of the window, no writes once tripped, one
// key per bucket, peek, own row only, the guarded sweep in batches of 1,000, one scheduled chain, and the
// redirect_fallback pair. Writes and reads are counted by wrapping the transaction; rows are compared with dump.
// Every key and address in this file is generated or made up here.

import { afterEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT_BUCKETS, validateConfig, type RateLimitBucket } from "../../src/config/index.js";
import { base64urlEncode, sha256 } from "../../src/crypto/index.js";
import {
  ADDRESS_BUCKETS,
  accountSubject,
  bucketKey,
  checkAddressBuckets,
  clientAddressSubject,
  countRefusal,
  type RateLimitSettings,
} from "../../src/ratelimit/index.js";
import * as ratelimitModule from "../../src/ratelimit/index.js";
import {
  SWEEP_BATCH_SIZE,
  SWEEP_GUARD_KEY,
  SWEEP_IDLE_DELAY_MS,
  ensureSweep,
} from "../../src/storage/flows/ratelimit.js";
import { TABLE_NAMES, flows, type Transaction } from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, type MemoryAdapter } from "../../src/testing/index.js";

const SECOND = 1000;
const WINDOW = 60;
const fn = () => undefined;

/** The validated config's rateLimits, with the given buckets overridden. */
function settings(overrides: Partial<Record<RateLimitBucket, { limit?: number; windowSeconds?: number }>> = {}): RateLimitSettings {
  return validateConfig({
    publicUrl: "https://app.example.com/auth",
    providers: [{ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn }],
    rateLimits: overrides,
  }).rateLimits;
}

function makeAdapter(): MemoryAdapter {
  return createMemoryAdapter({ clock: createMemoryClock() });
}

const WRITES = new Set(["insert", "patch", "delete", "schedule"]);

interface Counted<R> {
  readonly result: R;
  readonly reads: string[];
  readonly writes: string[];
}

/** Runs `fn` as one operation on a transaction that records every read and write it makes. */
function counted<R>(adapter: MemoryAdapter, run: (tx: Transaction) => Promise<R>): Promise<Counted<R>> {
  return adapter.transact(async (tx) => {
    const reads: string[] = [];
    const writes: string[] = [];
    const wrapped = new Proxy(tx, {
      get(target, prop) {
        const value: unknown = Reflect.get(target, prop, target);
        if (typeof value !== "function" || prop === "now") return typeof value === "function" ? value.bind(target) : value;
        return (...args: unknown[]) => {
          const name = String(prop);
          const first = typeof args[0] === "string" ? args[0] : "";
          const entry = WRITES.has(name)
            ? `${name} ${first}`
            : name === "query"
              ? `query ${first} ${String(args[1])} ${JSON.stringify((args[2] as { eq?: unknown } | undefined)?.eq ?? [])}`
              : `${name} ${first.split(":")[0]}`;
          (WRITES.has(name) ? writes : reads).push(entry);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    return { result: await run(wrapped), reads, writes };
  });
}

/** One hit through the registry's flow on a counting transaction. */
function hit(adapter: MemoryAdapter, key: string, limit: number, windowSeconds: number = WINDOW, peek?: boolean) {
  return counted(adapter, (tx) => flows.hitRateLimit(tx, key, limit, windowSeconds, peek));
}

function snapshot(adapter: MemoryAdapter): unknown {
  return structuredClone(Object.fromEntries(TABLE_NAMES.map((name) => [name, adapter.dump(name)])));
}

function rowOf(adapter: MemoryAdapter, key: string) {
  return adapter.dump("rateLimits").find((row) => row.key === key);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the limit trips and resets", () => {
  it.each(RATE_LIMIT_BUCKETS.map((definition, index) => [definition.bucket, 3 + index] as const))(
    "%s trips at its configured count and its row key starts with the bucket name",
    async (bucket, limit) => {
      const adapter = makeAdapter();
      const rateLimits = settings({ [bucket]: { limit, windowSeconds: WINDOW } });
      expect(rateLimits[bucket].limit).toBe(limit);
      const key = bucketKey(bucket, "subject-1");
      for (let n = 1; n <= limit; n += 1) {
        expect(await adapter.hitRateLimit(key, rateLimits[bucket].limit, rateLimits[bucket].windowSeconds)).toEqual({ outcome: "allowed", count: n });
      }
      expect(await adapter.hitRateLimit(key, limit, WINDOW)).toEqual({ outcome: "rate_limited", retryAfterSeconds: WINDOW });
      const rows = adapter.dump("rateLimits");
      expect(rows).toHaveLength(1);
      expect(rows[0]?.key.startsWith(`${bucket}:`)).toBe(true);
      expect(rows[0]?.count).toBe(limit);
    },
  );

  it("admits hit number limit and refuses the next, for a limit of 1", async () => {
    const adapter = makeAdapter();
    expect(await adapter.hitRateLimit("k", 1, WINDOW)).toEqual({ outcome: "allowed", count: 1 });
    expect(await adapter.hitRateLimit("k", 1, WINDOW)).toEqual({ outcome: "rate_limited", retryAfterSeconds: WINDOW });
  });

  it("carries retryAfterSeconds as Math.max(1, Math.ceil(msLeft / 1000)), including 1 with under one second left", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("k", 1, WINDOW);
    const expiresAt = adapter.dump("rateLimits")[0]!.expiresAt;
    const cases: [msLeft: number, seconds: number][] = [
      [WINDOW * SECOND, 60],
      [50 * SECOND, 50],
      [SECOND + 1, 2],
      [SECOND, 1],
      [400, 1],
      [1, 1],
    ];
    for (const [msLeft, seconds] of cases) {
      adapter.clock.set(expiresAt - msLeft);
      expect(await adapter.hitRateLimit("k", 1, WINDOW), `${msLeft} ms left`).toEqual({ outcome: "rate_limited", retryAfterSeconds: seconds });
    }
  });

  it("resets when the window ends, at exactly expiresAt, on the same row, and the next window starts at count 1", async () => {
    const adapter = makeAdapter();
    const start = adapter.clock.now();
    await adapter.hitRateLimit("k", 2, WINDOW);
    await adapter.hitRateLimit("k", 2, WINDOW);
    const before = adapter.dump("rateLimits")[0]!;
    expect(before.expiresAt).toBe(start + WINDOW * SECOND);
    adapter.clock.set(before.expiresAt - 1);
    expect((await adapter.hitRateLimit("k", 2, WINDOW)).outcome).toBe("rate_limited");
    adapter.clock.set(before.expiresAt);
    expect(await adapter.hitRateLimit("k", 2, WINDOW)).toEqual({ outcome: "allowed", count: 1 });
    const rows = adapter.dump("rateLimits");
    expect(rows).toHaveLength(1);
    expect(rows[0]?._id).toBe(before._id);
    expect(rows[0]).toMatchObject({ count: 1, windowStart: before.expiresAt, expiresAt: before.expiresAt + WINDOW * SECOND });
    expect(await adapter.hitRateLimit("k", 2, WINDOW)).toEqual({ outcome: "allowed", count: 2 });
    expect((await adapter.hitRateLimit("k", 2, WINDOW)).outcome).toBe("rate_limited");
  });

  it("stops writing once tripped: a flood past the limit costs one read and no write each, and no row changes", async () => {
    const adapter = makeAdapter();
    for (let n = 0; n < 3; n += 1) await adapter.hitRateLimit("k", 3, WINDOW);
    const before = snapshot(adapter);
    const jobsBefore = adapter.jobs.list();
    for (let n = 0; n < 50; n += 1) {
      adapter.clock.advance(1);
      const { result, reads, writes } = await hit(adapter, "k", 3);
      expect(result.outcome).toBe("rate_limited");
      expect(reads).toEqual(['query rateLimits by_key ["k"]']);
      expect(writes).toEqual([]);
    }
    expect(snapshot(adapter)).toEqual(before);
    expect(adapter.jobs.list()).toEqual(jobsBefore);
  });

  it("gives each bucket and each subject its own key and count", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings({ callback_refusal: { limit: 2 }, self_read: { limit: 2 } });
    const a = bucketKey("callback_refusal", "same-subject");
    const b = bucketKey("self_read", "same-subject");
    const c = bucketKey("callback_refusal", "other-subject");
    expect(new Set([a, b, c]).size).toBe(3);
    await adapter.hitRateLimit(a, 2, WINDOW);
    await adapter.hitRateLimit(a, 2, WINDOW);
    expect((await adapter.hitRateLimit(a, 2, WINDOW)).outcome).toBe("rate_limited");
    expect(await adapter.hitRateLimit(b, rateLimits.self_read.limit, WINDOW)).toEqual({ outcome: "allowed", count: 1 });
    expect(await adapter.hitRateLimit(c, 2, WINDOW)).toEqual({ outcome: "allowed", count: 1 });
    expect(adapter.dump("rateLimits").map((row) => row.key).sort()).toEqual([a, b, c].sort());
  });
});

describe("peek", () => {
  it("neither counts nor writes nor schedules, whether or not a row exists", async () => {
    const adapter = makeAdapter();
    const none = await hit(adapter, "k", 2, WINDOW, true);
    expect(none.result).toEqual({ outcome: "allowed", count: 0 });
    expect(none.writes).toEqual([]);
    expect(adapter.dump("rateLimits")).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);

    await adapter.hitRateLimit("k", 2, WINDOW);
    const before = snapshot(adapter);
    const below = await hit(adapter, "k", 2, WINDOW, true);
    expect(below.result).toEqual({ outcome: "allowed", count: 1 });
    expect(below.writes).toEqual([]);
    expect(snapshot(adapter)).toEqual(before);
  });

  it("reports a refusal with the same retryAfterSeconds a hit would get, and writes nothing", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("k", 1, WINDOW);
    adapter.clock.advance(59_600);
    const before = snapshot(adapter);
    const peeked = await hit(adapter, "k", 1, WINDOW, true);
    const counted_ = await hit(adapter, "k", 1, WINDOW);
    expect(peeked.result).toEqual({ outcome: "rate_limited", retryAfterSeconds: 1 });
    expect(peeked.result).toEqual(counted_.result);
    expect(peeked.writes).toEqual([]);
    expect(snapshot(adapter)).toEqual(before);
  });

  it("admits when the window has ended and still writes nothing", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("k", 1, WINDOW);
    adapter.clock.advance(WINDOW * SECOND);
    const before = snapshot(adapter);
    const peeked = await hit(adapter, "k", 1, WINDOW, true);
    expect(peeked.result).toEqual({ outcome: "allowed", count: 0 });
    expect(peeked.writes).toEqual([]);
    expect(snapshot(adapter)).toEqual(before);
  });
});

describe("reads and writes of one hit", () => {
  it("counts the reads and writes of an admitted hit, a restart, a refused hit and a peek", async () => {
    const adapter = makeAdapter();
    const key = '["k"]';
    const first = await hit(adapter, "k", 2);
    expect(first.reads).toEqual([`query rateLimits by_key ${key}`, 'query cleanupJobs by_key ["ratelimit_sweep"]']);
    expect(first.writes).toEqual(["insert rateLimits", "schedule ", "insert cleanupJobs"]);
    const second = await hit(adapter, "k", 2);
    expect(second.reads).toEqual([`query rateLimits by_key ${key}`]);
    expect(second.writes).toEqual([`patch rateLimits`]);
    const refused = await hit(adapter, "k", 2);
    expect([refused.reads.length, refused.writes.length]).toEqual([1, 0]);
    adapter.clock.advance(WINDOW * SECOND);
    const restart = await hit(adapter, "k", 2);
    expect([restart.reads.length, restart.writes]).toEqual([1, ["patch rateLimits"]]);
    // A new key while a sweep is pending: its row is the only write; the guard is read, not rewritten.
    const other = await hit(adapter, "other", 2);
    expect(other.writes).toEqual(["insert rateLimits"]);
    expect(other.reads).toEqual(['query rateLimits by_key ["other"]', 'query cleanupJobs by_key ["ratelimit_sweep"]', "jobPending job"]);
  });
});

describe("a limiter write touches no row but its own", () => {
  it("leaves every other row, expired or live, exactly as it was, and reads only its own key's row", async () => {
    const adapter = makeAdapter();
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < 20; i += 1) await tx.insert("rateLimits", { key: `old:${i}`, windowStart: now - 1000, count: 3, expiresAt: now - 1 - i });
      for (let i = 0; i < 5; i += 1) await tx.insert("rateLimits", { key: `live:${i}`, windowStart: now, count: 2, expiresAt: now + 10_000 + i });
    });
    const others = structuredClone(adapter.dump("rateLimits"));

    for (const step of ["insert", "add", "refuse", "restart"] as const) {
      if (step === "restart") adapter.clock.advance(WINDOW * SECOND + 1);
      const { writes, reads } = await hit(adapter, "mine", 2);
      for (const read of reads.filter((entry) => entry.startsWith("query rateLimits"))) expect(read).toBe('query rateLimits by_key ["mine"]');
      expect(writes.filter((entry) => entry.startsWith("delete"))).toEqual([]);
      const mine = rowOf(adapter, "mine");
      expect(mine, step).toBeDefined();
      expect(adapter.dump("rateLimits").filter((row) => row.key !== "mine")).toEqual(others);
      expect(adapter.dump("rateLimits")).toHaveLength(others.length + 1);
    }
  });

  it("restarts only its own expired row and deletes no row", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("mine", 5, WINDOW);
    await adapter.hitRateLimit("old", 5, 1);
    adapter.clock.advance(WINDOW * SECOND + 1);
    const { writes } = await hit(adapter, "mine", 5);
    expect(writes).toEqual(["patch rateLimits"]);
    expect(rowOf(adapter, "old")?.count).toBe(1);
  });
});

describe("the arguments", () => {
  const secretKey = "subject-that-must-not-appear-0123456789";
  it.each([
    ["key", ["", 1, 1]],
    ["key", [42 as unknown as string, 1, 1]],
    ["limit", [secretKey, 0, 1]],
    ["limit", [secretKey, -1, 1]],
    ["limit", [secretKey, 1.5, 1]],
    ["limit", [secretKey, Number.NaN, 1]],
    ["limit", [secretKey, Number.MAX_SAFE_INTEGER + 1, 1]],
    ["limit", [secretKey, "5" as unknown as number, 1]],
    ["windowSeconds", [secretKey, 1, 0]],
    ["windowSeconds", [secretKey, 1, 2.5]],
    ["windowSeconds", [secretKey, 1, Number.POSITIVE_INFINITY]],
    ["windowSeconds", [secretKey, 1, undefined as unknown as number]],
  ] as const)("throws a TypeError naming %s, with no key in the text and nothing written", async (name, args) => {
    const adapter = makeAdapter();
    const error = await adapter.hitRateLimit(...(args as unknown as [string, number, number])).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toContain(name);
    expect((error as Error).message).not.toContain(secretKey);
    expect(snapshot(adapter)).toEqual(snapshot(makeAdapter()));
  });

  it("throws a TypeError for a peek that is neither a boolean nor left out", async () => {
    const adapter = makeAdapter();
    await expect(adapter.hitRateLimit("k", 1, 1, "yes" as unknown as boolean)).rejects.toThrow(/peek/);
  });
});

describe("the sweep", () => {
  /** Rows seeded straight into the table; with `chain` the sweep chain is started the way a first hit starts it. */
  async function seed(adapter: MemoryAdapter, expired: number, live: number, chain = true): Promise<void> {
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < expired; i += 1) await tx.insert("rateLimits", { key: `expired:${i}`, windowStart: now - 10_000, count: 1, expiresAt: now - 1 - (i % 50) });
      for (let i = 0; i < live; i += 1) await tx.insert("rateLimits", { key: `live:${i}`, windowStart: now, count: 1, expiresAt: now + 5000 });
    });
    if (chain) await adapter.transact((tx) => ensureSweep(tx));
  }

  it("removes expired rows in batches of at most 1,000, leaves live rows, and chains with runAfter(0) after a full batch", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 2500, 7);
    const now = adapter.clock.now();
    expect(adapter.jobs.list()).toHaveLength(1);

    const delays: number[] = [];
    const remaining: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const job = await adapter.jobs.runNext();
      expect(job?.job).toEqual({ operation: "sweepRateLimits" });
      remaining.push(adapter.dump("rateLimits").length);
      expect(adapter.jobs.list()).toHaveLength(1);
      delays.push(adapter.jobs.list()[0]!.runAt - now);
    }
    // 2,507 rows: three runs delete 1,000, 1,000 and 500.
    expect(remaining).toEqual([2507 - SWEEP_BATCH_SIZE, 2507 - 2 * SWEEP_BATCH_SIZE, 7]);
    expect(delays).toEqual([0, 0, SWEEP_IDLE_DELAY_MS]);
    expect(adapter.dump("rateLimits").map((row) => row.key).every((key) => key.startsWith("live:"))).toBe(true);
    const [guard] = adapter.dump("cleanupJobs");
    expect(guard).toMatchObject({ key: SWEEP_GUARD_KEY, jobId: adapter.jobs.list()[0]!.id });
  });

  it("reports deleted and more on the outcome of a run", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 1001, 1, false);
    const first = await adapter.sweepRateLimits();
    expect(first).toEqual({ outcome: "swept", deleted: 1000, more: true });
    const second = await adapter.sweepRateLimits();
    expect(second).toEqual({ outcome: "swept", deleted: 1, more: false });
  });

  it("deletes exactly 1,000 and reports more when exactly 1,000 were expired; the next run then clears the record", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 1000, 0, false);
    expect(await adapter.sweepRateLimits()).toEqual({ outcome: "swept", deleted: 1000, more: true });
    expect(adapter.jobs.list().map((job) => job.runAt - adapter.clock.now())).toEqual([0]);
    expect(await adapter.jobs.runNext()).not.toBeNull();
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);
  });

  it("clears the guard record when no rows remain, and a later new row starts a new chain", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 3, 1);
    await adapter.jobs.runNext();
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
    // The first run left the live row and queued its successor at +600 s; once that row has expired the successor deletes it.
    adapter.clock.advance(6000);
    expect(await adapter.jobs.runNext()).not.toBeNull();
    expect(adapter.dump("rateLimits")).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);

    await adapter.hitRateLimit("fresh", 1, WINDOW);
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
  });

  it("does nothing, and schedules nothing, when there are no rows at all", async () => {
    const adapter = makeAdapter();
    expect(await adapter.sweepRateLimits()).toEqual({ outcome: "swept", deleted: 0, more: false });
    expect(adapter.jobs.list()).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
  });

  it("leaves a row whose window ends at the sweep's own time to the sweep, and one a millisecond later alone", async () => {
    const adapter = makeAdapter();
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      await tx.insert("rateLimits", { key: "ends-now", windowStart: now - 5, count: 1, expiresAt: now });
      await tx.insert("rateLimits", { key: "ends-later", windowStart: now - 5, count: 1, expiresAt: now + 1 });
    });
    expect(await adapter.sweepRateLimits()).toEqual({ outcome: "swept", deleted: 1, more: false });
    expect(adapter.dump("rateLimits").map((row) => row.key)).toEqual(["ends-later"]);
  });
});

describe("one scheduled chain", () => {
  it("two triggers in one operation leave one scheduled job and one guard record naming it", async () => {
    const adapter = makeAdapter();
    await adapter.transact(async (tx) => {
      await ensureSweep(tx);
      await ensureSweep(tx);
    });
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toEqual([expect.objectContaining({ key: SWEEP_GUARD_KEY, jobId: adapter.jobs.list()[0]!.id })]);
  });

  it("two triggers in two operations, by two new rows, leave one scheduled job", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("a", 1, WINDOW);
    await adapter.hitRateLimit("b", 1, WINDOW);
    await adapter.hitRateLimit("a", 1, WINDOW);
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
    expect(adapter.dump("rateLimits")).toHaveLength(2);
  });

  it("two triggers started together leave one scheduled job", async () => {
    const adapter = makeAdapter();
    await Promise.all([adapter.hitRateLimit("a", 1, WINDOW), adapter.hitRateLimit("b", 1, WINDOW), adapter.transact((tx) => ensureSweep(tx))]);
    expect(adapter.jobs.list()).toHaveLength(1);
  });

  it("replaces a guard that names a job no longer pending, and patches the record rather than adding one", async () => {
    const adapter = makeAdapter();
    await adapter.transact((tx) => tx.insert("cleanupJobs", { key: SWEEP_GUARD_KEY, jobId: "job:gone" }));
    await adapter.hitRateLimit("a", 1, WINDOW);
    expect(adapter.jobs.list()).toHaveLength(1);
    const guards = adapter.dump("cleanupJobs");
    expect(guards).toHaveLength(1);
    expect(guards[0]?.jobId).toBe(adapter.jobs.list()[0]!.id);
  });

  it("keeps one chain through a run: the successor replaces the job that ran, and a new row adds no job", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("a", 1, 1);
    await adapter.jobs.runNext();
    expect(adapter.jobs.list()).toHaveLength(1);
    await adapter.hitRateLimit("b", 1, WINDOW);
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")[0]?.jobId).toBe(adapter.jobs.list()[0]!.id);
  });
});

describe("the redirect_fallback pair", () => {
  /** The records' order: the site bucket first, the per-address bucket only when the site bucket admits. */
  async function fallbackEvent(adapter: MemoryAdapter, rateLimits: RateLimitSettings, addressHmac: string): Promise<"event" | "skipped"> {
    const site = rateLimits.redirect_fallback_site;
    const first = await adapter.hitRateLimit(bucketKey("redirect_fallback_site", "all"), site.limit, site.windowSeconds);
    if (first.outcome === "rate_limited") return "skipped";
    return (await countRefusal(adapter, "redirect_fallback", addressHmac, rateLimits)).outcome === "allowed" ? "event" : "skipped";
  }

  it("admits 100 in a window, refuses the 101st, and with the site bucket tripped a new address writes no row", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings();
    expect(rateLimits.redirect_fallback_site).toEqual({ limit: 100, windowSeconds: 600 });
    for (let i = 0; i < 100; i += 1) expect(await fallbackEvent(adapter, rateLimits, `addr-${i}`)).toBe("event");
    expect(adapter.dump("rateLimits")).toHaveLength(101);
    expect(rowOf(adapter, "redirect_fallback_site:all")?.count).toBe(100);

    const before = snapshot(adapter);
    expect(await fallbackEvent(adapter, rateLimits, "addr-new")).toBe("skipped");
    expect(await fallbackEvent(adapter, rateLimits, "addr-new-2")).toBe("skipped");
    expect(adapter.dump("rateLimits").some((row) => row.key.includes("addr-new"))).toBe(false);
    expect(snapshot(adapter)).toEqual(before);
  });

  it("admits one fallback event per address per window while the site bucket admits", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings();
    expect(await fallbackEvent(adapter, rateLimits, "addr-a")).toBe("event");
    expect(await fallbackEvent(adapter, rateLimits, "addr-a")).toBe("skipped");
    expect(await fallbackEvent(adapter, rateLimits, "addr-b")).toBe("event");
    adapter.clock.advance(600 * SECOND);
    expect(await fallbackEvent(adapter, rateLimits, "addr-a")).toBe("event");
  });
});

describe("the helpers", () => {
  it("bucketKey gives bucket:subject for each of the twenty-one names and refuses any other name or an empty subject", () => {
    expect(RATE_LIMIT_BUCKETS.map((definition) => definition.bucket)).toHaveLength(21);
    for (const { bucket } of RATE_LIMIT_BUCKETS) expect(bucketKey(bucket, "x")).toBe(`${bucket}:x`);
    const subject = "private-subject-text-98765";
    for (const bad of ["refresh", "handshake", "signout", "reverify", "start", "refresh_refusal_session", "", "Callback_refusal", "Token"]) {
      expect(() => bucketKey(bad as RateLimitBucket, subject)).toThrow(TypeError);
      try {
        bucketKey(bad as RateLimitBucket, subject);
      } catch (error) {
        expect((error as Error).message).not.toContain(subject);
      }
    }
    expect(() => bucketKey("self_read", "")).toThrow(/subject/);
    expect(() => bucketKey("self_read", 5 as unknown as string)).toThrow(TypeError);
  });

  it("accountSubject is the SHA-256 of provider:providerUserId as base64url, and no raw account text reaches storage", async () => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("github:12345")));
    const subject = await accountSubject("github", "12345");
    expect(subject).toBe(base64urlEncode(digest));
    expect(subject).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await accountSubject("github", "12345")).toBe(subject);
    expect(await accountSubject("gitlab", "12345")).not.toBe(subject);
    await expect(accountSubject("", "1")).rejects.toThrow(TypeError);
    await expect(accountSubject("github", "")).rejects.toThrow(TypeError);

    const adapter = makeAdapter();
    const { sign_in_account } = settings();
    await adapter.hitRateLimit(bucketKey("sign_in_account", subject), sign_in_account.limit, sign_in_account.windowSeconds);
    const stored = JSON.stringify(snapshot(adapter));
    expect(stored).toContain(subject);
    expect(stored).not.toContain("12345");
    expect(stored).not.toContain("github:");
  });

  it("checkAddressBuckets peeks in the order given, returns the first refusal, and writes nothing", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings({ callback_refusal: { limit: 1, windowSeconds: 100 }, self_read: { limit: 1, windowSeconds: 200 } });
    expect(await checkAddressBuckets(adapter, ["callback_refusal", "self_read"], "addr", rateLimits)).toEqual({ outcome: "allowed" });
    expect(adapter.dump("rateLimits")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);

    await countRefusal(adapter, "callback_refusal", "addr", rateLimits);
    await countRefusal(adapter, "self_read", "addr", rateLimits);
    const before = snapshot(adapter);
    expect(await checkAddressBuckets(adapter, ["callback_refusal", "self_read"], "addr", rateLimits)).toEqual({ outcome: "rate_limited", retryAfterSeconds: 100 });
    expect(await checkAddressBuckets(adapter, ["self_read", "callback_refusal"], "addr", rateLimits)).toEqual({ outcome: "rate_limited", retryAfterSeconds: 200 });
    expect(await checkAddressBuckets(adapter, ["callback_refusal"], "other-addr", rateLimits)).toEqual({ outcome: "allowed" });
    expect(await checkAddressBuckets(adapter, [], "addr", rateLimits)).toEqual({ outcome: "allowed" });
    expect(snapshot(adapter)).toEqual(before);
  });

  it("countRefusal counts one hit for the address and refuses after the configured count, with Retry-After", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings({ callback_refusal: { limit: 3, windowSeconds: 600 } });
    for (let n = 0; n < 3; n += 1) expect(await countRefusal(adapter, "callback_refusal", "addr", rateLimits)).toEqual({ outcome: "allowed" });
    expect(await countRefusal(adapter, "callback_refusal", "addr", rateLimits)).toEqual({ outcome: "rate_limited", retryAfterSeconds: 600 });
    expect(rowOf(adapter, "callback_refusal:addr")?.count).toBe(3);
    expect(await checkAddressBuckets(adapter, ["callback_refusal"], "addr", rateLimits)).toEqual({ outcome: "rate_limited", retryAfterSeconds: 600 });
  });

  it("callback_refusal ignores successes: no helper counts one into it, and only the per-address buckets are accepted", async () => {
    expect(Object.keys(ratelimitModule).sort()).toEqual(["ADDRESS_BUCKETS", "accountSubject", "bucketKey", "checkAddressBuckets", "clientAddressSubject", "countRefusal"]);
    expect([...ADDRESS_BUCKETS]).toEqual(["redirect_fallback", "callback_refusal", "self_read", "authorize", "token", "passkey_signin"]);
    const adapter = makeAdapter();
    const rateLimits = settings();
    for (const bucket of ["sign_in_account", "session_refresh", "self_service", "redirect_fallback_site", "refresh", "handshake"]) {
      await expect(countRefusal(adapter, bucket as never, "addr", rateLimits)).rejects.toThrow(TypeError);
      await expect(checkAddressBuckets(adapter, [bucket as never], "addr", rateLimits)).rejects.toThrow(TypeError);
    }
    expect(adapter.dump("rateLimits")).toEqual([]);
  });

  it("clientAddressSubject is the base64url SHA-256 of the address HMAC and the client id, one per pair, and names neither", async () => {
    const subject = await clientAddressSubject("https://notes.example.net", "addrHmac");
    expect(subject).toBe(base64urlEncode(await sha256("addrHmac:https://notes.example.net")));
    expect(subject).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await clientAddressSubject("https://tasks.example.net", "addrHmac")).not.toBe(subject);
    expect(await clientAddressSubject("https://notes.example.net", "otherHmac")).not.toBe(subject);
    for (const [clientId, address] of [["", "addrHmac"], ["https://notes.example.net", ""], [7, "addrHmac"]] as const) {
      await expect(clientAddressSubject(clientId as string, address)).rejects.toThrow(TypeError);
    }
  });

  // token is the hub's token route (ARC-0051), counting its refusals; the refresh exchange at {basePath}/token has none.
  // organization_create counts a member's creations of an organisation (ARC-0082).
  // email_send and email_recipient count email sends per client address and per recipient (review 15, ARC-0096).
  // password_sign_in_account, password_sign_in_address and email_sign_up are the password buckets (ARC-0101);
  // second_factor_user and second_factor_address the second step's (ARC-0118).
  it("has exactly the twenty-one bucket names, none for the handshake, the refresh exchange, sign-out or reverify start", () => {
    expect(RATE_LIMIT_BUCKETS.map((definition) => definition.bucket).sort()).toEqual(
      [
        "admin_read",
        "admin_write",
        "callback_refusal",
        "redirect_fallback",
        "redirect_fallback_site",
        "self_read",
        "self_service",
        "session_refresh",
        "sign_in_account",
        "authorize",
        "token",
        "passkey_signin",
        "organization_create",
        "email_send",
        "email_recipient",
        "password_sign_in_account",
        "password_sign_in_address",
        "email_sign_up",
        "second_factor_user",
        "second_factor_address",
        "username_change",
      ].sort(),
    );
  });

  it("refuses a wrong storage, bucket list or settings with a TypeError", async () => {
    const adapter = makeAdapter();
    await expect(checkAddressBuckets({} as never, ["callback_refusal"], "addr", settings())).rejects.toThrow(/storage/);
    await expect(checkAddressBuckets(adapter, "callback_refusal" as never, "addr", settings())).rejects.toThrow(/buckets/);
    await expect(checkAddressBuckets(adapter, ["callback_refusal"], "", settings())).rejects.toThrow(/addressHmac/);
    await expect(countRefusal(adapter, "callback_refusal", "addr", {} as never)).rejects.toThrow(/rateLimits/);
    await expect(countRefusal(adapter, "callback_refusal", "addr", null as never)).rejects.toThrow(/rateLimits/);
  });

  it("writes no log line and no error text that carries a subject", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
    const adapter = makeAdapter();
    const rateLimits = settings({ callback_refusal: { limit: 1 } });
    const subject = "subject-for-the-log-check-4242";
    await countRefusal(adapter, "callback_refusal", subject, rateLimits);
    await countRefusal(adapter, "callback_refusal", subject, rateLimits);
    await checkAddressBuckets(adapter, ["callback_refusal"], subject, rateLimits);
    const messages: string[] = [];
    for (const attempt of [
      () => bucketKey("nope" as RateLimitBucket, subject),
      () => adapter.hitRateLimit(subject, 0, 1),
      () => countRefusal(adapter, "sign_in_account" as never, subject, rateLimits),
      () => checkAddressBuckets(adapter, ["nope" as never], subject, rateLimits),
    ]) {
      try {
        await attempt();
      } catch (error) {
        messages.push((error as Error).message);
      }
    }
    expect(messages).toHaveLength(4);
    for (const message of messages) expect(message).not.toContain(subject);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

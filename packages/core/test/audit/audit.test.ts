// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0021 ARC-0014 ARC-0036 TST-0015 IMP-0033
// TST-0015: the audit event writer on the in-memory adapter and its fake clock. Each case is one named line of the
// test: every event type written once with only the allowed fields, the revoke reasons, an extra field refused with
// no value in the error and nothing written, a rolled-back operation leaving no event, retention in force when a row
// is written, the guarded sweep in batches of 1,000, one scheduled chain, and the redirect_fallback pair. Rows are
// compared with dump. Every token, hash, address and redirect value in this file is made up here. The writer's rules
// are tested on the flow function recordEvent, run as one operation through the adapter's transact (write below): the
// storage operation recordEvent takes only { type: "redirect_fallback" }, and its own cases are at the end.

import { afterEach, describe, expect, it, vi } from "vitest";
import { validateConfig, type RateLimitBucket } from "../../src/config/index.js";
import * as auditModule from "../../src/audit/index.js";
import { recordRedirectFallback } from "../../src/audit/index.js";
import type { RateLimitSettings } from "../../src/ratelimit/index.js";
import {
  EVENT_SWEEP_BATCH_SIZE,
  EVENT_SWEEP_GUARD_KEY,
  EVENT_SWEEP_IDLE_DELAY_MS,
  ensureEventSweep,
  recordEvent,
  recordSessionEvent,
} from "../../src/storage/flows/audit.js";
import {
  AUTH_EVENT_TYPES,
  REVOKE_REASONS,
  TABLE_NAMES,
  flows,
  type AuthEventInput,
  type StorageSettings,
  type Transaction,
} from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, type MemoryAdapter } from "../../src/testing/index.js";

const SECOND = 1000;
const DAY_SECONDS = 86_400;
const DAY = DAY_SECONDS * SECOND;
const fn = () => undefined;

function settings(overrides: Partial<Record<RateLimitBucket, { limit?: number; windowSeconds?: number }>> = {}): RateLimitSettings {
  return validateConfig({
    publicUrl: "https://app.example.com/auth",
    providers: [{ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn }],
    rateLimits: overrides,
  }).rateLimits;
}

function makeAdapter(retentionSeconds = DAY_SECONDS): MemoryAdapter {
  return createMemoryAdapter({ clock: createMemoryClock(), settings: { authEventsRetentionSeconds: retentionSeconds } });
}

/**
 * Writes an event the way a flow does, run as one operation of its own: the flow function recordEvent, or
 * recordSessionEvent for an event holding sessionId, which writeSessionEvents gives it. Both share the checks and the row.
 */
function write(adapter: MemoryAdapter, event: AuthEventInput & { readonly sessionId?: string }) {
  if (event !== null && typeof event === "object" && "sessionId" in event) {
    return adapter.transact((tx) => recordSessionEvent(tx, event as AuthEventInput & { readonly sessionId: string }));
  }
  return adapter.transact((tx) => flows.recordEvent(tx, event));
}

/** Runs the flow as one operation of its own whose transaction reports other settings. */
function recordWith(adapter: MemoryAdapter, overrides: Partial<StorageSettings>, event: AuthEventInput) {
  return adapter.transact((tx) => {
    const changed = new Proxy(tx, {
      get(target, prop) {
        if (prop === "settings") return { ...target.settings, ...overrides };
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
    return flows.recordEvent(changed, event);
  });
}

const WRITES = new Set(["insert", "patch", "delete", "schedule"]);

interface Counted<R> {
  readonly result: R;
  readonly reads: string[];
  readonly writes: string[];
}

/** Runs `run` as one operation on a transaction that records every read and write it makes. */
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

function snapshot(adapter: MemoryAdapter): unknown {
  return structuredClone(Object.fromEntries(TABLE_NAMES.map((name) => [name, adapter.dump(name)])));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("every event type is written once with only the allowed fields", () => {
  it("has the thirty-three event types and the eleven revoke reasons the records name, the five of the second factor and username_changed among them", () => {
    expect([...AUTH_EVENT_TYPES].sort()).toEqual(
      [
        "account_linked",
        "account_unlinked",
        "invitation_accepted",
        "invitation_created",
        "invitation_revoked",
        "member_added",
        "member_removed",
        "member_role_changed",
        "organization_created",
        "organization_deleted",
        "passkey_added",
        "passkey_removed",
        "password_changed",
        "password_disabled",
        "password_reset",
        "password_set",
        "redirect_fallback",
        "refresh_grace_reuse",
        "refresh_reuse",
        "reverified",
        "session_revoked",
        "sign_in",
        "sign_out",
        "sign_up",
        "user_banned",
        "user_deleted",
        "user_unbanned",
        "second_factor_enabled",
        "second_factor_replaced",
        "second_factor_removed",
        "backup_codes_regenerated",
        "backup_code_used",
        "username_changed",
      ].sort(),
    );
    expect([...REVOKE_REASONS].sort()).toEqual(["admin", "ban", "credential_changed", "credential_removed", "delete", "refresh_reuse", "replaced", "revoke_all", "self", "sign_failed", "sign_out"].sort());
  });

  const ACCOUNT_EVENTS: readonly string[] = ["account_linked", "account_unlinked"];
  const ORGANIZATION_EVENTS: readonly string[] = [
    "organization_created",
    "organization_deleted",
    "member_added",
    "member_removed",
    "member_role_changed",
    "invitation_created",
    "invitation_revoked",
    "invitation_accepted",
  ];

  it.each(ORGANIZATION_EVENTS)("%s: needs organizationId, and keeps it beside the user", async (type) => {
    const adapter = makeAdapter();
    await expect(adapter.transact((tx) => flows.recordEvent(tx, { type: type as never, userId: "user-1" }))).rejects.toThrow(
      new TypeError("recordEvent: organizationId must be a non-empty string"),
    );
    await adapter.transact((tx) => flows.recordEvent(tx, { type: type as never, userId: "user-1", organizationId: "org-1" }));
    const rows = adapter.dump("authEvents");
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "organizationId", "type", "userId"]);
  });

  it("refuses organizationId on any other event", async () => {
    const adapter = makeAdapter();
    await expect(adapter.transact((tx) => flows.recordEvent(tx, { type: "sign_out", userId: "user-1", organizationId: "org-1" }))).rejects.toThrow(
      new TypeError("recordEvent: organizationId is allowed only on the organisation events"),
    );
    expect(adapter.dump("authEvents")).toHaveLength(0);
  });

  it.each(
    AUTH_EVENT_TYPES.filter((type) => type !== "session_revoked" && !ACCOUNT_EVENTS.includes(type) && !ORGANIZATION_EVENTS.includes(type)),
  )("%s: one row with type, userId, sessionId, at and expiresAt and nothing else", async (type) => {
    const adapter = makeAdapter();
    const at = adapter.clock.now();
    expect(await write(adapter, { type, userId: "user-1", sessionId: "session-1" })).toEqual({ outcome: "recorded" });
    const rows = adapter.dump("authEvents");
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "sessionId", "type", "userId"]);
    expect(rows[0]).toMatchObject({ type, userId: "user-1", sessionId: "session-1", at, expiresAt: at + DAY });
  });

  it("writes only the fields given: a bare event has type, at and expiresAt, and an undefined field counts as not given", async () => {
    const adapter = makeAdapter();
    await adapter.recordEvent({ type: "redirect_fallback" });
    await write(adapter, { type: "sign_out", userId: undefined, reason: undefined });
    for (const row of adapter.dump("authEvents")) expect(Object.keys(row).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "type"]);
  });

  it.each(REVOKE_REASONS)("session_revoked with reason %s keeps the reason, replaced included", async (reason) => {
    const adapter = makeAdapter();
    await write(adapter, { type: "session_revoked", userId: "user-1", sessionId: "session-1", reason });
    const rows = adapter.dump("authEvents");
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "reason", "sessionId", "type", "userId"]);
    expect(rows[0]).toMatchObject({ type: "session_revoked", reason });
  });

  it("sets at from the transaction's clock and never takes it, or expiresAt, from the caller", async () => {
    const adapter = makeAdapter();
    adapter.clock.advance(12_345);
    const at = adapter.clock.now();
    await write(adapter, { type: "sign_in" });
    expect(adapter.dump("authEvents")[0]).toMatchObject({ at, expiresAt: at + DAY });
    for (const field of ["at", "expiresAt"]) {
      await expect(write(adapter, { type: "sign_in", [field]: 1 } as never)).rejects.toThrow(TypeError);
    }
    expect(adapter.dump("authEvents")).toHaveLength(1);
  });
});

describe("what is refused", () => {
  const unique = () => crypto.randomUUID();
  const token = unique();
  const tokenHash = unique();
  const address = `${unique()}.addr`;
  const redirect = `https://${unique()}.example.net/next`;

  it.each([
    ["a token", "token", token],
    ["a token hash", "tokenHash", tokenHash],
    ["an address", "address", address],
    ["a redirect value", "redirect", redirect],
    ["a refresh token", "refreshToken", token],
  ])("refuses an extra field carrying %s, with none of it in the error text, and writes nothing", async (_label, field, value) => {
    const adapter = makeAdapter();
    const before = snapshot(adapter);
    const error = await write(adapter, { type: "sign_in", userId: "user-1", [field]: value } as never).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    const message = (error as Error).message;
    expect(message).toContain(`"${field}"`);
    for (const secret of [token, tokenHash, address, redirect, value]) expect(message).not.toContain(secret);
    expect(snapshot(adapter)).toEqual(before);
    expect(adapter.jobs.list()).toEqual([]);
  });

  it("refuses an extra symbol or non-enumerable property too, naming it without its value", async () => {
    const adapter = makeAdapter();
    const hidden: Record<string | symbol, unknown> = { type: "sign_in" };
    Object.defineProperty(hidden, "secret", { value: token, enumerable: false });
    const hiddenError = await write(adapter, hidden as never).then(() => null, (caught: unknown) => caught);
    expect(hiddenError).toBeInstanceOf(TypeError);
    expect((hiddenError as Error).message).toContain('"secret"');
    expect((hiddenError as Error).message).not.toContain(token);
    const symbolError = await write(adapter, { type: "sign_in", [Symbol("s")]: token } as never).then(() => null, (caught: unknown) => caught);
    expect(symbolError).toBeInstanceOf(TypeError);
    expect((symbolError as Error).message).toContain("symbol property");
    expect((symbolError as Error).message).not.toContain(token);
    expect(adapter.dump("authEvents")).toEqual([]);
  });

  it.each([
    ["type", { type: "password_typed" }],
    ["type", { type: undefined }],
    ["type", { type: 5 }],
    ["type", {}],
    ["userId", { type: "sign_in", userId: "" }],
    ["userId", { type: "sign_in", userId: 7 }],
    ["userId", { type: "sign_in", userId: null }],
    ["sessionId", { type: "sign_in", sessionId: "" }],
    ["sessionId", { type: "sign_in", sessionId: { id: "s" } }],
    ["reason", { type: "session_revoked", reason: "because" }],
    ["reason", { type: "session_revoked", reason: 3 }],
    ["reason", { type: "sign_in", reason: "admin" }],
    ["reason", { type: "user_banned", reason: "ban" }],
    ["reason", { type: "session_revoked" }],
    ["event", null],
    ["event", "sign_in"],
  ])("throws a TypeError naming %s for %j and writes nothing", async (name, event) => {
    const adapter = makeAdapter();
    const error = await write(adapter, event as never).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toContain(name);
    expect(snapshot(adapter)).toEqual(snapshot(makeAdapter()));
  });

  it("never quotes a refused value of type, userId, sessionId or reason", async () => {
    const adapter = makeAdapter();
    const attempts: unknown[] = [
      { type: token },
      { type: "sign_in", userId: 12345 },
      { type: "sign_in", sessionId: ["x", token] },
      { type: "session_revoked", reason: token },
      { type: "sign_in", reason: token },
    ];
    for (const attempt of attempts) {
      const error = await write(adapter, attempt as never).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).not.toContain(token);
      expect((error as Error).message).not.toContain("12345");
    }
    expect(adapter.dump("authEvents")).toEqual([]);
  });

  it("reads each property of the event once and uses that copy for the check and the write", async () => {
    const adapter = makeAdapter();
    const reads: Record<string, number> = {};
    const event: Record<string, unknown> = {};
    const answers: Record<string, [unknown, unknown]> = {
      type: ["sign_in", "not_a_type"],
      userId: ["user-first", ""],
      sessionId: ["session-first", ""],
    };
    for (const [key, [first, later]] of Object.entries(answers)) {
      Object.defineProperty(event, key, {
        enumerable: true,
        get() {
          reads[key] = (reads[key] ?? 0) + 1;
          return reads[key] === 1 ? first : later;
        },
      });
    }
    await write(adapter, event as never);
    expect(reads).toEqual({ type: 1, userId: 1, sessionId: 1 });
    expect(adapter.dump("authEvents")[0]).toMatchObject({ type: "sign_in", userId: "user-first", sessionId: "session-first" });
  });
});

describe("the same operation as the change", () => {
  it("an operation that writes a row and an event and then throws leaves neither", async () => {
    const adapter = makeAdapter();
    const boom = new Error("the change failed after its event");
    const error = await adapter
      .transact(async (tx) => {
        await tx.insert("rateLimits", { key: "k", windowStart: 0, count: 1, expiresAt: 1 });
        await recordEvent(tx, { type: "user_banned", userId: "user-1" });
        throw boom;
      })
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(error).toBe(boom);
    expect(adapter.dump("authEvents")).toEqual([]);
    expect(adapter.dump("rateLimits")).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);
  });

  it("an operation that commits keeps its row, its event and the sweep it scheduled together", async () => {
    const adapter = makeAdapter();
    await adapter.transact(async (tx) => {
      await tx.insert("rateLimits", { key: "k", windowStart: 0, count: 1, expiresAt: 1 });
      await recordEvent(tx, { type: "user_banned", userId: "user-1" });
    });
    expect(adapter.dump("rateLimits")).toHaveLength(1);
    expect(adapter.dump("authEvents")).toHaveLength(1);
    expect(adapter.jobs.list()).toHaveLength(1);
  });

  it("a refused event inside a larger operation discards the operation's other writes when the error is not caught", async () => {
    const adapter = makeAdapter();
    await expect(
      adapter.transact(async (tx) => {
        await tx.insert("rateLimits", { key: "k", windowStart: 0, count: 1, expiresAt: 1 });
        await recordEvent(tx, { type: "sign_in", extra: "x" } as never);
      }),
    ).rejects.toThrow(TypeError);
    expect(adapter.dump("rateLimits")).toEqual([]);
  });
});

describe("retention", () => {
  it("gives each row the retention in force when it was written, and a change rewrites nothing", async () => {
    const adapter = makeAdapter(DAY_SECONDS);
    const first = adapter.clock.now();
    await write(adapter, { type: "sign_in", userId: "first" });
    adapter.clock.advance(DAY);
    const second = adapter.clock.now();
    await write(adapter, { type: "sign_in", userId: "second" });
    const beforeChange = structuredClone(adapter.dump("authEvents"));
    expect(beforeChange.map((row) => row.expiresAt)).toEqual([first + DAY, second + DAY]);

    adapter.clock.advance(3_600_000);
    const third = adapter.clock.now();
    await recordWith(adapter, { authEventsRetentionSeconds: 3 * DAY_SECONDS }, { type: "sign_in", userId: "third" });
    const rows = adapter.dump("authEvents");
    expect(rows.slice(0, 2)).toEqual(beforeChange);
    expect(rows[2]).toMatchObject({ userId: "third", at: third, expiresAt: third + 3 * DAY });

    // The clock is past the first row's expiresAt only: the sweep removes it and keeps the others.
    expect(adapter.clock.now()).toBeGreaterThan(first + DAY);
    expect(adapter.clock.now()).toBeLessThan(second + DAY);
    expect(await adapter.sweepAuthEvents()).toMatchObject({ outcome: "swept", deleted: 1 });
    const left = adapter.dump("authEvents");
    expect(left.map((row) => row.userId)).toEqual(["second", "third"]);
    expect(left[0]!.expiresAt).toBe(second + DAY);
    expect(left[1]!.expiresAt).toBe(third + 3 * DAY);
  });

  it("removes a row whose expiresAt is the sweep's own time and keeps one a millisecond later", async () => {
    const adapter = makeAdapter();
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      await tx.insert("authEvents", { type: "sign_in", at: now - 5, expiresAt: now });
      await tx.insert("authEvents", { type: "sign_out", at: now - 5, expiresAt: now + 1 });
    });
    expect(await adapter.sweepAuthEvents()).toEqual({ outcome: "swept", deleted: 1, more: false });
    expect(adapter.dump("authEvents").map((row) => row.type)).toEqual(["sign_out"]);
  });
});

describe("reads and writes of one recordEvent", () => {
  it("with no sweep pending it schedules one and records the guard; with one pending it only reads the guard", async () => {
    const adapter = makeAdapter();
    const without = await counted(adapter, (tx) => flows.recordEvent(tx, { type: "sign_in" }));
    expect(without.reads).toEqual([`query cleanupJobs by_key ["${EVENT_SWEEP_GUARD_KEY}"]`]);
    expect(without.writes).toEqual(["insert authEvents", "schedule ", "insert cleanupJobs"]);
    const withPending = await counted(adapter, (tx) => flows.recordEvent(tx, { type: "sign_out" }));
    expect(withPending.reads).toEqual([`query cleanupJobs by_key ["${EVENT_SWEEP_GUARD_KEY}"]`, "jobPending job"]);
    expect(withPending.writes).toEqual(["insert authEvents"]);
    expect(adapter.jobs.list()).toHaveLength(1);
  });
});

describe("the sweep", () => {
  /** Rows seeded straight into the table; with `chain` the sweep chain is started the way a first event starts it. */
  async function seed(adapter: MemoryAdapter, expired: number, live: number, chain = true): Promise<void> {
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      for (let i = 0; i < expired; i += 1) await tx.insert("authEvents", { type: "sign_in", at: now - 10_000, expiresAt: now - 1 - (i % 50) });
      for (let i = 0; i < live; i += 1) await tx.insert("authEvents", { type: "sign_out", at: now, expiresAt: now + 5000 });
    });
    if (chain) await adapter.transact((tx) => ensureEventSweep(tx));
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
      expect(job?.job).toEqual({ operation: "sweepAuthEvents" });
      remaining.push(adapter.dump("authEvents").length);
      expect(adapter.jobs.list()).toHaveLength(1);
      delays.push(adapter.jobs.list()[0]!.runAt - now);
    }
    expect(remaining).toEqual([2507 - EVENT_SWEEP_BATCH_SIZE, 2507 - 2 * EVENT_SWEEP_BATCH_SIZE, 7]);
    expect(delays).toEqual([0, 0, EVENT_SWEEP_IDLE_DELAY_MS]);
    expect(adapter.dump("authEvents").every((row) => row.type === "sign_out")).toBe(true);
    expect(adapter.dump("cleanupJobs")).toEqual([expect.objectContaining({ key: EVENT_SWEEP_GUARD_KEY, jobId: adapter.jobs.list()[0]!.id })]);
  });

  it("reports deleted and more on the outcome of a run", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 1001, 1, false);
    expect(await adapter.sweepAuthEvents()).toEqual({ outcome: "swept", deleted: 1000, more: true });
    expect(await adapter.sweepAuthEvents()).toEqual({ outcome: "swept", deleted: 1, more: false });
  });

  it("deletes exactly 1,000 and reports more when exactly 1,000 were expired; the next run then clears the record", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 1000, 0, false);
    expect(await adapter.sweepAuthEvents()).toEqual({ outcome: "swept", deleted: 1000, more: true });
    expect(adapter.jobs.list().map((job) => job.runAt - adapter.clock.now())).toEqual([0]);
    expect(await adapter.jobs.runNext()).not.toBeNull();
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);
  });

  it("clears the record when no rows remain, and a later event starts a new chain", async () => {
    const adapter = makeAdapter();
    await seed(adapter, 3, 1);
    await adapter.jobs.runNext();
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
    adapter.clock.advance(6000);
    expect(await adapter.jobs.runNext()).not.toBeNull();
    expect(adapter.dump("authEvents")).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
    expect(adapter.jobs.list()).toEqual([]);

    await write(adapter, { type: "sign_in" });
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
  });

  it("does nothing, and schedules nothing, when there are no rows at all", async () => {
    const adapter = makeAdapter();
    expect(await adapter.sweepAuthEvents()).toEqual({ outcome: "swept", deleted: 0, more: false });
    expect(adapter.jobs.list()).toEqual([]);
    expect(adapter.dump("cleanupJobs")).toEqual([]);
  });

  it("touches only the authEvents table and its own guard: a limiter row and the limiter's guard stay", async () => {
    const adapter = makeAdapter();
    const now = adapter.clock.now();
    await adapter.transact(async (tx) => {
      await tx.insert("rateLimits", { key: "expired:limiter", windowStart: now - 9, count: 1, expiresAt: now - 1 });
      await tx.insert("cleanupJobs", { key: "ratelimit_sweep", jobId: "job:other" });
    });
    await seed(adapter, 2, 0);
    await adapter.jobs.runNext();
    expect(adapter.dump("rateLimits")).toHaveLength(1);
    expect(adapter.dump("cleanupJobs").map((row) => row.key)).toContain("ratelimit_sweep");
  });
});

describe("one scheduled chain", () => {
  it("two triggers in one operation leave one scheduled job and one guard record naming it", async () => {
    const adapter = makeAdapter();
    await adapter.transact(async (tx) => {
      await ensureEventSweep(tx);
      await ensureEventSweep(tx);
    });
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toEqual([expect.objectContaining({ key: EVENT_SWEEP_GUARD_KEY, jobId: adapter.jobs.list()[0]!.id })]);
  });

  it("two events in one operation leave one scheduled job", async () => {
    const adapter = makeAdapter();
    await adapter.transact(async (tx) => {
      await recordEvent(tx, { type: "sign_in" });
      await recordEvent(tx, { type: "sign_out" });
    });
    expect(adapter.dump("authEvents")).toHaveLength(2);
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
  });

  it("two triggers in two operations leave one scheduled job", async () => {
    const adapter = makeAdapter();
    await write(adapter, { type: "sign_in" });
    await write(adapter, { type: "sign_out" });
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")).toHaveLength(1);
    expect(adapter.dump("authEvents")).toHaveLength(2);
  });

  it("two triggers started together leave one scheduled job", async () => {
    const adapter = makeAdapter();
    await Promise.all([write(adapter, { type: "sign_in" }), write(adapter, { type: "sign_out" }), adapter.transact((tx) => ensureEventSweep(tx))]);
    expect(adapter.jobs.list()).toHaveLength(1);
  });

  it("replaces a guard that names a job no longer pending, and patches the record rather than adding one", async () => {
    const adapter = makeAdapter();
    await adapter.transact((tx) => tx.insert("cleanupJobs", { key: EVENT_SWEEP_GUARD_KEY, jobId: "job:gone" }));
    await write(adapter, { type: "sign_in" });
    expect(adapter.jobs.list()).toHaveLength(1);
    const guards = adapter.dump("cleanupJobs");
    expect(guards).toHaveLength(1);
    expect(guards[0]?.jobId).toBe(adapter.jobs.list()[0]!.id);
  });

  it("keeps one chain through a run: the successor replaces the job that ran, and a new event adds no job", async () => {
    const adapter = makeAdapter(1);
    await write(adapter, { type: "sign_in" });
    await adapter.jobs.runNext();
    expect(adapter.jobs.list()).toHaveLength(1);
    await write(adapter, { type: "sign_out" });
    expect(adapter.jobs.list()).toHaveLength(1);
    expect(adapter.dump("cleanupJobs")[0]?.jobId).toBe(adapter.jobs.list()[0]!.id);
  });

  it("keeps the event chain apart from the limiter's: each has its own guard record and job", async () => {
    const adapter = makeAdapter();
    await adapter.hitRateLimit("k", 1, 60);
    await write(adapter, { type: "sign_in" });
    expect(adapter.dump("cleanupJobs").map((row) => row.key).sort()).toEqual([EVENT_SWEEP_GUARD_KEY, "ratelimit_sweep"]);
    expect(adapter.jobs.list().map((job) => job.job.operation).sort()).toEqual(["sweepAuthEvents", "sweepRateLimits"]);
  });
});

describe("the redirect_fallback pair", () => {
  it("records 100 events from 100 addresses in one window; the 101st address returns false and writes no event and no limiter row", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings();
    expect(rateLimits.redirect_fallback_site).toEqual({ limit: 100, windowSeconds: 600 });
    expect(rateLimits.redirect_fallback).toMatchObject({ limit: 1, windowSeconds: 600 });
    for (let i = 0; i < 100; i += 1) expect(await recordRedirectFallback(adapter, `addr-${i}`, rateLimits), `address ${i}`).toBe(true);
    expect(adapter.dump("authEvents")).toHaveLength(100);
    expect(adapter.dump("authEvents").every((row) => row.type === "redirect_fallback")).toBe(true);
    expect(adapter.dump("rateLimits")).toHaveLength(101);

    const before = snapshot(adapter);
    expect(await recordRedirectFallback(adapter, "addr-100", rateLimits)).toBe(false);
    expect(await recordRedirectFallback(adapter, "addr-101", rateLimits)).toBe(false);
    expect(adapter.dump("authEvents")).toHaveLength(100);
    expect(adapter.dump("rateLimits").some((row) => row.key.includes("addr-100") || row.key.includes("addr-101"))).toBe(false);
    expect(snapshot(adapter)).toEqual(before);
  });

  it("a second fallback from one address in the same window writes no event, and the address bucket is not hit when the site bucket refuses", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings();
    expect(await recordRedirectFallback(adapter, "addr-a", rateLimits)).toBe(true);
    expect(await recordRedirectFallback(adapter, "addr-a", rateLimits)).toBe(false);
    expect(adapter.dump("authEvents")).toHaveLength(1);
    expect(await recordRedirectFallback(adapter, "addr-b", rateLimits)).toBe(true);
    expect(adapter.dump("authEvents")).toHaveLength(2);
    adapter.clock.advance(600 * SECOND);
    expect(await recordRedirectFallback(adapter, "addr-a", rateLimits)).toBe(true);
    expect(adapter.dump("authEvents")).toHaveLength(3);
  });

  it("hits the site bucket first with subject all, then the address bucket, then writes the event; it never throws for a tripped limit", async () => {
    const calls: string[] = [];
    const storage = {
      hitRateLimit: async (key: string) => {
        calls.push(`hit ${key}`);
        return { outcome: "allowed" as const, count: 1 };
      },
      recordEvent: async (event: AuthEventInput) => {
        calls.push(`event ${event.type}`);
        return { outcome: "recorded" as const };
      },
    };
    expect(await recordRedirectFallback(storage, "addr-x", settings())).toBe(true);
    expect(calls).toEqual(["hit redirect_fallback_site:all", "hit redirect_fallback:addr-x", "event redirect_fallback"]);

    calls.length = 0;
    const refuseSite = { ...storage, hitRateLimit: async (key: string) => (calls.push(`hit ${key}`), { outcome: "rate_limited" as const, retryAfterSeconds: 5 }) };
    expect(await recordRedirectFallback(refuseSite, "addr-x", settings())).toBe(false);
    expect(calls).toEqual(["hit redirect_fallback_site:all"]);

    calls.length = 0;
    const refuseAddress = {
      ...storage,
      hitRateLimit: async (key: string) => (
        calls.push(`hit ${key}`),
        key.startsWith("redirect_fallback:") ? { outcome: "rate_limited" as const, retryAfterSeconds: 5 } : { outcome: "allowed" as const, count: 1 }
      ),
    };
    expect(await recordRedirectFallback(refuseAddress, "addr-x", settings())).toBe(false);
    expect(calls).toEqual(["hit redirect_fallback_site:all", "hit redirect_fallback:addr-x"]);
  });

  it("uses the limits of the configuration it is given", async () => {
    const adapter = makeAdapter();
    const rateLimits = settings({ redirect_fallback_site: { limit: 2, windowSeconds: 60 } });
    expect(await recordRedirectFallback(adapter, "a", rateLimits)).toBe(true);
    expect(await recordRedirectFallback(adapter, "b", rateLimits)).toBe(true);
    expect(await recordRedirectFallback(adapter, "c", rateLimits)).toBe(false);
    expect(adapter.dump("authEvents")).toHaveLength(2);
  });

  it("refuses a wrong storage, address or settings with a TypeError that holds no address", async () => {
    const adapter = makeAdapter();
    const address = "address-text-that-must-not-appear";
    await expect(recordRedirectFallback({} as never, address, settings())).rejects.toThrow(/storage/);
    await expect(recordRedirectFallback({ hitRateLimit: fn } as never, address, settings())).rejects.toThrow(/storage/);
    await expect(recordRedirectFallback(adapter, "", settings())).rejects.toThrow(/addressHmac/);
    await expect(recordRedirectFallback(adapter, 5 as never, settings())).rejects.toThrow(/addressHmac/);
    for (const bad of [{}, null, { redirect_fallback_site: { limit: 1, windowSeconds: 1 } }]) {
      const error = await recordRedirectFallback(adapter, address, bad as never).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("rateLimits");
      expect((error as Error).message).not.toContain(address);
    }
    expect(snapshot(adapter)).toEqual(snapshot(makeAdapter()));
  });

  it("exports only recordRedirectFallback", () => {
    expect(Object.keys(auditModule)).toEqual(["recordRedirectFallback"]);
  });
});

describe("nothing logs", () => {
  it("writes no console output on a write, a refusal, a sweep or a fallback", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
    const adapter = makeAdapter();
    await write(adapter, { type: "sign_in", userId: "user-1" });
    await write(adapter, { type: "sign_in", token: "t" } as never).catch(() => undefined);
    await adapter.sweepAuthEvents();
    await recordRedirectFallback(adapter, "addr", settings());
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("the storage operation recordEvent", () => {
  it("records { type: \"redirect_fallback\" } with at and expiresAt from the clock and the retention setting", async () => {
    const adapter = makeAdapter();
    const at = adapter.clock.now();
    expect(await adapter.recordEvent({ type: "redirect_fallback" })).toEqual({ outcome: "recorded" });
    const rows = adapter.dump("authEvents");
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "type"]);
    expect(rows[0]).toMatchObject({ type: "redirect_fallback", at, expiresAt: at + DAY });
    expect(adapter.jobs.list()).toHaveLength(1);
  });

  const unique = crypto.randomUUID();
  it.each([
    ["another event type", { type: "sign_in" }],
    ["a session_revoked event", { type: "session_revoked", reason: "admin" }],
    ["a user id beside the type", { type: "redirect_fallback", userId: "x" }],
    ["an extra field", { type: "redirect_fallback", note: unique }],
    ["an extra symbol", { type: "redirect_fallback", [Symbol("s")]: unique }],
    ["no type", {}],
    ["null", null],
    ["a string", "redirect_fallback"],
    ["an array", ["redirect_fallback"]],
  ])("refuses %s with a TypeError naming the event and quoting no value, and writes nothing", async (_label, event) => {
    const adapter = makeAdapter();
    const error = await adapter.recordEvent(event as never).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toContain("event");
    expect((error as Error).message).not.toContain(unique);
    expect(snapshot(adapter)).toEqual(snapshot(makeAdapter()));
    expect(adapter.jobs.list()).toEqual([]);
  });

  it("refuses a getter for type without writing, and passes the flow its own object", async () => {
    const adapter = makeAdapter();
    let reads = 0;
    const event = {};
    Object.defineProperty(event, "type", { enumerable: true, get: () => (reads += 1) === 1 ? "redirect_fallback" : "sign_in" });
    await adapter.recordEvent(event as never);
    expect(adapter.dump("authEvents").map((row) => row.type)).toEqual(["redirect_fallback"]);
  });
});

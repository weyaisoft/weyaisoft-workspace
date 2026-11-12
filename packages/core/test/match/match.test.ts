// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0066 REQ-0081 TST-0073
// TST-0073: the refresh value matcher over the in-memory adapter. Each case seeds a user and a session row through
// the adapter, builds every candidate with verifyRefresh from a real token made with a MAC key generated here, runs
// matchRefresh inside one adapter transaction wrapped to count its reads and writes, and checks with dump that no
// table and no job changed.

import { beforeAll, describe, expect, it } from "vitest";
import { importHmacKey, newNonce, newSessionId, randomBytes, refreshToken, verifyRefresh } from "../../src/crypto/index.js";
import { matchRefresh, sessionIsLive, type RefreshMatch } from "../../src/storage/flows/match.js";
import {
  TABLE_NAMES,
  type SessionFields,
  type Transaction,
  type UserFields,
  type VerifiedCandidate,
} from "../../src/storage/index.js";
import { createMemoryAdapter, type MemoryAdapter } from "../../src/testing/index.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
/** The session's current generation in every case. */
const C = 3;
const READS = ["query sessions by_sessionId", "get users"];
const WRITES = new Set(["insert", "patch", "delete", "schedule"]);

let key: CryptoKey;
beforeAll(async () => {
  key = await importHmacKey(randomBytes(32));
});

/** A real token for the session on that generation, verified the way the route handler verifies it. */
async function candidate(sid: string, generation: number, nonce: string = newNonce()): Promise<VerifiedCandidate> {
  const verified = await verifyRefresh(key, await refreshToken(key, sid, generation, nonce), sid);
  if (verified === null) throw new Error("test setup: a freshly made token did not verify");
  return verified;
}

interface World {
  readonly adapter: MemoryAdapter;
  readonly sid: string;
  readonly sessionDocId: string;
  readonly userId: string;
  /** The time the rows were seeded at, which is also previousUsedAt unless a case changes it. */
  readonly t0: number;
  /** Generation C, its hash in currentNonceHashes. */
  readonly current: VerifiedCandidate;
  /** The same token verified again: an exact duplicate of `current`, as a separate value. */
  readonly currentAgain: VerifiedCandidate;
  /** Generation C-1, its hash the row's previousNonceHash. */
  readonly previous: VerifiedCandidate;
  /** Generation C-1, a sibling dropped by the last normal rotation. */
  readonly sibling: VerifiedCandidate;
  /** Generation C-2 and C-3: below C-1. */
  readonly old: VerifiedCandidate;
  readonly older: VerifiedCandidate;
  /** Generation C with a nonce the row does not hold. */
  readonly unheld: VerifiedCandidate;
  /** Valid tokens on generations above C. */
  newer(count: number): Promise<VerifiedCandidate[]>;
}

interface Setup {
  readonly grace?: number;
  readonly user?: Partial<UserFields>;
  readonly session?: Partial<SessionFields>;
}

async function setup(options: Setup = {}): Promise<World> {
  const adapter = createMemoryAdapter({ settings: { refreshReuseGraceSeconds: options.grace ?? 30 } });
  const sid = newSessionId();
  const t0 = adapter.clock.now();
  const currentNonce = newNonce();
  const current = await candidate(sid, C, currentNonce);
  const world = {
    adapter,
    sid,
    t0,
    current,
    currentAgain: await candidate(sid, C, currentNonce),
    previous: await candidate(sid, C - 1),
    sibling: await candidate(sid, C - 1),
    old: await candidate(sid, C - 2),
    older: await candidate(sid, C - 3),
    unheld: await candidate(sid, C),
    newer: (count: number) => Promise.all(Array.from({ length: count }, (_, i) => candidate(sid, C + 1 + (i % 3)))),
  };
  const createdAt = t0 - DAY;
  const { userId, sessionDocId } = await adapter.transact(async (tx) => {
    const userId = await tx.insert("users", {
      displayName: "Test User",
      avatarUrl: null,
      createdAt,
      updatedAt: createdAt,
      publicMetadata: {},
      privateMetadata: {},
      ...options.user,
    });
    const sessionDocId = await tx.insert("sessions", {
      sessionId: sid,
      userId,
      createdAt,
      lastActiveAt: t0,
      expiresAt: createdAt + 30 * DAY,
      purgeAt: createdAt + 120 * DAY,
      eventsUntil: createdAt + 90 * DAY,
      userAgent: "test agent",
      currentGeneration: C,
      currentNonceHashes: [current.nonceHash],
      previousNonceHash: world.previous.nonceHash,
      previousUsedAt: t0,
      ...options.session,
    });
    return { userId, sessionDocId };
  });
  return { ...world, userId, sessionDocId };
}

/** The data calls of the Transaction interface: every read and every write a flow can make. */
const DATA_CALLS = new Set(["get", "query", "insert", "patch", "delete", "schedule", "jobPending"]);

/** The transaction with every read and write call recorded as "method table [index]". */
function counting(tx: Transaction, calls: string[]): Transaction {
  return new Proxy(tx, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (typeof property !== "string" || !DATA_CALLS.has(property)) return (value as (...a: unknown[]) => unknown).bind(target);
      return (...args: unknown[]) => {
        const [table, index] = args;
        calls.push([String(property), typeof table === "string" ? table : "", property === "query" ? String(index) : ""].join(" ").trim());
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

function snapshot(adapter: MemoryAdapter): string {
  return JSON.stringify({ tables: TABLE_NAMES.map((table) => adapter.dump(table)), jobs: adapter.jobs.list() });
}

/** Runs matchRefresh in one adapter transaction and checks it wrote nothing; returns the outcome and the calls it made. */
async function run(
  world: World,
  candidates: readonly VerifiedCandidate[],
  sessionId: string = world.sid,
): Promise<{ result: RefreshMatch; calls: string[] }> {
  const before = snapshot(world.adapter);
  const calls: string[] = [];
  const result = await world.adapter.transact((tx) => matchRefresh(counting(tx, calls), sessionId, candidates));
  expect(calls.filter((call) => WRITES.has(call.split(" ")[0] as string))).toEqual([]);
  expect(snapshot(world.adapter)).toBe(before);
  return { result, calls };
}

/** The outcome, with the reads of one session and its user and the rows handed back equal to the stored ones. */
async function expectOutcome(world: World, candidates: readonly VerifiedCandidate[], outcome: "none" | "not_live" | "reuse"): Promise<void> {
  const { result, calls } = await run(world, candidates);
  expect(calls).toEqual(READS);
  expect(result.outcome).toBe(outcome);
  expect(result.session).toEqual(world.adapter.dump("sessions")[0]);
  expect(result.user).toEqual(world.adapter.dump("users")[0]);
}

async function expectMatch(
  world: World,
  candidates: readonly VerifiedCandidate[],
  kind: "current" | "grace",
  matched: VerifiedCandidate,
): Promise<void> {
  const { result, calls } = await run(world, candidates);
  expect(calls).toEqual(READS);
  expect(result.outcome).toBe("match");
  if (result.outcome !== "match") return;
  expect(result.kind).toBe(kind);
  expect(result.candidate).toBe(matched);
  expect(result.session).toEqual(world.adapter.dump("sessions")[0]);
  expect(result.user).toEqual(world.adapter.dump("users")[0]);
}

/** `count` valid newer-generation candidates with `token` placed at the 1-based `place`. */
async function placed(world: World, token: VerifiedCandidate, place: number, count: number): Promise<VerifiedCandidate[]> {
  const list = await world.newer(count - 1);
  list.splice(place - 1, 0, token);
  return list;
}

describe("matchRefresh: current tokens", () => {
  it("matches the current token alone with one session read and one user read", async () => {
    const world = await setup();
    await expectMatch(world, [world.current], "current", world.current);
  });

  it("matches the current token behind 5 valid newer-generation candidates", async () => {
    const world = await setup();
    await expectMatch(world, await placed(world, world.current, 6, 6), "current", world.current);
  });

  it("matches the current token behind 50 valid newer-generation candidates, with the same two reads", async () => {
    const world = await setup();
    await expectMatch(world, await placed(world, world.current, 51, 51), "current", world.current);
  });

  it("gives none for a candidate on generation c+1 alone", async () => {
    const world = await setup();
    await expectOutcome(world, await world.newer(1), "none");
  });

  it("gives none for an empty candidate list after reading the session and its user", async () => {
    const world = await setup();
    await expectOutcome(world, [], "none");
  });

  it("treats a current-generation candidate whose nonce hash the row does not hold as reuse", async () => {
    const world = await setup();
    await expectOutcome(world, [world.unheld], "reuse");
  });

  it("treats a current token beside an unheld current-generation nonce as reuse, in either order", async () => {
    const world = await setup();
    await expectOutcome(world, [world.current, world.unheld], "reuse");
    await expectOutcome(world, [world.unheld, world.current], "reuse");
  });
});

describe("matchRefresh: the grace window", () => {
  it("accepts the previous token inside the window (29 seconds of 30)", async () => {
    const world = await setup({ grace: 30 });
    world.adapter.clock.advance(29 * SECOND);
    await expectMatch(world, [world.previous], "grace", world.previous);
  });

  it("accepts the previous token at the window's last instant and refuses it one millisecond later", async () => {
    const world = await setup({ grace: 30 });
    world.adapter.clock.set(world.t0 + 30 * SECOND);
    await expectMatch(world, [world.previous], "grace", world.previous);
    world.adapter.clock.set(world.t0 + 30 * SECOND + 1);
    await expectOutcome(world, [world.previous], "reuse");
  });

  it("treats the previous token just outside the window (31 seconds of 30) as reuse", async () => {
    const world = await setup({ grace: 30 });
    world.adapter.clock.advance(31 * SECOND);
    await expectOutcome(world, [world.previous], "reuse");
  });

  it("treats the previous token as reuse at once with the window at 0", async () => {
    const world = await setup({ grace: 0 });
    await expectOutcome(world, [world.previous], "reuse");
  });

  it("treats a dropped sibling of the previous generation inside the window as reuse", async () => {
    const world = await setup({ grace: 30 });
    world.adapter.clock.advance(5 * SECOND);
    await expectOutcome(world, [world.sibling], "reuse");
  });

  it("never gives grace when previousUsedAt or previousNonceHash is missing", async () => {
    const noTime = await setup({ grace: 30, session: { previousUsedAt: undefined } });
    await expectOutcome(noTime, [noTime.previous], "reuse");
    const noHash = await setup({ grace: 30, session: { previousNonceHash: undefined } });
    await expectOutcome(noHash, [noHash.previous], "reuse");
  });

  it("treats the previous token as reuse, never grace, when the clock has stepped back before previousUsedAt", async () => {
    const world = await setup({ grace: 30 });
    world.adapter.clock.set(world.t0 - 1);
    await expectOutcome(world, [world.previous], "reuse");
    world.adapter.clock.set(world.t0 - 10 * SECOND);
    await expectOutcome(world, [world.previous], "reuse");
  });

  it("matches the first current or grace candidate in order when no reuse is present", async () => {
    const world = await setup({ grace: 30 });
    await expectMatch(world, [world.previous, world.current], "grace", world.previous);
    await expectMatch(world, [world.current, world.previous], "current", world.current);
    await expectMatch(world, [...(await world.newer(3)), world.previous, world.current], "grace", world.previous);
  });
});

describe("matchRefresh: superseded tokens", () => {
  for (const place of [1, 5, 50]) {
    it(`treats an old token (below c-1) in place ${place} of 50 as reuse`, async () => {
      const world = await setup();
      await expectOutcome(world, await placed(world, world.old, place, 50), "reuse");
    });
  }

  it("treats the victim's old token as reuse after a thief has rotated and the window has passed", async () => {
    // The victim held `previous` while generation C-1 was current; the thief presented it and rotated to C at t0.
    const world = await setup({ grace: 30 });
    world.adapter.clock.advance(10 * MINUTE);
    await expectOutcome(world, [world.previous], "reuse");
  });

  it("treats the victim's old token as reuse after a thief has rotated twice, inside the window", async () => {
    // The thief rotated from the victim's generation C-2 token to C-1 and then to C, so previousNonceHash is the thief's.
    const world = await setup({ grace: 30 });
    world.adapter.clock.advance(SECOND);
    await expectOutcome(world, [world.old], "reuse");
  });

  it("treats a live and an old token together as reuse, in either order", async () => {
    const world = await setup({ grace: 30 });
    await expectOutcome(world, [world.current, world.old], "reuse");
    await expectOutcome(world, [world.old, world.current], "reuse");
    await expectOutcome(world, [world.previous, world.old], "reuse");
    await expectOutcome(world, [world.old, world.previous], "reuse");
  });

  it("gives one reuse outcome for two old tokens", async () => {
    const world = await setup();
    await expectOutcome(world, [world.old, world.older], "reuse");
  });

  it("is not changed by exact duplicates", async () => {
    const world = await setup({ grace: 30 });
    await expectMatch(world, [world.current, world.currentAgain], "current", world.current);
    await expectMatch(world, [world.currentAgain, world.current], "current", world.currentAgain);
    await expectMatch(world, [world.previous, world.previous], "grace", world.previous);
    await expectOutcome(world, [world.old, world.old], "reuse");
  });
});

describe("matchRefresh: a session at generation 0", () => {
  /** A session as sign-in leaves it: generation 0, one held nonce hash and no previous generation. */
  async function generationZero(previous: "none" | "unheld" = "none") {
    const base = await setup({ grace: 30 });
    const currentNonce = newNonce();
    const current = await candidate(base.sid, 0, currentNonce);
    const unheld = await candidate(base.sid, 0);
    const next = await candidate(base.sid, 1);
    // The variant with previous fields set stands for a damaged row: even then generation 0 has no c-1 to grace.
    const previousFields = previous === "unheld" ? { previousNonceHash: unheld.nonceHash, previousUsedAt: base.t0 } : {};
    await base.adapter.transact((tx) =>
      tx.patch("sessions", base.sessionDocId, {
        currentGeneration: 0,
        currentNonceHashes: [current.nonceHash],
        previousNonceHash: undefined,
        previousUsedAt: undefined,
        ...previousFields,
      }),
    );
    return { world: base, current, currentAgain: await candidate(base.sid, 0, currentNonce), unheld, next };
  }

  it("matches its token as current, gives reuse for an unheld generation-0 nonce, none for generation 1, and never grace", async () => {
    const { world, current, currentAgain, unheld, next } = await generationZero();
    await expectMatch(world, [current], "current", current);
    await expectMatch(world, [currentAgain], "current", currentAgain);
    await expectOutcome(world, [unheld], "reuse");
    await expectOutcome(world, [next], "none");
    await expectMatch(world, [next, current], "current", current);
    await expectOutcome(world, [current, unheld], "reuse");
  });

  it("never gives grace at generation 0, even when the row names a previous nonce inside the window", async () => {
    const { world, current, unheld, next } = await generationZero("unheld");
    world.adapter.clock.advance(SECOND);
    await expectOutcome(world, [unheld], "reuse");
    await expectMatch(world, [current], "current", current);
    await expectOutcome(world, [next], "none");
  });
});

describe("matchRefresh: sessions that are not live", () => {
  it("gives not_live for a revoked session, even with an old token", async () => {
    const world = await setup({ session: { revokedAt: Date.UTC(2025, 11, 31), revokeReason: "sign_out" } });
    await expectOutcome(world, [world.current], "not_live");
    await expectOutcome(world, [world.old, world.current], "not_live");
  });

  it("gives not_live for a session revoked at time 0: revokedAt counts when set, not when truthy", async () => {
    const world = await setup({ session: { revokedAt: 0 } });
    await expectOutcome(world, [world.current], "not_live");
    await expectOutcome(world, [world.old], "not_live");
  });

  it("gives not_live for an expired session, from the instant it expires", async () => {
    const world = await setup();
    world.adapter.clock.set(world.t0 - DAY + 30 * DAY);
    await expectOutcome(world, [world.current], "not_live");
    await expectOutcome(world, [world.old], "not_live");
    world.adapter.clock.set(world.t0 - DAY + 30 * DAY - 1);
    await expectMatch(world, [world.current], "current", world.current);
  });

  it("gives none for a deleted session, reading no user", async () => {
    const world = await setup();
    await world.adapter.transact((tx) => tx.delete("sessions", world.sessionDocId));
    const { result, calls } = await run(world, [world.current, world.old]);
    expect(calls).toEqual(["query sessions by_sessionId"]);
    expect(result).toEqual({ outcome: "none", session: null, user: null });
  });

  it("gives none for a session id that names no session, reading no user", async () => {
    const world = await setup();
    const { result, calls } = await run(world, [world.current], newSessionId());
    expect(calls).toEqual(["query sessions by_sessionId"]);
    expect(result).toEqual({ outcome: "none", session: null, user: null });
  });

  it("gives not_live for a banned user", async () => {
    const world = await setup({ user: { bannedAt: Date.UTC(2025, 11, 31) } });
    await expectOutcome(world, [world.current], "not_live");
    await expectOutcome(world, [world.old], "not_live");
  });

  it("gives not_live for a deleted user", async () => {
    const world = await setup({ user: { deletedAt: Date.UTC(2025, 11, 31) } });
    await expectOutcome(world, [world.current], "not_live");
    await expectOutcome(world, [world.old], "not_live");
  });

  it("gives not_live, with no user, for a session whose user row is missing", async () => {
    const world = await setup();
    await world.adapter.transact((tx) => tx.delete("users", world.userId));
    const { result, calls } = await run(world, [world.current, world.old]);
    expect(calls).toEqual(READS);
    expect(result).toEqual({ outcome: "not_live", session: world.adapter.dump("sessions")[0], user: null });
  });

  it("gives not_live when the user's revokedAllAt is after the session's createdAt, or equal to it", async () => {
    const after = await setup({ user: { revokedAllAt: Date.UTC(2025, 11, 31, 12) } });
    await expectOutcome(after, [after.current], "not_live");
    await expectOutcome(after, [after.old], "not_live");
    const equal = await setup();
    await equal.adapter.transact((tx) => tx.patch("users", equal.userId, { revokedAllAt: equal.t0 - DAY }));
    await expectOutcome(equal, [equal.current], "not_live");
  });

  it("matches when the user's revokedAllAt is before the session's createdAt", async () => {
    const world = await setup({ user: { revokedAllAt: Date.UTC(2025, 11, 30) } });
    await expectMatch(world, [world.current], "current", world.current);
    await expectOutcome(world, [world.old], "reuse");
  });
});

describe("sessionIsLive", () => {
  it("takes its time from the argument it is given, never from a clock", async () => {
    const world = await setup();
    const session = world.adapter.dump("sessions")[0];
    const user = world.adapter.dump("users")[0];
    if (session === undefined || user === undefined) throw new Error("test setup: rows were not seeded");
    expect(sessionIsLive(user, session, session.expiresAt - 1)).toBe(true);
    expect(sessionIsLive(user, session, session.expiresAt)).toBe(false);
    expect(sessionIsLive(null, session, session.expiresAt - 1)).toBe(false);
  });
});

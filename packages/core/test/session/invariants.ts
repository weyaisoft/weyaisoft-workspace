// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0009 REQ-0066 REQ-0081 TST-0041
// The invariant checker of TST-0041. One sequence is a seeded series of steps on a fresh in-memory adapter: exchanges
// and sign-outs through the test handler with a token of a chosen kind, clock advances, and a new sign-in when the
// session has ended. Before each step the checker works out the expected outcome from the session row, the time and
// its own model of the session_refresh bucket; after it, it checks the outcome and I1 to I8 of ARC-0008 against the
// row. The session operations are a parameter, so a test can pass a deliberately broken wrapper and the real flow is
// never altered. Every value comes from the seed (nonces and session ids included), so a seed replays exactly. Messages
// name steps, kinds, outcomes and fields, never a token, a nonce or a hash.

import { DEFAULT_CLOCK_START, createMemoryAdapter } from "../../src/testing/index.js";
import type { AuthEventDoc, SessionDoc } from "../../src/storage/index.js";
import {
  type Browser,
  type HandlerResult,
  SECOND,
  type SessionOps,
  type Token,
  type World,
  cookieHeader,
  countedStorage,
  createRng,
  mintToken,
  presentRefresh,
  presentSignOut,
  realOps,
  seededIds,
  signIn,
  tamper,
} from "./support.js";

export const LIFETIME_SECONDS = 3_600;

export class InvariantViolation extends Error {
  constructor(
    readonly seed: number,
    readonly grace: number,
    readonly step: number,
    readonly invariant: string,
    readonly detail: string,
  ) {
    super(`TST-0041 seed ${seed} (grace ${grace}) step ${step}: ${invariant} ${detail}`);
    this.name = "InvariantViolation";
  }
}

type TokenKind = "current" | "previous" | "sibling" | "older" | "unheld" | "newer" | "mixed" | "junk_changed" | "junk_other_session";
type Step =
  | { readonly kind: "exchange" | "sign_out"; readonly token: TokenKind }
  | { readonly kind: "advance"; readonly what: "inside_window" | "window_edge" | "just_past_window" | "past_window" | "past_expiry" }
  | { readonly kind: "sign_in" };

const EXCHANGE_KINDS: ReadonlyArray<[TokenKind, number]> = [
  ["current", 30],
  ["previous", 20],
  ["sibling", 8],
  ["older", 8],
  ["unheld", 6],
  ["newer", 8],
  ["mixed", 5],
  ["junk_changed", 8],
  ["junk_other_session", 7],
];

function weighted<T>(rng: ReturnType<typeof createRng>, items: ReadonlyArray<[T, number]>): T {
  const total = items.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng.next() * total;
  for (const [item, weight] of items) {
    roll -= weight;
    if (roll < 0) return item;
  }
  return items[items.length - 1]![0];
}

type Class = "current" | "grace" | "reuse" | "newer";

/** The checker's own reading of M2 for one presented token, from the row before the step. */
function classify(token: Token, row: SessionDoc, now: number, graceMs: number): Class {
  const c = row.currentGeneration;
  if (token.generation > c) return "newer";
  if (token.generation === c) return row.currentNonceHashes.includes(token.nonceHash) ? "current" : "reuse";
  const elapsed = row.previousUsedAt === undefined ? -1 : now - row.previousUsedAt;
  if (token.generation === c - 1 && graceMs > 0 && token.nonceHash === row.previousNonceHash && elapsed >= 0 && elapsed <= graceMs) return "grace";
  return "reuse";
}

interface Bucket {
  count: number;
  expiresAt: number;
}

interface SequenceState {
  browser: Browser;
  /** Every token of the target session the server issued, generation 0 included. */
  issued: Token[];
  /** The tokens the checker expects to be able to start a normal rotation (the row's currentNonceHashes). */
  live: Set<string>;
  bucket: Bucket | null;
}

export interface SequenceOptions {
  readonly base: World;
  readonly seed: number;
  readonly grace: number;
  /** The session flow functions to drive; the real ones unless a fixture passes a broken wrapper. */
  readonly ops?: SessionOps;
}

export interface SequenceReport {
  readonly steps: number;
  readonly outcomes: Readonly<Record<string, number>>;
  /** How many times each kind of presented token was really produced; a kind with no token to draw on is not counted. */
  readonly presented: Readonly<Record<string, number>>;
}

const EVENT_FIELDS = new Set(["_id", "_creationTime", "type", "userId", "sessionId", "reason", "at", "expiresAt"]);
const ROTATION_FIELDS = ["previousNonceHash", "previousUsedAt", "currentNonceHashes", "currentGeneration", "lastActiveAt"];
const SESSION_FIELDS = [
  "sessionId",
  "userId",
  "createdAt",
  "lastActiveAt",
  "lastVerifiedAt",
  "expiresAt",
  "revokedAt",
  "revokeReason",
  "userAgent",
  "currentGeneration",
  "currentNonceHashes",
  "previousNonceHash",
  "previousUsedAt",
  "_id",
  "_creationTime",
];

function changedFields(before: SessionDoc, after: SessionDoc): string[] {
  const a = before as unknown as Record<string, unknown>;
  const b = after as unknown as Record<string, unknown>;
  return SESSION_FIELDS.filter((field) => JSON.stringify(a[field]) !== JSON.stringify(b[field]));
}

/** Runs one seeded sequence and throws an InvariantViolation at the first step that breaks an invariant. */
export async function runSequence(options: SequenceOptions): Promise<SequenceReport> {
  const { seed, grace } = options;
  const graceMs = grace * SECOND;
  const rng = createRng(seed);
  const ids = seededIds(rng);
  const sessionRefreshLimit = { limit: rng.pick([2, 3, 5, 60]), windowSeconds: rng.pick([20, 600]) };
  const adapter = createMemoryAdapter({
    settings: { sessionLifetimeSeconds: LIFETIME_SECONDS, refreshReuseGraceSeconds: grace, sessionRefreshLimit },
  });
  adapter.clock.set(DEFAULT_CLOCK_START);
  const world: World = { ...options.base, adapter, storage: countedStorage(adapter, options.ops ?? realOps), ids };
  const stepCount = 40 + rng.int(11);
  const outcomes: Record<string, number> = {};
  const presentedKinds: Record<string, number> = {};
  const produced = <T>(kind: TokenKind, tokens: T): T => {
    presentedKinds[kind] = (presentedKinds[kind] ?? 0) + 1;
    return tokens;
  };
  let step = 0;
  const fail = (invariant: string, detail: string): never => {
    throw new InvariantViolation(seed, grace, step, invariant, detail);
  };

  const first = await signIn(world);
  let state: SequenceState = { browser: first, issued: [first.first], live: new Set([first.first.nonceHash]), bucket: null };
  const row = (): SessionDoc => adapter.dump("sessions").find((session) => session.sessionId === state.browser.sessionId) as SessionDoc;

  for (step = 1; step <= stepCount; step++) {
    const pre = row();
    const now = adapter.clock.now();
    const sessionLive = pre.revokedAt === undefined && now < pre.expiresAt;
    const plan: Step = !sessionLive && rng.next() < 0.5 ? { kind: "sign_in" } : chooseStep(rng);
    const label = plan.kind === "advance" ? `advance ${plan.what}` : plan.kind === "sign_in" ? "sign in" : `${plan.kind} ${plan.token}`;

    if (plan.kind === "sign_in") {
      const next = await signIn(world, { userId: first.userId });
      state = { browser: next, issued: [next.first], live: new Set([next.first.nonceHash]), bucket: null };
      outcomes.sign_in = (outcomes.sign_in ?? 0) + 1;
      continue;
    }
    if (plan.kind === "advance") {
      advance(plan.what, pre);
      outcomes.advance = (outcomes.advance ?? 0) + 1;
      continue;
    }

    // Choose the presented tokens, then work out what the flow must answer.
    const presented = await chooseTokens(plan.token, pre);
    const junk = plan.token === "junk_changed" || plan.token === "junk_other_session";
    const allBefore = adapter.dump("sessions");
    const eventsBefore = adapter.dump("authEvents").length;
    const rateBefore = JSON.stringify(adapter.dump("rateLimits"));
    const logBefore = world.storage.log.length;
    const header = cookieHeader(world, state.browser.uat, presented.map((token) => token.value));

    let expected: string;
    let matched: Token | null = null;
    if (junk) expected = "none";
    else if (!sessionLive) expected = plan.kind === "exchange" ? "session_ended" : "no_match";
    else {
      const classes = presented.map((token) => classify(token, pre, now, graceMs));
      const firstMatch = classes.findIndex((cls) => cls === "current" || cls === "grace");
      if (classes.includes("reuse")) expected = "reuse";
      else if (firstMatch === -1) expected = plan.kind === "exchange" ? "invalid_refresh" : "no_match";
      else {
        matched = presented[firstMatch] as Token;
        const cls = classes[firstMatch] as Class;
        if (plan.kind === "sign_out") expected = "signed_out";
        else {
          const windowLive = state.bucket !== null && now < state.bucket.expiresAt;
          if (windowLive && state.bucket!.count >= sessionRefreshLimit.limit) expected = "rate_limited";
          else expected = cls === "current" ? "rotated" : "grace";
        }
      }
    }

    const result: HandlerResult | { outcome: string } =
      plan.kind === "exchange" ? await presentRefresh(world, header, { sign: false }) : await presentSignOut(world, header);
    const post = row();
    const allAfter = adapter.dump("sessions");
    const newEvents = adapter.dump("authEvents").slice(eventsBefore);
    const rateChanged = JSON.stringify(adapter.dump("rateLimits")) !== rateBefore;
    outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    const where = `${label} gave ${result.outcome}`;

    // I7: nothing clears revokedAt, on any session.
    checkI7(allBefore, allAfter, (invariant, detail) => fail(invariant, `${where}: ${detail}`));

    // I6: a junk value reaches no storage; reuse revokes; a newer generation revokes nothing.
    if (junk && world.storage.log.length !== logBefore) fail("I6", `${where}: a junk value reached storage`);
    if (result.outcome !== expected) {
      const invariant = expected === "grace" || result.outcome === "grace" ? "I4" : expected === "rotated" ? "I3" : "I6";
      fail(invariant, `${label}: expected ${expected}, got ${result.outcome}`);
    }
    if (result.outcome === "reuse" && post.revokeReason !== "refresh_reuse") fail("I6", `${where}: revokeReason is not refresh_reuse`);

    // I1: all or nothing. Each outcome writes exactly its own fields, events and bucket, and nothing else.
    const changed = changedFields(pre, post);
    const allowed: Record<string, string[]> = {
      rotated: ROTATION_FIELDS,
      grace: ["currentNonceHashes"],
      reuse: ["revokedAt", "revokeReason"],
      signed_out: ["revokedAt", "revokeReason"],
    };
    const own = allowed[result.outcome] ?? [];
    const stray = changed.filter((field) => !own.includes(field));
    if (stray.length > 0) fail("I1", `${where}: changed ${stray.join(", ")}`);
    if (result.outcome === "rotated" && (post.previousUsedAt !== now || post.lastActiveAt !== now)) {
      fail("I1", `${where}: previousUsedAt or lastActiveAt is not the operation's time`);
    }
    if ((result.outcome === "reuse" || result.outcome === "signed_out") && post.revokedAt !== now) {
      fail("I1", `${where}: revokedAt is not the operation's time`);
    }
    if (result.outcome === "signed_out" && post.revokeReason !== "sign_out") fail("I1", `${where}: revokeReason is not sign_out`);
    for (const other of allAfter) {
      const before = allBefore.find((session) => session._id === other._id);
      if (other.sessionId !== state.browser.sessionId && JSON.stringify(before) !== JSON.stringify(other)) {
        fail("I1", `${where}: another session's row changed`);
      }
    }
    checkEvents(result.outcome, newEvents, post, (detail) => fail("I1", `${where}: ${detail}`));
    if (rateChanged !== (result.outcome === "rotated" || result.outcome === "grace")) {
      fail("I1", `${where}: the session bucket ${rateChanged ? "changed" : "did not change"}`);
    }

    const newHash = "newNonceHash" in result ? result.newNonceHash : null;
    // I5: a normal rotation replaces currentNonceHashes with the new hash and advances the generation.
    if (result.outcome === "rotated") {
      if (post.currentNonceHashes.length !== 1 || post.currentNonceHashes[0] !== newHash) fail("I5", `${where}: currentNonceHashes is not exactly the new hash`);
      if (post.currentGeneration !== pre.currentGeneration + 1) fail("I5", `${where}: the generation did not advance by one`);
    }
    // I2: a success adds exactly one hash to the current generation; after a rotation the presented hash is only previous.
    if (result.outcome === "rotated") {
      if (matched === null || post.previousNonceHash !== matched.nonceHash || post.currentNonceHashes.includes(matched.nonceHash)) {
        fail("I2", `${where}: the presented token's hash is not held only as previousNonceHash`);
      }
    }
    if (result.outcome === "grace") {
      const grown = JSON.stringify(post.currentNonceHashes) === JSON.stringify([...pre.currentNonceHashes, newHash]);
      if (!grown || post.currentGeneration !== pre.currentGeneration) fail("I2", `${where}: the sibling did not add exactly one hash to the current generation`);
    }
    // I4: the previous token is exchangeable only one generation behind, inside the window from its first use.
    if (result.outcome === "grace") {
      const elapsed = now - (pre.previousUsedAt ?? Number.NaN);
      if (matched === null || matched.generation !== pre.currentGeneration - 1 || matched.nonceHash !== pre.previousNonceHash || !(elapsed >= 0 && elapsed <= graceMs)) {
        fail("I4", `${where}: a grace use outside the previous token's window`);
      }
      if (post.previousUsedAt !== pre.previousUsedAt) fail("I4", `${where}: a grace use moved previousUsedAt`);
    }

    // The checker's model follows the outcome.
    if (result.outcome === "rotated" || result.outcome === "grace") {
      const token = (result as Extract<HandlerResult, { outcome: "rotated" | "grace" }>).token;
      // I8: the issued token is the one the row now holds, on the row's generation.
      if (!post.currentNonceHashes.includes(token.nonceHash) || token.generation !== post.currentGeneration) fail("I8", `${where}: issued a token the row does not hold`);
      state.issued.push(token);
      if (result.outcome === "rotated") state.live = new Set([token.nonceHash]);
      else state.live.add(token.nonceHash);
      const windowLive = state.bucket !== null && now < state.bucket.expiresAt;
      state.bucket = windowLive ? { count: state.bucket!.count + 1, expiresAt: state.bucket!.expiresAt } : { count: 1, expiresAt: now + sessionRefreshLimit.windowSeconds * SECOND };
    } else {
      // I8: no other outcome issues anything, and its hash is nowhere on the row.
      if ("token" in result) fail("I8", `${where}: a token was issued without a rotation or sibling`);
      if (newHash !== null && (post.currentNonceHashes.includes(newHash) || post.previousNonceHash === newHash)) fail("I8", `${where}: the new hash reached the row`);
      if (result.outcome === "reuse" || result.outcome === "signed_out") state.live = new Set();
    }

    // I3: the tokens able to start a normal rotation are exactly the row's currentNonceHashes, all on its generation.
    const stillLive = post.revokedAt === undefined && adapter.clock.now() < post.expiresAt;
    if (stillLive) {
      const held = new Set(post.currentNonceHashes);
      const same = held.size === state.live.size && [...state.live].every((hash) => held.has(hash));
      if (!same || held.size !== post.currentNonceHashes.length) fail("I3", `${where}: currentNonceHashes differs from the usable tokens`);
      for (const token of state.issued) {
        if (state.live.has(token.nonceHash) && token.generation !== post.currentGeneration) fail("I3", `${where}: a usable token is not on the current generation`);
      }
      if (post.previousNonceHash !== undefined) {
        const previous = state.issued.find((token) => token.nonceHash === post.previousNonceHash);
        if (previous === undefined || previous.generation !== post.currentGeneration - 1 || post.previousUsedAt === undefined) {
          fail("I4", `${where}: previousNonceHash is not a token of the generation just before the current one`);
        }
      }
    }
  }
  return { steps: stepCount, outcomes, presented: presentedKinds };

  function chooseStep(r: typeof rng): Step {
    const roll = r.next();
    if (roll < 0.66) return { kind: "exchange", token: weighted(r, EXCHANGE_KINDS) };
    if (roll < 0.7) return { kind: "sign_out", token: weighted(r, EXCHANGE_KINDS) };
    const what = weighted<Extract<Step, { kind: "advance" }>["what"]>(r, [
      ["inside_window", 40],
      ["window_edge", 15],
      ["just_past_window", 15],
      ["past_window", 25],
      ["past_expiry", 5],
    ]);
    return { kind: "advance", what };
  }

  function advance(what: Extract<Step, { kind: "advance" }>["what"], pre: SessionDoc): void {
    const clock = adapter.clock;
    const edge = pre.previousUsedAt === undefined ? clock.now() : pre.previousUsedAt + graceMs;
    switch (what) {
      case "inside_window":
        clock.advance(1 + rng.int(Math.max(1, graceMs)));
        return;
      case "window_edge":
        clock.set(Math.max(clock.now(), edge));
        return;
      case "just_past_window":
        clock.set(Math.max(clock.now(), edge + 1));
        return;
      case "past_window":
        clock.advance(graceMs + 1 + rng.int(60 * SECOND));
        return;
      case "past_expiry":
        clock.set(Math.max(clock.now(), pre.expiresAt + rng.int(10 * SECOND)));
        return;
    }
  }

  async function chooseTokens(kind: TokenKind, pre: SessionDoc): Promise<Token[]> {
    const sid = state.browser.sessionId;
    const c = pre.currentGeneration;
    const current = state.issued.filter((token) => state.live.has(token.nonceHash));
    const fallback = (): Token => (current.length > 0 ? rng.pick(current) : rng.pick(state.issued));
    const previous = state.issued.filter((token) => token.generation === c - 1 && token.nonceHash === pre.previousNonceHash);
    const siblings = state.issued.filter((token) => token.generation === c - 1 && token.nonceHash !== pre.previousNonceHash);
    const older = state.issued.filter((token) => token.generation <= c - 2);
    switch (kind) {
      case "current": {
        const token = fallback();
        return current.length > 0 ? produced(kind, [token]) : [token];
      }
      case "previous": {
        const token = previous.length > 0 ? rng.pick(previous) : fallback();
        return previous.length > 0 ? produced(kind, [token]) : [token];
      }
      case "sibling": {
        const token = siblings.length > 0 ? rng.pick(siblings) : fallback();
        return siblings.length > 0 ? produced(kind, [token]) : [token];
      }
      case "older": {
        const token = older.length > 0 ? rng.pick(older) : fallback();
        return older.length > 0 ? produced(kind, [token]) : [token];
      }
      case "unheld":
        return produced(kind, [await mintToken(world, sid, c)]);
      case "newer":
        return produced(kind, [await mintToken(world, sid, c + 1 + rng.int(3))]);
      case "mixed": {
        const a = rng.pick(state.issued);
        const b = rng.next() < 0.5 ? fallback() : await mintToken(world, sid, c + 1);
        return produced(kind, rng.next() < 0.5 ? [a, b] : [b, a]);
      }
      case "junk_changed": {
        const base = fallback();
        const field = rng.pick(["sid", "gen", "nonce", "mac"] as const);
        return produced(kind, [{ ...base, value: tamper(base.value, field, rng.int(43)) }]);
      }
      case "junk_other_session":
        return produced(kind, [await mintToken(world, ids.sessionId(), rng.int(Math.max(1, c + 1)))]);
    }
  }
}

function checkI7(before: readonly SessionDoc[], after: readonly SessionDoc[], fail: (invariant: string, detail: string) => never): void {
  for (const was of before) {
    if (was.revokedAt === undefined) continue;
    const now = after.find((session) => session._id === was._id);
    if (now?.revokedAt !== was.revokedAt || now.revokeReason !== was.revokeReason) fail("I7", "a revoked session's revokedAt or revokeReason changed");
  }
}

function checkEvents(outcome: string, added: readonly AuthEventDoc[], post: SessionDoc, fail: (detail: string) => never): void {
  const expected: Record<string, Array<[string, string | undefined]>> = {
    grace: [["refresh_grace_reuse", undefined]],
    reuse: [
      ["refresh_reuse", undefined],
      ["session_revoked", "refresh_reuse"],
    ],
    signed_out: [
      ["sign_out", undefined],
      ["session_revoked", "sign_out"],
    ],
  };
  const want = expected[outcome] ?? [];
  const got = added.map((event) => [event.type, event.reason] as [string, string | undefined]);
  if (JSON.stringify(got) !== JSON.stringify(want)) fail(`events ${got.map(([type]) => type).join(", ") || "none"} for ${outcome}`);
  for (const event of added) {
    if (Object.keys(event).some((key) => !EVENT_FIELDS.has(key))) fail("an event carries a field beyond ids, reason and times");
    if (event.sessionId !== post.sessionId || event.userId !== post.userId) fail("an event names another session or user");
  }
}

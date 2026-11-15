// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0065 REQ-0081 TST-0045
// TST-0045, reverify start: the reverifyStart operation accepts the current token and the previous one inside the
// grace window with nothing written, revokes the session on any valid superseded token, even beside a live one, and
// refuses everything else with nothing written and no limiter row; the start step makes no storage call without a
// valid candidate and hands the route exactly intent reverify, the session id and reauthenticate true, which the
// real GitHub provider turns into prompt=select_account on the authorize URL, and sealFlow carries the intent and
// session id through the oauth cookie.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeChallengeS256, deriveOAuthFlowKey, newCodeVerifier, newSessionId, newState, randomBytes } from "../../src/crypto/index.js";
import { openFlow, sealFlow } from "../../src/oauth/flow-cookie.js";
import { type ReverificationStorage, startReverification } from "../../src/oauth/reverify.js";
import { githubForTesting } from "../../src/testing/index.js";
import { reverifyStart } from "../../src/storage/flows/reverify.js";
import type { ReverifyStartOutcome, Transaction, VerifiedCandidate } from "../../src/storage/index.js";
import { type FakeGithub, FAKE_GITHUB_CLIENT_ID, createFakeGithub } from "../../test-support/index.js";
import {
  type Browser,
  SECOND,
  type Token,
  type World,
  cookieHeader,
  countingTransaction,
  createWorld,
  events,
  mintToken,
  refreshBrowser,
  sessionRow,
  signIn,
  snapshot,
  tamper,
} from "../session/support.js";
import { reads, reverifyStorage, writes } from "./support.js";

const GRACE = 30;
const REDIRECT_URI = "https://app.example.com/auth/github/callback";

async function signedIn(): Promise<{ world: World; browser: Browser }> {
  const world = await createWorld({ grace: GRACE });
  return { world, browser: await signIn(world) };
}

/** The verified candidates of a Cookie header, as the start route's handler part produces them. */
async function verified(world: World, uat: string, values: readonly string[]): Promise<{ sessionId: string | null; candidates: readonly VerifiedCandidate[] }> {
  return world.jar.verifiedCandidates(cookieHeader(world, uat, values), world.macKey);
}

/** Runs reverifyStart over a Cookie header's verified candidates and reports what it wrote. */
async function start(world: World, uat: string, values: readonly string[]) {
  const { sessionId, candidates } = await verified(world, uat, values);
  if (sessionId === null) throw new Error("test: the header carried no valid candidate");
  const storage = reverifyStorage(world);
  const eventsBefore = events(world).length;
  const limiterBefore = JSON.stringify(world.adapter.dump("rateLimits"));
  const outcome = await storage.reverifyStart(sessionId, candidates);
  const call = storage.log[0]!;
  // No limiter is consulted: no rate-limit row is read, written or created by the operation.
  expect(call.calls.filter((made) => made.includes("rateLimits"))).toEqual([]);
  expect(JSON.stringify(world.adapter.dump("rateLimits"))).toBe(limiterBefore);
  return { outcome, candidates, reads: reads(call), writes: writes(call), events: events(world).slice(eventsBefore) };
}

/** Rotates the browser's token once and returns the token it held before. */
async function rotate(world: World, browser: Browser): Promise<string> {
  const previous = browser.refresh;
  const result = await refreshBrowser(world, browser, { sign: false });
  if (result.outcome !== "rotated") throw new Error(`test: expected rotated, got ${result.outcome}`);
  return previous;
}

function junk(sessionId: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${sessionId}.${i}.not-a-nonce.not-a-mac`);
}

/** No rate-limit row exists apart from the session_refresh rows the test's own rotations counted. */
function expectNoLimiter(world: World, rotations = 0): void {
  const rows = world.adapter.dump("rateLimits");
  if (rotations === 0) expect(rows).toEqual([]);
  else expect(rows.map((row) => [row.key.split(":")[0], row.count])).toEqual([["session_refresh", rotations]]);
}

function expectRevokedForReuse(world: World, browser: Browser, added: { type: string; reason?: string | undefined }[]): void {
  const row = sessionRow(world, browser.sessionId);
  expect(row.revokedAt).toBe(world.adapter.clock.now());
  expect(row.revokeReason).toBe("refresh_reuse");
  expect(added.map((event) => [event.type, event.reason])).toEqual([
    ["refresh_reuse", undefined],
    ["session_revoked", "refresh_reuse"],
  ]);
  for (const event of added) expect(event).toMatchObject({ userId: browser.userId, sessionId: browser.sessionId });
}

describe("TST-0190: reverifyStart refuses a user with a second factor", () => {
  it("refuses the current token, with nothing written, once the user has a confirmed authenticator, and not for an unconfirmed one", async () => {
    const { world, browser } = await signedIn();
    const factor = (confirmedAt?: number) =>
      world.adapter.transact(async (tx) => {
        for (const row of await tx.query("secondFactors", "by_userId_kind", { eq: [browser.userId, "totp"] })) await tx.delete("secondFactors", row._id);
        await tx.insert("secondFactors", {
          userId: browser.userId,
          kind: "totp",
          secretSealed: "sealed-secret-stand-in",
          lastUsedStep: null,
          backupCodeHashes: [],
          createdAt: tx.now(),
          ...(confirmedAt === undefined ? {} : { confirmedAt }),
        });
      });
    await factor();
    expect((await start(world, browser.uat, [browser.refresh])).outcome).toStrictEqual({ outcome: "accepted" });
    await factor(Date.now());
    const before = snapshot(world);
    const result = await start(world, browser.uat, [browser.refresh]);
    expect(result.outcome).toStrictEqual({ outcome: "refused" });
    expect(result.writes).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });
});

describe("reverifyStart: accepted with nothing written", () => {
  it("accepts the current token", async () => {
    const { world, browser } = await signedIn();
    const before = snapshot(world);
    const result = await start(world, browser.uat, [browser.refresh]);
    expect(result.outcome).toStrictEqual({ outcome: "accepted" });
    expect(result.writes).toEqual([]);
    expect(result.reads).toEqual(["query sessions by_sessionId", "get users", "query secondFactors by_userId_kind"]);
    expect(result.events).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("accepts the current token behind junk values carrying the session id", async () => {
    const { world, browser } = await signedIn();
    const forged = tamper(browser.refresh, "mac");
    const before = snapshot(world);
    for (const n of [1, 5, 50]) {
      const result = await start(world, browser.uat, [...junk(browser.sessionId, n), forged, browser.refresh]);
      expect(result.candidates).toHaveLength(1);
      expect(result.outcome).toStrictEqual({ outcome: "accepted" });
      expect(result.writes).toEqual([]);
      expect(result.reads).toEqual(["query sessions by_sessionId", "get users", "query secondFactors by_userId_kind"]);
    }
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("accepts the previous token inside the grace window and changes nothing, previousUsedAt included", async () => {
    const { world, browser } = await signedIn();
    const previous = await rotate(world, browser);
    world.adapter.clock.advance(10 * SECOND);
    const before = snapshot(world);
    const result = await start(world, browser.uat, [previous]);
    expect(result.outcome).toStrictEqual({ outcome: "accepted" });
    expect(result.writes).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world, 1);
  });

  it("accepts the previous token at the last instant of the grace window", async () => {
    const { world, browser } = await signedIn();
    const previous = await rotate(world, browser);
    world.adapter.clock.set((sessionRow(world, browser.sessionId).previousUsedAt as number) + GRACE * SECOND);
    const before = snapshot(world);
    const result = await start(world, browser.uat, [previous]);
    expect(result.outcome).toStrictEqual({ outcome: "accepted" });
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world, 1);
  });
});

describe("reverifyStart: reuse revokes the session", () => {
  it("treats the previous token one millisecond past the grace window as reuse", async () => {
    const { world, browser } = await signedIn();
    const previous = await rotate(world, browser);
    world.adapter.clock.set((sessionRow(world, browser.sessionId).previousUsedAt as number) + GRACE * SECOND + 1);
    const result = await start(world, browser.uat, [previous]);
    expect(result.outcome).toStrictEqual({ outcome: "reuse" });
    expect(result.writes.filter((call) => call.endsWith(" sessions"))).toEqual(["patch sessions"]);
    expectRevokedForReuse(world, browser, result.events);
    expectNoLimiter(world, 1);
  });

  it("treats an older token whose MAC verifies as reuse", async () => {
    const { world, browser } = await signedIn();
    await rotate(world, browser);
    world.adapter.clock.advance(SECOND);
    await rotate(world, browser);
    const result = await start(world, browser.uat, [browser.first.value]);
    expect(result.outcome).toStrictEqual({ outcome: "reuse" });
    expectRevokedForReuse(world, browser, result.events);
    expectNoLimiter(world, 2);
  });

  for (const order of ["live first", "old first"] as const) {
    it(`revokes on a live and an old token together, ${order}`, async () => {
      const { world, browser } = await signedIn();
      await rotate(world, browser);
      world.adapter.clock.advance(SECOND);
      await rotate(world, browser);
      const values = order === "live first" ? [browser.refresh, browser.first.value] : [browser.first.value, browser.refresh];
      const result = await start(world, browser.uat, values);
      expect(result.candidates).toHaveLength(2);
      expect(result.outcome).toStrictEqual({ outcome: "reuse" });
      expectRevokedForReuse(world, browser, result.events);
      expectNoLimiter(world, 2);
    });
  }

  it("leaves the session revoked: a second start with the current token is refused and writes nothing", async () => {
    const { world, browser } = await signedIn();
    await rotate(world, browser);
    world.adapter.clock.advance(SECOND);
    await rotate(world, browser);
    await start(world, browser.uat, [browser.first.value]);
    const before = snapshot(world);
    const again = await start(world, browser.uat, [browser.refresh]);
    expect(again.outcome).toStrictEqual({ outcome: "refused" });
    expect(snapshot(world)).toBe(before);
  });
});

describe("reverifyStart: refused with nothing written", () => {
  it("refuses only newer generations", async () => {
    const { world, browser } = await signedIn();
    const newer: Token = await mintToken(world, browser.sessionId, 1);
    const newest: Token = await mintToken(world, browser.sessionId, 7);
    const before = snapshot(world);
    const result = await start(world, browser.uat, [newer.value, newest.value]);
    expect(result.outcome).toStrictEqual({ outcome: "refused" });
    expect(result.writes).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("refuses a revoked session", async () => {
    const { world, browser } = await signedIn();
    const row = sessionRow(world, browser.sessionId);
    await world.adapter.transact((tx) => tx.patch("sessions", row._id, { revokedAt: tx.now(), revokeReason: "sign_out" }));
    const before = snapshot(world);
    const result = await start(world, browser.uat, [browser.refresh]);
    expect(result.outcome).toStrictEqual({ outcome: "refused" });
    expect(result.writes).toEqual([]);
    expect(result.reads).toEqual(["query sessions by_sessionId", "get users"]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("refuses when no session row has the id", async () => {
    const world = await createWorld({ grace: GRACE });
    const sessionId = newSessionId();
    const token = await mintToken(world, sessionId, 0);
    const before = snapshot(world);
    const result = await start(world, `1.${sessionId}`, [token.value]);
    expect(result.outcome).toStrictEqual({ outcome: "refused" });
    expect(result.writes).toEqual([]);
    expect(result.reads).toEqual(["query sessions by_sessionId"]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("refuses an empty candidate list", async () => {
    const { world, browser } = await signedIn();
    const storage = reverifyStorage(world);
    const before = snapshot(world);
    expect(await storage.reverifyStart(browser.sessionId, [])).toStrictEqual({ outcome: "refused" });
    expect(writes(storage.log[0]!)).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("rotates nothing on acceptance: the same current token still exchanges normally afterwards", async () => {
    const { world, browser } = await signedIn();
    expect((await start(world, browser.uat, [browser.refresh])).outcome).toEqual({ outcome: "accepted" });
    const row = sessionRow(world, browser.sessionId);
    expect(row.currentGeneration).toBe(0);
    expect(row.currentNonceHashes).toEqual([browser.first.nonceHash]);
    expect((await refreshBrowser(world, browser, { sign: false })).outcome).toBe("rotated");
  });

  it("refuses wrong arguments with a TypeError naming the argument, before any read", async () => {
    const { world, browser } = await signedIn();
    const cases: [unknown, unknown, string][] = [
      ["", [], "sessionId"],
      [null, [], "sessionId"],
      [browser.sessionId, null, "candidates"],
      [browser.sessionId, [{ generation: -1, nonceHash: "h" }], "candidates"],
      [browser.sessionId, [{ generation: 0, nonceHash: "" }], "candidates"],
    ];
    for (const [sessionId, candidates, name] of cases) {
      const calls: string[] = [];
      const run = (reverifyStart as (tx: Transaction, a: unknown, b: unknown) => Promise<ReverifyStartOutcome>);
      const error = await world.adapter.transact((tx) => run(countingTransaction(tx, calls), sessionId, candidates)).then(
        () => null,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain(name);
      expect(calls).toEqual([]);
    }
  });
});

/** A storage slice that counts every call before passing it to the adapter's operation. */
function countingStorage(world: World): ReverificationStorage & { calls: number; seen: [string, readonly VerifiedCandidate[]][] } {
  const counted = {
    calls: 0,
    seen: [] as [string, readonly VerifiedCandidate[]][],
    reverifyStart: (sessionId: string, candidates: readonly VerifiedCandidate[]) => {
      counted.calls += 1;
      counted.seen.push([sessionId, candidates]);
      return world.adapter.reverifyStart(sessionId, candidates);
    },
  };
  return counted;
}

describe("the start step", () => {
  it("makes no storage call and refuses with only junk values carrying the session id", async () => {
    const { world, browser } = await signedIn();
    const storage = countingStorage(world);
    const before = snapshot(world);
    for (const values of [junk(browser.sessionId, 1), junk(browser.sessionId, 50), [tamper(browser.refresh, "mac"), tamper(browser.refresh, "nonce")]]) {
      const result = await startReverification(cookieHeader(world, browser.uat, values), world.macKey, world.jar, storage);
      expect(result).toStrictEqual({ outcome: "refused" });
    }
    expect(storage.calls).toBe(0);
    expect(snapshot(world)).toBe(before);
    expectNoLimiter(world);
  });

  it("makes no storage call and refuses with no cookie at all, or with uat and no refresh value", async () => {
    const { world, browser } = await signedIn();
    const storage = countingStorage(world);
    const before = snapshot(world);
    for (const header of [undefined, null, "", `${world.jar.names.uat}=${browser.uat}`, `${world.jar.names.refresh}=${browser.refresh}`]) {
      expect(await startReverification(header, world.macKey, world.jar, storage)).toStrictEqual({ outcome: "refused" });
    }
    expect(storage.calls).toBe(0);
    expect(snapshot(world)).toBe(before);
  });

  it("returns intent reverify, the session id and reauthenticate true on an accepted start, after one storage call", async () => {
    const { world, browser } = await signedIn();
    const storage = countingStorage(world);
    const header = cookieHeader(world, browser.uat, [...junk(browser.sessionId, 3), browser.refresh]);
    const result = await startReverification(header, world.macKey, world.jar, storage);
    expect(result).toStrictEqual({ outcome: "accepted", intent: "reverify", sessionId: browser.sessionId, reauthenticate: true });
    expect(storage.calls).toBe(1);
    const expected = await world.jar.verifiedCandidates(header, world.macKey);
    expect(storage.seen).toEqual([[expected.sessionId, expected.candidates]]);
  });

  it("passes reuse through after the session is revoked, and refusal for a revoked session", async () => {
    const { world, browser } = await signedIn();
    await rotate(world, browser);
    world.adapter.clock.advance(SECOND);
    await rotate(world, browser);
    const storage = countingStorage(world);
    expect(await startReverification(cookieHeader(world, browser.uat, [browser.refresh, browser.first.value]), world.macKey, world.jar, storage)).toStrictEqual({
      outcome: "reuse",
    });
    expect(sessionRow(world, browser.sessionId).revokeReason).toBe("refresh_reuse");
    expect(await startReverification(cookieHeader(world, browser.uat, [browser.refresh]), world.macKey, world.jar, storage)).toStrictEqual({ outcome: "refused" });
    expect(storage.calls).toBe(2);
  });

  it("refuses when storage answers with an outcome the interface does not name, or with nothing", async () => {
    const { world, browser } = await signedIn();
    const header = cookieHeader(world, browser.uat, [browser.refresh]);
    for (const answer of [{ outcome: "weird" }, undefined, null, {}, { outcome: "ACCEPTED" }]) {
      let calls = 0;
      const faulty = {
        reverifyStart: async (): Promise<ReverifyStartOutcome> => {
          calls += 1;
          return answer as unknown as ReverifyStartOutcome;
        },
      };
      expect(await startReverification(header, world.macKey, world.jar, faulty)).toStrictEqual({ outcome: "refused" });
      expect(calls).toBe(1);
    }
  });

  it("refuses wrong arguments with a TypeError naming the argument, before any storage call", async () => {
    const { world, browser } = await signedIn();
    const storage = countingStorage(world);
    const header = cookieHeader(world, browser.uat, [browser.refresh]);
    const flowKey = await deriveOAuthFlowKey(randomBytes(32));
    const cases: [unknown, unknown, unknown, unknown, string][] = [
      [42, world.macKey, world.jar, storage, "header"],
      [header, null, world.jar, storage, "macKey"],
      [header, flowKey, world.jar, storage, "macKey"],
      [header, world.macKey, {}, storage, "jar"],
      [header, world.macKey, world.jar, {}, "storage"],
    ];
    for (const [h, key, jar, store, name] of cases) {
      const run = startReverification as (a: unknown, b: unknown, c: unknown, d: unknown) => Promise<unknown>;
      await expect(run(h, key, jar, store)).rejects.toThrow(TypeError);
      await expect(run(h, key, jar, store)).rejects.toThrow(name);
    }
    expect(storage.calls).toBe(0);
  });
});

describe("the start step's hand-off to the provider and the oauth cookie", () => {
  let fake: FakeGithub;

  beforeEach(() => {
    fake = createFakeGithub();
  });

  afterEach(async () => {
    await fake.stop();
  });

  it("gives a reauthenticate the real GitHub provider turns into prompt=select_account, which a URL built without it lacks when selectAccount is false", async () => {
    const { world, browser } = await signedIn();
    const result = await startReverification(cookieHeader(world, browser.uat, [browser.refresh]), world.macKey, world.jar, world.adapter);
    if (result.outcome !== "accepted") throw new Error(`expected accepted, got ${result.outcome}`);
    const provider = githubForTesting({ ...(await fake.start()), selectAccount: false });
    const base = { clientId: FAKE_GITHUB_CLIENT_ID, state: newState(), codeChallenge: await codeChallengeS256(newCodeVerifier()), redirectUri: REDIRECT_URI };

    const reverifyUrl = new URL(provider.authorizationUrl({ ...base, reauthenticate: result.reauthenticate }));
    const plainUrl = new URL(provider.authorizationUrl({ ...base, reauthenticate: false }));
    expect(reverifyUrl.searchParams.get("prompt")).toBe("select_account");
    expect(plainUrl.searchParams.has("prompt")).toBe(false);

    const response = await fetch(reverifyUrl, { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(fake.authorizeRequests.at(-1)?.prompt).toBe("select_account");
  });

  it("gives an intent and session id that sealFlow seals and openFlow opens again to the same pair", async () => {
    const { world, browser } = await signedIn();
    const result = await startReverification(cookieHeader(world, browser.uat, [browser.refresh]), world.macKey, world.jar, world.adapter);
    if (result.outcome !== "accepted") throw new Error(`expected accepted, got ${result.outcome}`);
    const ctx = { key: await deriveOAuthFlowKey(randomBytes(32)), cookieName: world.jar.names.oauth, nowMs: world.adapter.clock.now() };
    const state = newState();
    const sealed = await sealFlow(ctx, { state, codeVerifier: newCodeVerifier(), nonce: newState(), provider: "github", redirect: "/account", intent: result.intent, sessionId: result.sessionId });
    const opened = await openFlow(ctx, sealed, state);
    if (!opened.ok) throw new Error("expected the sealed attempt to open");
    expect([opened.attempt.intent, opened.attempt.sessionId]).toEqual(["reverify", browser.sessionId]);
  });
});

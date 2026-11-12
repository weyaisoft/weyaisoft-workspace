// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0009 REQ-0034 REQ-0035 REQ-0066 REQ-0081 TST-0004
// TST-0004: refresh rotates, reuse revokes, refresh after sign-out fails, on the in-memory adapter. Every token is
// presented through the test handler, which verifies candidates the way the route does and makes no storage call
// without one; the counted storage records each call and each read and write.

import { describe, expect, it } from "vitest";
import {
  type Browser,
  SECOND,
  type World,
  cookieHeader,
  createWorld,
  events,
  mintToken,
  presentRefresh,
  presentSignOut,
  readsOf,
  refreshBrowser,
  sessionRow,
  signIn,
  snapshot,
  tamper,
} from "./support.js";

const GRACE = 30;

async function signedIn(options: Parameters<typeof createWorld>[0] = {}): Promise<{ world: World; browser: Browser }> {
  const world = await createWorld({ grace: GRACE, ...options });
  return { world, browser: await signIn(world) };
}

/** Rotates once and returns the superseded and the new token. */
async function rotateOnce(world: World, browser: Browser): Promise<{ old: string; current: string }> {
  const old = browser.refresh;
  const result = await refreshBrowser(world, browser);
  expect(result.outcome).toBe("rotated");
  return { old, current: browser.refresh };
}

function expectRevokedForReuse(world: World, sessionId: string): void {
  const row = sessionRow(world, sessionId);
  expect(typeof row.revokedAt).toBe("number");
  expect(row.revokeReason).toBe("refresh_reuse");
  const types = events(world).map((event) => [event.type, event.reason ?? null]);
  expect(types).toEqual([
    ["refresh_reuse", null],
    ["session_revoked", "refresh_reuse"],
  ]);
}

async function expectEveryLaterTokenEnded(world: World, browser: Browser, tokens: readonly string[]): Promise<void> {
  for (const token of tokens) {
    const result = await presentRefresh(world, cookieHeader(world, browser.uat, [token]));
    expect(result.outcome).toBe("session_ended");
  }
}

describe("TST-0004 refresh rotates, reuse revokes, refresh after sign-out fails", () => {
  it("a normal rotation returns a token one generation on carrying the session id and the claim inputs, with no history read", async () => {
    const { world, browser } = await signedIn();
    const before = sessionRow(world, browser.sessionId);
    const result = await refreshBrowser(world, browser);
    if (result.outcome !== "rotated") throw new Error(`expected rotated, got ${result.outcome}`);

    expect(result.generation).toBe(1);
    const [sid, gen] = result.token.value.split(".");
    expect(sid).toBe(browser.sessionId);
    expect(Number(gen)).toBe(result.generation);
    expect({
      sessionId: result.sessionId,
      userId: result.userId,
      displayName: result.displayName,
      avatarUrl: result.avatarUrl,
      expiresAt: result.expiresAt,
    }).toEqual({
      sessionId: browser.sessionId,
      userId: browser.userId,
      displayName: "Session Tester",
      avatarUrl: "https://avatars.example.com/session-tester.png",
      expiresAt: before.expiresAt,
    });
    expect(result.claims?.sid).toBe(browser.sessionId);
    expect(result.claims?.sub).toBe(browser.userId);

    // The row now holds only the new hash as current and the presented one as previous; the exchange read the
    // session and its user and nothing else (no token history).
    const after = sessionRow(world, browser.sessionId);
    expect(after.currentGeneration).toBe(1);
    expect(after.currentNonceHashes).toEqual([result.newNonceHash]);
    expect(after.previousNonceHash).toBe(browser.first.nonceHash);
    const [call] = world.storage.log;
    expect(readsOf(call!)).toEqual(["query sessions by_sessionId", "get users", "query rateLimits by_key", "query cleanupJobs by_key"]);
  });

  it("leaves the superseded token unable to rotate normally", async () => {
    const { world, browser } = await signedIn();
    const { old } = await rotateOnce(world, browser);
    // Inside the window it gets a sibling, never a rotation.
    const again = await presentRefresh(world, cookieHeader(world, browser.uat, [old]));
    expect(again.outcome).toBe("grace");
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(1);
  });

  it("lists the caller's sessions with listSessions before sign-out and refuses after it", async () => {
    const { world, browser } = await signedIn();
    const second = await signIn(world, { userId: browser.userId, userAgent: "Second Browser/2.0" });
    const before = await world.storage.listSessions(browser.sessionId);
    if (before.outcome !== "found") throw new Error(`expected found, got ${before.outcome}`);
    expect(before.currentSessionId).toBe(browser.sessionId);
    expect(before.sessions.map((session) => session.sessionId)).toEqual([second.sessionId, browser.sessionId]);
    expect(before.truncated).toBe(false);

    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("signed_out");
    expect(await world.storage.listSessions(browser.sessionId)).toEqual({ outcome: "not_live" });
    const fromSecond = await world.storage.listSessions(second.sessionId);
    if (fromSecond.outcome !== "found") throw new Error(`expected found, got ${fromSecond.outcome}`);
    expect(fromSecond.sessions.map((session) => session.sessionId)).toEqual([second.sessionId]);
  });

  it("accepts the new token", async () => {
    const { world, browser } = await signedIn();
    await rotateOnce(world, browser);
    const result = await refreshBrowser(world, browser);
    expect(result.outcome).toBe("rotated");
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(2);
  });

  it("revokes the session as refresh_reuse for the superseded token outside the grace window, and every later token fails", async () => {
    const { world, browser } = await signedIn();
    const { old, current } = await rotateOnce(world, browser);
    world.adapter.clock.advance(GRACE * SECOND + 1);
    const result = await presentRefresh(world, cookieHeader(world, browser.uat, [old]));
    expect(result.outcome).toBe("reuse");
    expectRevokedForReuse(world, browser.sessionId);
    await expectEveryLaterTokenEnded(world, browser, [current, old]);
  });

  it("revokes the session as refresh_reuse for a dropped sibling, and every later token fails", async () => {
    const { world, browser } = await signedIn();
    const original = browser.refresh;
    const first = await presentRefresh(world, cookieHeader(world, browser.uat, [original]));
    const sibling = await presentRefresh(world, cookieHeader(world, browser.uat, [original]));
    if (first.outcome !== "rotated" || sibling.outcome !== "grace") throw new Error("test setup: expected a rotation then a sibling");
    // The sibling's twin rotates normally, which drops the sibling.
    const next = await presentRefresh(world, cookieHeader(world, browser.uat, [first.token.value]));
    if (next.outcome !== "rotated") throw new Error(`expected rotated, got ${next.outcome}`);
    const dropped = await presentRefresh(world, cookieHeader(world, browser.uat, [sibling.token.value]));
    expect(dropped.outcome).toBe("reuse");
    const row = sessionRow(world, browser.sessionId);
    expect(row.revokeReason).toBe("refresh_reuse");
    expect(events(world).map((event) => event.type)).toEqual(["refresh_grace_reuse", "refresh_reuse", "session_revoked"]);
    await expectEveryLaterTokenEnded(world, browser, [next.token.value, first.token.value, original]);
  });

  for (const field of ["sid", "gen", "nonce", "mac"] as const) {
    for (const at of [0, 1_000]) {
      it(`treats a token with one character changed in its ${field} (${at === 0 ? "first" : "last"} character) as junk: no storage call, nothing written`, async () => {
        const { world, browser } = await signedIn();
        const before = snapshot(world);
        const changed = tamper(browser.refresh, field, at);
        expect(changed).not.toBe(browser.refresh);
        const result = await presentRefresh(world, cookieHeader(world, browser.uat, [changed]));
        expect(result.outcome).toBe("none");
        expect((await presentSignOut(world, cookieHeader(world, browser.uat, [changed]))).outcome).toBe("none");
        expect(world.storage.log).toEqual([]);
        expect(snapshot(world)).toBe(before);
      });
    }
  }

  it("treats a token whose sid is another session's as junk: no storage call, nothing written", async () => {
    const { world, browser } = await signedIn();
    const other = await signIn(world);
    const before = snapshot(world);
    // The other session's real token with the victim's uat: set aside by the prefix and refused by verifyRefresh.
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [other.refresh]))).outcome).toBe("none");
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [other.refresh]))).outcome).toBe("none");
    expect(world.storage.log).toEqual([]);
    expect(snapshot(world)).toBe(before);
  });

  it("refuses a valid token on a generation newer than the session's and revokes nothing", async () => {
    const { world, browser } = await signedIn();
    const newer = await mintToken(world, browser.sessionId, 1);
    const before = snapshot(world);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [newer.value]))).outcome).toBe("invalid_refresh");
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [newer.value]))).outcome).toBe("no_match");
    expect(snapshot(world)).toBe(before);
    expect((await refreshBrowser(world, browser)).outcome).toBe("rotated");
  });

  it("gives session_ended for a refresh after sign-out", async () => {
    const { world, browser } = await signedIn();
    const { old } = await rotateOnce(world, browser);
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("signed_out");
    const row = sessionRow(world, browser.sessionId);
    expect(row.revokeReason).toBe("sign_out");
    const before = snapshot(world);
    await expectEveryLaterTokenEnded(world, browser, [browser.refresh, old]);
    expect(snapshot(world)).toBe(before);
  });

  it("gives session_ended for a refresh after expiry", async () => {
    const { world, browser } = await signedIn({ lifetimeSeconds: 3_600 });
    world.adapter.clock.set(sessionRow(world, browser.sessionId).expiresAt);
    const before = snapshot(world);
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");
    expect(snapshot(world)).toBe(before);
  });

  it("returns rate_limited with the session bucket tripped and does not rotate", async () => {
    const { world, browser } = await signedIn({ sessionRefresh: { limit: 2, windowSeconds: 600 } });
    await rotateOnce(world, browser);
    await rotateOnce(world, browser);
    const rowBefore = sessionRow(world, browser.sessionId);
    const eventsBefore = events(world).length;
    const result = await refreshBrowser(world, browser);
    expect(result).toEqual({ outcome: "rate_limited", retryAfterSeconds: 600, newNonceHash: expect.any(String) });
    expect(sessionRow(world, browser.sessionId)).toEqual(rowBefore);
    expect(events(world).length).toBe(eventsBefore);
  });

  it("still revokes for a superseded token outside the window while the bucket is tripped", async () => {
    const { world, browser } = await signedIn({ sessionRefresh: { limit: 2, windowSeconds: 600 } });
    const { old } = await rotateOnce(world, browser);
    await rotateOnce(world, browser);
    expect((await refreshBrowser(world, browser)).outcome).toBe("rate_limited");
    world.adapter.clock.advance(GRACE * SECOND + 1);
    const rateRowsBefore = JSON.stringify(world.adapter.dump("rateLimits"));
    const result = await presentRefresh(world, cookieHeader(world, browser.uat, [old]));
    expect(result.outcome).toBe("reuse");
    expectRevokedForReuse(world, browser.sessionId);
    // The reuse consulted no limiter.
    expect(JSON.stringify(world.adapter.dump("rateLimits"))).toBe(rateRowsBefore);
    expect(world.storage.log.at(-1)?.calls.some((call) => call.includes("rateLimits"))).toBe(false);
  });
});

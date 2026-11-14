// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0019 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0090 TST-0036
// TST-0036, the refresh routes: POST /token with junk only, a live token, a reused one, a rate limit and a storage
// that throws; POST /signout with junk only, a live session and a reused token; and the flood from one address of
// junk values and of 1,000 valid-MAC tokens of a revoked session at the handshake, POST /token, POST /signout and
// reverify start, which writes no limiter row and leaves reuse detection and a live rotation working.

import { describe, expect, it } from "vitest";
import { base64urlDecode } from "../../src/crypto/index.js";
import { publicSetOf } from "../../src/keys/index.js";
import { createAccessTokenVerifier } from "../../src/tokens/index.js";
import {
  type World,
  SECOND,
  cookieHeader,
  createWorld,
  expectRefusal,
  expectSignedIn,
  expectSignedOut,
  junk,
  operations,
  rateLimitRows,
  request,
  sessionRow,
  signInDirect,
} from "./support.js";

function post(world: World, path: string, cookie: string | null): Request {
  return request(world, path, { method: "POST", cookie });
}

describe("POST /token", () => {
  it("with junk values only: 401 invalid_refresh with the signed-out cookies, no storage call and no bucket", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [junk(session.sessionId), junk(session.sessionId)])));
    await expectRefusal(response, 401, "invalid_refresh");
    expectSignedOut(world, response);
    expect(operations(world)).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
  });

  it("with a live token: 200 {accessToken, expiresAt} with the three cookies, expiresAt the token's exp in milliseconds", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    const body = (await response.json()) as { accessToken: string; expiresAt: number };
    expect(Object.keys(body).sort()).toEqual(["accessToken", "expiresAt"]);
    const claims = JSON.parse(new TextDecoder().decode(base64urlDecode(body.accessToken.split(".")[1] as string) as Uint8Array)) as { exp: number; sid: string };
    expect(body.expiresAt).toBe(claims.exp * 1000);
    expect(claims.sid).toBe(session.sessionId);
    const verified = await createAccessTokenVerifier(world.config, publicSetOf(world.secrets), { clock: () => world.clock.now() }).verifyAccessToken(body.accessToken);
    expect(verified.ok).toBe(true);
    expectSignedIn(world, response);
    expect(sessionRow(world, session.sessionId).currentGeneration).toBe(1);
  });

  it("with a reused token outside the grace window: 401 refresh_reuse with the signed-out cookies, and the session is revoked", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    expect((await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])))).status).toBe(200);
    world.clock.advance(31 * SECOND);
    const response = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])));
    await expectRefusal(response, 401, "refresh_reuse");
    expectSignedOut(world, response);
    expect(sessionRow(world, session.sessionId).revokeReason).toBe("refresh_reuse");
  });

  it("for a revoked session: 401 session_ended with the signed-out cookies", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    await world.adapter.revokeSession(session.sessionId, "admin");
    const response = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])));
    await expectRefusal(response, 401, "session_ended");
    expectSignedOut(world, response);
  });

  it("with a storage that throws: 503 unavailable and no cookie", async () => {
    const world = await createWorld({
      replace: {
        exchangeRefresh: async () => {
          throw new Error("storage down");
        },
      },
    });
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])));
    await expectRefusal(response, 503, "unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("over the session_refresh limit: 429 rate_limited with Retry-After and no cookie", async () => {
    const world = await createWorld({ settings: { sessionRefreshLimit: { limit: 1, windowSeconds: 600 } } });
    const session = await signInDirect(world);
    const first = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [session.first.value])));
    const next = expectSignedIn(world, first);
    const limited = await world.handle(post(world, "/token", cookieHeader(world, session.uat, [next])));
    await expectRefusal(limited, 429, "rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.headers.getSetCookie()).toEqual([]);
  });
});

describe("POST /signout", () => {
  it("with junk values only: 200 with the signed-out cookies and no storage call", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/signout", cookieHeader(world, session.uat, [junk(session.sessionId)])));
    expect(response.status).toBe(200);
    expectSignedOut(world, response);
    expect(operations(world)).toEqual([]);
    expect(sessionRow(world, session.sessionId).revokedAt).toBeUndefined();
  });

  it("with a live session: signOut gets the session id and the verified candidates, revokes as sign_out, 200 signed out", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/signout", cookieHeader(world, session.uat, [session.first.value])));
    expect(response.status).toBe(200);
    expectSignedOut(world, response);
    expect(operations(world)).toEqual(["signOut"]);
    const call = world.calls[0];
    if (call === undefined) throw new Error("test: signOut was not called");
    const [sessionId, candidates] = call.args as [string, { generation: number }[]];
    expect(sessionId).toBe(session.sessionId);
    expect(candidates.map((candidate) => candidate.generation)).toEqual([0]);
    expect(sessionRow(world, session.sessionId).revokeReason).toBe("sign_out");
  });

  it("with a storage that answers an outcome it does not define: 503 unavailable and no cookie", async () => {
    const world = await createWorld({ replace: { signOut: async () => ({ outcome: "maybe" }) } });
    const session = await signInDirect(world);
    const response = await world.handle(post(world, "/signout", cookieHeader(world, session.uat, [session.first.value])));
    await expectRefusal(response, 503, "unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("one address flooding the refresh routes", () => {
  /** The four routes that act on a refresh value, each as a request carrying `cookie`. */
  function routes(world: World, cookie: string): Request[] {
    return [
      request(world, "/handshake?redirect=%2Fpage", { cookie }),
      post(world, "/token", cookie),
      post(world, "/signout", cookie),
      request(world, "/github/start?intent=reverify&redirect=%2Fsettings", { cookie }),
    ];
  }

  it("junk, then 1,000 valid-MAC tokens of a revoked session per route: no limiter row, no 429, reuse still detected and a live token still rotates", { timeout: 300_000 }, async () => {
    const world = await createWorld();
    const revoked = await signInDirect(world);
    await world.adapter.revokeSession(revoked.sessionId, "admin");

    for (const sent of routes(world, cookieHeader(world, revoked.uat, [junk(revoked.sessionId)]))) {
      const response = await world.handle(sent);
      expect(response.status).not.toBe(429);
    }
    expect(operations(world)).toEqual([]);

    const valid = cookieHeader(world, revoked.uat, [revoked.first.value]);
    for (let round = 0; round < 1000; round++) {
      for (const sent of routes(world, valid)) {
        const response = await world.handle(sent);
        expect(response.status).not.toBe(429);
      }
    }
    expect(rateLimitRows(world)).toBe(0);
    expect(new Set(operations(world))).toEqual(new Set(["exchangeRefresh", "signOut", "reverifyStart"]));

    // Another session's reused token is still detected and revokes it.
    const reused = await signInDirect(world);
    expect((await world.handle(post(world, "/token", cookieHeader(world, reused.uat, [reused.first.value])))).status).toBe(200);
    world.clock.advance(31 * SECOND);
    await expectRefusal(await world.handle(post(world, "/token", cookieHeader(world, reused.uat, [reused.first.value]))), 401, "refresh_reuse");
    expect(sessionRow(world, reused.sessionId).revokeReason).toBe("refresh_reuse");

    // A third session's live token still rotates.
    const live = await signInDirect(world);
    const rotated = await world.handle(post(world, "/token", cookieHeader(world, live.uat, [live.first.value])));
    expect(rotated.status).toBe(200);
    expect(sessionRow(world, live.sessionId).currentGeneration).toBe(1);
    // Only the per-session success bucket of the rotations wrote a row; nothing per address.
    expect(world.adapter.dump("rateLimits").every((row) => row.key.startsWith("session_refresh:"))).toBe(true);
  });
});

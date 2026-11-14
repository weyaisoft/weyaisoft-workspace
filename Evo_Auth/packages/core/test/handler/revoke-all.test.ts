// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0017 REQ-0019 REQ-0027 REQ-0028 REQ-0044 ARC-0010 ARC-0011 ARC-0022 ARC-0036 TST-0078
// TST-0078, the core part: POST {basePath}/sessions/revoke-all ends every session of the caller and only theirs,
// through auth.handler only, on the in-memory adapter and its clock. Each browser signs in on the adapter and takes
// its access token from POST /token, so every token is a real one the handler issued. Each refusal is compared, byte
// for byte, with the same refusal from POST /sessions/revoke, and every refusal before the write is shown to leave
// the user's revokedAllAt as it was.

import { describe, expect, it } from "vitest";
import { HANDLER_STORAGE_OPERATIONS } from "../../src/handler/index.js";
import type { UserDoc } from "../../src/storage/index.js";
import { type Captured, capture } from "../selfservice/support.js";
import {
  Browser,
  ORIGIN,
  type RequestOptions,
  type World,
  createWorld,
  expectRefusal,
  expectSignedIn,
  expectSignedOut,
  operations,
  request,
  sessionRow,
  signInDirect,
  snapshot,
} from "./support.js";

const PATH = "/sessions/revoke-all";
const UNKNOWN_SESSION = "AAAAAAAAAAAAAAAAAAAAAA";

/** One signed-in browser: the cookies it holds after POST /token, and the access token that call issued. */
interface Signed {
  readonly browser: Browser;
  readonly sessionId: string;
  readonly userId: string;
  readonly token: string;
  /** The browser's Cookie header as it stood right after sign-in: uat, the refresh token and the session cookie. */
  readonly cookie: string;
}

/** Signs a browser in on the adapter (a new user, or `userId`'s) and takes its access token from POST /token. */
async function signIn(world: World, userId?: string): Promise<Signed> {
  const direct = await signInDirect(world, userId);
  const browser = new Browser(world);
  browser.jar.set(world.cookies.names.uat, direct.uat);
  browser.jar.set(world.cookies.names.refresh, direct.first.value);
  const issued = await browser.send("/token", { method: "POST" });
  expect(issued.status).toBe(200);
  return { browser, sessionId: direct.sessionId, userId: direct.userId, token: browser.accessToken(), cookie: browser.header() as string };
}

/** POST /sessions/revoke-all as `who`, with the listed Origin unless the options say otherwise. */
function revokeAll(world: World, who: Signed | null, options: RequestOptions = {}): Promise<Response> {
  return world.handle(request(world, PATH, { method: "POST", ...(who === null ? {} : { bearer: who.token }), ...options }));
}

/** POST /sessions/revoke as `who` for `target`, with the same options. */
function revokeOne(world: World, who: Signed | null, target: string, options: RequestOptions = {}): Promise<Response> {
  return world.handle(
    request(world, "/sessions/revoke", { method: "POST", ...(who === null ? {} : { bearer: who.token }), body: JSON.stringify({ sessionId: target }), ...options }),
  );
}

function userRow(world: World, userId: string): UserDoc {
  const row = world.adapter.dump("users").find((user) => user._id === userId);
  if (row === undefined) throw new Error("test: no user row has that id");
  return row;
}

/** Three browsers for user A and one for user B. */
async function twoUsers(world: World): Promise<{ a: Signed[]; b: Signed }> {
  const first = await signIn(world);
  const a = [first, await signIn(world, first.userId), await signIn(world, first.userId)];
  return { a, b: await signIn(world) };
}

/** The handshake for a Cookie header, coming back to /page. */
function handshake(world: World, cookie: string): Promise<Response> {
  return world.handle(request(world, "/handshake?redirect=%2Fpage", { cookie }));
}

/** POST /token for a Cookie header. */
function refresh(world: World, cookie: string): Promise<Response> {
  return world.handle(request(world, "/token", { method: "POST", cookie }));
}

/** A refusal and the same refusal from /sessions/revoke are the same response, byte for byte. */
function expectSameRefusal(ours: Captured, theirs: Captured): void {
  expect(ours).toEqual(theirs);
  expect(ours.setCookies).toEqual([]);
}

describe("TST-0078: POST /sessions/revoke-all answers as sign-out does", () => {
  it("answers 200 {revoked: true} with exactly sign-out's Set-Cookie headers, and the response equals /sessions/revoke's for the current session", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const c = await signIn(world);

    const response = await revokeAll(world, a);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    const ours = await capture(response);
    expect(JSON.parse(ours.body)).toEqual({ revoked: true });
    expectSignedOut(world, response);

    // POST /signout for the same browser: the same Set-Cookie headers, compared as lists.
    const signedOut = await world.handle(request(world, "/signout", { method: "POST", cookie: a.cookie }));
    expect(ours.setCookies).toEqual(signedOut.headers.getSetCookie());

    // Every other header and the body are those of POST /sessions/revoke ending the caller's own session.
    const own = await capture(await revokeOne(world, c, c.sessionId));
    expect(ours).toEqual(own);
  });

  it("asks for no reverification: a session never reverified succeeds", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    expect(sessionRow(world, a.sessionId).lastVerifiedAt).toBeUndefined();
    expect((await revokeAll(world, a)).status).toBe(200);
  });
});

describe("TST-0078: every session of the caller ends at once, and only the caller's", () => {
  it("afterwards each of A's access tokens gets 401 session_ended at GET /me, and B's still works", async () => {
    const world = await createWorld();
    const { a, b } = await twoUsers(world);
    for (const who of [...a, b]) expect((await world.handle(request(world, "/me", { bearer: who.token }))).status).toBe(200);

    expect((await revokeAll(world, a[0] as Signed)).status).toBe(200);

    for (const who of a) await expectRefusal(await world.handle(request(world, "/me", { bearer: who.token })), 401, "session_ended");
    expect((await world.handle(request(world, "/me", { bearer: b.token }))).status).toBe(200);
  });

  it("afterwards POST /token refuses each of A's refresh cookies with session_ended and the signed-out cookies, and rotates B's", async () => {
    const world = await createWorld();
    const { a, b } = await twoUsers(world);
    expect((await revokeAll(world, a[0] as Signed)).status).toBe(200);

    for (const who of a) {
      const response = await refresh(world, who.cookie);
      await expectRefusal(response, 401, "session_ended");
      expectSignedOut(world, response);
      expect(sessionRow(world, who.sessionId).currentGeneration).toBe(1);
    }
    expectSignedIn(world, await refresh(world, b.cookie));
    expect(sessionRow(world, b.sessionId).currentGeneration).toBe(2);
  });

  it("afterwards the handshake refuses each of A's refresh cookies, rotating nothing and signing the browser out, and rotates B's", async () => {
    const world = await createWorld();
    const { a, b } = await twoUsers(world);
    expect((await revokeAll(world, a[0] as Signed)).status).toBe(200);

    for (const who of a) {
      const response = await handshake(world, who.cookie);
      // Back to the page with the marker, as every handshake answer is, but with the signed-out cookies.
      expect(response.headers.get("location")).toBe("/page?evo_hs=1");
      expectSignedOut(world, response);
      expect(sessionRow(world, who.sessionId).currentGeneration).toBe(1);
    }
    const kept = await handshake(world, b.cookie);
    expect(kept.headers.get("location")).toBe("/page?evo_hs=1");
    expectSignedIn(world, kept);
  });

  it("records one session_revoked event for A with reason revoke_all and no session id, writes A's user row once and no session row", async () => {
    const world = await createWorld();
    const { a, b } = await twoUsers(world);
    const sessionsBefore = JSON.stringify(world.adapter.dump("sessions"));
    const accountsBefore = JSON.stringify(world.adapter.dump("accounts"));
    const otherUserBefore = JSON.stringify(userRow(world, b.userId));
    const eventsBefore = world.adapter.dump("authEvents").length;
    world.calls.length = 0;

    expect((await revokeAll(world, a[1] as Signed)).status).toBe(200);

    expect(operations(world)).toEqual(["checkSession", "hitRateLimit", "revokeAllSessions"]);
    expect(world.calls.at(-1)?.args).toEqual([a[0]?.userId]);
    const userWrites = (world.calls.at(-1)?.tx ?? []).filter((entry) => !entry.startsWith("get ") && !entry.startsWith("query "));
    expect(userWrites.filter((entry) => entry.includes("users"))).toHaveLength(1);
    expect(userWrites.filter((entry) => entry.includes("sessions"))).toEqual([]);
    expect(JSON.stringify(world.adapter.dump("sessions"))).toBe(sessionsBefore);
    expect(JSON.stringify(world.adapter.dump("accounts"))).toBe(accountsBefore);
    expect(JSON.stringify(userRow(world, b.userId))).toBe(otherUserBefore);
    expect(userRow(world, a[0]?.userId as string).revokedAllAt).toBe(world.clock.now());

    const events = world.adapter.dump("authEvents").slice(eventsBefore);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "session_revoked", userId: a[0]?.userId, reason: "revoke_all" });
    expect(events[0]?.sessionId).toBeUndefined();
  });

  it("acts on the token's own user whatever the request carries: a body naming another user ends only the caller's sessions", async () => {
    const world = await createWorld();
    const { a, b } = await twoUsers(world);
    world.calls.length = 0;
    const response = await revokeAll(world, a[0] as Signed, { body: JSON.stringify({ userId: b.userId, sessionId: b.sessionId }), headers: { "content-type": "application/json" } });
    expect(response.status).toBe(200);
    expect(world.calls.find((call) => call.operation === "revokeAllSessions")?.args).toEqual([a[0]?.userId]);
    expect(userRow(world, b.userId).revokedAllAt).toBeUndefined();
    expect((await world.handle(request(world, "/me", { bearer: b.token }))).status).toBe(200);
  });

  it("a session created after the call is live", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    expect((await revokeAll(world, a)).status).toBe(200);
    world.clock.advance(1);
    const later = await signIn(world, a.userId);
    expect((await world.handle(request(world, "/me", { bearer: later.token }))).status).toBe(200);
    expectSignedIn(world, await refresh(world, later.browser.header() as string));
  });
});

describe("TST-0078: what each route does with the caller's old token and cookies after the call", () => {
  it("GET /me, GET /sessions and every self-service POST: 401 session_ended; a second revoke-all with the old token too", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    expect((await revokeAll(world, a)).status).toBe(200);
    const flagged = userRow(world, a.userId).revokedAllAt;

    await expectRefusal(await world.handle(request(world, "/me", { bearer: a.token })), 401, "session_ended");
    await expectRefusal(await world.handle(request(world, "/sessions", { bearer: a.token })), 401, "session_ended");
    await expectRefusal(await revokeOne(world, a, a.sessionId), 401, "session_ended");
    await expectRefusal(await world.handle(request(world, "/account/delete", { method: "POST", bearer: a.token })), 401, "session_ended");
    world.clock.advance(1);
    const before = snapshot(world);
    const again = await revokeAll(world, a);
    await expectRefusal(again, 401, "session_ended");
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(snapshot(world)).toBe(before);
    expect(userRow(world, a.userId).revokedAllAt).toBe(flagged);
  });

  it("POST /signout: 200 with the signed-out cookies, and the reverification start finds no live session to reverify", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    expect((await revokeAll(world, a)).status).toBe(200);

    const signedOut = await world.handle(request(world, "/signout", { method: "POST", cookie: a.cookie }));
    expect(signedOut.status).toBe(200);
    expectSignedOut(world, signedOut);

    world.calls.length = 0;
    const reverify = await world.handle(request(world, "/github/start?intent=reverify&redirect=%2Fsettings", { cookie: a.cookie }));
    expect(operations(world)).toEqual(["reverifyStart"]);
    expect(reverify.status).not.toBe(302);
    // The sign-in page with the error, never the provider.
    expect(new URL(reverify.headers.get("location") as string).searchParams.get("error")).toBe("oauth_failed");
    expect(reverify.headers.getSetCookie()).toEqual([]);
    expect(world.logLines.at(-1)).toEqual(["oauth.start_refused", "oauth_failed"]);
    expect(world.fake.authorizeRequests).toEqual([]);
  });
});

describe("TST-0078: refusals before the write change nothing and match POST /sessions/revoke byte for byte", () => {
  const ORIGINS: readonly (readonly [what: string, origin: string | null, headers: Record<string, string>])[] = [
    ["no Origin", null, {}],
    ["Origin null", "null", {}],
    ["an unlisted origin, as a cross-site form would send", "https://evil.example.net", { "content-type": "application/x-www-form-urlencoded" }],
  ];
  for (const [what, origin, headers] of ORIGINS) {
    it(`with ${what}: 403 origin_refused before the token is read, with no storage call`, async () => {
      const world = await createWorld();
      const a = await signIn(world);
      const before = snapshot(world);
      world.calls.length = 0;

      const sent = request(world, PATH, { method: "POST", bearer: a.token, origin, headers, body: "userId=x" });
      const read: string[] = [];
      const get = sent.headers.get.bind(sent.headers);
      sent.headers.get = (name: string) => {
        read.push(name.toLowerCase());
        return get(name);
      };
      const response = await world.handle(sent);
      await expectRefusal(response, 403, "origin_refused");
      expect(read).not.toContain("authorization");
      expect(read).not.toContain("cookie");
      expect(sent.bodyUsed).toBe(false);
      expect(operations(world)).toEqual([]);
      expect(snapshot(world)).toBe(before);
      expect(userRow(world, a.userId).revokedAllAt).toBeUndefined();
      expectSameRefusal(await capture(response), await capture(await revokeOne(world, a, a.sessionId, { origin, headers })));
    });
  }

  for (const [what, options] of [
    ["no Bearer token", { bearer: undefined }],
    ["a malformed Authorization header", { headers: { authorization: "Bearer not a token" } }],
    ["a token that does not verify", { headers: { authorization: "Bearer not-a-token" } }],
  ] as const) {
    it(`with ${what}: 401 unauthenticated with no storage call`, async () => {
      const world = await createWorld();
      const a = await signIn(world);
      const before = snapshot(world);
      world.calls.length = 0;
      const response = await revokeAll(world, null, options);
      await expectRefusal(response, 401, "unauthenticated");
      expect(operations(world)).toEqual([]);
      expect(snapshot(world)).toBe(before);
      expect(userRow(world, a.userId).revokedAllAt).toBeUndefined();
      expectSameRefusal(await capture(response), await capture(await revokeOne(world, null, a.sessionId, options)));
    });
  }

  it("with an unexpired token of a revoked session: 401 session_ended, nothing written", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await world.adapter.revokeSession(a.sessionId, "admin");
    const before = snapshot(world);
    const response = await revokeAll(world, a);
    await expectRefusal(response, 401, "session_ended");
    expect(snapshot(world)).toBe(before);
    expect(userRow(world, a.userId).revokedAllAt).toBeUndefined();
    expectSameRefusal(await capture(response), await capture(await revokeOne(world, a, UNKNOWN_SESSION)));
  });

  it("with an unexpired token of a banned user: 401 session_ended, nothing written", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    world.clock.advance(1);
    await world.adapter.banUser(a.userId);
    const flagged = userRow(world, a.userId).revokedAllAt;
    world.clock.advance(1);
    const before = snapshot(world);
    const response = await revokeAll(world, a);
    await expectRefusal(response, 401, "session_ended");
    expect(snapshot(world)).toBe(before);
    expect(userRow(world, a.userId).revokedAllAt).toBe(flagged);
    expectSameRefusal(await capture(response), await capture(await revokeOne(world, a, UNKNOWN_SESSION)));
  });

  it("with an unexpired token of a session ended by an earlier revoke-all: 401 session_ended, nothing written", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, a.userId);
    expect((await revokeAll(world, other)).status).toBe(200);
    const flagged = userRow(world, a.userId).revokedAllAt;
    world.clock.advance(1);
    const before = snapshot(world);
    const response = await revokeAll(world, a);
    await expectRefusal(response, 401, "session_ended");
    expect(snapshot(world)).toBe(before);
    expect(userRow(world, a.userId).revokedAllAt).toBe(flagged);
    expectSameRefusal(await capture(response), await capture(await revokeOne(world, a, UNKNOWN_SESSION)));
  });

  for (const method of ["GET", "PUT"]) {
    it(`as ${method}: 405 method_not_allowed with Allow: POST, with no storage call`, async () => {
      const world = await createWorld();
      const a = await signIn(world);
      const before = snapshot(world);
      world.calls.length = 0;
      const response = await revokeAll(world, a, { method, origin: ORIGIN });
      await expectRefusal(response, 405, "method_not_allowed");
      expect(response.headers.get("allow")).toBe("POST");
      expect(operations(world)).toEqual([]);
      expect(snapshot(world)).toBe(before);
      expect(userRow(world, a.userId).revokedAllAt).toBeUndefined();
      expectSameRefusal(
        await capture(response),
        await capture(await world.handle(request(world, "/sessions/revoke", { method, origin: ORIGIN, bearer: a.token }))),
      );
    });
  }

  it("the request past the self_service limit is 429 rate_limited with Retry-After and writes nothing; a POST /sessions/revoke before it counted in the same bucket", async () => {
    const world = await createWorld();
    const { limit, windowSeconds } = world.config.rateLimits.self_service;
    expect(limit).toBe(30);
    const a = await signIn(world);
    const other = await signIn(world, a.userId);

    // Hit 1: a real revocation of another of A's sessions. Hits 2 to 30: revocations of an unknown id, each counted.
    expect((await revokeOne(world, a, other.sessionId)).status).toBe(200);
    for (let hit = 2; hit <= limit; hit++) await expectRefusal(await revokeOne(world, a, UNKNOWN_SESSION), 404, "not_found");
    expect(world.adapter.dump("rateLimits").find((row) => row.key === `self_service:${a.sessionId}`)?.count).toBe(limit);

    // Hit 31: revoke-all.
    const users = JSON.stringify(world.adapter.dump("users"));
    const sessions = JSON.stringify(world.adapter.dump("sessions"));
    const events = JSON.stringify(world.adapter.dump("authEvents"));
    world.calls.length = 0;
    const response = await revokeAll(world, a);
    await expectRefusal(response, 429, "rate_limited");
    expect(response.headers.get("retry-after")).toBe(String(windowSeconds));
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(operations(world)).toEqual(["checkSession", "hitRateLimit"]);
    expect(JSON.stringify(world.adapter.dump("users"))).toBe(users);
    expect(JSON.stringify(world.adapter.dump("sessions"))).toBe(sessions);
    expect(JSON.stringify(world.adapter.dump("authEvents"))).toBe(events);
    expect(userRow(world, a.userId).revokedAllAt).toBeUndefined();
    expectSameRefusal(await capture(response), await capture(await revokeOne(world, a, UNKNOWN_SESSION)));
  });

  it("POST /sessions/revoke and POST /sessions/revoke-all count in the one self_service bucket of the session", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, a.userId);
    expect((await revokeOne(world, a, other.sessionId)).status).toBe(200);
    expect((await revokeAll(world, a)).status).toBe(200);
    const rows = world.adapter.dump("rateLimits").map((row) => [row.key, row.count]);
    expect(rows.filter(([key]) => String(key).startsWith("self_service:"))).toEqual([[`self_service:${a.sessionId}`, 2]]);
  });
});

describe("TST-0078: storage outcomes the route does not expect", () => {
  it("a user removed between checkSession and the write (not_found) is 401 session_ended with no cookie", async () => {
    const world = await createWorld({ replace: { revokeAllSessions: async () => ({ outcome: "not_found" }) } });
    const a = await signIn(world);
    const response = await revokeAll(world, a);
    await expectRefusal(response, 401, "session_ended");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("a throw from revokeAllSessions is 503 unavailable with no cookie", async () => {
    const world = await createWorld({ replace: { revokeAllSessions: async () => Promise.reject(new Error("storage down")) } });
    const a = await signIn(world);
    const response = await revokeAll(world, a);
    await expectRefusal(response, 503, "unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("the handler's wiring check requires revokeAllSessions of every storage it is given", async () => {
    expect(HANDLER_STORAGE_OPERATIONS).toContain("revokeAllSessions");
    const world = await createWorld();
    const { revokeAllSessions: _dropped, ...partial } = world.storage;
    await expect(world.handler(request(world, PATH, { method: "POST" }), { storage: partial as never })).rejects.toThrow(/context\.storage\.revokeAllSessions/);
  });
});

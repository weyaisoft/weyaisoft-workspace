// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0018 TST-0011
// TST-0011: every failure through the handler is the one generic refusal. Each reason code is triggered through
// auth.handler and its body and status compared with the code table; a foreign and a missing session id get the same
// bytes, so do an unknown user and an ended session; GET navigation failures redirect to signInUrl with error=code;
// input holding script text never comes back. The 401, 405 and 429 headers are checked on every response by support.

import { describe, expect, it } from "vitest";
import { ERROR_CODES, type ErrorCode } from "../../src/errors/index.js";
import {
  ORIGIN,
  type World,
  cookieHeader,
  createWorld,
  expectRefusal,
  junk,
  request,
  sessionRow,
  signInDirect,
  signInThrough,
} from "./support.js";

const STATUS = new Map<string, number>(ERROR_CODES.map((row) => [row.code, row.status]));

async function expectCode(response: Response, code: ErrorCode): Promise<void> {
  await expectRefusal(response, STATUS.get(code) as number, code);
}

/** The whole response as text, headers included, for "nothing echoed" checks. */
async function everything(response: Response): Promise<string> {
  return `${response.status} ${JSON.stringify([...response.headers])} ${await response.clone().text()}`;
}

/** A world with a signed-in browser whose access token is the Bearer token. */
async function withBearer(options: Parameters<typeof createWorld>[0] = {}): Promise<{ world: World; bearer: string; sessionId: string }> {
  const world = await createWorld(options);
  const { browser } = await signInThrough(world);
  const uat = browser.jar.get(world.cookies.names.uat) as string;
  return { world, bearer: browser.accessToken(), sessionId: uat.slice(uat.indexOf(".") + 1) };
}

describe("each reason code through the handler", () => {
  it("invalid_request: a prefetch of the handshake", async () => {
    const world = await createWorld();
    await expectCode(await world.handle(request(world, "/handshake?redirect=%2F", { headers: { purpose: "prefetch" } })), "invalid_request");
  });

  it("invalid_request: a revoke body that is not one session id", async () => {
    const { world, bearer } = await withBearer();
    await expectCode(await world.handle(request(world, "/sessions/revoke", { method: "POST", bearer, body: '{"sessionId":1}' })), "invalid_request");
  });

  it("origin_refused: a POST from an unlisted origin", async () => {
    const world = await createWorld();
    await expectCode(await world.handle(request(world, "/signout", { method: "POST", origin: "https://evil.example.net" })), "origin_refused");
  });

  it("proxy_refused: a request without the proxy secret in proxy mode", async () => {
    const world = await createWorld({ proxy: true });
    world.proxyHeaders = { "X-Evo-Client-IP": "203.0.113.7" };
    await expectCode(await world.handle(request(world, "/me")), "proxy_refused");
  });

  it("proxy_refused: the right secret with a client address that is not one IP literal", async () => {
    const world = await createWorld({ proxy: true });
    world.proxyHeaders = { ...world.proxyHeaders, "X-Evo-Client-IP": "203.0.113.7, 198.51.100.1" };
    await expectCode(await world.handle(request(world, "/me")), "proxy_refused");
  });

  it("rate_limited: GET /me over the self_read limit, with Retry-After", async () => {
    const { world, bearer } = await withBearer({ config: { rateLimits: { self_read: { limit: 1, windowSeconds: 600 } } } });
    expect((await world.handle(request(world, "/me", { bearer }))).status).toBe(200);
    const limited = await world.handle(request(world, "/me", { bearer }));
    await expectCode(limited, "rate_limited");
    expect(limited.headers.get("retry-after")).toBe("600");
  });

  it("oauth_failed: the callback without the oauth cookie redirects to signInUrl with error=oauth_failed", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/github/callback?code=x&state=y"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/sign-in?error=oauth_failed`);
    expect(await response.text()).toBe("");
  });

  it("invalid_request at a navigation route: start with an unknown intent redirects with error=invalid_request", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/github/start?intent=other"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/sign-in?error=invalid_request`);
  });

  it("invalid_refresh: POST /token with junk only", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    await expectCode(await world.handle(request(world, "/token", { method: "POST", cookie: cookieHeader(world, session.uat, [junk(session.sessionId)]) })), "invalid_refresh");
  });

  it("session_ended: POST /token for a revoked session", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    await world.adapter.revokeSession(session.sessionId, "admin");
    await expectCode(await world.handle(request(world, "/token", { method: "POST", cookie: cookieHeader(world, session.uat, [session.first.value]) })), "session_ended");
  });

  it("refresh_reuse: POST /token with a superseded token outside the grace window", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const cookie = cookieHeader(world, session.uat, [session.first.value]);
    expect((await world.handle(request(world, "/token", { method: "POST", cookie }))).status).toBe(200);
    world.clock.advance(31_000);
    await expectCode(await world.handle(request(world, "/token", { method: "POST", cookie })), "refresh_reuse");
  });

  it("unauthenticated: GET /me with a token that does not verify", async () => {
    const world = await createWorld();
    await expectCode(await world.handle(request(world, "/me", { bearer: "e30.e30.c2ln" })), "unauthenticated");
  });

  it("not_found: an unknown path", async () => {
    const world = await createWorld();
    await expectCode(await world.handle(request(world, "/users")), "not_found");
  });

  it("method_not_allowed: OPTIONS on every path, with the path's methods in Allow", async () => {
    const world = await createWorld();
    for (const [path, allow] of [["/token", "POST"], ["/me", "GET"], ["/handshake", "GET"], ["/github/start", "GET"]] as const) {
      const response = await world.handle(request(world, path, { method: "OPTIONS" }));
      await expectCode(response, "method_not_allowed");
      expect(response.headers.get("allow")).toBe(allow);
    }
  });

  it("reverification_required: account deletion from a session fresh from sign-in", async () => {
    const { world, bearer, sessionId } = await withBearer();
    await expectCode(await world.handle(request(world, "/account/delete", { method: "POST", bearer })), "reverification_required");
    expect(sessionRow(world, sessionId).revokedAt).toBeUndefined();
  });

  it("unavailable: an exception thrown inside a route", async () => {
    const world = await createWorld({
      replace: {
        signOut: async () => {
          throw new Error("adapter failure");
        },
      },
    });
    const session = await signInDirect(world);
    await expectCode(await world.handle(request(world, "/signout", { method: "POST", cookie: cookieHeader(world, session.uat, [session.first.value]) })), "unavailable");
  });
});

describe("refusals that must not tell cases apart", () => {
  it("a foreign and a missing session id at POST /sessions/revoke get the same refusal, byte for byte", async () => {
    const { world, bearer } = await withBearer();
    const other = await signInDirect(world);
    const foreign = await world.handle(request(world, "/sessions/revoke", { method: "POST", bearer, body: JSON.stringify({ sessionId: other.sessionId }) }));
    const missing = await world.handle(request(world, "/sessions/revoke", { method: "POST", bearer, body: JSON.stringify({ sessionId: "AAAAAAAAAAAAAAAAAAAAAA" }) }));
    await expectCode(foreign, "not_found");
    expect(await everything(foreign)).toBe(await everything(missing));
    expect(sessionRow(world, other.sessionId).revokedAt).toBeUndefined();
  });

  it("an unknown (deleted) user and an ended session at GET /me get the same refusal, byte for byte", async () => {
    const deleted = await withBearer();
    const user = sessionRow(deleted.world, deleted.sessionId).userId;
    await deleted.world.adapter.deleteUserStart(user);
    const ended = await withBearer();
    await ended.world.adapter.revokeSession(ended.sessionId, "admin");
    const one = await deleted.world.handle(request(deleted.world, "/me", { bearer: deleted.bearer }));
    const two = await ended.world.handle(request(ended.world, "/me", { bearer: ended.bearer }));
    await expectCode(one, "session_ended");
    expect(await everything(one)).toBe(await everything(two));
  });
});

describe("no input is echoed", () => {
  const SCRIPT = "<script>alert(1)</script>";

  it("script text in the path, the query, the Origin, the Bearer token and the body never comes back", async () => {
    const { world, bearer } = await withBearer();
    const responses = [
      await world.handle(request(world, `/${encodeURIComponent(SCRIPT)}`)),
      await world.handle(request(world, `/github/start?redirect=${encodeURIComponent(SCRIPT)}`)),
      await world.handle(request(world, `/handshake?redirect=${encodeURIComponent(SCRIPT)}`)),
      await world.handle(request(world, `/github/callback?code=${encodeURIComponent(SCRIPT)}&state=${encodeURIComponent(SCRIPT)}`)),
      await world.handle(request(world, "/signout", { method: "POST", origin: SCRIPT })),
      await world.handle(request(world, "/me", { bearer: SCRIPT })),
      await world.handle(request(world, "/sessions/revoke", { method: "POST", bearer, body: JSON.stringify({ sessionId: SCRIPT }) })),
      await world.handle(request(world, "/token", { method: "PUT", headers: { "x-input": SCRIPT } })),
    ];
    for (const response of responses) {
      const text = (await everything(response)).toLowerCase();
      expect(text).not.toContain("<script");
      expect(text).not.toContain("%3cscript");
      expect(text).not.toContain("alert(1)");
      expect(text).not.toContain("alert%281%29");
    }
  });
});

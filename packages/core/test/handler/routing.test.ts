// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0018 REQ-0019 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0090 TST-0011 TST-0036
// TST-0036's route walk and TST-0011's 404 and 405 cases, through auth.handler only: every method on every path, the
// near-miss paths, the order of checks when a request fails several at once, the wiring check, an exception from a
// route, the client-address refusals and the documented answer of each route to a cookieless or Bearer-less request.

import { describe, expect, it } from "vitest";
import { jwkThumbprint } from "../../src/crypto/index.js";
import { JWKS_CACHE_CONTROL } from "../../src/keys/index.js";
import type { Storage } from "../../src/storage/index.js";
import {
  ORIGIN,
  cookieHeader,
  createWorld,
  expectRefusal,
  expectSignedOut,
  operations,
  rateLimitRows,
  request,
  signInDirect,
  snapshot,
} from "./support.js";

/** The route table: each path under basePath and the methods it answers. */
const TABLE: readonly (readonly [path: string, allow: string])[] = [
  ["/github/start", "GET"],
  ["/github/callback", "GET"],
  ["/handshake", "GET"],
  ["/token", "POST"],
  ["/signout", "POST"],
  ["/me", "GET"],
  ["/sessions", "GET"],
  ["/sessions/revoke", "POST"],
  ["/sessions/revoke-all", "POST"],
  ["/account/delete", "POST"],
  ["/.well-known/jwks.json", "GET"],
];

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

describe("405 for every method a path does not list", () => {
  for (const [path, allow] of TABLE) {
    for (const method of METHODS.filter((candidate) => candidate !== allow)) {
      it(`${method} ${path} is 405 method_not_allowed with Allow: ${allow}, touching no storage`, async () => {
        const world = await createWorld();
        const response = await world.handle(request(world, path, { method }));
        await expectRefusal(response, 405, "method_not_allowed");
        expect(response.headers.get("allow")).toBe(allow);
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(operations(world)).toEqual([]);
      });
    }
  }
});

describe("404 for every near-miss path", () => {
  const nearMisses: readonly (readonly [string, string])[] = [
    ["a trailing slash", "/token/"],
    ["a doubled slash", "//token"],
    ["a doubled slash inside a path", "/sessions//revoke"],
    ["an encoded segment", "/%74oken"],
    ["an encoded slash", "/sessions%2Frevoke"],
    ["another letter case", "/Token"],
    ["another letter case in a provider path", "/github/Start"],
    ["a query on a path that reads none", "/me?x=1"],
    ["a query on the token path", "/token?x=1"],
    ["a query on the revoke-all path", "/sessions/revoke-all?userId=x"],
    ["the revoke-all path with a trailing slash", "/sessions/revoke-all/"],
    ["the revoke-all path in another letter case", "/sessions/Revoke-All"],
    ["a query on the JWKS path", "/.well-known/jwks.json?v=2"],
    ["basePath itself", ""],
    ["basePath with a trailing slash", "/"],
    ["the dropped GET /session", "/session"],
    ["an unknown provider", "/gitlab/start"],
    ["an unknown provider's callback", "/gitlab/callback"],
    ["a provider id in another case", "/GitHub/start"],
    ["an encoded provider id", "/%67ithub/start"],
    ["a provider path with an unknown action", "/github/other"],
    ["a provider path with a trailing slash", "/github/start/"],
    ["a provider path one level too deep", "/github/start/again"],
  ];
  for (const [what, path] of nearMisses) {
    it(`${what} is 404 not_found and runs nothing`, async () => {
      const world = await createWorld();
      for (const method of ["GET", "POST"]) {
        const response = await world.handle(request(world, path, { method }));
        await expectRefusal(response, 404, "not_found");
        expect(response.headers.getSetCookie()).toEqual([]);
      }
      expect(operations(world)).toEqual([]);
      expect(world.fake.authorizeRequests).toEqual([]);
    });
  }

  it("a path outside basePath, or one that only starts with its letters, is 404 not_found", async () => {
    const world = await createWorld();
    for (const url of ["https://app.example.com/token", "https://app.example.com/authx/token", "https://app.example.com/", "https://app.example.com/auth.well-known/jwks.json"]) {
      await expectRefusal(await world.handle(request(world, url, { method: "POST" })), 404, "not_found");
    }
    expect(operations(world)).toEqual([]);
  });

  it("an unknown provider segment never reaches start: no oauth cookie, no provider redirect", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/gitlab/start?redirect=%2Fpage"));
    await expectRefusal(response, 404, "not_found");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(world.fake.authorizeRequests).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
    expect(operations(world)).toEqual([]);
  });
});

describe("the order of checks", () => {
  it("in proxy mode, a request failing every check gets proxy_refused first", async () => {
    const world = await createWorld({ proxy: true });
    world.proxyHeaders = {};
    const response = await world.handle(request(world, "/nowhere", { method: "POST", origin: null }));
    await expectRefusal(response, 403, "proxy_refused");
    expect(operations(world)).toEqual([]);
  });

  it("past the client address, an unknown path wins over a wrong method and a missing Origin", async () => {
    const world = await createWorld({ proxy: true });
    await expectRefusal(await world.handle(request(world, "/nowhere", { method: "POST", origin: null })), 404, "not_found");
  });

  it("past the path, a wrong method wins over a missing Origin", async () => {
    const world = await createWorld({ proxy: true });
    const response = await world.handle(request(world, "/me", { method: "POST", origin: null }));
    await expectRefusal(response, 405, "method_not_allowed");
    expect(response.headers.get("allow")).toBe("GET");
  });

  it("past the method, a POST without Origin is origin_refused before the route, whatever cookies it carries", async () => {
    const world = await createWorld({ proxy: true });
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/token", { method: "POST", origin: null, cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    await expectRefusal(response, 403, "origin_refused");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(operations(world)).toEqual([]);
  });

  it("with an address that will not resolve, the refusal comes before a 404, a 405 and the Origin check", async () => {
    const world = await createWorld();
    world.connectionAddress = undefined;
    for (const [path, method] of [["/nowhere", "GET"], ["/me", "POST"], ["/token", "POST"]] as const) {
      await expectRefusal(await world.handle(request(world, path, { method, origin: null })), 503, "unavailable");
    }
    expect(operations(world)).toEqual([]);
  });
});

describe("the client address", () => {
  it("without a proxy secret and with no connection address: unavailable, logged by event name with no address", async () => {
    const world = await createWorld();
    world.connectionAddress = undefined;
    const response = await world.handle(request(world, "/.well-known/jwks.json"));
    await expectRefusal(response, 503, "unavailable");
    expect(world.logLines).toEqual([["handler.client_address_unavailable", "unavailable"]]);
    expect(operations(world)).toEqual([]);
  });

  it("an unparsable connection address is the same unavailable, and the log holds neither it nor any address", async () => {
    const world = await createWorld();
    const unparsable = "198.51.100.300-address-marker";
    world.connectionAddress = { source: "connection", address: unparsable };
    const response = await world.handle(request(world, "/me"));
    await expectRefusal(response, 503, "unavailable");
    expect(world.logLines).toEqual([["handler.client_address_unavailable", "unavailable"]]);
    expect(JSON.stringify(world.logLines)).not.toContain("198.51.100");
    expect(await response.text()).not.toContain("198.51.100");
  });

  it("a Convex development-metadata address is refused outside devMode", async () => {
    const world = await createWorld();
    world.connectionAddress = { source: "convex_dev_metadata", address: "127.0.0.1" };
    await expectRefusal(await world.handle(request(world, "/me")), 503, "unavailable");
  });

  it("in proxy mode a wrong proxy secret is proxy_refused, and is not logged as unavailable", async () => {
    const world = await createWorld({ proxy: true });
    // The right value with its first character dropped.
    const right = world.proxyHeaders["X-Evo-Proxy-Secret"] as string;
    world.proxyHeaders = { ...world.proxyHeaders, "X-Evo-Proxy-Secret": right.slice(1) };
    await expectRefusal(await world.handle(request(world, "/me")), 403, "proxy_refused");
    expect(world.logLines).toEqual([]);
  });

  it("in proxy mode the connection address is never read", async () => {
    const world = await createWorld({ proxy: true });
    let reads = 0;
    const context = {
      storage: world.storage,
      get connectionAddress() {
        reads += 1;
        return { source: "connection" as const, address: "203.0.113.9" };
      },
    };
    const response = await world.handler(request(world, "/.well-known/jwks.json"), context);
    expect(response.status).toBe(200);
    expect(reads).toBe(0);
  });
});

describe("the wiring check", () => {
  it("a missing context.storage is a thrown TypeError naming it, before any header is read", async () => {
    const world = await createWorld();
    const sent = request(world, "/token", { method: "POST" });
    const read: string[] = [];
    const original = sent.headers.get.bind(sent.headers);
    sent.headers.get = (name: string) => {
      read.push(name);
      return original(name);
    };
    await expect(world.handler(sent, {} as never)).rejects.toThrow(new TypeError("auth.handler: context.storage must be a storage adapter"));
    await expect(world.handler(sent, undefined as never)).rejects.toThrow(TypeError);
    expect(read).toEqual([]);
    expect(world.logLines).toEqual([]);
  });

  it("a storage missing an operation the routes call is a TypeError naming that operation", async () => {
    const world = await createWorld();
    const { signOut: _dropped, ...partial } = world.storage;
    await expect(world.handler(request(world, "/me"), { storage: partial as unknown as Storage })).rejects.toThrow(
      new TypeError("auth.handler: context.storage.signOut must be a function"),
    );
  });

  it("a request that is not a Request is a TypeError", async () => {
    const world = await createWorld();
    await expect(world.handler({ url: `${ORIGIN}/auth/me`, method: "GET" } as never, { storage: world.storage })).rejects.toThrow(
      new TypeError("auth.handler: request must be a Request"),
    );
  });
});

describe("an exception from a route", () => {
  it("is answered unavailable, logged by event name, with nothing of the exception in the response", async () => {
    const marker = "exception-marker-5d2a";
    const world = await createWorld({
      replace: {
        signOut: async () => {
          throw new Error(marker);
        },
      },
    });
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/signout", { method: "POST", cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    await expectRefusal(response, 503, "unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(JSON.stringify([...response.headers])).not.toContain(marker);
    expect(world.logLines).toContainEqual(["handler.failed", "unavailable"]);
    expect(JSON.stringify(world.logLines)).not.toContain(marker);
  });
});

describe("each route's documented answer with nothing to check", () => {
  it("GET /{provider}/start with a valid redirect: 302 to the provider with the oauth cookie, no storage call, no bucket", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/github/start?redirect=%2Fdashboard"));
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location") as string).origin).toBe(new URL(world.fake.urls.loginBase).origin);
    expect(response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")))).toEqual([world.cookies.names.oauth]);
    expect(operations(world)).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
  });

  it("GET /{provider}/callback without the oauth cookie: 303 to signInUrl with error=oauth_failed, no bucket", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/github/callback?code=c&state=s"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=oauth_failed");
    expect(response.headers.getSetCookie()).toEqual([world.cookies.clearOAuth()]);
    expect(operations(world)).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
  });

  it("GET /handshake without cookies: the signed-out 307, no storage call", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/handshake?redirect=%2Fpage"));
    expect(response.status).toBe(307);
    expectSignedOut(world, response);
    expect(operations(world)).toEqual([]);
  });

  it("a prefetch of the handshake gets the prefetch refusal: 400 invalid_request, no Set-Cookie, no storage call", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(
      request(world, "/handshake?redirect=%2Fpage", { cookie: cookieHeader(world, session.uat, [session.first.value]), headers: { "sec-purpose": "prefetch" } }),
    );
    await expectRefusal(response, 400, "invalid_request");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(operations(world)).toEqual([]);
  });

  it("HEAD /handshake is 405 with Allow: GET and is not handshaken", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/handshake?redirect=%2Fpage", { method: "HEAD", cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    await expectRefusal(response, 405, "method_not_allowed");
    expect(response.headers.get("allow")).toBe("GET");
    expect(operations(world)).toEqual([]);
  });

  it("GET /me and GET /sessions without a Bearer token: 401 unauthenticated, no storage call, no bucket", async () => {
    const world = await createWorld();
    for (const path of ["/me", "/sessions"]) await expectRefusal(await world.handle(request(world, path)), 401, "unauthenticated");
    expect(operations(world)).toEqual([]);
    expect(rateLimitRows(world)).toBe(0);
  });

  it("POST /sessions/revoke, POST /sessions/revoke-all and POST /account/delete without a Bearer token: 401 unauthenticated, nothing written", async () => {
    const world = await createWorld();
    const before = snapshot(world);
    for (const path of ["/sessions/revoke", "/sessions/revoke-all", "/account/delete"]) {
      await expectRefusal(await world.handle(request(world, path, { method: "POST", body: '{"sessionId":"x"}' })), 401, "unauthenticated");
    }
    expect(operations(world)).toEqual([]);
    expect(snapshot(world)).toBe(before);
  });

  it("POST /token without cookies: 401 invalid_refresh with the signed-out cookies, no storage call", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/token", { method: "POST" }));
    await expectRefusal(response, 401, "invalid_refresh");
    expectSignedOut(world, response);
    expect(operations(world)).toEqual([]);
  });

  it("POST /signout without cookies: 200 with the signed-out cookies and no body, no storage call", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/signout", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expectSignedOut(world, response);
    expect(operations(world)).toEqual([]);
  });

  it("GET /.well-known/jwks.json: the public set's kty, crv, x, y and recomputed kid only, cached publicly for 300 seconds", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/.well-known/jwks.json"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(JWKS_CACHE_CONTROL);
    expect(JWKS_CACHE_CONTROL).toBe("public, max-age=300");
    expect(response.headers.get("content-type")).toBe("application/json");
    const body = (await response.json()) as { keys: Record<string, unknown>[] };
    const published = JSON.parse(world.env.EVO_AUTH_PUBLIC_KEYS as string) as { kty: "EC"; crv: "P-256"; x: string; y: string }[];
    expect(body.keys).toHaveLength(published.length);
    for (const [index, key] of body.keys.entries()) {
      expect(Object.keys(key).sort()).toEqual(["crv", "kid", "kty", "x", "y"]);
      const source = published[index] as { kty: "EC"; crv: "P-256"; x: string; y: string };
      expect(key).toEqual({ kty: source.kty, crv: source.crv, x: source.x, y: source.y, kid: await jwkThumbprint(source) });
    }
    expect(JSON.stringify(body)).not.toContain('"d"');
    expect(operations(world)).toEqual([]);
  });
});

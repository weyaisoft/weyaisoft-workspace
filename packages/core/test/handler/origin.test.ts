// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0017 TST-0010
// TST-0010: every POST route is refused without an allowed Origin, before the body or any cookie is read, with no
// storage call and no bucket. Each request carries a live session's cookies and a Bearer token, so a check placed
// after any read would show; its body is a stream that throws when pulled, and every header the handler asks for is
// recorded.

import { describe, expect, it } from "vitest";
import { ORIGIN, type World, cookieHeader, createWorld, expectRefusal, operations, rateLimitRows, request, signInDirect, signInThrough } from "./support.js";

const POST_ROUTES = ["/token", "/signout", "/sessions/revoke", "/sessions/revoke-all", "/account/delete"] as const;

/** The refused Origin values, each with how it differs from the one listed origin, https://app.example.com. */
const REFUSED: readonly (readonly [what: string, headers: (headers: Headers) => void])[] = [
  ["a missing Origin", () => undefined],
  ["Origin null", (headers) => headers.set("origin", "null")],
  ["an unlisted origin", (headers) => headers.set("origin", "https://evil.example.net")],
  ["the listed origin with a different port", (headers) => headers.set("origin", "https://app.example.com:8443")],
  ["the listed origin over http", (headers) => headers.set("origin", "http://app.example.com")],
  ["a prefix of the listed origin", (headers) => headers.set("origin", "https://app.example.co")],
  ["the listed origin followed by more host", (headers) => headers.set("origin", "https://app.example.com.evil.example.net")],
  ["the listed origin in upper case", (headers) => headers.set("origin", "HTTPS://APP.EXAMPLE.COM")],
  ["the listed origin with a trailing slash", (headers) => headers.set("origin", "https://app.example.com/")],
  [
    "the listed origin sent twice",
    (headers) => {
      headers.append("origin", ORIGIN);
      headers.append("origin", ORIGIN);
    },
  ],
];

interface Probe {
  readonly request: Request;
  /** Header names the handler asked for, lower-cased. */
  readonly headersRead: string[];
  /** How many times the body stream was pulled. */
  pulls(): number;
}

/** A POST carrying a live session's cookies and Bearer token, a body stream that throws when read, and recorded header reads. */
function probe(world: World, path: string, cookie: string, bearer: string, setOrigin: (headers: Headers) => void): Probe {
  let pulled = 0;
  const body = new ReadableStream(
    {
      pull() {
        pulled += 1;
        throw new Error("the body was read");
      },
    },
    { highWaterMark: 0 },
  );
  const headers = new Headers({ cookie, authorization: `Bearer ${bearer}`, "content-type": "application/json" });
  setOrigin(headers);
  const sent = new Request(`${ORIGIN}/auth${path}`, { method: "POST", headers, body, duplex: "half" } as RequestInit);
  const headersRead: string[] = [];
  const original = sent.headers.get.bind(sent.headers);
  sent.headers.get = (name: string) => {
    headersRead.push(name.toLowerCase());
    return original(name);
  };
  return { request: sent, headersRead, pulls: () => pulled };
}

async function signedIn(world: World): Promise<{ cookie: string; bearer: string }> {
  const { browser } = await signInThrough(world);
  return { cookie: browser.header() as string, bearer: browser.accessToken() };
}

describe("POST routes refuse a missing, null or unlisted Origin before any work", () => {
  for (const path of POST_ROUTES) {
    for (const [what, setOrigin] of REFUSED) {
      it(`POST ${path} with ${what} is 403 origin_refused, reading no body, no cookie and no Bearer token, with no storage call`, async () => {
        const world = await createWorld();
        const { cookie, bearer } = await signedIn(world);
        world.calls.length = 0;
        const rows = rateLimitRows(world);
        const sent = probe(world, path, cookie, bearer, setOrigin);
        const response = await world.handle(sent.request);
        await expectRefusal(response, 403, "origin_refused");
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(sent.pulls()).toBe(0);
        expect(sent.request.bodyUsed).toBe(false);
        expect(sent.headersRead).not.toContain("cookie");
        expect(sent.headersRead).not.toContain("authorization");
        expect(operations(world)).toEqual([]);
        expect(rateLimitRows(world)).toBe(rows);
      });
    }
  }
});

describe("only the listed origin passes", () => {
  it("POST /token with the listed Origin reaches the route and rotates", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/token", { method: "POST", origin: ORIGIN, cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    expect(response.status).toBe(200);
  });

  it("POST /signout with the listed Origin reaches the route and signs out", async () => {
    const world = await createWorld();
    const session = await signInDirect(world);
    const response = await world.handle(request(world, "/signout", { method: "POST", origin: ORIGIN, cookie: cookieHeader(world, session.uat, [session.first.value]) }));
    expect(response.status).toBe(200);
    expect(operations(world)).toEqual(["signOut"]);
  });

  it("POST /sessions/revoke, POST /account/delete and POST /sessions/revoke-all with the listed Origin reach their routes", async () => {
    const world = await createWorld();
    const { bearer } = await signedIn(world);
    const revoke = await world.handle(request(world, "/sessions/revoke", { method: "POST", origin: ORIGIN, bearer, body: '{"sessionId":"AAAAAAAAAAAAAAAAAAAAAA"}' }));
    await expectRefusal(revoke, 404, "not_found");
    const remove = await world.handle(request(world, "/account/delete", { method: "POST", origin: ORIGIN, bearer }));
    await expectRefusal(remove, 403, "reverification_required");
    const all = await world.handle(request(world, "/sessions/revoke-all", { method: "POST", origin: ORIGIN, bearer }));
    expect(all.status).toBe(200);
    expect(await all.json()).toEqual({ revoked: true });
  });

  it("an origin listed in allowedOrigins besides the default passes, and the default still does", async () => {
    const world = await createWorld({ config: { allowedOrigins: ["https://app.example.com", "https://admin.example.com"] } });
    for (const origin of ["https://admin.example.com", ORIGIN]) {
      const response = await world.handle(request(world, "/signout", { method: "POST", origin }));
      expect(response.status).toBe(200);
    }
  });

  it("GET routes have no Origin check: a GET with an unlisted Origin is answered by its route", async () => {
    const world = await createWorld();
    const response = await world.handle(request(world, "/.well-known/jwks.json", { origin: "https://evil.example.net" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

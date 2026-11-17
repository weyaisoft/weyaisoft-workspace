// @vitest-environment node
// SPDX-License-Identifier: MIT
// TST-0230: reading the session in Next.js (ARC-0149, REQ-0218). next/headers, next/navigation, next/server's
// connection() and React's cache are faked: headers() answers the current fake request's headers, redirect() throws a value naming its location as Next.js's
// own control-flow error does, and cache() keeps one result per fake request, as React keys it to the request a render
// serves. Everything else is real: the built core reads the session from real ES256 tokens.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { APP, NAVIGATION, PAGE_FETCH, type World, cookieHeader, createWorld } from "../support.js";

// ---- the fakes ----

const requestState = vi.hoisted(() => ({ headers: new Headers(), id: {} as object, headerCalls: 0, connection: Promise.resolve() as Promise<void> }));

// connection() resolves for a real request and never resolves while Next.js prerenders; the fake answers the current
// fake request's promise, already resolved unless a case holds it.
vi.mock("next/server", async (actual) => ({
  ...(await actual<typeof import("next/server")>()),
  connection: () => requestState.connection,
}));

vi.mock("next/headers", () => ({
  headers: async () => {
    requestState.headerCalls += 1;
    return requestState.headers;
  },
}));

class Redirected extends Error {
  constructor(readonly location: string) {
    super(`NEXT_REDIRECT ${location}`);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (location: string) => {
    throw new Redirected(location);
  },
}));

vi.mock("react", async (actual) => {
  const memo = new WeakMap<object, Map<unknown, unknown>>();
  return {
    ...(await actual<typeof import("react")>()),
    cache: <F extends (...args: never[]) => unknown>(fn: F) =>
      ((...args: Parameters<F>) => {
        let results = memo.get(requestState.id);
        if (results === undefined) memo.set(requestState.id, (results = new Map()));
        if (!results.has(fn)) results.set(fn, fn(...args));
        return results.get(fn);
      }) as F,
  };
});

const { createEvoAuth } = await import("../../src/index.js");

/** Starts a new fake request whose headers() are these. */
function serving(headers: Record<string, string>): void {
  requestState.headers = new Headers(headers);
  requestState.id = {};
  requestState.headerCalls = 0;
  requestState.connection = Promise.resolve();
}

/** The location requireAuth redirected to, or a failure when it returned or threw anything else. */
async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Redirected) return error.location;
    throw error;
  }
  throw new Error("requireAuth returned instead of redirecting");
}

// ---- the set-up ----

let world: World;

beforeAll(async () => {
  world = await createWorld();
});

beforeEach(() => {
  for (const [name, value] of Object.entries(world.env)) vi.stubEnv(name, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const clientAddress = (): string => "127.0.0.1";
const evoFor = (input: World = world) => createEvoAuth(input.config, { target: "http://127.0.0.1:3011", clientAddress });

async function live(): Promise<string> {
  return cookieHeader([
    [world.names.session, await world.token()],
    [world.names.uat, world.uat()],
  ]);
}

async function expired(): Promise<string> {
  return cookieHeader([
    [world.names.session, await world.token({ expired: true })],
    [world.names.uat, world.uat()],
  ]);
}

const handshakeTo = (target: string): string => `/auth/handshake?redirect=${encodeURIComponent(target)}`;

// ---- getAuth ----

describe("getAuth() with no request", () => {
  it("runs once per request: two calls read the headers once and give the same state", async () => {
    const evo = evoFor();
    serving({ ...NAVIGATION, cookie: await live(), "x-evo-url": "/page" });
    const first = await evo.getAuth();
    const second = await evo.getAuth();
    expect(first.state).toBe("signed-in");
    expect(second).toBe(first);
    expect(requestState.headerCalls).toBe(1);
    serving({ ...NAVIGATION, "x-evo-url": "/page" });
    expect((await evo.getAuth()).state).toBe("signed-out");
  });

  it("reads nothing until connection() resolves, so a prerender, where it never does, reads no headers and no session", async () => {
    const evo = evoFor();
    serving({ ...NAVIGATION, cookie: await live(), "x-evo-url": "/page" });
    let connect = (): void => undefined;
    requestState.connection = new Promise<void>((resolve) => {
      connect = resolve;
    });
    const read = evo.getAuth();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requestState.headerCalls).toBe(0);
    connect();
    expect((await read).state).toBe("signed-in");
    expect(requestState.headerCalls).toBe(1);
  });

  it("reads a request with an Origin header as a write: a cross-origin one reads signed out, an allowed one signed in", async () => {
    const evo = evoFor();
    serving({ origin: "https://evil.example.com", "sec-fetch-site": "cross-site", cookie: await live(), "x-evo-url": "/api/change" });
    expect(await evo.getAuth()).toMatchObject({ state: "signed-out", reason: "origin" });
    serving({ origin: APP, "sec-fetch-site": "same-origin", cookie: await live(), "x-evo-url": "/api/change" });
    expect((await evo.getAuth()).state).toBe("signed-in");
  });

  it("reads a request with no Origin as a GET, copying Sec-Fetch-Dest: a page fetch carries the handshake location, a page load gets the handshake", async () => {
    const evo = evoFor();
    serving({ ...PAGE_FETCH, cookie: await expired(), "x-evo-url": "/protected?tab=2" });
    expect(await evo.getAuth()).toMatchObject({ state: "signed-out", reason: null, handshakeLocation: handshakeTo("/protected?tab=2") });
    serving({ ...NAVIGATION, cookie: await expired(), "x-evo-url": "/protected?tab=2" });
    expect(await evo.getAuth()).toMatchObject({ state: "handshake", location: handshakeTo("/protected?tab=2") });
  });

  it("copies Purpose: a prefetch reads signed out with no handshake location", async () => {
    serving({ ...PAGE_FETCH, purpose: "prefetch", cookie: await expired(), "x-evo-url": "/protected" });
    expect(await evoFor().getAuth()).toMatchObject({ state: "signed-out", handshakeLocation: null });
  });

  it("without x-evo-url builds the request on a placeholder and turns both handshake paths into signed out", async () => {
    const evo = evoFor();
    serving({ ...NAVIGATION, cookie: await expired() });
    expect(await evo.getAuth()).toMatchObject({ state: "signed-out", reason: null, handshakeLocation: null });
    serving({ ...PAGE_FETCH, cookie: await expired() });
    expect(await evo.getAuth()).toMatchObject({ state: "signed-out", reason: null, handshakeLocation: null });
    serving({ ...NAVIGATION, cookie: await live() });
    expect((await evo.getAuth()).state).toBe("signed-in");
  });

  it("uses only the path and query of x-evo-url and ignores any origin in it", async () => {
    serving({ ...PAGE_FETCH, cookie: await expired(), "x-evo-url": "https://evil.example.com/account?x=1" });
    expect(await evoFor().getAuth()).toMatchObject({ handshakeLocation: handshakeTo("/account?x=1") });
  });

  it("trusts no auth state from a header: a forged state header changes nothing", async () => {
    serving({ ...NAVIGATION, "x-evo-url": "/page", "x-evo-auth": "signed-in", "x-auth-state": "signed-in" });
    expect((await evoFor().getAuth()).state).toBe("signed-out");
  });
});

describe("getAuth(request) with the route handler's own request", () => {
  it("applies core's origin rule to a cross-origin POST, and reads a same-origin one signed in", async () => {
    const evo = evoFor();
    const post = async (origin: string): Promise<Request> =>
      new Request(`${APP}/api/change`, { method: "POST", headers: { origin, cookie: await live() } });
    expect(await evo.getAuth(await post("https://evil.example.com"))).toMatchObject({ state: "signed-out", reason: "origin" });
    expect((await evo.getAuth(await post(APP))).state).toBe("signed-in");
  });

  it("is not cached: each request is read", async () => {
    const evo = evoFor();
    serving({});
    const signedIn = new Request(`${APP}/api/x`, { headers: { cookie: await live() } });
    const signedOut = new Request(`${APP}/api/x`);
    expect((await evo.getAuth(signedIn)).state).toBe("signed-in");
    expect((await evo.getAuth(signedOut)).state).toBe("signed-out");
    expect(requestState.headerCalls).toBe(0);
  });
});

// ---- requireAuth ----

describe("requireAuth()", () => {
  it("returns the signed-in state", async () => {
    serving({ ...NAVIGATION, cookie: await live(), "x-evo-url": "/protected" });
    expect(await evoFor().requireAuth()).toMatchObject({ state: "signed-in", user: { name: "Ada Lovelace" } });
  });

  it("redirects a page load with an expired token to the handshake", async () => {
    serving({ ...NAVIGATION, cookie: await expired(), "x-evo-url": "/protected" });
    expect(await redirectOf(evoFor().requireAuth())).toBe(handshakeTo("/protected"));
  });

  it("redirects a client-side navigation's fetch with an expired token to handshakeLocation", async () => {
    serving({ ...PAGE_FETCH, cookie: await expired(), "x-evo-url": "/protected?tab=2" });
    expect(await redirectOf(evoFor().requireAuth())).toBe(handshakeTo("/protected?tab=2"));
  });

  it("redirects a signed-out request to the sign-in page with redirect= set to x-evo-url's path and query", async () => {
    serving({ ...NAVIGATION, "x-evo-url": "/users?page=2" });
    expect(await redirectOf(evoFor().requireAuth())).toBe(`/sign-in?redirect=${encodeURIComponent("/users?page=2")}`);
  });

  it("on a reload carrying the marker with an expired token, lands on the sign-in page with the marker removed from redirect=, and never loops", async () => {
    serving({ ...PAGE_FETCH, cookie: await expired(), "x-evo-url": "/protected?a=1&evo_hs=1&b=2" });
    const evo = evoFor();
    expect(await evo.getAuth()).toMatchObject({ state: "signed-out", handshakeLocation: null });
    expect(await redirectOf(evo.requireAuth())).toBe(`/sign-in?redirect=${encodeURIComponent("/protected?a=1&b=2")}`);
    serving({ ...NAVIGATION, cookie: await expired(), "x-evo-url": "/protected?evo_hs=1" });
    expect(await redirectOf(evo.requireAuth())).toBe(`/sign-in?redirect=${encodeURIComponent("/protected")}`);
  });

  it("adds no redirect= when x-evo-url is missing or its value is one the redirect rule refuses", async () => {
    const evo = evoFor();
    serving({ ...NAVIGATION });
    expect(await redirectOf(evo.requireAuth())).toBe("/sign-in");
    serving({ ...NAVIGATION, "x-evo-url": "/p?x=a\\b" });
    expect(await redirectOf(evo.requireAuth())).toBe("/sign-in");
    // A value naming another host keeps only its path, so the way back stays on this site.
    serving({ ...NAVIGATION, "x-evo-url": "//evil.example.com/x" });
    expect(await redirectOf(evo.requireAuth())).toBe(`/sign-in?redirect=${encodeURIComponent("/x")}`);
  });

  it("adds redirect= with the URL API to a signInUrl that has a query and a fragment", async () => {
    const other = await createWorld({ signInUrl: "/login?from=app#top" });
    for (const [name, value] of Object.entries(other.env)) vi.stubEnv(name, value);
    serving({ ...NAVIGATION, "x-evo-url": "/protected" });
    expect(await redirectOf(evoFor(other).requireAuth())).toBe(`/login?from=app&redirect=${encodeURIComponent("/protected")}#top`);
  });

  it("in a route handler, takes the target and the handshake from the request passed", async () => {
    const evo = evoFor();
    serving({});
    expect(await redirectOf(evo.requireAuth(new Request(`${APP}/api/report?evo_hs=1&q=2`)))).toBe(`/sign-in?redirect=${encodeURIComponent("/api/report?q=2")}`);
    const page = new Request(`${APP}/report`, { headers: { ...NAVIGATION, cookie: await expired() } });
    expect(await redirectOf(evo.requireAuth(page))).toBe(handshakeTo("/report"));
    const fetchOfIt = new Request(`${APP}/report`, { headers: { ...PAGE_FETCH, cookie: await expired() } });
    expect(await redirectOf(evo.requireAuth(fetchOfIt))).toBe(handshakeTo("/report"));
  });

  it("with a click racing the provider's own refresh, sends the browser to the handshake once and then never again (S6 b)", async () => {
    // The access token has just expired and the provider's refresh is still out, so the session cookie the click carries
    // is the expired one: the page fetch goes to the handshake.
    const evo = evoFor();
    const sessionId = "S".repeat(11) + "s".repeat(11);
    const uat = world.uat(sessionId);
    const stale = cookieHeader([
      [world.names.session, await world.token({ expired: true, sessionId })],
      [world.names.uat, uat],
    ]);
    serving({ ...PAGE_FETCH, cookie: stale, "x-evo-url": "/protected" });
    expect(await redirectOf(evo.requireAuth())).toBe(handshakeTo("/protected"));
    // The handshake comes back to the marked address. Whichever answer set the cookies last, the page reads them: the
    // refreshed token signs it in; if neither had landed, the marked request reads signed out and goes to the sign-in
    // page, never to a second handshake.
    serving({ ...PAGE_FETCH, cookie: cookieHeader([[world.names.session, await world.token({ sessionId })], [world.names.uat, uat]]), "x-evo-url": "/protected?evo_hs=1" });
    expect((await evo.requireAuth()).state).toBe("signed-in");
    serving({ ...PAGE_FETCH, cookie: stale, "x-evo-url": "/protected?evo_hs=1" });
    expect(await redirectOf(evo.requireAuth())).toBe(`/sign-in?redirect=${encodeURIComponent("/protected")}`);
  });
});

// ---- requireAuthForAction and nonce ----

describe("requireAuthForAction()", () => {
  it("answers { ok: true, auth } when signed in", async () => {
    serving({ origin: APP, "sec-fetch-site": "same-origin", cookie: await live(), "x-evo-url": "/protected" });
    const result = await evoFor().requireAuthForAction();
    expect(result.ok).toBe(true);
    expect(result.ok && result.auth.state).toBe("signed-in");
  });

  it("answers { ok: false, error: unauthenticated } when signed out, expired or cross-origin, and never redirects or throws", async () => {
    const evo = evoFor();
    for (const headers of [
      { origin: APP, "sec-fetch-site": "same-origin", "x-evo-url": "/protected" },
      // A server action is a POST with Origin: an expired token never reaches the handshake.
      { origin: APP, "sec-fetch-site": "same-origin", cookie: await expired(), "x-evo-url": "/protected" },
      { origin: "https://evil.example.com", "sec-fetch-site": "cross-site", cookie: await live(), "x-evo-url": "/protected" },
    ]) {
      serving(headers);
      expect(await evo.getAuth()).toMatchObject({ state: "signed-out", handshakeLocation: null });
      await expect(evo.requireAuthForAction()).resolves.toEqual({ ok: false, error: "unauthenticated" });
    }
  });
});

describe("nonce()", () => {
  it("returns x-nonce, or null without it", async () => {
    const evo = evoFor();
    serving({ "x-nonce": "bm9uY2Utb2YtdGhpcy1yZXNwb25zZQ==" });
    expect(await evo.nonce()).toBe("bm9uY2Utb2YtdGhpcy1yZXNwb25zZQ==");
    serving({});
    expect(await evo.nonce()).toBeNull();
  });
});

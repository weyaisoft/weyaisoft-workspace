// @vitest-environment node
// SPDX-License-Identifier: MIT
// TST-0241: createEvoAuth's members, the middleware's skip and its request on React Router's URL, requireAuth on page
// loads and data requests, absolute redirects, readAuth, requireAuthForAction's 401, the auth route's relay with absolute
// Locations, and documentSetup (ARC-0158, REQ-0225, REQ-0226). The arguments are what React Router gives a middleware, a
// loader or an action: the raw Request, the normalised URL React Router derives from it (the .data suffix and the
// _routes and index parameters removed, as single fetch does) and a real RouterContextProvider. The built core reads the
// session from real ES256 tokens, and the auth route relays to a small fake auth side on the loopback address.

import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { PAGE_HEADERS } from "@evo-auth/core";
import { RouterContextProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { clientAddressContext, createEvoAuth } from "../../src/index.js";
import { APP, NAVIGATION, PAGE_FETCH, type World, cookieHeader, createWorld } from "../support.js";

let world: World;

beforeAll(async () => {
  world = await createWorld();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function stubKeys(): void {
  for (const [name, value] of Object.entries(world.env)) vi.stubEnv(name, value);
}

const evoFor = (target = "http://127.0.0.1:3011", policy?: { inlineStyles?: boolean; connectSrc?: string[] }) =>
  createEvoAuth(world.config, { target, ...(policy === undefined ? {} : { policy }) });

/** The URL React Router gives a loader for a raw request URL: no .data suffix, no _routes or index parameter. */
function normalised(raw: string): URL {
  const url = new URL(raw, APP);
  if (url.pathname.endsWith("/_.data")) url.pathname = url.pathname.slice(0, -"_.data".length);
  else if (url.pathname.endsWith(".data")) url.pathname = url.pathname.slice(0, -".data".length);
  url.searchParams.delete("_routes");
  url.searchParams.delete("index");
  return url;
}

interface Args {
  readonly request: Request;
  readonly url: URL;
  readonly context: RouterContextProvider;
}

/** A middleware's, loader's or action's arguments for a raw path, as React Router builds them. */
function argsFor(raw: string, init: { method?: string; headers?: Record<string, string> } = {}, context = new RouterContextProvider()): Args {
  return { request: new Request(new URL(raw, APP), { method: init.method ?? "GET", headers: init.headers ?? {} }), url: normalised(raw), context };
}

async function live(): Promise<string> {
  return cookieHeader([
    [world.names.session, await world.token()],
    [world.names.uat, world.uat()],
  ]);
}

/** The session cookie dropped, as the browser does at its Max-Age, with uat still naming a session. */
function expired(): string {
  return cookieHeader([[world.names.uat, world.uat()]]);
}

const handshakeAt = (target: string): string => `${APP}/auth/handshake?redirect=${encodeURIComponent(target)}`;

/** What a call threw, when it threw a Response; a failure when it returned or threw anything else. */
async function thrownResponse(promise: Promise<unknown>): Promise<Response> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error("expected a thrown Response");
}

/** Runs the middleware with a next() that answers 200 and records that it ran. */
async function runMiddleware(evo: ReturnType<typeof evoFor>, args: Args): Promise<{ response: Response; nextRan: boolean; next: Response }> {
  const next = new Response("page", { status: 200 });
  let nextRan = false;
  const response = (await evo.middleware(args as never, async () => {
    nextRan = true;
    return next;
  })) as Response;
  return { response, nextRan, next };
}

const nonceIn = (policy: string | null): string | undefined => /'nonce-([^']+)'/.exec(policy ?? "")?.[1];

function expectPageHeaders(response: Response): void {
  for (const [name, value] of Object.entries(PAGE_HEADERS)) expect(response.headers.get(name), name).toBe(value);
  expect(response.headers.get("content-security-policy")).toMatch(/script-src 'self' 'nonce-[^']+'/);
}

// ---- createEvoAuth ----

describe("createEvoAuth", () => {
  it("returns exactly the nine members, and no authRoute", () => {
    const evo = evoFor();
    expect(Object.keys(evo).sort()).toEqual([
      "authAction",
      "authContext",
      "authLoader",
      "clientAddressContext",
      "documentSetup",
      "middleware",
      "readAuth",
      "requireAuth",
      "requireAuthForAction",
    ]);
    expect(evo).not.toHaveProperty("authRoute");
  });

  it("gives every object the one clientAddressContext the entry exports, and each object its own authContext", () => {
    const first = evoFor();
    const second = evoFor();
    expect(first.clientAddressContext).toBe(clientAddressContext);
    expect(second.clientAddressContext).toBe(clientAddressContext);
    expect(first.authContext).not.toBe(second.authContext);
  });

  it("keeps one clientAddressContext when the module is loaded a second time, as a build that bundles its own copy does", async () => {
    // A query makes Vite load the module again as a separate instance, as React Router's build does for a workspace link.
    const copy = (await import("../../src/server/create-evo-auth.ts?second-copy")) as typeof import("../../src/server/create-evo-auth.js");
    expect(copy.clientAddressContext).toBe(clientAddressContext);
    const context = new RouterContextProvider();
    context.set(clientAddressContext, "127.0.0.1");
    expect(context.get(copy.clientAddressContext)).toBe("127.0.0.1");
  });

  it("throws nothing when made without the keys, and throws a SecretsError naming the variable on first use", async () => {
    vi.stubEnv("EVO_AUTH_PUBLIC_KEYS", undefined);
    vi.stubEnv("EVO_AUTH_PROXY_SECRET", undefined);
    const evo = evoFor();
    await expect(runMiddleware(evo, argsFor("/page", { headers: NAVIGATION }))).rejects.toMatchObject({
      name: "SecretsError",
      message: expect.stringContaining("EVO_AUTH_PUBLIC_KEYS"),
    });
    const context = new RouterContextProvider();
    context.set(clientAddressContext, "127.0.0.1");
    await expect(evo.authAction({ request: new Request(`${APP}/auth/token`, { method: "POST" }), context })).rejects.toMatchObject({
      name: "SecretsError",
      message: expect.stringContaining("EVO_AUTH_PROXY_SECRET"),
    });
  });

  it("refuses a config validateConfig did not return, a target that is not text, and secrets or policy that are not objects", () => {
    expect(() => createEvoAuth({ ...world.config }, { target: "http://127.0.0.1:3011" })).toThrow(/config must be the object validateConfig returned/);
    // @ts-expect-error a missing target is what is being refused
    expect(() => createEvoAuth(world.config, {})).toThrow(/target must be the origin/);
    // @ts-expect-error a secrets value that is not an object is what is being refused
    expect(() => createEvoAuth(world.config, { target: "http://127.0.0.1:3011", secrets: "x" })).toThrow(/secrets must be an object/);
    // @ts-expect-error a policy value that is not an object is what is being refused
    expect(() => createEvoAuth(world.config, { target: "http://127.0.0.1:3011", policy: true })).toThrow(/policy must be an object/);
  });
});

// ---- the middleware ----

describe("the middleware", () => {
  it("passes /auth, /auth/x and /%61uth/handshake to next() untouched", async () => {
    stubKeys();
    const evo = evoFor();
    for (const path of ["/auth", "/auth/x", "/%61uth/handshake", "/auth/handshake?redirect=%2F"]) {
      const args = argsFor(path, { headers: { ...NAVIGATION, cookie: expired() } });
      const { response, nextRan, next } = await runMiddleware(evo, args);
      expect(nextRan, path).toBe(true);
      expect(response, path).toBe(next);
      expect(response.headers.get("content-security-policy"), path).toBeNull();
      expect(() => args.context.get(evo.authContext), path).toThrow();
    }
  });

  it("does not skip a path whose percent-encoding is broken, nor one that only starts with the base path's letters", async () => {
    stubKeys();
    const evo = evoFor();
    for (const path of ["/%auth/x", "/auth%E0%A4%A/x", "/authx", "/auth-x/y"]) {
      const args = argsFor(path, { headers: NAVIGATION });
      const { response } = await runMiddleware(evo, args);
      expectPageHeaders(response);
      expect(args.context.get(evo.authContext).state, path).toBe("signed-out");
    }
  });

  it("reads React Router's URL: a data request's handshake location names the page's own path", async () => {
    stubKeys();
    const evo = evoFor();
    const cases: [string, string][] = [
      ["/protected.data?_routes=routes%2Fprotected", "/protected"],
      ["/protected.data?tab=2&_routes=root%2Croutes%2Fprotected", "/protected?tab=2"],
      ["/a/b/_.data", "/a/b/"],
      ["/_.data", "/"],
    ];
    for (const [raw, page] of cases) {
      const args = argsFor(raw, { headers: { ...PAGE_FETCH, cookie: expired() } });
      await runMiddleware(evo, args);
      expect(args.context.get(evo.authContext), raw).toMatchObject({ state: "signed-out", handshakeLocation: `/auth/handshake?redirect=${encodeURIComponent(page)}` });
      const thrown = await thrownResponse(evo.requireAuth(args));
      expect(thrown.headers.get("location"), raw).toBe(handshakeAt(page));
    }
  });

  it("answers a page load with an expired token with a thrown 307 to the absolute handshake, with the page headers and the policy", async () => {
    stubKeys();
    const evo = evoFor();
    const args = argsFor("/protected?tab=2", { headers: { ...NAVIGATION, cookie: expired() } });
    let nextRan = false;
    const thrown = await thrownResponse(
      Promise.resolve(
        evo.middleware(args as never, async () => {
          nextRan = true;
          return new Response("page");
        }),
      ),
    );
    expect(nextRan).toBe(false);
    expect(thrown.status).toBe(307);
    expect(thrown.headers.get("location")).toBe(handshakeAt("/protected?tab=2"));
    expectPageHeaders(thrown);
  });

  it("otherwise stores the state and the nonce, and sets the page headers and the policy with that nonce after next()", async () => {
    stubKeys();
    const evo = evoFor();
    const args = argsFor("/protected", { headers: { ...NAVIGATION, cookie: await live() } });
    const { response, nextRan } = await runMiddleware(evo, args);
    expect(nextRan).toBe(true);
    expect(args.context.get(evo.authContext)).toMatchObject({ state: "signed-in", user: { name: "Ada Lovelace" } });
    expectPageHeaders(response);
    const { nonce, headers } = evo.documentSetup(args.context);
    expect(headers).toEqual({});
    expect(nonceIn(response.headers.get("content-security-policy"))).toBe(nonce);
    expect(response.headers.get("content-security-policy")).not.toContain("unsafe-inline");
  });

  it("makes a fresh nonce for each request", async () => {
    stubKeys();
    const evo = evoFor();
    const seen = new Set<string | undefined>();
    for (let index = 0; index < 3; index++) seen.add(nonceIn((await runMiddleware(evo, argsFor("/", { headers: NAVIGATION }))).response.headers.get("content-security-policy")));
    expect(seen.size).toBe(3);
  });

  it("passes the policy option to core's pagePolicy", async () => {
    stubKeys();
    const evo = evoFor("http://127.0.0.1:3011", { inlineStyles: true, connectSrc: ["ws://localhost:24678"] });
    const { response } = await runMiddleware(evo, argsFor("/", { headers: NAVIGATION }));
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("connect-src 'self' ws://localhost:24678");
    expect(policy).not.toContain("unsafe-eval");
  });

  it("keeps the raw request's method and headers: core's origin rule reads a cross-origin POST signed out", async () => {
    stubKeys();
    const evo = evoFor();
    const cookie = await live();
    const cross = argsFor("/protected.data?_routes=routes%2Fprotected", { method: "POST", headers: { origin: "https://evil.example.com", "sec-fetch-site": "cross-site", cookie } });
    await runMiddleware(evo, cross);
    expect(cross.context.get(evo.authContext)).toMatchObject({ state: "signed-out", reason: "origin" });
    const same = argsFor("/protected.data?_routes=routes%2Fprotected", { method: "POST", headers: { origin: APP, "sec-fetch-site": "same-origin", cookie } });
    await runMiddleware(evo, same);
    expect(same.context.get(evo.authContext).state).toBe("signed-in");
  });

  it("sets the headers on a response whose own headers cannot be changed", async () => {
    stubKeys();
    const evo = evoFor();
    const locked = Response.redirect(`${APP}/elsewhere`, 302);
    const response = (await evo.middleware(argsFor("/", { headers: NAVIGATION }) as never, async () => locked)) as Response;
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${APP}/elsewhere`);
    expectPageHeaders(response);
  });
});

// ---- requireAuth, readAuth and requireAuthForAction ----

describe("requireAuth", () => {
  it("returns the signed-in state the middleware stored, without reading the request again", async () => {
    stubKeys();
    const evo = evoFor();
    const args = argsFor("/protected", { headers: { ...NAVIGATION, cookie: await live() } });
    await runMiddleware(evo, args);
    const stored = args.context.get(evo.authContext);
    expect(await evo.requireAuth({ ...args, request: new Request(`${APP}/protected`) })).toBe(stored);
  });

  it("verifies from the request when the context is empty", async () => {
    stubKeys();
    const evo = evoFor();
    expect(await evo.requireAuth(argsFor("/protected", { headers: { ...NAVIGATION, cookie: await live() } }))).toMatchObject({ state: "signed-in" });
    const loaded = await thrownResponse(evo.requireAuth(argsFor("/protected", { headers: { ...NAVIGATION, cookie: expired() } })));
    expect(loaded.status).toBe(307);
    expect(loaded.headers.get("location")).toBe(handshakeAt("/protected"));
  });

  it("throws redirectDocument to the absolute handshake on a data request with an expired token", async () => {
    stubKeys();
    const evo = evoFor();
    const args = argsFor("/users.data?page=2&_routes=routes%2Fusers", { headers: { ...PAGE_FETCH, cookie: expired() } });
    await runMiddleware(evo, args);
    const thrown = await thrownResponse(evo.requireAuth(args));
    expect(thrown.status).toBe(302);
    expect(thrown.headers.get("x-remix-reload-document")).toBe("true");
    expect(thrown.headers.get("location")).toBe(handshakeAt("/users?page=2"));
  });

  it("otherwise throws a redirect to the absolute sign-in page on publicUrl's origin, with redirect= the page", async () => {
    stubKeys();
    const evo = evoFor();
    for (const headers of [NAVIGATION, PAGE_FETCH]) {
      const args = argsFor("/users.data?page=2&_routes=routes%2Fusers", { headers });
      await runMiddleware(evo, args);
      const thrown = await thrownResponse(evo.requireAuth(args));
      expect(thrown.status).toBe(302);
      expect(thrown.headers.get("x-remix-reload-document")).toBeNull();
      const location = new URL(thrown.headers.get("location") ?? "");
      expect(location.origin).toBe(APP);
      expect(location.pathname).toBe(world.config.signInUrl);
      expect(location.searchParams.get("redirect")).toBe("/users?page=2");
    }
  });

  it("keeps an encoded path encoded in redirect=, and drops the loop-guard marker", async () => {
    stubKeys();
    const evo = evoFor();
    const encoded = argsFor("/%70rotected/a%20b", { headers: NAVIGATION });
    await runMiddleware(evo, encoded);
    const location = new URL((await thrownResponse(evo.requireAuth(encoded))).headers.get("location") ?? "");
    expect(location.searchParams.get("redirect")).toBe("/%70rotected/a%20b");
    const marked = argsFor("/protected?evo_hs=1&tab=2", { headers: NAVIGATION });
    await runMiddleware(evo, marked);
    const back = new URL((await thrownResponse(evo.requireAuth(marked))).headers.get("location") ?? "");
    expect(back.searchParams.get("redirect")).toBe("/protected?tab=2");
  });

  it("builds every redirect on publicUrl's origin, never on the request's Host", async () => {
    stubKeys();
    const evo = evoFor();
    const args = { ...argsFor("/protected", { headers: { ...NAVIGATION, host: "evil.example.com" } }), url: new URL("http://evil.example.com/protected") };
    const thrown = await thrownResponse(evo.requireAuth(args));
    expect(new URL(thrown.headers.get("location") ?? "").origin).toBe(APP);
  });
});

describe("readAuth", () => {
  it("returns the state and throws nothing, signed in or out", async () => {
    stubKeys();
    const evo = evoFor();
    const out = argsFor("/fl/read.data?_routes=routes%2Ffl-read", { headers: { ...PAGE_FETCH, cookie: expired() } });
    await runMiddleware(evo, out);
    expect(await evo.readAuth(out)).toMatchObject({ state: "signed-out", handshakeLocation: expect.any(String) });
    expect(await evo.readAuth(argsFor("/x", { headers: { ...NAVIGATION, cookie: await live() } }))).toMatchObject({ state: "signed-in" });
  });
});

describe("requireAuthForAction", () => {
  it("answers { ok: true, auth } signed in, and { ok: false, response } with a 401 holding the unauthenticated value otherwise", async () => {
    stubKeys();
    const evo = evoFor();
    const signedIn = await evo.requireAuthForAction(argsFor("/protected", { method: "POST", headers: { origin: APP, "sec-fetch-site": "same-origin", cookie: await live() } }));
    expect(signedIn).toMatchObject({ ok: true, auth: { state: "signed-in" } });
    const signedOut = await evo.requireAuthForAction(argsFor("/protected", { method: "POST", headers: { origin: APP, "sec-fetch-site": "same-origin", cookie: expired() } }));
    expect(signedOut.ok).toBe(false);
    if (signedOut.ok) return;
    expect(signedOut.response.data).toEqual({ ok: false, error: "unauthenticated" });
    expect(signedOut.response.init?.status).toBe(401);
  });

  it("never redirects or throws for an expired token", async () => {
    stubKeys();
    const evo = evoFor();
    const args = argsFor("/protected.data?_routes=routes%2Fprotected", { method: "POST", headers: { origin: APP, "sec-fetch-site": "same-origin", cookie: expired() } });
    await runMiddleware(evo, args);
    await expect(evo.requireAuthForAction(args)).resolves.toMatchObject({ ok: false });
  });
});

// ---- documentSetup ----

describe("documentSetup", () => {
  it("gives a fresh nonce with the page headers and the policy when the context has none", () => {
    const evo = evoFor();
    for (const context of [new RouterContextProvider(), undefined]) {
      const { nonce, headers } = evo.documentSetup(context);
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(headers).toMatchObject(PAGE_HEADERS);
      expect(nonceIn(headers["Content-Security-Policy"] ?? null)).toBe(nonce);
    }
    expect(evo.documentSetup(undefined).nonce).not.toBe(evo.documentSetup(undefined).nonce);
  });
});

// ---- the auth route ----

describe("the auth route", () => {
  interface Seen {
    readonly method: string;
    readonly path: string;
    readonly clientIp: string | null;
  }
  const seen: Seen[] = [];
  let side: Server;
  let target: string;

  // The fake auth side answers each path with the Location it names: /relative, /absolute and /scheme-relative.
  beforeAll(async () => {
    side = createServer((req: IncomingMessage, res: ServerResponse) => {
      // What core relays: the path under basePath, with or without basePath itself in front.
      const path = (req.url ?? "/").replace(/^\/auth(?=\/)/, "");
      seen.push({ method: req.method ?? "", path, clientIp: typeof req.headers["x-evo-client-ip"] === "string" ? req.headers["x-evo-client-ip"] : null });
      const status = Number(new URL(path, "http://x").searchParams.get("status") ?? 200);
      if (path.startsWith("/relative")) res.setHeader("location", "/auth/handshake?redirect=%2Fprotected");
      if (path.startsWith("/absolute")) res.setHeader("location", "https://github.example/login/oauth/authorize?x=1");
      if (path.startsWith("/scheme-relative")) res.setHeader("location", "//evil.example/x");
      res.statusCode = status;
      res.end();
    });
    await new Promise((resolve) => side.listen(0, "127.0.0.1", () => resolve(undefined)));
    target = `http://127.0.0.1:${(side.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => side.close(() => resolve(undefined)));
  });

  const context = (address?: string): RouterContextProvider => {
    const made = new RouterContextProvider();
    if (address !== undefined) made.set(clientAddressContext, address);
    return made;
  };

  it("relays GET, HEAD and OPTIONS through authLoader, and POST, PUT, PATCH and DELETE through authAction, with the context's client address", async () => {
    stubKeys();
    const evo = evoFor(target);
    seen.length = 0;
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      const response = await evo.authLoader({ request: new Request(`${APP}/auth/plain`, { method }), context: context("127.0.0.9") });
      expect(response.status, method).toBe(200);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await evo.authAction({ request: new Request(`${APP}/auth/plain`, { method, headers: { origin: APP } }), context: context("127.0.0.9") });
      expect(response.status, method).toBe(200);
    }
    expect(seen.map((each) => each.method)).toEqual(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
    expect(seen.every((each) => each.path === "/plain" && each.clientIp === "127.0.0.9")).toBe(true);
  });

  it("refuses with proxy_refused, relaying nothing, when the server put no client address in the context", async () => {
    stubKeys();
    const evo = evoFor(target);
    seen.length = 0;
    const response = await evo.authAction({ request: new Request(`${APP}/auth/token`, { method: "POST", headers: { origin: APP } }), context: context() });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).toContain("proxy_refused");
    expect(seen).toEqual([]);
  });

  it("makes a relative Location absolute on publicUrl's origin for a 303, a 307 and a 302", async () => {
    stubKeys();
    const evo = evoFor(target);
    for (const status of [303, 307, 302]) {
      const response = await evo.authLoader({ request: new Request(`${APP}/auth/relative?status=${status}`), context: context("127.0.0.1") });
      expect(response.status).toBe(status);
      expect(response.headers.get("location")).toBe(`${APP}/auth/handshake?redirect=%2Fprotected`);
    }
  });

  it("leaves an absolute Location, and one that would leave the site, as they are", async () => {
    stubKeys();
    const evo = evoFor(target);
    const absolute = await evo.authLoader({ request: new Request(`${APP}/auth/absolute?status=302`), context: context("127.0.0.1") });
    expect(absolute.headers.get("location")).toBe("https://github.example/login/oauth/authorize?x=1");
    const schemeRelative = await evo.authLoader({ request: new Request(`${APP}/auth/scheme-relative?status=302`), context: context("127.0.0.1") });
    expect(schemeRelative.headers.get("location")).toBe("//evil.example/x");
  });
});

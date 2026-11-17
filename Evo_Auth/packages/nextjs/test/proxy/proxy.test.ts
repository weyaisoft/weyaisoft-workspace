// @vitest-environment node
// SPDX-License-Identifier: MIT
// TST-0229: createEvoAuth's members, secrets read on first use, and proxy()'s steps (ARC-0148, REQ-0217). The proxy is
// called with real Request objects and answers with real NextResponse objects; Next.js carries the request headers a
// proxy sets on the response as x-middleware-request-<name>, which is what these tests read back.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PAGE_HEADERS } from "@evo-auth/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createEvoAuth } from "../../src/index.js";
import { APP, NAVIGATION, PAGE_FETCH, type World, cookieHeader, createWorld } from "../support.js";

let world: World;

beforeAll(async () => {
  world = await createWorld();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const clientAddress = (request: Request): string => request.headers.get("x-forwarded-for") ?? "";

function evoFor(target = "http://127.0.0.1:3011") {
  return createEvoAuth(world.config, { target, clientAddress, secrets: { render: undefined, proxy: undefined } });
}

function stubKeys(): void {
  for (const [name, value] of Object.entries(world.env)) vi.stubEnv(name, value);
}

/** The value the proxy set on the request Next.js passes on, or null when it set none. */
const forwarded = (response: Response, name: string): string | null => response.headers.get(`x-middleware-request-${name}`);

const nonceIn = (policy: string | null): string | undefined => /'nonce-([^']+)'/.exec(policy ?? "")?.[1];

describe("createEvoAuth", () => {
  it("returns exactly proxy, routeHandlers, getAuth, requireAuth, requireAuthForAction and nonce, and no proxyConfig", () => {
    const evo = evoFor();
    expect(Object.keys(evo).sort()).toEqual(["getAuth", "nonce", "proxy", "requireAuth", "requireAuthForAction", "routeHandlers"]);
    expect(evo).not.toHaveProperty("proxyConfig");
  });

  it("gives the seven route handlers, each the one auth-proxy mount", () => {
    const { routeHandlers } = evoFor();
    expect(Object.keys(routeHandlers).sort()).toEqual(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);
    expect(new Set(Object.values(routeHandlers)).size).toBe(1);
  });

  it("throws nothing when made without the keys, and throws a SecretsError naming the variable on first use", async () => {
    vi.stubEnv("EVO_AUTH_PUBLIC_KEYS", undefined);
    vi.stubEnv("EVO_AUTH_PROXY_SECRET", undefined);
    const evo = evoFor();
    const page = new Request(`${APP}/page`, { headers: NAVIGATION });
    await expect(evo.proxy(page)).rejects.toMatchObject({ name: "SecretsError", message: expect.stringContaining("EVO_AUTH_PUBLIC_KEYS") });
    await expect(evo.routeHandlers.POST(new Request(`${APP}/auth/token`, { method: "POST" }))).rejects.toMatchObject({
      name: "SecretsError",
      message: expect.stringContaining("EVO_AUTH_PROXY_SECRET"),
    });
  });

  it("reads the keys once, on first use: a later change to the environment is not read", async () => {
    stubKeys();
    const evo = evoFor();
    const page = (): Request => new Request(`${APP}/page`, { headers: NAVIGATION });
    expect((await evo.proxy(page())).status).toBe(200);
    vi.stubEnv("EVO_AUTH_PUBLIC_KEYS", "not a key set");
    expect((await evo.proxy(page())).status).toBe(200);
  });

  it("refuses a config validateConfig did not return and a clientAddress that is not a function", () => {
    expect(() => createEvoAuth({ ...world.config }, { target: "http://127.0.0.1:3011", clientAddress })).toThrow(TypeError);
    // @ts-expect-error a missing clientAddress is what is being refused
    expect(() => createEvoAuth(world.config, { target: "http://127.0.0.1:3011" })).toThrow(/clientAddress must be a function/);
  });
});

describe("proxy()", () => {
  it("leaves the auth base path and every path under it untouched, whatever the matcher says", async () => {
    stubKeys();
    const evo = evoFor();
    for (const path of ["/auth", "/auth/token", "/auth/github/callback?code=x"]) {
      const response = await evo.proxy(new Request(`${APP}${path}`, { headers: { ...NAVIGATION, "x-evo-url": "/forged" } }));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("content-security-policy")).toBeNull();
      expect(response.headers.get("cache-control")).toBeNull();
      expect(forwarded(response, "x-evo-url")).toBeNull();
    }
  });

  it("applies to a path that only starts with the base path's name, such as /authors", async () => {
    stubKeys();
    const response = await evoFor().proxy(new Request(`${APP}/authors`, { headers: NAVIGATION }));
    expect(response.headers.get("content-security-policy")).not.toBeNull();
    expect(forwarded(response, "x-evo-url")).toBe("/authors");
  });

  it("overwrites x-evo-url with the request URL's path and query and x-nonce with a fresh nonce, whatever the client sent", async () => {
    stubKeys();
    const response = await evoFor().proxy(
      new Request(`${APP}/page?q=1&b=2`, { headers: { ...NAVIGATION, "x-evo-url": "https://evil.example.com/steal", "x-nonce": "forged" } }),
    );
    expect(forwarded(response, "x-evo-url")).toBe("/page?q=1&b=2");
    const nonce = forwarded(response, "x-nonce");
    expect(nonce).not.toBe("forged");
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("puts the same nonce in the request's policy, x-nonce and the response's policy, a new one for each request", async () => {
    stubKeys();
    const evo = evoFor();
    const first = await evo.proxy(new Request(`${APP}/page`, { headers: NAVIGATION }));
    const nonce = forwarded(first, "x-nonce");
    expect(nonceIn(forwarded(first, "content-security-policy"))).toBe(nonce);
    expect(nonceIn(first.headers.get("content-security-policy"))).toBe(nonce);
    const second = await evo.proxy(new Request(`${APP}/page`, { headers: NAVIGATION }));
    expect(forwarded(second, "x-nonce")).not.toBe(nonce);
  });

  it("has no 'unsafe-inline' or 'unsafe-eval' in the production policy, and adds them under next dev", async () => {
    stubKeys();
    vi.stubEnv("NODE_ENV", "production");
    const production = (await evoFor().proxy(new Request(`${APP}/page`, { headers: NAVIGATION }))).headers.get("content-security-policy") ?? "";
    expect(production).not.toContain("unsafe-inline");
    expect(production).not.toContain("unsafe-eval");
    expect(production).toContain("frame-ancestors 'none'");
    vi.stubEnv("NODE_ENV", "development");
    const development = (await evoFor().proxy(new Request(`${APP}/page`, { headers: NAVIGATION }))).headers.get("content-security-policy") ?? "";
    expect(development).toMatch(/script-src 'self' 'nonce-[^']+' 'unsafe-eval'/);
    expect(development).toContain("style-src 'self' 'unsafe-inline'");
  });

  it("sets the page headers on the response", async () => {
    stubKeys();
    const response = await evoFor().proxy(new Request(`${APP}/page`, { headers: NAVIGATION }));
    for (const [name, value] of Object.entries(PAGE_HEADERS)) expect(response.headers.get(name)).toBe(value);
  });

  it("answers a GET page load with an expired session and a live uat with one 307 to the handshake, with the page headers and the policy", async () => {
    stubKeys();
    const cookie = cookieHeader([
      [world.names.session, await world.token({ expired: true })],
      [world.names.uat, world.uat()],
    ]);
    const response = await evoFor().proxy(new Request(`${APP}/protected?tab=2`, { headers: { ...NAVIGATION, cookie } }));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "", APP);
    expect(location.origin).toBe(APP);
    expect(`${location.pathname}${location.search}`).toBe(`/auth/handshake?redirect=${encodeURIComponent("/protected?tab=2")}`);
    for (const [name, value] of Object.entries(PAGE_HEADERS)) expect(response.headers.get(name)).toBe(value);
    expect(response.headers.get("content-security-policy")).toContain("'nonce-");
  });

  it("lets every other matched request go on: a page fetch, a POST, a signed-in page and a signed-out one", async () => {
    stubKeys();
    const evo = evoFor();
    const expired = cookieHeader([
      [world.names.session, await world.token({ expired: true })],
      [world.names.uat, world.uat()],
    ]);
    const live = cookieHeader([[world.names.session, await world.token()]]);
    const requests = [
      new Request(`${APP}/protected`, { headers: { ...PAGE_FETCH, cookie: expired } }),
      new Request(`${APP}/protected`, { method: "POST", headers: { origin: APP, cookie: expired } }),
      new Request(`${APP}/protected`, { headers: { ...NAVIGATION, cookie: live } }),
      new Request(`${APP}/protected`, { headers: NAVIGATION }),
    ];
    for (const request of requests) {
      const response = await evo.proxy(request);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("sets no cookie and passes the request's cookies on as they came, and puts no auth state in a header", async () => {
    stubKeys();
    const cookie = cookieHeader([[world.names.session, await world.token()]]);
    const response = await evoFor().proxy(new Request(`${APP}/page`, { headers: { ...NAVIGATION, cookie } }));
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(forwarded(response, "cookie")).toBe(cookie);
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",").sort();
    expect(overridden.filter((name) => !Object.keys({ ...NAVIGATION, cookie: "" }).includes(name))).toEqual(["content-security-policy", "x-evo-url", "x-nonce"]);
  });
});

// TST-0257, the package's part (review 19 section 18 V2, V4, V10): createEvoAuth's policy.connectSrc.
describe("policy.connectSrc", () => {
  const SOURCES = ["https://a.convex.cloud", "wss://a.convex.cloud"];
  const options = (policy: unknown) => ({ target: "http://127.0.0.1:3011", clientAddress, policy }) as Parameters<typeof createEvoAuth>[1];
  const withSources = () => createEvoAuth(world.config, options({ connectSrc: SOURCES }));
  /** The policy with the nonce taken out, split into its directives. */
  const directives = (policy: string | null): string[] => (policy ?? "").replace(/'nonce-[^']+'/, "'nonce-N'").split("; ");

  it("puts one policy string on the forwarded request and the response, with 'self' then the sources in connect-src and every other directive as without the option", async () => {
    stubKeys();
    vi.stubEnv("NODE_ENV", "production");
    const response = await withSources().proxy(new Request(`${APP}/page`, { headers: NAVIGATION }));
    const policy = response.headers.get("content-security-policy");
    expect(policy).not.toBeNull();
    expect(forwarded(response, "content-security-policy")).toBe(policy);
    expect(nonceIn(policy)).toBe(forwarded(response, "x-nonce"));

    const plain = (await evoFor().proxy(new Request(`${APP}/page`, { headers: NAVIGATION }))).headers.get("content-security-policy");
    const withOption = directives(policy);
    const without = directives(plain);
    expect(withOption).toHaveLength(without.length);
    for (const [index, directive] of withOption.entries()) {
      if (directive.startsWith("connect-src ")) expect(directive).toBe(`connect-src 'self' ${SOURCES.join(" ")}`);
      else expect(directive).toBe(without[index]);
    }
  });

  it("puts the same string on the handshake 307", async () => {
    stubKeys();
    const cookie = cookieHeader([
      [world.names.session, await world.token({ expired: true })],
      [world.names.uat, world.uat()],
    ]);
    const response = await withSources().proxy(new Request(`${APP}/protected`, { headers: { ...NAVIGATION, cookie } }));
    expect(response.status).toBe(307);
    expect(response.headers.get("content-security-policy")).toContain(`connect-src 'self' ${SOURCES.join(" ")};`);
  });

  it("uses the copy taken when createEvoAuth ran: a later change to the app's list is not read", async () => {
    stubKeys();
    const list = [...SOURCES];
    const evo = createEvoAuth(world.config, options({ connectSrc: list }));
    list.push("https://*.evil.example");
    list[0] = "*";
    const policy = (await evo.proxy(new Request(`${APP}/page`, { headers: NAVIGATION }))).headers.get("content-security-policy") ?? "";
    expect(policy).toContain(`connect-src 'self' ${SOURCES.join(" ")};`);
  });

  it("gives today's policy with policy left out, with {} and with an empty list", async () => {
    stubKeys();
    const read = async (policy: unknown): Promise<string[]> =>
      directives((await createEvoAuth(world.config, options(policy)).proxy(new Request(`${APP}/page`, { headers: NAVIGATION }))).headers.get("content-security-policy"));
    const today = await read(undefined);
    expect(today).toContain("connect-src 'self'");
    expect(await read({})).toEqual(today);
    expect(await read({ connectSrc: [] })).toEqual(today);
  });

  it("throws a TypeError when createEvoAuth runs, without the keys, for an injected directive, another member and a policy that is not an object", () => {
    vi.stubEnv("EVO_AUTH_PUBLIC_KEYS", undefined);
    vi.stubEnv("EVO_AUTH_PROXY_SECRET", undefined);
    const injected = "https://a.com; script-src 'unsafe-inline'";
    for (const policy of [{ connectSrc: [injected] }, { connectSrc: ["https://*.convex.cloud"] }, { connectSrc: "https://a.com" }, { connectSrc: null }]) {
      expect(() => createEvoAuth(world.config, options(policy))).toThrow(TypeError);
    }
    expect(() => createEvoAuth(world.config, options({ connectSrc: [injected] }))).toThrow(/connectSrc\[0\]/);
    // The message names the position and never the value.
    expect(() => createEvoAuth(world.config, options({ connectSrc: ["https://ok.example", injected] }))).toThrow(/connectSrc\[1\]/);
    expect(() => createEvoAuth(world.config, options({ connectSrc: ["https://ok.example", injected] }))).not.toThrow(/unsafe-inline|a\.com/);
    for (const policy of [{ scriptEval: true }, { inlineStyles: true }, { connectSrc: [], scriptEval: true }, { [Symbol("x")]: 1 }]) {
      expect(() => createEvoAuth(world.config, options(policy))).toThrow(/policy takes connectSrc and nothing else/);
    }
    for (const policy of [null, "connect-src *", 42, [SOURCES]]) {
      expect(() => createEvoAuth(world.config, options(policy))).toThrow(/policy must be an object/);
    }
  });
});

describe("the matcher the example's proxy.ts exports (REQ-0217)", () => {
  const source = readFileSync(fileURLToPath(new URL("../../../../examples/nextjs-server/proxy.ts", import.meta.url)), "utf8");

  it("is a literal whose auth segment ends at a slash or the end, and keeps Next.js's own files out", () => {
    expect(source).toContain('source: "/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)"');
  });

  it("keeps every prefetch out with the two missing clauses", () => {
    expect(source).toContain('{ type: "header", key: "next-router-prefetch" }');
    expect(source).toContain('{ type: "header", key: "purpose", value: "prefetch" }');
  });

  it("matches /authors and not /auth or /auth/token, as Next.js applies the source", () => {
    const pattern = new RegExp(`^${"/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)"}$`);
    expect(pattern.test("/authors")).toBe(true);
    expect(pattern.test("/protected")).toBe(true);
    expect(pattern.test("/auth")).toBe(false);
    expect(pattern.test("/auth/token")).toBe(false);
    expect(pattern.test("/_next/static/chunk.js")).toBe(false);
  });
});

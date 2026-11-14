// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0019 ARC-0021 ARC-0024 TST-0075
// Page requests on the dev server and the production build: the page headers on every response, the handshake 307,
// and a fresh nonce per response that names every inline script and is the only inline allowance in script-src.

import { createHash } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type App, COOKIES, MODES, type Upstream, serveCopy, serverValues, startUpstream, stopAll } from "./harness.js";

const DOCUMENT = { accept: "text/html", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" };

/** The nonce named in script-src. */
function scriptNonce(policy: string): string | undefined {
  const scriptSrc = policy.split(";").find((directive) => directive.trim().startsWith("script-src "));
  return /'nonce-([A-Za-z0-9+/=]+)'/.exec(scriptSrc ?? "")?.[1];
}

describe.each(MODES)("page requests on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let app: (App & { remove(): void }) | undefined;
  let convexUrl = "";

  beforeAll(async () => {
    upstream = await startUpstream();
    const values = await serverValues(upstream.origin);
    convexUrl = values.VITE_CONVEX_URL as string;
    app = await serveCopy(mode, values);
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    app?.remove();
  });

  async function get(path: string, headers: Record<string, string> = DOCUMENT): Promise<{ response: Response; body: string }> {
    const response = await fetch(`${app?.origin}${path}`, { headers, redirect: "manual" });
    return { response, body: await response.text() };
  }

  it("answers GET / signed out with 200 and the page headers", async () => {
    const { response, body } = await get("/");
    expect(response.status, body).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(body).toContain('"signed-out"');
    // The browser's part of the config, from publicConfig on the server.
    expect(body).toContain('uatCookieName:"evo_uat"');
    expect(body).toContain('loopGuardParam:"evo_hs"');
  });

  it("names a nonce in script-src with no unsafe-inline or unsafe-eval", async () => {
    const { response } = await get("/");
    const policy = response.headers.get("content-security-policy") ?? "";
    const scriptSrc = policy.split(";").find((directive) => directive.trim().startsWith("script-src ")) ?? "";
    expect(scriptNonce(policy)).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(scriptSrc).not.toContain("unsafe-eval");
  });

  it("sends the policy of its mode, which reaches the Convex deployment over http and its WebSocket", async () => {
    const { response } = await get("/");
    const policy = response.headers.get("content-security-policy") ?? "";
    const nonce = scriptNonce(policy) ?? "";
    const convex = new URL(convexUrl);
    const style = mode === "dev" ? "style-src 'self' 'unsafe-inline'" : "style-src 'self'";
    expect(policy).toBe(
      [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'`,
        style,
        "img-src 'self' https: data:",
        `connect-src 'self' ${convex.origin} ws://${convex.host}`,
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
  });

  it("gives two responses two different nonces", async () => {
    const first = scriptNonce((await get("/")).response.headers.get("content-security-policy") ?? "");
    const second = scriptNonce((await get("/")).response.headers.get("content-security-policy") ?? "");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first).not.toBe(second);
  });

  it("puts the response's nonce on every script in the page and in the csp-nonce meta tag", async () => {
    const { response, body } = await get("/");
    const nonce = scriptNonce(response.headers.get("content-security-policy") ?? "");
    const scripts = body.match(/<script\b[^>]*>/g) ?? [];
    expect(scripts.length).toBeGreaterThanOrEqual(3);
    for (const tag of scripts) expect(tag).toContain(` nonce="${nonce}"`);
    expect(body).toContain(`<meta property="csp-nonce" content="${nonce}"/>`);
  });

  it.each(["/authx", "/authors"])("gives %s, a page path that shares the /auth prefix, the page headers and a policy", async (path) => {
    const { response, body } = await get(path);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(scriptNonce(response.headers.get("content-security-policy") ?? "")).toBeDefined();
    expect(body).toContain("<html");
    expect(upstream?.requests).toHaveLength(0);
  });

  it("answers a signed-in marker that needs the handshake with a 307 that carries the page headers", async () => {
    const uat = `${Math.floor(Date.now() / 1000)}.${"A".repeat(22)}`;
    const { response } = await get("/?tab=1", { ...DOCUMENT, cookie: `${COOKIES.uat}=${uat}` });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`/auth/handshake?redirect=${encodeURIComponent("/?tab=1")}`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(upstream?.requests).toHaveLength(0);
  });
});

// A public key that is not on the P-256 curve passes fromEnv's shape check, so the server starts; a session cookie whose
// token names it by its RFC 7638 thumbprint makes the key import, and so getAuth, throw on that request.
const offCurve = { kty: "EC", crv: "P-256", x: Buffer.alloc(32, 1).toString("base64url"), y: Buffer.alloc(32, 2).toString("base64url") };
const thumbprint = createHash("sha256")
  .update(JSON.stringify({ crv: offCurve.crv, kty: offCurve.kty, x: offCurve.x, y: offCurve.y }))
  .digest("base64url");
const part = (value: string | Buffer): string => Buffer.from(value).toString("base64url");
const namingToken = `${part(JSON.stringify({ alg: "ES256", kid: thumbprint }))}.${part("{}")}.${part(Buffer.alloc(64, 3))}`;

describe.each(MODES)("a page request whose getAuth throws on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let app: (App & { remove(): void }) | undefined;

  beforeAll(async () => {
    upstream = await startUpstream();
    app = await serveCopy(mode, { ...(await serverValues(upstream.origin)), EVO_AUTH_PUBLIC_KEYS: JSON.stringify([offCurve]) });
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    app?.remove();
  });

  it("gets a 500 that still carries the page headers", async () => {
    const response = await fetch(`${app?.origin}/`, { headers: { ...DOCUMENT, cookie: `${COOKIES.session}=${namingToken}` } });
    await response.arrayBuffer();
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(app?.child.output()).toContain("is not a valid P-256 public key");
  });
});

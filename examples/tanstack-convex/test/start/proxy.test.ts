// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0077 REQ-0079 REQ-0083 ARC-0012 ARC-0016 ARC-0024 TST-0075
// The /auth/* proxy on the dev server and the production build: a request reaches the stand-in for the Convex
// deployment with the proxy secret and the socket address, forged client-address and secret headers are not passed
// on, several Set-Cookie headers and a 307 come back untouched, the page middleware does not touch the response, and
// no cookie value or secret appears in the server's captured output.

import type { IncomingMessage, ServerResponse } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type App, COOKIES, MODES, type Upstream, serveCopy, serverValues, startUpstream, stopAll, throwawaySecret } from "./harness.js";

// Recognisable values the upstream sets, in the order it sets them.
const SET_COOKIES = [
  `${COOKIES.session}=session-value-${throwawaySecret()}; Path=/; HttpOnly; SameSite=Lax`,
  `${COOKIES.refresh}=refresh-value-${throwawaySecret()}; Path=/auth; HttpOnly; SameSite=Lax`,
  `${COOKIES.uat}=1794474000.${"B".repeat(22)}; Path=/; SameSite=Lax`,
];

// What a browser could send in the proxy's own headers; the proxy replaces both.
const FORGED = "forged-by-the-client";

function respond(request: IncomingMessage, response: ServerResponse): void {
  if (request.url?.startsWith("/auth/handshake")) {
    response.writeHead(307, { location: "/after", "set-cookie": SET_COOKIES, "cache-control": "no-store" });
    response.end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end('{"ok":true}');
}

describe.each(MODES)("the /auth proxy on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let app: (App & { remove(): void }) | undefined;
  let values: Record<string, string> = {};
  // A refresh cookie and a session cookie the browser sends; neither value may reach the server's output.
  const refreshValue = `sent-refresh-${throwawaySecret()}`;
  const sessionValue = `sent-session-${throwawaySecret()}`;

  beforeAll(async () => {
    upstream = await startUpstream(respond);
    values = await serverValues(upstream.origin);
    app = await serveCopy(mode, values);
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    app?.remove();
  });

  async function relay(path: string): Promise<Response> {
    const response = await fetch(`${app?.origin}${path}`, {
      redirect: "manual",
      headers: {
        cookie: `${COOKIES.refresh}=${refreshValue}; ${COOKIES.session}=${sessionValue}`,
        "x-evo-proxy-secret": FORGED,
        "x-evo-client-ip": "203.0.113.12",
        "x-forwarded-for": "203.0.113.9",
      },
    });
    await response.arrayBuffer();
    return response;
  }

  it("reaches the upstream with the proxy secret and the socket address, and passes on no forged header", async () => {
    const response = await relay("/auth/me");
    expect(response.status).toBe(200);
    const received = upstream?.requests.at(-1);
    expect(received?.url).toBe("/auth/me");
    expect(received?.headers["x-evo-proxy-secret"]).toBe(values.EVO_AUTH_PROXY_SECRET);
    expect(received?.headers["x-evo-client-ip"]).toBe("127.0.0.1");
    expect(received?.headers["x-forwarded-for"]).toBeUndefined();
    expect(received?.headers.cookie).toBe(`${COOKIES.refresh}=${refreshValue}; ${COOKIES.session}=${sessionValue}`);
  });

  it("brings back a 307 and several Set-Cookie headers untouched", async () => {
    const response = await relay("/auth/handshake?redirect=%2F");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/after");
    expect(response.headers.getSetCookie()).toEqual(SET_COOKIES);
  });

  it.each(["PUT", "PATCH", "DELETE", "HEAD"])("relays %s to the upstream and answers with the upstream's response, never a page", async (method) => {
    const before = upstream?.requests.length ?? 0;
    const response = await fetch(`${app?.origin}/auth/me`, { method });
    const body = await response.text();
    expect(upstream?.requests.length).toBe(before + 1);
    expect(upstream?.requests.at(-1)?.method).toBe(method);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(body).toBe(method === "HEAD" ? "" : '{"ok":true}');
  });

  it("answers /auth itself from the proxy, never with a page", async () => {
    const before = upstream?.requests.length ?? 0;
    const response = await fetch(`${app?.origin}/auth`, { headers: { accept: "text/html", "sec-fetch-dest": "document" } });
    const body = await response.text();
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(body).not.toContain("<html");
    expect(upstream?.requests.length).toBe(before);
  });

  it("is not touched by the page middleware", async () => {
    const response = await relay("/auth/handshake?redirect=%2F");
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("leaves no cookie value and no secret in the server's output", async () => {
    await relay("/auth/me");
    const output = app?.child.output() ?? "";
    for (const value of [refreshValue, sessionValue, values.EVO_AUTH_PROXY_SECRET as string, ...SET_COOKIES.map((cookie) => cookie.split(";")[0] as string)]) {
      expect(output).not.toContain(value);
    }
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0009 REQ-0043 REQ-0080 REQ-0081 REQ-0090 TST-0031
// TST-0031, end to end: the first-party proxy in front of a local server on a loopback address that runs the
// handshake. The proxy forwards Sec-Purpose as sent, so a prefetch of the handshake gets the endpoint's own 400 and the
// refresh token is not rotated; the same request without the marker rotates, proving the chain reaches the handshake.
// The server runs inside the test process and is stopped through its own handle; the proxy secret is generated here.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { handshake } from "../../src/handshake/index.js";
import { createAuthProxy } from "../../src/proxy/index.js";
import { fromEnv } from "../../src/secrets/index.js";
import { serveOverHttp } from "../proxy/echo-server.js";
import { APP, type World, cookieHeader, createWorld, expectCacheHeaders, expectIssuedCookies, expectMarked307, sessionRow, signIn } from "./support.js";

let world: World;
let server: { origin: string; close(): Promise<void> };

beforeAll(async () => {
  world = await createWorld();
  server = await serveOverHttp((request) => handshake(request, world.ctx()));
});

afterAll(async () => {
  await server.close();
});

function proxied(cookie: string, headers: Record<string, string> = {}): Promise<Response> {
  const secrets = fromEnv({ EVO_AUTH_PROXY_SECRET: base64urlEncode(randomBytes(32)) }, "proxy");
  const proxy = createAuthProxy(world.config, { target: server.origin, clientAddress: () => "203.0.113.7" }, secrets, { logger: () => undefined });
  const request = new Request(`${APP}/auth/handshake?redirect=%2Fpage`, { headers: { cookie, "sec-fetch-dest": "document", ...headers } });
  return proxy(request, undefined);
}

describe("the handshake behind createAuthProxy", () => {
  it("refuses a request carrying Sec-Purpose: prefetch with 400, and the refresh token is not rotated", async () => {
    const browser = await signIn(world);
    const operations = world.operations.length;
    const response = await proxied(cookieHeader(world, browser.uat, [browser.first.value]), { "Sec-Purpose": "prefetch" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expectCacheHeaders(response);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(world.operations.length).toBe(operations);
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(0);
  });

  it("rotates the same request without the prefetch marker", async () => {
    const browser = await signIn(world);
    const response = await proxied(cookieHeader(world, browser.uat, [browser.first.value]));
    expect(expectMarked307(world, response)).toBe(`/page?${world.marker}=1`);
    expectIssuedCookies(world, response);
    expect(sessionRow(world, browser.sessionId).currentGeneration).toBe(1);
  });
});

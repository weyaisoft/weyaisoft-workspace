// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0033 TST-0012
// TST-0012: no secret, token, cookie value, header, raw address or redirect value reaches a log line, an error body,
// an event or a response it should not. A proxy-mode world runs a full sign-in, a refresh, a handshake, a revocation
// and a set of failures through auth.handler with a capturing logger, then searches every log line, response,
// stored event and thrown error text for known marker values. The token is meant to be in the token response and the
// cookies, and the state in the provider redirect; nowhere else.

import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { createAuth } from "../../src/create-auth.js";
import { base64urlDecode, deriveOAuthFlowKey } from "../../src/crypto/index.js";
import { ERROR_CODES } from "../../src/errors/index.js";
import { openFlow } from "../../src/oauth/flow-cookie.js";
import { fromEnv } from "../../src/secrets/index.js";
import { Browser, authorize, cookieLine, createWorld, request } from "./support.js";

const CLIENT_ADDRESS = "198.51.100.77";
const REJECTED_REDIRECT = "https://evil.example.net/redirect-marker-31f";
const EVENT_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
const CODES: ReadonlySet<unknown> = new Set(ERROR_CODES.map((row) => row.code));

describe("secrets stay out of logs, errors, events and responses", () => {
  it("a full life and a set of failures leave no marker anywhere it is not meant to be", async () => {
    const world = await createWorld({ proxy: true });
    world.proxyHeaders = { ...world.proxyHeaders, "X-Evo-Client-IP": CLIENT_ADDRESS };
    const browser = new Browser(world);

    // Sign-in, opening the sealed oauth cookie to learn its state and code verifier.
    const started = await browser.send("/github/start?redirect=%2Fhome");
    const startLocation = started.headers.get("location") as string;
    const sealed = cookieLine(started, world.cookies.names.oauth)?.value as string;
    const flowKey = await deriveOAuthFlowKey(world.secrets.masterSecret());
    const state = new URL(startLocation).searchParams.get("state") as string;
    const opened = await openFlow({ key: flowKey, cookieName: world.cookies.names.oauth, nowMs: world.clock.now() }, sealed, state);
    if (!opened.ok) throw new Error("test: the sealed attempt did not open");
    const signedIn = await browser.send(await authorize(startLocation));
    expect(signedIn.status).toBe(303);

    // A second session to revoke, then the signed-in routes.
    const other = new Browser(world, "Other/1.0");
    const otherStart = await other.send("/github/start");
    await other.send(await authorize(otherStart.headers.get("location") as string));
    const otherUat = other.jar.get(world.cookies.names.uat) as string;
    await browser.send("/me", { bearer: browser.accessToken() });
    const token = await browser.send("/token", { method: "POST" });
    expect(token.status).toBe(200);
    await browser.send("/handshake?redirect=%2Fhome");
    await browser.send("/sessions", { bearer: browser.accessToken() });
    await browser.send("/sessions/revoke", { method: "POST", bearer: browser.accessToken(), body: JSON.stringify({ sessionId: otherUat.slice(otherUat.indexOf(".") + 1) }) });

    // Failures.
    await browser.send(`/github/start?redirect=${encodeURIComponent(REJECTED_REDIRECT)}`);
    await browser.send("/token", { method: "POST", origin: "https://evil.example.net" });
    await browser.send("/me", { bearer: "not.a.token" });
    await world.handle(request(world, "/token", { method: "POST", cookie: `${world.cookies.names.uat}=${otherUat}; ${world.cookies.names.refresh}=junk` }));
    await browser.send("/token", { method: "DELETE" });
    await browser.send("/nowhere");
    const savedProxy = world.proxyHeaders;
    world.proxyHeaders = { ...savedProxy, "X-Evo-Proxy-Secret": `${savedProxy["X-Evo-Proxy-Secret"]}x` };
    await browser.send("/me");
    world.proxyHeaders = savedProxy;

    // Thrown error texts: a refused createAuth and a wiring fault.
    const errors: string[] = [];
    const withoutGithub = { ...world.env };
    delete (withoutGithub as Record<string, string>).EVO_AUTH_GITHUB_CLIENT_ID;
    delete (withoutGithub as Record<string, string>).EVO_AUTH_GITHUB_CLIENT_SECRET;
    try {
      createAuth(world.config, fromEnv(withoutGithub, "auth"));
    } catch (error) {
      errors.push(String(error), JSON.stringify(error));
    }
    try {
      await world.handler(request(world, "/me"), {} as never);
    } catch (error) {
      errors.push(String(error));
    }
    expect(errors.length).toBe(3);

    // The markers.
    const refreshTokens = new Set<string>();
    const accessTokens = new Set<string>();
    for (const response of world.responses) {
      const refresh = cookieLine(response, world.cookies.names.refresh)?.value;
      const access = cookieLine(response, world.cookies.names.session)?.value;
      if (refresh) refreshTokens.add(refresh);
      if (access) accessTokens.add(access);
    }
    expect(refreshTokens.size).toBeGreaterThan(0);
    const signingD = (JSON.parse(world.env.EVO_AUTH_SIGNING_KEY as string) as { d: string }).d;
    const markers: Record<string, string[]> = {
      masterSecret: [world.env.EVO_AUTH_SECRET as string],
      proxySecret: [world.env.EVO_AUTH_PROXY_SECRET as string],
      signingKey: [signingD],
      clientSecret: [world.env.EVO_AUTH_GITHUB_CLIENT_SECRET as string],
      refreshToken: [...refreshTokens],
      accessToken: [...accessTokens],
      sealedCookie: [sealed],
      state: [opened.attempt.state],
      codeVerifier: [opened.attempt.codeVerifier],
      clientAddress: [CLIENT_ADDRESS],
      rejectedRedirect: [REJECTED_REDIRECT, encodeURIComponent(REJECTED_REDIRECT)],
    };
    const expectNone = (where: string, text: string, except: readonly string[] = []): void => {
      for (const [name, values] of Object.entries(markers)) {
        if (except.includes(name)) continue;
        for (const value of values) expect(text.includes(value), `${name} in ${where}`).toBe(false);
      }
    };

    // Log lines: an event name and a code only, and no marker.
    expect(world.logLines.length).toBeGreaterThan(0);
    for (const line of world.logLines) {
      expect(line).toHaveLength(2);
      expect(line[0]).toMatch(EVENT_NAME);
      expect(line[1] === undefined || CODES.has(line[1])).toBe(true);
    }
    expectNone("the log", JSON.stringify(world.logLines));

    // Responses: the tokens only in Set-Cookie and the token response, the state only in the provider redirect.
    for (const response of world.responses) {
      const body = await response.clone().text();
      const headers = [...response.headers].filter(([name]) => name !== "set-cookie");
      const isTokenResponse = response === token;
      expectNone("a response body", body, isTokenResponse ? ["accessToken"] : []);
      const isProviderRedirect = response.status === 302;
      const headerText = JSON.stringify(isProviderRedirect ? headers.filter(([name]) => name !== "location") : headers);
      expectNone("response headers", headerText);
      if (isProviderRedirect) expectNone("the provider redirect", response.headers.get("location") as string, ["state"]);
    }

    // Stored events and thrown errors.
    expectNone("stored events", JSON.stringify(world.adapter.dump("authEvents")));
    expectNone("thrown errors", errors.join("\n"));

    // The secrets object prints [redacted]; the config holds no secret field and no marker.
    expect(JSON.stringify(world.secrets)).toBe('"[redacted]"');
    expect(String(world.secrets)).toBe("[redacted]");
    expect(inspect(world.secrets)).toBe("[redacted]");
    expectNone("the config", JSON.stringify(world.config));
    expect(JSON.stringify(Object.keys(world.config)).toLowerCase()).not.toContain("secret");
    // The decoded master secret is not the text: a sanity check that the marker is the variable's text.
    expect(base64urlDecode(world.env.EVO_AUTH_SECRET)?.length).toBeGreaterThanOrEqual(32);
  });
});

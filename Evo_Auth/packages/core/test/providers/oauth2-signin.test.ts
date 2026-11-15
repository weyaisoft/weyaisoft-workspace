// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 ARC-0040 TST-0082
// TST-0082, the sign-in half: a sign-in through oauth2() end to end, through createAuth's handler, the in-memory
// adapter and the fake GitHub, creates a session with the mapped profile. The fake runs on loopback http, so the
// config uses cookies.devMode with a loopback publicUrl. Client credentials are the fake's, read from the env object
// under the names the provider id gives.

import { afterEach, describe, expect, it } from "vitest";

import { createAuth } from "../../src/create-auth.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import { OPERATION_NAMES, type Storage, type Transaction, flows } from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";
import { type FakeGithub, createFakeGithub } from "../../test-support/fake-github.js";
import { createTestConfig } from "../../test-support/test-config.js";

const PUBLIC_URL = "http://localhost:3000/auth";

let fake: FakeGithub | undefined;
afterEach(async () => {
  await fake?.stop();
  fake = undefined;
});

/** Applies Set-Cookie lines to a jar, as a browser would. */
function apply(jar: Map<string, string>, response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.slice(0, line.indexOf(";"));
    const eq = pair.indexOf("=");
    if (/; Max-Age=0(;|$)/.test(line)) jar.delete(pair.slice(0, eq));
    else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
}

describe("a sign-in through oauth2()", () => {
  it("creates a session with the mapped profile, a numeric id written as decimal text", async () => {
    fake = createFakeGithub();
    const urls = await fake.start();
    fake.setProfile({ id: 31_337, login: "grace", name: "Grace Hopper", avatar_url: "https://avatars.example/grace" });
    const provider = oauth2({
      id: "acme",
      label: "Acme",
      authorizationEndpoint: `${urls.loginBase}/login/oauth/authorize`,
      tokenEndpoint: `${urls.loginBase}/login/oauth/access_token`,
      userinfoEndpoint: `${urls.apiBase}/user`,
      scopes: ["read:user"],
      profile: { providerUserId: "id", login: "login", name: "name", avatarUrl: "avatar_url" },
    });
    const { config, secrets } = await createTestConfig({
      config: { publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [provider] },
      env: { EVO_AUTH_ACME_CLIENT_ID: fake.clientId, EVO_AUTH_ACME_CLIENT_SECRET: fake.clientSecret },
    });
    const clock = createMemoryClock();
    const adapter = createMemoryAdapter({
      clock,
      settings: {
        sessionLifetimeSeconds: config.session.lifetimeSeconds,
        refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
        authEventsRetentionSeconds: config.authEvents.retentionSeconds,
        signInAccountLimit: config.rateLimits.sign_in_account,
        sessionRefreshLimit: config.rateLimits.session_refresh,
        secondFactor: { enabled: config.secondFactor.enabled, required: config.secondFactor.required, passkeys: config.passkeys.enabled },
      },
    });
    const storage = Object.fromEntries(
      OPERATION_NAMES.map((operation) => [
        operation,
        (...args: unknown[]) => {
          const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
          return adapter.transact((tx) => flow(tx, ...args));
        },
      ]),
    ) as unknown as Storage;
    const logLines: unknown[] = [];
    const auth = createAuth(config, secrets, { logger: (...line) => void logLines.push(line), clock: () => clock.now() });
    const jar = new Map<string, string>();
    const send = async (url: string): Promise<Response> => {
      const headers = new Headers({ "user-agent": "Test Browser/1.0" });
      if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
      const response = await auth.handler(new Request(url, { headers }), { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } });
      apply(jar, response);
      return response;
    };

    const started = await send(`${PUBLIC_URL}/acme/start`);
    expect(started.status).toBe(302);
    const authorizeUrl = new URL(started.headers.get("location") as string);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(`${urls.loginBase}/login/oauth/authorize`);
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(`${PUBLIC_URL}/acme/callback`);
    expect(authorizeUrl.searchParams.get("scope")).toBe("read:user");

    const atFake = await fetch(authorizeUrl, { redirect: "manual" });
    const back = atFake.headers.get("location") as string;
    expect(back.startsWith(`${PUBLIC_URL}/acme/callback?`)).toBe(true);
    const done = await send(back);
    expect(done.status).toBe(303);
    expect(new URL(done.headers.get("location") as string, PUBLIC_URL).searchParams.has("error")).toBe(false);

    const sessions = adapter.dump("sessions");
    expect(sessions).toHaveLength(1);
    const accounts = adapter.dump("accounts");
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ provider: "acme", providerUserId: "31337", login: "grace" });
    const users = adapter.dump("users");
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ displayName: "Grace Hopper", avatarUrl: "https://avatars.example/grace" });
    expect(sessions[0]?.userId).toBe(accounts[0]?.userId);
    expect(fake.tokenRequests.map((request) => request.clientAuth)).toEqual(["basic"]);
    expect(JSON.stringify(logLines)).not.toContain(fake.clientSecret);
  });
});

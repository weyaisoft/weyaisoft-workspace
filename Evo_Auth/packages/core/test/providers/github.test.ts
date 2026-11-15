// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0059 TST-0060
// TST-0060 against the fake GitHub, with the fetch guard on: the authorize URL, the code exchange with PKCE and the
// secret, the profile mapping, the failures, the endpoint overrides, and that nothing the provider handles reaches an
// error or a result. Every code, verifier and secret is generated here.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { base64urlEncode } from "../../src/crypto/encoding.js";
import { codeChallengeS256, newCodeVerifier, newState, randomBytes } from "../../src/crypto/random.js";
import { isAuthError } from "../../src/errors/index.js";
import { github } from "../../src/providers/github.js";
import type { OAuth2Provider } from "../../src/providers/types.js";
import { githubForTesting } from "../../src/testing/index.js";
import { type FakeGithub, FAKE_GITHUB_CLIENT_ID, createFakeGithub, createTestConfig } from "../../test-support/index.js";

const REDIRECT_URI = "https://app.example.com/auth/github/callback";

let fake: FakeGithub;
let provider: OAuth2Provider;

beforeEach(async () => {
  fake = createFakeGithub();
  provider = githubForTesting(await fake.start());
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fake.stop();
});

interface Attempt {
  readonly code: string;
  readonly state: string;
  readonly verifier: string;
}

/** Authorizes at the fake the way a browser would, without following the redirect, and reads code and state from it. */
async function authorize(options: { readonly reauthenticate?: boolean; readonly redirectUri?: string } = {}): Promise<Attempt> {
  const verifier = newCodeVerifier();
  const state = newState();
  const url = provider.authorizationUrl({
    clientId: fake.clientId,
    state,
    codeChallenge: await codeChallengeS256(verifier),
    redirectUri: options.redirectUri ?? REDIRECT_URI,
    reauthenticate: options.reauthenticate ?? false,
  });
  const response = await fetch(url, { redirect: "manual" });
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get("location") ?? "");
  expect(location.searchParams.get("state")).toBe(state);
  const code = location.searchParams.get("code");
  expect(code).toBeTruthy();
  return { code: code as string, state, verifier };
}

const credentials = (): { clientId: string; clientSecret: string } => ({ clientId: fake.clientId, clientSecret: fake.clientSecret });

/** Everything an error shows to a reader: name, message, stack, cause and its JSON form. */
function shown(error: unknown): string {
  const e = error as Error & { cause?: unknown };
  return [e.name, e.message, e.stack, String(e.cause), JSON.stringify(error)].join("\n");
}

async function signedInToken(): Promise<string> {
  const attempt = await authorize();
  const result = await provider.exchangeCode({
    code: attempt.code,
    codeVerifier: attempt.verifier,
    redirectUri: REDIRECT_URI,
    credentials: credentials(),
  });
  if (!result.ok) throw new Error("the exchange did not succeed");
  return result.tokens.accessToken;
}

describe("the authorize URL", () => {
  it("carries client_id, redirect_uri, state, the S256 challenge, prompt=select_account and no scope by default", () => {
    const url = new URL(
      provider.authorizationUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1", redirectUri: REDIRECT_URI, reauthenticate: false }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(`${fake.urls.loginBase}/login/oauth/authorize`);
    expect([...url.searchParams.keys()].sort()).toEqual(["client_id", "code_challenge", "code_challenge_method", "prompt", "redirect_uri", "state"]);
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.searchParams.getAll("prompt")).toEqual(["select_account"]);
  });

  it("with selectAccount: false, sends prompt=select_account only when the caller asks it to reauthenticate", () => {
    const input = { clientId: "client-1", state: "state-1", codeChallenge: "challenge-1", redirectUri: REDIRECT_URI };
    for (const quiet of [githubForTesting({ ...fake.urls, selectAccount: false }), github({ selectAccount: false })]) {
      const url = new URL(quiet.authorizationUrl({ ...input, reauthenticate: true }));
      expect(url.searchParams.getAll("prompt")).toEqual(["select_account"]);
      expect(url.searchParams.has("scope")).toBe(false);
      expect([...url.searchParams.keys()]).toHaveLength(6);
      expect(new URL(quiet.authorizationUrl({ ...input, reauthenticate: false })).searchParams.has("prompt")).toBe(false);
    }
    for (const asking of [provider, githubForTesting({ ...fake.urls, selectAccount: true }), github(), github({}), github({ selectAccount: true })]) {
      for (const reauthenticate of [false, true]) {
        expect(new URL(asking.authorizationUrl({ ...input, reauthenticate })).searchParams.getAll("prompt")).toEqual(["select_account"]);
      }
    }
  });

  it("refuses a selectAccount that is not a boolean, naming the option and never its value", () => {
    for (const value of ["false", 0, null]) {
      expect(() => github({ selectAccount: value } as never)).toThrow(new TypeError("github(): selectAccount must be true or false"));
      expect(() => githubForTesting({ ...fake.urls, selectAccount: value } as never)).toThrow(new TypeError("githubForTesting(): selectAccount must be true or false"));
    }
  });

  it("is built with URL encoding, so a redirect_uri with a query or special characters survives intact", () => {
    const redirectUri = "https://app.example.com/auth/github/callback?a=1&b=two words#x";
    const url = new URL(provider.authorizationUrl({ clientId: "c", state: "s&t=1", codeChallenge: "x y", redirectUri, reauthenticate: false }));
    expect(url.searchParams.get("redirect_uri")).toBe(redirectUri);
    expect(url.searchParams.get("state")).toBe("s&t=1");
    expect(url.searchParams.get("code_challenge")).toBe("x y");
    expect(url.searchParams.has("b")).toBe(false);
  });

  it("is a TypeError that names the argument when one is missing or not text, and when reauthenticate is not a boolean", () => {
    const input = { clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI };
    for (const name of ["clientId", "state", "codeChallenge", "redirectUri"] as const) {
      expect(() => provider.authorizationUrl({ ...input, [name]: undefined } as never)).toThrow(new RegExp(`${name} must be non-empty text`));
      expect(() => provider.authorizationUrl({ ...input, [name]: 7 } as never)).toThrow(TypeError);
      expect(() => provider.authorizationUrl({ ...input, [name]: "" } as never)).toThrow(TypeError);
    }
    expect(() => provider.authorizationUrl(undefined as never)).toThrow("input must be an object");
    expect(() => provider.authorizationUrl({ ...input, reauthenticate: "select_account" } as never)).toThrow("reauthenticate must be true or false");
  });
});

describe("the code exchange and the profile", () => {
  it("round trips: authorize at the fake, exchange the code, read the profile, with the numeric id as text", async () => {
    const attempt = await authorize();
    const exchanged = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: REDIRECT_URI,
      credentials: credentials(),
    });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok) return;
    const profile = await provider.fetchProfile(exchanged.tokens);
    expect(profile).toEqual({ ok: true, profile: { providerUserId: "4242", login: "ada", name: "Ada Lovelace" } });
    if (profile.ok) expect(typeof profile.profile.providerUserId).toBe("string");
    expect(fake.authorizeRequests).toHaveLength(1);
    expect(fake.authorizeRequests[0]).toMatchObject({ clientId: FAKE_GITHUB_CLIENT_ID, redirectUri: REDIRECT_URI, scope: null, prompt: "select_account" });
  });

  it("round trips with prompt=select_account, which the fake sees", async () => {
    await authorize({ reauthenticate: true });
    expect(fake.authorizeRequests[0]?.prompt).toBe("select_account");
  });

  it("fails with a wrong verifier", async () => {
    const attempt = await authorize();
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: newCodeVerifier(),
      redirectUri: REDIRECT_URI,
      credentials: credentials(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("oauth_failed");
  });

  it("fails with a wrong client secret", async () => {
    const attempt = await authorize();
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: REDIRECT_URI,
      credentials: { clientId: fake.clientId, clientSecret: base64urlEncode(randomBytes(24)) },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("oauth_failed");
  });

  it("fails when redirect_uri differs from the authorize request's, which the fake refuses", async () => {
    const attempt = await authorize();
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: "https://app.example.com/auth/other/callback",
      credentials: credentials(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("oauth_failed");
  });

  it("fails when the same code is used twice", async () => {
    const attempt = await authorize();
    const input = { code: attempt.code, codeVerifier: attempt.verifier, redirectUri: REDIRECT_URI, credentials: credentials() };
    expect((await provider.exchangeCode(input)).ok).toBe(true);
    expect((await provider.exchangeCode(input)).ok).toBe(false);
  });

  it("sends redirect_uri, the verifier, the secret, the code and the client id in one form-encoded POST that refuses redirects", async () => {
    const attempt = await authorize();
    const spy = vi.spyOn(globalThis, "fetch");
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: REDIRECT_URI,
      credentials: credentials(),
    });
    expect(result.ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${fake.urls.loginBase}/login/oauth/access_token`);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(init.headers);
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(headers.get("user-agent")).toBe("evo-auth");
    expect(init.body).toBeInstanceOf(URLSearchParams);
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      client_id: fake.clientId,
      client_secret: fake.clientSecret,
      code: attempt.code,
      redirect_uri: REDIRECT_URI,
      code_verifier: attempt.verifier,
    });
  });

  it("sends the profile request with a bearer token, the GitHub media type and a User-Agent, and refuses redirects", async () => {
    const token = await signedInToken();
    const spy = vi.spyOn(globalThis, "fetch");
    const result = await provider.fetchProfile({ accessToken: token });
    expect(result.ok).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${fake.urls.apiBase}/user`);
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("user-agent")).toBe("evo-auth");
  });

  it("omits name and avatarUrl when GitHub sends null, and maps all four fields when it sends them", async () => {
    fake.setProfile({ name: null, avatar_url: null });
    const bare = await provider.fetchProfile({ accessToken: await signedInToken() });
    expect(bare).toEqual({ ok: true, profile: { providerUserId: "4242", login: "ada" } });
    if (bare.ok) expect(Object.keys(bare.profile).sort()).toEqual(["login", "providerUserId"]);

    fake.setProfile({ name: "Ada Lovelace", avatar_url: "https://avatars.example.com/u/4242" });
    const full = await provider.fetchProfile({ accessToken: await signedInToken() });
    expect(full).toEqual({
      ok: true,
      profile: { providerUserId: "4242", login: "ada", name: "Ada Lovelace", avatarUrl: "https://avatars.example.com/u/4242" },
    });
    if (full.ok) expect(Object.keys(full.profile).sort()).toEqual(["avatarUrl", "login", "name", "providerUserId"]);
  });

  it("refuses a profile whose id is a string, zero, negative, a fraction or missing", async () => {
    const token = await signedInToken();
    for (const id of ["4242", 0, -5, 1.5]) {
      fake.setProfile({ id: id as never });
      const result = await provider.fetchProfile({ accessToken: token });
      expect(result.ok, `id ${JSON.stringify(id)}`).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("oauth_failed");
    }
    fake.setProfile({ id: 4242 });
    fake.failNext("user", "no_id");
    expect((await provider.fetchProfile({ accessToken: token })).ok).toBe(false);
    expect((await provider.fetchProfile({ accessToken: token })).ok).toBe(true);
  });
});

describe("the fake's failure switches", () => {
  it.each(["error", "server_error", "not_json"] as const)("a token step failing with %s is oauth_failed and does not throw", async (kind) => {
    const attempt = await authorize();
    fake.failNext("token", kind);
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: REDIRECT_URI,
      credentials: credentials(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(isAuthError(result.error)).toBe(true);
      expect(result.error.code).toBe("oauth_failed");
      expect(result.error.status).toBe(400);
    }
  });

  it.each(["unauthorized", "server_error", "no_id"] as const)("a user step failing with %s is oauth_failed and does not throw", async (kind) => {
    const token = await signedInToken();
    fake.failNext("user", kind);
    const result = await provider.fetchProfile({ accessToken: token });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(isAuthError(result.error)).toBe(true);
      expect(result.error.code).toBe("oauth_failed");
    }
  });

  it("a token the fake does not know is refused with oauth_failed", async () => {
    const result = await provider.fetchProfile({ accessToken: base64urlEncode(randomBytes(24)) });
    expect(result.ok).toBe(false);
  });

  it("a fake that has stopped is a network error, returned as oauth_failed", async () => {
    const attempt = await authorize();
    await fake.stop();
    const result = await provider.exchangeCode({
      code: attempt.code,
      codeVerifier: attempt.verifier,
      redirectUri: REDIRECT_URI,
      credentials: credentials(),
    });
    expect(result.ok).toBe(false);
    expect((await provider.fetchProfile({ accessToken: "t" })).ok).toBe(false);
  });
});

describe("secrets stay out of errors and results", () => {
  it("no failure's text, stack, cause or JSON holds the code, verifier, secret or token used", async () => {
    const token = await signedInToken();
    const attempt = await authorize();
    const secret = fake.clientSecret;
    const secrets = [attempt.code, attempt.verifier, secret, token];
    const failures: unknown[] = [];
    const exchange = (over: object): ReturnType<OAuth2Provider["exchangeCode"]> =>
      provider.exchangeCode({
        code: attempt.code,
        codeVerifier: attempt.verifier,
        redirectUri: REDIRECT_URI,
        credentials: credentials(),
        ...over,
      });
    // A wrong verifier spends the code, so each later failure still carries the secrets it sent.
    for (const result of [
      await exchange({ codeVerifier: newCodeVerifier() }),
      await exchange({}),
      await exchange({ credentials: { clientId: fake.clientId, clientSecret: `${secret}x` } }),
    ]) {
      expect(result.ok).toBe(false);
      if (!result.ok) failures.push(result.error);
    }
    fake.failNext("token", "error");
    const failed = await exchange({});
    if (!failed.ok) failures.push(failed.error);
    fake.failNext("user", "unauthorized");
    const profile = await provider.fetchProfile({ accessToken: token });
    if (!profile.ok) failures.push(profile.error);
    await fake.stop();
    const down = await exchange({});
    if (!down.ok) failures.push(down.error);
    const downProfile = await provider.fetchProfile({ accessToken: token });
    if (!downProfile.ok) failures.push(downProfile.error);

    expect(failures).toHaveLength(7);
    for (const error of failures) {
      for (const value of secrets) expect(shown(error)).not.toContain(value);
      expect(shown(error)).not.toContain("fake-github");
    }
  });

  it("a successful result never carries the token, and the profile has only the four fields", async () => {
    fake.setProfile({ name: "Ada Lovelace", avatar_url: "https://avatars.example.com/u/4242" });
    const token = await signedInToken();
    const result = await provider.fetchProfile({ accessToken: token });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.profile).sort()).toEqual(["avatarUrl", "login", "name", "providerUserId"]);
  });

  it("the module imports no storage, log or cookie module, and logs nothing", () => {
    const folder = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "providers");
    const files = readdirSync(folder).filter((name) => name.endsWith(".ts"));
    expect(files.sort()).toEqual([
      "apple.ts",
      "discord.ts",
      "facebook.ts",
      "github.ts",
      "gitlab.ts",
      "google.ts",
      "icon.ts",
      "id-token.ts",
      "index.ts",
      "linkedin.ts",
      "logos.ts",
      "microsoft.ts",
      "oauth2.ts",
      "oidc.ts",
      "options.ts",
      "request.ts",
      "slack.ts",
      "spotify.ts",
      "twitch.ts",
      "types.ts",
      "x.ts",
    ]);
    for (const name of files) {
      const text = readFileSync(join(folder, name), "utf8");
      const specifiers = [...text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((match) => match[1] as string);
      for (const specifier of specifiers) {
        // The configuration definition is a table of constants with no import of its own (oauth2() reads the id pattern);
        // the id_token check uses the crypto module's constant-time comparison and base64url, which import nothing else;
        // apple() signs its client secret with the crypto module's ES256, which imports only those and a thumbprint.
        expect(specifier, `${name} imports ${specifier}`).toMatch(
          /^\.\/|^\.\.\/(errors|secrets)\/index\.js$|^\.\.\/config\/definition\.js$|^\.\.\/crypto\/(digest|encoding|ecdsa)\.js$/,
        );
      }
      expect(text).not.toMatch(/\bconsole\b|\blog\w*\(/);
    }
  });
});

describe("the endpoints", () => {
  it("default to the two GitHub URLs, asserted from the requests made, which are answered by a stand-in and sent nowhere", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ id: 1, access_token: "t", token_type: "bearer" }), { status: 200 }));
    const live = github();
    const url = new URL(live.authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI, reauthenticate: false }));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
    await live.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: REDIRECT_URI, credentials: { clientId: "i", clientSecret: "s" } });
    await live.fetchProfile({ accessToken: "t" });
    expect(spy.mock.calls.map((call) => call[0])).toEqual(["https://github.com/login/oauth/access_token", "https://api.github.com/user"]);
  });

  it("accept an https URL, or an http URL on a loopback host, with no path beyond /", () => {
    for (const base of [
      "https://example.com",
      "https://example.com/",
      "https://example.com:8443",
      "http://127.0.0.1:8080",
      "http://127.5.5.5",
      "http://localhost:3000",
      "http://[::1]:9",
      "http://127.0.0.1:1/",
      "http://127.0.0.1",
      "http://127.255.255.255",
      "http://localhost",
      "http://[::1]",
    ]) {
      expect(() => githubForTesting({ loginBase: base, apiBase: base }), base).not.toThrow();
    }
    const url = new URL(githubForTesting({ loginBase: "http://127.0.0.1:8080/", apiBase: "http://127.0.0.1:8081" }).authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI, reauthenticate: false }));
    expect(url.origin).toBe("http://127.0.0.1:8080");
  });

  it("refuse anything else with a TypeError that names the option and not the value", () => {
    const bad: unknown[] = [
      "http://leak-marker.example.net",
      "http://192.168.0.1",
      "http://localhost.leak-marker.example.net",
      "http://example.com",
      "http://127.leak-marker.example.net",
      "http://127.0.0.1.leak-marker.example.net",
      "http://0.0.0.0",
      "http://128.0.0.1",
      "https://leak-marker.example.net/path",
      "https://leak-marker.example.net//",
      "https://leak-marker.example.net/?q=1",
      "https://leak-marker.example.net?q=1",
      "https://leak-marker.example.net#frag",
      "https://leak-marker.example.net/#",
      "https://user:pass@leak-marker.example.net",
      "ftp://localhost",
      "file:///tmp",
      "leak-marker",
      "",
      42,
      null,
      {},
    ];
    for (const option of ["loginBase", "apiBase"] as const) {
      for (const value of bad) {
        let thrown: unknown;
        try {
          githubForTesting({ loginBase: "http://127.0.0.1:1", apiBase: "http://127.0.0.1:1", [option]: value } as never);
        } catch (error) {
          thrown = error;
        }
        expect(thrown, `${option} ${JSON.stringify(value)}`).toBeInstanceOf(TypeError);
        expect((thrown as Error).message).toContain(option);
        expect((thrown as Error).message).not.toContain("leak-marker");
        if (typeof value === "string" && value !== "") expect((thrown as Error).message).not.toContain(value.replace(/^https?:\/\//, ""));
      }
    }
    expect(() => githubForTesting(null as never)).toThrow(TypeError);
  });

  it("refuse a missing option, naming it", () => {
    for (const [given, option] of [
      [{ apiBase: "http://127.0.0.1:1" }, "loginBase"],
      [{ loginBase: "http://127.0.0.1:1" }, "apiBase"],
      [{}, "loginBase"],
    ] as const) {
      let thrown: unknown;
      try {
        githubForTesting(given as never);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, option).toBeInstanceOf(TypeError);
      expect((thrown as Error).message).toContain(`githubForTesting(): ${option}`);
    }
  });

  it("refuse a plain-http origin on a public host from githubForTesting as github() never accepted it", () => {
    expect(() => githubForTesting({ loginBase: "http://github.com", apiBase: "http://127.0.0.1:1" })).toThrow(TypeError);
    expect(() => githubForTesting({ loginBase: "http://127.0.0.1:1", apiBase: "http://api.github.com" })).toThrow(TypeError);
  });

  it("are not options of the public github(): one given by a JavaScript caller is refused by name, so sign-in cannot be pointed elsewhere", () => {
    const loose = github as unknown as (options: unknown) => OAuth2Provider;
    expect(() => loose({ loginBase: "http://127.0.0.1:1", apiBase: "http://127.0.0.1:1" })).toThrow(new TypeError("github(): options has loginBase, which is not an option"));
    expect(() => loose({ apiBase: "http://127.0.0.1:1" })).toThrow(new TypeError("github(): options has apiBase, which is not an option"));
    expect(() => loose(null)).toThrow(new TypeError("github(): options must be an object"));
    const url = new URL(github({ selectAccount: false }).authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI, reauthenticate: false }));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
  });
});

describe("the provider object", () => {
  it("is a new plain object each call with exactly the six interface members and its icon", () => {
    const first = github();
    const second = github();
    expect(first).not.toBe(second);
    expect(Object.keys(first).sort()).toEqual(["authorizationUrl", "exchangeCode", "fetchProfile", "icon", "id", "kind", "label"]);
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    expect(first.id).toBe("github");
    expect(first.kind).toBe("oauth2");
    expect(first.label).toBe("GitHub");
    for (const member of ["authorizationUrl", "exchangeCode", "fetchProfile"] as const) expect(typeof first[member]).toBe("function");
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(first))) expect("value" in descriptor).toBe(true);
  });

  it("passes validateConfig through createTestConfig, and the copy it keeps still works against the fake", async () => {
    const withFake = await createTestConfig({ config: { providers: [githubForTesting(fake.urls)] } });
    expect(withFake.config.providers.map((p) => p.id)).toEqual(["github"]);
    const credentials = withFake.secrets.providerCredentials("github");
    expect(credentials?.clientId).toBe(FAKE_GITHUB_CLIENT_ID);

    // The copy validateConfig kept carries the same functions: a full round trip through it, against the fake.
    const copy = withFake.config.providers[0] as unknown as OAuth2Provider;
    const verifier = newCodeVerifier();
    const response = await fetch(
      copy.authorizationUrl({
        clientId: FAKE_GITHUB_CLIENT_ID,
        state: newState(),
        codeChallenge: await codeChallengeS256(verifier),
        redirectUri: REDIRECT_URI,
        reauthenticate: false,
      }),
      { redirect: "manual" },
    );
    const code = new URL(response.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const exchanged = await copy.exchangeCode({
      code,
      codeVerifier: verifier,
      redirectUri: REDIRECT_URI,
      credentials: { clientId: FAKE_GITHUB_CLIENT_ID, clientSecret: fake.clientSecret },
    });
    expect(exchanged.ok).toBe(true);
    if (exchanged.ok) expect((await copy.fetchProfile(exchanged.tokens)).ok).toBe(true);
  });

  it("the default config's provider is the real one, with its URL built for GitHub's default login base", async () => {
    const { config } = await createTestConfig();
    expect(config.providers.map((p) => p.id)).toEqual(["github"]);
    const configured = config.providers[0] as unknown as OAuth2Provider;
    const url = new URL(configured.authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI, reauthenticate: false }));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["undefined", undefined],
    ["an empty string", ""],
    ["a number", 7],
    ["an object", {}],
    ["an array holding a string", ["c"]],
  ])("a callback code of %s is oauth_failed, with no request sent", async (_label, code) => {
    const spy = vi.spyOn(globalThis, "fetch");
    const input = { code, codeVerifier: "v", redirectUri: REDIRECT_URI, credentials: { clientId: "i", clientSecret: "s" } };
    const result = await provider.exchangeCode(input as never);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("oauth_failed");
    expect(spy).not.toHaveBeenCalled();
    const { code: _omitted, ...withoutCode } = input;
    expect((await provider.exchangeCode(withoutCode as never)).ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses a missing or non-text argument other than the code, to exchangeCode and fetchProfile, as a caller bug, naming it", async () => {
    const input = { code: "c", codeVerifier: "v", redirectUri: REDIRECT_URI, credentials: { clientId: "i", clientSecret: "s" } };
    await expect(provider.exchangeCode({ ...input, codeVerifier: undefined } as never)).rejects.toThrow("codeVerifier");
    await expect(provider.exchangeCode({ ...input, redirectUri: 3 } as never)).rejects.toThrow("redirectUri");
    await expect(provider.exchangeCode({ ...input, credentials: undefined } as never)).rejects.toThrow("credentials");
    await expect(provider.exchangeCode({ ...input, credentials: { clientId: "i" } } as never)).rejects.toThrow("credentials.clientSecret");
    await expect(provider.fetchProfile({} as never)).rejects.toThrow("tokens.accessToken");
    await expect(provider.fetchProfile(undefined as never)).rejects.toThrow("tokens");
  });

  it("checks the caller's arguments before the code: a bad redirectUri with no code is a TypeError, not oauth_failed", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const input = { codeVerifier: "v", redirectUri: 3, credentials: { clientId: "i", clientSecret: "s" } };
    await expect(provider.exchangeCode(input as never)).rejects.toThrow(TypeError);
    await expect(provider.exchangeCode({ ...input, code: undefined } as never)).rejects.toThrow("redirectUri");
    expect(spy).not.toHaveBeenCalled();
  });
});

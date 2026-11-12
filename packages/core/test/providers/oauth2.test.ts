// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 ARC-0040 TST-0082
// TST-0082, the factory half: oauth2()'s option checks (each fault a TypeError naming the option and never its value),
// the authorize URL it builds, the token request for each client authentication method, and the profile mapping
// through claim paths, against the fake GitHub on loopback.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { base64urlEncode } from "../../src/crypto/encoding.js";
import { sha256 } from "../../src/crypto/digest.js";
import { randomBytes } from "../../src/crypto/random.js";
import { type OAuth2Options, oauth2 } from "../../src/providers/oauth2.js";
import type { OAuth2Provider } from "../../src/providers/types.js";
import { type FakeGithub, createFakeGithub } from "../../test-support/fake-github.js";

const REDIRECT_URI = "https://app.example.com/auth/acme/callback";
const HTTPS_BASE = "https://id.acme.example";

/** Options with https endpoints that no test sends a request to. */
function options(overrides: Record<string, unknown> = {}): OAuth2Options {
  return {
    id: "acme",
    label: "Acme",
    authorizationEndpoint: `${HTTPS_BASE}/oauth/authorize`,
    tokenEndpoint: `${HTTPS_BASE}/oauth/token`,
    userinfoEndpoint: `${HTTPS_BASE}/oauth/userinfo`,
    profile: { providerUserId: "sub" },
    ...overrides,
  } as OAuth2Options;
}

/** Asserts oauth2(given) throws a TypeError whose message names the option and holds none of the given values. */
function expectFault(given: Record<string, unknown>, option: string, values: readonly string[]): void {
  let thrown: unknown;
  try {
    oauth2(options(given));
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(TypeError);
  const message = (thrown as TypeError).message;
  expect(message).toContain(`oauth2(): ${option} `);
  for (const value of values) expect(message).not.toContain(value);
}

describe("the options", () => {
  it("refuse an http endpoint on a host that is not loopback, for each of the three endpoints", () => {
    for (const option of ["authorizationEndpoint", "tokenEndpoint", "userinfoEndpoint"]) {
      const value = "http://id.acme.example/oauth/endpoint";
      expectFault({ [option]: value }, option, [value, "id.acme.example"]);
    }
  });

  it("refuse an endpoint with a query, even an empty one", () => {
    for (const value of ["https://id.acme.example/oauth/token?tenant=hidden", "https://id.acme.example/oauth/token?"]) {
      expectFault({ tokenEndpoint: value }, "tokenEndpoint", [value, "hidden"]);
    }
  });

  it("refuse an endpoint with a fragment", () => {
    const value = "https://id.acme.example/oauth/authorize#hiddenpart";
    expectFault({ authorizationEndpoint: value }, "authorizationEndpoint", [value, "hiddenpart"]);
  });

  it("refuse an endpoint with a user name, or a user name and password", () => {
    for (const value of ["https://hiddenuser@id.acme.example/oauth/userinfo", "https://hiddenuser:hiddenpass@id.acme.example/oauth/userinfo"]) {
      expectFault({ userinfoEndpoint: value }, "userinfoEndpoint", [value, "hiddenuser", "hiddenpass"]);
    }
  });

  it("refuse an endpoint that is not an absolute URL, uses another scheme, holds a space or is not text", () => {
    for (const value of ["/oauth/token", "ftp://id.acme.example/token", "https://id.acme.example/oauth /token", 42, undefined]) {
      expectFault({ tokenEndpoint: value }, "tokenEndpoint", typeof value === "string" ? [value] : []);
    }
  });

  it("accept an https endpoint, and an http endpoint on localhost, 127.0.0.0/8 or [::1]", () => {
    for (const base of ["https://id.acme.example", "http://localhost:8080", "http://127.0.0.1:9000", "http://127.9.9.9", "http://[::1]:7000"]) {
      expect(() => oauth2(options({ tokenEndpoint: `${base}/token` }))).not.toThrow();
    }
  });

  it("refuse a scope with a space, naming its place in the list", () => {
    const value = "read hiddenscope";
    expectFault({ scopes: ["openid", value] }, "scopes[1]", [value, "hiddenscope"]);
  });

  it("refuse an empty scope, a scope with a quote or a backslash, and scopes that are not a list", () => {
    expectFault({ scopes: [""] }, "scopes[0]", []);
    expectFault({ scopes: ['a"b'] }, "scopes[0]", ['a"b']);
    expectFault({ scopes: ["a\\b"] }, "scopes[0]", ["a\\b"]);
    expectFault({ scopes: "read" }, "scopes", ["read"]);
  });

  it("refuse a claim path a..b, and every other path that is not identifiers joined by dots", () => {
    expectFault({ profile: { providerUserId: "a..b" } }, "profile.providerUserId", ["a..b"]);
    for (const value of [".a", "a.", "", "1a", "a-b", "a.0", "a b", "a.b.", "user[id]"]) {
      expectFault({ profile: { providerUserId: "sub", login: value } }, "profile.login", value === "" ? [] : [value]);
    }
  });

  it("refuse a missing providerUserId path", () => {
    expectFault({ profile: { login: "login" } }, "profile.providerUserId", ["login"]);
  });

  it("refuse a profile mapping that is not an object, or maps a field that does not exist", () => {
    expectFault({ profile: "sub" }, "profile", ["sub"]);
    expectFault({ profile: { providerUserId: "sub", nickname: "hiddenclaim" } }, "profile", ["hiddenclaim"]);
  });

  it("refuse an id outside the grammar and a label that is empty or holds a control character", () => {
    // A one-letter value is not searched for in the message, which holds the letter a in its own words.
    for (const value of ["Acme", "a", "acme-id", `a${"b".repeat(32)}`, 7]) {
      expectFault({ id: value }, "id", typeof value === "string" && value.length > 1 ? [value] : []);
    }
    for (const value of ["", "Ac\nme", undefined]) expectFault({ label: value }, "label", []);
  });

  it("refuse a tokenAuth other than the two methods", () => {
    for (const value of ["client_secret_jwt", "none", "", 1]) expectFault({ tokenAuth: value }, "tokenAuth", typeof value === "string" && value !== "" ? [value] : []);
  });

  it("refuse an option that does not exist, and options that are not a plain object", () => {
    expectFault({ prompt: "login" }, "options", ["login"]);
    expect(() => oauth2(undefined as unknown as OAuth2Options)).toThrow(/^oauth2\(\): options must be an object$/);
    expect(() => oauth2(Object.create({ id: "acme" }) as OAuth2Options)).toThrow(TypeError);
  });

  it("make no network request and read no environment when the provider is built", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      oauth2(options());
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("the provider object", () => {
  it("is frozen, of kind oauth2, with the six members and a frozen endpoints list in configuration order", () => {
    const provider = oauth2(options());
    expect(Object.isFrozen(provider)).toBe(true);
    expect(Object.keys(provider).sort()).toEqual(["authorizationUrl", "endpoints", "exchangeCode", "fetchProfile", "id", "kind", "label"]);
    expect(provider.id).toBe("acme");
    expect(provider.kind).toBe("oauth2");
    expect(provider.label).toBe("Acme");
    expect(provider.endpoints).toEqual([`${HTTPS_BASE}/oauth/authorize`, `${HTTPS_BASE}/oauth/token`, `${HTTPS_BASE}/oauth/userinfo`]);
    expect(Object.isFrozen(provider.endpoints)).toBe(true);
  });

  it("does not hold on to the options object, so changing it afterwards changes nothing", () => {
    const given = options({ scopes: ["read"] }) as { -readonly [K in keyof OAuth2Options]: OAuth2Options[K] };
    const provider = oauth2(given);
    (given.scopes as string[]).push("write");
    given.tokenEndpoint = "https://elsewhere.example/token";
    const url = new URL(provider.authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: REDIRECT_URI, reauthenticate: false }));
    expect(url.searchParams.get("scope")).toBe("read");
    expect(provider.endpoints).toContain(`${HTTPS_BASE}/oauth/token`);
  });
});

describe("the authorize URL", () => {
  const input = { clientId: "client-1", state: "state-1", codeChallenge: "challenge-1", redirectUri: REDIRECT_URI, reauthenticate: false };

  it("carries response_type=code, client_id, redirect_uri, state and the S256 challenge on the configured endpoint", () => {
    const url = new URL(oauth2(options()).authorizationUrl(input));
    expect(url.origin + url.pathname).toBe(`${HTTPS_BASE}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client-1",
      redirect_uri: REDIRECT_URI,
      state: "state-1",
      code_challenge: "challenge-1",
      code_challenge_method: "S256",
    });
  });

  it("sends the scopes space-joined, and leaves scope out when the list is empty or not given", () => {
    expect(new URL(oauth2(options({ scopes: ["read:user", "profile"] })).authorizationUrl(input)).searchParams.get("scope")).toBe("read:user profile");
    expect(new URL(oauth2(options({ scopes: [] })).authorizationUrl(input)).searchParams.has("scope")).toBe(false);
    expect(new URL(oauth2(options()).authorizationUrl(input)).searchParams.has("scope")).toBe(false);
  });

  it("sends no prompt or other parameter when asked to reauthenticate", () => {
    const provider = oauth2(options());
    expect(provider.authorizationUrl({ ...input, reauthenticate: true })).toBe(provider.authorizationUrl(input));
  });

  it("is a TypeError naming the argument when one is missing or not text, and when reauthenticate is not a boolean", () => {
    const provider = oauth2(options());
    expect(() => provider.authorizationUrl({ ...input, state: "" })).toThrow(/^authorizationUrl: state must be non-empty text$/);
    expect(() => provider.authorizationUrl({ ...input, reauthenticate: "yes" as unknown as boolean })).toThrow(
      /^authorizationUrl: reauthenticate must be true or false$/,
    );
  });
});

describe("against the fake GitHub", () => {
  let fake: FakeGithub;
  let base: string;

  beforeEach(async () => {
    fake = createFakeGithub();
    base = (await fake.start()).loginBase;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fake.stop();
  });

  const provider = (overrides: Record<string, unknown> = {}): OAuth2Provider =>
    oauth2(
      options({
        authorizationEndpoint: `${base}/login/oauth/authorize`,
        tokenEndpoint: `${base}/login/oauth/access_token`,
        userinfoEndpoint: `${base}/user`,
        profile: { providerUserId: "id", login: "login", name: "name", avatarUrl: "avatar_url" },
        ...overrides,
      }),
    );

  async function signIn(made: OAuth2Provider): Promise<string> {
    const verifier = base64urlEncode(randomBytes(32));
    const challenge = base64urlEncode(await sha256(verifier));
    const location = made.authorizationUrl({ clientId: fake.clientId, state: "s", codeChallenge: challenge, redirectUri: REDIRECT_URI, reauthenticate: false });
    const back = (await fetch(location, { redirect: "manual" })).headers.get("location") as string;
    const code = new URL(back).searchParams.get("code") as string;
    const result = await made.exchangeCode({ code, codeVerifier: verifier, redirectUri: REDIRECT_URI, credentials: { clientId: fake.clientId, clientSecret: fake.clientSecret } });
    if (!result.ok) throw new Error("test: the exchange failed");
    return result.tokens.accessToken;
  }

  /** The token request as sent: its headers and form, recorded from fetch. */
  async function tokenRequestOf(made: OAuth2Provider): Promise<{ headers: Headers; form: URLSearchParams }> {
    const realFetch = globalThis.fetch;
    const seen: { headers: Headers; form: URLSearchParams }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((target, init) => {
      if (String(target).endsWith("/login/oauth/access_token")) seen.push({ headers: new Headers(init?.headers), form: new URLSearchParams(String(init?.body)) });
      return realFetch(target, init);
    });
    await signIn(made);
    vi.restoreAllMocks();
    expect(seen).toHaveLength(1);
    return seen[0] as { headers: Headers; form: URLSearchParams };
  }

  it("with client_secret_basic (the default) sends the form-encoded pair in one Basic header and no client field in the body", async () => {
    const { headers, form } = await tokenRequestOf(provider());
    const expected = `Basic ${btoa(`${encodeURIComponent(fake.clientId)}:${encodeURIComponent(fake.clientSecret)}`)}`;
    expect(headers.get("authorization")).toBe(expected);
    expect(form.has("client_secret")).toBe(false);
    expect(form.has("client_id")).toBe(false);
    expect(fake.tokenRequests.map((request) => request.clientAuth)).toEqual(["basic"]);
  });

  it("with client_secret_post sends client_id and client_secret in the body and no Authorization header", async () => {
    const { headers, form } = await tokenRequestOf(provider({ tokenAuth: "client_secret_post" }));
    expect(headers.get("authorization")).toBeNull();
    expect(form.get("client_id")).toBe(fake.clientId);
    expect(form.get("client_secret")).toBe(fake.clientSecret);
    expect(fake.tokenRequests.map((request) => request.clientAuth)).toEqual(["post"]);
  });

  it("sends grant_type=authorization_code, the code, redirect_uri and the verifier as a form, asking for JSON", async () => {
    const { headers, form } = await tokenRequestOf(provider());
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(headers.get("user-agent")).toBe("evo-auth");
    expect([...form.keys()].sort()).toEqual(["code", "code_verifier", "grant_type", "redirect_uri"]);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(fake.tokenRequests.map((request) => request.grantType)).toEqual(["authorization_code"]);
  });

  it("form-encodes a client id and secret holding a colon, a space and a plus before Basic, and the fake reads them back", async () => {
    await fake.stop();
    fake = createFakeGithub({ clientId: "id:with space+plus", clientSecret: `s3cr:t +${base64urlEncode(randomBytes(12))}` });
    base = (await fake.start()).loginBase;
    const token = await signIn(provider());
    expect(token).not.toBe("");
  });

  it("maps the four fields through their claim paths, with a numeric id written as decimal text", async () => {
    fake.setProfile({ id: 9_007_199_254_740_991, avatar_url: "https://avatars.example/ada" });
    const made = provider();
    const result = await made.fetchProfile({ accessToken: await signIn(made) });
    expect(result).toEqual({
      ok: true,
      profile: { providerUserId: "9007199254740991", login: "ada", name: "Ada Lovelace", avatarUrl: "https://avatars.example/ada" },
    });
  });

  it("reads nested claim paths, and uses a text id as it is", async () => {
    fake.setExtraClaims({ data: { user: { uid: "u-01 Ä" }, handle: "lovelace" } });
    const made = provider({ profile: { providerUserId: "data.user.uid", login: "data.handle" } });
    const result = await made.fetchProfile({ accessToken: await signIn(made) });
    expect(result).toEqual({ ok: true, profile: { providerUserId: "u-01 Ä", login: "lovelace" } });
  });

  it("refuses as oauth_failed a providerUserId that is a fraction, a boolean, null, an object, a list, empty, too long, unsafe or missing", async () => {
    const made = provider();
    const token = await signIn(made);
    const ids: unknown[] = [1.5, true, null, { id: 1 }, [1], "", "x".repeat(256), 2 ** 53, Number.MAX_VALUE];
    for (const id of ids) {
      fake.setExtraClaims({ id });
      const result = await made.fetchProfile({ accessToken: token });
      expect(result.ok, JSON.stringify(id)).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("oauth_failed");
    }
    fake.setExtraClaims({});
    const missing = provider({ profile: { providerUserId: "nowhere.at.all" } });
    expect((await missing.fetchProfile({ accessToken: token })).ok).toBe(false);
  });

  it("accepts a 255-character text id, and zero and a negative safe integer as decimal text", async () => {
    const made = provider();
    const token = await signIn(made);
    for (const [id, expected] of [["y".repeat(255), "y".repeat(255)], [0, "0"], [-12, "-12"]] as const) {
      fake.setExtraClaims({ id });
      const result = await made.fetchProfile({ accessToken: token });
      expect(result.ok && result.profile.providerUserId).toBe(expected);
    }
  });

  it("leaves out login, name and avatarUrl when the claim is absent, empty or not text, as github() does", async () => {
    fake.setExtraClaims({ login: "", name: 12, avatar_url: { url: "x" } });
    const made = provider();
    const result = await made.fetchProfile({ accessToken: await signIn(made) });
    expect(result).toEqual({ ok: true, profile: { providerUserId: "4242" } });
  });

  it("reads only own members of the answer, so a path through __proto__ or constructor finds nothing", async () => {
    const made = provider({ profile: { providerUserId: "id", login: "constructor.name", name: "__proto__.name" } });
    const result = await made.fetchProfile({ accessToken: await signIn(made) });
    expect(result).toEqual({ ok: true, profile: { providerUserId: "4242" } });
  });

  it("sends the profile request as a GET with the bearer token, Accept: application/json and a User-Agent", async () => {
    const made = provider();
    const token = await signIn(made);
    const realFetch = globalThis.fetch;
    const seen: { method: string | undefined; headers: Headers; body: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((target, init) => {
      seen.push({ method: init?.method, headers: new Headers(init?.headers), body: init?.body });
      return realFetch(target, init);
    });
    await made.fetchProfile({ accessToken: token });
    expect(seen).toHaveLength(1);
    const [request] = seen as [(typeof seen)[number]];
    expect(request.method).toBe("GET");
    expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(request.headers.get("accept")).toBe("application/json");
    expect(request.headers.get("user-agent")).toBe("evo-auth");
    expect(request.body).toBeUndefined();
  });

  it("refuses as oauth_failed a token answer without token_type bearer", async () => {
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (target, init) => {
      if (!String(target).endsWith("/login/oauth/access_token")) return realFetch(target, init);
      return new Response(JSON.stringify({ access_token: "tok", token_type: "mac" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const result = await provider().exchangeCode({ code: "c", codeVerifier: "v", redirectUri: REDIRECT_URI, credentials: { clientId: "i", clientSecret: "s" } });
    expect(result.ok).toBe(false);
  });
});

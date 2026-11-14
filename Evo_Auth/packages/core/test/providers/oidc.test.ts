// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 ARC-0040 ARC-0041 ARC-0042 TST-0083
// TST-0083: oidc() signs in with a good RS256 token and a good ES256 token, the nonce in the authorize URL being the
// sealed one; every fault of the fake OIDC provider is oauth_failed with no session and only the oauth cookie cleared,
// and nothing the token or the endpoint said reaches a log line or an event; selection without kid verifies against
// the matching key of two candidates; and oidc() refuses its own bad options at the call, naming the option (scopes
// without openid among them). Each sign-in runs through createAuth's handler, the in-memory adapter and the fake.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { oidc } from "../../src/providers/oidc.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeOidc, type FakeOidcUrls, type IdTokenFault, createFakeOidc } from "../../test-support/fake-oidc.js";
import { PROVIDER_ID, PUBLIC_URL, clockMs, createOidcWorld, isOauthFailedRefusal, oidcForFake, roundTrip, sharedClock } from "./oidc-support.js";

let fake: FakeOidc;
let urls: FakeOidcUrls;
beforeAll(async () => {
  fake = createFakeOidc({ clock: clockMs, user: { sub: "oidc-user-7", preferred_username: "grace", name: "Grace Hopper", picture: "https://avatars.example/grace.png" } });
  urls = await fake.start();
});
afterAll(async () => {
  await fake.stop();
});
beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
  fake.setAlg("RS256");
  fake.setIdTokenClaims({});
});

async function world() {
  return createOidcWorld(fake, [oidcForFake(urls)]);
}

describe("a good id_token signs in", () => {
  for (const alg of ["RS256", "ES256"] as const) {
    it(`with ${alg}: a session for the id_token's sub, with the profile, and the authorize URL's nonce is the sealed one`, async () => {
      fake.setAlg(alg);
      const w = await world();
      const trip = await roundTrip(w);
      expect(trip.callback.status).toBe(303);
      expect(isOauthFailedRefusal(trip.callback)).toBe(false);

      const sent = trip.authorizeUrl.searchParams;
      expect(sent.get("nonce")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(trip.sealed?.nonce).toBe(sent.get("nonce"));
      expect(fake.authorizeRequests.at(-1)?.nonce).toBe(sent.get("nonce"));
      expect(sent.get("scope")).toBe("openid profile email");
      expect(sent.has("prompt")).toBe(false);
      expect(sent.has("max_age")).toBe(false);

      const sessions = w.adapter.dump("sessions");
      expect(sessions).toHaveLength(1);
      const accounts = w.adapter.dump("accounts");
      expect(accounts).toEqual([expect.objectContaining({ provider: PROVIDER_ID, providerUserId: "oidc-user-7", login: "grace" })]);
      expect(w.adapter.dump("users")).toEqual([expect.objectContaining({ displayName: "Grace Hopper", avatarUrl: "https://avatars.example/grace.png" })]);
      expect(fake.clientAuths.at(-1)).toBe("basic");
    });
  }

  it("with a header without kid and two candidate RSA keys, verifying against the one that signed", async () => {
    fake.nextIdToken("no_kid");
    const w = await world();
    const trip = await roundTrip(w);
    expect(isOauthFailedRefusal(trip.callback)).toBe(false);
    expect(w.adapter.dump("sessions")).toHaveLength(1);
  });

  it("without a user-info endpoint, taking the profile from the id_token alone", async () => {
    const provider = oidc({
      id: PROVIDER_ID,
      label: "Acme ID",
      issuer: urls.issuer,
      authorizationEndpoint: urls.authorizationEndpoint,
      tokenEndpoint: urls.tokenEndpoint,
      jwksUri: urls.jwksUri,
    });
    const w = await createOidcWorld(fake, [provider]);
    const before = fake.requests.length;
    const trip = await roundTrip(w);
    expect(isOauthFailedRefusal(trip.callback)).toBe(false);
    expect(w.adapter.dump("accounts")).toEqual([expect.objectContaining({ providerUserId: "oidc-user-7", login: "grace" })]);
    expect(fake.requests.slice(before).map((request) => request.path)).not.toContain(new URL(urls.userinfoEndpoint).pathname);
  });
});

describe("each fault of the fake is oauth_failed, with no session and only the oauth cookie cleared", () => {
  const faults: readonly [string, (f: FakeOidc) => void][] = [
    ["a wrong iss", (f) => f.nextIdToken("wrong_iss")],
    ["a wrong aud", (f) => f.nextIdToken("wrong_aud")],
    ["a second aud without azp", (f) => f.nextIdToken("second_aud_without_azp")],
    ["a wrong nonce", (f) => f.nextIdToken("wrong_nonce")],
    ["an expired token", (f) => f.nextIdToken("expired")],
    ["an iat beyond the skew", (f) => f.nextIdToken("iat_future")],
    ["alg none", (f) => f.nextIdToken("alg_none")],
    ["HS256 signed with the RSA public key as the secret", (f) => f.nextIdToken("hs256")],
    ["an unknown kid", (f) => f.nextIdToken("unknown_kid")],
    ["a bad signature", (f) => f.nextIdToken("bad_signature")],
    ["an RS256 key of 1024 bits that the signature verifies with", (f) => f.nextIdToken("short_rsa_key")],
    ["a JWKS whose only key with the token's kid is marked use enc", (f) => f.nextIdToken("enc_key")],
    ["a sub of 256 characters", (f) => f.nextIdToken("long_sub")],
    ["no id_token", (f) => f.nextIdToken("no_id_token")],
    ["a user-info sub that differs from the id_token's", (f) => f.failNext("userinfo", "other_sub")],
    ["a user-info answer without sub", (f) => f.failNext("userinfo", "no_id")],
    ["a JWKS endpoint that fails", (f) => f.failNext("jwks", "server_error")],
    ["a JWKS endpoint that redirects", (f) => f.failNext("jwks", "redirect")],
  ];
  for (const [name, arrange] of faults) {
    it(name, async () => {
      const w = await world();
      arrange(fake);
      const trip = await roundTrip(w);
      expect(isOauthFailedRefusal(trip.callback)).toBe(true);
      expect(trip.setCookie).toHaveLength(1);
      expect(trip.setCookie[0]?.startsWith(`${w.cookieNames.oauth}=;`)).toBe(true);
      expect(trip.setCookie[0]).toMatch(/; Max-Age=0(;|$)/);
      expect(w.adapter.dump("sessions")).toEqual([]);
      expect(w.adapter.dump("accounts")).toEqual([]);
      expect([...w.jar.keys()]).toEqual([]);

      // Nothing the token, the endpoint or the attempt said reaches a log line or a stored event.
      const said = JSON.stringify([w.logLines, w.adapter.dump("authEvents")]);
      for (const value of [trip.sealed?.nonce, fake.clientSecret, "oidc-user-7", "Grace Hopper", "grace", "another-client"]) {
        if (value !== undefined) expect(said).not.toContain(value);
      }
      expect(w.logLines).toContainEqual(["oauth.callback_refused", "oauth_failed"]);
    });
  }

  it("refuses alg none and HS256 before the JWKS is fetched", async () => {
    for (const fault of ["alg_none", "hs256"] as const satisfies readonly IdTokenFault[]) {
      const w = await world();
      fake.nextIdToken(fault);
      const before = fake.requests.length;
      const trip = await roundTrip(w);
      expect(isOauthFailedRefusal(trip.callback)).toBe(true);
      expect(fake.requests.slice(before).map((request) => request.path)).not.toContain(new URL(urls.jwksUri).pathname);
    }
  });

  it("fetches the JWKS on each callback, keeping nothing between them", async () => {
    const jwksPath = new URL(urls.jwksUri).pathname;
    const before = fake.requests.filter((request) => request.path === jwksPath).length;
    for (let i = 0; i < 2; i += 1) {
      const w = await world();
      expect(isOauthFailedRefusal((await roundTrip(w)).callback)).toBe(false);
    }
    expect(fake.requests.filter((request) => request.path === jwksPath).length - before).toBe(2);
  });

  it("accepts an iat inside the skew and an exp just inside it, and refuses exp at now minus the skew", async () => {
    const now = Math.floor(clockMs() / 1000);
    fake.setIdTokenClaims({ iat: now + 5, exp: now - 4 });
    expect(isOauthFailedRefusal((await roundTrip(await world())).callback)).toBe(false);
    fake.setIdTokenClaims({ iat: now, exp: now - 5 });
    expect(isOauthFailedRefusal((await roundTrip(await world())).callback)).toBe(true);
    fake.setIdTokenClaims({ iat: now + 6 });
    expect(isOauthFailedRefusal((await roundTrip(await world())).callback)).toBe(true);
  });

  it("refuses an azp that names another client even with one audience", async () => {
    fake.setIdTokenClaims({ azp: "another-client" });
    expect(isOauthFailedRefusal((await roundTrip(await world())).callback)).toBe(true);
    fake.setIdTokenClaims({ aud: [fake.clientId, "another-client"], azp: fake.clientId });
    expect(isOauthFailedRefusal((await roundTrip(await world())).callback)).toBe(false);
  });
});

describe("oidc() refuses its own options at the call, naming the option and never its value", () => {
  const good = (): Record<string, unknown> => ({
    id: "acme",
    label: "Acme ID",
    issuer: "https://id.example.com",
    authorizationEndpoint: "https://id.example.com/authorize",
    tokenEndpoint: "https://id.example.com/token",
    jwksUri: "https://id.example.com/jwks",
    userinfoEndpoint: "https://id.example.com/userinfo",
  });
  const make = (options: Record<string, unknown>) => () => oidc(options as unknown as Parameters<typeof oidc>[0]);

  it("scopes without openid, naming scopes", () => {
    expect(make({ ...good(), scopes: ["profile", "email"] })).toThrow(new TypeError("oidc(): scopes must include openid"));
  });

  it("builds with the defaults: scopes openid profile email, the five URLs as its endpoints, kind oidc", () => {
    const provider = oidc(good() as unknown as Parameters<typeof oidc>[0]);
    expect(provider.kind).toBe("oidc");
    expect(Object.isFrozen(provider)).toBe(true);
    expect(provider.endpoints).toEqual([
      "https://id.example.com",
      "https://id.example.com/authorize",
      "https://id.example.com/token",
      "https://id.example.com/jwks",
      "https://id.example.com/userinfo",
    ]);
    const url = new URL(
      provider.authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x", redirectUri: `${PUBLIC_URL}/acme/callback`, nonce: "n", reauthenticate: false }),
    );
    expect(url.searchParams.get("scope")).toBe("openid profile email");
  });

  const refusals: readonly [string, Record<string, unknown>, string][] = [
    ["an id outside the grammar", { id: "Acme" }, "id"],
    ["a label with a control character", { label: "Acme\n" }, "label"],
    ["an issuer over plain http on another host", { issuer: "http://id.example.com" }, "issuer"],
    ["an authorization endpoint with a query", { authorizationEndpoint: "https://id.example.com/authorize?x=1" }, "authorizationEndpoint"],
    ["a token endpoint with a user name", { tokenEndpoint: "https://user@id.example.com/token" }, "tokenEndpoint"],
    ["a JWKS address with a fragment", { jwksUri: "https://id.example.com/jwks#k" }, "jwksUri"],
    ["a user-info endpoint that is not a URL", { userinfoEndpoint: "not-a-url" }, "userinfoEndpoint"],
    ["a scope with a space", { scopes: ["openid", "pro file"] }, "scopes[1]"],
    ["a claim path that is not identifiers joined by dots", { profile: { login: "a..b" } }, "profile.login"],
    ["a profile mapping for providerUserId, which is always sub", { profile: { providerUserId: "id" } }, "profile"],
    ["a tokenAuth other than basic or none", { tokenAuth: "client_secret_post" }, "tokenAuth"],
  ];
  for (const [name, change, option] of refusals) {
    it(name, () => {
      const options = { ...good(), ...change };
      let thrown: unknown;
      try {
        make(options)();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(TypeError);
      const message = (thrown as TypeError).message;
      expect(message.startsWith(`oidc(): ${option} `)).toBe(true);
      for (const value of Object.values(change)) {
        if (typeof value === "string") expect(message).not.toContain(value);
      }
    });
  }

  it("takes a loopback http issuer and endpoints, which validateConfig allows only with cookies.devMode", async () => {
    const provider = oidcForFake(urls);
    await expect(createOidcWorld(fake, [provider], { cookies: { devMode: false }, publicUrl: "https://app.example.com/auth" })).rejects.toThrow(
      /providers\[0\]\.endpoints/,
    );
  });
});

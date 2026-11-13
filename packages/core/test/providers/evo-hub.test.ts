// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0107 REQ-0110 ARC-0054 TST-0102
// TST-0102, the provider half: evoHub({ url }) is oidc() over the hub's issuer with the endpoints ARC-0054 gives,
// fetches nothing when it is made, and refuses a url that is not a hub's publicUrl; oidc() refuses tokenAuth "none"
// from app code however it is passed; isEvoHubProvider holds for the preset and nothing dressed as it; and a sign-in
// through createAuth's handler with an evoHub provider and no EVO_AUTH_EVO_* variable sends this app's origin as the
// client id, exchanges with client_id in the body and no Authorization header, and still refuses a wrong nonce and a
// wrong audience. The fake OIDC provider plays the hub (tokenAuth none). Keys and secrets are generated per run.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import {
  EVO_HUB_DEFAULT_ID,
  EVO_HUB_DEFAULT_LABEL,
  evoHub,
  isEvoHubProvider,
  oidc,
  oidcSettingsOf,
} from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { PUBLIC_URL, clockMs, createOidcWorld, isOauthFailedRefusal, roundTrip, sharedClock } from "./oidc-support.js";

const HUB = "https://auth.example.com/auth";
/** The origin of PUBLIC_URL: the client id the handler gives the preset. */
const APP_ORIGIN = new URL(PUBLIC_URL).origin;

afterEach(() => {
  vi.restoreAllMocks();
});

/** The TypeError a call throws, or a failure when it throws nothing. */
function thrownBy(call: () => unknown): TypeError {
  try {
    call();
  } catch (error) {
    expect(error).toBeInstanceOf(TypeError);
    return error as TypeError;
  }
  throw new Error("expected a TypeError");
}

describe("evoHub({ url })", () => {
  it("is oidc() over the hub's issuer with the endpoints ARC-0054 gives, id evo, label Evo, and no user-info endpoint", () => {
    const provider = evoHub({ url: HUB });
    expect(provider.kind).toBe("oidc");
    expect(provider.id).toBe("evo");
    expect(EVO_HUB_DEFAULT_ID).toBe("evo");
    expect(provider.label).toBe(EVO_HUB_DEFAULT_LABEL);
    expect(provider.label).toBe("Evo");
    expect(oidcSettingsOf(provider)).toEqual({
      issuer: HUB,
      authorizationEndpoint: `${HUB}/oidc/authorize`,
      tokenEndpoint: `${HUB}/oidc/token`,
      jwksUri: `${HUB}/.well-known/jwks.json`,
      userinfoEndpoint: null,
      tokenAuth: "none",
    });
    expect(provider.endpoints).toEqual([HUB, `${HUB}/oidc/authorize`, `${HUB}/oidc/token`, `${HUB}/.well-known/jwks.json`]);
    expect(Object.isFrozen(provider)).toBe(true);
  });

  it("takes an id and a label, as any provider does", () => {
    const provider = evoHub({ url: HUB, id: "hub", label: "Our sign-in" });
    expect(provider.id).toBe("hub");
    expect(provider.label).toBe("Our sign-in");
    expect(isEvoHubProvider(provider)).toBe(true);
  });

  it("builds an authorize URL with the client id it is given, PKCE S256, the nonce and the scopes openid, profile and email", () => {
    const provider = evoHub({ url: HUB });
    const url = new URL(
      provider.authorizationUrl({ clientId: APP_ORIGIN, state: "s", codeChallenge: "c", redirectUri: `${PUBLIC_URL}/evo/callback`, nonce: "n", reauthenticate: false }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(`${HUB}/oidc/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: APP_ORIGIN,
      redirect_uri: `${PUBLIC_URL}/evo/callback`,
      scope: "openid profile email",
      state: "s",
      code_challenge: "c",
      code_challenge_method: "S256",
      nonce: "n",
    });
  });

  it("fetches nothing when it is made", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    evoHub({ url: HUB });
    evoHub({ url: "http://127.0.0.1:3001/auth" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("takes a loopback http hub for development", () => {
    expect(oidcSettingsOf(evoHub({ url: "http://127.0.0.1:3001/auth" }))?.issuer).toBe("http://127.0.0.1:3001/auth");
    expect(oidcSettingsOf(evoHub({ url: "http://localhost:3001/hub/auth" }))?.tokenEndpoint).toBe("http://localhost:3001/hub/auth/oidc/token");
  });

  const refused: readonly [string, unknown][] = [
    ["a bare origin, which has no basePath", "https://auth.example.com"],
    ["a bare origin with a slash", "https://auth.example.com/"],
    ["a trailing slash", "https://auth.example.com/auth/"],
    ["http on a host that is not loopback", "http://auth.example.com/auth"],
    ["a query", "https://auth.example.com/auth?x=1"],
    ["a fragment", "https://auth.example.com/auth#x"],
    ["a user name", "https://someone@auth.example.com/auth"],
    ["an upper-case host, not the parser's form", "https://Auth.Example.com/auth"],
    ["a default port, not the parser's form", "https://auth.example.com:443/auth"],
    ["a dot segment, not the parser's form", "https://auth.example.com/x/../auth"],
    ["a scheme other than http or https", "ftp://auth.example.com/auth"],
    ["text that is not a URL", "auth.example.com/auth"],
    ["a number", 443],
  ];
  for (const [what, url] of refused) {
    it(`refuses a url with ${what}, naming url and never the value`, () => {
      const error = thrownBy(() => evoHub({ url } as never));
      expect(error.message.startsWith("evoHub(): url ")).toBe(true);
      if (typeof url === "string") expect(error.message).not.toContain(url);
    });
  }

  it("refuses an option it does not take, tokenAuth and the endpoints among them, and a bad id or label", () => {
    expect(thrownBy(() => evoHub({ url: HUB, tokenAuth: "basic" } as never)).message).toBe("evoHub(): options has tokenAuth, which is not an option");
    expect(thrownBy(() => evoHub({ url: HUB, tokenEndpoint: `${HUB}/elsewhere` } as never)).message).toBe(
      "evoHub(): options has tokenEndpoint, which is not an option",
    );
    expect(thrownBy(() => evoHub({ url: HUB, id: "Evo" })).message.startsWith("evoHub(): id ")).toBe(true);
    expect(thrownBy(() => evoHub({ url: HUB, label: "" })).message.startsWith("evoHub(): label ")).toBe(true);
    expect(thrownBy(() => evoHub(undefined as never)).message).toBe("evoHub(): options must be an object");
  });
});

describe('oidc() refuses tokenAuth "none" from app code', () => {
  const hubOptions = {
    id: "evo",
    label: "Evo",
    issuer: HUB,
    authorizationEndpoint: `${HUB}/oidc/authorize`,
    tokenEndpoint: `${HUB}/oidc/token`,
    jwksUri: `${HUB}/.well-known/jwks.json`,
  };

  it('refuses tokenAuth "none" with a TypeError naming tokenAuth, even with the hub\'s own settings', () => {
    const error = thrownBy(() => oidc({ ...hubOptions, tokenAuth: "none" }));
    expect(error.message).toBe("oidc(): tokenAuth must be basic; a token exchange without a client secret is made only by evoHub()");
  });

  it("refuses the preset's own object, spread into its options", () => {
    expect(() => oidc({ ...evoHub({ url: HUB }) } as never)).toThrow(TypeError);
  });

  it("takes tokenAuth basic, and makes the same client_secret_basic provider as without it", () => {
    expect(oidcSettingsOf(oidc({ ...hubOptions, tokenAuth: "basic" }))?.tokenAuth).toBe("basic");
    expect(oidcSettingsOf(oidc(hubOptions))?.tokenAuth).toBe("basic");
  });

  it("gives an oidc() provider dressed as the preset a Basic header with its secret, and it is no hub provider", async () => {
    const dressed = oidc(hubOptions);
    expect(isEvoHubProvider(dressed)).toBe(false);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 400 }));
    await dressed.exchangeCode({ code: "c", codeVerifier: "v", redirectUri: `${PUBLIC_URL}/evo/callback`, credentials: { clientId: APP_ORIGIN } as never }).then(
      () => {
        throw new Error("expected the missing secret to be refused");
      },
      (error: unknown) => expect(error).toBeInstanceOf(TypeError),
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("isEvoHubProvider", () => {
  it("holds for the preset, for validateConfig's copy of it and for a plain copy of its members", () => {
    const provider = evoHub({ url: "http://127.0.0.1:3001/auth" });
    const config = validateConfig({ publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [provider] });
    expect(isEvoHubProvider(provider)).toBe(true);
    expect(isEvoHubProvider(config.providers[0])).toBe(true);
    expect(isEvoHubProvider({ ...provider })).toBe(true);
  });

  it("does not hold for anything dressed as the preset", () => {
    const preset = evoHub({ url: HUB });
    const appWritten: Provider = {
      id: "evo",
      kind: "oidc",
      label: "Evo",
      authorizationUrl: () => `${HUB}/oidc/authorize`,
      exchangeCode: async () => ({ ok: false, error: new Error("not used") }) as never,
      fetchProfile: async () => ({ ok: false, error: new Error("not used") }) as never,
    };
    const cases: readonly [string, unknown][] = [
      ["an app-written provider with id evo", appWritten],
      ["an oidc() provider with the hub's endpoints and id evo", oidc({ id: "evo", label: "Evo", issuer: HUB, authorizationEndpoint: `${HUB}/oidc/authorize`, tokenEndpoint: `${HUB}/oidc/token`, jwksUri: `${HUB}/.well-known/jwks.json` })],
      ["the preset with another id", { ...preset, id: "other" }],
      ["the preset with its exchange replaced", { ...preset, exchangeCode: appWritten.exchangeCode }],
      ["the preset with its authorize URL replaced", { ...preset, authorizationUrl: appWritten.authorizationUrl }],
      ["an app-written provider holding the preset's fetchProfile", { ...appWritten, fetchProfile: preset.fetchProfile }],
      ["the preset with kind oauth2", { ...preset, kind: "oauth2" }],
      ["the preset's functions on another evoHub()'s object", { ...evoHub({ url: HUB }), fetchProfile: preset.fetchProfile }],
      ["null", null],
      ["a string", "evo"],
    ];
    for (const [what, value] of cases) expect(isEvoHubProvider(value), what).toBe(false);
  });
});

describe("a sign-in through the handler with evoHub() and no EVO_AUTH_EVO_* variable", () => {
  let fake: FakeOidc;
  let urls: FakeOidcUrls;

  beforeAll(async () => {
    fake = createFakeOidc({ tokenAuth: "none", clientId: APP_ORIGIN, alg: "ES256", clock: clockMs });
    urls = await fake.start();
  });

  afterAll(async () => {
    await fake.stop();
  });

  async function hubWorld() {
    sharedClock.set(DEFAULT_CLOCK_START);
    // createOidcWorld lays acme's names over the env; here they are removed, so nothing is set for any provider.
    return createOidcWorld(fake, [evoHub({ url: urls.issuer })], {}, { EVO_AUTH_ACME_CLIENT_ID: undefined, EVO_AUTH_ACME_CLIENT_SECRET: undefined } as never);
  }

  it("signs in: the authorize URL names this app's origin as client_id, and the token request is a public client's", async () => {
    const world = await hubWorld();
    const authBefore = fake.clientAuths.length;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const trip = await roundTrip(world, "", "evo");
    expect(trip.authorizeUrl.searchParams.get("client_id")).toBe(APP_ORIGIN);
    expect(trip.authorizeUrl.searchParams.get("nonce")).toBe(trip.sealed?.nonce);
    expect(`${trip.authorizeUrl.origin}${trip.authorizeUrl.pathname}`).toBe(urls.authorizationEndpoint);
    expect(isOauthFailedRefusal(trip.callback)).toBe(false);
    expect(trip.callback.status).toBe(303);
    expect(trip.setCookie.some((line) => line.startsWith(`${world.cookieNames.session}=`) && !/Max-Age=0(;|$)/.test(line))).toBe(true);
    expect(fake.clientAuths.slice(authBefore)).toEqual(["none"]);
    const tokenCalls = fetchSpy.mock.calls.filter(([input]) => String(input) === urls.tokenEndpoint);
    expect(tokenCalls).toHaveLength(1);
    const init = tokenCalls[0]![1] as RequestInit;
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    const form = new URLSearchParams(String(init.body));
    expect(form.getAll("client_id")).toEqual([APP_ORIGIN]);
    expect(form.has("client_secret")).toBe(false);
    expect(world.adapter.dump("accounts")).toEqual([expect.objectContaining({ provider: "evo", providerUserId: "oidc-user-1" })]);
  });

  it("refuses an id_token whose nonce is not the sealed one, as oauth_failed with no session", async () => {
    const world = await hubWorld();
    fake.nextIdToken("wrong_nonce");
    const trip = await roundTrip(world, "", "evo");
    expect(isOauthFailedRefusal(trip.callback)).toBe(true);
    expect(trip.setCookie.some((line) => line.startsWith(`${world.cookieNames.session}=`) && !/Max-Age=0(;|$)/.test(line))).toBe(false);
  });

  it("refuses an id_token for another audience than this app's origin, as oauth_failed", async () => {
    const world = await hubWorld();
    fake.nextIdToken("wrong_aud");
    expect(isOauthFailedRefusal((await roundTrip(world, "", "evo")).callback)).toBe(true);
  });

  it("refuses a hub that does not answer the token request, as oauth_failed", async () => {
    const world = await hubWorld();
    fake.failNext("token", "server_error");
    expect(isOauthFailedRefusal((await roundTrip(world, "", "evo")).callback)).toBe(true);
  });
});

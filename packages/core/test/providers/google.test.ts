// TST-0123: google()'s four rules, through createAuth's handler, the in-memory adapter and the fake OIDC provider set
// to Google's issuer forms and hd claim. Both issuer forms Google documents sign in and any other issuer is refused;
// the login is the email; a reverification sends prompt=select_account and neither prompt=login nor max_age, and
// passes without auth_time; with hostedDomain the authorize request carries hd, and only an id_token whose hd claim is
// that domain signs in. oidc()'s own id_token checks still run for Google, and nothing but google() reaches its
// second issuer, its prompt or its hd check: not oidc()'s options, and not a copy of the provider.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GOOGLE_ENDPOINTS, GOOGLE_ISSUER, type GoogleEndpoints, google, googleAt } from "../../src/providers/google.js";
import { oidc, oidcSettingsOf } from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeOidc, type FakeOidcUrls, type IdTokenFault, createFakeOidc } from "../../test-support/fake-oidc.js";
import { PUBLIC_URL, clockMs, createOidcWorld, isOauthFailedRefusal, roundTrip, sharedClock } from "./oidc-support.js";

const SECOND = 1000;
const EMAIL = "ada@example.com";
const authorizeInput = {
  clientId: "client",
  state: "state",
  codeChallenge: "challenge",
  redirectUri: `${PUBLIC_URL}/google/callback`,
  nonce: "nonce",
  reauthenticate: false,
};

let fake: FakeOidc;
let urls: FakeOidcUrls;
let endpoints: GoogleEndpoints;
beforeAll(async () => {
  fake = createFakeOidc({ clock: clockMs, user: { sub: "104729000000000000001", name: "Ada Lovelace", picture: "https://lh3.example/ada.png" } });
  urls = await fake.start();
  endpoints = { authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri };
});
afterAll(async () => {
  await fake.stop();
});
beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
  fake.setAlg("RS256");
  googleClaims({});
});

/** The fake answers as Google does: Google's issuer, an email and no preferred_username, with `claims` laid over. */
function googleClaims(claims: Readonly<Record<string, unknown>>): void {
  fake.setIdTokenClaims({ iss: GOOGLE_ISSUER, email: EMAIL, email_verified: true, preferred_username: undefined, ...claims });
}

/** google() against the fake's endpoints, with Google's issuer forms and every other rule. */
function googleForFake(options?: unknown): Provider {
  return googleAt("google", endpoints, options);
}

/** A world listing the provider, with the fake's credentials under the GOOGLE names and none under acme's. */
async function world(provider: Provider = googleForFake()) {
  return createOidcWorld(fake, [provider], {}, {
    EVO_AUTH_ACME_CLIENT_ID: undefined,
    EVO_AUTH_ACME_CLIENT_SECRET: undefined,
    EVO_AUTH_GOOGLE_CLIENT_ID: fake.clientId,
    EVO_AUTH_GOOGLE_CLIENT_SECRET: fake.clientSecret,
  } as never);
}

type World = Awaited<ReturnType<typeof world>>;

const signedIn = (w: World): boolean => w.adapter.dump("sessions").length === 1;

function thrownBy(run: () => unknown): TypeError {
  try {
    run();
  } catch (error) {
    if (error instanceof TypeError) return error;
    throw error;
  }
  throw new Error("expected a TypeError");
}

describe("google()", () => {
  it("is oidc() with Google's issuer and the endpoints of its discovery document, id google, label Google, no user-info endpoint", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const provider = google();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(provider.kind).toBe("oidc");
    expect(provider.id).toBe("google");
    expect(provider.label).toBe("Google");
    expect(oidcSettingsOf(provider)).toEqual({
      issuer: "https://accounts.google.com",
      authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenEndpoint: "https://oauth2.googleapis.com/token",
      jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
      userinfoEndpoint: null,
      tokenAuth: "basic",
    });
    expect(provider.endpoints).toEqual([GOOGLE_ISSUER, GOOGLE_ENDPOINTS.authorizationEndpoint, GOOGLE_ENDPOINTS.tokenEndpoint, GOOGLE_ENDPOINTS.jwksUri]);
    expect(Object.isFrozen(provider)).toBe(true);
  });

  it("asks for openid, profile and email with PKCE S256 and the nonce, and sends prompt=select_account and no hd or max_age for a sign-in", () => {
    const url = new URL(google().authorizationUrl(authorizeInput));
    expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("openid profile email");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("nonce")).toBe("nonce");
    expect(url.searchParams.getAll("prompt")).toEqual(["select_account"]);
    for (const name of ["hd", "max_age"]) expect(url.searchParams.has(name), name).toBe(false);
    for (const options of [{}, { selectAccount: true }, { hostedDomain: "example.com" }]) {
      expect(new URL(google(options).authorizationUrl(authorizeInput)).searchParams.getAll("prompt"), JSON.stringify(options)).toEqual(["select_account"]);
    }
  });

  it("with selectAccount: false, sends no prompt for a sign-in and prompt=select_account alone for a reverification", () => {
    const quiet = google({ selectAccount: false });
    const url = new URL(quiet.authorizationUrl(authorizeInput));
    for (const name of ["hd", "prompt", "max_age"]) expect(url.searchParams.has(name), name).toBe(false);
    const again = new URL(quiet.authorizationUrl({ ...authorizeInput, reauthenticate: true }));
    expect(again.searchParams.getAll("prompt")).toEqual(["select_account"]);
    expect(again.searchParams.has("max_age")).toBe(false);
    for (const bad of ["false", 0, null]) {
      expect(thrownBy(() => google({ selectAccount: bad } as never)).message).toBe("google(): selectAccount must be true or false");
    }
  });

  it("refuses an option it does not take and a hostedDomain that is not a lower-case domain name, naming the option and never the value", () => {
    expect(thrownBy(() => google({ issuer: "https://elsewhere.example" } as never)).message).toBe("google(): options has issuer, which is not an option");
    for (const bad of ["", "Example.com", "example", "*", "example.com.", "ex ample.com", 7, null]) {
      // The exact message is the whole refusal: it holds no part of the value.
      expect(thrownBy(() => google({ hostedDomain: bad } as never)).message).toBe("google(): hostedDomain must be a domain name in lower case, such as example.com");
    }
    expect(google({ hostedDomain: "example.com" }).id).toBe("google");
    expect(google({}).id).toBe("google");
  });
});

describe("a Google sign-in through the handler", () => {
  for (const iss of ["https://accounts.google.com", "accounts.google.com"]) {
    it(`signs in with iss ${iss}, the login taken from the email, the secret sent by client_secret_basic`, async () => {
      googleClaims({ iss });
      const w = await world();
      const trip = await roundTrip(w, "", "google");
      expect(isOauthFailedRefusal(trip.callback)).toBe(false);
      expect(trip.callback.status).toBe(303);
      expect(signedIn(w)).toBe(true);
      expect(w.adapter.dump("accounts")).toEqual([
        expect.objectContaining({ provider: "google", providerUserId: "104729000000000000001", login: EMAIL }),
      ]);
      expect(w.adapter.dump("users")).toEqual([expect.objectContaining({ displayName: "Ada Lovelace", avatarUrl: "https://lh3.example/ada.png" })]);
      expect(fake.clientAuths.at(-1)).toBe("basic");
    });
  }

  for (const iss of ["https://accounts.google.com/", "http://accounts.google.com", "https://accounts.google.com.example", "ACCOUNTS.GOOGLE.COM"]) {
    it(`refuses iss ${iss} as oauth_failed with no session`, async () => {
      googleClaims({ iss });
      const w = await world();
      expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(true);
      expect(signedIn(w)).toBe(false);
    });
  }

  it("refuses the fake's own issuer, which oidc() configured for the fake would take", async () => {
    googleClaims({ iss: urls.issuer });
    const w = await world();
    expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(true);
  });

  for (const fault of ["bad_signature", "wrong_aud", "wrong_nonce", "expired", "alg_none"] as const satisfies readonly IdTokenFault[]) {
    it(`still runs oidc()'s id_token checks: ${fault} is oauth_failed`, async () => {
      fake.nextIdToken(fault);
      const w = await world();
      expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(true);
      expect(signedIn(w)).toBe(false);
    });
  }
});

describe("a Google reverification", () => {
  it("sends prompt=select_account and neither prompt=login nor max_age, and passes without auth_time", async () => {
    const w = await world();
    const first = await roundTrip(w, "", "google");
    expect(isOauthFailedRefusal(first.callback)).toBe(false);
    sharedClock.advance(60 * SECOND);
    fake.nextIdToken("missing_auth_time");
    const again = await roundTrip(w, "?intent=reverify&redirect=%2Faccount", "google");
    expect(again.sealed?.intent).toBe("reverify");
    expect(again.authorizeUrl.searchParams.getAll("prompt")).toEqual(["select_account"]);
    expect(again.authorizeUrl.searchParams.has("max_age")).toBe(false);
    expect(fake.authorizeRequests.at(-1)?.prompt).toBe("select_account");
    expect(fake.authorizeRequests.at(-1)?.maxAge).toBeNull();
    expect(isOauthFailedRefusal(again.callback)).toBe(false);
    expect(w.adapter.dump("sessions")[0]?.lastVerifiedAt).toBe(clockMs());
  });
});

describe("google({ hostedDomain })", () => {
  const hosted = () => googleForFake({ hostedDomain: "example.com" });

  it("sends hd on the authorize request, for a sign-in and a reverification", async () => {
    expect(new URL(google({ hostedDomain: "example.com" }).authorizationUrl(authorizeInput)).searchParams.get("hd")).toBe("example.com");
    googleClaims({ hd: "example.com" });
    const w = await world(hosted());
    const trip = await roundTrip(w, "", "google");
    expect(trip.authorizeUrl.searchParams.getAll("hd")).toEqual(["example.com"]);
    sharedClock.advance(60 * SECOND);
    const again = await roundTrip(w, "?intent=reverify&redirect=%2Faccount", "google");
    expect(again.authorizeUrl.searchParams.getAll("hd")).toEqual(["example.com"]);
    expect(again.authorizeUrl.searchParams.getAll("prompt")).toEqual(["select_account"]);
  });

  it("signs in an id_token whose hd claim is exactly the domain", async () => {
    googleClaims({ hd: "example.com" });
    const w = await world(hosted());
    expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(false);
    expect(signedIn(w)).toBe(true);
  });

  const refused: readonly [string, Readonly<Record<string, unknown>>][] = [
    ["another hd", { hd: "example.org" }],
    ["a subdomain's hd", { hd: "eu.example.com" }],
    ["an hd in another case", { hd: "Example.com" }],
    ["an hd that is not text", { hd: ["example.com"] }],
    ["no hd, with an email at the domain", { hd: undefined, email: "ada@example.com" }],
    ["another hd, with an email at the domain", { hd: "example.org", email: "ada@example.com" }],
  ];
  for (const [what, claims] of refused) {
    it(`refuses ${what} as oauth_failed with no session`, async () => {
      googleClaims(claims);
      const w = await world(hosted());
      expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(true);
      expect(signedIn(w)).toBe(false);
    });
  }

  it("without hostedDomain, checks no hd claim", async () => {
    googleClaims({ hd: "example.org" });
    const w = await world();
    expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(false);
  });
});

describe("only google() reaches its rules", () => {
  const googleLike = () => ({ id: "google", label: "Google", issuer: urls.issuer, ...endpoints });

  it("oidc() refuses each rule as an option, and google()'s own object spread into its options", () => {
    for (const option of ["otherIssuers", "reauthenticate", "hostedDomain", "rules"]) {
      expect(thrownBy(() => oidc({ ...googleLike(), [option]: "x" } as never)).message).toBe(`oidc(): options has ${option}, which is not an option`);
    }
    expect(() => oidc({ ...google() } as never)).toThrow(TypeError);
    expect(() => oidc({ ...googleLike(), issuer: "accounts.google.com" })).toThrow("oidc(): issuer must be an absolute https URL");
  });

  it("an oidc() provider with Google's issuer refuses iss accounts.google.com and sends prompt=login and max_age=0", async () => {
    const plain = oidc({ ...googleLike(), issuer: GOOGLE_ISSUER, profile: { login: "email" } });
    const reverify = new URL(plain.authorizationUrl({ ...authorizeInput, reauthenticate: true })).searchParams;
    expect(reverify.get("prompt")).toBe("login");
    expect(reverify.get("max_age")).toBe("0");
    googleClaims({ iss: GOOGLE_ISSUER });
    const w = await world(plain);
    expect(isOauthFailedRefusal((await roundTrip(w, "", "google")).callback)).toBe(false);
    googleClaims({ iss: "accounts.google.com" });
    const w2 = await world(plain);
    expect(isOauthFailedRefusal((await roundTrip(w2, "", "google")).callback)).toBe(true);
  });

  it("an oidc() provider with Google's issuer checks no hd claim and sends no hd", async () => {
    const plain = oidc({ ...googleLike(), issuer: GOOGLE_ISSUER });
    expect(new URL(plain.authorizationUrl(authorizeInput)).searchParams.has("hd")).toBe(false);
  });

  it("a copy of google() with other endpoints listed still sends the browser and the code only to Google", async () => {
    const copy = { ...google(), endpoints: [urls.issuer, ...Object.values(endpoints)] };
    const reverify = new URL(copy.authorizationUrl({ ...authorizeInput, reauthenticate: true }));
    expect(`${reverify.origin}${reverify.pathname}`).toBe(GOOGLE_ENDPOINTS.authorizationEndpoint);
    expect(reverify.searchParams.get("prompt")).toBe("select_account");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 400 }));
    try {
      const result = await copy.exchangeCode({
        code: "code",
        codeVerifier: "verifier",
        redirectUri: authorizeInput.redirectUri,
        credentials: { clientId: "client", clientSecret: crypto.randomUUID() },
      });
      expect(result.ok).toBe(false);
      expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([GOOGLE_ENDPOINTS.tokenEndpoint]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

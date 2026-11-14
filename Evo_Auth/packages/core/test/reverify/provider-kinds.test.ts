// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0097 ARC-0040 ARC-0041 ARC-0042 TST-0084
// TST-0084: a reverification through each provider kind sends that kind's prompt (github() select_account, oidc()
// prompt=login and max_age=0, oauth2() none); an oidc() reverification with an auth_time before the start minus the
// skew is refused with oauth_failed and lastVerifiedAt unchanged, while one at the edge, one after the start and one
// without auth_time succeed and stamp lastVerifiedAt; an attempt sealed without a nonce gets the generic refusal; and
// the sealed attempt with the nonce and a 300-character redirect stays under the 4,096-byte cookie limit, its size
// recorded. Each flow runs through createAuth's handler, the in-memory adapter and the fakes on loopback.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { deriveOAuthFlowKey, newCodeVerifier, newSessionId, newState } from "../../src/crypto/index.js";
import { seal } from "../../src/crypto/seal.js";
import { FLOW_LIFETIME_SECONDS, openFlow, sealFlow } from "../../src/oauth/flow-cookie.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import type { Provider } from "../../src/providers/types.js";
import { DEFAULT_CLOCK_START, githubForTesting } from "../../src/testing/index.js";
import { type FakeGithub, type FakeGithubUrls, createFakeGithub } from "../../test-support/fake-github.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import {
  PROVIDER_ID,
  PUBLIC_URL,
  type OidcWorld,
  clockMs,
  createOidcWorld,
  isOauthFailedRefusal,
  oidcForFake,
  roundTrip,
  sharedClock,
} from "../providers/oidc-support.js";

const SECOND = 1000;
let oidcFake: FakeOidc;
let oidcUrls: FakeOidcUrls;
let githubFake: FakeGithub;
let githubUrls: FakeGithubUrls;

beforeAll(async () => {
  oidcFake = createFakeOidc({ clock: clockMs });
  oidcUrls = await oidcFake.start();
  githubFake = createFakeGithub();
  githubUrls = await githubFake.start();
});
afterAll(async () => {
  await oidcFake.stop();
  await githubFake.stop();
});
beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
  oidcFake.setIdTokenClaims({});
});

/** The kinds, each with its world and the parameters its reverification authorize URL must carry. */
const KINDS: readonly {
  readonly name: string;
  readonly providerId: string;
  readonly world: () => Promise<OidcWorld>;
  readonly prompt: Readonly<Record<string, string>>;
}[] = [
  {
    name: "github()",
    providerId: "github",
    // selectAccount: false, so the sign-in sends no prompt and the reverification's is the one compared; the default
    // that asks on every sign-in is held by test/providers/github.test.ts.
    world: () =>
      createOidcWorld(oidcFake, [githubForTesting({ loginBase: githubUrls.loginBase, apiBase: githubUrls.apiBase, selectAccount: false })], {}, {
        EVO_AUTH_GITHUB_CLIENT_ID: githubFake.clientId,
        EVO_AUTH_GITHUB_CLIENT_SECRET: githubFake.clientSecret,
      }),
    prompt: { prompt: "select_account" },
  },
  {
    name: "oidc()",
    providerId: PROVIDER_ID,
    world: () => createOidcWorld(oidcFake, [oidcForFake(oidcUrls)]),
    prompt: { prompt: "login", max_age: "0" },
  },
  {
    name: "oauth2()",
    providerId: PROVIDER_ID,
    world: () =>
      createOidcWorld(
        githubFake,
        [
          oauth2({
            id: PROVIDER_ID,
            label: "Acme",
            authorizationEndpoint: `${githubUrls.loginBase}/login/oauth/authorize`,
            tokenEndpoint: `${githubUrls.loginBase}/login/oauth/access_token`,
            userinfoEndpoint: `${githubUrls.apiBase}/user`,
            profile: { providerUserId: "id", login: "login", name: "name" },
          }) as Provider,
        ],
      ),
    prompt: {},
  },
];

/** The authorize URL's parameters other than those that change on every attempt. */
function stable(url: URL): Record<string, string> {
  const params = Object.fromEntries(url.searchParams);
  for (const name of ["state", "code_challenge", "nonce"]) delete params[name];
  return params;
}

describe("each provider kind sends its own reauthentication prompt", () => {
  for (const kind of KINDS) {
    it(`${kind.name}: ${Object.keys(kind.prompt).length === 0 ? "no prompt" : Object.entries(kind.prompt).map(([n, v]) => `${n}=${v}`).join(" and ")}`, async () => {
      const w = await kind.world();
      const signedIn = await roundTrip(w, "", kind.providerId);
      expect(isOauthFailedRefusal(signedIn.callback)).toBe(false);
      sharedClock.advance(60 * SECOND);
      const again = await roundTrip(w, "?intent=reverify&redirect=%2Faccount", kind.providerId);
      expect(isOauthFailedRefusal(again.callback)).toBe(false);
      expect(again.sealed?.intent).toBe("reverify");
      expect(stable(again.authorizeUrl)).toEqual({ ...stable(signedIn.authorizeUrl), ...kind.prompt });
      for (const name of ["prompt", "max_age"]) {
        expect(signedIn.authorizeUrl.searchParams.has(name)).toBe(false);
        expect(again.authorizeUrl.searchParams.get(name)).toBe(kind.prompt[name] ?? null);
      }
      expect(w.adapter.dump("sessions")[0]?.lastVerifiedAt).toBe(clockMs());
    });
  }
});

describe("an oidc() reverification checks auth_time against the start minus the skew", () => {
  /** Signs in, moves the clock on, then reverifies with the id_token's auth_time set by `authTime(start)`. */
  async function reverifyWith(authTime: (startSeconds: number) => number | "absent") {
    const w = await createOidcWorld(oidcFake, [oidcForFake(oidcUrls)]);
    expect(isOauthFailedRefusal((await roundTrip(w)).callback)).toBe(false);
    sharedClock.advance(120 * SECOND);
    const startSeconds = Math.floor(clockMs() / 1000);
    const value = authTime(startSeconds);
    if (value === "absent") oidcFake.nextIdToken("missing_auth_time");
    else oidcFake.setIdTokenClaims({ auth_time: value });
    const before = structuredClone(w.adapter.dump("sessions"));
    const trip = await roundTrip(w, "?intent=reverify&redirect=%2Faccount");
    // The sealed start time the callback passes is the sealed exp minus the attempt's lifetime.
    expect((trip.sealed?.exp ?? 0) - FLOW_LIFETIME_SECONDS).toBe(startSeconds);
    return { w, trip, before, skew: w.config.clockSkewSeconds };
  }

  it("refuses an auth_time before the start minus the skew, leaving the session and lastVerifiedAt unchanged", async () => {
    const { w, trip, before } = await reverifyWith((start) => start - 5 - 1);
    expect(isOauthFailedRefusal(trip.callback)).toBe(true);
    expect(trip.setCookie).toHaveLength(1);
    expect(trip.setCookie[0]?.startsWith(`${w.cookieNames.oauth}=;`)).toBe(true);
    expect(trip.setCookie[0]).toMatch(/; Max-Age=0(;|$)/);
    expect(w.adapter.dump("sessions")).toEqual(before);
    expect(w.adapter.dump("sessions")[0]?.lastVerifiedAt).toBeUndefined();
  });

  const accepted: readonly [string, (start: number) => number | "absent"][] = [
    ["accepts an auth_time exactly at the start minus the skew", (start) => start - 5],
    ["accepts an auth_time after the start", (start) => start + 1],
    ["accepts an id_token without auth_time, which proves control of the provider session only", () => "absent"],
  ];
  for (const [name, authTime] of accepted) {
    it(`${name}, stamping lastVerifiedAt`, async () => {
      const { w, trip, skew } = await reverifyWith(authTime);
      expect(skew).toBe(5);
      expect(isOauthFailedRefusal(trip.callback)).toBe(false);
      expect(trip.callback.status).toBe(303);
      const [session] = w.adapter.dump("sessions");
      expect(session?.lastVerifiedAt).toBe(clockMs());
    });
  }

  it("ignores auth_time on a plain sign-in, however old", async () => {
    oidcFake.setIdTokenClaims({ auth_time: 1 });
    const w = await createOidcWorld(oidcFake, [oidcForFake(oidcUrls)]);
    expect(isOauthFailedRefusal((await roundTrip(w)).callback)).toBe(false);
  });
});

describe("the nonce in the sealed attempt", () => {
  it("an attempt sealed without a nonce gets the generic refusal, from openFlow and from the callback", async () => {
    const w = await createOidcWorld(oidcFake, [oidcForFake(oidcUrls)]);
    const key = await deriveOAuthFlowKey(w.secrets.masterSecret());
    const state = newState();
    const exp = Math.floor(clockMs() / 1000) + FLOW_LIFETIME_SECONDS;
    // The attempt as a version without the nonce sealed it: the seven members, under the same key and cookie name.
    const payload = JSON.stringify({ state, codeVerifier: newCodeVerifier(), provider: PROVIDER_ID, redirect: "/", intent: "signin", sessionId: null, exp });
    const value = `${exp}.${await seal(key, w.cookieNames.oauth, payload)}`;

    const opened = await openFlow({ key, cookieName: w.cookieNames.oauth, nowMs: clockMs() }, value, state);
    expect(opened.ok).toBe(false);
    expect(!opened.ok && opened.error.code).toBe("oauth_failed");

    w.jar.set(w.cookieNames.oauth, value);
    const tokenRequests = oidcFake.clientAuths.length;
    const response = await w.send(`${PUBLIC_URL}/${PROVIDER_ID}/callback?code=c&state=${state}`);
    expect(isOauthFailedRefusal(response)).toBe(true);
    expect(response.headers.getSetCookie()).toHaveLength(1);
    expect(w.jar.has(w.cookieNames.oauth)).toBe(false);
    expect(oidcFake.clientAuths.length).toBe(tokenRequests);
    expect(w.adapter.dump("sessions")).toEqual([]);
  });

  it("the sealed attempt with the nonce and a 300-character redirect stays under 4,096 bytes", async () => {
    const w = await createOidcWorld(oidcFake, [oidcForFake(oidcUrls)]);
    const key = await deriveOAuthFlowKey(w.secrets.masterSecret());
    const redirect = `/${"a".repeat(299)}`;
    expect(redirect).toHaveLength(300);
    const ctx = { key, cookieName: w.cookieNames.oauth, nowMs: clockMs() };
    const value = await sealFlow(ctx, {
      state: newState(),
      codeVerifier: newCodeVerifier(),
      nonce: newState(),
      provider: PROVIDER_ID,
      redirect,
      intent: "reverify",
      sessionId: newSessionId(),
    });
    const bytes = new TextEncoder().encode(`${w.cookieNames.oauth}${value}`).length;
    console.info(`TST-0084 size: the attempt with the nonce and a 300-character redirect seals to ${value.length} characters; name plus value ${bytes} bytes`);
    expect(bytes).toBeLessThan(4096);

    // The same through the start route: the oauth cookie it sets for a reverification with that redirect.
    expect(isOauthFailedRefusal((await roundTrip(w)).callback)).toBe(false);
    const started = await w.send(`${PUBLIC_URL}/${PROVIDER_ID}/start?intent=reverify&redirect=${encodeURIComponent(redirect)}`);
    expect(started.status).toBe(302);
    const sealed = w.jar.get(w.cookieNames.oauth) ?? "";
    const routeBytes = new TextEncoder().encode(`${w.cookieNames.oauth}${sealed}`).length;
    console.info(`TST-0084 size: the start route's oauth cookie for that reverification is ${routeBytes} bytes, name plus value`);
    expect(routeBytes).toBeLessThan(4096);
    const opened = await w.sealedAttempt(new URL(started.headers.get("location") as string).searchParams.get("state") ?? "");
    expect(opened?.redirect).toBe(redirect);
    expect(opened?.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 ARC-0040 ARC-0049 TST-0082
// TST-0082 and TST-0083, the conformance half: the provider conformance suite run for every factory against its fake.
// github() and oauth2() run against the fake GitHub, oauth2() once with each client authentication method, and oidc()
// against the fake OIDC provider. TST-0102: the evoHub() preset runs against the fake OIDC provider set to tokenAuth
// none, in the hub's layout and signing with ES256, its client id the conformance redirect's origin. A factory joins
// by adding one entry to ENTRIES.

import { oauth2 } from "../../src/providers/oauth2.js";
import { evoHub, oidc } from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import { githubForTesting } from "../../src/testing/index.js";
import { REDIRECT_TARGET_PATH, createFakeGithub, type FakeGithubUrls } from "../../test-support/fake-github.js";
import { FAKE_OIDC_REDIRECT_TARGET_PATH, FAKE_OIDC_TOKEN_PATH, createFakeOidc } from "../../test-support/fake-oidc.js";
import { type ConformanceEntry, type ConformanceHarness, runProviderConformance } from "./conformance.js";

/** A harness over a fresh fake GitHub, with the provider make() points at it. */
async function fakeGithubHarness(make: (urls: FakeGithubUrls) => Provider): Promise<ConformanceHarness> {
  const fake = createFakeGithub();
  const urls = await fake.start();
  return {
    provider: make(urls),
    credentials: { clientId: fake.clientId, clientSecret: fake.clientSecret },
    tokenPath: "/login/oauth/access_token",
    redirectTargetPath: REDIRECT_TARGET_PATH,
    expectedProfile: { providerUserId: "4242", login: "ada", name: "Ada Lovelace" },
    clientAuths: () => fake.tokenRequests.map((request) => request.clientAuth),
    requestPaths: () => fake.requests.map((request) => request.path),
    failNextToken: (kind) => fake.failNext("token", kind),
    failNextProfile: (kind) => fake.failNext("user", kind),
    stop: () => fake.stop(),
  };
}

/** oauth2() configured for the fake GitHub's three endpoints and GitHub's user fields. */
const oauth2ForFake = (tokenAuth: "client_secret_basic" | "client_secret_post") => (urls: FakeGithubUrls): Provider =>
  oauth2({
    id: "acme",
    label: "Acme",
    authorizationEndpoint: `${urls.loginBase}/login/oauth/authorize`,
    tokenEndpoint: `${urls.loginBase}/login/oauth/access_token`,
    userinfoEndpoint: `${urls.apiBase}/user`,
    tokenAuth,
    profile: { providerUserId: "id", login: "login", name: "name", avatarUrl: "avatar_url" },
  });

/** A harness over a fresh fake OIDC provider, with oidc() pointed at its issuer and endpoints. */
async function fakeOidcHarness(): Promise<ConformanceHarness> {
  const fake = createFakeOidc({ user: { sub: "oidc-4242", preferred_username: "ada", name: "Ada Lovelace", picture: null } });
  const urls = await fake.start();
  return {
    provider: oidc({
      id: "acme",
      label: "Acme ID",
      issuer: urls.issuer,
      authorizationEndpoint: urls.authorizationEndpoint,
      tokenEndpoint: urls.tokenEndpoint,
      jwksUri: urls.jwksUri,
      userinfoEndpoint: urls.userinfoEndpoint,
    }),
    credentials: { clientId: fake.clientId, clientSecret: fake.clientSecret },
    tokenPath: FAKE_OIDC_TOKEN_PATH,
    redirectTargetPath: FAKE_OIDC_REDIRECT_TARGET_PATH,
    expectedProfile: { providerUserId: "oidc-4242", login: "ada", name: "Ada Lovelace" },
    clientAuths: () => fake.clientAuths,
    requestPaths: () => fake.requests.map((request) => request.path),
    failNextToken: (kind) => fake.failNext("token", kind),
    failNextProfile: (kind) => fake.failNext("userinfo", kind),
    stop: () => fake.stop(),
  };
}

/** The origin of the suite's redirect_uri, which is the hub preset's client id. */
const CONFORMANCE_ORIGIN = "http://127.0.0.1:9";

/**
 * A harness over a fresh fake OIDC provider in the hub's layout with a public client, and evoHub() pointed at it. The
 * preset has no user-info endpoint, so its one profile request is the JWKS: the profile failures map onto it.
 */
async function fakeHubHarness(): Promise<ConformanceHarness> {
  const fake = createFakeOidc({
    tokenAuth: "none",
    clientId: CONFORMANCE_ORIGIN,
    alg: "ES256",
    user: { sub: "hub-user-4242", preferred_username: "ada", name: "Ada Lovelace", picture: null },
  });
  const urls = await fake.start();
  const profileFailure = { unauthorized: "server_error", server_error: "server_error", no_id: "not_json", redirect: "redirect", hang: "hang" } as const;
  return {
    provider: evoHub({ url: urls.issuer }),
    credentials: { clientId: CONFORMANCE_ORIGIN },
    tokenPath: new URL(urls.tokenEndpoint).pathname,
    redirectTargetPath: FAKE_OIDC_REDIRECT_TARGET_PATH,
    expectedProfile: { providerUserId: "hub-user-4242", login: "ada", name: "Ada Lovelace" },
    clientAuths: () => fake.clientAuths,
    requestPaths: () => fake.requests.map((request) => request.path),
    failNextToken: (kind) => fake.failNext("token", kind),
    failNextProfile: (kind) => fake.failNext("jwks", profileFailure[kind]),
    stop: () => fake.stop(),
  };
}

const ENTRIES: readonly ConformanceEntry[] = [
  {
    // With selectAccount: false, so the reverification's prompt is the only one; github.test.ts holds the default.
    name: "github()",
    clientAuth: "post",
    reauthenticateParams: { prompt: "select_account" },
    sendsNonce: false,
    profileRequests: 1,
    start: () => fakeGithubHarness((urls) => githubForTesting({ loginBase: urls.loginBase, apiBase: urls.apiBase, selectAccount: false })),
  },
  {
    name: "oauth2() with client_secret_basic",
    clientAuth: "basic",
    reauthenticateParams: {},
    sendsNonce: false,
    profileRequests: 1,
    start: () => fakeGithubHarness(oauth2ForFake("client_secret_basic")),
  },
  {
    name: "oauth2() with client_secret_post",
    clientAuth: "post",
    reauthenticateParams: {},
    sendsNonce: false,
    profileRequests: 1,
    start: () => fakeGithubHarness(oauth2ForFake("client_secret_post")),
  },
  {
    name: "oidc()",
    clientAuth: "basic",
    reauthenticateParams: { prompt: "login", max_age: "0" },
    sendsNonce: true,
    profileRequests: 2,
    start: fakeOidcHarness,
  },
  {
    name: "evoHub()",
    clientAuth: "none",
    reauthenticateParams: { prompt: "login", max_age: "0" },
    sendsNonce: true,
    profileRequests: 1,
    start: fakeHubHarness,
  },
];

for (const entry of ENTRIES) runProviderConformance(entry);

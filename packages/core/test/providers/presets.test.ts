// TST-0172: the six OpenID Connect presets of IMP-0106 (review 15 section 3, section 5 point 2 and c), each signing in
// through createAuth's handler and the in-memory adapter against the fake OIDC provider set to that service's quirk:
// GitLab's paths under a self-managed issuer; Slack's and LinkedIn's profile in the user-info answer only; Twitch's
// post-only token endpoint and its claims parameter; Microsoft's per-tenant issuer and tenant rule; Apple's form_post,
// its name sent once, and its client secret signed per exchange, which the fake verifies. Each maps the profile as
// ruled and finds the account by (provider, sub) only: a new sub with the same email is a new user. Keys and client
// credentials are generated per run, and the Apple key is a P-256 key made here, never a real one.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config/index.js";
import { createAuth } from "../../src/create-auth.js";
import { importVerifyKey, verifyEs256 } from "../../src/crypto/ecdsa.js";
import { base64urlDecode, utf8 } from "../../src/crypto/encoding.js";
import { APPLE_ISSUER, apple, appleAt } from "../../src/providers/apple.js";
import { GITLAB_ISSUER, gitlab } from "../../src/providers/gitlab.js";
import { GITLAB_ICON, LINKEDIN_ICON, SLACK_ICON } from "../../src/providers/logos.js";
import { LINKEDIN_ENDPOINTS, LINKEDIN_ISSUER, LINKEDIN_TOKEN_AUTH_PAGE, linkedin, linkedinAt } from "../../src/providers/linkedin.js";
import { MICROSOFT_CONSUMERS_TENANT, microsoft, microsoftAt } from "../../src/providers/microsoft.js";
import { oidc, oidcSettingsOf } from "../../src/providers/oidc.js";
import { SLACK_ENDPOINTS, SLACK_ISSUER, slack, slackAt } from "../../src/providers/slack.js";
import { TWITCH_CLAIMS, TWITCH_ENDPOINTS, TWITCH_ISSUER, twitch, twitchAt } from "../../src/providers/twitch.js";
import type { Provider } from "../../src/providers/types.js";
import { SecretsError, fromEnv } from "../../src/secrets/index.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { createTestConfig } from "../../test-support/test-config.js";
import { PUBLIC_URL, clockMs, createOidcWorld, isOauthFailedRefusal, readFormPostPage, roundTrip, sharedClock } from "./oidc-support.js";

beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
});

type World = Awaited<ReturnType<typeof createOidcWorld>>;

const fromEnvAuth = (env: Readonly<Record<string, string>>) => fromEnv(env, "auth");

/** A world listing the provider, with the given variables in place of acme's. */
function worldFor(fake: FakeOidc, provider: Provider, env: Readonly<Record<string, string>>): Promise<World> {
  return createOidcWorld(fake, [provider], {}, { EVO_AUTH_ACME_CLIENT_ID: undefined, EVO_AUTH_ACME_CLIENT_SECRET: undefined, ...env } as never);
}

/** The variables of a provider that reads the naming rule's two, with the fake's credentials. */
const namingRule = (id: string, fake: FakeOidc): Record<string, string> => ({
  [`EVO_AUTH_${id.toUpperCase()}_CLIENT_ID`]: fake.clientId,
  [`EVO_AUTH_${id.toUpperCase()}_CLIENT_SECRET`]: fake.clientSecret,
});

const endpointsOf = (urls: FakeOidcUrls) => ({ authorizationEndpoint: urls.authorizationEndpoint, tokenEndpoint: urls.tokenEndpoint, jwksUri: urls.jwksUri });

/** Whether a callback answer is a completed sign-in: a 303 back to the app with no error. */
function signedIn(response: Response): boolean {
  const location = response.headers.get("location");
  return response.status === 303 && location !== null && !new URL(location, PUBLIC_URL).searchParams.has("error");
}

/**
 * The account rule (ARC-0009): a second sign-in with the same sub and another email finds the same user; one with a new
 * sub and the first email makes a second user. `trip` signs in once in the world.
 */
async function expectAccountsBySubOnly(world: World, fake: FakeOidc, trip: () => Promise<void>, sub: string, setEmail: (email: string) => void): Promise<void> {
  setEmail("changed@example.com");
  await trip();
  expect(world.adapter.dump("users")).toHaveLength(1);
  fake.setUser({ sub: `${sub}-second` });
  setEmail("first@example.com");
  await trip();
  expect(world.adapter.dump("users")).toHaveLength(2);
  expect(world.adapter.dump("accounts").map((account) => account.providerUserId).sort()).toEqual([sub, `${sub}-second`].sort());
  fake.setUser({ sub });
}

describe("gitlab()", () => {
  const SUB = "4419231";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  const claims = (email: string) => fake.setIdTokenClaims({ email, email_verified: true });
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, layout: "gitlab", user: { sub: SUB, preferred_username: "ada", name: "Ada Lovelace", picture: "https://gitlab.example/uploads/ada.png" } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => claims("first@example.com"));

  it("has GitLab.com's issuer and the endpoints of its discovery document, id gitlab, label GitLab, and its tanuki as the icon", () => {
    const provider = gitlab();
    expect(provider).toMatchObject({ id: "gitlab", kind: "oidc", label: "GitLab" });
    expect(provider.icon).toBe(GITLAB_ICON);
    expect(oidcSettingsOf(provider)).toEqual({
      issuer: GITLAB_ISSUER,
      authorizationEndpoint: "https://gitlab.com/oauth/authorize",
      tokenEndpoint: "https://gitlab.com/oauth/token",
      jwksUri: "https://gitlab.com/oauth/discovery/keys",
      userinfoEndpoint: null,
      tokenAuth: "basic",
    });
  });

  it("signs in against a self-managed GitLab named by its issuer and maps the profile from the id_token", async () => {
    const world = await worldFor(fake, gitlab({ issuer: urls.issuer }), namingRule("gitlab", fake));
    const trip = await roundTrip(world, "", "gitlab");
    expect(signedIn(trip.callback)).toBe(true);
    expect(trip.authorizeUrl.origin + trip.authorizeUrl.pathname).toBe(`${urls.issuer}/oauth/authorize`);
    expect(trip.authorizeUrl.searchParams.get("scope")).toBe("openid profile email");
    expect(fake.clientAuths.at(-1)).toBe("basic");
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ provider: "gitlab", providerUserId: SUB, login: "ada", email: "first@example.com", emailVerified: true });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Ada Lovelace", avatarUrl: "https://gitlab.example/uploads/ada.png" });
    await expectAccountsBySubOnly(world, fake, async () => void (await roundTrip(world, "", "gitlab")), SUB, claims);
  });

  it("refuses an issuer that is not an address, ends with a slash, or an option it does not take", () => {
    expect(() => gitlab({ issuer: "gitlab.example.com" })).toThrow("gitlab(): issuer must be an absolute https URL");
    expect(() => gitlab({ issuer: "https://gitlab.example.com/" })).toThrow("gitlab(): issuer must not end with a slash");
    expect(() => gitlab({ tenant: "x" } as never)).toThrow("gitlab(): options has tenant, which is not an option");
  });
});

describe("slack()", () => {
  const SUB = "U0R7JM";
  const PICTURE = "https://avatars.slack-edge.example/U0R7JM_192.png";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  // Slack's id_token has the email and name but no picture or username; the user-info answer adds the picture.
  const claims = (email: string) => {
    fake.setIdTokenClaims({ iss: SLACK_ISSUER, preferred_username: undefined, email, email_verified: true, "https://slack.com/team_id": "T0R7GR" });
    fake.setUserinfoClaims({ preferred_username: undefined, picture: PICTURE, email, email_verified: true, "https://slack.com/team_id": "T0R7GR" });
  };
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, user: { sub: SUB, name: "Grace Hopper", picture: null } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => claims("first@example.com"));

  const forFake = (): Provider => slackAt("slack", { ...endpointsOf(urls), userinfoEndpoint: urls.userinfoEndpoint });

  it("has Slack's issuer and the endpoints of its discovery document, with its user-info endpoint, and its mark as the icon", () => {
    const provider = slack();
    expect(provider).toMatchObject({ id: "slack", kind: "oidc", label: "Slack" });
    expect(provider.icon).toBe(SLACK_ICON);
    expect(oidcSettingsOf(provider)).toEqual({ issuer: SLACK_ISSUER, ...SLACK_ENDPOINTS, tokenAuth: "basic" });
  });

  it("signs in, takes the picture from the user-info answer and the email as the login", async () => {
    const world = await worldFor(fake, forFake(), namingRule("slack", fake));
    const trip = await roundTrip(world, "", "slack");
    expect(signedIn(trip.callback)).toBe(true);
    expect(fake.requests.some((each) => each.path === new URL(urls.userinfoEndpoint).pathname)).toBe(true);
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ provider: "slack", providerUserId: SUB, login: "first@example.com", emailVerified: true });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper", avatarUrl: PICTURE });
    await expectAccountsBySubOnly(world, fake, async () => void (await roundTrip(world, "", "slack")), SUB, claims);
  });
});

describe("twitch()", () => {
  const SUB = "713936733";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  // Twitch has no name claim: preferred_username is the display name, and the claims parameter brings it.
  const claims = (email: string) =>
    fake.setIdTokenClaims({ iss: TWITCH_ISSUER, name: undefined, preferred_username: "GraceTheGamer", email, email_verified: true, azp: fake.clientId });
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, clientAuthMethod: "post", user: { sub: SUB, picture: "https://static-cdn.jtvnw.example/grace-300x300.png" } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => claims("first@example.com"));

  it("has Twitch's issuer, the endpoints of its discovery document, client_secret_post and the Glitch", () => {
    const provider = twitch();
    expect(provider).toMatchObject({ id: "twitch", kind: "oidc", label: "Twitch" });
    expect(provider.icon).toBeDefined();
    expect(oidcSettingsOf(provider)).toEqual({ issuer: TWITCH_ISSUER, ...TWITCH_ENDPOINTS, userinfoEndpoint: null, tokenAuth: "post" });
  });

  it("posts its secret, asks for the profile claims by the claims parameter, and maps preferred_username as login and name", async () => {
    const world = await worldFor(fake, twitchAt("twitch", endpointsOf(urls)), namingRule("twitch", fake));
    const trip = await roundTrip(world, "", "twitch");
    expect(signedIn(trip.callback)).toBe(true);
    expect(fake.clientAuths.at(-1)).toBe("post");
    expect(trip.authorizeUrl.searchParams.get("claims")).toBe(TWITCH_CLAIMS);
    expect(JSON.parse(TWITCH_CLAIMS)).toEqual({ id_token: { email: null, email_verified: null, picture: null, preferred_username: null } });
    expect(trip.authorizeUrl.searchParams.get("scope")).toBe("openid user:read:email");
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ provider: "twitch", providerUserId: SUB, login: "GraceTheGamer", emailVerified: true });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "GraceTheGamer", avatarUrl: "https://static-cdn.jtvnw.example/grace-300x300.png" });
    expect(JSON.stringify(world.logLines)).not.toContain(fake.clientSecret);
    await expectAccountsBySubOnly(world, fake, async () => void (await roundTrip(world, "", "twitch")), SUB, claims);
  });
});

describe("linkedin()", () => {
  const SUB = "782bbtaQ";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  // LinkedIn documents only the registered claims in its id_token; the profile is in the user-info answer.
  const claims = (email: string) => {
    fake.setIdTokenClaims({ iss: LINKEDIN_ISSUER, name: undefined, preferred_username: undefined });
    fake.setUserinfoClaims({ preferred_username: undefined, name: "John Doe", picture: "https://media.licdn.example/dms/image/john.jpg", email, email_verified: true });
  };
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, clientAuthMethod: "post", user: { sub: SUB } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => claims("first@example.com"));

  it("has LinkedIn's issuer, the endpoints of its discovery document, client_secret_post as LinkedIn documents, and its official mark", () => {
    const provider = linkedin();
    expect(provider).toMatchObject({ id: "linkedin", kind: "oidc", label: "LinkedIn" });
    expect(provider.icon).toBe(LINKEDIN_ICON);
    expect(oidcSettingsOf(provider)).toEqual({ issuer: LINKEDIN_ISSUER, ...LINKEDIN_ENDPOINTS, tokenAuth: "post", tokenAuthDocumentedAt: LINKEDIN_TOKEN_AUTH_PAGE });
  });

  it("posts its secret and maps the profile from the user-info answer, with the email as the login", async () => {
    const world = await worldFor(fake, linkedinAt("linkedin", { ...endpointsOf(urls), userinfoEndpoint: urls.userinfoEndpoint }), namingRule("linkedin", fake));
    const trip = await roundTrip(world, "", "linkedin");
    expect(signedIn(trip.callback)).toBe(true);
    expect(fake.clientAuths.at(-1)).toBe("post");
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ provider: "linkedin", providerUserId: SUB, login: "first@example.com", emailVerified: true });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "John Doe", avatarUrl: "https://media.licdn.example/dms/image/john.jpg" });
    await expectAccountsBySubOnly(world, fake, async () => void (await roundTrip(world, "", "linkedin")), SUB, claims);
  });
});

describe("microsoft()", () => {
  const SUB = "AAAAAAAAAAAAAAAAAAAAAIkzqFVrSaSaFHy782bbtaQ";
  const ORG = "72f988bf-86f1-41af-91ab-2d7cd011db47";
  const issuerOf = (tid: string) => `https://login.microsoftonline.com/${tid}/v2.0`;
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  /** The fake signs as Microsoft does: iss is the template with the token's tid, and the email comes unverified. */
  const tokenFor = (tid: string | undefined, email = "first@example.com", iss = tid === undefined ? issuerOf(ORG) : issuerOf(tid)) =>
    fake.setIdTokenClaims({ iss, tid, preferred_username: "ada@contoso.example", email, email_verified: true });
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, user: { sub: SUB, name: "Ada Lovelace" } });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => tokenFor(ORG));

  const forFake = (tenant?: string): Provider => microsoftAt("microsoft", () => endpointsOf(urls), tenant === undefined ? undefined : { tenant });
  const tripWith = async (provider: Provider) => {
    const world = await worldFor(fake, provider, namingRule("microsoft", fake));
    return { world, trip: await roundTrip(world, "", "microsoft") };
  };

  it("has the tenant's endpoints, its discovery address as the issuer, the issuer template and Microsoft's logo", () => {
    const provider = microsoft();
    expect(provider).toMatchObject({ id: "microsoft", kind: "oidc", label: "Microsoft" });
    expect(provider.icon).toBeDefined();
    expect(oidcSettingsOf(provider)).toEqual({
      issuer: "https://login.microsoftonline.com/common/v2.0",
      authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      jwksUri: "https://login.microsoftonline.com/common/discovery/v2.0/keys",
      userinfoEndpoint: null,
      tokenAuth: "basic",
      issuerTemplate: "https://login.microsoftonline.com/{tid}/v2.0",
    });
    expect(oidcSettingsOf(microsoft({ tenant: "consumers" }))?.jwksUri).toBe("https://login.microsoftonline.com/consumers/discovery/v2.0/keys");
    expect(oidcSettingsOf(microsoft({ tenant: ORG }))?.issuer).toBe(issuerOf(ORG));
  });

  it("signs in when iss is the template with the token's tid, and stores the email as not verified", async () => {
    const { world, trip } = await tripWith(forFake());
    expect(signedIn(trip.callback)).toBe(true);
    expect(world.adapter.dump("accounts")[0]).toMatchObject({
      provider: "microsoft",
      providerUserId: SUB,
      login: "ada@contoso.example",
      email: "first@example.com",
      emailVerified: false,
    });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Ada Lovelace" });
    await expectAccountsBySubOnly(world, fake, async () => void (await roundTrip(world, "", "microsoft")), SUB, (email) => tokenFor(ORG, email));
  });

  it("refuses an iss that is not the template with the token's tid, a tid that is not a tenant id, and a missing tid", async () => {
    for (const [tid, iss] of [
      [ORG, issuerOf(MICROSOFT_CONSUMERS_TENANT)],
      [ORG, "https://login.microsoftonline.com/common/v2.0"],
      ["contoso", issuerOf("contoso")],
      [ORG.toUpperCase(), issuerOf(ORG.toUpperCase())],
      [undefined, issuerOf(ORG)],
    ] as const) {
      tokenFor(tid, "first@example.com", iss);
      const { world, trip } = await tripWith(forFake());
      expect(isOauthFailedRefusal(trip.callback)).toBe(true);
      expect(world.adapter.dump("sessions")).toHaveLength(0);
    }
  });

  it("holds the tid to the tenant: consumers needs the personal-account tenant, organizations refuses it, a tenant id needs itself", async () => {
    const cases: [string | undefined, string, boolean][] = [
      [undefined, MICROSOFT_CONSUMERS_TENANT, true],
      [undefined, ORG, true],
      ["common", MICROSOFT_CONSUMERS_TENANT, true],
      ["consumers", MICROSOFT_CONSUMERS_TENANT, true],
      ["consumers", ORG, false],
      ["organizations", ORG, true],
      ["organizations", MICROSOFT_CONSUMERS_TENANT, false],
      [ORG, ORG, true],
      [ORG, "0b7d1e2c-1111-4222-8333-944455556666", false],
      [ORG, MICROSOFT_CONSUMERS_TENANT, false],
    ];
    for (const [tenant, tid, allowed] of cases) {
      tokenFor(tid);
      const { trip } = await tripWith(forFake(tenant));
      expect([tenant, tid, signedIn(trip.callback)]).toEqual([tenant, tid, allowed]);
    }
  });

  it("refuses a tenant that is not common, organizations, consumers or a lower-case tenant id, and other options", () => {
    const rule = "microsoft(): tenant must be common, organizations, consumers or a tenant id (a GUID in lower case)";
    for (const tenant of ["Common", "contoso.onmicrosoft.com", ORG.toUpperCase(), "", 7]) expect(() => microsoft({ tenant } as never)).toThrow(rule);
    expect(() => microsoft({ hostedDomain: "x" } as never)).toThrow("microsoft(): options has hostedDomain, which is not an option");
  });
});

describe("apple()", () => {
  const SUB = "001234.5f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c.1234";
  const TEAM = "TEAMID1234";
  const KEY_ID = "KEYID56789";
  const CLIENT_ID = "com.example.web";
  const RELAY = "x7k2@privaterelay.appleid.example";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  let fakeOrigin: string;
  let publicJwk: JsonWebKey;
  let privateKeyPem: string;
  const presented: string[] = [];

  /** What the fake's token endpoint checks, as Apple does: an ES256 JWT from the team's key, for this client, made now. */
  async function checkSecret(secret: string, clientId: string, nowSeconds: number): Promise<boolean> {
    presented.push(secret);
    const [header, payload, signature] = secret.split(".") as [string, string, string];
    const decode = (part: string): Record<string, unknown> => JSON.parse(new TextDecoder().decode(base64urlDecode(part) ?? new Uint8Array())) as Record<string, unknown>;
    const head = decode(header);
    const claims = decode(payload);
    const good = await verifyEs256(await importVerifyKey(publicJwk), base64urlDecode(signature) ?? new Uint8Array(), utf8(`${header}.${payload}`));
    return (
      good &&
      Object.keys(head).sort().join() === "alg,kid" &&
      head["alg"] === "ES256" &&
      head["kid"] === KEY_ID &&
      claims["iss"] === TEAM &&
      claims["sub"] === clientId &&
      claims["aud"] === APPLE_ISSUER &&
      claims["iat"] === nowSeconds &&
      claims["exp"] === nowSeconds + 300
    );
  }

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const { x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
    publicJwk = { kty: "EC", crv: "P-256", x, y };
    const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const body = btoa(String.fromCharCode(...der)).replace(/.{1,64}/g, "$&\n");
    privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${body}-----END PRIVATE KEY-----\n`; // pragma: allowlist secret (a key generated for this run)
    fake = createFakeOidc({ clock: clockMs, clientId: CLIENT_ID, clientAuthMethod: "post", checkClientSecret: checkSecret, user: { sub: SUB } });
    urls = await fake.start();
    fakeOrigin = new URL(urls.issuer).origin;
  });
  afterAll(async () => {
    await fake.stop();
  });
  const claims = (email: string) => fake.setIdTokenClaims({ iss: APPLE_ISSUER, name: undefined, preferred_username: undefined, email, email_verified: true });
  beforeEach(() => {
    presented.length = 0;
    fake.setFormPostUser(null);
    claims(RELAY);
  });

  const forFake = (): Provider => appleAt("apple", endpointsOf(urls), { teamId: TEAM, keyId: KEY_ID });
  const appleEnv = (key = privateKeyPem): Record<string, string> => ({ EVO_AUTH_APPLE_CLIENT_ID: CLIENT_ID, EVO_AUTH_APPLE_PRIVATE_KEY: key });

  /** start, Apple's form_post page, the POST callback and the GET it hands over to. */
  async function formPostTrip(world: World) {
    const started = await world.send(`${PUBLIC_URL}/apple/start`);
    const authorizeUrl = new URL(started.headers.get("location") as string);
    const page = await fetch(authorizeUrl, { redirect: "manual" });
    const form = readFormPostPage(await page.text());
    const posted = await world.post(form.action, form.fields, fakeOrigin);
    const done = await world.send(posted.headers.get("location") as string);
    return { authorizeUrl, posted, done };
  }

  it("has Apple's issuer, the endpoints of its discovery document, client_secret_post and Apple's logo", () => {
    const provider = apple({ teamId: TEAM, keyId: KEY_ID });
    expect(provider).toMatchObject({ id: "apple", kind: "oidc", label: "Apple" });
    expect(provider.icon).toBeDefined();
    expect(oidcSettingsOf(provider)).toEqual({
      issuer: APPLE_ISSUER,
      authorizationEndpoint: "https://appleid.apple.com/auth/authorize",
      tokenEndpoint: "https://appleid.apple.com/auth/token",
      jwksUri: "https://appleid.apple.com/auth/keys",
      userinfoEndpoint: null,
      tokenAuth: "post",
    });
  });

  it("asks for name and email by form_post, signs a client secret the fake verifies, and takes the name sent once", async () => {
    fake.setFormPostUser(JSON.stringify({ name: { firstName: "Grace", lastName: "Hopper" }, email: RELAY }));
    const world = await worldFor(fake, forFake(), appleEnv());
    const first = await formPostTrip(world);
    expect(first.authorizeUrl.searchParams.get("response_mode")).toBe("form_post");
    expect(first.authorizeUrl.searchParams.get("scope")).toBe("openid name email");
    expect(first.posted.status).toBe(303);
    expect(signedIn(first.done)).toBe(true);
    expect(fake.clientAuths.at(-1)).toBe("post");
    expect(presented).toHaveLength(1);
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ provider: "apple", providerUserId: SUB, login: RELAY });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper" });

    // Apple sends no user field after the first time: the same user signs in, with a freshly signed secret, and keeps
    // the stored name, since a sign-in with no name of its own leaves it as it is.
    fake.setFormPostUser(null);
    sharedClock.set(DEFAULT_CLOCK_START + 60_000);
    const later = await formPostTrip(world);
    expect(signedIn(later.done)).toBe(true);
    expect(presented).toHaveLength(2);
    expect(presented[1]).not.toBe(presented[0]);
    expect(world.adapter.dump("users")).toHaveLength(1);
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper" });
    const logged = JSON.stringify(world.logLines);
    expect(logged).not.toContain(privateKeyPem.split("\n")[1]);
    expect(logged).not.toContain("Hopper");

    await expectAccountsBySubOnly(world, fake, async () => void (await formPostTrip(world)), SUB, claims);
  });

  it("reads the key with its line breaks written as \\n, or as the base64 between the BEGIN and END lines alone", async () => {
    for (const key of [privateKeyPem.replace(/\n/g, "\\n"), privateKeyPem.split("\n").slice(1, -2).join("")]) {
      const world = await worldFor(fake, forFake(), appleEnv(key));
      expect(signedIn((await formPostTrip(world)).done)).toBe(true);
    }
  });

  it("refuses the sign-in when the variable holds no usable key, and never logs or answers with it", async () => {
    const notAKey = "-----BEGIN PRIVATE KEY-----\nbm90LWEta2V5LWF0LWFsbA==\n-----END PRIVATE KEY-----"; // pragma: allowlist secret (made-up text, not a key)
    const world = await worldFor(fake, forFake(), appleEnv(notAKey));
    const { done } = await formPostTrip(world);
    expect(signedIn(done)).toBe(false);
    expect(presented).toHaveLength(0);
    expect(world.adapter.dump("sessions")).toHaveLength(0);
    expect(JSON.stringify(world.logLines)).not.toContain("bm90LWEta2V5");
    expect(await done.clone().text()).not.toContain("bm90LWEta2V5");
  });

  it("is asked for EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY, never a client secret, while an app's own oidc() with id apple keeps the naming rule", async () => {
    const { env } = await createTestConfig();
    const config = validateConfig({ publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [apple({ teamId: TEAM, keyId: KEY_ID })] });
    const withSecretName = { ...env, EVO_AUTH_APPLE_CLIENT_ID: CLIENT_ID, EVO_AUTH_APPLE_CLIENT_SECRET: "a-secret" };
    const refused = (() => {
      try {
        createAuth(config, fromEnvAuth(withSecretName));
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(refused).toBeInstanceOf(SecretsError);
    expect((refused as SecretsError).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_APPLE_PRIVATE_KEY"]);
    expect(() => createAuth(config, fromEnvAuth({ ...env }))).toThrow(
      "provider apple is enabled in the config, so EVO_AUTH_APPLE_CLIENT_ID and EVO_AUTH_APPLE_PRIVATE_KEY must both be set",
    );
    expect(() => createAuth(config, fromEnvAuth({ ...env, ...appleEnv() }))).not.toThrow();

    const own = oidc({ id: "apple", label: "Apple", issuer: urls.issuer, ...endpointsOf(urls) });
    const ownConfig = validateConfig({ publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [own] });
    expect(() => createAuth(ownConfig, fromEnvAuth({ ...env, ...appleEnv() }))).toThrow("EVO_AUTH_APPLE_CLIENT_SECRET");
    expect(() => createAuth(ownConfig, fromEnvAuth(withSecretName))).not.toThrow();
  });

  it("refuses a teamId or keyId that is not 10 upper-case letters or digits, missing options and other options", () => {
    const rule = "must be the 10 upper-case letters or digits Apple gives";
    expect(() => apple({ teamId: "team", keyId: KEY_ID })).toThrow(`apple(): teamId ${rule}`);
    expect(() => apple({ teamId: TEAM, keyId: "KEYID5678" })).toThrow(`apple(): keyId ${rule}`);
    expect(() => apple({ teamId: TEAM } as never)).toThrow(`apple(): keyId ${rule}`);
    expect(() => apple(undefined as never)).toThrow("apple(): options");
    expect(() => apple({ teamId: TEAM, keyId: KEY_ID, privateKey: "x" } as never)).toThrow("apple(): options has privateKey, which is not an option");
  });
});

// Review 15 section 3: the six pieces the named presets need from oidc() and oauth2(), each proven through createAuth's
// handler, the in-memory adapter and a fake that reproduces the quirk. A Twitch-style service takes client_secret_post
// only and is asked for claims through a fixed authorize parameter; a Microsoft-style service signs with a per-tenant
// issuer; an Apple-style service takes a client secret signed per exchange, answers by form_post, and sends the name
// once in a user field; a Discord-style service gives an avatar hash that a profile template turns into an address.
// The existing provider tests are the proof that nothing that was there changed.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { exportPrivateJwk, importSigningKey, importVerifyKey, signEs256, verifyEs256 } from "../../src/crypto/ecdsa.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import { type OidcPresetRules, oidc, oidcPreset } from "../../src/providers/oidc.js";
import { optionChecks } from "../../src/providers/options.js";
import type { Provider } from "../../src/providers/types.js";
import type { ProviderCredentials } from "../../src/secrets/index.js";
import { DEFAULT_CLOCK_START } from "../../src/testing/index.js";
import { type FakeGithub, createFakeGithub } from "../../test-support/fake-github.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../test-support/fake-oidc.js";
import { PUBLIC_URL, clockMs, createOidcWorld, isOauthFailedRefusal, readFormPostPage, roundTrip, sharedClock } from "./oidc-support.js";

const PLAIN: OidcPresetRules = { otherIssuers: [], reauthenticate: "login", hostedDomain: null, selectAccount: false, icon: null };

beforeEach(() => {
  sharedClock.set(DEFAULT_CLOCK_START);
});

/** Whether a callback answer is a completed sign-in: a 303 back to the app with no error. */
function signedIn(response: Response): boolean {
  const location = response.headers.get("location");
  return response.status === 303 && location !== null && !new URL(location, PUBLIC_URL).searchParams.has("error");
}

const endpointsOf = (urls: FakeOidcUrls) => ({
  authorizationEndpoint: urls.authorizationEndpoint,
  tokenEndpoint: urls.tokenEndpoint,
  jwksUri: urls.jwksUri,
});

describe("tokenAuth post and authorizationParams (a Twitch-style service)", () => {
  const CLAIMS = JSON.stringify({ id_token: { email: null, email_verified: null } });
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs, clientAuthMethod: "post" });
    urls = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });

  const twitch = (overrides: Record<string, unknown> = {}): Provider =>
    oidc({ id: "acme", label: "Twitch", issuer: urls.issuer, ...endpointsOf(urls), tokenAuth: "post", authorizationParams: { claims: CLAIMS }, ...overrides });

  it("signs in with the secret in the body and the claims parameter on the authorize request", async () => {
    const world = await createOidcWorld(fake, [twitch()]);
    const trip = await roundTrip(world);
    expect(signedIn(trip.callback)).toBe(true);
    expect(fake.clientAuths.at(-1)).toBe("post");
    expect(fake.authorizeQueries.at(-1)?.get("claims")).toBe(CLAIMS);
    expect(world.adapter.dump("sessions")).toHaveLength(1);
    expect(JSON.stringify(world.logLines)).not.toContain(fake.clientSecret);
  });

  it("is refused by that service when it authenticates by Basic, the default", async () => {
    const world = await createOidcWorld(fake, [twitch({ tokenAuth: undefined })]);
    const trip = await roundTrip(world);
    expect(isOauthFailedRefusal(trip.callback)).toBe(true);
    expect(fake.clientAuths.at(-1)).toBe("basic");
    expect(world.adapter.dump("sessions")).toHaveLength(0);
  });

  it("refuses a tokenAuth other than basic or post, keeping the evoHub() wording for none", () => {
    expect(() => twitch({ tokenAuth: "client_secret_post" })).toThrow("oidc(): tokenAuth must be basic or post");
    expect(() => twitch({ tokenAuth: "none" })).toThrow("oidc(): tokenAuth must be basic; a token exchange without a client secret is made only by evoHub()");
  });

  it("refuses an extra parameter that names one core sets, in any case, or that has no usable value", () => {
    for (const name of ["state", "redirect_uri", "Response_Mode", "nonce", "request", "request_uri", "code_challenge"]) {
      expect(() => twitch({ authorizationParams: { [name]: "x" } })).toThrow(`oidc(): authorizationParams.${name} is a parameter core sets itself`);
    }
    expect(() => twitch({ authorizationParams: { claims: "" } })).toThrow("oidc(): authorizationParams.claims must be non-empty text");
    expect(() => twitch({ authorizationParams: { claims: "a\nb" } })).toThrow("oidc(): authorizationParams.claims must be non-empty text");
    expect(() => twitch({ authorizationParams: { "bad name": "x" } })).toThrow("oidc(): authorizationParams has a name that is not a parameter name");
    expect(() => twitch({ authorizationParams: ["claims"] })).toThrow("oidc(): authorizationParams must be an object of parameter names to text");
  });
});

describe("an issuer template (a Microsoft-style service)", () => {
  const TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  let origin: string;
  beforeAll(async () => {
    fake = createFakeOidc({ clock: clockMs });
    urls = await fake.start();
    origin = new URL(urls.issuer).origin;
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => fake.setIdTokenClaims({}));

  const settings = (): Record<string, unknown> => ({ id: "acme", label: "Microsoft", issuer: `${origin}/common/v2.0`, ...endpointsOf(urls) });
  const microsoft = (template = { template: `${origin}/{tid}/v2.0`, claim: "tid" }): Provider =>
    oidcPreset(optionChecks("microsoft"), settings(), { ...PLAIN, issuerTemplate: template });

  it("signs in when iss is the template with the token's own tid", async () => {
    fake.setIdTokenClaims({ iss: `${origin}/${TENANT}/v2.0`, tid: TENANT });
    const trip = await roundTrip(await createOidcWorld(fake, [microsoft()]));
    expect(signedIn(trip.callback)).toBe(true);
  });

  it("refuses an iss naming another tenant than the tid, a tid that could reshape the address, and a missing tid", async () => {
    for (const claims of [
      { iss: `${origin}/${TENANT}/v2.0`, tid: "another-tenant" },
      { iss: `${origin}/a/../b/v2.0`, tid: "a/../b" },
      { iss: `${origin}/a.b/v2.0`, tid: "a.b" },
      { iss: `${origin}/${TENANT}/v2.0`, tid: undefined },
    ]) {
      fake.setIdTokenClaims(claims);
      const world = await createOidcWorld(fake, [microsoft()]);
      expect(isOauthFailedRefusal((await roundTrip(world)).callback)).toBe(true);
      expect(world.adapter.dump("sessions")).toHaveLength(0);
    }
  });

  it("is a preset rule only: oidc() with the same issuer still refuses a per-tenant iss", async () => {
    fake.setIdTokenClaims({ iss: `${origin}/${TENANT}/v2.0`, tid: TENANT });
    const plain = oidc(settings() as unknown as Parameters<typeof oidc>[0]);
    expect(isOauthFailedRefusal((await roundTrip(await createOidcWorld(fake, [plain]))).callback)).toBe(true);
  });

  it("refuses a template without the claim's placeholder, with it twice, or that is not an address", () => {
    expect(() => microsoft({ template: `${origin}/common/v2.0`, claim: "tid" })).toThrow("microsoft(): issuerTemplate must hold the claim's placeholder exactly once");
    expect(() => microsoft({ template: `${origin}/{tid}/{tid}`, claim: "tid" })).toThrow("microsoft(): issuerTemplate must hold the claim's placeholder exactly once");
    expect(() => microsoft({ template: "ftp://example.com/{tid}", claim: "tid" })).toThrow("microsoft(): issuerTemplate must be an absolute https URL");
    expect(() => microsoft({ template: `${origin}/{t-id}`, claim: "t-id" })).toThrow("microsoft(): issuerTemplate must name a claim");
  });
});

describe("form_post and a client secret computed per exchange (an Apple-style service)", () => {
  const TEAM = "TEAMID1234";
  const KEY_ID = "KEYID56789";
  let fake: FakeOidc;
  let urls: FakeOidcUrls;
  let fakeOrigin: string;
  let publicJwk: JsonWebKey;
  const presented: string[] = [];

  /** What the fake's token endpoint checks: an ES256 JWT from the team's key, for this client and this audience, made now. */
  async function checkSecret(secret: string, clientId: string, nowSeconds: number): Promise<boolean> {
    presented.push(secret);
    const [header, payload, signature] = secret.split(".") as [string, string, string];
    const decode = (part: string): Record<string, unknown> => JSON.parse(new TextDecoder().decode(base64urlDecode(part) ?? new Uint8Array())) as Record<string, unknown>;
    const head = decode(header);
    const claims = decode(payload);
    const key = await importVerifyKey(publicJwk);
    const good = await verifyEs256(key, base64urlDecode(signature) ?? new Uint8Array(), utf8(`${header}.${payload}`));
    return (
      good &&
      head["alg"] === "ES256" &&
      head["kid"] === KEY_ID &&
      claims["iss"] === TEAM &&
      claims["sub"] === clientId &&
      claims["aud"] === fakeOrigin &&
      claims["iat"] === nowSeconds &&
      typeof claims["exp"] === "number" &&
      claims["exp"] > nowSeconds
    );
  }

  /** The preset's rule: the team key (here the credential's secret, a base64url JWK) signs a JWT for this exchange. */
  async function appleSecret(credentials: ProviderCredentials, nowSeconds: number): Promise<string> {
    const jwk: unknown = JSON.parse(new TextDecoder().decode(base64urlDecode(credentials.clientSecret) ?? new Uint8Array()));
    const key = await importSigningKey(jwk);
    const part = (value: unknown): string => base64urlEncode(utf8(JSON.stringify(value)));
    const input = `${part({ alg: "ES256", kid: KEY_ID })}.${part({ iss: TEAM, iat: nowSeconds, exp: nowSeconds + 300, aud: fakeOrigin, sub: credentials.clientId })}`;
    return `${input}.${base64urlEncode(await signEs256(key, input))}`;
  }

  const readName = (user: Readonly<Record<string, unknown>>): string | undefined => {
    const name = user["name"];
    if (name === null || typeof name !== "object") return undefined;
    const { firstName, lastName } = name as Record<string, unknown>;
    return [firstName, lastName].filter((part): part is string => typeof part === "string" && part !== "").join(" ") || undefined;
  };

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const privateJwk = await exportPrivateJwk(pair.privateKey);
    publicJwk = { kty: "EC", crv: "P-256", x: privateJwk.x, y: privateJwk.y };
    fake = createFakeOidc({
      clock: clockMs,
      clientAuthMethod: "post",
      clientSecret: base64urlEncode(utf8(JSON.stringify(privateJwk))),
      checkClientSecret: checkSecret,
    });
    urls = await fake.start();
    fakeOrigin = new URL(urls.issuer).origin;
  });
  afterAll(async () => {
    await fake.stop();
  });
  beforeEach(() => {
    presented.length = 0;
    fake.setFormPostUser(null);
    // Apple's id_token carries no name: it reaches the app only through the posted user field.
    fake.setIdTokenClaims({ name: undefined, preferred_username: undefined, email: "x7@privaterelay.example", email_verified: true });
  });

  const apple = (): Provider =>
    oidcPreset(
      optionChecks("apple"),
      { id: "acme", label: "Apple", issuer: urls.issuer, ...endpointsOf(urls), tokenAuth: "post", scopes: ["openid", "name", "email"], profile: { login: "email" } },
      { ...PLAIN, clientSecret: appleSecret, responseMode: "form_post", postedUserName: readName },
    );

  /** start, the service's form_post page, the POST callback and the GET it hands over to. */
  async function formPostTrip(world: Awaited<ReturnType<typeof createOidcWorld>>) {
    const started = await world.send(`${PUBLIC_URL}/acme/start`);
    const authorizeUrl = new URL(started.headers.get("location") as string);
    const page = await fetch(authorizeUrl, { redirect: "manual" });
    const form = readFormPostPage(await page.text());
    const posted = await world.post(form.action, form.fields, fakeOrigin);
    const handedOver = posted.headers.get("location") as string;
    const formUserSet = world.jar.has("evo_formuser");
    const done = await world.send(handedOver);
    return { authorizeUrl, form, posted, handedOver, formUserSet, done };
  }

  it("signs in through the POST callback with a freshly signed secret, and takes the name from the user field once", async () => {
    fake.setFormPostUser(JSON.stringify({ name: { firstName: "Grace", lastName: "Hopper" }, email: "x7@privaterelay.example" }));
    const world = await createOidcWorld(fake, [apple()]);
    const trip = await formPostTrip(world);
    expect(trip.authorizeUrl.searchParams.get("response_mode")).toBe("form_post");
    expect(trip.form.action).toBe(`${PUBLIC_URL}/acme/callback`);
    expect(trip.posted.status).toBe(303);
    const handedOver = new URL(trip.handedOver);
    expect(handedOver.origin + handedOver.pathname).toBe(`${PUBLIC_URL}/acme/callback`);
    expect([...handedOver.searchParams.keys()].sort()).toEqual(["code", "state"]);
    expect(trip.formUserSet).toBe(true);
    expect(signedIn(trip.done)).toBe(true);
    expect(world.jar.has("evo_formuser")).toBe(false);
    expect(fake.clientAuths.at(-1)).toBe("post");
    expect(presented).toHaveLength(1);
    expect(presented[0]).not.toBe(fake.clientSecret);
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Grace Hopper" });
    expect(JSON.stringify(world.logLines)).not.toContain("Hopper");
  });

  it("signs in without a name when the service sends no user field, as Apple does after the first time", async () => {
    const world = await createOidcWorld(fake, [apple()]);
    const trip = await formPostTrip(world);
    expect(trip.formUserSet).toBe(false);
    expect(signedIn(trip.done)).toBe(true);
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "x7@privaterelay.example" });
  });

  it("makes a cross-site POST harmless: its hand-over is refused, and its planted user field names no other attempt", async () => {
    const world = await createOidcWorld(fake, [apple()]);
    const forged = new URLSearchParams({ code: "attacker-code", state: "attacker-state", user: JSON.stringify({ name: { firstName: "Mallory" } }) });
    const planted = await world.post(`${PUBLIC_URL}/acme/callback`, forged, "https://attacker.example");
    expect(planted.status).toBe(303);
    expect(world.jar.has("evo_formuser")).toBe(true);
    const followed = await world.send(planted.headers.get("location") as string);
    expect(isOauthFailedRefusal(followed)).toBe(true);
    expect(world.adapter.dump("sessions")).toHaveLength(0);

    // The cookie the forged POST left was cleared by that refusal; plant it again and let the user sign in for real.
    await world.post(`${PUBLIC_URL}/acme/callback`, forged, "https://attacker.example");
    const trip = await formPostTrip(world);
    expect(signedIn(trip.done)).toBe(true);
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "x7@privaterelay.example" });
    expect(world.jar.has("evo_formuser")).toBe(false);
  });

  it("gives no POST callback to a provider that does not ask for form_post", async () => {
    const plain = oidc({ id: "acme", label: "Acme", issuer: urls.issuer, ...endpointsOf(urls), tokenAuth: "post" });
    const world = await createOidcWorld(fake, [plain]);
    const answer = await world.post(`${PUBLIC_URL}/acme/callback`, new URLSearchParams({ code: "c", state: "s" }), PUBLIC_URL.replace("/auth", ""));
    expect(answer.status).toBe(405);
    expect(answer.headers.get("allow")).toBe("GET");
    expect(world.jar.has("evo_formuser")).toBe(false);
  });

  it("keeps a preset's rules from contradicting each other", () => {
    const given = { id: "acme", label: "Apple", issuer: urls.issuer, ...endpointsOf(urls) };
    expect(() => oidcPreset(optionChecks("apple"), given, { ...PLAIN, postedUserName: readName })).toThrow("postedUserName needs responseMode form_post");
  });
});

describe("a profile template (a Discord-style service)", () => {
  const ID = "80351110224678912";
  const HASH = "8342729096ea3675442027381ff50dfe";
  let fake: FakeGithub;
  let base: { loginBase: string; apiBase: string };
  beforeAll(async () => {
    fake = createFakeGithub();
    base = await fake.start();
  });
  afterAll(async () => {
    await fake.stop();
  });

  const discord = (profile: Record<string, unknown> = {}): Provider =>
    oauth2({
      id: "acme",
      label: "Discord",
      authorizationEndpoint: `${base.loginBase}/login/oauth/authorize`,
      tokenEndpoint: `${base.loginBase}/login/oauth/access_token`,
      userinfoEndpoint: `${base.apiBase}/user`,
      scopes: ["identify", "email"],
      tokenAuth: "client_secret_post",
      authorizationParams: { permissions: "0" },
      profile: {
        providerUserId: "id",
        login: "username",
        name: "global_name",
        avatarUrl: { template: "https://cdn.discordapp.com/avatars/{id}/{avatar}.png" },
        ...profile,
      } as Parameters<typeof oauth2>[0]["profile"],
    });

  async function signInWith(claims: Record<string, unknown>) {
    fake.setExtraClaims({ id: ID, username: "nelly", global_name: "Nelly", ...claims });
    const world = await createOidcWorld(fake, [discord()]);
    const trip = await roundTrip(world);
    return { world, trip };
  }

  it("signs in with the avatar address built from the id and the avatar hash", async () => {
    const { world, trip } = await signInWith({ avatar: HASH });
    expect(signedIn(trip.callback)).toBe(true);
    expect(trip.authorizeUrl.searchParams.get("permissions")).toBe("0");
    expect(world.adapter.dump("accounts")[0]).toMatchObject({ providerUserId: ID, login: "nelly" });
    expect(world.adapter.dump("users")[0]).toMatchObject({ displayName: "Nelly", avatarUrl: `https://cdn.discordapp.com/avatars/${ID}/${HASH}.png` });
    expect(fake.tokenRequests.at(-1)?.clientAuth).toBe("post");
  });

  it("leaves the avatar out when a claim it names is missing, and keeps each value one piece of the address", async () => {
    const missing = await signInWith({ avatar: null });
    expect(signedIn(missing.trip.callback)).toBe(true);
    expect(missing.world.adapter.dump("users")[0]).toMatchObject({ avatarUrl: null });
    const reshaped = await signInWith({ avatar: "../../evil?x=1" });
    expect(reshaped.world.adapter.dump("users")[0]).toMatchObject({
      avatarUrl: `https://cdn.discordapp.com/avatars/${ID}/..%2F..%2Fevil%3Fx%3D1.png`,
    });
  });

  it("refuses a template with no claim, a stray brace or a bad path, and a template for the account id or the email", () => {
    const rule = "must be text of at most 512 characters holding at least one {claim.path}";
    expect(() => discord({ avatarUrl: { template: "https://cdn.example/a.png" } })).toThrow(`oauth2(): profile.avatarUrl.template ${rule}`);
    expect(() => discord({ avatarUrl: { template: "https://cdn.example/{id}}.png" } })).toThrow(`oauth2(): profile.avatarUrl.template ${rule}`);
    expect(() => discord({ avatarUrl: { template: "https://cdn.example/{id.png" } })).toThrow(`oauth2(): profile.avatarUrl.template ${rule}`);
    expect(() => discord({ avatarUrl: { template: "https://cdn.example/{1d}.png" } })).toThrow("oauth2(): profile.avatarUrl.template must be a claim path");
    expect(() => discord({ avatarUrl: { template: "https://cdn.example/{id}", extra: 1 } })).toThrow("oauth2(): profile.avatarUrl has extra, which is not an option");
    expect(() => discord({ providerUserId: { template: "{id}" } })).toThrow("oauth2(): profile.providerUserId must be a claim path");
    expect(() => discord({ email: { template: "{id}@example.com" } })).toThrow("oauth2(): profile.email must be a claim path");
  });

  it("refuses an extra authorize parameter that names one core sets", () => {
    expect(() =>
      oauth2({
        id: "acme",
        label: "Discord",
        authorizationEndpoint: `${base.loginBase}/a`,
        tokenEndpoint: `${base.loginBase}/t`,
        userinfoEndpoint: `${base.apiBase}/u`,
        profile: { providerUserId: "id" },
        authorizationParams: { scope: "identify" },
      }),
    ).toThrow("oauth2(): authorizationParams.scope is a parameter core sets itself");
  });
});

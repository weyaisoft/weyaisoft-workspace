// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0095 ARC-0040 ARC-0044 TST-0086
// TST-0086, the core half: email is stored for display and never used to find or link a user. Sign-ins run through
// createAuth's handler and the in-memory adapter, through oauth2() against the fake GitHub, oidc() against the fake
// OIDC provider and an app's own provider object, all on loopback http (so cookies.devMode and a loopback publicUrl).
// The Convex component's half is in packages/convex/test/component/email.test.ts, and the storage contract suite's
// email cases run on both adapters. Client credentials are the fakes' or generated here.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createAuthApi } from "../../src/api/index.js";
import { createAuth } from "../../src/create-auth.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { github } from "../../src/providers/github.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import { oidc } from "../../src/providers/oidc.js";
import type { Provider, ProviderProfile } from "../../src/providers/types.js";
import { OPERATION_NAMES, type Storage, type Transaction, flows } from "../../src/storage/index.js";
import { DEFAULT_CLOCK_START, type MemoryAdapter, createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";
import { type FakeGithub, createFakeGithub } from "../../test-support/fake-github.js";
import { type FakeOidc, createFakeOidc } from "../../test-support/fake-oidc.js";
import { createTestConfig } from "../../test-support/test-config.js";
import { createWorld, signInThrough } from "./support.js";

const PUBLIC_URL = "http://localhost:3000/auth";
const clock = createMemoryClock();
const clockMs = (): number => clock.now();

let gh: FakeGithub;
let idp: FakeOidc;

beforeAll(async () => {
  gh = createFakeGithub();
  await gh.start();
  idp = createFakeOidc({ clock: clockMs, user: { sub: "oidc-user-1", preferred_username: "grace", name: "Grace Hopper", picture: null } });
  await idp.start();
});

afterAll(async () => {
  await gh.stop();
  await idp.stop();
});

beforeEach(() => {
  clock.set(DEFAULT_CLOCK_START);
  gh.setExtraClaims({});
  idp.setIdTokenClaims({});
});

/** oauth2() against the fake GitHub, with the email and its verified flag mapped. */
function oauth2Provider(): Provider {
  return oauth2({
    id: "hub",
    label: "Hub",
    authorizationEndpoint: `${gh.urls.loginBase}/login/oauth/authorize`,
    tokenEndpoint: `${gh.urls.loginBase}/login/oauth/access_token`,
    userinfoEndpoint: `${gh.urls.apiBase}/user`,
    profile: { providerUserId: "id", login: "login", name: "name", email: "email", emailVerified: "email_verified" },
  });
}

/** oidc() against the fake OIDC provider, reading the profile from the id_token alone, with the default claims. */
function oidcProvider(): Provider {
  return oidc({
    id: "idp",
    label: "IdP",
    issuer: idp.urls.issuer,
    authorizationEndpoint: idp.urls.authorizationEndpoint,
    tokenEndpoint: idp.urls.tokenEndpoint,
    jwksUri: idp.urls.jwksUri,
  });
}

/** An app's own provider object: its profile is whatever the test sets, so the callback's own filter is what is tested. */
const own = {
  profile: { providerUserId: "own-1" } as Record<string, unknown>,
  provider: {
    id: "own",
    kind: "oauth2",
    label: "Own",
    authorizationUrl: (input: { readonly state: string }) => `https://own.example/authorize?state=${encodeURIComponent(input.state)}`,
    exchangeCode: async () => ({ ok: true, tokens: { accessToken: "own-access" } }),
    fetchProfile: async () => ({ ok: true, profile: own.profile as unknown as ProviderProfile }),
  } as Provider,
};

interface EmailWorld {
  readonly adapter: MemoryAdapter;
  readonly storage: Storage;
  /** The accounts index each completeSignIn read, with the values it read them by. */
  readonly accountReads: string[];
  /** Signs in through one provider in a fresh browser; returns the callback response and the browser's cookies. */
  signIn(providerId: "hub" | "idp" | "own"): Promise<{ readonly response: Response; readonly jar: Map<string, string> }>;
  /** Sends a request through the handler. */
  send(request: Request): Promise<Response>;
}

async function emailWorld(): Promise<EmailWorld> {
  const { config, secrets } = await createTestConfig({
    config: { publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [oauth2Provider(), oidcProvider(), own.provider] },
    env: {
      EVO_AUTH_HUB_CLIENT_ID: gh.clientId,
      EVO_AUTH_HUB_CLIENT_SECRET: gh.clientSecret,
      EVO_AUTH_IDP_CLIENT_ID: idp.clientId,
      EVO_AUTH_IDP_CLIENT_SECRET: idp.clientSecret,
      EVO_AUTH_OWN_CLIENT_ID: `own-${base64urlEncode(randomBytes(6))}`,
      EVO_AUTH_OWN_CLIENT_SECRET: base64urlEncode(randomBytes(24)),
    },
  });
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
  const accountReads: string[] = [];
  // Records every read of the accounts table a sign-in makes, so a test can see what a user is found by.
  const watched = (tx: Transaction): Transaction =>
    new Proxy(tx, {
      get(target, name, receiver) {
        if (name !== "query") return Reflect.get(target, name, receiver);
        return (table: string, index: string, range?: { readonly eq?: readonly unknown[] }) => {
          if (table === "accounts") accountReads.push(`${index} ${JSON.stringify(range?.eq ?? [])}`);
          return (target.query as (...args: unknown[]) => unknown)(table, index, range);
        };
      },
    });
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(operation === "completeSignIn" ? watched(tx) : tx, ...args));
      },
    ]),
  ) as unknown as Storage;
  const auth = createAuth(config, secrets, { logger: () => undefined, clock: clockMs });
  const send = (request: Request) => auth.handler(request, { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } });
  const get = async (jar: Map<string, string>, url: string): Promise<Response> => {
    const headers = new Headers({ "user-agent": "Test Browser/1.0" });
    if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
    const response = await send(new Request(url, { headers }));
    for (const line of response.headers.getSetCookie()) {
      const pair = line.slice(0, line.indexOf(";"));
      const eq = pair.indexOf("=");
      if (/; Max-Age=0(;|$)/.test(line)) jar.delete(pair.slice(0, eq));
      else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return response;
  };
  return {
    adapter,
    storage,
    accountReads,
    send,
    async signIn(providerId) {
      const jar = new Map<string, string>();
      const started = await get(jar, `${PUBLIC_URL}/${providerId}/start`);
      if (started.status !== 302) throw new Error(`test: start answered ${started.status}`);
      const authorizeUrl = new URL(started.headers.get("location") as string);
      let back: string;
      if (providerId === "own") {
        back = `${PUBLIC_URL}/own/callback?code=own-code&state=${encodeURIComponent(authorizeUrl.searchParams.get("state") ?? "")}`;
      } else {
        const atProvider = await fetch(authorizeUrl, { redirect: "manual" });
        back = atProvider.headers.get("location") as string;
        if (atProvider.status !== 302) throw new Error(`test: the fake's authorize step answered ${atProvider.status}`);
      }
      const response = await get(jar, back);
      if (response.status !== 303 || new URL(response.headers.get("location") as string, PUBLIC_URL).searchParams.has("error")) {
        throw new Error("test: the sign-in was refused");
      }
      return { response, jar };
    },
  };
}

const accountOf = (w: EmailWorld, provider: string) => w.adapter.dump("accounts").find((row) => row.provider === provider);
const userOf = (w: EmailWorld, userId: string | undefined) => w.adapter.dump("users").find((row) => row._id === userId);

describe("TST-0086: email is display data, never used to find or link a user (REQ-0095)", () => {
  it("two provider accounts asserting the same verified email, through oauth2() and oidc(), are two users", async () => {
    const w = await emailWorld();
    gh.setProfile({ id: 501, login: "ada", name: "Ada" });
    gh.setExtraClaims({ email: "same.person@example.com", email_verified: true });
    idp.setIdTokenClaims({ email: "same.person@example.com", email_verified: true });
    await w.signIn("hub");
    await w.signIn("idp");
    expect(w.adapter.dump("users")).toHaveLength(2);
    const hub = accountOf(w, "hub");
    const viaIdp = accountOf(w, "idp");
    expect(hub).toMatchObject({ providerUserId: "501", email: "same.person@example.com", emailVerified: true });
    expect(viaIdp).toMatchObject({ providerUserId: "oidc-user-1", email: "same.person@example.com", emailVerified: true });
    expect(hub?.userId).not.toBe(viaIdp?.userId);
    // Every read of the accounts table is by (provider, providerUserId); none is by email or login.
    expect(new Set(w.accountReads)).toEqual(new Set([`by_provider_providerUserId ["hub","501"]`, `by_provider_providerUserId ["idp","oidc-user-1"]`]));
  });

  it("a later sign-in with a changed email and a login in other letter case updates email, emailVerified, loginLower and emailLower", async () => {
    const w = await emailWorld();
    gh.setProfile({ id: 502, login: "Grace", name: "Grace" });
    gh.setExtraClaims({ email: "Grace@Example.COM", email_verified: true });
    await w.signIn("hub");
    expect(accountOf(w, "hub")).toMatchObject({ login: "Grace", loginLower: "grace", email: "Grace@Example.COM", emailLower: "grace@example.com", emailVerified: true });
    const userId = accountOf(w, "hub")?.userId;
    expect(userOf(w, userId)?.email).toBe("Grace@Example.COM");

    gh.setProfile({ id: 502, login: "GRACE-H", name: "Grace" });
    gh.setExtraClaims({ email: "New.Address@Example.ORG", email_verified: false });
    await w.signIn("hub");
    expect(w.adapter.dump("accounts")).toHaveLength(1);
    expect(accountOf(w, "hub")).toMatchObject({
      userId,
      login: "GRACE-H",
      loginLower: "grace-h",
      email: "New.Address@Example.ORG",
      emailLower: "new.address@example.org",
      emailVerified: false,
    });
    expect(userOf(w, userId)?.email).toBe("New.Address@Example.ORG");
  });

  it("users.email follows the primary account, the earliest linked, and a sign-in through a later account leaves it", async () => {
    const w = await emailWorld();
    gh.setProfile({ id: 503, login: "lin", name: "Lin" });
    gh.setExtraClaims({ email: "primary@example.com", email_verified: true });
    await w.signIn("hub");
    const userId = accountOf(w, "hub")?.userId as string;
    // A second account linked to the same user later, as explicit linking will write it.
    clock.advance(1_000);
    await w.adapter.transact((tx) => tx.insert("accounts", { userId, provider: "idp", providerUserId: "oidc-user-1", login: "grace", linkedAt: clock.now() }));
    idp.setIdTokenClaims({ email: "second@example.com", email_verified: true });
    await w.signIn("idp");
    expect(w.adapter.dump("users")).toHaveLength(1);
    expect(accountOf(w, "idp")).toMatchObject({ userId, email: "second@example.com" });
    expect(userOf(w, userId)?.email).toBe("primary@example.com");

    gh.setExtraClaims({ email: "changed@example.com", email_verified: true });
    await w.signIn("hub");
    expect(userOf(w, userId)?.email).toBe("changed@example.com");
  });

  it("an email of 255 characters is not stored, one of 254 is, and the sign-in succeeds either way", async () => {
    const w = await emailWorld();
    const domain = "@example.com";
    const long = `${"a".repeat(255 - domain.length)}${domain}`;
    const longest = `${"b".repeat(254 - domain.length)}${domain}`;
    expect([long.length, longest.length]).toEqual([255, 254]);
    own.profile = { providerUserId: "own-long", email: long, emailVerified: true };
    await w.signIn("own");
    const dropped = accountOf(w, "own");
    expect(dropped?.email).toBeUndefined();
    expect(dropped?.emailLower).toBeUndefined();
    expect(dropped?.emailVerified).toBe(false);
    expect(userOf(w, dropped?.userId)?.email).toBeUndefined();

    gh.setProfile({ id: 504, login: "max", name: "Max" });
    gh.setExtraClaims({ email: longest, email_verified: true });
    await w.signIn("hub");
    expect(accountOf(w, "hub")).toMatchObject({ email: longest, emailVerified: true });
  });

  it("an email holding a control character is not stored, and the sign-in succeeds", async () => {
    for (const control of ["\u0000", "\t", "\n", "\u001f", "\u007f", "\u0085", "\u009f"]) {
      const w = await emailWorld();
      own.profile = { providerUserId: "own-control", email: `bad${control}name@example.com`, emailVerified: true };
      await w.signIn("own");
      const account = accountOf(w, "own");
      expect(account?.email, JSON.stringify(control)).toBeUndefined();
      expect(account?.emailVerified, JSON.stringify(control)).toBe(false);
      expect(w.adapter.dump("sessions")).toHaveLength(1);
    }
  });

  it("an email that is not text, or is a lone surrogate, is dropped without refusing the sign-in", async () => {
    for (const email of [42, true, { address: "a@example.com" }, ["a@example.com"], null, "", "a\uD800@example.com"]) {
      const w = await emailWorld();
      own.profile = { providerUserId: "own-odd", email, emailVerified: true };
      await w.signIn("own");
      expect(accountOf(w, "own")?.email, JSON.stringify(email)).toBeUndefined();
    }
  });

  it("emailVerified as the text \"true\", 1 or anything but the boolean true is stored as false", async () => {
    for (const flag of ["true", 1, "1", "yes", {}, null]) {
      const w = await emailWorld();
      own.profile = { providerUserId: "own-flag", email: "flag@example.com", emailVerified: flag };
      await w.signIn("own");
      expect(accountOf(w, "own")?.emailVerified, JSON.stringify(flag)).toBe(false);

      gh.setProfile({ id: 505, login: "flag", name: "Flag" });
      gh.setExtraClaims({ email: "flag@example.com", email_verified: flag });
      await w.signIn("hub");
      expect(accountOf(w, "hub")?.emailVerified, JSON.stringify(flag)).toBe(false);

      idp.setIdTokenClaims({ email: "flag@example.com", email_verified: flag });
      await w.signIn("idp");
      expect(accountOf(w, "idp")?.emailVerified, JSON.stringify(flag)).toBe(false);
    }
  });

  it("the lowercase forms are made by the sign-in, never taken from the profile", async () => {
    const w = await emailWorld();
    own.profile = { providerUserId: "own-lower", login: "Mixed", email: "Mixed@Example.com", emailVerified: true, loginLower: "someone-else", emailLower: "victim@example.com" };
    await w.signIn("own");
    expect(accountOf(w, "own")).toMatchObject({ login: "Mixed", loginLower: "mixed", email: "Mixed@Example.com", emailLower: "mixed@example.com" });
  });

  it("an account written before the email fields gets loginLower at its next sign-in", async () => {
    const w = await emailWorld();
    const now = clock.now();
    await w.adapter.transact(async (tx) => {
      const userId = await tx.insert("users", { displayName: "Old", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
      await tx.insert("accounts", { userId, provider: "hub", providerUserId: "506", login: "Old-Timer", linkedAt: now });
    });
    expect(accountOf(w, "hub")?.loginLower).toBeUndefined();
    gh.setProfile({ id: 506, login: "Old-Timer", name: "Old" });
    await w.signIn("hub");
    expect(w.adapter.dump("accounts")).toHaveLength(1);
    expect(accountOf(w, "hub")).toMatchObject({ login: "Old-Timer", loginLower: "old-timer", emailVerified: false });
  });

  it("oauth2() refuses emailVerified mapped to the constant true, naming emailVerified", () => {
    const options = {
      id: "acme",
      label: "Acme",
      authorizationEndpoint: "https://acme.example/authorize",
      tokenEndpoint: "https://acme.example/token",
      userinfoEndpoint: "https://acme.example/userinfo",
      profile: { providerUserId: "id", email: "email", emailVerified: true },
    };
    expect(() => oauth2(options as never)).toThrow(new TypeError("oauth2(): profile.emailVerified must be a claim path, not the constant true"));
    expect(() => oauth2({ ...options, profile: { providerUserId: "id", emailVerified: "email_verified" } })).not.toThrow();
  });

  it("oidc() refuses emailVerified mapped to the constant true, naming emailVerified", () => {
    const options = {
      id: "acme",
      label: "Acme",
      issuer: "https://acme.example",
      authorizationEndpoint: "https://acme.example/authorize",
      tokenEndpoint: "https://acme.example/token",
      jwksUri: "https://acme.example/jwks",
      profile: { emailVerified: true },
    };
    expect(() => oidc(options as never)).toThrow(new TypeError("oidc(): profile.emailVerified must be a claim path, not the constant true"));
  });

  it("AuthApiUser has email, and GET /me does not", async () => {
    const w = await emailWorld();
    gh.setProfile({ id: 507, login: "me", name: "Me" });
    gh.setExtraClaims({ email: "me@example.com", email_verified: true });
    const { jar } = await w.signIn("hub");
    const userId = accountOf(w, "hub")?.userId as string;
    const api = createAuthApi(w.storage);
    expect((await api.getUser(userId))?.email).toBe("me@example.com");
    expect((await api.listUsers()).users.map((user) => user.email)).toEqual(["me@example.com"]);

    const sessionName = [...jar.keys()].find((name) => name.endsWith("session")) as string;
    const me = await w.send(new Request(`${PUBLIC_URL}/me`, { headers: { Authorization: `Bearer ${jar.get(sessionName)}` } }));
    expect(me.status).toBe(200);
    const text = await me.text();
    expect(text).not.toContain("me@example.com");
    expect(text).not.toContain("email");
  });

  it("AuthApiUser's email is null for a user without one", async () => {
    const w = await emailWorld();
    gh.setProfile({ id: 508, login: "none", name: "None" });
    await w.signIn("hub");
    const api = createAuthApi(w.storage);
    expect((await api.getUser(accountOf(w, "hub")?.userId as string))?.email).toBeNull();
  });

  it("github() asks for no email scope and stores no email", async () => {
    const url = new URL(
      github().authorizationUrl({ clientId: "c", state: "s", codeChallenge: "x".repeat(43), redirectUri: "https://app.example/cb", nonce: "n", reauthenticate: false }),
    );
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.href).not.toContain("email");

    // Even when GitHub's answer carries an email, github() returns none and none is stored.
    const world = await createWorld();
    world.fake.setExtraClaims({ email: "octo@example.com", email_verified: true });
    await signInThrough(world);
    const [account] = world.adapter.dump("accounts");
    expect(account).toMatchObject({ provider: "github", emailVerified: false });
    expect(account?.email).toBeUndefined();
    expect(world.fake.authorizeRequests.map((request) => request.scope)).toEqual([null]);
  });
});

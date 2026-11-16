// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0044 REQ-0095 REQ-0096 ARC-0042 ARC-0048 TST-0093
// TST-0093, the core half: explicit linking and unlinking, never by email (REQ-0096, ARC-0048, review 11 section F).
// Everything runs through createAuth's handler and the in-memory adapter, with two providers on loopback http (so
// cookies.devMode and a loopback publicUrl): oauth2() against the fake GitHub as "hub" and oidc() against the fake OIDC
// provider as "idp". The storage contract suite's linking cases run on both adapters; the React half is in
// packages/react/test/components. Client credentials are the fakes'.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type AuthCookieJar, createCookies } from "../../src/cookies/index.js";
import { createAuth } from "../../src/create-auth.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import { oidc } from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import { OPERATION_NAMES, type OperationName, type Storage, type Transaction, flows } from "../../src/storage/index.js";
import { DEFAULT_CLOCK_START, type MemoryAdapter, createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";
import { type FakeGithub, createFakeGithub } from "../../test-support/fake-github.js";
import { type FakeOidc, createFakeOidc } from "../../test-support/fake-oidc.js";
import { createTestConfig } from "../../test-support/test-config.js";

const ORIGIN = "http://localhost:3000";
const PUBLIC_URL = `${ORIGIN}/auth`;
const SIGN_IN_FAILED = `${ORIGIN}/sign-in?error=oauth_failed`;
const PROVIDER_ID = /^[a-z][a-z0-9]{1,31}$/;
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
  gh.setProfile({ id: 601, login: "ada", name: "Ada", avatar_url: null });
  gh.setExtraClaims({ email: "same.person@example.com", email_verified: true });
  idp.setUser({ sub: "oidc-user-1", preferred_username: "grace", name: "Grace Hopper", picture: null });
  idp.setIdTokenClaims({ email: "same.person@example.com", email_verified: true });
});

function hubProvider(): Provider {
  return oauth2({
    id: "hub",
    label: "Hub",
    authorizationEndpoint: `${gh.urls.loginBase}/login/oauth/authorize`,
    tokenEndpoint: `${gh.urls.loginBase}/login/oauth/access_token`,
    userinfoEndpoint: `${gh.urls.apiBase}/user`,
    profile: { providerUserId: "id", login: "login", name: "name", email: "email", emailVerified: "email_verified" },
  });
}

function idpProvider(): Provider {
  return oidc({
    id: "idp",
    label: "IdP",
    issuer: idp.urls.issuer,
    authorizationEndpoint: idp.urls.authorizationEndpoint,
    tokenEndpoint: idp.urls.tokenEndpoint,
    jwksUri: idp.urls.jwksUri,
  });
}

type Jar = Map<string, string>;
type ProviderId = "hub" | "idp";

interface SendOptions {
  readonly method?: "GET" | "POST";
  /** The Bearer token; by default the access token in the jar's session cookie, null for none. */
  readonly bearer?: string | null;
  /** The Origin header of a POST; ORIGIN by default, null for none. */
  readonly origin?: string | null;
  readonly body?: string;
}

interface World {
  readonly adapter: MemoryAdapter;
  readonly storage: Storage;
  readonly cookies: AuthCookieJar;
  /** Every storage operation the routes called, by name, in order. */
  readonly calls: OperationName[];
  /** A GET navigation with the jar's cookies and no Authorization header; the jar keeps what the answer sets. */
  get(jar: Jar, url: string): Promise<Response>;
  /** An API request with the jar's cookies and a Bearer token, as the React hooks send one. */
  api(jar: Jar, path: string, options?: SendOptions): Promise<Response>;
}

async function createWorld(): Promise<World> {
  const { config, secrets } = await createTestConfig({
    config: { publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [hubProvider(), idpProvider()] },
    env: {
      EVO_AUTH_HUB_CLIENT_ID: gh.clientId,
      EVO_AUTH_HUB_CLIENT_SECRET: gh.clientSecret,
      EVO_AUTH_IDP_CLIENT_ID: idp.clientId,
      EVO_AUTH_IDP_CLIENT_SECRET: idp.clientSecret,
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
  const calls: OperationName[] = [];
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        calls.push(operation);
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(tx, ...args));
      },
    ]),
  ) as unknown as Storage;
  const cookies = createCookies(config);
  const auth = createAuth(config, secrets, { logger: () => undefined, clock: clockMs });
  const send = async (jar: Jar, request: Request): Promise<Response> => {
    if (jar.size > 0) request.headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
    const response = await auth.handler(request, { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } });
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
    cookies,
    calls,
    get: (jar, url) => send(jar, new Request(url.startsWith("http") ? url : `${PUBLIC_URL}${url}`, { headers: { "user-agent": "Test Browser/1.0" } })),
    api: (jar, path, options = {}) => {
      const method = options.method ?? "POST";
      const headers = new Headers({ "user-agent": "Test Browser/1.0" });
      if (method === "POST") {
        headers.set("content-type", "application/json");
        const origin = options.origin === undefined ? ORIGIN : options.origin;
        if (origin !== null) headers.set("origin", origin);
      }
      const bearer = options.bearer === undefined ? jar.get(cookies.names.session) : options.bearer;
      if (bearer !== null && bearer !== undefined) headers.set("authorization", `Bearer ${bearer}`);
      const init: RequestInit = method === "POST" ? { method, headers, body: options.body ?? "" } : { method, headers };
      return send(jar, new Request(`${PUBLIC_URL}${path}`, init));
    },
  };
}

/** Sends the browser to a fake's authorize URL and returns the callback URL it sends the browser back to. */
async function atProvider(location: string): Promise<string> {
  const response = await fetch(location, { redirect: "manual" });
  const back = response.headers.get("location");
  if (response.status !== 302 || back === null) throw new Error(`test: the fake's authorize step answered ${response.status}`);
  return back;
}

async function signIn(w: World, provider: ProviderId): Promise<Jar> {
  const jar: Jar = new Map();
  const started = await w.get(jar, `/${provider}/start`);
  expect(started.status).toBe(302);
  const done = await w.get(jar, await atProvider(started.headers.get("location") as string));
  expect(done.status).toBe(303);
  expect(done.headers.get("location")).not.toContain("error=");
  return jar;
}

async function reverify(w: World, jar: Jar, provider: ProviderId): Promise<void> {
  const started = await w.get(jar, `/${provider}/start?intent=reverify&redirect=${encodeURIComponent("/profile")}`);
  expect(started.status).toBe(302);
  const done = await w.get(jar, await atProvider(started.headers.get("location") as string));
  expect(done.headers.get("location")).toBe("/profile");
}

const linkBody = (redirect = "/profile"): string => JSON.stringify({ redirect });

/** The link start's provider URL: the POST must answer 200 {url}. */
async function startLink(w: World, jar: Jar, provider: ProviderId, redirect = "/profile"): Promise<string> {
  const started = await w.api(jar, `/${provider}/link`, { body: linkBody(redirect) });
  expect(started.status).toBe(200);
  return ((await started.json()) as { url: string }).url;
}

/** The link start, the provider's authorize step and the callback; returns the callback's response. */
async function link(w: World, jar: Jar, provider: ProviderId): Promise<Response> {
  return w.get(jar, await atProvider(await startLink(w, jar, provider)));
}

const userIdOf = (w: World, provider: string): string | undefined => w.adapter.dump("accounts").find((row) => row.provider === provider)?.userId;
const accountsOf = (w: World, userId: string | undefined) => w.adapter.dump("accounts").filter((row) => row.userId === userId);
const sessionOf = (w: World, jar: Jar) => {
  const uat = jar.get(w.cookies.names.uat) as string;
  const sessionId = uat.slice(uat.indexOf(".") + 1);
  return w.adapter.dump("sessions").find((row) => row.sessionId === sessionId);
};
/** The rows a link or an unlink may write: everything but the rate-limit counters a refusal counts. */
const records = (w: World): string =>
  JSON.stringify([w.adapter.dump("users"), w.adapter.dump("accounts"), w.adapter.dump("sessions"), w.adapter.dump("authEvents")]);
const linkEvents = (w: World) => w.adapter.dump("authEvents").filter((row) => row.type === "account_linked" || row.type === "account_unlinked");
const unlinkBody = (provider: string, providerUserId: string): string => JSON.stringify({ provider, providerUserId });

async function expectRefusal(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.clone().text()).toBe(JSON.stringify({ error: code }));
}

describe("TST-0093: explicit linking, never by email (REQ-0096)", () => {
  it("two sign-ins through two providers with the same verified email make two users, and a link to user B's account is oauth_failed and changes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await signIn(w, "idp");
    expect(w.adapter.dump("users")).toHaveLength(2);
    expect(userIdOf(w, "hub")).not.toBe(userIdOf(w, "idp"));

    await reverify(w, a, "hub");
    const before = records(w);
    const response = await link(w, a, "idp");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
    expect(linkEvents(w)).toEqual([]);
  });

  it("with fresh verification a link adds the account to A, records account_linked, changes no session or cookie but the oauth cookie, and returns with evo_linked=1", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    const userId = userIdOf(w, "hub");
    await reverify(w, a, "hub");
    const sessionBefore = sessionOf(w, a);
    const sessionCookies = [w.cookies.names.session, w.cookies.names.refresh, w.cookies.names.uat].map((name) => a.get(name));
    const sessionCount = w.adapter.dump("sessions").length;

    const started = await w.api(a, "/idp/link", { body: linkBody("/profile?tab=accounts") });
    expect(started.status).toBe(200);
    expect(started.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")))).toEqual([w.cookies.names.oauth]);
    const { url } = (await started.json()) as { url: string };
    const authorizeUrl = new URL(url);
    expect(authorizeUrl.origin).toBe(new URL(idp.urls.authorizationEndpoint).origin);
    // The provider is asked to reauthenticate, as for a reverification (oidc(): prompt=login and max_age=0).
    expect([authorizeUrl.searchParams.get("prompt"), authorizeUrl.searchParams.get("max_age")]).toEqual(["login", "0"]);
    // Starting a link does not use up the reverification.
    expect(sessionOf(w, a)?.lastVerifiedAt).toBe(sessionBefore?.lastVerifiedAt);

    const response = await w.get(a, await atProvider(url));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/profile?tab=accounts&evo_linked=1");
    const lines = response.headers.getSetCookie();
    expect(lines).toHaveLength(1);
    expect(lines[0]?.startsWith(`${w.cookies.names.oauth}=`)).toBe(true);
    expect([w.cookies.names.session, w.cookies.names.refresh, w.cookies.names.uat].map((name) => a.get(name))).toEqual(sessionCookies);
    expect(w.adapter.dump("sessions")).toHaveLength(sessionCount);
    const { lastVerifiedAt: _before, ...restBefore } = sessionBefore ?? {};
    const { lastVerifiedAt, ...restAfter } = sessionOf(w, a) ?? {};
    expect(restAfter).toEqual(restBefore);
    expect(lastVerifiedAt).toBeUndefined();

    expect(accountsOf(w, userId).map((row) => [row.provider, row.providerUserId])).toEqual([
      ["hub", "601"],
      ["idp", "oidc-user-1"],
    ]);
    const events = linkEvents(w);
    expect(events.map(({ type, userId: who, provider, providerUserId, sessionId }) => ({ type, who, provider, providerUserId, sessionId }))).toEqual([
      { type: "account_linked", who: userId, provider: "idp", providerUserId: "oidc-user-1", sessionId: undefined },
    ]);
    for (const event of events) {
      expect(event.provider).toMatch(PROVIDER_ID);
      expect(event.providerUserId?.length).toBeGreaterThanOrEqual(1);
      expect(event.providerUserId?.length).toBeLessThanOrEqual(255);
      expect(accountsOf(w, userId).some((row) => row.provider === event.provider && row.providerUserId === event.providerUserId)).toBe(true);
    }

    // Both accounts reach A.
    await signIn(w, "idp");
    await signIn(w, "hub");
    expect(w.adapter.dump("users")).toHaveLength(1);
  });

  it("a completed link clears lastVerifiedAt, so a second link without a fresh reverification is refused", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    expect((await link(w, a, "idp")).headers.get("location")).toBe("/profile?evo_linked=1");
    const before = records(w);
    const again = await w.api(a, "/idp/link", { body: linkBody() });
    await expectRefusal(again, 403, "reverification_required");
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(records(w)).toBe(before);
  });

  it("two links started on one reverification: the second to complete is oauth_failed and writes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    // Both starts pass on the same reverification; the second start's cookie replaces the first's, so the second is
    // the one this browser can complete after another tab's link has used the reverification up.
    const first = await startLink(w, a, "idp");
    const firstJar: Jar = new Map(a);
    const second = await startLink(w, a, "idp");
    expect((await w.get(firstJar, await atProvider(first))).headers.get("location")).toBe("/profile?evo_linked=1");
    gh.setProfile({ id: 699 });
    const before = records(w);
    const response = await w.get(a, await atProvider(second));
    // The same account again would be a no-op; the reverification is gone, so even that is refused.
    expect(response.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
  });

  it("a link attempt replayed after it completed writes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const url = await startLink(w, a, "idp");
    const kept: Jar = new Map(a);
    const back = await atProvider(url);
    expect((await w.get(a, back)).headers.get("location")).toBe("/profile?evo_linked=1");
    const before = records(w);
    const replayed = await w.get(kept, back);
    expect(replayed.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
  });

  it("a link callback whose sealed session has ended is oauth_failed and writes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const url = await startLink(w, a, "idp");
    await w.storage.revokeSession(sessionOf(w, a)?.sessionId as string, "self");
    const before = records(w);
    const response = await w.get(a, await atProvider(url));
    expect(response.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
    expect(linkEvents(w)).toEqual([]);
  });

  it("a link callback whose user has since been banned is oauth_failed and writes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const url = await startLink(w, a, "idp");
    await w.storage.banUser(userIdOf(w, "hub") as string);
    const before = records(w);
    const response = await w.get(a, await atProvider(url));
    expect(response.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
    expect(linkEvents(w)).toEqual([]);
  });

  it("a second account at a provider the user already holds one at is oauth_failed and writes nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    gh.setProfile({ id: 602, login: "ada-two" });
    const before = records(w);
    const response = await link(w, a, "hub");
    expect(response.headers.get("location")).toBe(SIGN_IN_FAILED);
    expect(records(w)).toBe(before);
  });

  it("a link to the account the user already holds changes nothing, records nothing, and still returns with evo_linked=1", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const before = records(w);
    const response = await link(w, a, "hub");
    expect(response.headers.get("location")).toBe("/profile?evo_linked=1");
    expect(records(w)).toBe(before);
    expect(linkEvents(w)).toEqual([]);
  });
});

describe("TST-0093: the link start is a same-origin POST (review 11 section F)", () => {
  it("without a Bearer token it is 401 with no storage call and no cookie", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    w.calls.length = 0;
    const response = await w.api(a, "/idp/link", { bearer: null, body: linkBody() });
    await expectRefusal(response, 401, "unauthenticated");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(w.calls).toEqual([]);
  });

  it("from another Origin, or with none, it is 403 origin_refused with no storage call and no cookie", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    w.calls.length = 0;
    for (const origin of ["https://evil.example", "null", null]) {
      const response = await w.api(a, "/idp/link", { origin, body: linkBody() });
      await expectRefusal(response, 403, "origin_refused");
      expect(response.headers.getSetCookie()).toEqual([]);
    }
    expect(w.calls).toEqual([]);
  });

  it("without fresh verification it is 403 reverification_required, writes nothing and sets no cookie", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    const before = JSON.stringify([records(w), w.adapter.dump("rateLimits")]);
    const response = await w.api(a, "/idp/link", { body: linkBody() });
    await expectRefusal(response, 403, "reverification_required");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(JSON.stringify([records(w), w.adapter.dump("rateLimits")])).toBe(before);
    // A stale reverification is the same refusal.
    await reverify(w, a, "hub");
    clock.advance(600_001);
    // The access token has expired by now; a client refreshes it, which leaves lastVerifiedAt as it was.
    expect((await w.api(a, "/token", { bearer: null })).status).toBe(200);
    await expectRefusal(await w.api(a, "/idp/link", { body: linkBody() }), 403, "reverification_required");
  });

  it("for an unknown provider it is 404 not_found", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    await expectRefusal(await w.api(a, "/nope/link", { body: linkBody() }), 404, "not_found");
  });

  it("a body that is not exactly {redirect} is 400 invalid_request; a redirect that is not a relative path falls back", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    for (const body of ["", "[]", "{}", '{"redirect":1}', '{"redirect":"/a","extra":1}', '{"redirect":"/a","redirect":"/b"}']) {
      await expectRefusal(await w.api(a, "/idp/link", { body }), 400, "invalid_request");
    }
    const url = await startLink(w, a, "idp", "https://evil.example/steal");
    expect((await w.get(a, await atProvider(url))).headers.get("location")).toBe("/?evo_linked=1");
  });

  it("the GET start with intent=link is 400 invalid_request and sets no cookie, even right after a reverification", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const before = records(w);
    const response = await w.get(a, `/idp/start?intent=link&redirect=${encodeURIComponent("/profile")}`);
    await expectRefusal(response, 400, "invalid_request");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(records(w)).toBe(before);
  });
});

describe("TST-0093: unlinking (REQ-0044, ARC-0048)", () => {
  it("unlinks one of two accounts and recomputes the display email, refuses the last with 400 and B's account and a missing one with 404", async () => {
    const w = await createWorld();
    gh.setExtraClaims({ email: "hub@example.com", email_verified: true });
    const a = await signIn(w, "hub");
    const userId = userIdOf(w, "hub");
    await reverify(w, a, "hub");
    idp.setIdTokenClaims({ email: "idp@example.com", email_verified: true });
    await link(w, a, "idp");
    gh.setProfile({ id: 777, login: "bee" });
    await signIn(w, "hub");
    const bAccount = w.adapter.dump("accounts").find((row) => row.providerUserId === "777");
    expect(bAccount?.userId).not.toBe(userId);

    // The link used the reverification up, so the unlink asks for a new one.
    await expectRefusal(await w.api(a, "/account/unlink", { body: unlinkBody("hub", "601") }), 403, "reverification_required");
    await reverify(w, a, "idp");
    await expectRefusal(await w.api(a, "/account/unlink", { body: unlinkBody("hub", "777") }), 404, "not_found");
    await expectRefusal(await w.api(a, "/account/unlink", { body: unlinkBody("hub", "missing") }), 404, "not_found");
    expect(w.adapter.dump("accounts")).toHaveLength(3);

    const done = await w.api(a, "/account/unlink", { body: unlinkBody("hub", "601") });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ done: true });
    expect(done.headers.getSetCookie()).toEqual([]);
    expect(accountsOf(w, userId).map((row) => row.provider)).toEqual(["idp"]);
    expect(w.adapter.dump("users").find((row) => row._id === userId)?.email).toBe("idp@example.com");
    const unlinked = linkEvents(w).filter((row) => row.type === "account_unlinked");
    expect(unlinked.map(({ userId: who, provider, providerUserId, sessionId }) => ({ who, provider, providerUserId, sessionId }))).toEqual([
      { who: userId, provider: "hub", providerUserId: "601", sessionId: undefined },
    ]);

    const before = records(w);
    await expectRefusal(await w.api(a, "/account/unlink", { body: unlinkBody("idp", "oidc-user-1") }), 400, "invalid_request");
    expect(records(w)).toBe(before);
  });

  it("is refused without a Bearer token, from another Origin and for a malformed body, writing nothing", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    const before = records(w);
    await expectRefusal(await w.api(a, "/account/unlink", { bearer: null, body: unlinkBody("hub", "601") }), 401, "unauthenticated");
    await expectRefusal(await w.api(a, "/account/unlink", { origin: "https://evil.example", body: unlinkBody("hub", "601") }), 403, "origin_refused");
    for (const body of ["", "{}", '{"provider":"hub"}', '{"provider":"Hub","providerUserId":"601"}', '{"provider":"hub","providerUserId":""}', `{"provider":"hub","providerUserId":"${"x".repeat(256)}"}`, '{"provider":"hub","providerUserId":"601","providerUserId":"602"}']) {
      await expectRefusal(await w.api(a, "/account/unlink", { body }), 400, "invalid_request");
    }
    expect(records(w)).toBe(before);
  });
});

describe("TST-0093: GET /me", () => {
  it("lists accounts with providerUserId, and nothing in it carries an event's fields", async () => {
    const w = await createWorld();
    const a = await signIn(w, "hub");
    await reverify(w, a, "hub");
    await link(w, a, "idp");
    expect(linkEvents(w)).toHaveLength(1);
    const response = await w.api(a, "/me", { method: "GET" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, Record<string, unknown> & { accounts?: never }> & { accounts: Record<string, unknown>[] };
    expect(Object.keys(body).sort()).toEqual(["accounts", "secondFactor", "session", "user"]);
    expect(Object.keys(body.user ?? {}).sort()).toEqual(["avatarUrl", "createdAt", "displayName", "id", "publicMetadata", "username"]);
    expect(Object.keys(body.session ?? {}).sort()).toEqual(["expiresAt", "id"]);
    for (const account of body.accounts) expect(Object.keys(account).sort()).toEqual(["linkedAt", "login", "provider", "providerUserId"]);
    expect(body.accounts.map((account) => [account.provider, account.providerUserId])).toEqual([
      ["hub", "601"],
      ["idp", "oidc-user-1"],
    ]);
    const text = JSON.stringify(body);
    for (const word of ["account_linked", "account_unlinked", '"type"', "sessionId", "actorUserId", "email", '"at"']) expect(text).not.toContain(word);
  });
});

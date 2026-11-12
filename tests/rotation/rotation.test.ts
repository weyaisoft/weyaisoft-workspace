// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0057 REQ-0084 REQ-0085 REQ-0086 ARC-0025 ARC-0038 IMP-0049 TST-0069 TST-0070 TST-0071
// TST-0070: replacing EVO_AUTH_SECRET has exactly the effects the rotation page states (REQ-0084). A deployment is built
// through createAuth over the in-memory adapter with a fake clock and the fake GitHub: a user signs in, mints an access
// token and starts a second sign-in, so a sealed sign-in cookie exists. A second createAuth is then built on the same
// storage from secrets that differ only in the master secret, and each effect is its own case, driven through
// auth.handler wherever a route exists for the step: the earlier sealed cookie is refused with the generic refusal; the
// existing session's refresh value is junk, so the storage sees no call and the session row is untouched and not
// revoked; an access token minted before the change verifies until it expires and not after; and requests from one
// address land in a different limiter row, which counts from zero. The control repeats every step with the master
// secret unchanged, so each refusal is caused by the change and nothing else.
//
// The test imports core by relative path, not as @evo-auth/core: the workspace package is not a dependency of the
// repository root, so the name does not resolve from here, and its built output leaves out the fake GitHub and the test
// configuration that the core tests share. The relative imports run the same source the core tests run, with no build.
// Every key and secret is generated here or by the test configuration; none is written down.

import { afterEach, describe, expect, it } from "vitest";
import { createCookies } from "../../packages/core/src/cookies/index.js";
import { createAuth } from "../../packages/core/src/create-auth.js";
import { base64urlEncode, randomBytes } from "../../packages/core/src/crypto/index.js";
import { HANDLER_STORAGE_OPERATIONS } from "../../packages/core/src/handler/index.js";
import { fromEnv } from "../../packages/core/src/secrets/index.js";
import { OPERATION_NAMES, type Storage } from "../../packages/core/src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, githubForTesting } from "../../packages/core/src/testing/index.js";
import { createFakeGithub, createTestConfig, type FakeGithub } from "../../packages/core/test-support/index.js";

const SECOND = 1000;
const ORIGIN = "https://app.example.com";
const BASE = `${ORIGIN}/auth`;
const ADDRESS = "203.0.113.7";

type Handler = ReturnType<typeof createAuth>["handler"];

const fakes: FakeGithub[] = [];
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.stop();
});

/** A storage that passes every operation to the adapter and counts each call it is given. */
function countingStorage(adapter: Storage): { readonly storage: Storage; readonly calls: string[] } {
  const calls: string[] = [];
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((name) => [
      name,
      (...args: unknown[]) => {
        calls.push(name);
        return (adapter[name] as (...given: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as Storage;
  return { storage, calls };
}

async function deployment() {
  const fake = createFakeGithub();
  fakes.push(fake);
  const urls = await fake.start();
  const { config, secrets, env } = await createTestConfig({
    config: { providers: [githubForTesting({ loginBase: urls.loginBase, apiBase: urls.apiBase })], refresh: { reuseGraceSeconds: 30 } },
    env: { EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret },
  });
  const clock = createMemoryClock();
  const adapter = createMemoryAdapter({
    clock,
    settings: {
      sessionLifetimeSeconds: config.session.lifetimeSeconds,
      refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
      authEventsRetentionSeconds: config.authEvents.retentionSeconds,
      signInAccountLimit: config.rateLimits.sign_in_account,
      sessionRefreshLimit: config.rateLimits.session_refresh,
    },
  });
  const { storage, calls } = countingStorage(adapter);
  const handlerFor = (given: typeof secrets): Handler => createAuth(config, given, { clock: () => clock.now() }).handler;
  return { config, secrets, env, clock, adapter, storage, calls, cookies: createCookies(config), handlerFor };
}

type Deployment = Awaited<ReturnType<typeof deployment>>;

/** One browser: the cookies it holds, by name, and the connection address its requests come from. */
class Client {
  readonly jar = new Map<string, string>();

  constructor(
    private readonly world: Deployment,
    readonly address: string = ADDRESS,
  ) {}

  header(): string | null {
    return this.jar.size === 0 ? null : [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  /** Sends a request to the handler over the deployment's storage and keeps the cookies it sets. `url` is a path under the auth base or a full URL. */
  async send(handler: Handler, url: string, options: { method?: string; bearer?: string; cookie?: string | null } = {}): Promise<Response> {
    const method = options.method ?? "GET";
    const headers = new Headers({ "user-agent": "Rotation Test Browser/1.0" });
    if (method === "POST") headers.set("origin", ORIGIN);
    const cookie = options.cookie === undefined ? this.header() : options.cookie;
    if (cookie !== null) headers.set("cookie", cookie);
    if (options.bearer !== undefined) headers.set("authorization", `Bearer ${options.bearer}`);
    const target = url.startsWith("http") ? url : `${BASE}${url}`;
    const response = await handler(new Request(target, { method, headers }), {
      storage: this.world.storage,
      connectionAddress: { source: "connection", address: this.address },
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      if (/; Max-Age=0(;|$)/.test(line)) this.jar.delete(name);
      else this.jar.set(name, pair.slice(at + 1));
    }
    return response;
  }
}

/** The fake GitHub's side of a sign-in: follows its authorize URL and returns the callback URL it sends the browser to. */
async function authorize(location: string): Promise<string> {
  const response = await fetch(location, { redirect: "manual" });
  const back = response.headers.get("location");
  if (response.status !== 302 || back === null) throw new Error("test: the fake GitHub did not redirect back");
  return back;
}

/** The state every case starts from, before the master secret changes (or does not). */
async function scenario(change: "replaced" | "unchanged") {
  const world = await deployment();
  const before = world.handlerFor(world.secrets);
  const client = new Client(world);

  // A sign-in: start, the provider, the callback. One session exists afterwards.
  const started = await client.send(before, "/github/start");
  expect(started.status).toBe(302);
  const signedIn = await client.send(before, await authorize(started.headers.get("location") as string));
  expect(signedIn.status).toBe(303);
  expect(world.adapter.dump("sessions")).toHaveLength(1);

  // An access token minted through the refresh route.
  const minted = await client.send(before, "/token", { method: "POST" });
  expect(minted.status).toBe(200);
  const { accessToken, expiresAt } = (await minted.json()) as { accessToken: string; expiresAt: number };

  // A second sign-in, started and sent to the provider: the sealed sign-in cookie is in the browser, and the provider's
  // answer is the callback URL the browser would follow next.
  const second = await client.send(before, "/github/start");
  expect(second.status).toBe(302);
  expect(client.jar.has(world.cookies.names.oauth)).toBe(true);
  const callbackUrl = await authorize(second.headers.get("location") as string);

  world.clock.advance(10 * SECOND);

  // The second createAuth, on the same storage: the same secrets with another master secret, or the same master secret.
  const after = world.handlerFor(
    change === "replaced" ? fromEnv({ ...world.env, EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)) }, "auth") : fromEnv(world.env, "auth"),
  );
  return { ...world, before, after, client, accessToken, expiresAt, callbackUrl };
}

type Scenario = Awaited<ReturnType<typeof scenario>>;

/**
 * The storage operations each flow calls, by name and in order, as the controls (master secret unchanged) show them. A
 * wrapper that stops counting any of these makes a control fail, so a refusal case that expects no call cannot pass on
 * a wrapper that sees nothing.
 */
const SIGN_IN_CALLS = ["hitRateLimit", "completeSignIn"];
const REFRESH_CALLS = ["exchangeRefresh"];
const READ_CALLS = ["hitRateLimit", "checkSession", "getSelf"];

/** The storage operations called since `mark` (a length of s.calls), in order. */
function usedSince(s: Scenario, mark: number): string[] {
  return s.calls.slice(mark);
}

function sessionsJson(s: Scenario): string {
  return JSON.stringify(s.adapter.dump("sessions"));
}

function selfReadRows(s: Scenario) {
  return s.adapter.dump("rateLimits").filter((row) => row.key.startsWith("self_read:"));
}

describe("replacing EVO_AUTH_SECRET (TST-0070, REQ-0084)", () => {
  it("refuses the earlier sealed sign-in cookie with the generic refusal", async () => {
    const s = await scenario("replaced");
    const callsBefore = s.calls.length;
    const sessionsBefore = sessionsJson(s);

    const response = await s.client.send(s.after, s.callbackUrl);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(new URL(`${s.config.signInUrl}?error=oauth_failed`, s.config.publicUrl).href);
    expect(response.headers.getSetCookie()).toEqual([s.cookies.clearOAuth()]);
    expect(s.calls.length).toBe(callsBefore);
    expect(sessionsJson(s)).toBe(sessionsBefore);
  });

  it("treats the existing session's refresh value as junk: no storage call, no change to the row, no revocation, so it no longer refreshes", async () => {
    const s = await scenario("replaced");
    const callsBefore = s.calls.length;
    const sessionsBefore = sessionsJson(s);
    const cookieBefore = s.client.header();

    const response = await s.client.send(s.after, "/token", { method: "POST" });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_refresh" });
    expect(response.headers.getSetCookie()).toEqual([...s.cookies.signedOut()]);
    // The storage was not called at all for it, and the session row is exactly as it was.
    expect(s.calls.length).toBe(callsBefore);
    expect(sessionsJson(s)).toBe(sessionsBefore);
    const [session] = s.adapter.dump("sessions");
    expect(session?.revokedAt).toBeUndefined();
    expect(session?.revokeReason).toBeUndefined();
    // The session was not revoked: the same cookies still refresh under the first master secret.
    const restored = await s.client.send(s.before, "/token", { method: "POST", cookie: cookieBefore });
    expect(restored.status).toBe(200);
  });

  it("keeps an access token minted before the change valid until it expires, and refuses it after", async () => {
    const s = await scenario("replaced");

    const soon = await s.client.send(s.after, "/me", { bearer: s.accessToken });
    expect(soon.status).toBe(200);

    s.clock.set(s.expiresAt - SECOND);
    const lastSecond = await s.client.send(s.after, "/me", { bearer: s.accessToken });
    expect(lastSecond.status).toBe(200);

    s.clock.set(s.expiresAt + (s.config.clockSkewSeconds + 1) * SECOND);
    const expired = await s.client.send(s.after, "/me", { bearer: s.accessToken });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "unauthenticated" });
  });

  it("puts requests from one address in a different limiter row, which counts from zero", async () => {
    const s = await scenario("replaced");
    for (let hit = 0; hit < 3; hit += 1) expect((await s.client.send(s.before, "/me", { bearer: s.accessToken })).status).toBe(200);
    const [old] = selfReadRows(s);
    expect(old?.count).toBe(3);

    expect((await s.client.send(s.after, "/me", { bearer: s.accessToken })).status).toBe(200);

    const rows = selfReadRows(s);
    expect(rows).toHaveLength(2);
    const [first, replacement] = rows;
    expect(replacement?.key).not.toBe(first?.key);
    expect(first?.count).toBe(3);
    expect(replacement?.count).toBe(1);
  });
});

describe("control: EVO_AUTH_SECRET unchanged, the same steps succeed", () => {
  it("opens the earlier sealed sign-in cookie and signs the user in", async () => {
    const s = await scenario("unchanged");
    const mark = s.calls.length;

    const response = await s.client.send(s.after, s.callbackUrl);

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.getSetCookie()).toHaveLength(4);
    expect(usedSince(s, mark)).toEqual(SIGN_IN_CALLS);
    expect(s.adapter.dump("sessions")).toHaveLength(2);
  });

  it("refreshes the existing session", async () => {
    const s = await scenario("unchanged");
    const mark = s.calls.length;
    const [before] = s.adapter.dump("sessions");

    const response = await s.client.send(s.after, "/token", { method: "POST" });

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(3);
    expect(usedSince(s, mark)).toEqual(REFRESH_CALLS);
    const [row] = s.adapter.dump("sessions");
    expect(row?.currentGeneration).toBe((before?.currentGeneration ?? 0) + 1);
  });

  it("keeps an access token valid until it expires, and refuses it after", async () => {
    const s = await scenario("unchanged");
    const mark = s.calls.length;

    const soon = await s.client.send(s.after, "/me", { bearer: s.accessToken });
    expect(soon.status).toBe(200);

    s.clock.set(s.expiresAt - SECOND);
    expect((await s.client.send(s.after, "/me", { bearer: s.accessToken })).status).toBe(200);
    expect(usedSince(s, mark)).toEqual([...READ_CALLS, ...READ_CALLS]);

    // An expired token is refused before the storage is asked anything.
    const markExpired = s.calls.length;
    s.clock.set(s.expiresAt + (s.config.clockSkewSeconds + 1) * SECOND);
    const expired = await s.client.send(s.after, "/me", { bearer: s.accessToken });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "unauthenticated" });
    expect(usedSince(s, markExpired)).toEqual([]);
  });

  it("counts requests from one address in the same limiter row", async () => {
    const s = await scenario("unchanged");
    const mark = s.calls.length;
    for (let hit = 0; hit < 3; hit += 1) expect((await s.client.send(s.before, "/me", { bearer: s.accessToken })).status).toBe(200);
    const [old] = selfReadRows(s);
    expect(old?.count).toBe(3);

    expect((await s.client.send(s.after, "/me", { bearer: s.accessToken })).status).toBe(200);

    const rows = selfReadRows(s);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.key).toBe(old?.key);
    expect(rows[0]?.count).toBe(4);
    expect(usedSince(s, mark)).toEqual([...READ_CALLS, ...READ_CALLS, ...READ_CALLS, ...READ_CALLS]);
  });
});

describe("the storage wrapper", () => {
  it("is built from every operation name core lists, and from no other", async () => {
    const world = await deployment();
    expect(Object.keys(world.storage)).toEqual([...OPERATION_NAMES]);
    for (const name of HANDLER_STORAGE_OPERATIONS) expect(Object.keys(world.storage)).toContain(name);
    for (const name of [...SIGN_IN_CALLS, ...REFRESH_CALLS, ...READ_CALLS]) expect(OPERATION_NAMES).toContain(name);
  });
});

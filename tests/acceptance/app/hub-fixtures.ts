// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0107 REQ-0108 REQ-0109 REQ-0110 REQ-0111 REQ-0112 ARC-0025 ARC-0056 TST-0104 TST-0105
// The Playwright fixtures of the hub's acceptance cases. One hub stack (hub-stack.ts) per worker, started before the
// worker's first case and stopped after its last. The option hubApp picks the app copy on port 3000, hubProviders
// the hub's providers (the fake GitHub alone, or the fake OIDC provider beside it for the sign-in page's cases) and
// hubPasskeys whether passkeys are on at the hub (the passkey cases); a spec
// sets them with test.use, and since they are worker options, cases of another copy or another hub, and every case of
// the main stack, run in a worker of their own, so port 3000 is never wanted by two stacks at once. Every browser context fails its case on a
// page error, a Content-Security-Policy violation or an unexpected console error, as in fixtures.ts.

import { createHash, randomBytes } from "node:crypto";
import { type BrowserContext, type BrowserContextOptions, type Page, test as base, expect } from "@playwright/test";
import { type FakeUser, type Guard, clickWhenHydrated, instrument, settle } from "./fixtures.js";
import { HUB_ORIGIN, HUB_PROVIDER, HUB_URL, type HubAppKind, type HubProviders, type HubStack, startHubStack } from "./hub-stack.js";
import { APP_ORIGIN, AVATAR_URL, PORT_WAIT_LIMIT_MS } from "./stack.js";

export { expect };

interface TestFixtures {
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guards: Guard[];
}

interface WorkerFixtures {
  /** Which app copy runs on port 3000. */
  hubApp: HubAppKind;
  /** The hub's providers. */
  hubProviders: HubProviders;
  /** Whether passkeys are on at the hub. */
  hubPasskeys: boolean;
  hub: HubStack;
}

async function warmUp(browser: import("@playwright/test").Browser, hub: HubStack): Promise<void> {
  // Vite optimises its dependencies when a page first asks for them and can reload that page once; two passes over every
  // page of both servers settle them before a case starts.
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (let pass = 0; pass < 2; pass++) {
      for (const origin of [hub.hubOrigin, hub.origin, ...(hub.secondOrigin === undefined ? [] : [hub.secondOrigin])]) {
        for (const path of ["/", "/sign-in", "/protected", "/profile"]) {
          await page.goto(`${origin}${path}`, { waitUntil: "networkidle", timeout: 120_000 });
        }
      }
    }
  } finally {
    await context.close();
  }
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  hubApp: ["hub-only", { scope: "worker", option: true }],
  hubProviders: ["github", { scope: "worker", option: true }],
  hubPasskeys: [false, { scope: "worker", option: true }],

  hub: [
    async ({ browser, hubApp, hubProviders, hubPasskeys }, use) => {
      const hub = await startHubStack(hubApp, hubProviders, hubPasskeys);
      try {
        await warmUp(browser, hub);
        console.log(`hub stack (${hubApp}, hub providers ${hubProviders}${hubPasskeys ? ", passkeys on" : ""}): started in ${JSON.stringify(hub.timings)} s; ${hub.bindCheck}`);
        await use(hub);
      } finally {
        await hub.stop();
      }
    },
    { scope: "worker", timeout: 600_000 + 2 * PORT_WAIT_LIMIT_MS },
  ],

  baseURL: async ({ hub }, use) => {
    await use(hub.origin);
  },

  guards: async ({ hub }, use, testInfo) => {
    const guards: Guard[] = [];
    await use(guards);
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("server-output", { body: hub.serverOutput().slice(-12_000), contentType: "text/plain" });
      await testInfo.attach("hub-log", { body: hub.hubLog().slice(-8_000), contentType: "text/plain" });
      await testInfo.attach("app-log", { body: hub.appLog().slice(-8_000), contentType: "text/plain" });
    }
    const expected = guards.flatMap((guard) => guard.expected);
    if (expected.length > 0) await testInfo.attach("expected-console-lines", { body: expected.join("\n"), contentType: "text/plain" });
    const problems = guards.flatMap((guard) => guard.problems);
    expect(problems, "the browser reported something the product does not cause on purpose").toEqual([]);
  },

  context: async ({ context, guards }, use) => {
    guards.push(await instrument(context));
    await use(context);
  },

  newContext: async ({ browser, hub, guards, viewport, userAgent, deviceScaleFactor }, use) => {
    const made: BrowserContext[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL: hub.origin, viewport, userAgent, deviceScaleFactor, ...options });
      guards.push(await instrument(context));
      made.push(context);
      return context;
    });
    for (const context of made) await context.close();
  },
});

// ---- helpers the hub's specs share ----

/** The name of the hub's button on the app's sign-in card. */
export const HUB_BUTTON = `Sign in with ${HUB_PROVIDER.label}`;

/** Sets a fake GitHub to answer as this user from now on. */
export function answerAs(github: { setProfile(profile: Record<string, unknown>): void }, user: FakeUser): void {
  github.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL });
}

/** Waits for the signed-in header of this user on the page. */
export async function expectSignedIn(page: Page, user: FakeUser): Promise<void> {
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/**
 * Signs the page in to an app through the hub: the app's sign-in card, its hub button, then whatever the hub needs
 * (its own GitHub sign-in when it has no session for this browser). The hub's GitHub answers as user. The app is the
 * one on port 3000 unless origin names another.
 */
export async function signInThroughHub(page: Page, hub: HubStack, user: FakeUser, to = "/", origin = hub.origin): Promise<void> {
  answerAs(hub.hubGithub, user);
  await page.goto(`${origin}/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: HUB_BUTTON }));
  await page.waitForURL((url) => url.origin === origin && url.pathname === to, { timeout: 60_000 });
  await expectSignedIn(page, user);
}

/** Signs the page in to the hub itself, on the hub's own sign-in page, with the hub's GitHub answering as user. */
export async function signInAtHub(page: Page, hub: HubStack, user: FakeUser): Promise<void> {
  answerAs(hub.hubGithub, user);
  await page.goto(`${HUB_ORIGIN}/sign-in?redirect=%2F`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.waitForURL((url) => url.origin === HUB_ORIGIN && url.pathname === "/", { timeout: 60_000 });
  await expectSignedIn(page, user);
}

/** Signs the page out through the account menu of whichever site it shows. */
export async function signOutHere(page: Page, user: FakeUser): Promise<void> {
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${user.name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await settle(page);
}

/** What GET {basePath}/me answers on the page's own origin, with an access token from that origin's POST /auth/token. */
export interface Me {
  readonly user: { readonly id: string; readonly displayName: string };
  readonly accounts: readonly { readonly provider: string; readonly providerUserId: string; readonly login: string }[];
}

/** The signed-in user of the page's own origin, read as the app's own client reads it; throws when it is signed out. */
export async function meOf(page: Page): Promise<Me> {
  const result = await page.evaluate(async () => {
    const token = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    if (token.status !== 200) return { status: token.status, body: null };
    const { accessToken } = (await token.json()) as { accessToken: string };
    const me = await fetch("/auth/me", { headers: { authorization: `Bearer ${accessToken}` } });
    return { status: me.status, body: me.status === 200 ? ((await me.json()) as unknown) : null };
  });
  if (result.status !== 200 || result.body === null) throw new Error(`GET /auth/me on ${new URL(page.url()).origin} answered ${result.status}`);
  return result.body as Me;
}

/**
 * The status POST /auth/token answers on the page's own origin: 200 signed in, 401 not. The body is read to its end, so
 * the request is finished and the page can reach network idle.
 */
export async function tokenStatus(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status;
  });
}

/** The context's cookies on one host, by name. */
export async function cookiesOn(context: BrowserContext, host: string): Promise<Map<string, string>> {
  return new Map((await context.cookies()).filter((cookie) => cookie.domain === host).map((cookie) => [cookie.name, cookie.value]));
}

/** Where the hub sends the browser for this authorize request, asked with the browser's cookies (its hub session). */
export async function hubAnswer(context: BrowserContext, authorize: URL): Promise<URL> {
  const response = await context.request.get(authorize.href, { maxRedirects: 0 });
  expect(response.status(), "the hub answers an authorize request with a redirect").toBe(303);
  return new URL(response.headers()["location"] ?? "");
}

/**
 * The app's start of a sign-in through the hub, the request its hub button navigates to, sent with the browser's
 * cookie jar: the app sets its flow cookie in the browser and answers with the authorize request for the hub.
 */
export async function appStart(context: BrowserContext): Promise<URL> {
  const response = await context.request.get(`${APP_ORIGIN}/auth/${HUB_PROVIDER.id}/start?redirect=%2F`, { maxRedirects: 0 });
  expect(response.status(), "the app's start answers with a redirect to the hub").toBe(302);
  const authorize = new URL(response.headers()["location"] ?? "");
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${HUB_URL}/oidc/authorize`);
  return authorize;
}

/**
 * The claims of an id_token the hub issues for a client origin, asked as that client would ask, by the test's own HTTP
 * client with the browser's cookies (its hub session): an authorize request with the client's callback and a fresh PKCE
 * pair, then the token request for the code. The code goes nowhere else.
 */
export async function idTokenClaimsFor(context: BrowserContext, clientOrigin: string): Promise<Record<string, unknown>> {
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(`${HUB_URL}/oidc/authorize`);
  const redirectUri = `${clientOrigin}/auth/${HUB_PROVIDER.id}/callback`;
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: clientOrigin,
    redirect_uri: redirectUri,
    scope: "openid profile email",
    state: randomBytes(16).toString("base64url"),
    nonce: randomBytes(16).toString("base64url"),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  })) {
    authorize.searchParams.set(name, value);
  }
  const code = (await hubAnswer(context, authorize)).searchParams.get("code");
  if (code === null) throw new Error("the hub issued no code");
  const response = await fetch(`${HUB_URL}/oidc/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientOrigin, code_verifier: verifier }).toString(),
  });
  expect(response.status, "the hub answers the token request").toBe(200);
  const idToken = ((await response.json()) as { id_token: string }).id_token;
  return JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
}

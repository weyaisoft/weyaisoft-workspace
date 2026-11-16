// The Playwright fixtures of the React Router example's browser cases (TST-0244). One React Router stack
// (react-router-stack.ts) per worker, started before the worker's first case and stopped after its last; its fixtures are
// its own, so its cases run in a worker of their own and no two stacks want a port at once. A spec file names the setup
// its cases run in with test.use({ routerSetup }) (the example's server.ts on a production build unless it says
// otherwise); before each case the app is moved to that setup if it is not there, and under the development server its
// pages are loaded once so Vite has compiled them. Every browser context fails its case on a page error, a
// Content-Security-Policy violation or an unexpected console error, as in fixtures.ts.

import { type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page, test as base, expect } from "@playwright/test";
import { type FakeUser, type Guard, clickWhenHydrated, instrument, settle } from "./fixtures.js";
import { type RouterSetup, type RouterStack, isDevelopment, startRouterStack } from "./react-router-stack.js";
import { AVATAR_URL, PORT_WAIT_LIMIT_MS } from "./stack.js";

export { expect };

interface TestFixtures {
  routerSetup: RouterSetup;
  inSetup: void;
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guards: Guard[];
}

interface WorkerFixtures {
  rr: RouterStack;
}

/**
 * Under the development server, loads each page once, twice over, so Vite has compiled it and optimised its
 * dependencies before a case is timed: compiled on demand by a case's first visit, a newly optimised dependency makes
 * Vite reload the page in the middle of that case. Each load gets a tab of its own, closed after it. The resource routes
 * a sign-in reaches (the auth route and the webhook receiver) and the mailbox's intake are compiled too, each by one
 * request outside any page; any status will do.
 */
export async function warmUp(browser: Browser, rr: RouterStack): Promise<void> {
  if (!isDevelopment(rr.current())) return;
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const at = `${rr.origin}${rr.base()}`;
  try {
    for (let pass = 0; pass < 2; pass++) {
      for (const path of ["/", "/sign-in", "/sign-up", "/protected", "/users", "/profile", "/mailbox", "/probe/streamed", "/probe/account", "/nope"]) {
        const page = await context.newPage();
        await page.goto(`${at}${path}`, { waitUntil: "networkidle", timeout: 180_000 });
        await page.close();
      }
    }
    await context.request.post(`${at}/auth/token`, { maxRedirects: 0, timeout: 180_000 });
    await context.request.post(`${at}/webhooks/evo-auth`, { data: "{}", maxRedirects: 0, timeout: 180_000 });
    await context.request.post(`${at}/dev/mailbox`, { data: "{}", maxRedirects: 0, timeout: 180_000 });
    await context.request.get(`${at}/probe/me`, { maxRedirects: 0, timeout: 180_000 });
  } finally {
    await context.close();
  }
}

/**
 * React Router issue 15603 under the development server (review 22 D9): the critical-CSS links are rendered with the
 * nonce on the server and without it in the browser, and React reports the hydration mismatch as a console error. The
 * page hydrates and works; a production build prints nothing. Only a mismatch report whose every differing line is a
 * nonce is matched: a report that names any other attribute or element stays a problem.
 */
export const LINKS_NONCE_MISMATCH = /^(?![\s\S]*^\s*[+-]\s{2,}(?!nonce=)\S)[\s\S]*hydration-mismatch[\s\S]*<link\b[\s\S]*^\s*[+-]\s{2,}nonce=/m;

export const test = base.extend<TestFixtures, WorkerFixtures>({
  rr: [
    // Playwright reads a fixture's dependencies from its first parameter's pattern, so the pattern is there and empty.
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const rr = await startRouterStack();
      try {
        console.log(`React Router stack: started in ${JSON.stringify(rr.timings)} s; ${rr.bindCheck}`);
        await use(rr);
      } finally {
        await rr.stop();
      }
    },
    { scope: "worker", timeout: 900_000 + 2 * PORT_WAIT_LIMIT_MS },
  ],

  routerSetup: ["production", { option: true }],

  inSetup: [
    async ({ rr, routerSetup, browser }, use) => {
      if (rr.current() !== routerSetup) {
        await rr.setup(routerSetup);
        await warmUp(browser, rr);
      }
      await use();
    },
    { auto: true, timeout: 900_000 },
  ],

  // After inSetup, so the origin is the one of the setup the case runs in.
  baseURL: async ({ rr, inSetup }, use) => {
    void inSetup;
    await use(rr.origin);
  },

  guards: async ({ rr }, use, testInfo) => {
    const guards: Guard[] = [];
    await use(guards);
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("server-output", { body: rr.serverOutput().slice(-16_000), contentType: "text/plain" });
    }
    const expected = guards.flatMap((guard) => guard.expected);
    if (expected.length > 0) await testInfo.attach("expected-console-lines", { body: expected.join("\n"), contentType: "text/plain" });
    const problems = guards.flatMap((guard) => guard.problems);
    expect(problems, "the browser reported something the product does not cause on purpose").toEqual([]);
  },

  context: async ({ context, guards, rr }, use) => {
    const guard = await instrument(context);
    if (isDevelopment(rr.current())) guard.allowed.push(LINKS_NONCE_MISMATCH);
    guards.push(guard);
    await use(context);
  },

  newContext: async ({ browser, rr, guards, viewport, userAgent, deviceScaleFactor, ignoreHTTPSErrors }, use) => {
    const made: BrowserContext[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL: rr.origin, viewport, userAgent, deviceScaleFactor, ignoreHTTPSErrors, ...options });
      const guard = await instrument(context);
      if (isDevelopment(rr.current())) guard.allowed.push(LINKS_NONCE_MISMATCH);
      guards.push(guard);
      made.push(context);
      return context;
    });
    for (const context of made) await context.close();
  },
});

// ---- helpers the React Router specs share ----

/** The signed-in header of this user. */
export function accountMenu(page: Page, user: FakeUser): Locator {
  return page.getByRole("button", { name: `Account menu for ${user.name}` });
}

/** Waits for the signed-in header of this user on the page. */
export async function expectSignedIn(page: Page, user: FakeUser): Promise<void> {
  await expect(accountMenu(page, user)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/**
 * Signs the page in through the app's sign-in page and the fake GitHub, lands on `to` and waits for the header. `to` is
 * the page's path without the basename; under the basename setup every path is opened under it.
 */
export async function signInWithGithub(page: Page, rr: RouterStack, user: FakeUser, to = "/"): Promise<void> {
  rr.github.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL });
  const landing = `${rr.base()}${to}`.replace(/(.)\/$/, "$1");
  await page.goto(`${rr.base()}/sign-in?redirect=${encodeURIComponent(landing)}`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.waitForURL((url) => url.origin === rr.origin && url.pathname === landing, { timeout: 60_000 });
  await expectSignedIn(page, user);
}

/** The status POST {base}/auth/token answers on the page's origin: 200 signed in, 401 not. The body is read to its end. */
export async function tokenStatus(page: Page, base = ""): Promise<number> {
  return page.evaluate(async (path) => {
    const response = await fetch(path, { method: "POST", credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status;
  }, `${base}/auth/token`);
}

/** Every request the page made to the handshake, and every POST to the auth token endpoint, in order. */
export interface AuthTraffic {
  readonly handshakes: { readonly url: string; readonly status: number | null; readonly kind: string }[];
  readonly tokenPosts: { readonly status: number | null }[];
  /** Every request for a route's data (React Router's .data requests), in order, with its method. */
  readonly dataRequests: { readonly url: string; readonly method: string; readonly status: number | null }[];
}

/** Starts recording a page's handshake requests, its POSTs to the token endpoint and its data requests. */
export function watchAuth(page: Page): AuthTraffic {
  const traffic: AuthTraffic = { handshakes: [], tokenPosts: [], dataRequests: [] };
  const entries = new Map<unknown, { status: number | null }>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/auth/handshake")) {
      const entry = { url: `${url.pathname}${url.search}`, status: null as number | null, kind: request.resourceType() };
      entries.set(request, entry);
      traffic.handshakes.push(entry);
    } else if (request.method() === "POST" && url.pathname.endsWith("/auth/token")) {
      const entry = { status: null as number | null };
      entries.set(request, entry);
      traffic.tokenPosts.push(entry);
    } else if (url.pathname.endsWith(".data")) {
      const entry = { url: `${url.pathname}${url.search}`, method: request.method(), status: null as number | null };
      entries.set(request, entry);
      traffic.dataRequests.push(entry);
    }
  });
  page.on("response", (response) => {
    const entry = entries.get(response.request());
    if (entry !== undefined) entry.status = response.status();
  });
  return traffic;
}

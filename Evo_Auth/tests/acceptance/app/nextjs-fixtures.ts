// The Playwright fixtures of the Next.js example's browser cases (TST-0233). One Next.js stack (nextjs-stack.ts) per
// worker, started before the worker's first case and stopped after its last; its fixtures are its own, so its cases run
// in a worker of their own and no two stacks want a port at once. A spec file names the setup its cases run in with
// test.use({ nextSetup }) (the example's custom server on a production build unless it says otherwise); before each case
// the app is moved to that setup if it is not there, and its pages are loaded once so a development server has compiled
// them. Every browser context fails its case on a page error, a Content-Security-Policy violation or an unexpected
// console error, as in fixtures.ts.

import { type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page, test as base, expect } from "@playwright/test";
import { type FakeUser, type Guard, clickWhenHydrated, instrument, settle } from "./fixtures.js";
import { type NextExample, startNextConvexStack } from "./nextjs-convex-stack.js";
import { type NextSetup, type NextStack, startNextStack } from "./nextjs-stack.js";
import { AVATAR_URL, PORT_WAIT_LIMIT_MS } from "./stack.js";

export { expect };

interface TestFixtures {
  nextSetup: NextSetup;
  inSetup: void;
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guards: Guard[];
}

interface WorkerFixtures {
  next: NextStack;
  /** Which Next.js example the worker's stack runs: the standalone-server example, or the Convex one. */
  nextExample: NextExample;
}

/**
 * Loads each page once, twice over, so a development server has compiled them before a case is timed. Each load gets a
 * tab of its own, closed after it: under a development server the page left open can be reloaded by Fast Refresh when
 * the next page compiles, and that reload would cut into the next load in the same tab. Under a development server the
 * two routes a sign-in reaches, the auth route (app/auth/[...path]) and the webhook receiver (app/webhooks/evo-auth, which
 * evo-auth-server calls when it creates the user), are compiled too, each by one request outside any page. Compiled on
 * demand by a case's first sign-in instead, the rebuild lands in the middle of that navigation and webpack's development
 * client reloads the page it is leaving, which cancels the sign-in: in WebKit Fast Refresh answers the rebuild with a
 * full reload, and in Firefox, which closes the page's development socket when the navigation starts, the socket
 * reconnects about a second later, gets a new build hash and reloads (ledger L16).
 */
export async function warmUp(browser: Browser, next: NextStack): Promise<void> {
  const context = await browser.newContext();
  try {
    const development = next.current().includes("dev");
    for (let pass = 0; pass < 2; pass++) {
      for (const path of [...next.warmPages, ...(development ? ["/mailbox"] : [])]) {
        const page = await context.newPage();
        await page.goto(`${next.origin}${path}`, { waitUntil: "networkidle", timeout: 180_000 });
        await page.close();
      }
    }
    // Any status will do (401: no session; the receiver refuses an unsigned delivery; 400: not a message); each request only
    // has its route compiled. The standalone-server example's development mailbox takes each email on /dev/mailbox,
    // compiled before a sign-up by email sends the first one; compiled then, webpack's rebuild reloads the sign-up page
    // that is waiting for its code.
    if (development) {
      for (const { path, data } of next.warmPosts) {
        await context.request.post(`${next.origin}${path}`, { ...(data === undefined ? {} : { data }), maxRedirects: 0, timeout: 180_000 });
      }
    }
  } finally {
    await context.close();
  }
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  nextExample: ["server", { option: true, scope: "worker" }],

  next: [
    async ({ browser, nextExample }, use) => {
      const next = nextExample === "convex" ? await startNextConvexStack() : await startNextStack();
      try {
        await warmUp(browser, next);
        console.log(`Next.js stack: started in ${JSON.stringify(next.timings)} s; ${next.bindCheck}`);
        await use(next);
      } finally {
        await next.stop();
      }
    },
    { scope: "worker", timeout: 900_000 + 2 * PORT_WAIT_LIMIT_MS },
  ],

  nextSetup: ["custom", { option: true }],

  inSetup: [
    async ({ next, nextSetup, browser }, use) => {
      if (next.current() !== nextSetup) {
        await next.setup(nextSetup);
        await warmUp(browser, next);
      }
      await use();
    },
    { auto: true, timeout: 900_000 },
  ],

  baseURL: async ({ next }, use) => {
    await use(next.origin);
  },

  guards: async ({ next }, use, testInfo) => {
    const guards: Guard[] = [];
    await use(guards);
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("server-output", { body: next.serverOutput().slice(-16_000), contentType: "text/plain" });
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

  newContext: async ({ browser, next, guards, viewport, userAgent, deviceScaleFactor }, use) => {
    const made: BrowserContext[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL: next.origin, viewport, userAgent, deviceScaleFactor, ...options });
      guards.push(await instrument(context));
      made.push(context);
      return context;
    });
    for (const context of made) await context.close();
  },
});

// ---- helpers the Next.js specs share ----

/** The signed-in header of this user. */
export function accountMenu(page: Page, user: FakeUser): Locator {
  return page.getByRole("button", { name: `Account menu for ${user.name}` });
}

/** Waits for the signed-in header of this user on the page. */
export async function expectSignedIn(page: Page, user: FakeUser): Promise<void> {
  await expect(accountMenu(page, user)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Signs the page in through the app's sign-in page and the fake GitHub, lands on `to` and waits for the header. */
export async function signInWithGithub(page: Page, next: NextStack, user: FakeUser, to = "/"): Promise<void> {
  next.github.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL });
  await page.goto(`/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.waitForURL((url) => url.origin === next.origin && url.pathname === to, { timeout: 60_000 });
  await expectSignedIn(page, user);
}

/** The status POST /auth/token answers on the page's origin: 200 signed in, 401 not. The body is read to its end. */
export async function tokenStatus(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status;
  });
}

/** Every request the page made to the handshake, document or not, and every POST /auth/token, in order. */
export interface AuthTraffic {
  readonly handshakes: { readonly url: string; readonly status: number | null; readonly kind: string }[];
  readonly tokenPosts: { readonly status: number | null }[];
}

/** Starts recording a page's handshake requests (an RSC fetch included) and its POSTs to /auth/token. */
export function watchAuth(page: Page): AuthTraffic {
  const traffic: AuthTraffic = { handshakes: [], tokenPosts: [] };
  const entries = new Map<unknown, { status: number | null }>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/auth/handshake") {
      const entry = { url: `${url.pathname}${url.search}`, status: null as number | null, kind: request.resourceType() };
      entries.set(request, entry);
      traffic.handshakes.push(entry);
    } else if (request.method() === "POST" && url.pathname === "/auth/token") {
      const entry = { status: null as number | null };
      entries.set(request, entry);
      traffic.tokenPosts.push(entry);
    }
  });
  page.on("response", (response) => {
    const entry = entries.get(response.request());
    if (entry !== undefined) entry.status = response.status();
  });
  return traffic;
}

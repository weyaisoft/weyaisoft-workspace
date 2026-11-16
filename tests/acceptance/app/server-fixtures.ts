// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// The Playwright fixtures of the server's acceptance cases. One server stack (server-stack.ts) per worker, started before
// the worker's first case and stopped after its last. Its fixtures are not those of the main stack or the hub's, so its
// cases run in a worker of their own and no two stacks want a port at once. Every browser context fails its case on a
// page error, a Content-Security-Policy violation or an unexpected console error, as in fixtures.ts.

import { type BrowserContext, type BrowserContextOptions, type Locator, type Page, test as base, expect } from "@playwright/test";
import { type FakeUser, type Guard, clickWhenHydrated, instrument, settle } from "./fixtures.js";
import { type ServerStack, startServerStack } from "./server-stack.js";
import { AVATAR_URL, PORT_WAIT_LIMIT_MS } from "./stack.js";

export { expect };

interface TestFixtures {
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guards: Guard[];
  /** Empties the server's rate-limit buckets before each case (ServerStack.clearRateLimits). */
  freshRateLimits: void;
}

interface WorkerFixtures {
  server: ServerStack;
}

async function warmUp(browser: import("@playwright/test").Browser, server: ServerStack): Promise<void> {
  // Vite optimises its dependencies when a page first asks for them and can reload that page once; two passes over every
  // page settle them before a case starts.
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    for (let pass = 0; pass < 2; pass++) {
      for (const path of ["/", "/sign-in", "/protected", "/users", "/profile"]) {
        await page.goto(`${server.origin}${path}`, { waitUntil: "networkidle", timeout: 120_000 });
      }
    }
  } finally {
    await context.close();
  }
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    async ({ browser }, use) => {
      const server = await startServerStack();
      try {
        await warmUp(browser, server);
        console.log(`server stack: started in ${JSON.stringify(server.timings)} s; ${server.bindCheck}`);
        await use(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker", timeout: 300_000 + 3 * PORT_WAIT_LIMIT_MS },
  ],

  baseURL: async ({ server }, use) => {
    await use(server.origin);
  },

  // As in fixtures.ts: every case reaches the app from 127.0.0.1, so each case starts with the buckets counted per client
  // address empty, as it would alone on a new stack.
  freshRateLimits: [
    async ({ server }, use) => {
      server.clearRateLimits();
      await use();
    },
    { auto: true },
  ],

  guards: async ({ server }, use, testInfo) => {
    const guards: Guard[] = [];
    await use(guards);
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("server-output", { body: server.serverOutput().slice(-16_000), contentType: "text/plain" });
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

  newContext: async ({ browser, server, guards, viewport, userAgent, deviceScaleFactor }, use) => {
    const made: BrowserContext[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL: server.origin, viewport, userAgent, deviceScaleFactor, ...options });
      guards.push(await instrument(context));
      made.push(context);
      return context;
    });
    for (const context of made) await context.close();
  },
});

// ---- helpers the server's specs share ----

/** Sets a fake GitHub to answer as this user from now on. */
export function answerAs(github: { setProfile(profile: Record<string, unknown>): void }, user: FakeUser): void {
  github.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL });
}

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
 * Signs the page in through the app's sign-in page with one of its buttons ("GitHub", the app's own fake, or "Evo", the
 * hub, whose fake GitHub then answers), lands on `to` and waits for the signed-in header.
 */
export async function signInWith(page: Page, server: ServerStack, user: FakeUser, provider: "GitHub" | "Evo" = "GitHub", to = "/"): Promise<void> {
  answerAs(provider === "GitHub" ? server.github : server.hubGithub, user);
  await page.goto(`/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: `Sign in with ${provider}` }));
  await page.waitForURL((url) => url.origin === server.origin && url.pathname === to, { timeout: 60_000 });
  await expectSignedIn(page, user);
}

/** Signs the page out through the account menu. */
export async function signOutHere(page: Page, user: FakeUser): Promise<void> {
  await clickWhenHydrated(accountMenu(page, user));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await settle(page);
}

/** The status POST /auth/token answers on the page's origin: 200 signed in, 401 not. The body is read to its end. */
export async function tokenStatus(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status;
  });
}

/** What GET /auth/me answers for the page's session, read as the app's own client reads it; throws when it is signed out. */
export async function meOf(page: Page): Promise<{ readonly user: { readonly id: string; readonly displayName: string }; readonly accounts: readonly { readonly provider: string; readonly providerUserId: string; readonly login: string }[] }> {
  const result = await page.evaluate(async () => {
    const token = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    if (token.status !== 200) return { status: token.status, body: null };
    const { accessToken } = (await token.json()) as { accessToken: string };
    const me = await fetch("/auth/me", { headers: { authorization: `Bearer ${accessToken}` } });
    return { status: me.status, body: me.status === 200 ? ((await me.json()) as unknown) : null };
  });
  if (result.status !== 200 || result.body === null) throw new Error(`GET /auth/me answered ${result.status}`);
  return result.body as Awaited<ReturnType<typeof meOf>>;
}

/** The users page's table rows. */
export function userRows(page: Page): Locator {
  return page.getByRole("region", { name: "Users in this app's database" }).locator("tbody tr");
}

/** The users page's row for one name. */
export function userRow(page: Page, name: string): Locator {
  return userRows(page).filter({ has: page.locator(".who-name .n", { hasText: name }) });
}

/**
 * Opens the users page and presses Refresh until the condition holds: the page reads the table when it loads and on
 * Refresh only, and a webhook arrives a moment after the change that sent it.
 */
export async function untilUsersPage(page: Page, holds: () => Promise<boolean>, message: string): Promise<void> {
  if (new URL(page.url()).pathname !== "/users") await page.goto("/users");
  // Exact: the empty table's own heading, "No users yet", also holds the word.
  await expect(page.getByRole("heading", { name: "Users", exact: true })).toBeVisible();
  await settle(page);
  await expect
    .poll(
      async () => {
        if (await holds()) return true;
        await clickWhenHydrated(page.getByRole("button", { name: "Refresh" }));
        await settle(page);
        return holds();
      },
      { message, timeout: 30_000 },
    )
    .toBe(true);
}

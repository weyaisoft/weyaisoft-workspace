// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0036 REQ-0047 REQ-0071 REQ-0090 ARC-0017 ARC-0024 ARC-0025 IMP-0024 TST-0024
// Acceptance 3 (TST-0024): a page left open stays signed in past several access-token lifetimes because the provider
// refreshes in the background. Time passes in the browser through Playwright's clock, not by waiting: the example's
// access token lives 300 s, the page's clock is advanced past three lifetimes in steps of 10 s with a short real pause
// after each (so the Convex socket keeps hearing from its server, as it does when time passes by itself), and the test
// counts what crossed the wire. The refresh must come about 30 s before each expiry, never more than one at a time, and
// Convex must be handed each new token without re-running its query.

import type { Page } from "@playwright/test";
import { TOKEN_ADOPTION_COUNTER, expect, fakeUser, signIn, test, tokensTaken, watchConvex, watchTraffic } from "./fixtures.js";
import type { Stack } from "./stack.js";

const LIFETIME_S = 300;
const REFRESH_LEAD_S = 30;
const STEP_S = 10;

// Records, from inside the page, whether the protected page's "Loading…" notice came back after the first answer: a
// Convex query that re-ran would show it.
const LOADING_WATCH = `
  window.__evoLoading = 0;
  new MutationObserver(() => {
    if (document.querySelector("main")?.textContent?.includes("Loading…")) window.__evoLoading += 1;
  }).observe(document.querySelector("main"), { childList: true, subtree: true, characterData: true });
`;

function readLoading(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __evoLoading: number }).__evoLoading);
}

// The same case twice: with the token request answered at once, and with every refresh's request held for a second of real
// time by the test (a busy machine, a slow network). The page's clock must not run on while a token request is out, or
// the provider, which times each token from when the tab receives the response, would look late by the page time the
// test let pass meanwhile.
for (const answerAfterMs of [0, 1_000]) {
  test(`the session stays signed in across three token lifetimes by refreshing in the background${answerAfterMs > 0 ? `, each token request answered after ${answerAfterMs / 1000} s` : ""}`, async ({ page, stack }) => {
    await checkRefresh(page, stack, answerAfterMs);
  });
}

async function checkRefresh(page: Page, stack: Stack, answerAfterMs: number): Promise<void> {
  test.setTimeout(240_000);
  const user = fakeUser(answerAfterMs > 0 ? 5002 : 5001);
  await page.clock.install();
  await page.addInitScript(TOKEN_ADOPTION_COUNTER);
  const traffic = watchTraffic(page);
  const convex = await watchConvex(page, stack);
  await signIn(page, stack, user, "/protected");
  await expect(page.locator("dl.facts")).toContainText(user.name);

  // Let what the page does when it loads settle before counting, so the counts start from rest.
  let previous = "";
  await expect
    .poll(
      async () => {
        const now = `${traffic.tokenPosts.length}/${convex.types.filter((type) => type !== "ping").length}`;
        const settled = now === previous;
        previous = now;
        await page.waitForTimeout(500);
        return settled;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  await page.evaluate(LOADING_WATCH);
  const start = {
    posts: traffic.tokenPosts.length,
    authenticate: convex.count("Authenticate"),
    subscribe: convex.count("ModifyQuerySet"),
    connect: convex.count("Connect"),
    taken: await tokensTaken(page),
  };

  // From here on every token request is held for answerAfterMs of real time before it goes on to the server.
  if (answerAfterMs > 0) {
    await page.route("**/auth/token", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, answerAfterMs));
      await route.continue();
    });
  }

  // The page's clock never runs on while a token request is out. The provider times each token from when the tab
  // receives the response, so a step taken before then would count the wait as page time and the next refresh would look
  // late by as much. A request is over for the page when it has been answered and the page has handed the new token to
  // the provider's timer (counted in the page: TOKEN_ADOPTION_COUNTER). Convex's own handover waits on the page's timers,
  // which do not run while the clock stands still, so it cannot be the signal.
  const quiet = async (): Promise<void> => {
    await expect
      .poll(
        async () => {
          const answered = traffic.tokenPosts.filter((post) => post.status !== null).length - start.posts;
          const taken = (await tokensTaken(page)) - start.taken;
          return traffic.inFlight() === 0 && taken >= answered ? "quiet" : `${traffic.inFlight()} in flight, ${answered} answered, ${taken} taken by the page`;
        },
        { message: "a token request is still out, or the page has not yet taken the token it was answered with", timeout: 30_000 },
      )
      .toBe("quiet");
  };

  // Three lifetimes and a little more, 10 s of the page's time at a time.
  const refreshedAt: number[] = [];
  const header = page.getByRole("button", { name: `Account menu for ${user.name}` });
  const pages = page.getByRole("navigation", { name: "Pages" });
  let seen = start.posts;
  let navigationChanges = 0;
  let navigationLoading = 0;
  const total = 3 * LIFETIME_S + 60;
  for (let elapsed = STEP_S; elapsed <= total; elapsed += STEP_S) {
    await page.clock.runFor(STEP_S * 1000);
    convex.heartbeat();
    // A round trip to the page, so a request the step's timers sent has been reported before the next look.
    await page.evaluate(() => undefined);
    await page.waitForTimeout(120);
    await quiet();
    if (traffic.tokenPosts.length > seen) {
      refreshedAt.push(elapsed);
      seen = traffic.tokenPosts.length;
    }
    // Navigating inside the app keeps the page in use. It is done well away from a refresh (50 and 150 s after the last
    // one), and what the navigation itself costs Convex (the protected page's query is unsubscribed and subscribed again)
    // is counted apart from what a refresh costs.
    const sinceRefresh = elapsed - (refreshedAt.at(-1) ?? 0);
    if (sinceRefresh === 50 || sinceRefresh === 150) {
      const changesBefore = convex.count("ModifyQuerySet");
      const loadingBefore = await readLoading(page);
      await pages.getByRole("link", { name: sinceRefresh === 50 ? "Home" : "Protected" }).click();
      await (sinceRefresh === 50 ? expect(page.getByText("You are signed in.")).toBeVisible() : expect(page.locator("dl.facts")).toContainText(user.name));
      await page.waitForTimeout(300);
      navigationChanges += convex.count("ModifyQuerySet") - changesBefore;
      navigationLoading += (await readLoading(page)) - loadingBefore;
    }
  }
  if (!(await page.locator("dl.facts").isVisible())) await pages.getByRole("link", { name: "Protected" }).click();
  await expect(header).toBeVisible();
  await expect(page.locator("dl.facts")).toContainText(user.name);

  const refreshes = traffic.tokenPosts.length - start.posts;
  const gaps = refreshedAt.slice(1).map((at, index) => at - (refreshedAt[index] as number));
  test.info().annotations.push({
    type: "refresh",
    description: `${refreshes} refreshes at ${refreshedAt.join(", ")} s; gaps ${gaps.join(", ")} s; ${convex.count("Authenticate") - start.authenticate} Convex authentications`,
  });

  // The page's time passed three lifetimes; the refreshes came one lifetime apart minus the 30 s lead (the steps are 10 s).
  expect(refreshes, "one refresh in each of the three lifetimes").toBe(3);
  for (const gap of gaps) {
    expect(gap, "a refresh about 30 s before each expiry").toBeGreaterThanOrEqual(LIFETIME_S - REFRESH_LEAD_S - STEP_S);
    expect(gap).toBeLessThanOrEqual(LIFETIME_S - REFRESH_LEAD_S + STEP_S);
  }
  expect(traffic.maxInFlight, "never more than one refresh in flight").toBe(1);
  expect(traffic.tokenPosts.every((post) => post.status === 200)).toBe(true);

  // Convex was handed each new token once, on its open connection, and no query was subscribed again.
  expect(convex.count("Authenticate") - start.authenticate, "Convex was handed each refreshed token once").toBe(refreshes);
  expect(convex.count("Connect"), "the Convex connection was never reopened").toBe(start.connect);
  expect(convex.count("ModifyQuerySet") - start.subscribe - navigationChanges, "no query was subscribed again because of a refresh").toBe(0);
  expect((await readLoading(page)) - navigationLoading, "the identity query never went back to loading because of a refresh").toBe(0);
  await expect(page.locator("dl.facts")).toContainText(user.name);

  // A reload after all that time still renders signed in from the cookies the refreshes set.
  await page.reload();
  await expect(header).toBeVisible();
}

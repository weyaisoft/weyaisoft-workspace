// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0042 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0017 ARC-0024 ARC-0025 IMP-0024 TST-0025 TST-0062
// Acceptance 4 (TST-0025) and the cross-tab case of TST-0062: two tabs of one browser context are signed in, one signs
// out, and the other moves to signed out through the broadcast without a reload. The cookies are cleared (session and
// matching refresh, uat 0), and a refresh with the old cookies is refused.

import { COOKIES, clickWhenHydrated, cookieValue, expect, fakeUser, sessionIdOf, settle, signIn, test } from "./fixtures.js";

test("signing out in one tab signs the other tab out without a reload", async ({ page, context, stack }) => {
  const user = fakeUser(3001);
  await signIn(page, stack, user);

  const other = await context.newPage();
  await other.goto("/");
  const otherMenu = other.getByRole("button", { name: `Account menu for ${user.name}` });
  await expect(otherMenu).toBeVisible();
  // The other tab is hydrated and done loading before the first tab signs out, so its provider has started and hears
  // the broadcast this case tests. A tab still loading when the broadcast goes out is signed out by its own 401 instead
  // (review 19 section 16 R1).
  await expect.poll(() => otherMenu.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")))).toBe(true);
  await settle(other);
  // A marker only this document holds: it survives a broadcast and is gone after a reload.
  await other.evaluate(() => ((window as unknown as { __sameDocument: number }).__sameDocument = 1));

  const sessionId = await sessionIdOf(context);
  expect(sessionId).not.toBeNull();
  const oldCookies = await context.cookies();
  expect(oldCookies.map((cookie) => cookie.name).sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);

  // Sign out in the first tab, through the account menu.
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${user.name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible();

  // The other tab learns of it through the broadcast: signed-out controls, and the same document.
  await expect(other.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(other.getByText("You are signed out.")).toBeVisible();
  expect(await other.evaluate(() => (window as unknown as { __sameDocument?: number }).__sameDocument), "the other tab was not reloaded").toBe(1);

  // The session and its matching refresh cookie are gone, and uat is 0.
  expect(await cookieValue(context, COOKIES.session)).toBeNull();
  expect(await cookieValue(context, COOKIES.refresh)).toBeNull();
  expect(await cookieValue(context, COOKIES.oauth)).toBeNull();
  expect(await cookieValue(context, COOKIES.uat)).toBe("0");

  // The component recorded the sign-out for that session.
  const events = (await stack.events()).filter((event) => event.sessionId === sessionId);
  expect(events.map((event) => `${event.type}${event.reason === undefined ? "" : `:${event.reason}`}`).sort()).toEqual(["session_revoked:sign_out", "sign_in", "sign_out"]);

  // A later refresh with the old cookies is refused: the session is over.
  await context.addCookies(oldCookies);
  const status = await page.evaluate(async () => (await fetch("/auth/token", { method: "POST", credentials: "same-origin" })).status);
  expect(status).toBe(401);
});

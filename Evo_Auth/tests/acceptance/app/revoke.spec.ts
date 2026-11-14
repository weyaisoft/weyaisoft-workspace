// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0034 REQ-0035 REQ-0036 REQ-0071 ARC-0024 ARC-0025 IMP-0024 TST-0026
// Acceptance 5 (TST-0026): the same user is signed in in two browser contexts; the first lists its sessions on the
// profile page and revokes the second one. The second is refused at its next refresh although its access token has not
// expired, ends signed out, and a protected page no longer opens for it. The first stays signed in, and the stored
// events show the revoked session with the reason self.

import { COOKIES, clickWhenHydrated, cookieValue, expect, fakeUser, sessionIdOf, settle, signIn, test } from "./fixtures.js";

test("revoking a session from another browser ends it and leaves the revoker signed in", async ({ page, context, newContext, stack }) => {
  test.setTimeout(180_000);
  const user = fakeUser(4001);

  // The second browser, with its own clock so its next refresh can be reached without waiting.
  const secondContext = await newContext();
  const second = await secondContext.newPage();
  await second.clock.install();
  await signIn(second, stack, user, "/protected");
  await expect(second.locator("dl.facts")).toContainText(user.name);
  const secondSession = await sessionIdOf(secondContext);

  await signIn(page, stack, user, "/profile");
  const firstSession = await sessionIdOf(context);
  expect(firstSession).not.toBeNull();
  expect(secondSession).not.toBeNull();
  expect(secondSession).not.toBe(firstSession);

  // The first browser lists two sessions, its own marked, and revokes the other.
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  const rows = page.getByRole("listitem").filter({ hasText: /Last active/ });
  await expect(rows).toHaveCount(2);
  await expect(page.getByText("This device")).toHaveCount(1);
  const revoke = page.getByRole("button", { name: /^Revoke the session on / });
  await expect(revoke).toHaveCount(1);
  await clickWhenHydrated(revoke);
  await expect(rows).toHaveCount(1);

  // The stored events show the revoked session, with the reason self, and not the first one.
  await expect
    .poll(async () =>
      (await stack.events())
        .filter((event) => event.type === "session_revoked" && (event.sessionId === firstSession || event.sessionId === secondSession))
        .map((event) => `${event.sessionId}:${event.reason}`),
    )
    .toEqual([`${secondSession}:self`]);

  // The second browser's token has not expired, yet its next refresh is refused and it ends signed out.
  expect(await cookieValue(secondContext, COOKIES.session), "the second browser still holds an unexpired access token").not.toBeNull();
  await second.clock.runFor(285_000);
  await expect(second.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
  await expect(second.getByRole("heading", { name: "Protected" })).toHaveCount(0);
  // Signed out, the page sends itself to the sign-in page. That load finishes before the next navigation, which would
  // otherwise cut one of its module loads short: Firefox and WebKit report that as a page error.
  await settle(second);

  // A protected page does not open for it: once the browser has dropped the expired session cookie it is sent to sign in.
  await secondContext.clearCookies({ name: COOKIES.session });
  await second.goto("/protected");
  await expect(second).toHaveURL(/\/sign-in\?redirect=%2Fprotected$/);
  await settle(second);
  expect(await cookieValue(secondContext, COOKIES.session)).toBeNull();

  // The first browser stays signed in, and its session list now holds only itself.
  await page.reload();
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: /Last active/ })).toHaveCount(1);
  expect(await sessionIdOf(context)).toBe(firstSession);
});

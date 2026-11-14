// Acceptance for review 14 section 16.2: removing a way to sign in ends the user's other sessions. The same user is
// signed in through GitHub in two browser contexts. The first links the second provider, so GitHub is not its last way
// in, then disconnects GitHub from the profile page; the confirmation says the other devices will be signed out. The
// second browser still holds an unexpired access token, yet at its next refresh, within one token lifetime, it is
// refused and ends signed out. The first stays signed in through its own next refresh, and the stored events hold one
// session_revoked for the user with the reason credential_removed and no session id.

import { COOKIES, clickWhenHydrated, cookieValue, expect, fakeUser, sessionIdOf, settle, signIn, test } from "./fixtures.js";
import { OIDC_AVATAR_URL, OIDC_PROVIDER } from "./stack.js";

test("disconnecting GitHub signs the user's other browser out within one token lifetime and keeps this one signed in", async ({ page, context, newContext, stack }) => {
  test.setTimeout(240_000);
  const user = fakeUser(5201);

  // The second browser, with its own clock so its next refresh can be reached without waiting.
  const secondContext = await newContext();
  const second = await secondContext.newPage();
  await second.clock.install();
  await signIn(second, stack, user, "/protected");
  await expect(second.locator("dl.facts")).toContainText(user.name);
  const secondSession = await sessionIdOf(secondContext);

  // The first browser, with a clock too, so its own next refresh can be shown to still work.
  await page.clock.install();
  await signIn(page, stack, user, "/profile");
  const firstSession = await sessionIdOf(context);
  expect(firstSession).not.toBeNull();
  expect(secondSession).not.toBeNull();
  expect(secondSession).not.toBe(firstSession);

  // Link the second provider, so GitHub can be disconnected.
  await page.goto("/auth/github/start?intent=reverify&redirect=%2Fprofile");
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);
  const linked = { sub: "acme-user-5201", preferred_username: "acme5201", name: "Acme User 5201", picture: OIDC_AVATAR_URL };
  stack.oidc.setUser(linked);
  await clickWhenHydrated(page.getByRole("button", { name: `Connect an account on ${OIDC_PROVIDER.label}` }));
  await page.getByRole("dialog", { name: `Connect an account on ${OIDC_PROVIDER.label}?` }).getByRole("button", { name: `Continue to ${OIDC_PROVIDER.label}` }).click();
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);
  await expect(page.getByRole("button", { name: `Disconnect ${linked.preferred_username} on ${OIDC_PROVIDER.label}` })).toBeVisible({ timeout: 30_000 });

  // Linking used the confirmation up: confirm again through GitHub, then disconnect GitHub.
  await page.goto("/auth/github/start?intent=reverify&redirect=%2Fprofile");
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);
  await clickWhenHydrated(page.getByRole("button", { name: `Disconnect ${user.login} on GitHub` }));
  const dialog = page.getByRole("alertdialog", { name: `Disconnect ${user.login} on GitHub?` });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Your other devices will be signed out.");
  await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("button", { name: `Disconnect ${user.login} on GitHub` })).toHaveCount(0, { timeout: 30_000 });
  await settle(page);

  // One session_revoked for the user, with the reason credential_removed and no session id.
  await expect
    .poll(async () => {
      const events = await stack.events();
      const unlinked = events.find((event) => event.type === "account_unlinked");
      if (unlinked?.userId === undefined) return null;
      return events.filter((event) => event.type === "session_revoked" && event.userId === unlinked.userId).map((event) => `${event.reason}:${event.sessionId ?? "none"}`);
    })
    .toEqual(["credential_removed:none"]);

  // The second browser's token has not expired, yet its next refresh is refused and it ends signed out.
  expect(await cookieValue(secondContext, COOKIES.session), "the second browser still holds an unexpired access token").not.toBeNull();
  await second.clock.runFor(285_000);
  await expect(second.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
  await expect(second.getByRole("heading", { name: "Protected" })).toHaveCount(0);
  await settle(second);

  // The first browser's own next refresh still works: it stays signed in on the same session, the only one listed.
  await page.clock.runFor(285_000);
  await settle(page);
  await page.reload();
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("listitem").filter({ hasText: /Last active/ })).toHaveCount(1);
  expect(await sessionIdOf(context)).toBe(firstSession);
});

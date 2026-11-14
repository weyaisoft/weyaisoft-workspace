// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0096 ARC-0048 TST-0093
// Acceptance for explicit linking (TST-0093, review 11 section F): a user signed in with GitHub reverifies, the GET
// start with intent=link answers 400 and sets no cookie, and the profile page's Connect button links the second
// configured provider (the fake OpenID Connect provider) through the same-origin POST link start. Back on the profile
// the connected account is named, and the stored events hold account_linked with the provider and no session id.

import { COOKIES, clickWhenHydrated, cookieValue, expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import { OIDC_AVATAR_URL, OIDC_PROVIDER } from "./stack.js";

test("a reverified user links the second provider from the profile page, and the GET start refuses intent=link", async ({ page, context, stack }) => {
  test.setTimeout(180_000);
  const user = fakeUser(5101);
  await signIn(page, stack, user, "/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

  // Reverify through GitHub, as the profile's own flows do, and come back to the profile.
  await page.goto("/auth/github/start?intent=reverify&redirect=%2Fprofile");
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);

  // A GET start never begins a link, even right after a reverification: 400 invalid_request and no oauth cookie.
  const refused = await page.request.get(`/auth/${OIDC_PROVIDER.id}/start?intent=link&redirect=%2Fprofile`, { maxRedirects: 0 });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toEqual({ error: "invalid_request" });
  expect(refused.headersArray().filter((header) => header.name.toLowerCase() === "set-cookie")).toEqual([]);
  expect(await cookieValue(context, COOKIES.oauth)).toBeNull();

  // Link the second provider through the profile page: Connect, the confirmation, then the provider.
  const linked = { sub: "acme-user-5101", preferred_username: "acme5101", name: "Acme User 5101", picture: OIDC_AVATAR_URL };
  stack.oidc.setUser(linked);
  await clickWhenHydrated(page.getByRole("button", { name: `Connect an account on ${OIDC_PROVIDER.label}` }));
  const dialog = page.getByRole("dialog", { name: `Connect an account on ${OIDC_PROVIDER.label}?` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: `Continue to ${OIDC_PROVIDER.label}` }).click();
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);

  // The profile names the connected account, both accounts are listed, and the markers are gone from the address.
  await expect(page.getByRole("status").filter({ hasText: `Connected ${linked.preferred_username} on ${OIDC_PROVIDER.label}` })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("listitem").filter({ hasText: linked.preferred_username })).toHaveCount(1);
  await expect(page.getByRole("button", { name: `Disconnect ${linked.preferred_username} on ${OIDC_PROVIDER.label}` })).toBeVisible();
  expect(new URL(page.url()).search).not.toMatch(/evo_linked|evo_connect/);
  // Still the same user, signed in as before.
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();

  // The stored events hold the link with the provider and its account id, and no session id.
  await expect
    .poll(async () =>
      (await stack.events())
        .filter((event) => event.type === "account_linked")
        // The stack's event type predates the two fields; the rows carry them as stored.
        .map((event) => event as typeof event & { readonly provider?: string; readonly providerUserId?: string })
        .map((event) => [event.provider, event.providerUserId, event.sessionId ?? null]),
    )
    .toContainEqual([OIDC_PROVIDER.id, linked.sub, null]);
});

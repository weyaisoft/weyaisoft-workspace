// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// Deleting an account on evo-auth-server (TST-0119, REQ-0122, REQ-0118): one person watches the users page while
// another deletes their own account from the profile page; the deleted person ends signed out, and their row leaves
// the watcher's users page once the user.deleted webhook has reached the app's receiver.

import { clickWhenHydrated, fakeUser, settle } from "./fixtures.js";
import { expect, signInWith, test, tokenStatus, untilUsersPage, userRow } from "./server-fixtures.js";

test("server: deleting an account removes its row from the users page, by the user.deleted webhook", async ({ page, newContext, server }) => {
  test.setTimeout(180_000);
  const watcher = fakeUser(9301);
  const leaving = fakeUser(9302);
  await signInWith(page, server, watcher, "GitHub", "/users");

  const otherContext = await newContext();
  const other = await otherContext.newPage();
  await signInWith(other, server, leaving, "GitHub", "/profile");

  // The watcher sees the second person arrive.
  const row = userRow(page, leaving.name);
  await untilUsersPage(page, async () => (await row.count()) === 1, "the second person's user.created webhook reached the app");

  // The second person deletes their account from the profile page. Deleting asks them to confirm with GitHub again
  // (403 reverification_required, then the round trip through the fake GitHub, which still answers as them); back on
  // the profile page the confirmation is open again and nothing is sent until they confirm once more.
  await clickWhenHydrated(other.getByRole("button", { name: "Delete account" }));
  await other.getByRole("button", { name: "Delete my account" }).click();
  await other.waitForURL((url) => url.pathname === "/profile" && url.searchParams.has("evo_reverified"), { timeout: 60_000 });
  await clickWhenHydrated(other.getByRole("button", { name: "Delete my account" }));
  await expect(other.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
  await settle(other);
  expect(await tokenStatus(other)).toBe(401);

  // Their row leaves the watcher's users page, and the page says the last webhook was user.deleted.
  await untilUsersPage(page, async () => (await row.count()) === 0, "the user.deleted webhook reached the app and removed the row");
  await expect(page.getByRole("status").filter({ hasText: "user.deleted" })).toBeVisible();
  await expect(userRow(page, watcher.name)).toHaveCount(1);
});

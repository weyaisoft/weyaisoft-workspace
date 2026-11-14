// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 REQ-0104 IMP-0062 TST-0092
// Goal 2 (TST-0092, REQ-0104): an administrator manages users from the admin page, in each browser. The admin reads
// their own id from the profile page and the stack's copy lists it in admins.userIds, as an operator would. A second
// user is signed in in two other contexts. The admin finds them by login, revokes one session (that context loses access
// at its next refresh, within a token lifetime), bans them through reverification and the confirm click (they cannot
// sign in), unbans and deletes them (they are gone), and reads the site-wide events, which name the admin as actor. A
// signed-in user who is not listed, and everyone while the list is empty, sees only the not-available state. The search
// runs as the admin types (review 14 section 15.2): a login prefix in another letter case filters the list with no
// Enter, and a pasted id finds its user.

import type { Page } from "@playwright/test";

import { type FakeUser, clickWhenHydrated, expect, fakeUser, sessionIdOf, settle, signIn, test } from "./fixtures.js";

// A click, navigation or load wait that does not finish fails at that call rather than at the test's own limit.
test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

const NOT_AVAILABLE = "This page isn't available. If you expected to see it, ask whoever runs this app.";

/** The signed-in user's own id, as UserProfile shows it under the name. */
async function ownId(page: Page): Promise<string> {
  await page.goto("/profile");
  const line = page.locator(".evo-profile-id");
  await expect(line).toBeVisible();
  await settle(page);
  return (await line.locator("span").nth(1).textContent()) ?? "";
}

async function expectNotAvailable(page: Page): Promise<void> {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Not available" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".evo-admin")).toContainText(NOT_AVAILABLE);
  await expect(page.locator(".evo-admin table, .evo-admin input")).toHaveCount(0);
  await settle(page);
}

const short = (id: string): string => `${id.slice(0, 6)}…${id.slice(-4)}`;

/** Sets the fake GitHub to answer as this user, for a sign-in or a reverification. */
function answerAs(stack: { fake: { setProfile(profile: Record<string, unknown>): void } }, user: FakeUser): void {
  stack.fake.setProfile({ id: user.id, login: user.login, name: user.name });
}

test("an administrator finds, revokes, bans, unbans and deletes a user from the admin page", async ({ page, newContext, stack, guards }) => {
  test.setTimeout(420_000);
  const admin = fakeUser(7101);
  const target = fakeUser(7102);
  const other = fakeUser(7103);
  // The second user's and the other user's pages. Listing the admins rewrites the copy's config, and the development
  // server then reloads every open page: before each change every page is parked on about:blank, the admin's once it has
  // finished loading (the others have loaded long before), so no reload cuts a load short.
  const others: Page[] = [];
  const park = async (): Promise<void> => {
    for (const each of others) await each.goto("about:blank");
    await settle(page);
    await page.goto("about:blank");
  };

  // The admin signs in and copies their own id from the profile page. With the list empty the page is not available.
  await signIn(page, stack, admin, "/profile");
  const adminId = await ownId(page);
  expect(adminId).toMatch(/^[\x21-\x7e]{1,64}$/);
  await expectNotAvailable(page);

  try {
    await park();
    await stack.listAdmins([adminId]);

    // The second user signs in twice on this build: one context with its own clock, so its next refresh can be reached
    // without waiting. The other is open on the profile page when the ban ends its session, and the product refuses
    // that page's next reads with 401: those lines are expected there only.
    const firstContext = await newContext();
    const first = await firstContext.newPage();
    others.push(first);
    await first.clock.install();
    await signIn(first, stack, target, "/protected");
    const secondContext = await newContext();
    guards.at(-1)?.allowed.push(/status of 401\b/);
    const second = await secondContext.newPage();
    others.push(second);
    await signIn(second, stack, target, "/profile");
    const targetId = await ownId(second);
    const firstSession = (await sessionIdOf(firstContext)) as string;
    expect(firstSession).not.toBeNull();

    // Find the second user by login: they signed in on this build, so their account's login can be searched.
    await page.goto("/admin");
    await settle(page);
    await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 30_000 });
    await clickWhenHydrated(page.getByRole("button", { name: /^by / }));
    await page.getByRole("menuitemradio", { name: "Login" }).click();
    await page.getByLabel("Search users by login").fill(target.login.toUpperCase());
    await page.getByLabel("Search users by login").press("Enter");
    await expect(page.locator(".evo-admin-result-bar")).toContainText(`1 user whose login starts with ${target.login.toUpperCase()}`);
    await page.getByRole("row", { name: `Open ${target.name}` }).click();
    await expect(page.locator(".evo-admin-user-name")).toContainText(target.name);
    await expect(page.locator(".evo-admin-id-chip")).toContainText(targetId);

    // Revoke the first context's session.
    await page.getByRole("tab", { name: /^Sessions/ }).click();
    const sessionRows = page.locator("li.evo-admin-session-row");
    await expect(sessionRows).toHaveCount(2);
    await sessionRows.filter({ hasText: short(firstSession) }).getByRole("button", { name: /^Revoke the session on / }).click();
    await expect(page.locator(".evo-admin [data-evo-toast-region]")).toHaveText("Session revoked", { timeout: 30_000 });
    await expect(sessionRows).toHaveCount(1);
    // That context loses access at its next refresh, within a token lifetime.
    await first.clock.runFor(285_000);
    await expect(first.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });

    // Ban: the first confirm goes to the provider and back, the confirmation opens again, and a second click bans.
    answerAs(stack, admin);
    await page.getByRole("button", { name: "Ban", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: `Ban ${target.name}?` })).toBeVisible();
    await dialog.getByRole("button", { name: "Ban user" }).click();
    await page.waitForURL((url) => url.pathname === "/admin" && !url.search.includes("evo_reverified"), { timeout: 60_000 });
    await expect(dialog).toContainText(`You confirmed with GitHub. Confirm once more to ban ${target.name}.`, { timeout: 30_000 });
    await dialog.getByRole("button", { name: "Ban user" }).click();
    await expect(page.locator(".evo-admin [data-evo-toast-region]")).toHaveText(`${target.name} is banned`);
    await expect(page.locator(".evo-admin-banner")).toContainText(`${target.name} is banned`);

    // The banned user's other session has ended, and they cannot sign in.
    await second.reload();
    const signInLink = second.locator(".site-account").getByRole("link", { name: "Sign in" });
    await expect(signInLink).toBeVisible({ timeout: 30_000 });
    // The page has hydrated, so its scripts have loaded and the next navigation cuts nothing short. (Chromium can leave
    // this page's refused POST /auth/token counted as in flight, so a wait for network idle would not end.)
    await expect.poll(() => signInLink.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")))).toBe(true);
    answerAs(stack, target);
    await second.goto("/sign-in?redirect=%2Fprotected");
    await clickWhenHydrated(second.getByRole("button", { name: "Sign in with GitHub" }));
    await expect(second.getByRole("alert")).toContainText("Sign-in did not finish", { timeout: 60_000 });
    await expect(second.getByRole("button", { name: `Account menu for ${target.name}` })).toHaveCount(0);

    // Unban, then delete: the reverification is still recent, so each takes one confirm click.
    await page.getByRole("button", { name: "Unban", exact: true }).click();
    await dialog.getByRole("button", { name: "Unban user" }).click();
    await expect(page.locator(".evo-admin [data-evo-toast-region]")).toHaveText(`${target.name} is unbanned`);
    await expect(page.locator(".evo-admin-banner")).toHaveCount(0);
    await page.getByRole("button", { name: "Delete user", exact: true }).click();
    await dialog.getByRole("button", { name: "Delete user" }).click();
    await expect(page.locator(".evo-admin [data-evo-toast-region]")).toHaveText(`${target.name} was deleted`);

    // The deleted user is gone.
    await page.getByLabel("Search users by login").fill(target.login);
    await page.getByLabel("Search users by login").press("Enter");
    await expect(page.getByRole("heading", { name: "No user matches" })).toBeVisible();

    // The site-wide events name the admin as the actor of the ban, unban and deletion.
    await page.getByRole("button", { name: "Events", exact: true }).click();
    for (const label of ["User banned", "User unbanned", "User deleted"]) {
      const row = page.locator("li.evo-admin-event-row").filter({ hasText: label }).first();
      await expect(row.locator("[data-evo-actor]")).toContainText(`${admin.name}Admin`);
    }
    // The deleted user is no longer in the users map: their events show the short id, marked deleted.
    await expect(page.locator("li.evo-admin-event-row").filter({ hasText: "User deleted" }).first()).toContainText(`${short(targetId)}Deleted`);

    // A signed-in user who is not listed sees only the not-available state.
    const otherContext = await newContext();
    const otherPage = await otherContext.newPage();
    others.push(otherPage);
    await signIn(otherPage, stack, other, "/");
    await expectNotAvailable(otherPage);
  } finally {
    await park();
    await stack.listAdmins([]);
  }

  // With the list empty again, the admin too sees only the not-available state.
  await expectNotAvailable(page);
});

test("the admin's search filters the user list as a login prefix is typed, with no Enter", async ({ page, newContext, stack }) => {
  test.setTimeout(300_000);
  const admin = fakeUser(7201);
  // Two logins that start with the same letters in different letter case, and one that does not.
  const marta: FakeUser = { id: 7202, login: "marta7202", name: "Marta Quill" };
  const mark: FakeUser = { id: 7203, login: "Mark7203", name: "Mark Ode" };
  const zed: FakeUser = { id: 7204, login: "zed7204", name: "Zed Ash" };
  const others: Page[] = [];
  const park = async (): Promise<void> => {
    for (const each of others) await each.goto("about:blank");
    await settle(page);
    await page.goto("about:blank");
  };

  await signIn(page, stack, admin, "/profile");
  const adminId = await ownId(page);
  let martaId = "";
  for (const user of [marta, mark, zed]) {
    const other = await (await newContext()).newPage();
    others.push(other);
    await signIn(other, stack, user, "/profile");
    if (user === marta) martaId = await ownId(other);
  }

  try {
    await park();
    await stack.listAdmins([adminId]);
    await page.goto("/admin");
    await settle(page);
    await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 30_000 });
    const box = page.getByLabel("Search users by login");
    await expect(box).toHaveAttribute("placeholder", "Start of a login, such as ada");
    const rows = page.locator("tr.evo-admin-user-row");
    await expect(rows.filter({ hasText: zed.name })).toHaveCount(1);

    // Typing, and no Enter: the list narrows to the logins that start with the text, in any letter case.
    await clickWhenHydrated(box);
    await box.pressSequentially("mAR", { delay: 60 });
    await expect(page.locator(".evo-admin-result-bar")).toContainText("2 users whose login starts with mAR");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: marta.name })).toHaveCount(1);
    await expect(rows.filter({ hasText: mark.name })).toHaveCount(1);
    await expect(rows.filter({ hasText: zed.name })).toHaveCount(0);
    await expect(box).toHaveValue("mAR");

    // One letter more narrows it again; a prefix nobody has shows the empty state.
    await box.pressSequentially("t", { delay: 60 });
    await expect(page.locator(".evo-admin-result-bar")).toContainText("1 user whose login starts with mARt");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(marta.name);
    await box.pressSequentially("x", { delay: 60 });
    await expect(page.getByRole("heading", { name: "No user matches" })).toBeVisible();

    // A pasted full id finds that user on the same pause.
    await page.getByRole("button", { name: /^by / }).click();
    await page.getByRole("menuitemradio", { name: "User ID" }).click();
    const idBox = page.getByLabel("Search users by user id");
    await idBox.fill(martaId);
    await expect(page.locator(".evo-admin-result-bar")).toContainText(`1 user with user id ${martaId}`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(marta.name);

    // Emptying the box brings back the plain list.
    await idBox.fill("");
    await expect(page.locator(".evo-admin-result-bar")).toHaveCount(0);
    await expect(rows.filter({ hasText: zed.name })).toHaveCount(1);
  } finally {
    await park();
    await stack.listAdmins([]);
  }
});

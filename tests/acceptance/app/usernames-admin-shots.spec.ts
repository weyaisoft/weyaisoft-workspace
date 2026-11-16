// TST-0223's screenshots of the built admin page with usernames (review 18 section 7; REQ-0206) on the running Convex
// example: the user list's line with a username, the search's scope menu with Username, a search by username, the user
// page's Username row with Clear, the clear dialog, the dialog again after the provider confirmation, the clear while it
// is sent, and the row reading "No username" with the toast. It runs only when EVO_AUTH_USERNAMES_ADMIN_SHOTS names a
// folder, at 1440 by 900: in Chromium every state light and dark; in Firefox and WebKit the main states, light and dark.
//
// The states are reached as an administrator reaches them, with one exception a person cannot hold at will: the clear
// while it is sent, whose request the network layer holds until the shot is taken.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { passwordOf, signOut } from "./password-cases.js";
import { profileId } from "./second-factor-cases.js";
import { AVATAR_URL } from "./stack.js";
import { openAdmin, searchByUsername, usernameRowOf } from "./usernames-admin-cases.js";
import { usernameOf } from "./usernames-cases.js";
import { signUpWithUsername } from "./usernames-sign-up-cases.js";

const FOLDER = process.env["EVO_AUTH_USERNAMES_ADMIN_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_USERNAMES_ADMIN_SHOTS names a folder");
test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 60_000, navigationTimeout: 90_000 });

/** Waits until every transition and finite animation on the page has finished, then two frames. */
async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

/** Saves the page as `id`, light and dark: in Chromium every state; in the other engines only a main state. */
async function shot(page: Page, id: string, main = false): Promise<void> {
  const engine = page.context().browser()?.browserType().name() ?? "chromium";
  if (engine !== "chromium" && !main) return;
  mkdirSync(FOLDER, { recursive: true });
  // The pointer stays where the last click left it, which can hover a control under it, so it is moved off first.
  await page.mouse.move(0, 0);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await still(page);
    await page.screenshot({ path: join(FOLDER, engine === "chromium" ? `${id}-${scheme}.png` : `${id}-${scheme}-${engine}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("the admin page's usernames: the list line, the search, the Username row and the clear dialog", async ({ page, context, newContext, browserName, stack }) => {
  test.setTimeout(1_800_000);
  const address = emailOf("shots-admin-person", browserName);
  const person = nameOf(address);
  const name = usernameOf("shots-admin", browserName);
  const admin = fakeUser(7321);

  // A person holding a name, and the admin, listed in the stack's copy.
  await signUpWithUsername(page, context, address, passwordOf("shots-admin-person", browserName), name, false);
  await signOut(page, person);
  const adminPage = await (await newContext()).newPage();
  await signIn(adminPage, stack, admin, "/profile");
  const adminId = await profileId(adminPage);
  await settle(adminPage);
  await adminPage.goto("about:blank");
  await page.goto("about:blank");
  await stack.listAdmins([adminId]);

  try {
    // ---- the list and the search ----
    await openAdmin(adminPage);
    await expect(adminPage.getByRole("row", { name: `Open ${person}` }).locator("[data-evo-username]")).toHaveText(name);
    await shot(adminPage, "A-list", true);
    await clickWhenHydrated(adminPage.getByRole("button", { name: /^by / }));
    await expect(adminPage.getByRole("menuitemradio", { name: "Username" })).toBeVisible();
    await shot(adminPage, "A-search-scope");
    await adminPage.keyboard.press("Escape");
    const prefix = name.slice(0, -2).toUpperCase();
    await searchByUsername(adminPage, prefix);
    await expect(adminPage.locator(".evo-admin-result-bar")).toContainText(`1 user whose username starts with ${prefix}`);
    await shot(adminPage, "A-search", true);

    // ---- the user page's Username row and the clear dialog ----
    await adminPage.getByRole("row", { name: `Open ${person}` }).click();
    const value = usernameRowOf(adminPage);
    await expect(value.locator("[data-evo-username]")).toHaveText(name);
    await shot(adminPage, "A-user", true);
    stack.fake.setProfile({ id: admin.id, login: admin.login, name: admin.name, avatar_url: AVATAR_URL });
    await value.getByRole("button", { name: `Clear ${person}'s username` }).click();
    const dialog = adminPage.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: `Clear ${person}'s username?` })).toBeVisible();
    await shot(adminPage, "A-clear", true);
    await dialog.getByRole("button", { name: "Clear", exact: true }).click();
    await adminPage.waitForURL((url) => url.pathname === "/admin" && !url.search.includes("evo_reverified"), { timeout: 60_000 });
    await expect(dialog).toContainText(`You confirmed with GitHub. Confirm once more to clear ${person}'s username.`, { timeout: 30_000 });
    await settle(adminPage);
    await shot(adminPage, "A-clear-returned");

    // Clearing: the request held until the shot is taken, then let through (as usernames-sign-up-shots.spec.ts holds
    // U1's Save: the one matcher is kept for unroute, and the route is removed only once the request has gone on).
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const matcher = (url: URL): boolean => url.pathname === "/auth/admin/user/username";
    let continued: Promise<void> = Promise.resolve();
    const hold = (route: Route): Promise<void> => {
      continued = (async () => {
        await released;
        await route.continue();
      })();
      return continued;
    };
    await adminPage.route(matcher, hold);
    try {
      await dialog.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(dialog.locator('button[aria-busy="true"]')).toHaveCount(1);
      await shot(adminPage, "A-clearing");
    } finally {
      release();
      await continued;
      await adminPage.unroute(matcher, hold);
    }
    await expect(adminPage.locator(".evo-admin [data-evo-toast-region]")).toHaveText("Username cleared", { timeout: 30_000 });
    await expect(value).toHaveText("No username");
    await shot(adminPage, "A-cleared", true);
  } finally {
    await adminPage.goto("about:blank");
    await stack.listAdmins([]);
  }
});

// TST-0215's screenshots of the built username screens (review 18 section 7; REQ-0205, REQ-0206) on the running Convex
// example: the sign-in card's field, its refusal, the password step and the reset reached with a username, and every
// state of the profile's Username section with its dialogs. It runs only when EVO_AUTH_USERNAMES_SHOTS names a folder, at
// 1440 by 900: in Chromium every state light and dark; in Firefox and WebKit the main states, light and dark.
//
// The states are reached as a person reaches them, with these exceptions, which a person cannot reach at will: a name
// someone else holds and the server asking for a recent confirmation are answered by the network layer; and the profile
// with no password set or no email account is GET /me's answer with that account changed on its way to the page.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, settle, test } from "./fixtures.js";
import { emailOf, nameOf, signInField } from "./email-fixtures.js";
import { passwordOf, signOut, signUp } from "./password-cases.js";
import { USERNAME_REFUSED, openProfile, toUsernameStep, usernameOf, usernameSection } from "./usernames-cases.js";

const FOLDER = process.env["EVO_AUTH_USERNAMES_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_USERNAMES_SHOTS names a folder");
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
  // The pointer stays where the last click left it, which can hover a control that moved under it (the remove dialog's
  // "Email me a code" once the dialog grows its choices), so it is moved off the page's content first.
  await page.mouse.move(0, 0);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await still(page);
    await page.screenshot({ path: join(FOLDER, engine === "chromium" ? `${id}-${scheme}.png` : `${id}-${scheme}-${engine}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const atAuth = (path: string) => (url: URL): boolean => url.pathname === `/auth${path}`;

/** Answers the next request to the route with this status and body, without reaching the server. */
async function answerOnce(page: Page, path: string, status: number, body: unknown): Promise<void> {
  await page.route(atAuth(path), (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }), { times: 1 });
}

const reason = (value: string): { error: string; reason: string } => ({ error: "invalid_request", reason: value });

type MeBody = { user: Record<string, unknown>; accounts: Record<string, unknown>[] };

/** Opens the profile with GET /me's answer changed by `edit`, then puts the route back. */
async function profileWith(page: Page, edit: (body: MeBody) => MeBody): Promise<void> {
  const handler = async (route: Route): Promise<void> => {
    const response = await route.fetch();
    const body = (await response.json()) as MeBody;
    await route.fulfill({ response, json: edit(body) });
  };
  // unroute removes a route only when given the matcher it was added with, by identity, so the one matcher is kept.
  const matcher = atAuth("/me");
  await page.route(matcher, handler);
  try {
    await openProfile(page);
  } finally {
    await page.unroute(matcher, handler);
  }
}

/** What this spec causes itself: the refusals it asks for or answers. */
const OWN_DOING = [/status of 4\d\d\b/];

test("the username screens: the sign-in card and the profile's Username section", async ({ page, context, browserName, guards }) => {
  test.setTimeout(1_800_000);
  for (const guard of guards) guard.allowed.push(...OWN_DOING);
  const address = emailOf("shots-username", browserName);
  const password = passwordOf("shots-username", browserName);
  const name = usernameOf("shots", browserName);
  await signUp(page, context, address, password);
  const section = usernameSection(page);

  // ---- the profile ----
  await openProfile(page);
  await shot(page, "U-profile-empty", true);
  await clickWhenHydrated(section.getByRole("button", { name: "Add a username" }));
  await shot(page, "U-profile-adding", true);
  const field = section.getByLabel("Username", { exact: true });
  await field.fill("ab");
  await section.getByRole("button", { name: "Save", exact: true }).click();
  await expect(section.locator("[data-evo-error]")).toBeVisible();
  await shot(page, "U-profile-invalid");
  await field.fill("admin");
  await section.getByRole("button", { name: "Save", exact: true }).click();
  await expect(section.locator("[data-evo-error]")).toHaveText("That username isn't available. Choose another.", { timeout: 30_000 });
  await shot(page, "U-profile-reserved");
  await field.fill(name);
  await answerOnce(page, "/account/username", 400, reason("username_taken"));
  await section.getByRole("button", { name: "Save", exact: true }).click();
  await expect(section.locator("[data-evo-error]")).toHaveText("That username is taken. Choose another.");
  await shot(page, "U-profile-taken");
  await section.getByRole("button", { name: "Save", exact: true }).click();
  await expect(section.locator(".evo-row-label")).toHaveText(name, { timeout: 30_000 });
  await shot(page, "U-profile-set", true);

  await clickWhenHydrated(section.getByRole("button", { name: "Change", exact: true }));
  await shot(page, "U-profile-changing");
  await field.fill(usernameOf("other", browserName));
  await answerOnce(page, "/account/username", 403, { error: "reverification_required" });
  await section.getByRole("button", { name: "Save", exact: true }).click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("Confirm it's you to continue.");
  await shot(page, "U-profile-change-confirm", true);
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await section.getByRole("button", { name: "Cancel" }).click();

  await section.getByRole("button", { name: `Remove ${name}` }).click();
  const removal = page.getByRole("alertdialog");
  await expect(removal).toContainText("Remove your username?");
  await shot(page, "U-profile-remove", true);
  await answerOnce(page, "/account/username", 403, { error: "reverification_required" });
  await removal.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(removal.getByRole("button", { name: "Use your password" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "U-profile-remove-confirm");
  await removal.getByRole("button", { name: "Cancel" }).click();

  await profileWith(page, (body) => ({ ...body, accounts: body.accounts.map((account) => (account["provider"] === "email" ? { ...account, passwordSet: false, passwordChangedAt: null } : account)) }));
  await expect(section).toContainText("Set a password to sign in with your username.");
  await shot(page, "U-profile-no-password");
  await profileWith(page, (body) => ({ ...body, accounts: body.accounts.filter((account) => account["provider"] !== "email") }));
  await expect(section).toContainText("Add an email address to choose a username.");
  await shot(page, "U-profile-no-email-held");
  await profileWith(page, (body) => ({ user: { ...body.user, username: null }, accounts: body.accounts.filter((account) => account["provider"] !== "email") }));
  await expect(section).toContainText("Add an email address to choose a username.");
  await shot(page, "U-profile-no-email");
  await openProfile(page);

  // ---- the sign-in card ----
  await signOut(page, nameOf(address));
  await page.goto("/sign-in");
  await clickWhenHydrated(signInField(page));
  await expect(page.getByLabel("Email or username", { exact: true })).toBeVisible();
  await shot(page, "U-card", true);
  await signInField(page).fill("ab");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("[data-evo-email-form] [data-evo-error]")).toHaveText(USERNAME_REFUSED);
  await shot(page, "U-card-invalid");
  await toUsernameStep(page, name);
  await shot(page, "U-password-step", true);
  await page.getByLabel("Password", { exact: true }).fill(passwordOf("wrong", browserName));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(USERNAME_REFUSED, { timeout: 30_000 });
  await shot(page, "U-password-refused", true);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByText("Enter the email address for your account.")).toBeVisible();
  await settle(page);
  await shot(page, "U-reset", true);
});

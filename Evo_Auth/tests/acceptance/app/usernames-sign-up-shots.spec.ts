// TST-0219's screenshots of the built sign-up username screens (review 18 section 7; REQ-0205) on the running Convex
// example: the sign-up card's "Username (optional)" field with its hint, its two refusals, and state U1 with its field,
// its refusals and its saving state, and U1 without the name when the browser cannot recall it (section 15 A3). It runs only when EVO_AUTH_USERNAMES_SIGN_UP_SHOTS names a folder, at 1440 by 900:
// in Chromium every state light and dark; in Firefox and WebKit the main states, light and dark.
//
// The states are reached as a person reaches them (U1 by signing up with a name another person signed up with first; U1
// without the name by finishing through the emailed link after the address kept beside the name was cleared, as when
// storage is blocked), with these exceptions, which a person cannot reach at will: U1's Save answered as taken and as rate-limited, and held
// while it saves, are answered by the network layer.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, settle, test } from "./fixtures.js";
import { emailOf, nameOf, openLink, readMailbox } from "./email-fixtures.js";
import { passwordOf, signOut } from "./password-cases.js";
import { usernameOf } from "./usernames-cases.js";
import { U1_BODY_UNNAMED, U1_TITLE, USERNAME_INVALID, fillSignUp, signUpWithUsername } from "./usernames-sign-up-cases.js";

const FOLDER = process.env["EVO_AUTH_USERNAMES_SIGN_UP_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_USERNAMES_SIGN_UP_SHOTS names a folder");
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
  // The pointer stays where the last click left it, which can hover a control under it, so it is moved off the page's
  // content first.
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

/** What this spec causes itself: the refusals it asks for or answers. */
const OWN_DOING = [/status of 4\d\d\b/];

test("the sign-up username screens: the card's field and state U1", async ({ page, context, browserName, guards }) => {
  test.setTimeout(1_800_000);
  for (const guard of guards) guard.allowed.push(...OWN_DOING);
  const name = usernameOf("shots-taken", browserName);
  const form = page.locator("[data-evo-password-form]");

  // ---- the sign-up card ----
  await fillSignUp(page, emailOf("shots-signup-card", browserName), passwordOf("shots-signup-card", browserName), null);
  await settle(page);
  await shot(page, "U-signup", true);
  const field = page.getByLabel("Username (optional)", { exact: true });
  await field.fill(name);
  await shot(page, "U-signup-filled");
  await field.fill("ab");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(form.locator("[data-evo-error]")).toHaveText(USERNAME_INVALID);
  await shot(page, "U-signup-invalid", true);
  await field.fill("admin");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(form.locator("[data-evo-error]")).toHaveText("That username isn't available. Choose another.", { timeout: 30_000 });
  await shot(page, "U-signup-reserved");

  // ---- state U1: someone signs up with the name first, then a second person chooses it ----
  const holder = emailOf("shots-signup-holder", browserName);
  await signUpWithUsername(page, context, holder, passwordOf("shots-signup-holder", browserName), name, false);
  await signOut(page, nameOf(holder));
  await signUpWithUsername(page, context, emailOf("shots-signup-second", browserName), passwordOf("shots-signup-second", browserName), name, true);
  await shot(page, "U-taken", true);

  const u1 = page.locator("[data-evo-username-form]");
  const u1Field = page.getByLabel("Username", { exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await clickWhenHydrated(u1Field);
  await u1Field.fill("ab");
  await save.click();
  await expect(u1.locator("[data-evo-error]")).toHaveText(USERNAME_INVALID);
  await shot(page, "U-taken-invalid", true);
  await u1Field.fill("admin");
  await save.click();
  await expect(u1.locator("[data-evo-error]")).toHaveText("That username isn't available. Choose another.", { timeout: 30_000 });
  await shot(page, "U-taken-reserved");
  await u1Field.fill(usernameOf("shots-other", browserName));
  await answerOnce(page, "/account/username", 400, reason("username_taken"));
  await save.click();
  await expect(u1.locator("[data-evo-error]")).toHaveText("That username is taken. Choose another.");
  await shot(page, "U-taken-taken");
  await answerOnce(page, "/account/username", 429, { error: "rate_limited" });
  await save.click();
  await expect(u1.locator("[data-evo-error]")).toHaveText("Too many attempts. Wait a moment and try again.");
  await shot(page, "U-taken-limited");

  // Saving: the request held until the shot is taken, then let through. unroute removes a route only when given the
  // matcher it was added with, by identity, so the one matcher is kept. The route is removed only once the held request
  // has been let through: removing it while the handler waits left the request unanswered and the handler's continue
  // refused ("Route is already handled").
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const matcher = atAuth("/account/username");
  let continued: Promise<void> = Promise.resolve();
  const hold = (route: Route): Promise<void> => {
    continued = (async () => {
      await released;
      await route.continue();
    })();
    return continued;
  };
  await page.route(matcher, hold);
  try {
    await save.click();
    // While it saves the button reads "Saving…", so it is found as the form's submit button rather than by "Save".
    await expect(u1.locator('button[type="submit"]')).toHaveAttribute("aria-busy", "true");
    await shot(page, "U-taken-saving");
  } finally {
    release();
    await continued;
    await page.unroute(matcher, hold);
  }
  await expect(page.getByRole("heading", { name: U1_TITLE })).toHaveCount(0, { timeout: 30_000 });
  await settle(page);

  // ---- state U1 without the name: a third person chooses the held name and finishes through the emailed link after
  // the address and name this browser kept were cleared ----
  const second = emailOf("shots-signup-second", browserName);
  await signOut(page, nameOf(second));
  const third = emailOf("shots-signup-unnamed", browserName);
  await fillSignUp(page, third, passwordOf("shots-signup-unnamed", browserName), name);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  const message = await readMailbox(context, third);
  expect(message.url).not.toBeNull();
  await page.evaluate(() => window.localStorage.removeItem("evo-auth:email-address"));
  const landing = await openLink(context, message.url as string);
  await landing.getByRole("button", { name: "Finish signing in" }).click();
  await expect(landing.getByRole("heading", { name: U1_TITLE })).toBeVisible({ timeout: 30_000 });
  await expect(landing.locator("[data-evo-lede]")).toHaveText(U1_BODY_UNNAMED);
  await settle(landing);
  await shot(landing, "U-taken-unnamed", true);
  await landing.close();
});

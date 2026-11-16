// TST-0204's screenshots of passkey sign-up's built screens (REQ-0194: S1 to S4 and their refusals, and the link's
// landing) on the running Convex example, and REQ-0190's B7 and B7b (an app's own action asking for a recent
// confirmation through useReverification). It runs only when EVO_AUTH_PASSKEY_SIGN_UP_SHOTS names a folder: in Chromium
// at 1440 by 900, each state light and dark; in Firefox and WebKit, the main states light only.
//
// The states are reached as a person reaches them, with these exceptions, which a person cannot reach at will: an
// answer the stack cannot give on demand (a rate limit, too many attempts, an expired code or sign-up, an address that
// got an account meanwhile, a refused passkey, a dead link) is given by the network layer; the browser's prompt is held
// open by the page until the screenshot is taken; the passkey-only first screen is the page with emailAuth.password
// turned off in its server-rendered public config; and B7, the dialog's neutral words, is the example's own export
// action with its title and description taken out of the module the browser loads.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, settle, test } from "./fixtures.js";
import { emailOf, readMailbox } from "./email-fixtures.js";
import { proveWithCode, startPasskeySignUp } from "./passkey-sign-up-cases.js";

const FOLDER = process.env["EVO_AUTH_PASSKEY_SIGN_UP_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_PASSKEY_SIGN_UP_SHOTS names a folder");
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

/** Saves the page as `id`: light and dark in Chromium; in the other engines only a main state, light. */
async function shot(page: Page, id: string, main = false): Promise<void> {
  const engine = page.context().browser()?.browserType().name() ?? "chromium";
  if (engine !== "chromium" && !main) return;
  mkdirSync(FOLDER, { recursive: true });
  for (const scheme of engine === "chromium" ? (["light", "dark"] as const) : (["light"] as const)) {
    await page.emulateMedia({ colorScheme: scheme });
    await still(page);
    await page.screenshot({ path: join(FOLDER, engine === "chromium" ? `${id}-${scheme}.png` : `${id}-${scheme}-${engine}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const atAuth = (path: string) => (url: URL): boolean => url.pathname === `/auth${path}`;

/** Answers the next request to the route with this status, body and headers, without reaching the server. */
async function answerOnce(page: Page, path: string, status: number, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  await page.route(atAuth(path), (route) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) }), { times: 1 });
}

const reason = (value: string): { error: string; reason: string } => ({ error: "invalid_request", reason: value });

/** What this spec causes itself: the refusals it asks for or answers, and what its rewritten page causes. */
const OWN_DOING = [
  /status of 4\d\d\b/,
  /ERR_FAILED|Failed to fetch|NetworkError|Load failed|cancelled/i,
  /Hydration failed/,
  /@vite\/client|ws:\/\/(localhost|127\.0\.0\.1):3000\/\?token=/,
  /ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS/,
];

/**
 * The page's data writes a boolean as true or false, or as !0 or !1: emailAuth with its password turned off. emailAuth is
 * the only object whose password member is followed by code.
 */
const PASSWORD_OFF = (html: string): string => html.replace(/(["']?password["']?\s*:\s*)(?:true|!0)(\s*,\s*["']?code["']?\s*:)/g, "$1!1$2");

/** Opens `path` with its server-rendered page changed by `edit`; false when the edit found nothing to change. */
async function openConfigured(page: Page, path: string, edit: (html: string) => string): Promise<boolean> {
  let changed = false;
  await page.route(
    (url) => url.pathname === path,
    async (route: Route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const response = await route.fetch();
      const html = await response.text();
      const edited = edit(html);
      changed = edited !== html;
      const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name.toLowerCase() !== "content-length"));
      await route.fulfill({ status: response.status(), headers, body: edited });
    },
    { times: 1 },
  );
  await page.goto(path);
  await settle(page);
  return changed;
}

/** Holds the browser's next create() open until the returned function cancels it, as a person closing the prompt. */
async function holdPrompt(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const credentials = navigator.credentials;
    const create = credentials.create.bind(credentials);
    credentials.create = () =>
      new Promise((_, reject) => {
        (window as unknown as { cancelPrompt: () => void }).cancelPrompt = () => {
          credentials.create = create;
          reject(new DOMException("The operation either timed out or was not allowed.", "NotAllowedError"));
        };
      });
  });
  return () => page.evaluate(() => (window as unknown as { cancelPrompt: () => void }).cancelPrompt());
}

const nameField = (page: Page) => page.getByLabel("Name your new passkey");
const create = (page: Page) => page.getByRole("button", { name: "Create passkey" });

test("passkey sign-up's screens, by REQ-0194 state, and REQ-0190 B7 and B7b", async ({ page, context, newContext, browserName, guards }) => {
  test.setTimeout(1_800_000);
  for (const guard of guards) guard.allowed.push(...OWN_DOING);
  await context.credentials.install();

  // ---- S1 ----
  await page.goto("/sign-up");
  await clickWhenHydrated(page.getByLabel("Email address"));
  await shot(page, "S1", true);
  await page.getByRole("button", { name: "Use a password instead" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await shot(page, "S1-password-state");
  if (await openConfigured(page, "/sign-up", PASSWORD_OFF)) {
    await expect(page.getByText("Sign up for Example app with your email address and a passkey.")).toBeVisible();
    await shot(page, "S1-passkey-only");
  }
  const a = emailOf("shots-signup", browserName);
  await page.goto("/sign-up");
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(a);
  await answerOnce(page, "/passkeys/sign-up/start", 429, { error: "rate_limited" }, { "Retry-After": "150" });
  await page.getByRole("button", { name: "Continue with a passkey" }).click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("Wait 3 minutes");
  await shot(page, "S1-rate-limited");

  // ---- S2 ----
  await page.getByRole("button", { name: "Continue with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await shot(page, "S2", true);
  const code = page.getByLabel("Code");
  const proceed = page.getByRole("button", { name: "Continue", exact: true });
  const resend = page.getByRole("button", { name: "Send a new code" });
  await answerOnce(page, "/passkeys/sign-up/options", 400, reason("wrong_code"));
  await code.fill("000000");
  await proceed.click();
  await expect(page.getByText("That code isn't right. Check it and try again.")).toBeVisible();
  await shot(page, "S2-wrong-code");
  await answerOnce(page, "/passkeys/sign-up/start", 429, { error: "rate_limited" }, { "Retry-After": "150" });
  await resend.click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("Wait 3 minutes");
  await shot(page, "S2-rate-limited");
  await answerOnce(page, "/passkeys/sign-up/options", 400, reason("too_many_attempts"));
  await code.fill("000000");
  await proceed.click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("Too many wrong codes");
  await shot(page, "S2-too-many-attempts");
  await resend.click();
  await expect(page.getByText("New code sent")).toBeVisible({ timeout: 30_000 });
  await answerOnce(page, "/passkeys/sign-up/options", 400, reason("challenge_expired"));
  await code.fill("000000");
  await proceed.click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("expired");
  await shot(page, "S2-expired");
  await resend.click();
  await expect(page.getByText("New code sent")).toBeVisible({ timeout: 30_000 });

  // ---- S3 and S4 ----
  await proveWithCode(page, (await readMailbox(context, a, 3)).code as string);
  await settle(page);
  await shot(page, "S3", true);
  const offered = await nameField(page).inputValue();
  await nameField(page).fill("");
  await create(page).click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("Give the passkey a name");
  await shot(page, "S3-name-refused");
  await nameField(page).fill(offered);
  const cancel = await holdPrompt(page);
  await create(page).click();
  await expect(page.getByText("Your browser is asking for your passkey.")).toBeVisible();
  await shot(page, "S4", true);
  await cancel();
  await expect(create(page)).toBeVisible({ timeout: 30_000 });
  await answerOnce(page, "/passkeys/sign-up/verify", 400, reason("passkey_exists"));
  await create(page).click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("Couldn't create your passkey. Try again.");
  await shot(page, "S3-refused");
  await answerOnce(page, "/passkeys/sign-up/verify", 400, reason("address_taken"));
  await create(page).click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("This address already has an account.");
  await shot(page, "S3-address-taken");
  await page.getByRole("button", { name: "Use a different address" }).click();
  await startPasskeySignUp(page, a);
  await proveWithCode(page, (await readMailbox(context, a, 4)).code as string);
  await answerOnce(page, "/passkeys/sign-up/options", 400, reason("challenge_expired"));
  await create(page).click();
  await expect(page.locator("[data-evo-refusal]")).toContainText("This sign-up has expired.");
  await shot(page, "S3-expired");

  // ---- the link's landing ----
  const b = emailOf("shots-link", browserName);
  await startPasskeySignUp(page, b);
  const url = (await readMailbox(context, b)).url as string;
  const here = await context.newPage();
  await here.goto(url);
  await expect(here.getByRole("heading", { name: "Finish creating your account" })).toBeVisible({ timeout: 30_000 });
  await settle(here);
  await shot(here, "landing", true);
  await answerOnce(here, "/passkeys/sign-up/options", 400, { error: "invalid_request" });
  await clickWhenHydrated(here.getByRole("button", { name: "Continue", exact: true }));
  await expect(here.getByRole("heading", { name: "This link no longer works" })).toBeVisible({ timeout: 30_000 });
  await shot(here, "landing-dead-link");
  const other = await newContext();
  const elsewhere = await other.newPage();
  await elsewhere.goto(url);
  await expect(elsewhere.getByRole("heading", { name: "Finish creating your account" })).toBeVisible({ timeout: 30_000 });
  await settle(elsewhere);
  await shot(elsewhere, "landing-no-address", true);
  await clickWhenHydrated(elsewhere.getByRole("button", { name: "Continue", exact: true }));
  await expect(elsewhere.getByRole("heading", { name: "Open the link where you asked" })).toBeVisible({ timeout: 30_000 });
  await shot(elsewhere, "landing-other-browser");
  await here.goto(url);
  await clickWhenHydrated(here.getByRole("button", { name: "Continue", exact: true }));
  await expect(here.getByRole("heading", { name: "Create your passkey" })).toBeVisible({ timeout: 30_000 });
  await shot(here, "landing-to-S3");

  // ---- done: the passkey made, the person signed in ----
  await create(here).click();
  await expect(here.getByRole("button", { name: /^Account menu for / })).toBeVisible({ timeout: 30_000 });
  await settle(here);

  // ---- REQ-0190 B7 and B7b: the example's own export, which asks for a recent confirmation ----
  // B7: the same action with its title and description taken out of the module the browser loads.
  const exportModule = (url: URL): boolean => url.pathname.endsWith("/shared/export.ts");
  await here.route(exportModule, async (route) => {
    const response = await route.fetch();
    const source = (await response.text()).replace(/export const EXPORT_CONFIRM = Object\.freeze\(\{[\s\S]*?\}\);/, "export const EXPORT_CONFIRM = Object.freeze({});");
    await route.fulfill({ response, body: source });
  });
  await here.goto("/protected");
  await clickWhenHydrated(here.getByRole("button", { name: "Export my data" }));
  const dialog = here.getByRole("dialog");
  await expect(dialog).toContainText("Confirm it's you to continue", { timeout: 30_000 });
  // The title shows while the dialog still loads the person's ways to confirm: wait for the list itself.
  await expect(dialog).toContainText("Confirm with", { timeout: 30_000 });
  await shot(here, "REQ-0190-B7", true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await here.unroute(exportModule);
  await here.goto("/protected");
  await clickWhenHydrated(here.getByRole("button", { name: "Export my data" }));
  await expect(dialog).toContainText("Confirm it's you to export your data", { timeout: 30_000 });
  await expect(dialog).toContainText("Confirm with", { timeout: 30_000 });
  await shot(here, "REQ-0190-B7b", true);
  // Confirmed with the passkey, the export runs once more and shows the data.
  await dialog.getByRole("button", { name: "Use a passkey" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(here.locator(".export .facts")).toContainText("User id", { timeout: 30_000 });
  await shot(here, "protected-exported");

  // In every context the spec opened: the refusals it asks for or answers itself, and what the page served with its config
  // rewritten causes (it does not hydrate as the server rendered it, and cannot reach the development server's socket),
  // are its own doing, as in password-shots.spec.ts, not the product's.
  for (const guard of guards) {
    const own = guard.problems.filter((problem) => OWN_DOING.some((pattern) => pattern.test(problem)));
    guard.problems.splice(0, guard.problems.length, ...guard.problems.filter((problem) => !own.includes(problem)));
    guard.expected.push(...own);
  }
});

// TST-0196's screenshots of the two-step sign-in screens (PRD/mockups/REQ-0189.html and REQ-0190.html) on the running
// Convex example, named by the mockup's state id. It runs only when EVO_AUTH_SECOND_FACTOR_SHOTS names a folder: in
// Chromium at 1440 by 900, each state light and dark; in Firefox and WebKit, the main screens light only.
//
// The states are reached as a person reaches them, with these exceptions, which a person cannot reach at will: a moment
// while a request is out is held at the network until the screenshot is taken; an answer the stack cannot give on demand
// (too many attempts, an expired step, a rate limit, a cancelled passkey prompt) is given by the network layer or the
// page; the backup codes left (8, 2 and 0) and the account of a person with no email address are rewritten in the
// answer the server sent; and the admin's dialog for a person with no email address drops the address from the user's
// page answer. REQ-0190 B7 and B7b (an app's own action asking through useReverification) are shot in
// passkey-sign-up-shots.spec.ts, on the protected page's export. The emails (REQ-0190 D1 to D5b) are the email task's.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, settle, test } from "./fixtures.js";
import { emailOf, nameOf, readMailbox } from "./email-fixtures.js";
import { choosePassword, passwordOf, signOut, signUp, toPasswordStep } from "./password-cases.js";
import { confirmIn, finishWithCode, profileId, readCodes, readKey, setUpFromProfile, toSecondStep, twoStepSection } from "./second-factor-cases.js";

const FOLDER = process.env["EVO_AUTH_SECOND_FACTOR_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_SECOND_FACTOR_SHOTS names a folder");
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

/** Saves the page as `id`: light and dark in Chromium; in the other engines only a main screen, light. */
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

/** Holds the next request to the route until the returned function lets it go on, or fails it. */
async function hold(page: Page, path: string): Promise<(how: "continue" | "abort") => Promise<void>> {
  let release!: (how: "continue" | "abort") => void;
  const gate = new Promise<"continue" | "abort">((resolve) => (release = resolve));
  const handler = async (route: Route): Promise<void> => {
    const how = await gate;
    await (how === "continue" ? route.continue() : route.abort()).catch(() => undefined);
  };
  await page.route(atAuth(path), handler, { times: 1 });
  return async (how) => {
    release(how);
    // A signed-out page's refresh can leave the network busy (an unfinished 401 body), so nothing waits on it here.
  };
}

/** Answers the next request to the route with this status, body and headers, without reaching the server. */
async function answerOnce(page: Page, path: string, status: number, body: unknown, headers: Record<string, string> = {}): Promise<void> {
  await page.route(atAuth(path), (route) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) }), { times: 1 });
}

/**
 * Rewrites the JSON a GET route answers, each time, until the returned function removes the rewrite. Removing needs
 * the same matcher the route was added with, so it is made once. A request still inside the handler when it is
 * removed belongs to a page that has moved on, so its failure is not reported.
 */
async function rewriteJson(page: Page, path: string, edit: (body: Record<string, unknown>) => unknown): Promise<() => Promise<void>> {
  const matcher = atAuth(path);
  let removed = false;
  const handler = async (route: Route): Promise<void> => {
    if (route.request().method() !== "GET") return route.continue();
    try {
      const response = await route.fetch();
      await route.fulfill({ response, json: edit((await response.json()) as Record<string, unknown>) });
    } catch (error) {
      if (!removed) throw error;
    }
  };
  await page.route(matcher, handler);
  return async () => {
    removed = true;
    await page.unroute(matcher, handler);
  };
}

const reason = (value: string): { error: string; reason: string } => ({ error: "invalid_request", reason: value });

/**
 * Waits until the page is hydrated: its first button has React's handlers. Used on signed-out pages, where the
 * refresh's 401 answer on the Convex stack has a body that does not finish, so the network never goes quiet.
 */
async function hydrated(page: Page): Promise<void> {
  const button = page.locator("main button").first();
  await expect.poll(() => button.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")))).toBe(true);
}

/** Scrolls the profile's Two-step sign-in section into the middle of the window, as a person reading it would. */
async function showSection(page: Page): Promise<void> {
  await twoStepSection(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
}

async function openProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await expect(twoStepSection(page)).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await showSection(page);
}

async function cancelDialog(page: Page): Promise<void> {
  await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

/** Opens the pending step again from its marker, as the page does after a provider. */
async function reopenStep(page: Page): Promise<void> {
  await page.goto("/sign-in?evo_step=second_factor");
  await expect(page.getByRole("heading", { name: "Two-step sign-in", exact: true })).toBeVisible({ timeout: 30_000 });
  await hydrated(page);
}

/** What the person signed in on `page` sees on the admin page for the user named `name`. */
async function openAdminUser(admin: Page, name: string): Promise<void> {
  await admin.goto("/admin");
  await settle(admin);
  await expect(admin.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 60_000 });
  await clickWhenHydrated(admin.getByRole("row", { name: `Open ${name}` }));
  const card = admin.locator(".evo-admin-card").filter({ hasText: "Two-step sign-in" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await settle(admin);
  await card.evaluate((element) => element.scrollIntoView({ block: "center" }));
}

test("the two-step sign-in screens, by mockup state", async ({ page, context, newContext, stack, browserName, guards }) => {
  test.setTimeout(2_400_000);
  const allow = (): void => {
    for (const guard of guards) guard.allowed.push(/status of 4\d\d\b/, /ERR_FAILED|Failed to fetch|NetworkError|Load failed|cancelled/i);
  };
  allow();
  const contexts: BrowserContext[] = [context];
  const pages: Page[] = [page];
  const another = async (passkeys = false): Promise<Page> => {
    const made = await newContext();
    if (passkeys) await made.credentials.install();
    allow();
    contexts.push(made);
    const opened = await made.newPage();
    pages.push(opened);
    return opened;
  };
  // Changing the copy's config deploys again and the development server reloads open pages: park them all first.
  const park = async (): Promise<void> => {
    for (const each of pages) await each.goto("about:blank");
  };

  // ---- the profile (REQ-0190 A1 to A9, B1 to B6) ----
  await context.credentials.install();
  const a = emailOf("shots-a", browserName);
  const pa = passwordOf("shots-a", browserName);
  await signUp(page, context, a, pa);
  await openProfile(page);
  const section = twoStepSection(page);
  await expect(section).toContainText("Two-step sign-in is off");
  await shot(page, "REQ-0190-A1", true);

  await clickWhenHydrated(section.getByRole("button", { name: "Set up", exact: true }));
  await confirmIn(page, "password", pa);
  const editor = section.locator("[data-evo-two-step-editor]");
  await expect(editor.locator("[data-evo-qr] img")).toBeVisible({ timeout: 30_000 });
  await showSection(page);
  await shot(page, "REQ-0190-A2");
  const first = await readKey(editor);
  await shot(page, "REQ-0190-A2b");
  await editor.getByLabel("Enter the 6-digit code it shows").fill("000000");
  await editor.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(editor.locator("[data-evo-error]")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0190-A2c");
  await editor.getByLabel("Enter the 6-digit code it shows").fill(await first.next());
  await editor.getByRole("button", { name: "Turn on", exact: true }).click();
  await readCodes(section);
  await showSection(page);
  await shot(page, "REQ-0190-A3");
  await section.getByRole("button", { name: "Done", exact: true }).click();

  // A passkey too, for the passkey choice on the step and in the dialog.
  await clickWhenHydrated(page.getByRole("button", { name: "Add a passkey" }));
  await confirmIn(page, "authenticator", await first.next());
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Passkey added. You can sign in with it now." })).toBeVisible({ timeout: 30_000 });

  for (const [id, left, main] of [["A4", 8, true], ["A5", 2, false], ["A6", 0, false]] as const) {
    const undo = await rewriteJson(page, "/me", (body) => ({ ...body, secondFactor: { ...(body["secondFactor"] as Record<string, unknown>), backupCodesRemaining: left } }));
    await openProfile(page);
    await expect(section).toContainText(left === 0 ? "No backup codes left" : `${left} backup codes left`);
    await shot(page, `REQ-0190-${id}`, main);
    await undo();
  }

  // New backup codes: the dialog's choices, the code, a wrong one, checking; then the new codes.
  await openProfile(page);
  await section.getByRole("button", { name: "New backup codes" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Use a passkey" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0190-B1", true);
  await dialog.getByRole("button", { name: "Use your authenticator app" }).click();
  await shot(page, "REQ-0190-B2");
  await dialog.getByLabel("Code", { exact: true }).fill("000000");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog.locator("[data-evo-error]")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0190-B3");
  await dialog.getByLabel("Code", { exact: true }).fill(await first.next());
  const checking = await hold(page, "/second-factor/reverify");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog.locator("button[aria-busy=true]")).toBeVisible();
  await shot(page, "REQ-0190-B6");
  await checking("continue");
  await expect(section).toContainText("Your old backup codes no longer work.", { timeout: 30_000 });
  await readCodes(section);
  await showSection(page);
  await shot(page, "REQ-0190-A7");
  await section.getByRole("button", { name: "Done", exact: true }).click();

  // A backup code in the dialog, and too many attempts.
  await section.getByRole("button", { name: "Replace authenticator" }).click();
  await dialog.getByRole("button", { name: "Use a backup code" }).click();
  await dialog.getByLabel("Backup code", { exact: true }).fill("T9XC4-PN7");
  await shot(page, "REQ-0190-B4");
  await answerOnce(page, "/second-factor/reverify", 429, { error: "rate_limited" }, { "Retry-After": "240" });
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0190-B5");
  await cancelDialog(page);

  // Replacing the authenticator, and the replaced line.
  await section.getByRole("button", { name: "Replace authenticator" }).click();
  await confirmIn(page, "authenticator", await first.next());
  await expect(editor.locator("[data-evo-qr] img")).toBeVisible({ timeout: 30_000 });
  await showSection(page);
  await shot(page, "REQ-0190-A8");
  const second = await readKey(editor);
  await editor.getByLabel("Enter the 6-digit code it shows").fill(await second.next());
  await editor.getByRole("button", { name: "Replace authenticator" }).click();
  await expect(section).toContainText("Authenticator replaced.", { timeout: 30_000 });
  await showSection(page);
  await shot(page, "REQ-0190-A8b");

  await section.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await shot(page, "REQ-0190-A9", true);
  await cancelDialog(page);

  // ---- the second step (REQ-0189 A1 to A8b, A10) ----
  await signOut(page, nameOf(a));
  await toSecondStep(page, a, pa);
  await hydrated(page);
  await shot(page, "REQ-0189-A1", true);
  await page.getByLabel("Code", { exact: true }).fill("000000");
  const verifying = await hold(page, "/signin/second-factor/verify");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("[data-evo-code-form] button[aria-busy=true]")).toBeVisible();
  await shot(page, "REQ-0189-A2");
  await verifying("continue");
  await expect(page.locator("[data-evo-error]")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A3");

  await page.getByRole("button", { name: "Use a backup code" }).click();
  await page.getByLabel("Backup code", { exact: true }).fill("7KQ2M-9XW");
  await shot(page, "REQ-0189-A4");
  await page.getByLabel("Backup code", { exact: true }).fill("7KQ2M-9XWTP");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("[data-evo-error]")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A5");

  await page.getByRole("button", { name: "Use your authenticator" }).click();
  await page.getByLabel("Code", { exact: true }).fill("123456");
  await answerOnce(page, "/signin/second-factor/verify", 429, { error: "rate_limited" }, { "Retry-After": "240" });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Too many tries. Wait 4 minutes, then try again.")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A6");

  await reopenStep(page);
  const prompt = await hold(page, "/passkeys/signin/options");
  await page.getByRole("button", { name: "Use a passkey" }).click();
  await expect(page.getByText("Your browser is asking for your passkey.", { exact: false })).toBeVisible();
  await shot(page, "REQ-0189-A8");
  await prompt("abort");

  await reopenStep(page);
  // The person closing the browser's own prompt, which a test cannot click: the prompt answers NotAllowedError.
  await page.evaluate(() => {
    navigator.credentials.get = () => Promise.reject(new DOMException("The prompt was closed.", "NotAllowedError"));
  });
  await page.getByRole("button", { name: "Use a passkey" }).click();
  await expect(page.getByRole("button", { name: "Use a passkey" })).toBeFocused({ timeout: 30_000 });
  await shot(page, "REQ-0189-A8b");

  await reopenStep(page);
  await page.getByLabel("Code", { exact: true }).fill("123456");
  await answerOnce(page, "/signin/second-factor/verify", 400, reason("challenge_expired"));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "This sign-in has ended" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A7");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible({ timeout: 30_000 });

  await toSecondStep(page, a, pa);
  await page.getByLabel("Code", { exact: true }).fill("123456");
  await answerOnce(page, "/signin/second-factor/verify", 400, reason("too_many_attempts"));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "This sign-in has ended" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A7b");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByLabel("Email address")).toBeVisible({ timeout: 30_000 });

  // A password reset, and the step after it.
  const pa2 = passwordOf("shots-a2", browserName);
  await toPasswordStep(page, a);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible({ timeout: 30_000 });
  const reset = await readMailbox(context, a);
  await page.getByLabel("Code").fill(reset.code as string);
  await page.getByLabel("New password", { exact: true }).fill(pa2);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Password saved. One more step to sign in.")).toBeVisible({ timeout: 30_000 });
  await shot(page, "REQ-0189-A10");
  await finishWithCode(page, a, await second.next());

  // A person with no passkey (A1b), and one with no email address (A1c, the account rewritten as a display name).
  const pageB = await another();
  const b = emailOf("shots-b", browserName);
  const pb = passwordOf("shots-b", browserName);
  await signUp(pageB, contexts[1] as BrowserContext, b, pb);
  const bAuth = await setUpFromProfile(pageB, pb);
  await signOut(pageB, nameOf(b));
  await toSecondStep(pageB, b, pb);
  await hydrated(pageB);
  await shot(pageB, "REQ-0189-A1b");
  const undoAccount = await rewriteJson(pageB, "/signin/second-factor", (body) => ({ ...body, account: "Tomás Ruiz" }));
  await reopenStep(pageB);
  await shot(pageB, "REQ-0189-A1c");
  await undoAccount();
  await finishWithCode(pageB, b, await bAuth.authenticator.next());

  // A person with a passkey and no authenticator, for the passkey-only step under required.
  const pageP = await another(true);
  const p = emailOf("shots-p", browserName);
  const pp = passwordOf("shots-p", browserName);
  await signUp(pageP, contexts[2] as BrowserContext, p, pp);
  await pageP.goto("/profile");
  await settle(pageP);
  await clickWhenHydrated(pageP.getByRole("button", { name: "Add a passkey" }));
  await confirmIn(pageP, "password", pp);
  await pageP.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(pageP.getByRole("status").filter({ hasText: "Passkey added. You can sign in with it now." })).toBeVisible({ timeout: 30_000 });

  // ---- the admin page (REQ-0190 C1 to C4) ----
  const admin = await another();
  const adminAddress = emailOf("shots-admin", browserName);
  const adminPassword = passwordOf("shots-admin", browserName);
  await signUp(admin, contexts[3] as BrowserContext, adminAddress, adminPassword);
  const adminAuth = await setUpFromProfile(admin, adminPassword);
  const adminId = await profileId(admin);
  await park();
  await stack.listAdmins([adminId]);
  try {
    await openAdminUser(admin, nameOf(b));
    await shot(admin, "REQ-0190-C1", true);
    await admin.getByRole("button", { name: `Remove ${nameOf(b)}'s two-step sign-in` }).click();
    await expect(admin.getByRole("alertdialog")).toContainText("They'll get an email.");
    await shot(admin, "REQ-0190-C2");
    await cancelDialog(admin);

    const undoEmail = await rewriteJson(admin, "/admin/user", (body) => ({
      ...body,
      accounts: (body["accounts"] as { provider: string }[]).filter((account) => account.provider !== "email").concat([{ provider: "github", login: "truiz", linkedAt: Date.now() - 86_400_000 * 40 } as never]),
    }));
    await openAdminUser(admin, nameOf(b));
    await admin.getByRole("button", { name: `Remove ${nameOf(b)}'s two-step sign-in` }).click();
    await expect(admin.getByRole("alertdialog")).not.toContainText("They'll get an email.");
    await shot(admin, "REQ-0190-C2b");
    await cancelDialog(admin);
    await undoEmail();

    await openAdminUser(admin, nameOf(b));
    await admin.getByRole("button", { name: `Remove ${nameOf(b)}'s two-step sign-in` }).click();
    const removal = admin.getByRole("alertdialog");
    await removal.getByRole("button", { name: "Remove two-step sign-in" }).click();
    await removal.getByRole("button", { name: "Use your authenticator app" }).click();
    await removal.getByLabel("Code", { exact: true }).fill(await adminAuth.authenticator.next());
    await removal.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(admin.locator(".evo-admin-toast")).toHaveText("Two-step sign-in removed", { timeout: 30_000 });
    await admin.locator("[data-evo-removed-line]").evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot(admin, "REQ-0190-C3");

    await openAdminUser(admin, nameOf(p));
    await shot(admin, "REQ-0190-C4");
  } finally {
    await park();
    await stack.listAdmins([]);
  }

  // ---- required (REQ-0189 B1 to B6 and A9, REQ-0190 A11 to A11c) ----
  await park();
  await stack.requireSecondFactor(true);
  try {
    const pageN = await another();
    const n = emailOf("shots-new", browserName);
    const pn = passwordOf("shots-new", browserName);
    await pageN.goto("/sign-up");
    await choosePassword(pageN);
    const field = pageN.getByLabel("Email address");
    await clickWhenHydrated(field);
    await field.fill(n);
    await pageN.getByLabel("Password", { exact: true }).fill(pn);
    await pageN.getByRole("button", { name: "Create account" }).click();
    await expect(pageN.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
    const welcome = await readMailbox(contexts[4] as BrowserContext, n);
    await pageN.getByLabel("Code").fill(welcome.code as string);
    await pageN.getByRole("button", { name: "Create account" }).click();
    const card = pageN.locator("[data-evo-setup-form]");
    await expect(card.locator("[data-evo-qr] img")).toBeVisible({ timeout: 30_000 });
    await hydrated(pageN);
    await shot(pageN, "REQ-0189-B1", true);
    const nAuth = await readKey(card);
    await shot(pageN, "REQ-0189-B2");
    await card.getByLabel("Enter the 6-digit code it shows").fill("000000");
    await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    await expect(card.locator("[data-evo-error]")).toBeVisible({ timeout: 30_000 });
    await shot(pageN, "REQ-0189-B3");
    await card.getByLabel("Enter the 6-digit code it shows").fill(await nAuth.next());
    const confirming = await hold(pageN, "/second-factor/totp/confirm");
    await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
    await expect(card.locator("button[aria-busy=true]")).toBeVisible();
    await shot(pageN, "REQ-0189-B4");
    await confirming("continue");
    await readCodes(pageN.locator("body"));
    await shot(pageN, "REQ-0189-B5", true);
    await pageN.getByRole("button", { name: "Copy", exact: true }).click();
    await shot(pageN, "REQ-0189-B6");
    await pageN.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(pageN.getByRole("button", { name: `Account menu for ${nameOf(n)}` })).toBeVisible({ timeout: 30_000 });

    await openProfile(pageN);
    await expect(twoStepSection(pageN)).toContainText("asks everyone to use two-step sign-in");
    await shot(pageN, "REQ-0190-A11");
    await twoStepSection(pageN).getByRole("button", { name: "Turn off", exact: true }).click();
    await expect(pageN.getByRole("alertdialog")).toContainText("you'll set it up again the next time you sign in");
    await shot(pageN, "REQ-0190-A11b");
    await cancelDialog(pageN);

    await openProfile(page);
    await twoStepSection(page).getByRole("button", { name: "Turn off", exact: true }).click();
    await expect(page.getByRole("alertdialog")).toContainText("You'll be asked for your passkey after your password.");
    await shot(page, "REQ-0190-A11c");
    await cancelDialog(page);

    // Parked for the config change: open a page again before signing out.
    await pageP.goto("/profile");
    await expect(twoStepSection(pageP)).toBeVisible({ timeout: 30_000 });
    await settle(pageP);
    await signOut(pageP, nameOf(p));
    await toPasswordStep(pageP, p);
    await pageP.getByLabel("Password", { exact: true }).fill(pp);
    await pageP.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(pageP.getByRole("button", { name: "Use a passkey" })).toBeVisible({ timeout: 30_000 });
    await hydrated(pageP);
    await shot(pageP, "REQ-0189-A9");
  } finally {
    await park();
    await stack.requireSecondFactor(false);
  }

  // ---- turned off (REQ-0190 A10) ----
  await openProfile(page);
  await twoStepSection(page).getByRole("button", { name: "Turn off", exact: true }).click();
  const off = page.getByRole("alertdialog");
  await off.getByRole("button", { name: "Turn off", exact: true }).click();
  await off.getByRole("button", { name: "Use your authenticator app" }).click();
  await off.getByLabel("Code", { exact: true }).fill(await second.next());
  await off.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(twoStepSection(page)).toContainText("Two-step sign-in turned off.", { timeout: 30_000 });
  await showSection(page);
  await shot(page, "REQ-0190-A10");
});

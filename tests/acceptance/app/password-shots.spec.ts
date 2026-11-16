// TST-0169, the screenshots of the email-and-password screens (PRD/mockups/REQ-0170.html and REQ-0171.html) on the
// running Convex example, named by the mockup's state id. It runs only when EVO_AUTH_PASSWORD_SHOTS names a folder: in
// Chromium at 1440 by 900, each state light and dark; in Firefox and WebKit, the main screens light only.
//
// The states are reached as a person reaches them, with three exceptions that a person cannot reach at will: a moment
// while a request is out is held at the network until the screenshot is taken; an answer the stack cannot give on
// demand (too many attempts, a breached password while the copy's breach check is off, an address that belongs to
// another account, a password turned off after 100 failures) is given by the network layer; and the configuration
// variants (a password-only app, a minimum of 10, the breach check off) rewrite the public config in the page the
// server sent. The emails (REQ-0170 D1 to D4 and D6) are shot as the example's development mailbox page shows them, in
// its Email view; D5 (a password turned off) needs a hundred failed sign-ins and is not shot.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page, Route } from "@playwright/test";

import { clickWhenHydrated, expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import { USERNAME_REFUSED, askForEmail, emailOf, nameOf, otherCode, readMailbox, signInField, typeCode } from "./email-fixtures.js";
import { choosePassword, passwordOf, signOut, signUp, toPasswordStep } from "./password-cases.js";

const FOLDER = process.env["EVO_AUTH_PASSWORD_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_AUTH_PASSWORD_SHOTS names a folder");
test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 60_000, navigationTimeout: 90_000 });

/** Waits until every transition and finite animation on the page has finished, then two frames. */
async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    // A theme change starts its colour fades on the next frame: let that frame come before looking for them.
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
    await settle(page);
  };
}

/** Answers the next request to the route with this status and body, without reaching the server. */
async function answerOnce(page: Page, path: string, status: number, body: unknown): Promise<void> {
  await page.route(atAuth(path), (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }), { times: 1 });
}

/** Rewrites the JSON a GET route answers, each time, until the returned function removes the rewrite. */
async function rewriteJson(page: Page, path: string, edit: (body: Record<string, unknown>) => unknown): Promise<() => Promise<void>> {
  // A rewrite still fetching when the route is removed has its request handled for it, and its own fulfill is then
  // refused ("Route is already handled"), so removal waits for the rewrites in flight.
  const inFlight = new Set<Promise<void>>();
  const handler = (route: Route): Promise<void> => {
    const done = (async () => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, json: edit((await response.json()) as Record<string, unknown>) });
    })();
    inFlight.add(done);
    return done.finally(() => inFlight.delete(done));
  };
  // unroute removes a route only when given the matcher it was added with, by identity, so the one matcher is kept.
  const matcher = atAuth(path);
  await page.route(matcher, handler);
  return async () => {
    await Promise.allSettled(inFlight);
    await page.unroute(matcher, handler);
  };
}

/** Opens `path` with its server-rendered public config changed by `edit`; false when the edit found nothing to change. */
async function openConfigured(page: Page, path: string, edit: (html: string) => string): Promise<boolean> {
  let changed = false;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const response = await route.fetch();
      const html = await response.text();
      const shown = BREACH_ON(html);
      const edited = edit(shown);
      changed = edited !== shown;
      const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name.toLowerCase() !== "content-length"));
      await route.fulfill({ status: response.status(), headers, body: edited });
    },
    { times: 1 },
  );
  await page.goto(path);
  await settle(page);
  return changed;
}

// The page's data writes a boolean as true or false, or as !0 or !1.
const PASSWORD_ONLY = (html: string): string => html.replace(/(code["']?\s*:\s*)(?:true|!0)(\s*,\s*["']?link["']?\s*:\s*)(?:true|!0)/g, "$1!1$2!1");
const MIN_10 = (html: string): string => html.replace(/(minLength["']?\s*:\s*)15/g, "$110");
const NO_BREACH = (html: string): string => html.replace(/(breachCheck["']?\s*:\s*)(?:true|!0)/g, "$1!1");
/**
 * The copy runs with the breach check off, so no test calls the outside service; the mockups draw the line it shows
 * while the check is on, so the screenshots show the page as an app with the check on renders it.
 */
const BREACH_ON = (html: string): string => html.replace(/(breachCheck["']?\s*:\s*)(?:false|!1)/g, "$1!0");

/** What this spec's own rewrites cause in the browser: a hydration mismatch, and blocked sockets from a page it served. */
const OWN_DOING = [/Hydration failed/, /@vite\/client|ws:\/\/(localhost|127\.0\.0\.1):3000\/\?token=/, /ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS/];

const section = (page: Page, title: string) => page.locator(".evo-section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

/** Scrolls the section into the middle of the window, as a person reading it would. */
async function showSection(page: Page, title: string): Promise<void> {
  await section(page, title).evaluate((element) => element.scrollIntoView({ block: "center" }));
}

async function confirmWithPassword(page: Page, password: string): Promise<void> {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Use your password" }).click();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

async function closeDialog(page: Page): Promise<void> {
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/**
 * Opens the example's mailbox page in a page of its own, picks the newest message to `address` whose subject matches, in
 * the Email view (the HTML part as it is received), and waits until the message is drawn. The caller shoots and closes.
 */
async function openMail(context: BrowserContext, address: string, subject: RegExp): Promise<Page> {
  const mail = await context.newPage();
  await mail.goto("/mailbox");
  await expect(mail.getByRole("heading", { name: "Mailbox" })).toBeVisible();
  await settle(mail);
  const row = mail.getByRole("region", { name: "Emails" }).locator("button.mailbox-row").filter({ hasText: address }).filter({ hasText: subject }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await clickWhenHydrated(row);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(mail.getByRole("tab", { name: "Email" })).toHaveAttribute("aria-selected", "true");
  await expect(mail.frameLocator("iframe[title='The email as it is received']").locator("body")).toContainText(/\w/, { timeout: 30_000 });
  await settle(mail);
  return mail;
}

async function ownId(page: Page): Promise<string> {
  await page.goto("/profile");
  const line = page.locator(".evo-profile-id");
  await expect(line).toBeVisible({ timeout: 30_000 });
  await settle(page);
  return (await line.locator("span").nth(1).textContent()) ?? "";
}

test("the email-and-password screens, by mockup state", async ({ page, context, newContext, stack, browserName, guards }) => {
  test.setTimeout(1_200_000);
  // Held, failed and stand-in answers print as failed loads in every engine; they are this spec's own doing.
  const expectFailures = (): void => {
    for (const guard of guards) guard.allowed.push(/status of 4\d\d\b/, /ERR_FAILED|Failed to fetch|NetworkError|Load failed|cancelled/i);
  };
  expectFailures();
  // Every page the main context loads shows the breach line, as the mockups do (BREACH_ON).
  // Only the pages with a password rule: a document the test serves is a public one to Chromium, which then blocks its
  // sockets to this machine (the mailbox page's live list among them).
  await context.route(
    (url) => ["/sign-in", "/sign-up", "/profile"].includes(url.pathname),
    async (route) => {
      if (route.request().resourceType() !== "document") return route.fallback();
      const response = await route.fetch();
      const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name.toLowerCase() !== "content-length"));
      await route.fulfill({ status: response.status(), headers, body: BREACH_ON(await response.text()) });
    },
  );
  const address = emailOf("shots", browserName);
  const moved = emailOf("shots-moved", browserName);
  const first = passwordOf("shots", browserName);
  const second = passwordOf("shots-reset", browserName);
  const third = passwordOf("shots-changed", browserName);
  const named = "Maren Holloway";

  // ---- REQ-0170: sign-up ----
  await page.goto("/sign-up");
  await choosePassword(page);
  const signUpField = page.getByLabel("Email address");
  await clickWhenHydrated(signUpField);
  await shot(page, "0170-B1", true);
  await signUpField.fill(address);
  const newPassword = page.getByLabel("Password", { exact: true });
  await newPassword.fill(first.slice(0, 9));
  await shot(page, "0170-B2");
  await newPassword.fill("short pass");
  await page.getByRole("button", { name: "Create account" }).click();
  await shot(page, "0170-B3");
  await newPassword.fill(first);
  await answerOnce(page, "/email/sign-up", 400, { error: "invalid_request", reason: "password_breached" });
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await shot(page, "0170-B4");
  await newPassword.fill(first);
  const signingUp = await hold(page, "/email/sign-up");
  await page.getByRole("button", { name: "Create account" }).click();
  await shot(page, "0170-B5");
  await signingUp("continue");
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "0170-B6", true);
  const welcome = await readMailbox(context, address);
  await page.getByLabel("Code").fill(welcome.code as string);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: `Account menu for ${nameOf(address)}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await shot(page, "0170-B7");
  await signOut(page, nameOf(address));

  // ---- REQ-0170: the first card and the password step ----
  await page.goto("/sign-in");
  await clickWhenHydrated(signInField(page));
  await shot(page, "0170-A6", true);
  await toPasswordStep(page, address);
  await shot(page, "0170-A1", true);
  const passwordField = page.getByLabel("Password", { exact: true });
  await passwordField.fill(first);
  const checking = await hold(page, "/email/sign-in/password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await shot(page, "0170-A3");
  await checking("abort");
  await passwordField.fill(passwordOf("wrong", browserName));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(USERNAME_REFUSED);
  await shot(page, "0170-A4", true);
  await answerOnce(page, "/email/sign-in/password", 429, { error: "rate_limited" });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Too many");
  await shot(page, "0170-A5");

  // ---- REQ-0170: the configuration variants ----
  if (await openConfigured(page, "/sign-in", PASSWORD_ONLY)) {
    await signInField(page).fill(address);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible();
    await shot(page, "0170-A2");
  }
  if (await openConfigured(page, "/sign-up", MIN_10)) {
    await choosePassword(page);
    await page.getByLabel("Password", { exact: true }).fill("seven c");
    await shot(page, "0170-B8-min10", true);
  }
  if (await openConfigured(page, "/sign-up", NO_BREACH)) {
    await choosePassword(page);
    await shot(page, "0170-B9");
  }

  // ---- REQ-0170: the reset ----
  await toPasswordStep(page, address);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await shot(page, "0170-C1", true);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "0170-C2", true);
  const reset = await readMailbox(context, address, 2);
  await page.getByLabel("Code").fill(otherCode(reset.code as string));
  await page.getByLabel("New password", { exact: true }).fill(second);
  await shot(page, "0170-C3");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await shot(page, "0170-C4");
  await page.getByLabel("Code").fill(reset.code as string);
  await page.getByLabel("New password", { exact: true }).fill(second);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("heading", { name: "Password saved" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "0170-C5", true);
  await page.getByRole("button", { name: "Continue to Example app" }).click();
  await expect(page.getByRole("button", { name: `Account menu for ${nameOf(address)}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);

  // The expired code: a reset asked for on a page whose clock then runs past the ten minutes.
  {
    const late = await newContext();
    const latePage = await late.newPage();
    await latePage.clock.install();
    await toPasswordStep(latePage, address);
    await latePage.getByRole("button", { name: "Forgot password?" }).click();
    await latePage.getByRole("button", { name: "Send code" }).click();
    await expect(latePage.getByRole("heading", { name: "Choose a new password" })).toBeVisible({ timeout: 30_000 });
    await latePage.clock.fastForward("10:30");
    await settle(latePage);
    await shot(latePage, "0170-C4b");
    await latePage.close();
  }

  // ---- REQ-0171: the Name section ----
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Name", exact: true })).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await shot(page, "0171-A1", true);
  await clickWhenHydrated(page.getByRole("button", { name: "Change your name" }));
  await shot(page, "0171-A2");
  await page.getByLabel("Your name").fill(named);
  const saving = await hold(page, "/account/name");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await shot(page, "0171-A3");
  await saving("continue");
  await expect(page.getByText("Name saved.")).toBeVisible({ timeout: 30_000 });
  await shot(page, "0171-A4", true);
  await clickWhenHydrated(page.getByRole("button", { name: "Change your name" }));
  await page.getByLabel("Your name").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Enter a name.")).toBeVisible();
  await shot(page, "0171-A5");
  await page.getByRole("button", { name: "Cancel" }).click();

  // ---- REQ-0171: the Email address and Password sections at rest ----
  await showSection(page, "Email address");
  await shot(page, "0171-B1", true);
  await showSection(page, "Password");
  await shot(page, "0171-C2", true);

  // ---- REQ-0171: changing the address, with the dialog's password states ----
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "0171-B3", true);
  await shot(page, "0171-E1");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Use your password" }).click();
  const confirmField = dialog.getByLabel("Password", { exact: true });
  await confirmField.fill(second);
  await shot(page, "0171-E3");
  await confirmField.fill(passwordOf("wrong", browserName));
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await shot(page, "0171-E5");
  await confirmField.fill(second);
  const confirming = await hold(page, "/email/reverify/password");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await shot(page, "0171-E4");
  await confirming("continue");
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await shot(page, "0171-B4", true);
  await page.getByLabel("New email address").fill(moved);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByLabel(`Enter the code we sent to ${moved}`)).toBeVisible({ timeout: 30_000 });
  await shot(page, "0171-B5");
  const confirmMoved = await readMailbox(context, moved);
  await page.getByLabel(`Enter the code we sent to ${moved}`).fill(confirmMoved.code as string);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Address changed.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await shot(page, "0171-B7", true);

  // Another account's address: the dialog again (one confirmation covers one change), then a correct-looking code the
  // network layer answers as taken.
  await page.getByRole("button", { name: "Change address" }).click();
  await confirmWithPassword(page, second);
  await page.getByLabel("New email address").fill(emailOf("taken", browserName));
  await page.getByRole("button", { name: "Send code" }).click();
  await answerOnce(page, "/email/add/verify", 400, { error: "invalid_request", reason: "email_taken" });
  await page.getByLabel(`Enter the code we sent to ${emailOf("taken", browserName)}`).fill("482913");
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("This address belongs to another account.", { exact: false })).toBeVisible();
  await shot(page, "0171-B6");
  await page.goto("/profile");
  await settle(page);

  // ---- REQ-0171: changing the password ----
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "0171-C3", true);
  await confirmWithPassword(page, second);
  const changed = page.getByLabel("New password", { exact: true });
  await changed.fill(third.slice(0, 9));
  await shot(page, "0171-C4", true);
  await page.getByRole("button", { name: "Save password" }).click();
  await shot(page, "0171-C4b");
  await changed.fill(third);
  await answerOnce(page, "/email/password/change", 400, { error: "invalid_request", reason: "password_breached" });
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("appeared in a data breach", { exact: false })).toBeVisible();
  await shot(page, "0171-C4c");
  await changed.fill(third);
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Password changed.", { exact: false })).toBeVisible({ timeout: 30_000 });
  await shot(page, "0171-C5", true);

  // ---- REQ-0171: the dialog's code states ----
  await page.getByRole("button", { name: "Change address" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("dialog").getByLabel("Code")).toBeVisible({ timeout: 30_000 });
  await shot(page, "0171-E6");
  const reverify = await readMailbox(context, moved, 2);
  await page.getByRole("dialog").getByLabel("Code").fill(otherCode(reverify.code as string));
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  await shot(page, "0171-E8");
  await page.getByRole("dialog").getByLabel("Code").fill(reverify.code as string);
  const verifying = await hold(page, "/email/reverify/verify");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await shot(page, "0171-E7");
  await verifying("abort");
  await page.goto("/profile");
  await settle(page);

  // ---- REQ-0171: removing the address ----
  // Removal is offered only beside another way to sign in, as in the mockup, whose person also has GitHub: the profile is
  // shown with a GitHub account added to what GET /me answers.
  const withGithub = await rewriteJson(page, "/me", (body) => ({
    ...body,
    accounts: [...(body["accounts"] as unknown[]), { provider: "github", providerUserId: "github-shots", login: "mholloway", linkedAt: Date.now() - 86_400_000 * 40 }],
  }));
  await page.goto("/profile");
  await settle(page);
  await clickWhenHydrated(page.getByRole("button", { name: `Remove ${moved}` }));
  const removal = page.getByRole("alertdialog");
  await expect(removal).toBeVisible();
  await shot(page, "0171-B8", true);
  await removal.getByRole("button", { name: "Cancel" }).click();
  await expect(removal).toHaveCount(0);
  await withGithub();

  // ---- REQ-0171: a password turned off ----
  const turnedOff = await rewriteJson(page, "/me", (body) => ({
    ...body,
    accounts: (body["accounts"] as Record<string, unknown>[]).map((account) => (account["provider"] === "email" ? { ...account, passwordDisabled: true } : account)),
  }));
  await page.goto("/profile");
  await settle(page);
  await showSection(page, "Password");
  await shot(page, "0171-C6", true);
  await page.getByRole("button", { name: "Set a new password" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "0171-C7");
  await closeDialog(page);
  await turnedOff();

  // ---- REQ-0171: a person with no password, and one with no address ----
  const codeOnly = emailOf("shots-code", browserName);
  const coded = await newContext();
  const codedPage = await coded.newPage();
  await askForEmail(codedPage, codeOnly);
  const signInCode = await readMailbox(coded, codeOnly);
  await typeCode(codedPage, signInCode.code as string);
  await expect(codedPage.getByRole("button", { name: `Account menu for ${nameOf(codeOnly)}` })).toBeVisible({ timeout: 30_000 });
  await codedPage.goto("/profile");
  await settle(codedPage);
  await showSection(codedPage, "Password");
  await shot(codedPage, "0171-C1", true);
  await codedPage.getByRole("button", { name: "Change address" }).click();
  await expect(codedPage.getByRole("dialog")).toBeVisible();
  await shot(codedPage, "0171-E2");
  await closeDialog(codedPage);

  const githubUser = fakeUser(7301 + ["chromium", "firefox", "webkit"].indexOf(browserName));
  const viaGithub = await newContext();
  const githubPage = await viaGithub.newPage();
  await signIn(githubPage, stack, githubUser, "/profile");
  await settle(githubPage);
  await showSection(githubPage, "Email address");
  await shot(githubPage, "0171-B2", true);

  // ---- REQ-0171: adding a passkey as a person whose only sign-in is an address and a password ----
  const keyAddress = emailOf("shots-key", browserName);
  const keyPassword = passwordOf("shots-key", browserName);
  const keyed = await newContext();
  await keyed.credentials.install();
  const keyedPage = await keyed.newPage();
  await signUp(keyedPage, keyed, keyAddress, keyPassword);
  await keyedPage.goto("/profile");
  await settle(keyedPage);
  await showSection(keyedPage, "Passkeys");
  await clickWhenHydrated(keyedPage.getByRole("button", { name: "Add a passkey" }));
  const keyDialog = keyedPage.getByRole("dialog");
  await expect(keyDialog.getByRole("button", { name: "Use your password" })).toBeVisible();
  await shot(keyedPage, "0171-F1", true);
  await keyDialog.getByRole("button", { name: "Use your password" }).click();
  await keyDialog.getByLabel("Password", { exact: true }).fill(keyPassword);
  await shot(keyedPage, "0171-F2");
  await keyDialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(keyDialog).toBeHidden({ timeout: 30_000 });
  await expect(keyedPage.getByText("Confirmed with your password")).toBeVisible();
  await showSection(keyedPage, "Passkeys");
  await shot(keyedPage, "0171-F3", true);
  await keyedPage.getByRole("button", { name: "Cancel" }).click();

  // ---- REQ-0170: the emails, as the development mailbox page shows them in its Email view ----
  // The notice to an address that already has an account: a sign-up with the address of the account made by code above.
  const duplicate = await newContext();
  const duplicatePage = await duplicate.newPage();
  await duplicatePage.goto("/sign-up");
  await choosePassword(duplicatePage);
  const duplicateField = duplicatePage.getByLabel("Email address");
  await clickWhenHydrated(duplicateField);
  await duplicateField.fill(codeOnly);
  await duplicatePage.getByLabel("Password", { exact: true }).fill(passwordOf("shots-duplicate", browserName));
  await duplicatePage.getByRole("button", { name: "Create account" }).click();
  await expect(duplicatePage.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  const emails: readonly (readonly [string, string, RegExp])[] = [
    ["0170-D1", address, /sign-up code/],
    ["0170-D2", moved, /Confirm your email address/],
    ["0170-D3", address, /Reset your .* password/],
    ["0170-D4", codeOnly, /already exists/],
    ["0170-D6", moved, /Confirm it.s you/],
  ];
  for (const [id, to, subject] of emails) {
    const mail = await openMail(context, to, subject);
    await shot(mail, id, true);
    await mail.close();
  }

  // ---- REQ-0171: the admin page ----
  const adminId = await ownId(page);
  for (const each of [page, codedPage, githubPage]) await each.goto("about:blank");
  await stack.listAdmins([adminId]);
  try {
    await page.goto("/admin");
    await settle(page);
    await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 60_000 });
    await shot(page, "0171-D4", true);
    await clickWhenHydrated(page.getByRole("row", { name: `Open ${named}` }));
    await expect(page.locator("[data-evo-accounts] li").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-evo-password-state="set"]')).toBeVisible();
    await shot(page, "0171-D1", true);
    await page.goto("/admin");
    await settle(page);
    await clickWhenHydrated(page.getByRole("row", { name: `Open ${nameOf(codeOnly)}` }));
    await expect(page.locator("[data-evo-accounts] li").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-evo-password-state="none"]')).toBeVisible();
    await shot(page, "0171-D2");
    const adminOff = await rewriteJson(page, "/admin/user", (body) => ({
      ...body,
      accounts: (body["accounts"] as Record<string, unknown>[]).map((account) => (account["provider"] === "email" ? { ...account, passwordSet: true, passwordDisabled: true } : account)),
    }));
    await page.goto("/admin");
    await settle(page);
    await clickWhenHydrated(page.getByRole("row", { name: `Open ${named}` }));
    await expect(page.locator("[data-evo-accounts] li").first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-evo-password-state="off"]')).toBeVisible();
    await shot(page, "0171-D3");
    await adminOff();
  } finally {
    await page.goto("about:blank");
    await stack.listAdmins([]);
    // The lines this spec's rewrites cause are its own doing, not the product's.
    for (const guard of guards) {
      const own = guard.problems.filter((problem) => OWN_DOING.some((pattern) => pattern.test(problem)));
      guard.problems.splice(0, guard.problems.length, ...guard.problems.filter((problem) => !own.includes(problem)));
      guard.expected.push(...own);
    }
  }
});

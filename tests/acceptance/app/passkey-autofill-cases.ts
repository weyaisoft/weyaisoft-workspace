// TST-0207's cases (REQ-0195, ARC-0131, ARC-0133, review 17 section 14's last paragraph), written once and run on both
// example stacks (passkey-autofill.spec.ts on Convex, server-passkey-autofill.spec.ts on evo-auth-server) with
// Playwright's virtual authenticator in each browser context.
//
// What Playwright 1.65's authenticator can show, and what it cannot: it answers isConditionalMediationAvailable() true
// and completes navigator.credentials.get({ mediation: "conditional" }) in Chromium, Firefox and WebKit, but it answers
// at once with the first passkey it holds for the site, with no list and no person picking, and it ignores the abort
// signal (IMP-0118's first check). So these cases prove the request the card makes and what follows a pick; the
// browser's own list and an abort closing it are the owner's check TST-0209.
//
// A person who made their account with a passkey (its user handle the 22-character handle, not the user's id) opens the
// sign-in page and is signed in by autofill, with no click; the "Sign in with a passkey" button still signs in beside
// autofill; and a second step pending in another tab of the same browser is not cancelled by autofill's request, whose
// options are the ordinary ones. TST-0208's screenshots of the card are taken here too, only when asked for. Every
// address is made up, under example.test.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, BrowserContextOptions, Page, Request, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { allowPasskeyAutofill, clickWhenHydrated, settle } from "./fixtures.js";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";
import { createPasskey, proveWithCode, startPasskeySignUp } from "./passkey-sign-up-cases.js";
import { passwordOf, signOut, signUp } from "./password-cases.js";
import { finishWithCode, refusalsExpected, setUpFromProfile, toSecondStep } from "./second-factor-cases.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

interface PasskeyPost {
  readonly path: "options" | "verify";
  readonly body: string | null;
  /** The page that sent it, for the failure message. */
  readonly from: string;
}

/** The POSTs to signin/options and signin/verify the context's pages send, each with its body as text. */
function passkeyPosts(context: BrowserContext): PasskeyPost[] {
  const seen: PasskeyPost[] = [];
  context.on("request", (request: Request) => {
    if (request.method() !== "POST") return;
    const { pathname } = new URL(request.url());
    const from = request.frame().url();
    if (pathname.endsWith("/passkeys/signin/options")) seen.push({ path: "options", body: request.postData(), from });
    else if (pathname.endsWith("/passkeys/signin/verify")) seen.push({ path: "verify", body: null, from });
  });
  return seen;
}

/** The posts as path and body, for comparing; the full list, with each page, is the failure message. */
function expectPosts(seen: readonly PasskeyPost[], expected: readonly { readonly path: string; readonly body: string | null }[]): void {
  expect(
    seen.map(({ path, body }) => ({ path, body })),
    JSON.stringify(seen),
  ).toEqual(expected);
}

/** The one passkey the context's authenticator holds for localhost, its private key included. */
async function heldPasskey(context: BrowserContext): Promise<Awaited<ReturnType<BrowserContext["credentials"]["get"]>>[number]> {
  const held = await context.credentials.get({ rpId: "localhost" });
  expect(held).toHaveLength(1);
  return held[0] as (typeof held)[number];
}

const CONDITIONAL = '{"conditional":true}';

export function passkeyAutofillCases(test: AnyTest, label: string): void {
  test.describe(`${label}: passkey autofill`, () => {
    test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

    test(`${label}: a passkey made at sign-up signs in by autofill on the sign-in page, with no click, and the button still signs in beside it`, async ({
      page,
      context,
      newContext,
      browserName,
      guards,
    }: Fixtures) => {
      test.setTimeout(360_000);
      refusalsExpected(guards);
      await context.credentials.install();
      await allowPasskeyAutofill(context);
      const address = emailOf("autofill", browserName);
      await startPasskeySignUp(page, address);
      await proveWithCode(page, (await readMailbox(context, address)).code as string);
      await createPasskey(page, address);
      // The handle passkey sign-up made: 22 base64url characters, not the user's id.
      expect(Buffer.from((await heldPasskey(context)).userHandle, "base64url").toString("utf8")).toMatch(/^[A-Za-z0-9_-]{22}$/);
      await signOut(page, nameOf(address));
      expect(await hasSession(page)).toBe(false);

      // Opening the sign-in page is all: autofill asks with { conditional: true }, the authenticator answers, verify signs in.
      const posts = passkeyPosts(context);
      await page.goto("/sign-in");
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      await settle(page);
      expect(await hasSession(page)).toBe(true);
      expectPosts(posts, [
        { path: "options", body: CONDITIONAL },
        { path: "verify", body: null },
      ]);

      // Another browser with autofill on whose authenticator holds nothing yet: autofill asks, the authenticator has no
      // passkey to give, and the card waits. The same passkey is then put on it, and the button signs in with it.
      const other = await newContext();
      refusalsExpected(guards);
      await other.credentials.install();
      await allowPasskeyAutofill(other);
      const otherPosts = passkeyPosts(other);
      const otherPage = await other.newPage();
      await otherPage.goto("/sign-in");
      await expect.poll(() => otherPosts.length, { timeout: 30_000 }).toBe(1);
      await settle(otherPage);
      expectPosts(otherPosts, [{ path: "options", body: CONDITIONAL }]);
      await expect(otherPage.locator("[data-evo-refusal]")).toHaveCount(0);
      // Copied after its last use, so its signature counter is the one the server last saw.
      const passkey = await heldPasskey(context);
      await other.credentials.create(passkey.rpId, passkey);
      await clickWhenHydrated(otherPage.getByRole("button", { name: "Sign in with a passkey" }));
      await expect(accountMenuOf(otherPage, address)).toBeVisible({ timeout: 30_000 });
      await settle(otherPage);
      expectPosts(otherPosts, [
        { path: "options", body: CONDITIONAL },
        { path: "options", body: null },
        { path: "verify", body: null },
      ]);
    });

    test(`${label}: autofill's request leaves a second step pending in another tab, which then finishes`, async ({ page, context, browserName, guards }: Fixtures) => {
      test.setTimeout(360_000);
      refusalsExpected(guards);
      await context.credentials.install();
      await allowPasskeyAutofill(context);
      const address = emailOf("autofill-step", browserName);
      const password = passwordOf("autofill-step", browserName);
      await signUp(page, context, address, password);
      const { authenticator } = await setUpFromProfile(page, password);
      await signOut(page, nameOf(address));

      // Tab one stops at the second step.
      await toSecondStep(page, address, password);

      // Tab two opens the sign-in page: autofill asks with { conditional: true } and gets the ordinary options.
      const second = await context.newPage();
      const answered = second.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/passkeys/signin/options"));
      await second.goto("/sign-in");
      const options = await answered;
      expect(options.request().postData()).toBe(CONDITIONAL);
      expect(options.status()).toBe(200);
      expect(((await options.json()) as { allowCredentials: unknown[] }).allowCredentials).toEqual([]);
      expect((await options.allHeaders())["set-cookie"] ?? "").not.toMatch(/_signin=/);
      await settle(second);
      await second.close();

      // Tab one's second step is still pending and signs in with the authenticator's code.
      await finishWithCode(page, address, await authenticator.next());
    });
  });

  // TST-0208: the sign-in card with autofill running and the email field focused, light and dark at 1440 by 900, only
  // when EVO_AUTH_PASSKEY_AUTOFILL_SHOTS names a folder. The authenticator holds no passkey, so the page stays on the
  // card; a headless browser's screenshot holds the page only, so the browser's own list is never in it.
  test.describe(`${label}: passkey autofill screenshots`, () => {
    const folder = process.env["EVO_AUTH_PASSKEY_AUTOFILL_SHOTS"] ?? "";
    test.skip(folder === "", "screenshots are taken only when EVO_AUTH_PASSKEY_AUTOFILL_SHOTS names a folder");
    test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 60_000, navigationTimeout: 90_000 });

    test(`${label}: the sign-in card with autofill running and the email field focused`, async ({ page, context, browserName }: Fixtures) => {
      await context.credentials.install();
      await allowPasskeyAutofill(context);
      const posts = passkeyPosts(context);
      await page.goto("/sign-in");
      const field = page.getByLabel("Email address");
      await clickWhenHydrated(field);
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("autocomplete", "email webauthn");
      await expect.poll(() => posts.filter((post) => post.body === CONDITIONAL).length, { timeout: 30_000 }).toBeGreaterThan(0);
      await settle(page);
      mkdirSync(folder, { recursive: true });
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        // The theme's colour transitions finish before the picture is taken.
        await page.evaluate(async () => {
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const finite = document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
          await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        await page.screenshot({ path: join(folder, `REQ-0195-${label}-email-focused-${scheme}-${browserName}.png`) });
      }
    });
  });
}

// TST-0193, two-step sign-in in React (REQ-0189, REQ-0190; review 16 sections 8, 10 and 13 to 17): SignIn's second step
// from a first factor's JSON answer and from the redirect marker, with a code, a backup code and a passkey, the wrong,
// rate-limited and ended states, "Back to sign in" and "Start again" cancelling first; set-up during sign-in with the
// codes shown before the card goes on; the profile's Two-step sign-in section; and the confirm-identity dialog's choices
// for a person with an authenticator. Codes, keys and the QR code are never kept in storage or the address bar.

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { SignIn, UserProfile } from "../../src/components/index.js";
import { defaultLocalization as en, formatMessage } from "../../src/localization/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { passwordTried, resetTried, withPassword } from "./emailPasswordStates.js";
import { ENGLISH_DATA, type StateData } from "./states.js";
import { SIGN_IN_OPTIONS, assertion, fake, supportPasskeys, throws } from "./webauthn.js";
import {
  type ApiReply,
  CONFIG,
  NOW,
  SID_1,
  UA_CHROME_WINDOWS,
  api,
  assign,
  click,
  currentPath,
  installComponents,
  locate,
  makeContext,
  mountWith,
  ok,
  refused,
  sessionsReply,
  settle,
} from "./setup.js";

installComponents();

const SECOND_FACTOR = { enabled: true, required: false } as const;
const DATA: StateData = withPassword(ENGLISH_DATA, {}, { secondFactor: SECOND_FACTOR, appName: "Notes" });
const MASKED = "a•••@example.test";
const VERIFY = { step: "verify", methods: ["authenticator", "backup_code"], expiresAt: NOW + 600_000, account: MASKED } as const;
const WITH_PASSKEY = { ...VERIFY, methods: ["authenticator", "backup_code", "passkey"] } as const;
const SET_UP = { step: "set_up", methods: ["authenticator"], expiresAt: NOW + 600_000, account: MASKED } as const;
const SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: NOW + 900_000, redirect: "/notes" });
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });
// An obviously made-up base32 key (the alphabet twice) and a QR code of one module.
const FAKE_KEY = "ABCDEFGHIJKLMNOP".repeat(2);
const URI = `otpauth://totp/Notes:${encodeURIComponent("ada@example.test")}?issuer=Notes`;
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path d="M4 4h1v1H4z"/></svg>';
const STARTED = ok({ secret: FAKE_KEY, uri: URI, qrSvg: QR });
const CODES = ["AB12C-DE34F", "GH56J-KL78M", "NP9QR-ST2UV", "WX3YZ-4ABCD", "EF5GH-6JKLM", "NP7QR-8STUV", "WX9YZ-2ABCD", "EF3GH-4JKLM", "NP5QR-6STUV", "WX7YZ-8ABCD"];

const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const buttonByText = (root: ParentNode, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) => text(button).includes(label));
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const posts = (): { path: string; body: unknown; authorization: string | undefined }[] =>
  api.current.calls.filter((call) => call.method === "POST").map((call) => ({ path: call.path, body: JSON.parse(call.body ?? "null"), authorization: call.authorization }));
const postPaths = (): string[] => posts().map((call) => call.path);
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const choiceButtons = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("dialog[open] [data-evo-choices] .evo-provider-button")];
const choices = (): string[] => choiceButtons().map((button) => text(button));
const section = (root: ParentNode, title: string): HTMLElement => {
  const found = [...root.querySelectorAll<HTMLElement>(".evo-section")].find((element) => text(element.querySelector("h2, h3")) === title);
  if (found === undefined) throw new Error(`no section ${title}`);
  return found;
};

async function type(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("type: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** Everything the browser kept: both storages and the address bar. */
function kept(): string {
  const values: string[] = [window.location.href];
  for (const storage of [sessionStorage, localStorage]) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i) ?? "";
      values.push(key, storage.getItem(key) ?? "");
    }
  }
  return values.join("\n");
}

/** fetch answering a 429 with Retry-After, which the shared fake does not set. */
function retryAfter(seconds: number): void {
  const inner = api.current.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await inner(input, init);
    if (response.status !== 429) return response;
    return new Response(await response.text(), { status: 429, headers: { "Retry-After": String(seconds) } });
  });
}

/** The password step answered with a pending second step: SignIn shows it with no second request. */
async function secondStep(pending: unknown = VERIFY, data: StateData = DATA) {
  return passwordTried(data, ok({ secondFactor: pending }));
}

const signedOut = () => mountWith(makeContext({ isSignedIn: false, publicConfig: DATA.config }).value, () => createElement(SignIn));
const codeInput = (root: ParentNode): HTMLInputElement => q(root, "[data-evo-code-form] input[autocomplete=one-time-code]") as HTMLInputElement;
const submitCode = (root: ParentNode): Promise<void> => click(q(root, "[data-evo-code-form] button[type=submit]"));

describe("SignIn's second step", () => {
  it("shows from the first factor's answer with no second request, for whom it is, with a numeric one-time-code field", async () => {
    const tab = await secondStep();
    expect(postPaths()).toEqual(["/email/sign-in/password"]);
    expect(api.current.count("GET", "/signin/second-factor")).toBe(0);
    expect(text(tab.container.querySelector("h2"))).toBe(en.secondStepTitle);
    expect(text(q(tab.container, "[data-evo-account-name]"))).toBe(MASKED);
    const input = codeInput(tab.container);
    expect(input.getAttribute("inputmode")).toBe("numeric");
    expect(document.activeElement).toBe(input);
    expect(text(tab.container)).toContain(formatMessage(en.secondStepLost, { app: "Notes" }));
    expect(text(tab.container)).not.toContain(en.usePasskey);
  });

  it("sends the authenticator's code and goes where the step was heading", async () => {
    const tab = await secondStep();
    await type(codeInput(tab.container), "123456");
    api.current.on("POST", "/signin/second-factor/verify", SIGNED_IN);
    await submitCode(tab.container);
    expect(posts().at(-1)).toEqual({ path: "/signin/second-factor/verify", body: { method: "authenticator", code: "123456" }, authorization: undefined });
    expect(assign).toHaveBeenCalledWith("/notes");
    expect(kept()).not.toContain("123456");
  });

  it("says a wrong code inline with no count of tries, clears the field, and the fifth ends the step", async () => {
    const tab = await secondStep();
    await type(codeInput(tab.container), "111111");
    api.current.on("POST", "/signin/second-factor/verify", reason("wrong_code"));
    await submitCode(tab.container);
    expect(text(q(tab.container, "[data-evo-error]"))).toBe(en.emailCodeWrong);
    expect(text(tab.container)).not.toMatch(/\d+ (tries|attempts)/);
    expect(codeInput(tab.container).value).toBe("");

    await type(codeInput(tab.container), "222222");
    api.current.on("POST", "/signin/second-factor/verify", reason("too_many_attempts"));
    await submitCode(tab.container);
    expect(text(tab.container.querySelector("h2"))).toBe(en.secondStepEndedTitle);
    expect(text(tab.container)).toContain(en.secondStepTooMany);
  });

  it("swaps to a backup code and back, sending the code as typed", async () => {
    const tab = await secondStep();
    await click(buttonByText(tab.container, en.useBackupCode));
    expect(text(tab.container)).toContain(en.secondStepBackupLede);
    const input = q(tab.container, "[data-evo-code-form] input[name=backup-code]") as HTMLInputElement;
    expect(input.autocomplete).toBe("one-time-code");
    await type(input, " ab12c-de34f ");
    api.current.on("POST", "/signin/second-factor/verify", reason("wrong_code"));
    await submitCode(tab.container);
    expect(posts().at(-1)?.body).toEqual({ method: "backup_code", code: "ab12c-de34f" });
    expect(text(q(tab.container, "[data-evo-error]"))).toBe(en.backupCodeWrong);
    expect((q(tab.container, "input[name=backup-code]") as HTMLInputElement).value).toBe("");

    await click(buttonByText(tab.container, en.useAuthenticator));
    expect(text(tab.container)).toContain(en.secondStepCodeLede);
  });

  it("shows the wait in whole minutes when rate-limited", async () => {
    const tab = await secondStep();
    retryAfter(125);
    await type(codeInput(tab.container), "123456");
    api.current.on("POST", "/signin/second-factor/verify", refused(429, "rate_limited"));
    await submitCode(tab.container);
    expect(text(tab.container)).toContain(formatMessage(en.secondStepWait, { minutes: "3" }));
  });

  it("an expired step ends with Start again, which cancels it and goes back to the first step", async () => {
    const tab = await secondStep();
    await type(codeInput(tab.container), "123456");
    api.current.on("POST", "/signin/second-factor/verify", reason("challenge_expired"));
    await submitCode(tab.container);
    expect(text(tab.container)).toContain(en.secondStepExpired);
    api.current.on("POST", "/signin/second-factor/cancel", ok({ done: true }));
    await click(buttonByText(tab.container, en.secondStepStartAgain));
    expect(postPaths().at(-1)).toBe("/signin/second-factor/cancel");
    expect(tab.container.querySelector("[data-evo-email-form]")).not.toBeNull();
  });

  it("Back to sign in cancels the step before the first step shows again", async () => {
    const tab = await secondStep();
    const cancel = api.current.hold("POST", "/signin/second-factor/cancel");
    await click(buttonByText(tab.container, en.secondStepBack));
    expect(tab.container.querySelector("[data-evo-email-form]")).toBeNull();
    cancel(ok({ done: true }));
    await settle();
    expect(tab.container.querySelector("[data-evo-email-form]")).not.toBeNull();
  });

  it("offers a passkey when the step does: the options, then verify with the credential; a closed prompt is quiet", async () => {
    supportPasskeys();
    const tab = await secondStep(WITH_PASSKEY);
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    await click(buttonByText(tab.container, en.usePasskey));
    expect(postPaths().at(-1)).toBe("/passkeys/signin/options");
    expect(tab.container.querySelector("[role=alert]")).toBeNull();

    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/signin/second-factor/verify", SIGNED_IN);
    fake.gets.push(assertion());
    await click(buttonByText(tab.container, en.usePasskey));
    const last = posts().at(-1);
    expect(last?.path).toBe("/signin/second-factor/verify");
    expect((last?.body as { method?: string } | undefined)?.method).toBe("passkey");
    expect(assign).toHaveBeenCalledWith("/notes");
  });

  it("asks only for the passkey when that is the person's one way, with its own line", async () => {
    const tab = await secondStep({ ...VERIFY, methods: ["passkey"] });
    expect(tab.container.querySelector("input[autocomplete=one-time-code]")).toBeNull();
    expect(text(tab.container)).toContain(formatMessage(en.secondStepPasskeyOnly, { app: "Notes" }));
    expect(text(tab.container)).toContain(formatMessage(en.secondStepPasskeyLost, { app: "Notes" }));
  });

  it("after a provider, reads the step for the marker and takes the marker out of the address", async () => {
    locate("/sign-in?evo_step=second_factor&redirect=%2Fnotes");
    api.current.on("GET", "/signin/second-factor", ok(VERIFY));
    const tab = await signedOut();
    expect(currentPath()).toBe("/sign-in?redirect=%2Fnotes");
    expect(text(tab.container.querySelector("h2"))).toBe(en.secondStepTitle);
  });

  it("shows the normal sign-in when the server has no step for the marker", async () => {
    locate("/sign-in?evo_step=second_factor");
    api.current.on("GET", "/signin/second-factor", refused(404, "not_found"));
    const tab = await signedOut();
    expect(tab.container.querySelector("[data-evo-email-form]")).not.toBeNull();
    expect(currentPath()).toBe("/sign-in");
  });

  it("cancels any pending step before an ordinary passkey sign-in while two-step sign-in is on", async () => {
    locate("/sign-in");
    supportPasskeys();
    const tab = await signedOut();
    api.current.on("POST", "/signin/second-factor/cancel", ok({ done: true }));
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    await click(buttonByText(tab.container, en.signInWithPasskey));
    expect(postPaths()).toEqual(["/signin/second-factor/cancel", "/passkeys/signin/options"]);
  });
});

describe("set-up during sign-in", () => {
  it("shows the QR code with the full address, the key as text, then the ten codes before going on", async () => {
    api.current.on("POST", "/second-factor/totp/start", STARTED);
    const tab = await secondStep(SET_UP);
    expect(posts().at(-1)).toEqual({ path: "/second-factor/totp/start", body: null, authorization: undefined });
    const image = q(tab.container, "[data-evo-qr] img") as HTMLImageElement;
    expect(image.src.startsWith("data:image/svg+xml")).toBe(true);
    expect(text(q(tab.container, "figcaption"))).toBe("Shows in your app as Notes (ada@example.test)");
    await click(buttonByText(tab.container, en.setupCantScan));
    expect(text(q(tab.container, "[data-evo-secret] code"))).toBe(FAKE_KEY);

    await type(q(tab.container, "[data-evo-setup] input[autocomplete=one-time-code]"), "654321");
    api.current.on("POST", "/second-factor/totp/confirm", ok({ enabled: true, backupCodes: CODES, accessToken: "a.b.c", expiresAt: NOW, redirect: "/notes" }));
    await click(q(tab.container, "[data-evo-setup-form] button[type=submit]"));
    expect(posts().at(-1)).toEqual({ path: "/second-factor/totp/confirm", body: { code: "654321" }, authorization: undefined });
    expect([...tab.container.querySelectorAll("[data-evo-codes] li")].map((li) => text(li))).toEqual(CODES);
    expect(assign).not.toHaveBeenCalled();
    const all = kept();
    for (const value of [FAKE_KEY, CODES[0] as string, "654321"]) expect(all).not.toContain(value);

    await click(buttonByText(tab.container, en.codesContinue));
    expect(assign).toHaveBeenCalledWith("/notes");
  });

  it("says a wrong code with the app's name and keeps the set-up", async () => {
    api.current.on("POST", "/second-factor/totp/start", STARTED);
    const tab = await secondStep(SET_UP);
    await type(q(tab.container, "[data-evo-setup] input"), "000000");
    api.current.on("POST", "/second-factor/totp/confirm", reason("wrong_code"));
    await click(q(tab.container, "[data-evo-setup-form] button[type=submit]"));
    expect(text(q(tab.container, "[data-evo-error]"))).toBe(formatMessage(en.setupWrongCode, { app: "Notes" }));
    expect(tab.container.querySelector("[data-evo-qr] img")).not.toBeNull();
  });
});

// ---- the profile -----------------------------------------------------------------------------------------------------

const PROFILE_CONFIG: PublicConfig = { ...CONFIG, secondFactor: SECOND_FACTOR, appName: "Notes" };

function meWith(secondFactor: unknown): ApiReply {
  return ok({
    user: { id: "user_a", displayName: "Ada Lovelace", avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 },
    accounts: [{ provider: "github", providerUserId: "github-1", login: "ada-lovelace", linkedAt: NOW - 86_400_000 * 300 }],
    session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
    ...(secondFactor === undefined ? {} : { secondFactor }),
  });
}

const ON = { authenticator: true, backupCodesRemaining: 8, enabledAt: NOW - 86_400_000 * 20 };
const OFF = { authenticator: false, backupCodesRemaining: 0 };

/** GET /me with the second factor given, and the sessions; queued for the first load and for each reload. */
function queueProfile(secondFactor: unknown): void {
  api.current.on("GET", "/me", meWith(secondFactor));
  api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true }]));
}

async function profile(secondFactor: unknown, config: PublicConfig = PROFILE_CONFIG) {
  queueProfile(secondFactor);
  return mountWith(makeContext({ publicConfig: config }).value, () => createElement(UserProfile));
}

const submitDialog = (): Promise<void> => click(q(dialog() as HTMLElement, ".evo-dialog-footer button[type=submit]"));

describe("UserProfile's Two-step sign-in section", () => {
  it("is not there while the server has two-step sign-in off", async () => {
    const tab = await profile(undefined, CONFIG);
    expect([...tab.container.querySelectorAll(".evo-section h3")].map((h) => text(h))).not.toContain(en.twoStepTitle);
  });

  it("off: says what it does and sets up with the QR code, then shows the ten codes once", async () => {
    const tab = await profile(OFF);
    const two = section(tab.container, en.twoStepTitle);
    expect(text(two)).toContain(en.twoStepOffTitle);
    api.current.on("POST", "/second-factor/totp/start", STARTED);
    await click(buttonByText(two, en.twoStepSetUp));
    expect(posts().at(-1)?.authorization).toMatch(/^Bearer /);
    await type(q(two, "[data-evo-setup] input"), "654321");
    api.current.on("POST", "/second-factor/totp/confirm", ok({ enabled: true, backupCodes: CODES }));
    queueProfile({ ...ON, backupCodesRemaining: 10 });
    await click(q(two, "[data-evo-two-step-editor] button[type=submit]"));
    expect([...two.querySelectorAll("[data-evo-codes] li")].map((li) => text(li))).toEqual(CODES);
    await click(buttonByText(two, en.codesDone));
    expect(two.querySelector("[data-evo-codes]")).toBeNull();
    expect(text(two)).toContain(formatMessage(en.twoStepCodesLeft, { count: "10" }));
  });

  it("on: the authenticator, the codes left, and a warning at two or fewer", async () => {
    const tab = await profile({ ...ON, backupCodesRemaining: 2 });
    const two = section(tab.container, en.twoStepTitle);
    expect(text(two)).toContain(en.twoStepAuthenticator);
    expect(text(two)).toContain(formatMessage(en.twoStepCodesLeft, { count: "2" }));
    expect(text(two)).toContain(formatMessage(en.twoStepCodesLow, { count: "2" }));
    expect(buttonByText(two, en.twoStepNewCodes).hasAttribute("data-evo-emphasis")).toBe(true);
  });

  it("new codes asks for a confirmation with only the authenticator and a backup code here, then shows them", async () => {
    const tab = await profile(ON);
    const two = section(tab.container, en.twoStepTitle);
    api.current.on("POST", "/second-factor/backup-codes/regenerate", refused(403, "reverification_required"));
    await click(buttonByText(two, en.twoStepNewCodes));
    expect(text(dialog()?.querySelector("h2"))).toBe(en.twoStepNewCodesTitle);
    expect(choices()).toEqual([en.useAuthenticatorApp, en.useBackupCode]);

    await click(choiceButtons()[0] as HTMLElement);
    await type(q(dialog() as HTMLElement, "input[autocomplete=one-time-code]"), "123456");
    api.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: "a.b.c", expiresAt: NOW }));
    api.current.on("POST", "/second-factor/backup-codes/regenerate", ok({ backupCodes: CODES }));
    queueProfile({ ...ON, backupCodesRemaining: 10 });
    await submitDialog();
    expect(posts().find((call) => call.path === "/second-factor/reverify")?.body).toEqual({ method: "authenticator", code: "123456" });
    expect(dialog()).toBeNull();
    expect(text(two)).toContain(en.codesOldStop);
    expect([...two.querySelectorAll("[data-evo-codes] li")]).toHaveLength(10);
  });

  // Regression: the set-up, replace and new-codes confirmations returned focus to a ref only Turn off set.
  it("closing the new-codes confirmation puts focus back on New backup codes", async () => {
    const tab = await profile(ON);
    const two = section(tab.container, en.twoStepTitle);
    const opener = buttonByText(two, en.twoStepNewCodes);
    api.current.on("POST", "/second-factor/backup-codes/regenerate", refused(403, "reverification_required"));
    await click(opener);
    await click(buttonByText(dialog() as HTMLElement, en.cancel));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("turning off opens its dialog first, then sends the removal and says so", async () => {
    const tab = await profile(ON);
    const two = section(tab.container, en.twoStepTitle);
    await click(buttonByText(two, en.twoStepTurnOff));
    expect(dialog()?.getAttribute("role")).toBe("alertdialog");
    expect(text(dialog())).toContain(en.otherDevicesSignedOut);
    expect(postPaths()).toEqual([]);
    api.current.on("POST", "/second-factor/remove", ok({ done: true }));
    queueProfile(OFF);
    await click(buttonByText(dialog() as HTMLElement, en.twoStepTurnOff));
    expect(postPaths()).toEqual(["/second-factor/remove"]);
    expect(text(two)).toContain(en.twoStepTurnedOff);
  });

  it("turning off when a confirmation is needed shows the choices inside its dialog and sends the removal again", async () => {
    const tab = await profile(ON);
    const two = section(tab.container, en.twoStepTitle);
    await click(buttonByText(two, en.twoStepTurnOff));
    api.current.on("POST", "/second-factor/remove", refused(403, "reverification_required"));
    await click(buttonByText(dialog() as HTMLElement, en.twoStepTurnOff));
    expect(choices()).toEqual([en.useAuthenticatorApp, en.useBackupCode]);
    await click(choiceButtons()[1] as HTMLElement);
    await type(q(dialog() as HTMLElement, "input[name=backup-code]"), "AB12C-DE34F");
    api.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: "a.b.c", expiresAt: NOW }));
    api.current.on("POST", "/second-factor/remove", ok({ done: true }));
    queueProfile(OFF);
    await submitDialog();
    expect(postPaths()).toEqual(["/second-factor/remove", "/second-factor/reverify", "/second-factor/remove"]);
    expect(posts()[1]?.body).toEqual({ method: "backup_code", code: "AB12C-DE34F" });
    expect(text(two)).toContain(en.twoStepTurnedOff);
  });
});

describe("the rest of the step's states", () => {
  it("after a password reset opens with the saved-password line", async () => {
    const tab = await resetTried(DATA, ok({ secondFactor: VERIFY }));
    expect(text(q(tab.container, "[data-evo-done-note]"))).toBe(en.secondStepAfterReset);
    expect(text(tab.container.querySelector("h2"))).toBe(en.secondStepTitle);
  });

  it("refuses Use a passkey while the wait lasts", async () => {
    supportPasskeys();
    const tab = await secondStep(WITH_PASSKEY);
    retryAfter(60);
    await type(codeInput(tab.container), "123456");
    api.current.on("POST", "/signin/second-factor/verify", refused(429, "rate_limited"));
    await submitCode(tab.container);
    expect(text(tab.container)).toContain(en.secondStepWaitOne);
    const passkey = buttonByText(tab.container, en.usePasskey);
    expect(passkey.getAttribute("aria-disabled")).toBe("true");
    await click(passkey);
    expect(postPaths().at(-1)).toBe("/signin/second-factor/verify");
  });

  it("set-up shows the QR code at 200 px and offers no passkey instead", async () => {
    api.current.on("POST", "/second-factor/totp/start", STARTED);
    const tab = await secondStep(SET_UP);
    const image = q(tab.container, "[data-evo-qr] img") as HTMLImageElement;
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["200", "200"]);
    expect(text(tab.container)).not.toMatch(/passkey/i);
    await click(buttonByText(tab.container, en.setupCantScan));
    expect([...tab.container.querySelectorAll("[data-evo-secret] code span")].map((span) => text(span))).toEqual(["ABCD", "EFGH", "IJKL", "MNOP", "ABCD", "EFGH", "IJKL", "MNOP"]);
    expect(q(tab.container, "[data-evo-secret] button").getAttribute("aria-label")).toBe(en.setupCopyKey);
  });
});

const PASSKEY_LIST = ok({ passkeys: [{ id: "pk_home", name: "MacBook at home", createdAt: NOW - 86_400_000, lastUsedAt: null, synced: true }] });

async function profileWithPasskey(secondFactor: unknown, required: boolean) {
  supportPasskeys();
  queueProfile(secondFactor);
  api.current.on("GET", "/passkeys", PASSKEY_LIST);
  const config: PublicConfig = { ...PROFILE_CONFIG, passkeys: true, secondFactor: { enabled: true, required } };
  return mountWith(makeContext({ publicConfig: config }).value, () => createElement(UserProfile));
}

describe("the rest of the profile's section", () => {
  it("says nothing at ten codes, and the no-codes line at none", async () => {
    const ten = await profile({ ...ON, backupCodesRemaining: 10 });
    expect(section(ten.container, en.twoStepTitle).querySelector("[data-evo-line=warn], [data-evo-line=danger]")).toBeNull();
    await ten.unmount();
    const none = await profile({ ...ON, backupCodesRemaining: 0 });
    expect(text(section(none.container, en.twoStepTitle))).toContain(formatMessage(en.twoStepCodesNoneLine, { app: "Notes" }));
  });

  it("replaces the authenticator: the set-up view with its note, then the replaced line", async () => {
    const tab = await profile(ON);
    const two = section(tab.container, en.twoStepTitle);
    api.current.on("POST", "/second-factor/totp/start", STARTED);
    await click(buttonByText(two, en.setupReplace));
    expect(text(two)).toContain(en.setupReplaceNote);
    await type(q(two, "[data-evo-setup] input"), "654321");
    api.current.on("POST", "/second-factor/totp/confirm", ok({ replaced: true }));
    queueProfile(ON);
    await click(q(two, "[data-evo-two-step-editor] button[type=submit]"));
    expect(text(two)).toContain(en.twoStepReplaced);
    expect(two.querySelector("[data-evo-codes]")).toBeNull();
  });

  it("offers a passkey first, then the authenticator and a backup code, to a person with all three", async () => {
    const tab = await profileWithPasskey(ON, false);
    api.current.on("POST", "/second-factor/backup-codes/regenerate", refused(403, "reverification_required"));
    await click(buttonByText(section(tab.container, en.twoStepTitle), en.twoStepNewCodes));
    expect(choices()).toEqual([en.usePasskey, en.useAuthenticatorApp, en.useBackupCode]);
  });

  it("under required, turning off says what the next sign-in asks: the passkey for a person with one", async () => {
    const tab = await profileWithPasskey(ON, true);
    const two = section(tab.container, en.twoStepTitle);
    expect(text(two)).toContain(formatMessage(en.twoStepRequired, { app: "Notes" }));
    await click(buttonByText(two, en.twoStepTurnOff));
    expect(text(dialog())).toContain(en.twoStepOffRequiredPasskey);
  });

  it("under required, a person with a passkey and no authenticator is offered Set up an authenticator app", async () => {
    const tab = await profileWithPasskey(OFF, true);
    expect(buttonByText(section(tab.container, en.twoStepTitle), en.twoStepSetUpAuthenticator)).toBeTruthy();
  });
});

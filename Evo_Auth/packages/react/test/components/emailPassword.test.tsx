// TST-0167, the email-and-password screens (REQ-0170, REQ-0171, REQ-0177; review 15 section 5): SignIn's password step
// and reset, SignUp with its rule bar, and UserProfile's Name, Email address and Password sections with the
// confirm-identity dialog. Each shows only as publicConfig says, sends what the routes take to the routes that take it,
// and keeps the password out of storage and the address bar.

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { SignIn, SignUp, UserProfile } from "../../src/components/index.js";
import { defaultLocalization as en, formatMessage } from "../../src/localization/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import {
  EP_EMAIL,
  EP_NEW_EMAIL,
  EP_PASSWORD,
  EP_SHORT,
  addressSent,
  addressVerified,
  changeAddress,
  confirmByCode,
  confirmByPassword,
  emailProfile,
  nameSaved,
  newAddress,
  passwordAction,
  passwordSaved,
  passwordStep,
  passwordTried,
  queueEmailProfile,
  removingAddress,
  resetSent,
  resetTried,
  signUpTried,
  withPassword,
} from "./emailPasswordStates.js";
import { ENGLISH_DATA, type StateData } from "./states.js";
import { TAKEN_SIGNED_IN, UN_CODE, UN_HELD, UN_NEW, UN_SHORT, signUpCode, signUpNamed, takenSaved, usernameSignUp, withUsernames } from "./usernameStates.js";
import { supportPasskeys } from "./webauthn.js";
import { type ApiReply, NOW, api, assign, click, installComponents, locate, makeContext, mountWith, ok, refused, settle } from "./setup.js";

installComponents();

const DATA: StateData = withPassword(ENGLISH_DATA);
const CODE = "482913";
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });
const SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: NOW });
const BEARER = expect.stringMatching(/^Bearer /);

const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const buttonByText = (root: ParentNode, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) => text(button) === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const posts = (): { path: string; body: unknown; authorization: string | undefined }[] =>
  api.current.calls.filter((call) => call.method === "POST").map((call) => ({ path: call.path, body: JSON.parse(call.body ?? "null"), authorization: call.authorization }));
const postPaths = (): string[] => posts().map((call) => call.path);
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const choices = (): string[] => [...document.querySelectorAll("dialog[open] [data-evo-choices] .evo-provider-button")].map((button) => text(button));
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

const signedOutWith = (config: PublicConfig) => mountWith(makeContext({ isSignedIn: false, publicConfig: config }).value, () => createElement(SignIn));
const signUpWith = (config: PublicConfig) => mountWith(makeContext({ isSignedIn: false, publicConfig: config }).value, () => createElement(SignUp));
const tooShort = formatMessage(en.passwordTooShort, { min: "15", count: String([...EP_SHORT].length) });

describe("SignIn's password step", () => {
  it("opens on Continue while passwords are on, sending nothing, with the address kept for the password manager", async () => {
    const tab = await passwordStep(DATA);
    expect(api.current.calls).toEqual([]);
    expect(tab.container.querySelector<HTMLInputElement>("input[autocomplete=username]")?.value).toBe(EP_EMAIL);
    expect((q(tab.container, "input[autocomplete=current-password]") as HTMLInputElement).type).toBe("password");
    expect(text(tab.container)).toContain(en.forgotPassword);
    expect(buttonByText(tab.container, en.emailMeCode)).toBeTruthy();
  });

  it("is not there while passwords are off: Continue sends the code", async () => {
    const tab = await signedOutWith(withPassword(ENGLISH_DATA, { password: false }).config);
    await type(tab.container.querySelector("[data-evo-email-form] input[type=email]"), EP_EMAIL);
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
    expect(postPaths()).toEqual(["/email/sign-in/code"]);
    expect(tab.container.querySelector("input[autocomplete=current-password]")).toBeNull();
  });

  it("offers a link when codes are off, and nothing to email when both are", async () => {
    const links = await passwordStep(withPassword(ENGLISH_DATA, { code: false }));
    expect(buttonByText(links.container, en.emailMeLink)).toBeTruthy();
    await links.unmount();
    const only = await passwordStep(withPassword(ENGLISH_DATA, { code: false, link: false }));
    expect(text(only.container)).not.toContain(en.emailMeCode);
    expect(text(only.container)).not.toContain(en.emailMeLink);
  });

  it("Email me a code sends the code for the address", async () => {
    const tab = await passwordStep(DATA);
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await click(buttonByText(tab.container, en.emailMeCode));
    expect(posts().map((call) => [call.path, call.body])).toEqual([["/email/sign-in/code", { email: EP_EMAIL }]]);
  });

  it("the eye shows and hides the password", async () => {
    const tab = await passwordStep(DATA);
    const eye = q(tab.container, "[data-evo-password-eye]");
    expect(eye.getAttribute("aria-label")).toBe(en.showPassword);
    await click(eye);
    expect((q(tab.container, "input[autocomplete=current-password]") as HTMLInputElement).type).toBe("text");
    expect(eye.getAttribute("aria-pressed")).toBe("true");
    await click(eye);
    expect((q(tab.container, "input[autocomplete=current-password]") as HTMLInputElement).type).toBe("password");
  });

  it("signs in with the address and password and goes on, keeping neither in storage or the address bar", async () => {
    await passwordTried(DATA, SIGNED_IN);
    expect(posts().map((call) => [call.path, call.body])).toEqual([["/email/sign-in/password", { email: EP_EMAIL, password: EP_PASSWORD }]]);
    expect(assign).toHaveBeenCalledWith("/");
    expect(kept()).not.toContain(EP_PASSWORD);
  });

  it("a refusal says the address and password didn't work, without saying which, and offers the reset", async () => {
    const tab = await passwordTried(DATA, reason("invalid_credentials"));
    const alert = q(tab.container, "[role=alert]");
    expect(text(alert)).toBe(formatMessage(en.passwordRefused, { reset: en.passwordRefusedReset }));
    await click(buttonByText(alert, en.passwordRefusedReset));
    expect(text(tab.container)).toContain(en.resetTitle);
  });

  it("the password is gone when the person goes back and comes again", async () => {
    const tab = await passwordStep(DATA);
    await type(tab.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
    await click(q(tab.container, "[data-evo-text-button=back]"));
    await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
    expect((q(tab.container, "input[autocomplete=current-password]") as HTMLInputElement).value).toBe("");
  });

  it("offers sign-up only while sign-up is on", async () => {
    const on = await signedOutWith(DATA.config);
    expect(text(on.container.querySelector("[data-evo-alt-line]"))).toContain(en.createAccountLink);
    await on.unmount();
    const off = await signedOutWith(withPassword(ENGLISH_DATA, { signUp: false }).config);
    expect(off.container.querySelector("[data-evo-alt-line]")).toBeNull();
  });
});

describe("SignIn's reset", () => {
  it("asks for the address, sends the request, then takes the code and the new password and signs in", async () => {
    const tab = await resetTried(DATA, SIGNED_IN);
    expect(posts().map((call) => [call.path, call.body])).toEqual([
      ["/email/reset/request", { email: EP_EMAIL }],
      ["/email/reset/complete", { code: CODE, password: EP_PASSWORD }],
    ]);
    expect(text(tab.container)).toContain(en.resetDoneTitle);
    expect(text(tab.container)).toContain(en.resetDoneOthers);
    expect(tab.container.querySelector("input[autocomplete=new-password]")).toBeNull();
    expect(kept()).not.toContain(EP_PASSWORD);
    await click(buttonByText(tab.container, en.resetContinueNoApp));
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("the code screen takes a one-time code and a new password with the rule bar", async () => {
    const tab = await resetSent(DATA);
    expect(tab.container.querySelector("input[autocomplete=one-time-code]")).not.toBeNull();
    expect(tab.container.querySelector("input[autocomplete=new-password]")).not.toBeNull();
    expect(tab.container.querySelectorAll("[data-evo-ticks] span")).toHaveLength(15);
  });

  it("a password shorter than the minimum is not sent", async () => {
    const tab = await resetTried(DATA, ok({ accessToken: "unused", expiresAt: NOW }), EP_SHORT);
    expect(postPaths()).toEqual(["/email/reset/request"]);
    expect(text(tab.container.querySelector("[data-evo-error]"))).toBe(tooShort);
    // The queued answer was not asked for; take it back so the unexpected-call check holds.
    await api.current.fetch(`${DATA.config.basePath}/email/reset/complete`, { method: "POST" });
  });

  it("a breached password is refused with the reason", async () => {
    const tab = await resetTried(DATA, reason("password_breached"));
    expect(text(tab.container.querySelector("[data-evo-error]"))).toBe(en.passwordBreached);
  });
});

describe("SignUp", () => {
  it("shows only while passwords and sign-up are both on, and only to someone signed out", async () => {
    for (const over of [{ password: false }, { signUp: false }]) {
      const off = await signUpWith(withPassword(ENGLISH_DATA, over).config);
      expect(off.container.innerHTML).toBe("");
      await off.unmount();
    }
    const signedIn = await mountWith(makeContext({ publicConfig: DATA.config }).value, () => createElement(SignUp));
    expect(signedIn.container.innerHTML).toBe("");
    await signedIn.unmount();
    const on = await signUpWith(DATA.config);
    expect(text(on.container)).toContain(en.signUpTitle);
    expect(on.container.querySelector("input[autocomplete=username]")).not.toBeNull();
    expect(on.container.querySelector("input[autocomplete=new-password]")).not.toBeNull();
  });

  it("the rule bar has a tick per character of the minimum, 15 when publicConfig gives none, and the breach line only while the check is on", async () => {
    const ten = await signUpWith(withPassword(ENGLISH_DATA, {}, { password: { minLength: 10, breachCheck: false } }).config);
    expect(ten.container.querySelectorAll("[data-evo-ticks] span")).toHaveLength(10);
    expect(text(ten.container.querySelector("[data-evo-rules]"))).toContain(formatMessage(en.passwordRuleLength, { min: "10" }));
    expect(text(ten.container)).not.toContain(en.passwordRuleBreach);
    await ten.unmount();
    const { password: _password, ...absent } = DATA.config;
    const fifteen = await signUpWith(absent as PublicConfig);
    expect(fifteen.container.querySelectorAll("[data-evo-ticks] span")).toHaveLength(15);
    expect(text(fifteen.container)).not.toContain(en.passwordRuleBreach);
    await fifteen.unmount();
    const checked = await signUpWith(DATA.config);
    expect(text(checked.container)).toContain(en.passwordRuleBreach);
  });

  it("the ticks fill as the person types", async () => {
    const tab = await signUpWith(DATA.config);
    await type(tab.container.querySelector("input[autocomplete=new-password]"), "abcd");
    expect(tab.container.querySelectorAll("[data-evo-ticks] span[data-evo-on]")).toHaveLength(4);
    expect(text(tab.container.querySelector("[data-evo-rule-count]"))).toBe(formatMessage(en.passwordRuleCount, { count: "4", min: "15" }));
  });

  it("a password shorter than the minimum is not sent", async () => {
    const tab = await signUpTried(DATA, ok({ sent: true }), EP_SHORT);
    expect(postPaths()).toEqual([]);
    expect(text(tab.container.querySelector("[data-evo-error]"))).toBe(tooShort);
    await api.current.fetch(`${DATA.config.basePath}/email/sign-up`, { method: "POST" });
  });

  it("a breached password shows the reason", async () => {
    const tab = await signUpTried(DATA, reason("password_breached"));
    expect(text(tab.container.querySelector("[data-evo-error]"))).toBe(en.passwordBreached);
  });

  it("creates the account, then finishes with the emailed code, keeping the password out of storage and the address bar", async () => {
    const tab = await signUpTried(DATA, ok({ sent: true }));
    expect(posts().map((call) => [call.path, call.body])).toEqual([["/email/sign-up", { email: EP_EMAIL, password: EP_PASSWORD }]]);
    expect(tab.container.querySelector("input[autocomplete=new-password]")).toBeNull();
    expect(kept()).not.toContain(EP_PASSWORD);
    await type(tab.container.querySelector("input[autocomplete=one-time-code]"), CODE);
    api.current.on("POST", "/email/verify", SIGNED_IN);
    await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
    expect(posts().at(-1)).toMatchObject({ path: "/email/verify", body: { code: CODE } });
    expect(assign).toHaveBeenCalled();
    expect(kept()).not.toContain(EP_PASSWORD);
  });
});

describe("TST-0217: SignUp's username field", () => {
  const NAMED = withUsernames(ENGLISH_DATA);
  const field = (root: ParentNode): HTMLInputElement | null => root.querySelector<HTMLInputElement>("input[name=new-username]");

  it("shows 'Username (optional)' with its hint on the password form only while usernames are on, and never on the passkey form", async () => {
    const off = await signUpWith(DATA.config);
    expect(field(off.container)).toBeNull();
    expect(text(off.container)).not.toContain(en.usernameOptionalLabel);
    await off.unmount();

    const on = await usernameSignUp(NAMED);
    const input = field(on.container) as HTMLInputElement;
    expect(text(on.container.querySelector(`label[for="${input.id}"]`))).toBe(en.usernameOptionalLabel);
    expect([input.type, input.getAttribute("autocomplete")]).toEqual(["text", "off"]);
    const hint = document.getElementById(input.getAttribute("aria-describedby") as string);
    expect(text(hint)).toBe(en.usernameHint);
    // It sits between the address and the password.
    const inputs = [...on.container.querySelectorAll("[data-evo-password-form] input")].map((each) => each.getAttribute("name") ?? each.getAttribute("autocomplete"));
    expect(inputs.slice(0, 3)).toEqual(["email", "new-username", "password"]);
    await on.unmount();

    const passkey = await signUpWith({ ...NAMED.config, passkeySignUp: true });
    expect(passkey.container.querySelector("[data-evo-passkey-form]")).not.toBeNull();
    expect(field(passkey.container)).toBeNull();
    await click(buttonByText(passkey.container, en.usePasswordInstead));
    expect(field(passkey.container)).not.toBeNull();
  });

  it("a blank field sends no username member; a filled one sends it trimmed and lower-cased", async () => {
    await signUpNamed(NAMED, "   ", ok({ sent: true }));
    expect(posts().map((call) => call.body)).toEqual([{ email: EP_EMAIL, password: EP_PASSWORD }]);
    api.current.calls.length = 0;
    await signUpNamed(NAMED, "  Ada.Lovelace ", ok({ sent: true }));
    expect(posts().map((call) => call.body)).toEqual([{ email: EP_EMAIL, password: EP_PASSWORD, username: "ada.lovelace" }]);
  });

  it("a name the rule refuses is refused under the field and nothing is sent", async () => {
    const tab = await signUpNamed(NAMED, UN_SHORT, ok({ sent: true }));
    expect(postPaths()).toEqual([]);
    const input = field(tab.container) as HTMLInputElement;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(text(document.getElementById(input.getAttribute("aria-describedby") as string))).toBe(en.usernameInvalid);
    expect(document.activeElement).toBe(input);
    await api.current.fetch(`${NAMED.config.basePath}/email/sign-up`, { method: "POST" });
  });

  it("the server's reserved refusal shows under the field, and a taken name is never said at sign-up: the code step follows", async () => {
    const reserved = await signUpNamed(NAMED, UN_NEW, reason("username_reserved"));
    const input = field(reserved.container) as HTMLInputElement;
    expect(text(document.getElementById(input.getAttribute("aria-describedby") as string))).toBe(en.usernameReserved);
    await reserved.unmount();
    // Taken or free, the start answers { sent: true } and the card goes to the code step with nothing about the name.
    const started = await signUpNamed(NAMED, UN_HELD, ok({ sent: true }));
    expect(started.container.querySelector("input[autocomplete=one-time-code]")).not.toBeNull();
    expect(text(started.container)).not.toContain(en.usernameTaken);
    expect(text(started.container)).not.toContain(UN_HELD);
  });

  it("Send a new code sends the same name again", async () => {
    const tab = await signUpNamed(NAMED, UN_HELD, ok({ sent: true }));
    api.current.on("POST", "/email/sign-up", ok({ sent: true }));
    await click(buttonByText(tab.container, en.emailResendCode));
    expect(posts().map((call) => call.body)).toEqual([
      { email: EP_EMAIL, password: EP_PASSWORD, username: UN_HELD },
      { email: EP_EMAIL, password: EP_PASSWORD, username: UN_HELD },
    ]);
  });
});

describe("TST-0217: state U1 after sign-up", () => {
  const NAMED = withUsernames(ENGLISH_DATA);
  const u1Field = (root: ParentNode): HTMLInputElement => q(root, "[data-evo-username-form] input") as HTMLInputElement;

  it("a completion with a free name follows the redirect at once", async () => {
    await signUpCode(NAMED, SIGNED_IN);
    expect(assign).toHaveBeenCalled();
  });

  it("shows from the code step once the person is signed in, before the redirect, with its title, the chosen name, the field, Save and Skip", async () => {
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN);
    expect(assign).not.toHaveBeenCalled();
    expect(text(tab.container.querySelector("h2"))).toBe(en.usernameTakenTitle);
    expect(text(tab.container.querySelector("[data-evo-lede]"))).toBe(formatMessage(en.usernameTakenBody, { username: UN_HELD }));
    expect(text(q(tab.container, "[data-evo-lede] b"))).toBe(UN_HELD);
    const input = u1Field(tab.container);
    expect(text(tab.container.querySelector(`label[for="${input.id}"]`))).toBe(en.usernameField);
    expect(document.activeElement).toBe(input);
    expect(text(q(tab.container, "[data-evo-username-form] button[type=submit]"))).toBe(en.nameSave);
    expect(buttonByText(tab.container, en.usernameSkip)).toBeTruthy();
    expect(kept()).not.toContain(UN_HELD);
  });

  it("U1's body names the taken username with the attribute that keeps it on one line (review 18 section 15 P4)", async () => {
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN);
    expect(text(q(tab.container, "[data-evo-lede] b[data-evo-username]"))).toBe(UN_HELD);
  });

  it("Save posts POST /account/username with a token from POST /token and no confirmation, then follows the redirect", async () => {
    await takenSaved(NAMED, ` ${UN_NEW} `, ok({ username: UN_NEW }));
    expect(posts().slice(-2)).toEqual([
      { path: "/token", body: null, authorization: undefined },
      { path: "/account/username", body: { username: UN_NEW }, authorization: BEARER },
    ]);
    expect(assign).toHaveBeenCalled();
  });

  it("refuses with the profile's strings: the rule on the card with nothing sent, then taken, reserved and the rate-limited line from the server", async () => {
    const local = await takenSaved(NAMED, UN_SHORT, ok({ username: UN_SHORT }));
    expect(postPaths()).not.toContain("/account/username");
    expect(u1Field(local.container).getAttribute("aria-invalid")).toBe("true");
    expect(text(local.container.querySelector("[data-evo-username-form] [data-evo-error]"))).toBe(en.usernameInvalid);
    await api.current.fetch(`${NAMED.config.basePath}/token`, { method: "POST" });
    await api.current.fetch(`${NAMED.config.basePath}/account/username`, { method: "POST" });
    await local.unmount();
    for (const [reply, line] of [
      [reason("username_taken"), en.usernameTaken],
      [reason("username_reserved"), en.usernameReserved],
      [refused(429, "rate_limited"), en.orgRefusedRateLimited],
    ] as const) {
      const tab = await takenSaved(NAMED, UN_NEW, reply);
      expect(text(tab.container.querySelector("[data-evo-username-form] [data-evo-error]"))).toBe(line);
      expect(assign).not.toHaveBeenCalled();
      await tab.unmount();
    }
  });

  // Review 18 section 15 P5: U1 holds its own token while open; leaving it any way but Save or Skip, such as the app's
  // header link, asks the provider for exactly one forced refresh, so the next page shows the person signed in.
  const fresh = () => makeContext({ isSignedIn: false, publicConfig: NAMED.config });

  it("U1 unmounted without Save or Skip asks the provider for exactly one forced refresh, and none while it is open", async () => {
    const context = fresh();
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN, { context: context.value });
    expect(text(tab.container.querySelector("h2"))).toBe(en.usernameTakenTitle);
    expect(context.tokenCalls).toEqual([]);
    await tab.unmount();
    await settle();
    expect(context.tokenCalls).toEqual([{ force: true }]);
  });

  it("under StrictMode, U1's development double mount asks the provider for nothing while it is open", async () => {
    const context = fresh();
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN, { context: context.value, strict: true });
    expect(text(tab.container.querySelector("h2"))).toBe(en.usernameTakenTitle);
    await settle();
    expect(context.tokenCalls).toEqual([]);
    await tab.unmount();
    await settle();
    expect(context.tokenCalls).toEqual([{ force: true }]);
  });

  it("Skip and a saved name leave on a full page load and ask the provider for nothing", async () => {
    const skipped = fresh();
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN, { context: skipped.value });
    await click(buttonByText(tab.container, en.usernameSkip));
    expect(assign).toHaveBeenCalledTimes(1);
    await tab.unmount();
    await settle();
    expect(skipped.tokenCalls).toEqual([]);

    const saved = fresh();
    const named = await takenSaved(NAMED, UN_NEW, ok({ username: UN_NEW }), { context: saved.value });
    expect(assign).toHaveBeenCalledTimes(2);
    await named.unmount();
    await settle();
    expect(saved.tokenCalls).toEqual([]);
  });

  it("Skip follows the redirect with nothing sent", async () => {
    const tab = await signUpCode(NAMED, TAKEN_SIGNED_IN);
    const before = postPaths().length;
    await click(buttonByText(tab.container, en.usernameSkip));
    expect(postPaths().length).toBe(before);
    expect(assign).toHaveBeenCalled();
  });

  const STEP = { step: "verify", methods: ["authenticator"], expiresAt: NOW + 600_000, account: "a•••@example.com" } as const;
  const STEP_DONE = ok({ accessToken: "a.b.c", expiresAt: NOW, redirect: "/notes" });
  const TAKEN_KEY = "evo-auth:username-taken";

  it("inside SignIn, a second step comes first: U1 shows once the step is passed, and Skip goes where the step was heading", async () => {
    const tab = await signedOutWith(NAMED.config);
    await click(buttonByText(tab.container, en.createAccountLink));
    const named = async (selector: string, value: string) => {
      const element = tab.container.querySelector(selector);
      if (!(element instanceof HTMLInputElement)) throw new Error(`no ${selector}`);
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      await act(async () => {
        setter?.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
    };
    await named("input[autocomplete=username]", EP_EMAIL);
    await named("input[name=new-username]", UN_HELD);
    await named("input[autocomplete=new-password]", EP_PASSWORD);
    api.current.on("POST", "/email/sign-up", ok({ sent: true }));
    await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
    await named("input[autocomplete=one-time-code]", UN_CODE);
    api.current.on("POST", "/email/verify", ok({ secondFactor: { ...STEP, usernameTaken: true } }));
    await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
    expect(text(tab.container.querySelector("h2"))).toBe(en.secondStepTitle);
    expect(text(tab.container)).not.toContain(en.usernameTakenTitle);

    await named("[data-evo-code-form] input[autocomplete=one-time-code]", "123456");
    api.current.on("POST", "/signin/second-factor/verify", STEP_DONE);
    await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
    expect(assign).not.toHaveBeenCalled();
    expect(text(tab.container.querySelector("h2"))).toBe(en.usernameTakenTitle);
    expect(text(tab.container.querySelector("[data-evo-lede]"))).toBe(formatMessage(en.usernameTakenBody, { username: UN_HELD }));
    await click(buttonByText(tab.container, en.usernameSkip));
    expect(assign).toHaveBeenCalledWith("/notes");
  });

  /** SignIn loaded at signInUrl with the step marker, and the step passed with an authenticator code. */
  const passStep = async (): Promise<Awaited<ReturnType<typeof signedOutWith>>> => {
    locate("/sign-in?evo_step=second_factor");
    api.current.on("GET", "/signin/second-factor", ok(STEP));
    const signIn = await signedOutWith(NAMED.config);
    const input = q(signIn.container, "[data-evo-code-form] input[autocomplete=one-time-code]") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "123456");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    api.current.on("POST", "/signin/second-factor/verify", STEP_DONE);
    await click(q(signIn.container, "[data-evo-code-form] button[type=submit]"));
    return signIn;
  };

  it("SignUp on a page of its own carries the name to SignIn's step, and a reload during the step loses it: no U1", async () => {
    const tab = await signUpCode(NAMED, ok({ secondFactor: { ...STEP, usernameTaken: true } }));
    expect(assign).toHaveBeenCalledWith(expect.stringContaining("evo_step=second_factor"));
    await tab.unmount();

    assign.mockClear();
    const first = await passStep();
    expect(text(first.container.querySelector("h2"))).toBe(en.usernameTakenTitle);
    expect(text(q(first.container, "[data-evo-lede] b"))).toBe(UN_HELD);
    await first.unmount();

    // The same page loaded again: the name went with the first read, so the step ends in the redirect.
    assign.mockClear();
    const reloaded = await passStep();
    expect(text(reloaded.container)).not.toContain(en.usernameTakenTitle);
    expect(assign).toHaveBeenCalledWith("/notes");
  });

  it("a name kept for the hop longer than the pending sign-in's 10 minutes is ignored and removed: no U1", async () => {
    const tab = await signUpCode(NAMED, ok({ secondFactor: { ...STEP, usernameTaken: true } }));
    expect(sessionStorage.getItem(TAKEN_KEY)).not.toBeNull();
    await tab.unmount();
    vi.setSystemTime(Date.now() + 600_001);
    assign.mockClear();
    const late = await passStep();
    expect(sessionStorage.getItem(TAKEN_KEY)).toBeNull();
    expect(text(late.container)).not.toContain(en.usernameTakenTitle);
    expect(assign).toHaveBeenCalledWith("/notes");
  });

  it("a SignIn mounted without the step marker removes the kept name, so a later step shows no U1", async () => {
    const tab = await signUpCode(NAMED, ok({ secondFactor: { ...STEP, usernameTaken: true } }));
    await tab.unmount();
    locate("/sign-in");
    const plain = await signedOutWith(NAMED.config);
    expect(sessionStorage.getItem(TAKEN_KEY)).toBeNull();
    await plain.unmount();
    assign.mockClear();
    const later = await passStep();
    expect(text(later.container)).not.toContain(en.usernameTakenTitle);
    expect(assign).toHaveBeenCalledWith("/notes");
  });
});

describe("UserProfile's Name section", () => {
  it("saves the name with the bearer token and no confirmation of identity", async () => {
    const tab = await nameSaved(DATA, "Ada King", ok({ done: true }));
    expect(posts()).toEqual([{ path: "/account/name", body: { name: "Ada King" }, authorization: BEARER }]);
    expect(dialog()).toBeNull();
    expect(text(tab.container)).toContain(en.nameSaved);
  });

  it("an empty name is refused before sending", async () => {
    const tab = await nameSaved(DATA, "   ");
    expect(postPaths()).toEqual([]);
    expect(text(tab.container)).toContain(en.nameEmpty);
  });

  it("the route's refusal shows its plain message, with no dialog", async () => {
    const tab = await nameSaved(DATA, "Ada", reason("name_length"));
    expect(text(tab.container)).toContain(en.nameTooLong);
    expect(dialog()).toBeNull();
  });
});

describe("UserProfile's confirm-identity dialog", () => {
  it("offers a passkey, the password, the provider and a code, in that order", async () => {
    supportPasskeys();
    queueEmailProfile(DATA, {}, true);
    api.current.on("GET", "/passkeys", ok({ passkeys: [{ id: "pk_1", name: "Laptop", createdAt: NOW - 86_400_000, lastUsedAt: null, synced: true }] }));
    const tab = await mountWith(makeContext({ publicConfig: DATA.config }).value, () => createElement(UserProfile));
    await click(buttonByText(section(tab.container, en.emailSectionTitle), en.emailChangeAddress));
    expect(choices()).toEqual([en.usePasskey, en.useYourPassword, formatMessage(en.reverifyStart, { provider: "GitHub" }), en.emailMeCode]);
  });

  it("never offers a password that is turned off", async () => {
    await changeAddress(DATA, { email: "off" });
    expect(choices()).not.toContain(en.useYourPassword);
    expect(choices()).toContain(en.emailMeCode);
  });

  it("checks the password at /email/reverify/password, then opens the editor", async () => {
    const tab = await newAddress(DATA);
    expect(posts()).toEqual([{ path: "/email/reverify/password", body: { password: EP_PASSWORD }, authorization: BEARER }]);
    expect(tab.container.querySelector(".evo-passkey-edit input[type=email]")).not.toBeNull();
    expect(kept()).not.toContain(EP_PASSWORD);
  });

  it("a wrong password keeps the dialog open with the refusal", async () => {
    await confirmByPassword(await changeAddress(DATA), reason("invalid_credentials"));
    expect(text(dialog())).toContain(en.confirmPasswordRefused);
  });

  it("adding a passkey with only an email address: the dialog offers the password and a code, and the password opens the naming row", async () => {
    supportPasskeys();
    const tab = await emailProfile(DATA, { provider: false });
    api.current.on("POST", "/passkeys/register/options", refused(403, "reverification_required"));
    await click(buttonByText(section(tab.container, "Passkeys"), "Add a passkey"));
    expect(choices()).toEqual([en.useYourPassword, en.emailMeCode]);
    await confirmByPassword(tab, ok({ done: true }));
    expect(dialog()).toBeNull();
    expect(postPaths()).toEqual(["/passkeys/register/options", "/email/reverify/password"]);
    expect(tab.container.querySelector(".evo-passkey-field")).not.toBeNull();
    expect(text(tab.container.querySelector("[data-evo-confirmed]"))).toBe(en.confirmedWithPassword);
    expect(kept()).not.toContain(EP_PASSWORD);
  });

  it("completes the emailed code at /email/reverify/verify with the bearer, never at /email/verify", async () => {
    await confirmByCode(await changeAddress(DATA), 2, ok({ done: true }));
    expect(posts()).toEqual([
      { path: "/email/reverify/code", body: {}, authorization: BEARER },
      { path: "/email/reverify/verify", body: { code: CODE }, authorization: BEARER },
    ]);
    expect(dialog()).toBeNull();
  });
});

describe("UserProfile's Email address section", () => {
  it("changes the address through /email/add and /email/add/verify with the bearer", async () => {
    const tab = await addressSent(await newAddress(DATA));
    queueEmailProfile(DATA, {}, true, EP_NEW_EMAIL);
    await addressVerified(tab, ok({ done: true }));
    const sent = posts().slice(1);
    expect(sent).toEqual([
      { path: "/email/add", body: { email: EP_NEW_EMAIL }, authorization: BEARER },
      { path: "/email/add/verify", body: { code: CODE }, authorization: BEARER },
    ]);
    expect(text(tab.container)).toContain(en.emailChanged);
  });

  it("an address on another account is refused with its message", async () => {
    const tab = await addressVerified(await addressSent(await newAddress(DATA)), reason("email_taken"));
    expect(text(tab.container)).toContain(en.emailTaken);
  });

  it("a reverification_required answer opens the dialog again instead of an error", async () => {
    await addressSent(await newAddress(DATA), refused(403, "reverification_required"));
    expect(text(dialog())).toContain(en.confirmAgainEmail);
  });

  it("removing it says other devices will be signed out and unlinks the email account", async () => {
    await removingAddress(DATA);
    expect(text(dialog())).toContain(en.emailRemoveOthers);
    expect(postPaths()).toEqual([]);
    api.current.on("POST", "/account/unlink", ok({ done: true }));
    queueEmailProfile(DATA, { email: false }, true);
    await click(q(dialog() as HTMLElement, ".evo-dialog-footer .evo-confirm-button"));
    expect(posts()).toEqual([{ path: "/account/unlink", body: { provider: "email", providerUserId: "email-1" }, authorization: BEARER }]);
  });
});

describe("UserProfile's Password section", () => {
  it("says Change password with the date it was last changed, Set a password when there is none, and Set a new password when it is turned off", async () => {
    const set = await emailProfile(DATA);
    const block = section(set.container, en.passwordTitle);
    expect(buttonByText(block, en.passwordChange)).toBeTruthy();
    expect(text(block)).toContain("Last changed");
    await set.unmount();
    const none = await emailProfile(DATA, { email: "none" });
    expect(buttonByText(section(none.container, en.passwordTitle), en.passwordSetAction)).toBeTruthy();
    await none.unmount();
    const off = await emailProfile(DATA, { email: "off" });
    const offBlock = section(off.container, en.passwordTitle);
    expect(text(offBlock)).toContain(en.passwordOffBadge);
    expect(buttonByText(offBlock, en.passwordSetNew)).toBeTruthy();
  });

  it("is not there while passwords are off", async () => {
    const tab = await emailProfile(withPassword(ENGLISH_DATA, { password: false }));
    expect([...tab.container.querySelectorAll(".evo-section")].map((element) => text(element.querySelector("h2, h3")))).not.toContain(en.passwordTitle);
  });

  it("each change goes behind the dialog first", async () => {
    await passwordAction(DATA);
    expect(text(dialog())).toContain(en.changePasswordTitle);
    expect(postPaths()).toEqual([]);
  });

  it("saves the new password at /email/password/change with the bearer, keeping it out of storage", async () => {
    await passwordSaved(DATA, EP_PASSWORD, "hold");
    expect(posts()).toEqual([{ path: "/email/password/change", body: { password: EP_PASSWORD }, authorization: BEARER }]);
    expect(kept()).not.toContain(EP_PASSWORD);
  });

  it("a reverification_required answer opens the dialog again", async () => {
    await passwordSaved(DATA, EP_PASSWORD, refused(403, "reverification_required"));
    expect(text(dialog())).toContain(en.confirmAgainPassword);
  });

  it("a password shorter than the minimum is not sent", async () => {
    const tab = await passwordSaved(DATA, EP_SHORT);
    expect(postPaths()).toEqual([]);
    expect(text(tab.container.querySelector("[data-evo-error]"))).toBe(tooShort);
  });
});

// TST-0167's states (REQ-0170, REQ-0171, REQ-0177; PRD/mockups/REQ-0170.html and REQ-0171.html): every state of SignIn's
// password step and reset, SignUp, and UserProfile's Name, Email address and Password sections with their
// confirm-identity dialog, rendered one by one for the scans every component's states pass (no style attribute or inline
// script, classNames beside every default, every visible string from the localization).

import { act, createElement } from "react";

import { SignIn, SignUp, UserProfile } from "../../src/components/index.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import type { Rendered, StateData } from "./states.js";
import { type ApiReply, NOW, SID_1, SID_2, api, click, locate, makeContext, mountWith, ok, pendingReturn, refused, sessionsReply, settle, UA_CHROME_WINDOWS } from "./setup.js";
import { supportPasskeys } from "./webauthn.js";

/** An address and passwords in the user's script, so no Latin letter of them is taken for a hard-coded string. */
export const EP_EMAIL = "почта@пример.рф";
export const EP_NEW_EMAIL = "новая@пример.рф";
export const EP_PASSWORD = "длинный-пароль-для-входа";
export const EP_SHORT = "короткий";
export const EP_LONG = "ж".repeat(129);
export const EP_APP = "Приложение";
const CODE = "482913";
const DONE = ok({ done: true });
const SENT = ok({ sent: true });
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });

type EmailAuth = PublicConfig["emailAuth"];

/** The data with passwords on, sign-up on, codes and links on, the breach check on and passkeys on, unless told otherwise. */
export function withPassword(data: StateData, over: Partial<EmailAuth> = {}, extra: Partial<PublicConfig> = {}): StateData {
  supportPasskeys();
  return {
    ...data,
    config: {
      ...data.config,
      passkeys: true,
      emailAuth: { password: true, code: true, link: true, signUp: true, ...over },
      password: { minLength: 15, breachCheck: true },
      emailDelivery: true,
      ...extra,
    },
  };
}

const withApp = (data: StateData, over: Partial<EmailAuth> = {}): StateData => withPassword(data, over, { appName: EP_APP });

function contextOf(data: StateData, over: Partial<AuthContextValue> = {}): AuthContextValue {
  const user = { id: data.userId ?? "user_a", name: data.name, picture: null };
  return makeContext({ userId: user.id, user, publicConfig: data.config, appearance: data.appearance, localization: data.localization, ...over }).value;
}

const signedOut = (data: StateData): AuthContextValue => contextOf(data, { isSignedIn: false, userId: null, sessionId: null, user: null });

const q = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector) as HTMLElement;

async function typeInto(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("typeInto: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

const answer = (method: "POST", path: string, reply: ApiReply | "hold"): void => {
  if (reply === "hold") api.current.hold(method, path);
  else api.current.on(method, path, reply);
};

// ---- SignIn: the password step and the reset ----------------------------------------------------------------------

/** The card with the address typed and Continue pressed: the password step. */
export async function passwordStep(data: StateData): Promise<Rendered> {
  const tab = await mountWith(signedOut(data), () => createElement(SignIn));
  await typeInto(tab.container.querySelector("[data-evo-email-form] input[type=email]"), EP_EMAIL);
  await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
  return tab;
}

/** The password step with a password typed and Sign in pressed; reply answers POST /email/sign-in/password. */
export async function passwordTried(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const tab = await passwordStep(data);
  await typeInto(tab.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
  answer("POST", "/email/sign-in/password", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

/** Forgot password? on the password step: the reset's first screen, the address offered again. */
export async function resetAsk(data: StateData): Promise<Rendered> {
  const tab = await passwordStep(data);
  await click(q(tab.container, "[data-evo-label-row] [data-evo-text-button]"));
  return tab;
}

/** The reset asked for; reply answers POST /email/reset/request. */
export async function resetSent(data: StateData, reply: ApiReply | "hold" = SENT): Promise<Rendered> {
  const tab = await resetAsk(data);
  answer("POST", "/email/reset/request", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

/** The code and a new password typed and Save password pressed; reply answers POST /email/reset/complete. */
export async function resetTried(data: StateData, reply: ApiReply | "hold", password = EP_PASSWORD): Promise<Rendered> {
  const tab = await resetSent(data);
  await typeInto(tab.container.querySelector("input[autocomplete=one-time-code]"), CODE);
  await typeInto(tab.container.querySelector("input[autocomplete=new-password]"), password);
  answer("POST", "/email/reset/complete", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

// ---- SignUp ---------------------------------------------------------------------------------------------------------

export async function signUp(data: StateData): Promise<Rendered> {
  return mountWith(signedOut(data), () => createElement(SignUp));
}

/** The form filled and Create account pressed; reply answers POST /email/sign-up. */
export async function signUpTried(data: StateData, reply: ApiReply | "hold", password = EP_PASSWORD): Promise<Rendered> {
  const tab = await signUp(data);
  await typeInto(tab.container.querySelector("input[autocomplete=username]"), EP_EMAIL);
  await typeInto(tab.container.querySelector("input[autocomplete=new-password]"), password);
  answer("POST", "/email/sign-up", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

// ---- UserProfile ----------------------------------------------------------------------------------------------------

export interface ProfileSpec {
  /** The email account: with a password (the default), none, turned off, or no email account at all. */
  readonly email?: "set" | "none" | "off" | false;
  /** An account at the first provider; true by default. */
  readonly provider?: boolean;
}

export function emailAccount(kind: "set" | "none" | "off", login = EP_EMAIL): Record<string, unknown> {
  return {
    provider: "email",
    providerUserId: "email-1",
    login,
    linkedAt: NOW - 86_400_000 * 100,
    passwordSet: kind !== "none",
    passwordChangedAt: kind === "none" ? null : NOW - 86_400_000 * 12,
    passwordDisabled: kind === "off",
  };
}

/** Queues GET /me, the sessions and the passkeys (none) for a profile with these accounts. */
export function queueEmailProfile(data: StateData, spec: ProfileSpec = {}, reload = false, login = EP_EMAIL): void {
  const email = spec.email ?? "set";
  const provider = data.config.providers[0];
  const accounts = [
    ...(spec.provider === false || provider === undefined ? [] : [{ provider: provider.id, providerUserId: `${provider.id}-1`, login: data.login, linkedAt: NOW - 86_400_000 * 300 }]),
    ...(email === false ? [] : [emailAccount(email, login)]),
  ];
  api.current.on(
    "GET",
    "/me",
    ok({ user: { id: data.userId ?? "user_a", displayName: data.name, avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 }, accounts, session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 } }),
  );
  api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true }, { id: SID_2, userAgent: data.rawAgent }]));
  if (!reload) api.current.on("GET", "/passkeys", ok({ passkeys: [] }));
}

/** What GET /me and the sessions answer after a change that ended the other sessions. */
const reloaded = (data: StateData, spec: ProfileSpec, login = EP_EMAIL): void => queueEmailProfile(data, spec, true, login);

/** Answers queued once the profile has loaded, for the reload a state's change causes. */
const reloadAfter: (() => void)[] = [];

export async function emailProfile(data: StateData, spec: ProfileSpec = {}): Promise<Rendered> {
  queueEmailProfile(data, spec);
  const tab = await mountWith(contextOf(data), () => createElement(UserProfile));
  for (const queue of reloadAfter.splice(0)) queue();
  return tab;
}

const sectionOf = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>(".evo-section")[index] as HTMLElement;
// The sections in order: Name 0, Email address 1, Password 2.
const NAME = 0;
const EMAIL_SECTION = 1;
const PASSWORD_SECTION = 2;
const choiceOf = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>("[data-evo-choices] .evo-provider-button")[index] as HTMLElement;
const dialogOf = (): HTMLElement => document.querySelector<HTMLElement>("dialog.evo-dialog") as HTMLElement;

/** The Name section's editor, with a value typed and Save pressed; reply answers POST /account/name, or nothing is sent. */
export async function nameSaved(data: StateData, value: string, reply?: ApiReply | "hold"): Promise<Rendered> {
  const tab = await emailProfile(data);
  await click(q(sectionOf(tab.container, NAME), "button"));
  await typeInto(q(tab.container, ".evo-passkey-edit input"), value);
  if (reply !== undefined) answer("POST", "/account/name", reply);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

/** Change address: the confirm-identity dialog. */
export async function changeAddress(data: StateData, spec: ProfileSpec = {}): Promise<Rendered> {
  const tab = await emailProfile(data, spec);
  await click(q(sectionOf(tab.container, EMAIL_SECTION), "[data-evo-row-actions] button"));
  return tab;
}

/** In the open dialog: "Use your password", a password typed and Confirm pressed; reply answers /email/reverify/password. */
export async function confirmByPassword(tab: Rendered, reply?: ApiReply | "hold"): Promise<Rendered> {
  await click(choiceOf(document, 0));
  if (reply === undefined) return tab;
  await typeInto(document.querySelector("dialog [data-evo-via] input[autocomplete=current-password]"), EP_PASSWORD);
  answer("POST", "/email/reverify/password", reply);
  await click(q(dialogOf(), ".evo-dialog-footer button[type=submit]"));
  return tab;
}

/** In the open dialog: "Email me a code", which sends it; with reply, a code typed and Confirm pressed. */
export async function confirmByCode(tab: Rendered, index: number, reply?: ApiReply | "hold"): Promise<Rendered> {
  api.current.on("POST", "/email/reverify/code", SENT);
  await click(choiceOf(document, index));
  if (reply === undefined) return tab;
  await typeInto(document.querySelector("dialog [data-evo-via] input[autocomplete=one-time-code]"), CODE);
  answer("POST", "/email/reverify/verify", reply);
  await click(q(dialogOf(), ".evo-dialog-footer button[type=submit]"));
  return tab;
}

/** Confirmed by password: the editor for the new address. */
export async function newAddress(data: StateData): Promise<Rendered> {
  return confirmByPassword(await changeAddress(data), DONE);
}

/** The new address typed and Send code pressed; reply answers POST /email/add. */
export async function addressSent(tab: Rendered, reply: ApiReply | "hold" = SENT, address = EP_NEW_EMAIL): Promise<Rendered> {
  await typeInto(q(tab.container, ".evo-passkey-edit input[type=email]"), address);
  answer("POST", "/email/add", reply);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

/** The code for the new address typed and Confirm pressed; reply answers POST /email/add/verify. */
export async function addressVerified(tab: Rendered, reply: ApiReply | "hold"): Promise<Rendered> {
  await typeInto(q(tab.container, ".evo-passkey-edit input[autocomplete=one-time-code]"), CODE);
  answer("POST", "/email/add/verify", reply);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

/** No address yet: Add an address, the editor. */
export async function addingAddress(data: StateData): Promise<Rendered> {
  const tab = await emailProfile(data, { email: false });
  await click(q(sectionOf(tab.container, EMAIL_SECTION), ".evo-passkey-empty button"));
  return tab;
}

/** Remove on the address's row: the removal's confirmation; reply, when given, answers POST /account/unlink. */
export async function removingAddress(data: StateData, spec: ProfileSpec = {}, reply?: ApiReply | "hold"): Promise<Rendered> {
  const tab = await emailProfile(data, spec);
  await click(sectionOf(tab.container, EMAIL_SECTION).querySelectorAll("[data-evo-row-actions] button")[1] ?? null);
  if (reply === undefined) return tab;
  answer("POST", "/account/unlink", reply);
  await click(q(dialogOf(), ".evo-dialog-footer .evo-confirm-button"));
  return tab;
}

/** The Password section's action (Set a password, Change password or Set a new password): its confirm dialog. */
export async function passwordAction(data: StateData, spec: ProfileSpec = {}): Promise<Rendered> {
  const tab = await emailProfile(data, spec);
  await click(q(sectionOf(tab.container, PASSWORD_SECTION), "button"));
  return tab;
}

/** Back from the provider for a password change: the editor, confirmed with the provider. */
export async function choosingPassword(data: StateData, spec: ProfileSpec = {}): Promise<Rendered> {
  locate(`/account?${pendingReturn("password-change", { me: data.userId ?? "user_a" })}`);
  return emailProfile(data, spec);
}

/** A new password typed and Save password pressed; reply answers POST /email/password/change, or nothing is sent. */
export async function passwordSaved(data: StateData, password: string, reply?: ApiReply | "hold", spec: ProfileSpec = {}): Promise<Rendered> {
  const tab = await choosingPassword(data, spec);
  await typeInto(q(tab.container, ".evo-passkey-edit input[autocomplete=new-password]"), password);
  if (reply !== undefined) answer("POST", "/email/password/change", reply);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

export const EMAIL_PASSWORD_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "SignIn, first card with sign-up offered": (data) => mountWith(signedOut(withApp(data)), () => createElement(SignIn)),
  "SignIn, first card with sign-up offered, no app name": (data) => mountWith(signedOut(withPassword(data)), () => createElement(SignIn)),
  "SignIn, password step": (data) => passwordStep(withPassword(data)),
  "SignIn, password step showing the password": async (data) => {
    const tab = await passwordStep(withPassword(data));
    await typeInto(tab.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
    await click(q(tab.container, "[data-evo-password-eye]"));
    return tab;
  },
  "SignIn, password step with only links on": (data) => passwordStep(withPassword(data, { code: false })),
  "SignIn, password step with passwords only": (data) => passwordStep(withPassword(data, { code: false, link: false })),
  "SignIn, checking the password": (data) => passwordTried(withPassword(data), "hold"),
  "SignIn, password refused": (data) => passwordTried(withPassword(data), reason("invalid_credentials")),
  "SignIn, too many password attempts": (data) => passwordTried(withPassword(data), refused(429, "rate_limited")),
  "SignIn, sign-up in the card": async (data) => {
    const tab = await mountWith(signedOut(withApp(data)), () => createElement(SignIn));
    await click(q(tab.container, "[data-evo-alt-line] button"));
    return tab;
  },
  "SignIn, reset: the address": (data) => resetAsk(withPassword(data)),
  "SignIn, reset: sending": (data) => resetSent(withPassword(data), "hold"),
  "SignIn, reset: the code and the new password": (data) => resetSent(withPassword(data)),
  "SignIn, reset: the code and the new password, with the app's name": (data) => resetSent(withApp(data)),
  "SignIn, reset: saving": (data) => resetTried(withPassword(data), "hold"),
  "SignIn, reset: wrong code": (data) => resetTried(withPassword(data), { status: 400, body: { error: "invalid_request" } }),
  "SignIn, reset: new password too short": (data) => resetTried(withPassword(data), "hold", EP_SHORT),
  "SignIn, reset: new password breached": (data) => resetTried(withPassword(data), reason("password_breached")),
  "SignIn, reset: password saved": (data) => resetTried(withPassword(data), ok({ accessToken: "token", expiresAt: NOW })),
  "SignIn, reset: password saved, with the app's name": (data) => resetTried(withApp(data), ok({ accessToken: "token", expiresAt: NOW })),

  "SignUp, empty": (data) => signUp(withApp(data)),
  "SignUp, empty, no app name, breach check off": (data) => signUp(withPassword(data, {}, { password: { minLength: 10, breachCheck: false } })),
  "SignUp, too short": (data) => signUpTried(withPassword(data), "hold", EP_SHORT),
  "SignUp, too long": (data) => signUpTried(withPassword(data), "hold", EP_LONG),
  "SignUp, found in a data breach": (data) => signUpTried(withPassword(data), reason("password_breached")),
  "SignUp, creating the account": (data) => signUpTried(withPassword(data), "hold"),
  "SignUp, the code step": (data) => signUpTried(withPassword(data), SENT),
  "SignUp, the code step, checking": async (data) => {
    const tab = await signUpTried(withPassword(data), SENT);
    await typeInto(tab.container.querySelector("input[autocomplete=one-time-code]"), CODE);
    api.current.hold("POST", "/email/verify");
    await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
    return tab;
  },

  "UserProfile, name, email and password sections": (data) => emailProfile(withPassword(data)),
  "UserProfile, no email address": (data) => emailProfile(withPassword(data), { email: false }),
  "UserProfile, no email address, passwords off": (data) => emailProfile(withPassword(data, { password: false }), { email: false }),
  "UserProfile, changing the name": async (data) => {
    const tab = await emailProfile(withApp(data));
    await click(q(sectionOf(tab.container, NAME), "button"));
    return tab;
  },
  "UserProfile, saving the name": (data) => nameSaved(withPassword(data), "Ада", "hold"),
  "UserProfile, name saved": (data) => nameSaved(withPassword(data), "Ада", DONE),
  "UserProfile, empty name": (data) => nameSaved(withPassword(data), "   "),
  "UserProfile, name too long": (data) => nameSaved(withPassword(data), "Ада", reason("name_length")),
  "UserProfile, name with a control character": (data) => nameSaved(withPassword(data), "Ада", reason("name_characters")),
  "UserProfile, name not saved": (data) => nameSaved(withPassword(data), "Ада", refused(503, "unavailable")),

  "UserProfile, changing the address asks to confirm": (data) => changeAddress(withPassword(data)),
  "UserProfile, confirming with the password": async (data) => confirmByPassword(await changeAddress(withPassword(data))),
  "UserProfile, checking the password": async (data) => confirmByPassword(await changeAddress(withPassword(data)), "hold"),
  "UserProfile, password confirmation refused": async (data) => confirmByPassword(await changeAddress(withPassword(data)), reason("invalid_credentials")),
  "UserProfile, too many confirmation attempts": async (data) => confirmByPassword(await changeAddress(withPassword(data)), refused(429, "rate_limited")),
  "UserProfile, confirmation failed": async (data) => confirmByPassword(await changeAddress(withPassword(data)), refused(503, "unavailable")),
  "UserProfile, confirming with a code": async (data) => confirmByCode(await changeAddress(withPassword(data)), 2),
  "UserProfile, confirmed with a code": async (data) => confirmByCode(await changeAddress(withPassword(data)), 2, DONE),
  "UserProfile, the new address": (data) => newAddress(withPassword(data)),
  "UserProfile, the code for the new address": async (data) => addressSent(await newAddress(withPassword(data))),
  "UserProfile, confirming the new address": async (data) => addressVerified(await addressSent(await newAddress(withPassword(data))), "hold"),
  "UserProfile, the new address belongs to another account": async (data) => addressVerified(await addressSent(await newAddress(withPassword(data))), reason("email_taken")),
  "UserProfile, address change failed": async (data) => addressVerified(await addressSent(await newAddress(withPassword(data))), refused(503, "unavailable")),
  "UserProfile, address changed": async (data) => {
    const tab = await addressSent(await newAddress(withPassword(data)));
    reloaded(withPassword(data), {}, EP_NEW_EMAIL);
    return addressVerified(tab, DONE);
  },
  "UserProfile, adding an address": (data) => addingAddress(withPassword(data)),
  "UserProfile, adding an address asks to confirm again": async (data) => addressSent(await addingAddress(withPassword(data)), refused(403, "reverification_required")),
  "UserProfile, the code for an added address": async (data) => addressSent(await addingAddress(withPassword(data))),
  "UserProfile, address added": async (data) => {
    const tab = await addressSent(await addingAddress(withPassword(data)));
    reloaded(withPassword(data), { email: "none" }, EP_NEW_EMAIL);
    return addressVerified(tab, DONE);
  },
  "UserProfile, removing the address": (data) => removingAddress(withPassword(data)),
  "UserProfile, removing an address with no password": (data) => removingAddress(withPassword(data), { email: "none" }),
  "UserProfile, removing the address in flight": (data) => removingAddress(withPassword(data), {}, "hold"),
  "UserProfile, address removed": async (data) => {
    reloadAfter.push(() => reloaded(withPassword(data), { email: false }));
    return removingAddress(withPassword(data), {}, DONE);
  },
  "UserProfile, address removal failed": (data) => removingAddress(withPassword(data), {}, refused(503, "unavailable")),
  "UserProfile, removing the address asks to confirm": (data) => removingAddress(withPassword(data), {}, refused(403, "reverification_required")),
  "UserProfile, back from the provider to remove the address": async (data) => {
    locate(`/account?${pendingReturn("email-remove", { me: data.userId ?? "user_a" })}`);
    return emailProfile(withPassword(data));
  },

  "UserProfile, no password yet": (data) => emailProfile(withPassword(data), { email: "none" }),
  "UserProfile, setting a password asks to confirm": (data) => passwordAction(withPassword(data), { email: "none" }),
  "UserProfile, changing the password asks to confirm": (data) => passwordAction(withPassword(data)),
  "UserProfile, password turned off": (data) => emailProfile(withPassword(data), { email: "off" }),
  "UserProfile, password turned off asks to confirm": (data) => passwordAction(withPassword(data), { email: "off" }),
  "UserProfile, choosing a new password": (data) => choosingPassword(withPassword(data)),
  "UserProfile, choosing a first password": (data) => choosingPassword(withPassword(data), { email: "none" }),
  "UserProfile, new password too short": (data) => passwordSaved(withPassword(data), EP_SHORT),
  "UserProfile, new password too long": (data) => passwordSaved(withPassword(data), EP_LONG),
  "UserProfile, new password breached": (data) => passwordSaved(withPassword(data), EP_PASSWORD, reason("password_breached")),
  "UserProfile, saving the password": (data) => passwordSaved(withPassword(data), EP_PASSWORD, "hold"),
  "UserProfile, saving the password asks to confirm again": (data) => passwordSaved(withPassword(data), EP_PASSWORD, refused(403, "reverification_required")),
  "UserProfile, password not saved": (data) => passwordSaved(withPassword(data), EP_PASSWORD, refused(503, "unavailable")),
  "UserProfile, password changed": async (data) => {
    reloadAfter.push(() => reloaded(withPassword(data), {}));
    return passwordSaved(withPassword(data), EP_PASSWORD, DONE);
  },
  "UserProfile, password set": async (data) => {
    reloadAfter.push(() => reloaded(withPassword(data), {}));
    return passwordSaved(withPassword(data), EP_PASSWORD, DONE, { email: "none" });
  },
};

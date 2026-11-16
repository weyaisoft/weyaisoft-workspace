// TST-0202's states (REQ-0194): every state of passkey sign-up's card, S1 to S4 with each refusal, and SignIn's landing
// for its emailed link, rendered one by one for the scans every component's states pass (no style attribute or inline
// script, classNames beside every default, every visible string from the localization).

import { act, createElement } from "react";

import { SignIn, SignUp } from "../../src/components/index.js";
import { rememberAddress } from "../../src/email/address.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import { EP_APP, EP_EMAIL } from "./emailPasswordStates.js";
import type { Rendered, StateData } from "./states.js";
import { type ApiReply, api, click, locate, makeContext, mountWith, ok, settle } from "./setup.js";
import { REGISTER_OPTIONS, fake, held, registration, supportPasskeys, throws } from "./webauthn.js";

const CODE = "482913";
const TOKEN = "T".repeat(43);
const OPTIONS = { ...REGISTER_OPTIONS, user: { id: "QUJDREVGR0hJSktMTU5PUFFSU1RVVg", name: "a", displayName: "a" }, excludeCredentials: [] };
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });
const LIMITED: ApiReply = { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "150" } };

/** Passkey sign-up on, with sign-up and codes on, links as given, and passwords as given. */
function withPasskeySignUp(data: StateData, password = false, extra: Partial<PublicConfig> = {}, link = true): StateData {
  supportPasskeys();
  return {
    ...data,
    config: { ...data.config, passkeys: true, passkeySignUp: true, emailAuth: { password, code: true, link, signUp: true }, password: { minLength: 15, breachCheck: true }, emailDelivery: true, ...extra },
  };
}

const withApp = (data: StateData, password = false): StateData => withPasskeySignUp(data, password, { appName: EP_APP });

function signedOut(data: StateData): AuthContextValue {
  return makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, publicConfig: data.config, appearance: data.appearance, localization: data.localization }).value;
}

async function typeInto(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("typeInto: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

const q = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector) as HTMLElement;

/** S1: the card at its first state. */
const s1 = (data: StateData): Promise<Rendered> => mountWith(signedOut(data), () => createElement(SignUp));

/** S1 with the address typed and the button pressed; reply answers POST /passkeys/sign-up/start. */
async function started(data: StateData, reply: ApiReply | "hold" = ok({ sent: true })): Promise<Rendered> {
  const tab = await s1(data);
  await typeInto(tab.container.querySelector("input[type=email]"), EP_EMAIL);
  if (reply === "hold") api.current.hold("POST", "/passkeys/sign-up/start");
  else api.current.on("POST", "/passkeys/sign-up/start", reply);
  await click(q(tab.container, "[data-evo-passkey-form] button[type=submit]"));
  return tab;
}

/** S2 with the code typed and Continue pressed; reply answers POST /passkeys/sign-up/options. */
async function codeTried(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const tab = await started(data);
  await typeInto(tab.container.querySelector("input[autocomplete=one-time-code]"), CODE);
  if (reply === "hold") api.current.hold("POST", "/passkeys/sign-up/options");
  else api.current.on("POST", "/passkeys/sign-up/options", reply);
  await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
  return tab;
}

/** S3, the address proved by the code. */
const named = (data: StateData): Promise<Rendered> => codeTried(data, ok(OPTIONS));

/** S3's Create passkey pressed: options answers `options`, the browser `browser`, and verify `verify`. */
async function created(data: StateData, options: ApiReply, browser: unknown, verify?: ApiReply): Promise<Rendered> {
  const tab = await named(data);
  api.current.on("POST", "/passkeys/sign-up/options", options);
  if (verify !== undefined) api.current.on("POST", "/passkeys/sign-up/verify", verify);
  fake.creates.push(browser);
  await click(q(tab.container, "[data-evo-passkey-form] button[type=submit]"));
  return tab;
}

/** SignIn opened by a passkey sign-up's link, with the address remembered or not. */
async function landing(data: StateData, remembered: boolean): Promise<Rendered> {
  if (remembered) rememberAddress(EP_EMAIL);
  locate(`/sign-in?evo_passkey_sign_up=${TOKEN}`);
  return mountWith(signedOut(data), () => createElement(SignIn));
}

async function landingPressed(data: StateData, reply: ApiReply): Promise<Rendered> {
  const tab = await landing(data, true);
  api.current.on("POST", "/passkeys/sign-up/options", reply);
  await click(q(tab.container, "button[data-evo-kind=primary]"));
  return tab;
}

export const PASSKEY_SIGN_UP_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "SignUp passkey, S1": (data) => s1(withApp(data)),
  "SignUp passkey, S1, no app name": (data) => s1(withPasskeySignUp(data)),
  "SignUp passkey, S1 with passwords on": (data) => s1(withApp(data, true)),
  "SignUp passkey, S1 with passwords on, no app name": (data) => s1(withPasskeySignUp(data, true)),
  "SignUp passkey, the password state with Use a passkey instead": async (data) => {
    const tab = await s1(withApp(data, true));
    await click(q(tab.container, "[data-evo-alt-line] button"));
    return tab;
  },
  "SignUp passkey, S1 sending": (data) => started(withApp(data), "hold"),
  "SignUp passkey, S1 rate-limited": (data) => started(withApp(data), LIMITED),
  "SignUp passkey, S2": (data) => started(withApp(data)),
  "SignUp passkey, S2 without links": (data) => started(withPasskeySignUp(data, false, {}, false)),
  "SignUp passkey, S2 checking": (data) => codeTried(withApp(data), "hold"),
  "SignUp passkey, S2 wrong code": (data) => codeTried(withApp(data), reason("wrong_code")),
  "SignUp passkey, S2 too many attempts": (data) => codeTried(withApp(data), reason("too_many_attempts")),
  "SignUp passkey, S2 expired": (data) => codeTried(withApp(data), reason("challenge_expired")),
  "SignUp passkey, S2 resend rate-limited": async (data) => {
    const tab = await started(withApp(data));
    api.current.on("POST", "/passkeys/sign-up/start", LIMITED);
    const resend = [...tab.container.querySelectorAll<HTMLButtonElement>("[data-evo-card-foot] [data-evo-text-button]")].at(-1) as HTMLButtonElement;
    await click(resend);
    return tab;
  },
  "SignUp passkey, S3": (data) => named(withApp(data)),
  "SignUp passkey, S3 name refused": async (data) => {
    const tab = await named(withApp(data));
    await typeInto(tab.container.querySelector("[data-evo-passkey-form] input"), "");
    await click(q(tab.container, "[data-evo-passkey-form] button[type=submit]"));
    return tab;
  },
  "SignUp passkey, S4 waiting": (data) => created(withApp(data), ok(OPTIONS), held().promise),
  "SignUp passkey, S3 after a cancelled prompt": (data) => created(withApp(data), ok(OPTIONS), throws("NotAllowedError")),
  "SignUp passkey, S3 refused": (data) => created(withApp(data), ok(OPTIONS), registration(), reason("passkey_exists")),
  "SignUp passkey, S3 address taken": (data) => created(withApp(data), ok(OPTIONS), registration(), reason("address_taken")),
  "SignUp passkey, S3 expired": (data) => created(withApp(data), reason("challenge_expired"), registration()),
  "SignIn, passkey sign-up link landing": (data) => landing(withApp(data), true),
  "SignIn, passkey sign-up link landing without the address": (data) => landing(withApp(data), false),
  "SignIn, passkey sign-up link landing, proving": async (data) => {
    const tab = await landing(withApp(data), true);
    api.current.hold("POST", "/passkeys/sign-up/options");
    await click(q(tab.container, "button[data-evo-kind=primary]"));
    return tab;
  },
  "SignIn, passkey sign-up link in another browser": (data) => landingPressed(withApp(data), reason("email_other_browser")),
  "SignIn, passkey sign-up link no longer works": (data) => landingPressed(withApp(data), { status: 400, body: { error: "invalid_request" } }),
  "SignIn, passkey sign-up link landing, rate-limited": (data) => landingPressed(withApp(data), LIMITED),
};

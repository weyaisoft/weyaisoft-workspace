// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018: every state of the three components, rendered one by one, for the scans that must hold in all of them
// (no style attribute or inline script, classNames beside every default, every visible string from the localization).

import { act, createElement } from "react";
import { vi } from "vitest";

import { SignIn, UserButton, UserProfile } from "../../src/components/index.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import {
  CONFIG,
  NOW,
  SID_1,
  SID_2,
  SID_3,
  type SessionSpec,
  UA_CHROME_WINDOWS,
  api,
  click,
  focus,
  locate,
  makeContext,
  mountWith,
  ok,
  pendingReturn,
  press,
  refused,
  sessionsReply,
  settle,
} from "./setup.js";
import { type OrgData, ORG_STATES } from "./orgStates.js";
import { EMAIL_PASSWORD_STATES } from "./emailPasswordStates.js";
import { TWO_STEP_STATES } from "./twoStepStates.js";
import { PASSKEY_SIGN_UP_STATES } from "./passkeySignUpStates.js";
import { USERNAME_STATES } from "./usernameStates.js";
import { REGISTER_OPTIONS, REVERIFY_OPTIONS, SIGN_IN_OPTIONS, assertion, fake, held, registration, supportPasskeys, throws } from "./webauthn.js";

/** What a state is rendered with: the user's data and the provider's options. */
export interface StateData {
  readonly name: string;
  readonly login: string;
  /** A user agent the helper does not know, shown raw. */
  readonly rawAgent: string;
  readonly picture: string;
  readonly config: PublicConfig;
  readonly appearance?: AuthContextValue["appearance"];
  readonly localization?: AuthContextValue["localization"];
  /** The signed-in user's id, which UserProfile shows; user_a when left out. */
  readonly userId?: string;
  /** Two passkey names; the states that list passkeys show them. */
  readonly passkeyNames?: readonly [string, string];
  /** The organisation states' roles, names and members; English ones when left out. */
  readonly organizations?: OrgData;
}

export const ENGLISH_DATA: StateData = {
  name: "Ada Lovelace",
  login: "ada-lovelace",
  rawAgent: "ExampleTerminalClient/7.3",
  picture: "https://avatars.example.com/u/1",
  config: { ...CONFIG, providers: [...CONFIG.providers, { id: "gitlab", label: "GitLab" }] },
};

export interface Rendered {
  readonly container: HTMLElement;
  unmount(): Promise<void>;
}

function sessions(data: StateData): readonly SessionSpec[] {
  return [
    { id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true },
    { id: SID_2, userAgent: data.rawAgent },
    { id: SID_3, userAgent: "" },
  ];
}

function context(data: StateData, over: Partial<AuthContextValue> = {}): AuthContextValue {
  const user = { id: data.userId ?? "user_a", name: data.name, picture: null };
  return makeContext({ userId: user.id, user, publicConfig: data.config, appearance: data.appearance, localization: data.localization, ...over }).value;
}

/** The user's accounts: one at the first provider, or one at each of the first two. */
function accountsOf(data: StateData, both: boolean): { provider: string; providerUserId: string; login: string; linkedAt: number }[] {
  const ids = data.config.providers.slice(0, both ? 2 : 1).map((provider) => provider.id);
  return ids.map((id, i) => ({ provider: id, providerUserId: `${id}-1`, login: data.login, linkedAt: NOW - 86_400_000 * (300 - i) }));
}

function queueProfile(data: StateData, truncated = true, both = false, accounts = true): void {
  api.current.on(
    "GET",
    "/me",
    ok({
      user: { id: data.userId ?? "user_a", displayName: data.name, avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 },
      accounts: accounts ? accountsOf(data, both) : [],
      session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
    }),
  );
  api.current.on("GET", "/sessions", sessionsReply(sessions(data), truncated));
}

async function profile(data: StateData): Promise<Rendered> {
  queueProfile(data);
  return mountWith(context(data), () => createElement(UserProfile));
}

/** The profile of a user holding an account at each of the first two providers, so each has Disconnect. */
async function profileWithTwo(data: StateData): Promise<Rendered> {
  queueProfile(data, true, true);
  return mountWith(context(data), () => createElement(UserProfile));
}

/** The Connect button of the second provider, in the section after the linked accounts. */
// The first Connect control: a row of the Connect section, which (unlike a linked account's row) has no linked date.
const connectButton = (root: ParentNode): HTMLElement => [...root.querySelectorAll(".evo-account-row")].find((row) => row.querySelector("time") === null)?.querySelector("button") as HTMLElement;
/** The Disconnect button of the first account. */
const disconnectButton = (root: ParentNode): HTMLElement => root.querySelector(".evo-account-row button") as HTMLElement;

const q = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector) as HTMLElement;

// ---- passkeys ----

/** The same data with passkeys on in the public config, and a browser that can use them. */
function withPasskeys(data: StateData): StateData {
  supportPasskeys();
  return { ...data, config: { ...data.config, passkeys: true } };
}

const WINDOWS_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

/** Two passkeys: one synced and used, one on this device only and never used; or none. */
function passkeyList(data: StateData, count: 0 | 1 | 2 = 2): unknown {
  const [first, second] = data.passkeyNames ?? ["Work laptop", "Personal phone"];
  const all = [
    { id: "pk_1", name: first, createdAt: NOW - 86_400_000 * 20, lastUsedAt: NOW - 3_600_000, synced: true },
    { id: "pk_2", name: second, createdAt: NOW - 86_400_000 * 3, lastUsedAt: null, synced: false },
  ];
  return ok({ passkeys: all.slice(0, count) });
}

/** The profile with passkeys on: GET /me, /sessions and /passkeys. */
async function passkeyProfile(data: StateData, count: 0 | 1 | 2 = 2, accounts = true): Promise<Rendered> {
  const on = withPasskeys(data);
  queueProfile(on, false, false, accounts);
  api.current.on("GET", "/passkeys", passkeyList(on, count));
  return mountWith(context(on), () => createElement(UserProfile));
}

const passkeyButton = (root: ParentNode, label: "rename" | "remove"): HTMLElement =>
  root.querySelectorAll<HTMLElement>(".evo-passkey-row .evo-revoke-button")[label === "rename" ? 0 : 1] as HTMLElement;
const addButton = (root: ParentNode): HTMLElement => q(root, "button[data-evo-add]");
const choice = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>("[data-evo-choices] .evo-provider-button")[index] as HTMLElement;

/** Clicks Add with a refused add options call, so the dialog asks for a confirmation. */
async function addAsksToConfirm(data: StateData, count: 0 | 2): Promise<Rendered> {
  const tab = await passkeyProfile(data, count);
  api.current.on("POST", "/passkeys/register/options", refused(403, "reverification_required"));
  await click(addButton(tab.container));
  return tab;
}

/** The naming row, opened after a confirmation with a passkey, on a Windows browser. */
async function naming(data: StateData): Promise<Rendered> {
  Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => WINDOWS_AGENT });
  const tab = await addAsksToConfirm(data, 2);
  api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
  api.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
  fake.gets.push(assertion());
  await click(choice(tab.container, 0));
  delete (navigator as { userAgent?: string }).userAgent;
  return tab;
}

/** Continue on the naming row with the add options answered and the browser's answer given. */
async function create(data: StateData, browser: unknown, verify: Parameters<typeof api.current.on>[2] | null): Promise<Rendered> {
  const tab = await naming(data);
  api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS));
  fake.creates.push(browser);
  if (verify !== null) api.current.on("POST", "/passkeys/register/verify", verify);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

async function renaming(data: StateData): Promise<Rendered> {
  const tab = await passkeyProfile(data);
  await click(passkeyButton(tab.container, "rename"));
  return tab;
}

async function rename(data: StateData, reply: Parameters<typeof api.current.on>[2] | "hold"): Promise<Rendered> {
  const tab = await renaming(data);
  if (reply === "hold") api.current.hold("POST", "/passkeys/rename");
  else api.current.on("POST", "/passkeys/rename", reply);
  if (reply !== "hold" && "status" in reply && reply.status === 200) api.current.on("GET", "/passkeys", passkeyList(data));
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

async function removing(data: StateData): Promise<Rendered> {
  const tab = await passkeyProfile(data);
  await click(passkeyButton(tab.container, "remove"));
  return tab;
}

async function remove(data: StateData, reply: Parameters<typeof api.current.on>[2] | "hold"): Promise<Rendered> {
  const tab = await removing(data);
  if (reply === "hold") api.current.hold("POST", "/passkeys/remove");
  else api.current.on("POST", "/passkeys/remove", reply);
  if (reply !== "hold" && "status" in reply && reply.status === 200) {
    api.current.on("GET", "/passkeys", passkeyList(data, 1));
    // The removal signs the other devices out, so the session list is loaded again.
    api.current.on("GET", "/sessions", sessionsReply(sessions(data)));
  }
  await click(q(tab.container, ".evo-dialog button.evo-confirm-button"));
  return tab;
}

const signedOut = (data: StateData): AuthContextValue => context(data, { isSignedIn: false, userId: null, sessionId: null, user: null });

// ---- signing in by email --------------------------------------------------------------------------------------------

/** An address in the user's script, so no Latin letter of it is taken for a hard-coded string. */
const EMAIL = "почта@пример.рф";
const LINK_TOKEN = `${"Vq7n".repeat(10)}R2x`;
const NOT_ACCEPTED = { status: 400, body: { error: "invalid_request" } } as const;

/** The data with email sign-in on as given (both by default), and passkeys on, as an app with everything would have. */
function withEmail(data: StateData, emailAuth: { code: boolean; link: boolean } = { code: true, link: true }): StateData {
  return { ...withPasskeys(data), config: { ...withPasskeys(data).config, emailAuth: { password: false, ...emailAuth, signUp: true }, emailDelivery: true } };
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

/** The card with an address typed and Continue pressed; reply answers POST /email/sign-in/code, or it is held. */
async function emailSent(data: StateData, reply: Parameters<typeof api.current.on>[2] | "hold", address = EMAIL): Promise<Rendered> {
  const tab = await mountWith(signedOut(data), () => createElement(SignIn));
  await typeInto(tab.container.querySelector("input[type=email]"), address);
  if (reply === "hold") api.current.hold("POST", "/email/sign-in/code");
  else api.current.on("POST", "/email/sign-in/code", reply);
  await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
  return tab;
}

/** The code step with a code typed and Sign in pressed; reply answers POST /email/verify, or it is held. */
async function codeTried(tab: Rendered, reply: Parameters<typeof api.current.on>[2] | "hold"): Promise<Rendered> {
  await typeInto(tab.container.querySelector("input[autocomplete=one-time-code]"), "482913");
  if (reply === "hold") api.current.hold("POST", "/email/verify");
  else api.current.on("POST", "/email/verify", reply);
  await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
  return tab;
}

/** The link's page; reply, when given, answers the button's POST /email/verify-link, or it is held. */
async function linkPage(data: StateData, reply?: Parameters<typeof api.current.on>[2] | "hold"): Promise<Rendered> {
  locate(`/sign-in?evo_email_link=${LINK_TOKEN}`);
  const tab = await mountWith(signedOut(data), () => createElement(SignIn));
  if (reply === undefined) return tab;
  if (reply === "hold") api.current.hold("POST", "/email/verify-link");
  else api.current.on("POST", "/email/verify-link", reply);
  await click(q(tab.container, "[data-evo-landing] > button"));
  return tab;
}

const textButton = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>("[data-evo-card-foot] button")[index] as HTMLElement;

/** Each state by name. Each one leaves its component mounted; the caller unmounts it. */
export const STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "SignIn, signed out": (data) => mountWith(context(data, { isSignedIn: false, userId: null, sessionId: null, user: null }), () => createElement(SignIn)),

  "UserButton, closed with initials": (data) => mountWith(context(data), () => createElement(UserButton)),

  "UserButton, closed with a picture": (data) =>
    mountWith(context(data, { user: { id: data.userId ?? "user_a", name: data.name, picture: data.picture } }), () => createElement(UserButton)),

  "UserButton, menu open": async (data) => {
    const tab = await mountWith(context(data), () => createElement(UserButton));
    await click(q(tab.container, "button.evo-trigger"));
    return tab;
  },

  "UserButton, sign out failed": async (data) => {
    const value = makeContext({ userId: data.userId ?? "user_a", user: { id: data.userId ?? "user_a", name: data.name, picture: null }, publicConfig: data.config, appearance: data.appearance, localization: data.localization });
    value.signOut.mockRejectedValue(new Error("signOut: the server answered 503"));
    const tab = await mountWith(value.value, () => createElement(UserButton));
    await click(q(tab.container, "button.evo-trigger"));
    await click(tab.container.querySelectorAll<HTMLElement>('[role="menuitem"]')[1] as HTMLElement);
    await settle();
    return tab;
  },

  "UserButton, profile dialog open": async (data) => {
    queueProfile(data);
    const tab = await mountWith(context(data), () => createElement(UserButton));
    await click(q(tab.container, "button.evo-trigger"));
    await click(tab.container.querySelectorAll<HTMLElement>('[role="menuitem"]')[0] as HTMLElement);
    return tab;
  },

  "UserProfile, loading": (data) => {
    api.current.hold("GET", "/me");
    api.current.hold("GET", "/sessions");
    return mountWith(context(data), () => createElement(UserProfile));
  },

  "UserProfile, loaded with three sessions, truncated": profile,

  "UserProfile, own id copied": async (data) => {
    const tab = await profile(data);
    await click(q(tab.container, "button.evo-copy-button"));
    return tab;
  },

  "UserProfile, failed with retry": (data) => {
    api.current.on("GET", "/me", refused(503, "unavailable"));
    api.current.on("GET", "/sessions", refused(503, "unavailable"));
    return mountWith(context(data), () => createElement(UserProfile));
  },

  "UserProfile, failed revoke": async (data) => {
    const tab = await profile(data);
    api.current.on("POST", "/sessions/revoke", refused(429, "rate_limited"));
    await click(q(tab.container, ".evo-session-row button.evo-revoke-button"));
    return tab;
  },

  "UserProfile, revoking": async (data) => {
    const tab = await profile(data);
    api.current.hold("POST", "/sessions/revoke");
    await click(q(tab.container, ".evo-session-row button.evo-revoke-button"));
    return tab;
  },

  "UserProfile, signing out everywhere": async (data) => {
    const tab = await profile(data);
    api.current.hold("POST", "/sessions/revoke-all");
    await click(q(tab.container, ".evo-section > button.evo-revoke-button"));
    return tab;
  },

  "UserProfile, sign out everywhere failed": async (data) => {
    const tab = await profile(data);
    api.current.on("POST", "/sessions/revoke-all", refused(503, "unavailable"));
    await click(q(tab.container, ".evo-section > button.evo-revoke-button"));
    return tab;
  },

  "UserProfile, delete confirmation": async (data) => {
    const tab = await profile(data);
    await click(q(tab.container, "button.evo-delete-button"));
    return tab;
  },

  "UserProfile, deleting": async (data) => {
    const tab = await profile(data);
    api.current.hold("POST", "/account/delete");
    await click(q(tab.container, "button.evo-delete-button"));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, delete failed": async (data) => {
    const tab = await profile(data);
    api.current.on("POST", "/account/delete", refused(429, "rate_limited"));
    await click(q(tab.container, "button.evo-delete-button"));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, back from reverification": async (data) => {
    locate(`/account?${pendingReturn("delete", { me: data.userId ?? "user_a" })}`);
    return profile(data);
  },

  "UserProfile, second reverification refusal": async (data) => {
    locate(`/account?${pendingReturn("delete", { me: data.userId ?? "user_a" })}`);
    const tab = await profile(data);
    api.current.on("POST", "/account/delete", refused(403, "reverification_required"));
    await focus(q(tab.container, "button.evo-confirm-button"));
    await press("Enter");
    return tab;
  },

  "UserProfile, connect confirmation": async (data) => {
    const tab = await profile(data);
    await click(connectButton(tab.container));
    return tab;
  },

  "UserProfile, connecting": async (data) => {
    const tab = await profile(data);
    api.current.hold("POST", `/${data.config.providers[1]?.id}/link`);
    await click(connectButton(tab.container));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, connect failed": async (data) => {
    const tab = await profile(data);
    api.current.on("POST", `/${data.config.providers[1]?.id}/link`, refused(429, "rate_limited"));
    await click(connectButton(tab.container));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, connect not possible from this page": async (data) => {
    locate(`/${"a".repeat(2_100)}`);
    const tab = await profile(data);
    await click(connectButton(tab.container));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, back from a connect's reverification": async (data) => {
    locate(`/account?${pendingReturn(`link.${data.config.providers[1]?.id}`, { me: data.userId ?? "user_a" })}`);
    return profile(data);
  },

  "UserProfile, back from a completed link": async (data) => {
    locate(`/account?evo_connect=${data.config.providers[0]?.id}&evo_linked=1`);
    return profile(data);
  },

  "UserProfile, two accounts with Disconnect": profileWithTwo,

  "UserProfile, disconnect confirmation": async (data) => {
    const tab = await profileWithTwo(data);
    await click(disconnectButton(tab.container));
    return tab;
  },

  "UserProfile, disconnecting": async (data) => {
    const tab = await profileWithTwo(data);
    api.current.hold("POST", "/account/unlink");
    await click(disconnectButton(tab.container));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, disconnect failed": async (data) => {
    const tab = await profileWithTwo(data);
    api.current.on("POST", "/account/unlink", refused(429, "rate_limited"));
    await click(disconnectButton(tab.container));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  "UserProfile, back from a disconnect's reverification": async (data) => {
    locate(`/account?${pendingReturn(`unlink.${data.config.providers[1]?.id}`, { me: data.userId ?? "user_a" })}`);
    return profileWithTwo(data);
  },

  "SignIn, with a passkey button": (data) => mountWith(signedOut(withPasskeys(data)), () => createElement(SignIn)),

  "SignIn, back from a sign-in that did not finish": (data) => {
    locate("/sign-in?error=oauth_failed");
    return mountWith(signedOut(withPasskeys(data)), () => createElement(SignIn));
  },

  "SignIn, waiting for the passkey": async (data) => {
    const tab = await mountWith(signedOut(withPasskeys(data)), () => createElement(SignIn));
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(held().promise);
    await click(q(tab.container, "li:last-child > .evo-provider-button"));
    return tab;
  },

  "SignIn, passkey refused": async (data) => {
    const tab = await mountWith(signedOut(withPasskeys(data)), () => createElement(SignIn));
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/passkeys/signin/verify", refused(400, "invalid_request"));
    fake.gets.push(assertion());
    await click(q(tab.container, "li:last-child > .evo-provider-button"));
    return tab;
  },

  "SignIn, with the email field": (data) => mountWith(signedOut(withEmail(data)), () => createElement(SignIn)),

  "SignIn, email address refused": (data) => emailSent(withEmail(data), ok({ sent: true }), "почта@"),

  "SignIn, sending the code": (data) => emailSent(withEmail(data), "hold"),

  "SignIn, sending the link": (data) => emailSent(withEmail(data, { code: false, link: true }), "hold"),

  "SignIn, too many codes asked for": (data) => emailSent(withEmail(data), refused(429, "rate_limited")),

  "SignIn, email not sent": (data) => emailSent(withEmail(data), refused(503, "unavailable")),

  "SignIn, code step": (data) => emailSent(withEmail(data), ok({ sent: true })),

  "SignIn, code step with only the code on": (data) => emailSent(withEmail(data, { code: true, link: false }), ok({ sent: true })),

  "SignIn, checking the code": async (data) => codeTried(await emailSent(withEmail(data), ok({ sent: true })), "hold"),

  "SignIn, wrong code": async (data) => codeTried(await emailSent(withEmail(data), ok({ sent: true })), NOT_ACCEPTED),

  "SignIn, code check failed": async (data) => codeTried(await emailSent(withEmail(data), ok({ sent: true })), refused(503, "unavailable")),

  "SignIn, code void after five wrong codes": async (data) => {
    const tab = await emailSent(withEmail(data), ok({ sent: true }));
    for (let i = 0; i < 5; i++) await codeTried(tab, NOT_ACCEPTED);
    return tab;
  },

  "SignIn, code expired": async (data) => {
    const tab = await emailSent(withEmail(data), ok({ sent: true }));
    await act(async () => {
      vi.advanceTimersByTime(600_000);
    });
    await settle();
    return tab;
  },

  "SignIn, new code sent": async (data) => {
    const tab = await emailSent(withEmail(data), ok({ sent: true }));
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await click(textButton(tab.container, 1));
    return tab;
  },

  "SignIn, link sent": (data) => emailSent(withEmail(data, { code: false, link: true }), ok({ sent: true })),

  "SignIn, new link sent": async (data) => {
    const tab = await emailSent(withEmail(data, { code: false, link: true }), ok({ sent: true }));
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await click(textButton(tab.container, 1));
    return tab;
  },

  "SignIn, link page": (data) => linkPage(withEmail(data)),

  "SignIn, link page naming the address": (data) => {
    localStorage.setItem("evo-auth:email-address", JSON.stringify({ address: EMAIL, until: Date.now() + 600_000 }));
    return linkPage(withEmail(data));
  },

  "SignIn, finishing the link": (data) => linkPage(withEmail(data), "hold"),

  "SignIn, link opened in another browser": (data) => linkPage(withEmail(data), { status: 400, body: { error: "invalid_request", reason: "email_other_browser" } }),

  "SignIn, link opened in another browser, codes off": (data) =>
    linkPage(withEmail(data, { code: false, link: true }), { status: 400, body: { error: "invalid_request", reason: "email_other_browser" } }),

  "SignIn, link no longer works": (data) => linkPage(withEmail(data), NOT_ACCEPTED),

  "SignIn on a hub, confirming with a passkey": async (data) => {
    locate("/sign-in?intent=reverify&redirect=%2Fauth%2Foidc%2Fauthorize%3Fstate%3Ds1");
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    fake.gets.push(held().promise);
    const tab = await mountWith(context(withPasskeys(data)), () => createElement(SignIn));
    await settle();
    return tab;
  },

  "SignIn on a hub, confirmation refused": async (data) => {
    locate("/sign-in?intent=reverify&redirect=%2Fauth%2Foidc%2Fauthorize%3Fstate%3Ds1");
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", refused(400, "invalid_request"));
    fake.gets.push(assertion());
    const tab = await mountWith(context(withPasskeys(data)), () => createElement(SignIn));
    await settle();
    return tab;
  },

  "UserProfile, passkeys listed": (data) => passkeyProfile(data),

  "UserProfile, no passkeys": (data) => passkeyProfile(data, 0),

  "UserProfile, a passkey is the only way to sign in": (data) => passkeyProfile(data, 1, false),

  "UserProfile, renaming a passkey": renaming,

  "UserProfile, saving a passkey name": (data) => rename(data, "hold"),

  "UserProfile, passkey renamed": (data) => rename(data, ok({ done: true })),

  "UserProfile, passkey name refused": (data) => rename(data, { status: 400, body: { error: "invalid_request", reason: "passkey_name" } }),

  "UserProfile, passkey rename failed": (data) => rename(data, refused(503, "unavailable")),

  "UserProfile, adding asks to confirm, with a passkey offered": (data) => addAsksToConfirm(data, 2),

  "UserProfile, adding asks to confirm with the provider": (data) => addAsksToConfirm(data, 0),

  "UserProfile, confirming with a passkey": async (data) => {
    const tab = await addAsksToConfirm(data, 2);
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    fake.gets.push(held().promise);
    await click(choice(tab.container, 0));
    return tab;
  },

  "UserProfile, passkey confirmation failed": async (data) => {
    const tab = await addAsksToConfirm(data, 2);
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", refused(400, "invalid_request"));
    fake.gets.push(assertion());
    await click(choice(tab.container, 0));
    return tab;
  },

  "UserProfile, naming a new passkey": naming,

  "UserProfile, back from the provider to add a passkey": async (data) => {
    locate(`/account?${pendingReturn("passkey-add", { me: data.userId ?? "user_a" })}`);
    return passkeyProfile(data);
  },

  "UserProfile, creating a passkey": (data) => create(data, held().promise, null),

  "UserProfile, passkey added": async (data) => {
    const tab = await naming(data);
    const [first, second] = data.passkeyNames ?? ["Work laptop", "Personal phone"];
    api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS));
    api.current.on("POST", "/passkeys/register/verify", ok({ id: "pk_3" }));
    api.current.on("GET", "/passkeys", ok({ passkeys: [
      { id: "pk_1", name: first, createdAt: NOW - 86_400_000 * 20, lastUsedAt: NOW - 3_600_000, synced: true },
      { id: "pk_3", name: second, createdAt: NOW, lastUsedAt: null, synced: false },
    ] }));
    fake.creates.push(registration());
    await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
    return tab;
  },

  "UserProfile, this device already has a passkey": (data) => create(data, throws("InvalidStateError"), null),

  "UserProfile, passkey already registered": (data) => create(data, registration(), { status: 400, body: { error: "invalid_request", reason: "passkey_exists" } }),

  "UserProfile, adding a passkey failed": (data) => create(data, registration(), refused(503, "unavailable")),

  "UserProfile, too many passkeys": async (data) => {
    const tab = await passkeyProfile(data);
    api.current.on("POST", "/passkeys/register/options", { status: 400, body: { error: "invalid_request", reason: "passkey_limit" } });
    await click(addButton(tab.container));
    return tab;
  },

  "UserProfile, removing a passkey": removing,

  "UserProfile, removing a passkey in flight": (data) => remove(data, "hold"),

  "UserProfile, removing a passkey asks to confirm": (data) => remove(data, refused(403, "reverification_required")),

  "UserProfile, passkey removed": (data) => remove(data, ok({ done: true })),

  "UserProfile, passkey removal failed": (data) => remove(data, refused(503, "unavailable")),

  "UserProfile, back from the provider to remove a passkey": async (data) => {
    locate(`/account?${pendingReturn("passkey-remove.pk_2", { me: data.userId ?? "user_a" })}`);
    return passkeyProfile(data);
  },

  "UserProfile, cannot reverify from this page": async (data) => {
    locate(`/${"a".repeat(2_100)}`);
    const tab = await profile(data);
    api.current.on("POST", "/account/delete", refused(403, "reverification_required"));
    await click(q(tab.container, "button.evo-delete-button"));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },

  ...ORG_STATES,
  ...EMAIL_PASSWORD_STATES,
  ...TWO_STEP_STATES,
  ...PASSKEY_SIGN_UP_STATES,
  ...USERNAME_STATES,
};

export const STATE_NAMES = Object.keys(STATES);

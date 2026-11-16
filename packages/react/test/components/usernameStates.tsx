// TST-0213's states (review 18 sections 7 and 12 point 8; ARC-0134, ARC-0136, ARC-0138): SignIn's field while usernames
// are on, the password step and the reset reached with a username, and UserProfile's Username section in each of its
// states, rendered one by one for the scans every component's states pass (no style attribute or inline script,
// classNames beside every default, every visible string from the localization). The names are digits and dots, which
// the rule takes, so no Latin letter of them is read as a hard-coded string.

import { act, createElement } from "react";

import { SignIn, SignUp, UserProfile } from "../../src/components/index.js";
import type { AuthContextValue } from "../../src/provider/index.js";
import { EP_EMAIL, EP_PASSWORD, emailAccount, withPassword } from "./emailPasswordStates.js";
import type { Rendered, StateData } from "./states.js";
import { type ApiReply, NOW, SID_1, SID_2, UA_CHROME_WINDOWS, api, click, locate, makeContext, mountWith, ok, pendingReturn, refused, sessionsReply, settle } from "./setup.js";

/** A name the rule takes, held by the profile's user. */
export const UN_HELD = "2026.42";
/** Another name the rule takes. */
export const UN_NEW = "2026.43";
/** A name the rule refuses: two characters. */
export const UN_SHORT = "42";

const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });

/** The data with passwords and usernames on, and codes and links on unless told otherwise. */
export function withUsernames(data: StateData, over: Partial<StateData["config"]["emailAuth"]> = {}): StateData {
  return withPassword(data, over, { usernames: true });
}

function contextOf(data: StateData, over: Partial<AuthContextValue> = {}): AuthContextValue {
  const user = { id: data.userId ?? "user_a", name: data.name, picture: null };
  return makeContext({ userId: user.id, user, publicConfig: data.config, appearance: data.appearance, localization: data.localization, ...over }).value;
}

const signedOut = (data: StateData): AuthContextValue => contextOf(data, { isSignedIn: false, userId: null, sessionId: null, user: null });

const q = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector) as HTMLElement;

export async function typeInto(element: Element | null, value: string): Promise<void> {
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

// ---- SignIn ---------------------------------------------------------------------------------------------------------

export const usernameCard = (data: StateData): Promise<Rendered> => mountWith(signedOut(data), () => createElement(SignIn));

/** The card with `typed` in its field and Continue pressed. */
export async function continuedWith(data: StateData, typed: string): Promise<Rendered> {
  const tab = await usernameCard(data);
  await typeInto(tab.container.querySelector("[data-evo-email-form] input"), typed);
  await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
  return tab;
}

/** The password step reached with a username, a password typed and Sign in pressed; reply answers POST /username/sign-in. */
export async function usernameTried(data: StateData, reply: ApiReply | "hold", typed = UN_HELD): Promise<Rendered> {
  const tab = await continuedWith(data, typed);
  await typeInto(tab.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
  answer("POST", "/username/sign-in", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

/** Forgot password? on the password step reached with a username. */
export async function resetFromUsername(data: StateData): Promise<Rendered> {
  const tab = await continuedWith(data, UN_HELD);
  await click(q(tab.container, "[data-evo-label-row] [data-evo-text-button]"));
  return tab;
}

// ---- UserProfile ----------------------------------------------------------------------------------------------------

export interface UsernameProfileSpec {
  /** The name held, or null for none (the default). */
  readonly username?: string | null;
  /** The email account: with a password (the default), with none, or no email account at all. */
  readonly email?: "set" | "none" | false;
}

/** Queues GET /me, the sessions and the passkeys (none) for a profile holding this name. */
export function queueUsernameProfile(data: StateData, spec: UsernameProfileSpec = {}, reload = false): void {
  const email = spec.email ?? "set";
  const provider = data.config.providers[0];
  const accounts = [
    ...(provider === undefined ? [] : [{ provider: provider.id, providerUserId: `${provider.id}-1`, login: data.login, linkedAt: NOW - 86_400_000 * 300 }]),
    ...(email === false ? [] : [emailAccount(email, EP_EMAIL)]),
  ];
  api.current.on(
    "GET",
    "/me",
    ok({
      user: { id: data.userId ?? "user_a", displayName: data.name, avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400, username: spec.username ?? null },
      accounts,
      session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
    }),
  );
  api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true }, { id: SID_2, userAgent: data.rawAgent }]));
  if (!reload) api.current.on("GET", "/passkeys", ok({ passkeys: [] }));
}

export async function usernameProfile(data: StateData, spec: UsernameProfileSpec = {}): Promise<Rendered> {
  queueUsernameProfile(data, spec);
  return mountWith(contextOf(data), () => createElement(UserProfile));
}

/** The Username section: the section whose title is the localization's usernameTitle. */
export function usernameSection(root: ParentNode): HTMLElement {
  // The sections in order: Name 0, Email address 1, Password 2, Username 3.
  return root.querySelectorAll<HTMLElement>(".evo-section")[3] as HTMLElement;
}

/** "Add a username" or "Change": the editor. */
export async function usernameEditor(data: StateData, spec: UsernameProfileSpec = {}): Promise<Rendered> {
  const tab = await usernameProfile(data, spec);
  await click(q(usernameSection(tab.container), "button"));
  return tab;
}

/** The editor with `typed` and Save pressed; reply answers POST /account/username, or nothing is sent. */
export async function usernameSaved(data: StateData, typed: string, reply?: ApiReply | "hold", spec: UsernameProfileSpec = {}): Promise<Rendered> {
  const tab = await usernameEditor(data, spec);
  await typeInto(q(tab.container, ".evo-passkey-edit input"), typed);
  if (reply !== undefined) answer("POST", "/account/username", reply);
  await click(q(tab.container, ".evo-passkey-edit button[type=submit]"));
  return tab;
}

/** Remove on the held name's row: its dialog. */
export async function usernameRemoving(data: StateData, spec: UsernameProfileSpec = { username: UN_HELD }): Promise<Rendered> {
  const tab = await usernameProfile(data, spec);
  const buttons = usernameSection(tab.container).querySelectorAll<HTMLElement>("[data-evo-row-actions] button");
  await click(buttons[buttons.length - 1] as HTMLElement);
  return tab;
}

/** Remove pressed in the dialog; reply answers POST /account/username. */
export async function usernameRemoved(data: StateData, reply: ApiReply | "hold", spec: UsernameProfileSpec = { username: UN_HELD }): Promise<Rendered> {
  const tab = await usernameRemoving(data, spec);
  answer("POST", "/account/username", reply);
  await click(q(document, "dialog.evo-dialog .evo-dialog-footer .evo-confirm-button"));
  return tab;
}

const ASKS = refused(403, "reverification_required");

// ---- SignUp's username field and state U1 (TST-0217; review 18 section 7 and section 12 point 7) ----------------------

/** The code a sign-up's emailed message carries in these states. */
export const UN_CODE = "482913";
/** A completion that signed the person in and says the chosen name was taken. */
export const TAKEN_SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: NOW, usernameTaken: true });

/** How a sign-up state is mounted: the context (signed out by default) and StrictMode. */
export interface SignUpMount {
  readonly context?: AuthContextValue;
  readonly strict?: boolean;
}

export const usernameSignUp = (data: StateData, how: SignUpMount = {}): Promise<Rendered> =>
  mountWith(how.context ?? signedOut(data), () => createElement(SignUp), undefined, how.strict === true);

/** The sign-up card's password form with `username` typed and Create account pressed; reply answers POST /email/sign-up. */
export async function signUpNamed(data: StateData, username: string, reply: ApiReply | "hold", how: SignUpMount = {}): Promise<Rendered> {
  const tab = await usernameSignUp(data, how);
  await typeInto(tab.container.querySelector("input[autocomplete=username]"), EP_EMAIL);
  await typeInto(tab.container.querySelector("input[name=new-username]"), username);
  await typeInto(tab.container.querySelector("input[autocomplete=new-password]"), EP_PASSWORD);
  answer("POST", "/email/sign-up", reply);
  await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
  return tab;
}

/** A sign-up with UN_HELD whose code is then typed and sent; reply answers POST /email/verify. */
export async function signUpCode(data: StateData, reply: ApiReply | "hold", how: SignUpMount = {}): Promise<Rendered> {
  const tab = await signUpNamed(data, UN_HELD, ok({ sent: true }), how);
  await typeInto(tab.container.querySelector("input[autocomplete=one-time-code]"), UN_CODE);
  answer("POST", "/email/verify", reply);
  await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
  return tab;
}

/** State U1 with `name` typed and Save pressed; POST /token gives the token and reply answers POST /account/username. */
export async function takenSaved(data: StateData, name: string, reply: ApiReply | "hold", how: SignUpMount = {}): Promise<Rendered> {
  const tab = await signUpCode(data, TAKEN_SIGNED_IN, how);
  await typeInto(tab.container.querySelector("[data-evo-username-form] input"), name);
  api.current.on("POST", "/token", ok({ accessToken: "a.b.c", expiresAt: NOW }));
  answer("POST", "/account/username", reply);
  await click(q(tab.container, "[data-evo-username-form] button[type=submit]"));
  return tab;
}

const SIGN_UP_USERNAME_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "SignUp, usernames on": (data) => usernameSignUp(withUsernames(data)),
  "SignUp, a username the rule refuses": (data) => signUpNamed(withUsernames(data), UN_SHORT, ok({ sent: true })),
  "SignUp, username reserved": (data) => signUpNamed(withUsernames(data), UN_NEW, reason("username_reserved")),
  "SignUp, choose another username": (data) => signUpCode(withUsernames(data), TAKEN_SIGNED_IN),
  "SignUp, another username the rule refuses": (data) => takenSaved(withUsernames(data), UN_SHORT, ok({ username: UN_SHORT })),
  "SignUp, saving another username": (data) => takenSaved(withUsernames(data), UN_NEW, "hold"),
  "SignUp, another username taken": (data) => takenSaved(withUsernames(data), UN_NEW, reason("username_taken")),
  "SignUp, another username reserved": (data) => takenSaved(withUsernames(data), UN_NEW, reason("username_reserved")),
  "SignUp, another username rate-limited": (data) => takenSaved(withUsernames(data), UN_NEW, refused(429, "rate_limited")),
  // Review 18 section 15 A3: the link opened where nothing was kept, so U1 does not name the taken name.
  "SignUp, choose another username, the name not recalled": async (data) => {
    locate(`/sign-in?evo_email_link=${"Vq7n".repeat(10)}R2x`);
    const tab = await usernameCard(withUsernames(data));
    answer("POST", "/email/verify-link", TAKEN_SIGNED_IN);
    await click(q(tab.container, "[data-evo-landing] > button"));
    return tab;
  },
};

export const USERNAME_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "SignIn, usernames on": (data) => usernameCard(withUsernames(data)),
  "SignIn, a username the rule refuses": (data) => continuedWith(withUsernames(data), UN_SHORT),
  "SignIn, password step for a username": (data) => continuedWith(withUsernames(data), UN_HELD),
  "SignIn, username refused": (data) => usernameTried(withUsernames(data), reason("invalid_credentials")),
  "SignIn, address refused while usernames are on": async (data) => {
    const tab = await continuedWith(withUsernames(data), EP_EMAIL);
    await typeInto(tab.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
    answer("POST", "/email/sign-in/password", reason("invalid_credentials"));
    await click(q(tab.container, "[data-evo-password-form] button[type=submit]"));
    return tab;
  },
  "SignIn, reset from a username": (data) => resetFromUsername(withUsernames(data)),

  "UserProfile, no username yet": (data) => usernameProfile(withUsernames(data)),
  "UserProfile, username with no email account": (data) => usernameProfile(withUsernames(data), { email: false }),
  "UserProfile, username held with no email account": (data) => usernameProfile(withUsernames(data), { username: UN_HELD, email: false }),
  "UserProfile, username set": (data) => usernameProfile(withUsernames(data), { username: UN_HELD }),
  "UserProfile, username set with no password": (data) => usernameProfile(withUsernames(data), { username: UN_HELD, email: "none" }),
  "UserProfile, adding a username": (data) => usernameEditor(withUsernames(data)),
  "UserProfile, changing the username": (data) => usernameEditor(withUsernames(data), { username: UN_HELD }),
  "UserProfile, username the rule refuses": (data) => usernameSaved(withUsernames(data), UN_SHORT),
  "UserProfile, saving the username": (data) => usernameSaved(withUsernames(data), UN_NEW, "hold"),
  "UserProfile, username reserved": (data) => usernameSaved(withUsernames(data), UN_NEW, reason("username_reserved")),
  "UserProfile, username taken": (data) => usernameSaved(withUsernames(data), UN_NEW, reason("username_taken")),
  "UserProfile, username not saved": (data) => usernameSaved(withUsernames(data), UN_NEW, refused(503, "unavailable")),
  "UserProfile, changing the username asks to confirm": (data) => usernameSaved(withUsernames(data), UN_NEW, ASKS, { username: UN_HELD }),
  "UserProfile, removing the username": (data) => usernameRemoving(withUsernames(data)),
  "UserProfile, removing the username in flight": (data) => usernameRemoved(withUsernames(data), "hold"),
  "UserProfile, removing the username asks to confirm": (data) => usernameRemoved(withUsernames(data), ASKS),
  "UserProfile, username removal failed": (data) => usernameRemoved(withUsernames(data), refused(503, "unavailable")),
  "UserProfile, back from the provider to remove the username": async (data) => {
    locate(`/account?${pendingReturn("username-remove", { me: data.userId ?? "user_a" })}`);
    return usernameProfile(withUsernames(data), { username: UN_HELD });
  },
  ...SIGN_UP_USERNAME_STATES,
};

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018: every state of the three components, rendered one by one, for the scans that must hold in all of them
// (no style attribute or inline script, classNames beside every default, every visible string from the localization).

import { createElement } from "react";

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

function queueProfile(data: StateData, truncated = true, both = false): void {
  api.current.on(
    "GET",
    "/me",
    ok({
      user: { id: data.userId ?? "user_a", displayName: data.name, avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 },
      accounts: accountsOf(data, both),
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
const connectButton = (root: ParentNode): HTMLElement => root.querySelectorAll(".evo-section")[1]?.querySelector("button") as HTMLElement;
/** The Disconnect button of the first account. */
const disconnectButton = (root: ParentNode): HTMLElement => root.querySelector(".evo-account-row button") as HTMLElement;

const q = (root: ParentNode, selector: string): HTMLElement => root.querySelector<HTMLElement>(selector) as HTMLElement;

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

  "UserProfile, cannot reverify from this page": async (data) => {
    locate(`/${"a".repeat(2_100)}`);
    const tab = await profile(data);
    api.current.on("POST", "/account/delete", refused(403, "reverification_required"));
    await click(q(tab.container, "button.evo-delete-button"));
    await click(q(tab.container, "button.evo-confirm-button"));
    return tab;
  },
};

export const STATE_NAMES = Object.keys(STATES);

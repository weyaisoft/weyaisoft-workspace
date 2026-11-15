// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, one user's state never shown to the next (REQ-0028): an open confirmation, a return from reverification, a
// message, an open menu or profile dialog, and a request in flight are all discarded when the tab's user changes, through
// signed out or directly; markers seen while signed out, or under another user, open nothing later. Also: the provider
// to reverify with must be one the public config lists, and a delete or revoke in flight is announced as busy.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { UserButton, UserProfile } from "../../src/components/index.js";
import { reverifyProvider, reverifyUrl } from "../../src/components/reverify.js";
import type { AuthContextValue } from "../../src/provider/index.js";
import { signedInAs } from "../hooks/harness.js";
import {
  CONFIG,
  SID_1,
  SID_2,
  api,
  assign,
  byText,
  click,
  currentPath,
  focus,
  installComponents,
  loadedProfile,
  locate,
  makeContext,
  meReply,
  mount,
  mountWith,
  pendingReturn,
  press,
  refused,
  sessionsReply,
  settle,
  storedMarker,
} from "./setup.js";

installComponents();

const REVERIFY = "reverification_required";
const B_AGENT = "Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0";

/** Queues user_b's profile: one account, one session. */
function queueUserB(): void {
  api.current.on("GET", "/me", meReply([{ provider: "github", login: "bee-login" }], "user_b"));
  api.current.on("GET", "/sessions", sessionsReply([{ id: SID_2, userAgent: B_AGENT, current: true }]));
}

const userB = (): AuthContextValue => signedInAs("user_b", SID_2);
const signedOut = (): AuthContextValue => makeContext({ isSignedIn: false }).value;

/** Asserts the profile on screen is user_b's and carries nothing of user_a's. */
function expectOnlyUserB(root: HTMLElement): void {
  expect(root.querySelector('dialog[role="alertdialog"]')).toBeNull();
  expect(root.querySelector("dialog")).toBeNull();
  expect(root.querySelector('[role="alert"]')).toBeNull();
  expect(root.textContent).not.toContain("You confirmed");
  expect(root.textContent).not.toContain("ada-lovelace");
  expect(root.textContent).not.toContain("Ada Lovelace");
  expect(root.querySelector(".evo-profile-name")?.textContent).toBe("Name of user_b");
  expect([...root.querySelectorAll(".evo-account-row .evo-row-text")].map((element) => element.textContent)).toEqual(["bee-login"]);
  expect([...root.querySelectorAll(".evo-session-row .evo-row-label")].map((element) => element.textContent)).toEqual(["Firefox on Linux"]);
}

const signOutEverywhere = (root: ParentNode): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>(".evo-section > button.evo-revoke-button");

/** The Sign out everywhere button as a new user's profile first shows it: idle, enabled, its plain name. */
function expectSignOutEverywhereIdle(root: HTMLElement): void {
  const button = signOutEverywhere(root);
  expect(button?.textContent).toBe("Sign out everywhere");
  expect(button?.getAttribute("aria-busy")).toBeNull();
  expect(button?.getAttribute("aria-disabled")).toBeNull();
}

const switches: readonly [string, (tab: Awaited<ReturnType<typeof mount>>) => Promise<void>][] = [
  [
    "through signed out",
    async (tab) => {
      await tab.setContext(signedOut());
      expect(tab.container.innerHTML).toBe("");
      queueUserB();
      await tab.setContext(userB());
    },
  ],
  [
    "directly from user_a to user_b",
    async (tab) => {
      queueUserB();
      await tab.setContext(userB());
    },
  ],
];

describe("UserProfile keeps nothing of one user for the next", () => {
  it.each(switches)("an open confirmation, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    await click(tab.container.querySelector("button.evo-delete-button"));
    expect(tab.container.querySelector('dialog[role="alertdialog"]')).not.toBeNull();
    await change(tab);
    expectOnlyUserB(tab.container);
  });

  it.each(switches)("a confirmation reopened by a return from reverification, %s", async (_name, change) => {
    locate(`/account?${pendingReturn("delete")}`);
    loadedProfile();
    const tab = await mount(UserProfile);
    expect(tab.container.textContent).toContain("You confirmed with GitHub");
    await change(tab);
    expectOnlyUserB(tab.container);
    expect(api.current.count("POST", "/account/delete")).toBe(0);
  });

  it.each(switches)("a refusal message in the confirmation, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", refused(429, "rate_limited"));
    await click(tab.container.querySelector("button.evo-delete-button"));
    await click(tab.container.querySelector("button.evo-confirm-button"));
    expect(tab.container.querySelector('[role="alert"]')).not.toBeNull();
    await change(tab);
    expectOnlyUserB(tab.container);
  });

  it.each(switches)("a failed revoke message, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/sessions/revoke", refused(503, "unavailable"));
    await click(tab.container.querySelector(".evo-session-row button.evo-revoke-button"));
    expect(tab.container.querySelector('[role="alert"]')).not.toBeNull();
    await change(tab);
    expectOnlyUserB(tab.container);
  });

  it.each(switches)("a sign out everywhere in flight, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/sessions/revoke-all");
    await click(signOutEverywhere(tab.container));
    expect(signOutEverywhere(tab.container)?.getAttribute("aria-busy")).toBe("true");
    await change(tab);
    expectOnlyUserB(tab.container);
    expectSignOutEverywhereIdle(tab.container);
    // User A's answer arriving now changes nothing on user B's profile.
    release(refused(503, "unavailable"));
    await settle();
    expectOnlyUserB(tab.container);
    expectSignOutEverywhereIdle(tab.container);
    expect(api.current.count("POST", "/sessions/revoke-all")).toBe(1);
  });

  it.each(switches)("a failed sign out everywhere message, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/sessions/revoke-all", refused(503, "unavailable"));
    await click(signOutEverywhere(tab.container));
    expect(byText(tab.container, '[role="alert"]', "Could not sign out everywhere. Try again.")).toBeDefined();
    await change(tab);
    expectOnlyUserB(tab.container);
    expectSignOutEverywhereIdle(tab.container);
  });
});

describe("UserButton keeps nothing of one user for the next", () => {
  it.each(switches)("an open menu, %s", async (_name, change) => {
    const tab = await mount(UserButton);
    await click(tab.container.querySelector("button.evo-trigger"));
    expect(tab.container.querySelector('[role="menu"]')).not.toBeNull();
    await change(tab);
    expect(tab.container.querySelector('[role="menu"]')).toBeNull();
    expect(tab.container.querySelector("dialog")).toBeNull();
    const trigger = tab.container.querySelector("button.evo-trigger");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(trigger?.getAttribute("aria-label")).toBe("Account menu for Name of user_b");
    expect(api.current.count("GET", "/me")).toBe(0);
  });

  it.each(switches)("an open profile dialog, %s", async (_name, change) => {
    loadedProfile();
    const tab = await mount(UserButton);
    await click(tab.container.querySelector("button.evo-trigger"));
    await click(byText(tab.container, '[role="menuitem"]', "Profile"));
    expect(tab.container.querySelector("dialog")).not.toBeNull();
    await change(tab);
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(tab.container.querySelector('[role="menu"]')).toBeNull();
    expect(tab.container.querySelector("button.evo-trigger")?.getAttribute("aria-label")).toBe("Account menu for Name of user_b");
    expect(api.current.count("GET", "/me")).toBe(1);
  });

  it.each(switches)("a sign-out failure message, %s", async (_name, change) => {
    const context = makeContext();
    context.signOut.mockRejectedValueOnce(new Error("signOut: the server answered 503"));
    const tab = await mount(UserButton, context.value);
    await focus(tab.container.querySelector("button.evo-trigger"));
    await press("ArrowUp");
    await press("Enter");
    await settle();
    expect(tab.container.querySelector('[role="alert"]')).not.toBeNull();
    await change(tab);
    expect(tab.container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("requests in flight across a change of user", () => {
  it.each([
    ["a 403 reverification_required", refused(403, REVERIFY)],
    ["a 200", { status: 200, body: { deleted: true } }],
    ["a refusal", refused(429, "rate_limited")],
  ] as const)("a delete answered with %s after the user changed starts no navigation and shows nothing for user_b", async (_name, reply) => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    const release = api.current.hold("POST", "/account/delete");
    await click(tab.container.querySelector("button.evo-delete-button"));
    await click(tab.container.querySelector("button.evo-confirm-button"));
    queueUserB();
    await tab.setContext(userB());
    const tokenCallsBefore = context.tokenCalls.length;
    release(reply);
    await settle();
    expect(assign).not.toHaveBeenCalled();
    expect(context.tokenCalls.length).toBe(tokenCallsBefore);
    expectOnlyUserB(tab.container);
  });

  it("a delete whose token arrives after the user changed is not sent", async () => {
    loadedProfile();
    let releaseToken!: (token: string) => void;
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    context.getToken.mockImplementationOnce(() => new Promise<string>((resolve) => (releaseToken = resolve)));
    await click(tab.container.querySelector("button.evo-delete-button"));
    await click(tab.container.querySelector("button.evo-confirm-button"));
    queueUserB();
    await tab.setContext(userB());
    releaseToken("token-late");
    await settle();
    expect(api.current.count("POST", "/account/delete")).toBe(0);
    expectOnlyUserB(tab.container);
  });

  it.each([
    ["a 200", { status: 200, body: { revoked: true } }],
    ["a refusal", refused(503, "unavailable")],
  ] as const)("a revoke answered with %s after the user changed shows nothing of user_a's list", async (_name, reply) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/sessions/revoke");
    await click(tab.container.querySelector(".evo-session-row button.evo-revoke-button"));
    queueUserB();
    await tab.setContext(userB());
    release(reply);
    await settle();
    expect(api.current.count("GET", "/sessions")).toBe(2);
    expectOnlyUserB(tab.container);
  });
});

describe("markers seen while signed out or under another user", () => {
  it("while signed out: removed with the rest of the address kept, and nothing opens after a later sign-in", async () => {
    locate("/account?tab=a&evo_reverified=delete&evo_profile=menu&x=%20y#top");
    history.replaceState({ app: 1 }, "", currentPath());
    const tab = await mountWith(signedOut(), () => createElement("div", null, createElement(UserButton), createElement("main", null, createElement(UserProfile))));
    expect(currentPath()).toBe("/account?tab=a&x=%20y#top");
    expect(history.state).toEqual({ app: 1 });
    api.current.on("GET", "/me", meReply());
    api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: B_AGENT, current: true }]));
    await tab.setContext(makeContext().value);
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(api.current.count("POST", "/account/delete")).toBe(0);
    expect(api.current.count("GET", "/me")).toBe(1);
  });

  it("while loading the markers wait; once the tab is known to be signed out they are removed", async () => {
    locate("/account?evo_reverified=delete");
    const tab = await mount(UserProfile, makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(currentPath()).toBe("/account?evo_reverified=delete");
    await tab.setContext(signedOut());
    expect(currentPath()).toBe("/account");
  });

  it("markers left by the first user open nothing for the next user", async () => {
    locate("/account?evo_reverified=delete&evo_profile=menu");
    loadedProfile();
    const tab = await mount(UserProfile);
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(currentPath()).toBe("/account?evo_reverified=delete&evo_profile=menu");
    queueUserB();
    await tab.setContext(userB());
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(api.current.count("POST", "/account/delete")).toBe(0);
  });
});

describe("the reverification provider must be in the public config", () => {
  async function firstConfirm(accounts: readonly { provider: string; login: string }[]): Promise<HTMLElement> {
    locate("/account");
    api.current.on("GET", "/me", meReply(accounts));
    api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: B_AGENT, current: true }]));
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await click(tab.container.querySelector("button.evo-delete-button"));
    await click(tab.container.querySelector("button.evo-confirm-button"));
    return tab.container;
  }

  it("one account under a provider the config does not list: no navigation, the cannot-delete message", async () => {
    const root = await firstConfirm([{ provider: "gitlab", login: "ada" }]);
    expect(assign).not.toHaveBeenCalled();
    expect(byText(root, '[role="alert"]', "Your account can't be deleted from this page.")).toBeDefined();
  });

  it("the first account not configured and the second configured: the second is used", async () => {
    await firstConfirm([
      { provider: "gitlab", login: "ada" },
      { provider: "github", login: "ada-lovelace" },
    ]);
    expect(assign.mock.calls).toEqual([[`/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(`/account?${storedMarker()}`)}`]]);
  });

  it.each(["..", "GitHub", "github ", ""])("a provider id of %j is not configured: no navigation", async (provider) => {
    const root = await firstConfirm([{ provider, login: "ada" }]);
    expect(assign).not.toHaveBeenCalled();
    expect(byText(root, '[role="alert"]', "Your account can't be deleted from this page.")).toBeDefined();
  });

  it("reverifyProvider matches ids exactly and in account order", () => {
    expect(reverifyProvider([{ provider: "GitHub" }, { provider: "github" }], CONFIG)).toBe("github");
    expect(reverifyProvider([{ provider: ".." }], CONFIG)).toBeNull();
    expect(reverifyProvider(undefined, CONFIG)).toBeNull();
    expect(reverifyProvider([], CONFIG)).toBeNull();
  });

  it("the URL builder refuses an id the config does not list", () => {
    for (const provider of ["gitlab", "..", "GITHUB", "github/../x", ""]) expect(reverifyUrl(CONFIG, provider, "/a?evo_reverified=delete"), provider).toBeNull();
    expect(reverifyUrl(CONFIG, "github", "/a")).toBe("/api/auth/github/start?intent=reverify&redirect=%2Fa");
  });
});

describe("busy state", () => {
  it("Confirm is aria-busy and named Deleting… while the delete is in flight, and not after", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/account/delete");
    await click(tab.container.querySelector("button.evo-delete-button"));
    const confirm = tab.container.querySelector("button.evo-confirm-button") as HTMLButtonElement;
    await click(confirm);
    expect(confirm.getAttribute("aria-busy")).toBe("true");
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(confirm.getAttribute("aria-label")).toBeNull();
    expect(confirm.textContent).toBe("Deleting…");
    await click(confirm);
    expect(api.current.count("POST", "/account/delete")).toBe(1);
    release(refused(503, "unavailable"));
    await settle();
    expect(confirm.getAttribute("aria-busy")).toBeNull();
    expect(confirm.getAttribute("aria-disabled")).toBeNull();
    expect(confirm.textContent).toBe("Delete my account");
  });

  it("Revoke is aria-busy, shows Revoking… and has the busy text in its name while in flight, and not after", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/sessions/revoke");
    const revoke = tab.container.querySelector(".evo-session-row button.evo-revoke-button") as HTMLButtonElement;
    await click(revoke);
    expect(revoke.getAttribute("aria-busy")).toBe("true");
    expect(revoke.getAttribute("aria-disabled")).toBe("true");
    expect(revoke.textContent).toBe("Revoking…");
    expect(revoke.getAttribute("aria-label")).toBe("Revoking the session on Safari on iOS…");
    await click(revoke);
    expect(api.current.count("POST", "/sessions/revoke")).toBe(1);
    release(refused(503, "unavailable"));
    await settle();
    expect(revoke.getAttribute("aria-busy")).toBeNull();
    expect(revoke.getAttribute("aria-disabled")).toBeNull();
    expect(revoke.textContent).toBe("Revoke");
    expect(revoke.getAttribute("aria-label")).toBe("Revoke the session on Safari on iOS");
  });
});

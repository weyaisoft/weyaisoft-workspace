// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0027 REQ-0028 REQ-0044 REQ-0067 ARC-0018 TST-0078
// TST-0078, UserProfile's Sign out everywhere button: shown whenever the user is signed in, truncated list or not; busy
// while its request is in flight; signed out on 200 through the real provider; an error line on a refusal with the tab
// still signed in; disabled while another revoke of the profile is in flight; and its strings overridable.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { UserProfile } from "../../src/components/index.js";
import { makeToken, signedIn } from "../provider/fakes.js";
import { mountProvided } from "../hooks/harness.js";
import { THREE_SESSIONS, api, byText, focus, installComponents, loadedProfile, makeContext, mount, press, refused, settle, tabOrder } from "./setup.js";

installComponents();

const everywhere = (root: ParentNode): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>(".evo-section > button.evo-revoke-button");
const sessionRevokes = (root: ParentNode): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>(".evo-session-row button.evo-revoke-button")];
const alerts = (root: ParentNode): string[] => [...root.querySelectorAll('[role="alert"]')].map((element) => element.textContent ?? "");

describe("TST-0078: the Sign out everywhere button", () => {
  it("shows with a short list that is not truncated, as a compact text control in the sessions section", async () => {
    loadedProfile(THREE_SESSIONS, false);
    const tab = await mount(UserProfile);
    const button = everywhere(tab.container);
    expect(button?.textContent).toBe("Sign out everywhere");
    expect(button?.type).toBe("button");
    expect(button?.className).toBe("evo-revoke-button");
    expect(button?.getAttribute("aria-busy")).toBeNull();
    expect(button?.getAttribute("aria-disabled")).toBeNull();
    expect(button?.parentElement?.querySelector(".evo-section-title")?.textContent).toBe("Sessions");
    expect(tab.container.textContent).not.toContain("Showing your 100 most recent sessions");
  });

  it("shows with a truncated list, after the notice", async () => {
    loadedProfile(THREE_SESSIONS, true);
    const tab = await mount(UserProfile);
    const notice = byText(tab.container, ".evo-notice", "Showing your 100 most recent sessions");
    const button = everywhere(tab.container) as HTMLButtonElement;
    expect(button.textContent).toBe("Sign out everywhere");
    expect(notice.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows while the session list is still loading", async () => {
    api.current.on("GET", "/me", { status: 200, body: { user: { id: "user_a", displayName: "Ada", avatarUrl: null, publicMetadata: {}, createdAt: 0 }, accounts: [], session: { id: "x", expiresAt: 1 } } });
    api.current.hold("GET", "/sessions");
    const tab = await mount(UserProfile);
    expect(everywhere(tab.container)?.textContent).toBe("Sign out everywhere");
  });

  it("is reached by Tab after the revoke controls and before delete account", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    // The copy control of the user's own id, in the header, comes first.
    const order = tabOrder(tab.container);
    expect(order[0]?.getAttribute("aria-label")).toBe("Copy user id");
    // The Name section (REQ-0177) comes before the sessions, with its one Change control.
    expect(order.slice(1).map((element) => element.textContent)).toEqual(["Change", "Revoke", "Revoke", "Sign out everywhere", "Delete account"]);
  });

  it("while its request is in flight it carries aria-busy and its busy name, and a second press sends nothing", async () => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    const release = api.current.hold("POST", "/sessions/revoke-all");
    const button = everywhere(tab.container) as HTMLButtonElement;
    await focus(button);
    await press("Enter");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.textContent).toBe("Signing out everywhere…");
    await press("Enter");
    await press(" ");
    expect(api.current.count("POST", "/sessions/revoke-all")).toBe(1);
    expect(api.current.calls.find((call) => call.path === "/sessions/revoke-all")?.authorization).toMatch(/^Bearer token-\d+$/);
    release(refused(503, "unavailable"));
    await settle();
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.textContent).toBe("Sign out everywhere");
  });

  it.each([
    ["429", refused(429, "rate_limited")],
    ["503", refused(503, "unavailable")],
  ])("on %s the error line shows and the tab stays signed in", async (_status, reply) => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    api.current.on("POST", "/sessions/revoke-all", reply);
    await focus(everywhere(tab.container));
    await press("Enter");
    expect(alerts(tab.container)).toEqual(["Could not sign out everywhere. Try again."]);
    expect(context.tokenCalls).not.toContainEqual({ force: true });
    expect(context.signOut).not.toHaveBeenCalled();
    expect(tab.container.querySelector(".evo-profile-name")?.textContent).toBe("Ada Lovelace");
    expect(sessionRevokes(tab.container)).toHaveLength(2);
  });

  it("a new press clears the error line until its own answer arrives", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/sessions/revoke-all", refused(503, "unavailable"));
    await focus(everywhere(tab.container));
    await press("Enter");
    expect(alerts(tab.container)).toHaveLength(1);
    const release = api.current.hold("POST", "/sessions/revoke-all");
    await press("Enter");
    expect(alerts(tab.container)).toEqual([]);
    release(refused(429, "rate_limited"));
    await settle();
    expect(alerts(tab.container)).toEqual(["Could not sign out everywhere. Try again."]);
  });

  it("on 200 it forces a token refresh, so the tab ends signed out", async () => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    api.current.on("POST", "/sessions/revoke-all", { status: 200, body: { revoked: true } });
    await focus(everywhere(tab.container));
    await press("Enter");
    expect(context.tokenCalls.at(-1)).toEqual({ force: true });
    expect(alerts(tab.container)).toEqual([]);
  });

  it("with the real provider, on 200 the tab ends signed out and the profile goes", async () => {
    loadedProfile();
    const tab = await mountProvided(() => createElement(UserProfile), { initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(everywhere(tab.container)).not.toBeNull();
    api.current.on("POST", "/sessions/revoke-all", { status: 200, body: { revoked: true } });
    api.current.on("POST", "/token", refused(401, "session_ended"));
    await focus(everywhere(tab.container));
    await press("Enter");
    await settle();
    expect(api.current.calls.map((call) => `${call.method} ${call.path}`).slice(-2)).toEqual(["POST /sessions/revoke-all", "POST /token"]);
    expect(tab.container.innerHTML).toBe("");
  });

  it("with the real provider, stays busy until the forced refresh has settled, then the profile goes", async () => {
    loadedProfile();
    const tab = await mountProvided(() => createElement(UserProfile), { initialState: signedIn(makeToken({ ttl: 300 })) });
    api.current.on("POST", "/sessions/revoke-all", { status: 200, body: { revoked: true } });
    const refresh = api.current.hold("POST", "/token");
    const button = everywhere(tab.container) as HTMLButtonElement;
    await focus(button);
    await press("Enter");
    await settle();
    expect(api.current.count("POST", "/sessions/revoke-all")).toBe(1);
    expect(api.current.count("POST", "/token")).toBe(1);
    expect(button.isConnected).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.textContent).toBe("Signing out everywhere…");

    refresh(refused(401, "session_ended"));
    await settle();
    expect(api.current.count("POST", "/token")).toBe(1);
    expect(tab.container.innerHTML).toBe("");
  });

  it("is disabled while a session's revoke is in flight, and pressing it then sends nothing", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/sessions/revoke");
    await focus(sessionRevokes(tab.container)[0] as HTMLButtonElement);
    await press("Enter");
    const button = everywhere(tab.container) as HTMLButtonElement;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBeNull();
    await focus(button);
    await press("Enter");
    expect(api.current.count("POST", "/sessions/revoke-all")).toBe(0);
    release(refused(503, "unavailable"));
    await settle();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("a partial localization overrides the new strings and the truncation notice, and nothing else", async () => {
    const localization = {
      signOutEverywhere: "Überall abmelden",
      signingOutEverywhere: "Wird überall abgemeldet…",
      signOutEverywhereFailed: "Abmelden fehlgeschlagen.",
      sessionsTruncated: "Ihre 100 neuesten Sitzungen",
    };
    loadedProfile(THREE_SESSIONS, true);
    const tab = await mount(UserProfile, makeContext({ localization }).value);
    const button = everywhere(tab.container) as HTMLButtonElement;
    expect(button.textContent).toBe("Überall abmelden");
    expect(byText(tab.container, ".evo-notice", "Ihre 100 neuesten Sitzungen")).toBeDefined();
    expect(tab.container.textContent).toContain("Linked accounts");
    const release = api.current.hold("POST", "/sessions/revoke-all");
    await focus(button);
    await press("Enter");
    expect(button.textContent).toBe("Wird überall abgemeldet…");
    release(refused(503, "unavailable"));
    await settle();
    expect(alerts(tab.container)).toEqual(["Abmelden fehlgeschlagen."]);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, deleting the account with reverification (REQ-0028): no delete is sent without a click on this page load,
// and an address alone never does more than open the confirmation. A first confirm answered 403 goes to the reverify
// start with the exact URL, its marker carrying the nonce of the pending delete stored for this tab; the return that
// matches it reopens the confirmation, removes the markers and sends nothing; the second
// confirm sends the delete; a second 403 shows a control and never navigates by itself; evo_profile=menu routes the
// return to UserButton and its absence to a UserProfile on the page; a location the redirect rule refuses navigates
// nowhere; other refusals leave the dialog open with a message.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { UserButton, UserProfile } from "../../src/components/index.js";
import { readMarkers, returnPathWith, reverifyUrl } from "../../src/components/reverify.js";
import { advance } from "../provider/fakes.js";
import {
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
  maybeByText,
  meReply,
  modalDialogs,
  mount,
  mountWith,
  pendingReturn,
  press,
  refused,
  sessionsReply,
  settle,
  storedMarker,
  THREE_SESSIONS,
} from "./setup.js";

installComponents();

const REVERIFY = "reverification_required";
const startUrl = (redirect: string): string => `/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(redirect)}`;
const confirmDialog = (root: ParentNode): HTMLDialogElement | null => root.querySelector('dialog[role="alertdialog"]');
const confirmButton = (root: ParentNode): HTMLButtonElement => root.querySelector<HTMLButtonElement>("button.evo-confirm-button") as HTMLButtonElement;
const deletes = (): number => api.current.count("POST", "/account/delete");

async function openConfirmByKeys(root: ParentNode): Promise<HTMLDialogElement> {
  await focus(root.querySelector("button.evo-delete-button"));
  await press("Enter");
  return confirmDialog(root) as HTMLDialogElement;
}

async function confirmByKeys(root: ParentNode): Promise<void> {
  await focus(confirmButton(root));
  await press("Enter");
}

describe("the confirmation dialog", () => {
  it("Delete account opens a modal alert dialog with focus on Cancel; nothing is sent", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const dialog = await openConfirmByKeys(tab.container);
    expect(modalDialogs).toEqual([dialog]);
    expect(dialog.querySelector("h2")?.textContent).toBe("Delete your account?");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(confirmButton(tab.container).textContent).toBe("Delete my account");
    expect(deletes()).toBe(0);
  });

  it("Tab and Shift+Tab stay inside, Escape closes, focus returns to Delete account", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const opener = tab.container.querySelector("button.evo-delete-button");
    const dialog = await openConfirmByKeys(tab.container);
    const inside = [...dialog.querySelectorAll("button")];
    for (let i = 0; i < inside.length * 2; i++) {
      await press("Tab", { shiftKey: i % 3 === 0 });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await press("Escape");
    expect(confirmDialog(tab.container)).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(deletes()).toBe(0);
  });

  it("Cancel by Space closes and focus returns to Delete account", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    await openConfirmByKeys(tab.container);
    await press(" ");
    expect(confirmDialog(tab.container)).toBeNull();
    expect(document.activeElement).toBe(tab.container.querySelector("button.evo-delete-button"));
  });

  it("inside UserButton's dialog, Escape closes only the confirmation and focus returns to Delete account in the profile", async () => {
    loadedProfile();
    const tab = await mount(UserButton);
    await focus(tab.container.querySelector("button.evo-trigger"));
    await press("Enter");
    await press("Enter");
    const profileDialog = tab.container.querySelector("dialog") as HTMLDialogElement;
    await openConfirmByKeys(profileDialog);
    expect(tab.container.querySelectorAll("dialog")).toHaveLength(2);
    await press("Escape");
    expect(tab.container.querySelectorAll("dialog")).toHaveLength(1);
    expect(document.activeElement).toBe(profileDialog.querySelector("button.evo-delete-button"));
  });
});

describe("the first confirm", () => {
  it("sends POST /account/delete with the bearer token; 200 forces a token refresh, then goes to afterSignOutUrl", async () => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    api.current.on("POST", "/account/delete", { status: 200, body: { deleted: true } });
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(deletes()).toBe(1);
    const call = api.current.calls.find((entry) => entry.path === "/account/delete");
    expect(call?.authorization).toMatch(/^Bearer token-\d+$/);
    expect(context.tokenCalls.at(-1)).toEqual({ force: true });
    expect(assign.mock.calls).toEqual([["/goodbye"]]);
  });

  it("200 sets signingOut through the provider before the forced refresh signs the tab out; a refusal never sets it (review 19 section 16 R3)", async () => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    api.current.on("POST", "/account/delete", refused(500, "internal"), { status: 200, body: { deleted: true } });
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(byText(tab.container, '[role="alert"]', "Could not delete the account. Try again.")).toBeDefined();
    expect(context.markSigningOut).not.toHaveBeenCalled();
    await confirmByKeys(tab.container);
    expect(deletes()).toBe(2);
    expect(context.markSigningOut).toHaveBeenCalledTimes(1);
    const forced = context.getToken.mock.calls.findIndex(([options]) => options?.force === true);
    expect(forced).toBeGreaterThanOrEqual(0);
    expect(context.markSigningOut.mock.invocationCallOrder[0]).toBeLessThan(context.getToken.mock.invocationCallOrder[forced] as number);
    expect(assign.mock.calls).toEqual([["/goodbye"]]);
  });

  it("answered 403 reverification_required, navigates to the reverify start with this page and the marker, no fragment", async () => {
    locate("/account?tab=security#danger");
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(assign.mock.calls).toEqual([[startUrl(`/account?tab=security&${storedMarker()}`)]]);
  });

  it("from UserButton's dialog, the redirect also carries evo_profile=menu", async () => {
    locate("/dashboard");
    loadedProfile();
    const tab = await mount(UserButton);
    await click(tab.container.querySelector("button.evo-trigger"));
    await click(byText(tab.container, '[role="menuitem"]', "Profile"));
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await openConfirmByKeys(tab.container.querySelector("dialog") as HTMLDialogElement);
    await confirmByKeys(tab.container);
    expect(assign.mock.calls).toEqual([[startUrl(`/dashboard?${storedMarker()}&evo_profile=menu`)]]);
  });

  it("markers already in the address are replaced, not repeated", () => {
    expect(returnPathWith("/a", "?evo_reverified=old&x=1&evo_profile=other", "profile-n", false)).toBe("/a?x=1&evo_reverified=profile-n");
    expect(returnPathWith("/a", "?evo%5Freverified=delete", "profile-n", true)).toBe("/a?evo_reverified=profile-n&evo_profile=menu");
    expect(reverifyUrl({ basePath: "/api/auth", providers: [{ id: "git hub", label: "Git hub" }] }, "git hub", "/a?b=1")).toBe(
      "/api/auth/git%20hub/start?intent=reverify&redirect=%2Fa%3Fb%3D1",
    );
  });

  it.each([
    ["a path longer than the rule allows", `/${"a".repeat(2_100)}`],
    ["a backslash in the query", "/account?q=a\\b"],
  ])("a location the redirect rule refuses (%s) navigates nowhere and says why", async (_name, path) => {
    locate(path);
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(assign).not.toHaveBeenCalled();
    expect(byText(tab.container, '[role="alert"]', "Your account can't be deleted from this page.")).toBeDefined();
    expect(confirmDialog(tab.container)).not.toBeNull();
  });

  it.each([
    ["rate limited", refused(429, "rate_limited")],
    ["a 403 for another reason", refused(403, "origin_refused")],
    ["a server error", refused(503, "unavailable")],
    ["a network failure", "network-error" as const],
  ])("%s: a short message, the dialog stays open, no navigation", async (_name, reply) => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", reply);
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(byText(tab.container, '[role="alert"]', "Could not delete the account. Try again.")).toBeDefined();
    expect(confirmDialog(tab.container)).not.toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("401 after the one forced retry: a short message and the dialog stays open", async () => {
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    api.current.on("POST", "/account/delete", refused(401, "unauthenticated"), refused(401, "session_ended"));
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(deletes()).toBe(2);
    expect(context.tokenCalls.at(-1)).toEqual({ force: true });
    expect(byText(tab.container, '[role="alert"]', "Could not delete the account. Try again.")).toBeDefined();
    expect(assign).not.toHaveBeenCalled();
  });

  it("a second press while the delete is in flight sends nothing more", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/account/delete");
    await openConfirmByKeys(tab.container);
    await confirmByKeys(tab.container);
    expect(confirmButton(tab.container).getAttribute("aria-disabled")).toBe("true");
    expect(confirmButton(tab.container).textContent).toBe("Deleting…");
    await press("Enter");
    expect(deletes()).toBe(1);
    release(refused(503, "unavailable"));
    await settle();
    expect(confirmButton(tab.container).getAttribute("aria-disabled")).toBeNull();
  });
});

describe("back from reverification", () => {
  it("on a page: the confirmation opens, the markers leave the address bar, the rest stays, and nothing is sent", async () => {
    locate(`/account?tab=security&${pendingReturn("delete")}&x=%20y#danger`);
    history.replaceState({ app: 1 }, "", currentPath());
    loadedProfile();
    const tab = await mount(UserProfile);
    const dialog = confirmDialog(tab.container);
    expect(dialog).not.toBeNull();
    expect(currentPath()).toBe("/account?tab=security&x=%20y#danger");
    expect(history.state).toEqual({ app: 1 });
    expect(byText(dialog as HTMLElement, ".evo-notice", "You confirmed with GitHub. Confirm once more to delete your account.")).toBeDefined();
    expect(document.activeElement?.textContent).toBe("Cancel");
    await advance(60_000);
    expect(deletes()).toBe(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it("the second confirm sends the delete", async () => {
    locate(`/account?${pendingReturn("delete")}`);
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", { status: 200, body: { deleted: true } });
    await confirmByKeys(tab.container);
    expect(deletes()).toBe(1);
    expect(assign.mock.calls).toEqual([["/goodbye"]]);
  });

  it("a second 403 shows a control to start again and does not navigate by itself; the control does, on a click", async () => {
    locate(`/account?${pendingReturn("delete")}`);
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await confirmByKeys(tab.container);
    await advance(60_000);
    expect(assign).not.toHaveBeenCalled();
    const line = tab.container.querySelector('[role="alert"]') as HTMLElement;
    expect(line.firstChild?.textContent).toBe("GitHub needs to confirm it's you again.");
    const again = line.querySelector("button.evo-reverify-button") as HTMLButtonElement;
    expect(again.textContent).toBe("Continue with GitHub");
    await focus(again);
    await press("Enter");
    expect(assign.mock.calls).toEqual([[startUrl(`/account?${storedMarker()}`)]]);
  });

  it("the markers alone never send a delete, through re-renders and identity updates", async () => {
    locate(`/account?${pendingReturn("delete")}`);
    loadedProfile();
    const context = makeContext();
    const tab = await mount(UserProfile, context.value);
    await tab.setContext({ ...context.value });
    await advance(600_000);
    expect(deletes()).toBe(0);
    expect(api.current.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("the markers while signed out are removed, the rest of the address kept, and nothing is asked for", async () => {
    locate(`/account?tab=a&${pendingReturn("delete")}#top`);
    const tab = await mount(UserProfile, makeContext({ isSignedIn: false }).value);
    expect(tab.container.innerHTML).toBe("");
    expect(currentPath()).toBe("/account?tab=a#top");
    expect(api.current.calls).toEqual([]);
  });

  it("another evo_reverified value does nothing", async () => {
    locate("/account?evo_reverified=other");
    loadedProfile();
    const tab = await mount(UserProfile);
    expect(confirmDialog(tab.container)).toBeNull();
    expect(currentPath()).toBe("/account?evo_reverified=other");
  });

  it("evo_profile=menu routes the return to UserButton, not to a UserProfile on the page", async () => {
    locate(`/home?${pendingReturn("delete")}&evo_profile=menu`);
    api.current.on("GET", "/me", meReply(), meReply());
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS), sessionsReply(THREE_SESSIONS));
    const tab = await mountWith(makeContext().value, () => createElement("div", null, createElement(UserButton), createElement("main", null, createElement(UserProfile))));
    const pageProfile = tab.container.querySelector("main") as HTMLElement;
    const buttonDialog = tab.container.querySelector(".evo-user-button > dialog") as HTMLDialogElement;
    expect(buttonDialog).not.toBeNull();
    expect(confirmDialog(buttonDialog)).not.toBeNull();
    expect(confirmDialog(pageProfile)).toBeNull();
    expect(currentPath()).toBe("/home");
    expect(deletes()).toBe(0);
  });

  it("without evo_profile the return goes to the UserProfile on the page and UserButton stays closed", async () => {
    locate(`/home?${pendingReturn("delete")}`);
    loadedProfile();
    const tab = await mountWith(makeContext().value, () => createElement("div", null, createElement(UserButton), createElement("main", null, createElement(UserProfile))));
    expect(tab.container.querySelector(".evo-user-button > dialog")).toBeNull();
    expect(confirmDialog(tab.container.querySelector("main") as HTMLElement)).not.toBeNull();
    expect(currentPath()).toBe("/home");
    expect(deletes()).toBe(0);
  });

  it("UserButton opens its dialog only with both markers", async () => {
    locate("/home?evo_profile=menu");
    const tab = await mount(UserButton);
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(currentPath()).toBe("/home?evo_profile=menu");
  });

  it("in UserButton's dialog: the second confirm sends the delete, a second 403 keeps evo_profile=menu on the control", async () => {
    locate(`/home?${pendingReturn("delete")}&evo_profile=menu`);
    loadedProfile();
    const tab = await mount(UserButton);
    api.current.on("POST", "/account/delete", refused(403, REVERIFY));
    await confirmByKeys(tab.container);
    expect(deletes()).toBe(1);
    expect(assign).not.toHaveBeenCalled();
    await click(tab.container.querySelector("button.evo-reverify-button"));
    expect(assign.mock.calls).toEqual([[startUrl(`/home?${storedMarker()}&evo_profile=menu`)]]);
  });

  it("closing the reopened confirmation sends nothing; Delete account later needs its own confirm", async () => {
    locate(`/account?${pendingReturn("delete")}`);
    loadedProfile();
    const tab = await mount(UserProfile);
    await press("Escape");
    expect(confirmDialog(tab.container)).toBeNull();
    expect(deletes()).toBe(0);
    await openConfirmByKeys(tab.container);
    expect(maybeByText(tab.container, '[role="alert"]', "Could not delete the account. Try again.")).toBeUndefined();
    expect(deletes()).toBe(0);
  });

  it("readMarkers reads the markers as URLSearchParams does and keeps other parameters as written", () => {
    const none = { connect: null, linked: null };
    expect(readMarkers("?a=1&evo_reverified=delete&b=%20&evo_profile=menu&evo_reverified=x")).toEqual({ reverified: "delete", profile: "menu", ...none, rest: "?a=1&b=%20" });
    expect(readMarkers("")).toEqual({ reverified: null, profile: null, ...none, rest: "" });
    expect(readMarkers("?evo_reverified")).toEqual({ reverified: "", profile: null, ...none, rest: "" });
    expect(readMarkers("?x=%E0%A4%A&evo_reverified=delete")).toEqual({ reverified: "delete", profile: null, ...none, rest: "?x=%E0%A4%A" });
    expect(readMarkers("?evo_connect=gitlab&a=1&evo_linked=1")).toEqual({ reverified: null, profile: null, connect: "gitlab", linked: "1", rest: "?a=1" });
  });
});

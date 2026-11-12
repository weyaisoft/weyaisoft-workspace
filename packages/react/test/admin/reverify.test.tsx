// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0028 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091, ban, unban and delete through UserProfile's reverification flow (REQ-0028, REQ-0091): a confirm answered
// 403 reverification_required sends the browser to the provider start with intent reverify and a relative redirect
// back to the page naming the action and the user; back on the page the confirmation for that action and user opens,
// the marker leaves the address, and nothing is sent until confirm is clicked again. A second 403 shows a control and
// never navigates by itself. A marker opens nothing for yourself, another admin, a state the action does not fit, a
// signed-out page, or UserProfile.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { UserProfile } from "../../src/components/index.js";
import { assign, click, currentPath, locate, makeContext, mountWith } from "../components/setup.js";
import {
  $,
  $$,
  ADA,
  DONE,
  KJ,
  ME,
  NOW,
  SID_1,
  SID_2,
  adaDetail,
  button,
  detail,
  installAdmin,
  meReply,
  mountPanel,
  openPanel,
  refused,
  routes,
  sessions,
  usersPage,
  ADA_ENTRY,
} from "./fixtures.js";

installAdmin();

const REVERIFY = refused(403, "reverification_required");
const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");

const marker = (action: string, userId: string): string => `evo_reverified=${encodeURIComponent(`admin-${action}:${userId}`)}`;

/** Ada's detail as each action needs her: banned for unban. */
const adaFor = (action: "ban" | "unban" | "delete"): ReturnType<typeof adaDetail> => adaDetail(action === "unban" ? { bannedAt: NOW - 60_000 } : {});

const CASES = [
  { action: "ban", open: "Ban", confirm: "Ban user", title: "Ban Ada Lovelace?", returned: "You confirmed with GitHub. Confirm once more to ban Ada Lovelace.", toast: "Ada Lovelace is banned" },
  { action: "unban", open: "Unban", confirm: "Unban user", title: "Unban Ada Lovelace?", returned: "You confirmed with GitHub. Confirm once more to unban Ada Lovelace.", toast: "Ada Lovelace is unbanned" },
  { action: "delete", open: "Delete user", confirm: "Delete user", title: "Delete Ada Lovelace?", returned: "You confirmed with GitHub. Confirm once more to delete Ada Lovelace.", toast: "Ada Lovelace was deleted" },
] as const;

/** Mounts the panel at /admin with a return marker, Ada's page loading for it. */
async function returnTo(action: "ban" | "unban" | "delete", userId = ADA, query = "?tab=x"): Promise<HTMLElement> {
  locate(`/admin${query}&${marker(action, userId)}`);
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/user", userId === ADA ? adaFor(action) : detail(userId, "Katherine Johnson", [{ provider: "harbor", login: "kjohnson", linkedAt: NOW }], { isAdmin: true }));
  routes.current.on("GET", "/admin/user/sessions", sessions([SID_1, SID_2]));
  const tab = await mountPanel();
  return tab.container;
}

describe.each(CASES)("$action through reverification", ({ action, open, confirm, title, returned, toast }) => {
  it("a first confirm answered 403 goes to the provider start with intent reverify and a relative redirect naming the action and user", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/user", adaFor(action));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
    await click(button(tab.container, open));
    expect(text(dialog()?.querySelector("h2"))).toBe(title);
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", `/admin/user/${action}`, REVERIFY);
    await click(button(dialog() as HTMLElement, confirm));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([[`/admin/user/${action}`, { userId: ADA }]]);
    const back = `/admin?${marker(action, ADA)}`;
    expect(assign.mock.calls).toEqual([[`/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(back)}`]]);
  });

  it("back on the page the confirmation for that action and user opens, the marker leaves the address, and nothing is sent until confirm is clicked", async () => {
    const root = await returnTo(action);
    expect(currentPath()).toBe("/admin?tab=x");
    expect(text(dialog()?.querySelector("h2"))).toBe(title);
    expect(text(dialog()?.querySelector(".evo-admin-banner"))).toBe(returned);
    expect(text(dialog()?.querySelector(".evo-admin-dialog-user"))).toContain(ADA);
    // No list request and no write: only the user's page loaded.
    expect(routes.current.to("GET", "/admin/users")).toEqual([]);
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", `/admin/user/${action}`, DONE);
    if (action === "delete") routes.current.on("GET", "/admin/users", usersPage([]));
    else {
      routes.current.on("GET", "/admin/user", adaFor(action === "ban" ? "unban" : "ban"));
      routes.current.on("GET", "/admin/user/sessions", sessions([]));
    }
    await click(button(dialog() as HTMLElement, confirm));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([[`/admin/user/${action}`, { userId: ADA }]]);
    expect(dialog()).toBeNull();
    expect(text($(root, "[data-evo-toast-region]"))).toBe(toast);
    expect(assign).not.toHaveBeenCalled();
  });

  it("an address alone sends nothing: cancelling the reopened confirmation leaves the user as they were", async () => {
    const root = await returnTo(action);
    await click(button(dialog() as HTMLElement, "Cancel"));
    expect(dialog()).toBeNull();
    expect(routes.current.posts()).toEqual([]);
    expect(text($(root, ".evo-admin-user-name"))).toContain("Ada Lovelace");
  });

  it("a second 403 after the return shows a control to confirm again and never navigates by itself", async () => {
    await returnTo(action);
    routes.current.on("POST", `/admin/user/${action}`, REVERIFY);
    await click(button(dialog() as HTMLElement, confirm));
    expect(assign).not.toHaveBeenCalled();
    const line = $(dialog() as HTMLElement, "[role=alert]");
    expect(text(line)).toBe("GitHub needs to confirm it's you again. Continue with GitHub");
    await click(button(line, "Continue with GitHub"));
    expect(assign).toHaveBeenCalledTimes(1);
  });
});

describe("markers that open nothing", () => {
  it("for another admin: no confirmation and no write control", async () => {
    const root = await returnTo("ban", KJ);
    expect(dialog()).toBeNull();
    expect(text($(root, ".evo-admin-lock-line"))).toBe("Admins can't be banned, deleted or signed out here.");
    expect(currentPath()).toBe("/admin?tab=x");
  });

  it("for a ban of a user already banned", async () => {
    locate(`/admin?${marker("ban", ADA)}`);
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/user", adaFor("unban"));
    routes.current.on("GET", "/admin/user/sessions", sessions([]));
    const tab = await mountPanel();
    expect(dialog()).toBeNull();
    expect(text($(tab.container, ".evo-admin-banner"))).toContain("Ada Lovelace is banned");
  });

  it("for a value that is not the panel's: the list loads and the marker stays for whoever owns it", async () => {
    locate("/admin?evo_reverified=delete");
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    await mountPanel();
    expect(dialog()).toBeNull();
    expect(currentPath()).toBe("/admin?evo_reverified=delete");
  });

  it("while signed out: the marker is removed and nothing opens or is sent", async () => {
    locate(`/admin?${marker("delete", ADA)}`);
    await mountPanel({}, makeContext({ isSignedIn: false }).value);
    expect(currentPath()).toBe("/admin");
    expect(dialog()).toBeNull();
    expect(routes.current.calls).toEqual([]);
  });

  it("UserProfile on the same page ignores the panel's delete marker", async () => {
    locate(`/admin?${marker("delete", ME)}`);
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/sessions", { status: 200, body: { sessions: [], truncated: false } });
    await mountWith(makeContext().value, () => createElement(UserProfile));
    expect(dialog()).toBeNull();
    expect(routes.current.posts()).toEqual([]);
  });
});

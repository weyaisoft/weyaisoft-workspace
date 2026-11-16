// TST-0222, the React part (review 18 section 7, section 12 point 9, section 16 S1 to S3; ARC-0141): the admin page's
// usernames. While publicConfig's usernames is on, the subtitle and the search's footer name usernames, the list has a
// Username column between User and Providers ("—" for none) and the login alone under the display name, and the search
// offers Username and sends searchBy=username; the user page has a Username row with Clear, whose dialog reads "Clear
// the username {username}?", the name kept on one line, with
// "They can choose a new one from their account page.", Clear and Cancel, posts POST /admin/user/username with
// { userId }, and asks for a recent confirmation as ban does. No Clear for a user with no name, on another admin, or
// while usernames are off. Every string comes from the admin localization.

import { describe, expect, it } from "vitest";

import { assign, click, locate } from "../components/setup.js";
import { $, $$, ADA, ADA_ENTRY, ADMIN_CONFIG, KJ, KJ_ENTRY, ME, NOW, SID_1, adaDetail, adminContext, button, detail, installAdmin, meReply, mountPanel, ok, refused, routes, searchPage, sessions, usersPage } from "./fixtures.js";
import { PENDING_KEY } from "../../src/admin/user.js";

installAdmin();

const ON = { ...ADMIN_CONFIG, usernames: true };
const OFF = { ...ADMIN_CONFIG, usernames: false };
const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const NONCE = "Zq3xN0_aYb-7c8D9e1F2gH";

/** A detail reply with the user's username set as given (null for none). */
function named(reply: ReturnType<typeof adaDetail>, username: string | null): ReturnType<typeof adaDetail> {
  const body = (reply as { body: { user: Record<string, unknown> } }).body;
  return { ...(reply as { status: number }), body: { ...body, user: { ...body.user, username } } };
}

async function openList(config = ON, entries = [{ ...ADA_ENTRY, username: "ada.l" }, { ...KJ_ENTRY, username: null }]): Promise<HTMLElement> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage(entries));
  const tab = await mountPanel({}, adminContext({ publicConfig: config }).value);
  return tab.container;
}

async function openUser(reply: ReturnType<typeof adaDetail>, config = ON, entry = ADA_ENTRY, localization: Record<string, string> = {}): Promise<HTMLElement> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage([entry]));
  const tab = await mountPanel({ localization }, adminContext({ publicConfig: config }).value);
  routes.current.on("GET", "/admin/user", reply);
  routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
  await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
  return tab.container;
}

/** The details' Username row: its dt and dd, or undefined when the page shows none. */
function usernameRow(root: HTMLElement): { readonly label: HTMLElement; readonly value: HTMLElement } | undefined {
  const label = $$(root, ".evo-admin-details > dt").find((dt) => text(dt) === "Username");
  return label === undefined ? undefined : { label, value: label.nextElementSibling as HTMLElement };
}

describe("TST-0222: the user list", () => {
  it("has a Username column between User and Providers: the name, or — for a user with none; the login alone under the display name; the subtitle names usernames", async () => {
    const root = await openList();
    expect($$(root, ".evo-admin-table th").map(text).slice(0, 3)).toEqual(["User", "Username", "Providers"]);
    expect(text(root)).toContain("Find a user by id, login, username or email, end their sessions, or ban or delete them.");
    const [ada, kj] = $$(root, "tr.evo-admin-user-row").map((row) => $$(row, ":scope > td"));
    expect(text(ada?.[1]?.querySelector("[data-evo-username]"))).toBe("ada.l");
    // The cell is cut with an ellipsis; its title carries the full name for a hover (review 18 section 16, T2).
    expect([ada?.[1]?.getAttribute("title"), kj?.[1]?.hasAttribute("title")]).toEqual(["ada.l", false]);
    expect(text($(ada?.[0] as HTMLElement, ".evo-admin-person-login"))).toBe("@ada");
    expect([text(kj?.[1]), kj?.[1]?.querySelector("[data-evo-none]")?.getAttribute("aria-label")]).toEqual(["—", "No username"]);
  });

  it("offers Username in the search while usernames are on, sends searchBy=username and names the field in the result line", async () => {
    const root = await openList();
    await click($(root, "button.evo-admin-search-scope"));
    expect($$(root, "[role=menuitemradio]").map(text)).toEqual(["User ID", "Login", "Email", "Username"]);
    await click(button(root, "Username"));
    const input = $(root, "input.evo-admin-search-input") as HTMLInputElement;
    expect([input.placeholder, input.getAttribute("aria-label")]).toEqual(["Start of a username, such as ada", "Search users by username"]);
    const { act } = await import("react");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Ada.");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    routes.current.on("GET", "/admin/users", searchPage([{ ...ADA_ENTRY, username: "ada.l" }]));
    await act(async () => input.form?.requestSubmit());
    const call = routes.current.to("GET", "/admin/users").at(-1);
    expect([call?.query.get("search"), call?.query.get("searchBy")]).toEqual(["Ada.", "username"]);
    expect(text($(root, ".evo-admin-result-bar"))).toBe("1 user whose username starts with Ada.Clear search");
    expect(text($(root, ".evo-admin-footer"))).toContain("Login, username and email match from the start · a user id matches in full");
  });

  it("while usernames are off is the list as before: no Username in the search, no Username column, no held name shown, the subtitle as before", async () => {
    const root = await openList(OFF);
    await click($(root, "button.evo-admin-search-scope"));
    expect($$(root, "[role=menuitemradio]").map(text)).toEqual(["User ID", "Login", "Email"]);
    expect($$(root, ".evo-admin-table th").map(text).slice(0, 2)).toEqual(["User", "Providers"]);
    expect(root.querySelector("tr.evo-admin-user-row [data-evo-username]")).toBeNull();
    expect(text(root)).toContain("Find a user by id, login or email, end their sessions, or ban or delete them.");
  });
});

describe("TST-0222: the user page's Username row", () => {
  it("shows the name with Clear while usernames are on, and No username with no Clear for a user with none", async () => {
    const root = await openUser(named(adaDetail(), "ada.l"));
    const row = usernameRow(root);
    expect(text(row?.value.querySelector("[data-evo-username]"))).toBe("ada.l");
    expect(button(row?.value as HTMLElement, "Clear").getAttribute("aria-label")).toBe("Clear Ada Lovelace's username");

    const none = await openUser(named(adaDetail(), null));
    const empty = usernameRow(none);
    expect(text(empty?.value)).toBe("No username");
    expect(empty?.value.querySelector("button")).toBeNull();
  });

  it("while usernames are off shows a held name with no Clear, and no row for a user with none or from an older server", async () => {
    const held = usernameRow(await openUser(named(adaDetail(), "ada.l"), OFF));
    expect([text(held?.value), held?.value.querySelector("button")]).toEqual(["ada.l", null]);
    expect(usernameRow(await openUser(named(adaDetail(), null), OFF))).toBeUndefined();
    expect(usernameRow(await openUser(adaDetail(), ON))).toBeUndefined();
  });

  it("offers no Clear on another admin", async () => {
    const root = await openUser(named(detail(KJ, "Katherine Johnson", [{ provider: "harbor", login: "kj", linkedAt: NOW }], { isAdmin: true }), "kj.name"), ON, KJ_ENTRY);
    expect(usernameRow(root)?.value.querySelector("button")).toBeNull();
  });

  it("clears the name after the confirmation: the dialog's strings, the one POST with { userId }, the toast and the page read again", async () => {
    const root = await openUser(named(adaDetail(), "ada.l"));
    await click(button(usernameRow(root)?.value as HTMLElement, "Clear"));
    const box = dialog() as HTMLElement;
    expect(text(box.querySelector("h2"))).toBe("Clear the username ada.l?");
    expect(text(box.querySelector("h2 > [data-evo-username]"))).toBe("ada.l");
    expect(text(box)).toContain("They can choose a new one from their account page.");
    expect($$(box, ".evo-dialog-footer button").map(text)).toEqual(["Cancel", "Clear"]);
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", "/admin/user/username", ok({ done: true }));
    routes.current.on("GET", "/admin/user", named(adaDetail(), null));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click(button(box, "Clear"));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/user/username", { userId: ADA }]]);
    expect(dialog()).toBeNull();
    expect(text(root.querySelector(".evo-admin-toast"))).toBe("Username cleared");
    expect(text(usernameRow(root)?.value)).toBe("No username");
  });

  it("Cancel sends nothing", async () => {
    const root = await openUser(named(adaDetail(), "ada.l"));
    await click(button(usernameRow(root)?.value as HTMLElement, "Clear"));
    await click(button(dialog() as HTMLElement, "Cancel"));
    expect(dialog()).toBeNull();
    expect(routes.current.posts()).toEqual([]);
  });

  it("asks for a recent confirmation as ban does: a 403 stores the pending clear and goes to the provider start", async () => {
    const root = await openUser(named(adaDetail(), "ada.l"));
    await click(button(usernameRow(root)?.value as HTMLElement, "Clear"));
    routes.current.on("POST", "/admin/user/username", refused(403, "reverification_required"));
    await click(button(dialog() as HTMLElement, "Clear"));
    const entry = JSON.parse(sessionStorage.getItem(PENDING_KEY) as string) as Record<string, unknown>;
    expect(entry).toMatchObject({ action: "username", userId: ADA });
    expect(String(assign.mock.calls[0]?.[0])).toMatch(/^\/api\/auth\/github\/start\?intent=reverify&redirect=/);
  });

  it("back from the provider, the note names the username, kept on one line (review 18 section 16, T1)", async () => {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ me: ME, action: "username", userId: ADA, nonce: NONCE, expiresAt: Date.now() + 600_000 }));
    locate(`/admin?evo_reverified=admin-${NONCE}`);
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/user", named(adaDetail(), "ada-l.x"));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await mountPanel({}, adminContext({ publicConfig: ON }).value);
    const banner = dialog()?.querySelector(".evo-admin-banner");
    expect(text(banner)).toBe("You confirmed with GitHub. Confirm once more to clear the username ada-l.x.");
    expect(text(banner?.querySelector("[data-evo-username]"))).toBe("ada-l.x");
  });

  it("takes every string from the admin localization", async () => {
    const root = await openUser(named(adaDetail(), "ada.l"), ON, ADA_ENTRY, { username: "Nutzername", usernameClear: "Löschen", clearUsernameTitle: "Nutzername {username} löschen?" });
    const label = $$(root, ".evo-admin-details > dt").find((dt) => text(dt) === "Nutzername");
    await click(button(label?.nextElementSibling as HTMLElement, "Löschen"));
    expect(text(dialog()?.querySelector("h2"))).toBe("Nutzername ada.l löschen?");
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// TST-0091, AdminPanel under jsdom against a stub of the admin routes in their final shapes: the list with paging,
// search by each field and the banned filter, the search as the admin types (review 14 section 15.2: after a pause, a
// newer search cancelling the older, an answer out of order dropped, paging); a user's page with its details, sessions and events; revoking one and all
// sessions; 429 and 503; the not-available state on 404; no write control on yourself or another admin; the events'
// names from the users map and the id where the map has none; keyboard operation and focus return; no style attribute;
// and partial localization and appearance overrides. Ban, unban and delete through reverification are in reverify.test.

import { afterEach, describe, expect, it, vi } from "vitest";

import { click, focus, inlineCode, makeContext, press, settle } from "../components/setup.js";
import {
  $,
  $$,
  ADA,
  ADA_ENTRY,
  DONE,
  GONE,
  KJ,
  KJ_ENTRY,
  ME,
  NOT_FOUND,
  NOW,
  SID_1,
  SID_2,
  TURING,
  TURING_ENTRY,
  adaDetail,
  adminContext,
  button,
  detail,
  entry,
  installAdmin,
  maybeButton,
  meReply,
  mountPanel,
  ok,
  openPanel,
  refused,
  routes,
  searchPage,
  sessions,
  usersPage,
} from "./fixtures.js";

installAdmin();

const text = (root: HTMLElement): string => root.textContent ?? "";

/** Opens Ada's page from the list. */
async function openAda(sessionIds: readonly string[] = [SID_1, SID_2]): Promise<HTMLElement> {
  const tab = await openPanel();
  routes.current.on("GET", "/admin/user", adaDetail());
  routes.current.on("GET", "/admin/user/sessions", sessions(sessionIds));
  await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
  return tab.container;
}

describe("the user list", () => {
  it("shows each entry's name, login, providers, admin and you badges, email, created and status, and nothing else", async () => {
    const tab = await openPanel();
    const rows = $$(tab.container, "tr.evo-admin-user-row");
    expect(rows).toHaveLength(4);
    const [ada, turing, kj, me] = rows as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    expect(text($(ada, ".evo-admin-person-name"))).toBe("Ada Lovelace");
    expect(text($(ada, ".evo-admin-person-login"))).toBe("@ada");
    // A login that is an email address (as some providers give) is shown without the @.
    expect(text($(kj, ".evo-admin-person-login"))).toBe("k.johnson@harbor.example");
    expect($$(ada, ".evo-admin-provider-chip").map(text)).toEqual(["Lumen ID", "GitHub"]);
    expect(text(ada)).toContain("ada@example.com");
    expect(text(ada)).toContain("Active");
    expect(text(turing)).toContain("Banned");
    // A provider id the public config does not list is shown by its id.
    expect($$(kj, ".evo-admin-provider-chip").map(text)).toEqual(["harbor"]);
    expect($$(kj, ".evo-admin-badge").map(text)).toContain("Admin");
    expect($$(me, ".evo-admin-badge").map(text)).toEqual(["Admin", "You", "Active"]);
    // No email in the entry: a dash named for screen readers.
    expect($(turing, '[aria-label="No email"]').textContent).toBe("—");
    // Each row names the user it opens.
    expect(ada.getAttribute("aria-label")).toBe("Open Ada Lovelace");
  });

  it("sends GET /admin/users with the Bearer token in the header only and no query on the first page", async () => {
    await openPanel();
    const [call] = routes.current.to("GET", "/admin/users");
    expect(call?.url).toBe("/api/auth/admin/users");
    expect(call?.authorization).toMatch(/^Bearer token-\d+$/);
    for (const made of routes.current.calls) expect(made.url).not.toMatch(/token/);
  });

  it("an entry without login shows No login, and a list without email fields shows a dash in every row", async () => {
    const tab = await openPanel([entry("u1", "Hedy Lamarr", { login: undefined })]);
    expect(text($(tab.container, ".evo-admin-person-login"))).toBe("No login");
    expect(text($(tab.container, "tbody tr td:nth-child(3)"))).toBe("—");
  });

  it("pages forward with nextCursor and back through the cursors it kept", async () => {
    const tab = await openPanel([ADA_ENTRY]);
    // The first page has no next cursor: both page buttons are disabled.
    expect(button(tab.container, "Next").disabled).toBe(true);
    expect(button(tab.container, "Previous").disabled).toBe(true);
    await tab.unmount();

    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY], "c1"), usersPage([TURING_ENTRY], "c2"), usersPage([KJ_ENTRY], null), usersPage([TURING_ENTRY], "c2"), usersPage([ADA_ENTRY], "c1"));
    const second = await mountPanel();
    await click(button(second.container, "Next"));
    await click(button(second.container, "Next"));
    expect(text(second.container)).toContain("Katherine Johnson");
    expect(button(second.container, "Next").disabled).toBe(true);
    await click(button(second.container, "Previous"));
    expect(text(second.container)).toContain("Alan Turing");
    await click(button(second.container, "Previous"));
    expect(text(second.container)).toContain("Ada Lovelace");
    expect(button(second.container, "Previous").disabled).toBe(true);
    const cursors = routes.current.to("GET", "/admin/users").slice(1).map((call) => call.query.get("cursor"));
    expect(cursors).toEqual([null, "c1", "c2", "c1", null]);
  });

  it.each([
    ["id", "User ID", ADA, "with user id"],
    ["login", "Login", "ada", "whose login starts with"],
    ["email", "Email", "ada@example.com", "whose email starts with"],
  ] as const)("searches by %s: sends search and searchBy, and the result line names the field", async (by, label, term, line) => {
    const tab = await openPanel();
    // Choose the field from the menu.
    await click($(tab.container, "button.evo-admin-search-scope"));
    await click(button(tab.container, label));
    const input = $(tab.container, "input.evo-admin-search-input") as HTMLInputElement;
    await setInput(input, term);
    routes.current.on("GET", "/admin/users", searchPage([ADA_ENTRY]));
    await submit(input);
    const call = routes.current.to("GET", "/admin/users").at(-1);
    expect(call?.query.get("search")).toBe(term);
    expect(call?.query.get("searchBy")).toBe(by);
    expect(call?.query.has("cursor")).toBe(false);
    const bar = $(tab.container, ".evo-admin-result-bar");
    expect(text(bar)).toBe(`1 user ${line} ${term}Clear search`);
    expect($$(tab.container, "tr.evo-admin-user-row")).toHaveLength(1);
  });

  it("a search with no match shows the empty state and Clear search returns to the list", async () => {
    const tab = await openPanel();
    const input = $(tab.container, "input.evo-admin-search-input") as HTMLInputElement;
    await setInput(input, "nobody");
    routes.current.on("GET", "/admin/users", searchPage([]));
    await submit(input);
    expect(text(tab.container)).toContain("No user matches");
    expect(text(tab.container)).toContain("No login starts with that");
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    await click(button($(tab.container, ".evo-admin-result-bar"), "Clear search"));
    expect(routes.current.to("GET", "/admin/users").at(-1)?.url).toBe("/api/auth/admin/users");
    expect(input.value).toBe("");
  });

  it("the banned filter sends banned=1, alone and combined with a search", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/users", usersPage([TURING_ENTRY]));
    await click(button(tab.container, "Banned"));
    expect(routes.current.to("GET", "/admin/users").at(-1)?.query.get("banned")).toBe("1");
    expect(text(tab.container)).toContain("banned users only");
    const input = $(tab.container, "input.evo-admin-search-input") as HTMLInputElement;
    await setInput(input, "aturing");
    routes.current.on("GET", "/admin/users", searchPage([TURING_ENTRY]));
    await submit(input);
    const call = routes.current.to("GET", "/admin/users").at(-1);
    expect([call?.query.get("search"), call?.query.get("searchBy"), call?.query.get("banned")]).toEqual(["aturing", "login", "1"]);
    expect(text($(tab.container, ".evo-admin-result-bar"))).toContain("who is banned");
  });
});

describe("the search as the admin types", () => {
  // Only the timers are fake: the pause is the clock's, and promises and React run as usual.
  afterEach(() => {
    vi.useRealTimers();
  });

  const input = (root: HTMLElement): HTMLInputElement => $(root, "input.evo-admin-search-input") as HTMLInputElement;

  async function advance(ms: number): Promise<void> {
    const { act } = await import("react");
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
    await settle();
  }

  it("searches once typing pauses, with no Enter, and only for the last text typed", async () => {
    const tab = await openPanel();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const before = routes.current.to("GET", "/admin/users").length;
    routes.current.on("GET", "/admin/users", searchPage([ADA_ENTRY]));
    await setInput(input(tab.container), "a");
    await advance(200);
    await setInput(input(tab.container), "Ad");
    await advance(249);
    expect(routes.current.to("GET", "/admin/users")).toHaveLength(before);
    await advance(1);
    const calls = routes.current.to("GET", "/admin/users").slice(before);
    expect(calls.map((call) => [call.query.get("search"), call.query.get("searchBy")])).toEqual([["Ad", "login"]]);
    expect(text($(tab.container, ".evo-admin-result-bar"))).toBe("1 user whose login starts with AdClear search");
    expect(input(tab.container).value).toBe("Ad");
    // Emptying the box goes back to the plain list after the same pause.
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY, TURING_ENTRY]));
    await setInput(input(tab.container), "");
    await advance(250);
    expect(routes.current.to("GET", "/admin/users").at(-1)?.url).toBe("/api/auth/admin/users");
    expect($$(tab.container, "tr.evo-admin-user-row")).toHaveLength(2);
  });

  it("searches by a pasted id on the same pause", async () => {
    const tab = await openPanel();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await click($(tab.container, "button.evo-admin-search-scope"));
    await click(button(tab.container, "User ID"));
    routes.current.on("GET", "/admin/users", searchPage([ADA_ENTRY]));
    await setInput(input(tab.container), ADA);
    await advance(250);
    const call = routes.current.to("GET", "/admin/users").at(-1);
    expect([call?.query.get("search"), call?.query.get("searchBy")]).toEqual([ADA, "id"]);
    expect($$(tab.container, "tr.evo-admin-user-row")).toHaveLength(1);
  });

  it("cancels the search still in flight when a newer one starts, and drops its answer when it comes late", async () => {
    const tab = await openPanel();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = routes.current.hold("GET", "/admin/users");
    routes.current.on("GET", "/admin/users", searchPage([TURING_ENTRY]));
    await setInput(input(tab.container), "a");
    await advance(250);
    await setInput(input(tab.container), "al");
    await advance(250);
    const [older, newer] = routes.current.to("GET", "/admin/users").slice(-2);
    expect([older?.query.get("search"), newer?.query.get("search")]).toEqual(["a", "al"]);
    expect(older?.signal?.aborted).toBe(true);
    expect(newer?.signal?.aborted).toBe(false);
    expect(text(tab.container)).toContain("Alan Turing");
    // The first answer arrives after the second: the list still shows the second.
    first(searchPage([ADA_ENTRY, KJ_ENTRY]));
    await settle();
    expect($$(tab.container, "tr.evo-admin-user-row")).toHaveLength(1);
    expect(text($(tab.container, ".evo-admin-result-bar"))).toBe("1 user whose login starts with alClear search");
    expect(text(tab.container)).not.toContain("Katherine Johnson");
  });

  it("pages a search with its nextCursor, the same as the list", async () => {
    const tab = await openPanel();
    const field = input(tab.container);
    await setInput(field, "a");
    routes.current.on("GET", "/admin/users", searchPage([ADA_ENTRY], "s1"), searchPage([TURING_ENTRY]), searchPage([ADA_ENTRY], "s1"));
    await submit(field);
    expect(button(tab.container, "Previous").disabled).toBe(true);
    await click(button(tab.container, "Next"));
    expect(text(tab.container)).toContain("Alan Turing");
    expect(button(tab.container, "Next").disabled).toBe(true);
    await click(button(tab.container, "Previous"));
    expect(text(tab.container)).toContain("Ada Lovelace");
    const calls = routes.current.to("GET", "/admin/users").slice(-3);
    expect(calls.map((call) => [call.query.get("search"), call.query.get("cursor")])).toEqual([["a", null], ["a", "s1"], ["a", null]]);
  });
});

describe("a user's page", () => {
  it("shows the detail and sessions of the user it was opened for", async () => {
    const root = await openAda();
    expect(routes.current.to("GET", "/admin/user")[0]?.query.get("userId")).toBe(ADA);
    expect(routes.current.to("GET", "/admin/user/sessions")[0]?.query.get("userId")).toBe(ADA);
    expect(text($(root, ".evo-admin-user-name"))).toBe("Ada Lovelace");
    expect(text($(root, ".evo-admin-user-meta"))).toContain("@ada");
    expect(text($(root, ".evo-admin-user-meta"))).toContain("ada@example.com");
    expect(text($(root, ".evo-admin-id-chip"))).toContain(ADA);
    expect(text($(root, ".evo-admin-details"))).toContain("Verified");
    // Public metadata as read-only JSON.
    expect(text($(root, "pre.evo-admin-metadata code"))).toBe('{\n  "plan": "team",\n  "seats": 12,\n  "beta": ["notes-v2"],\n  "invitedBy": null\n}');
    const accounts = $$(root, ".evo-admin-account");
    expect(accounts.map((account) => text($(account, "b")))).toEqual(["Lumen ID", "GitHub"]);
    expect(text(accounts[0] as HTMLElement)).toContain("Primary");
    expect(text(accounts[1] as HTMLElement)).toContain("No email from this provider");
    expect(text($(root, ".evo-admin-tab[aria-selected=true]"))).toBe("Overview");
    expect(text($$(root, ".evo-admin-tab")[1] as HTMLElement)).toBe("Sessions2");
  });

  it("without the email fields shows nothing in their place", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/user", detail(TURING, "Alan Turing", [{ provider: "github", login: "aturing", linkedAt: NOW }], { bannedAt: NOW - 1000 }));
    routes.current.on("GET", "/admin/user/sessions", sessions([]));
    await click($$(tab.container, "tr.evo-admin-user-row")[1] as HTMLElement);
    expect(text($(tab.container, ".evo-admin-user-meta"))).not.toMatch(/email/i);
    expect(text($(tab.container, ".evo-admin-details"))).not.toContain("Primary email");
    expect(text($(tab.container, ".evo-admin-account"))).not.toMatch(/email/i);
    expect(text($(tab.container, ".evo-admin-banner"))).toContain("Alan Turing is banned");
    expect(maybeButton(tab.container, "Unban")).toBeDefined();
  });

  it("revokes one session with its user and session id, then reloads and says so", async () => {
    const root = await openAda();
    await click(button(root, "Sessions2"));
    routes.current.on("POST", "/admin/sessions/revoke", DONE);
    routes.current.on("GET", "/admin/user", adaDetail());
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_2]));
    await click($$(root, "button.evo-admin-revoke-button")[0] as HTMLElement);
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/sessions/revoke", { userId: ADA, sessionId: SID_1 }]]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Session revoked");
    expect($$(root, "li.evo-admin-session-row")).toHaveLength(1);
  });

  it("revokes all sessions with the user's id, then reloads and says how many", async () => {
    const root = await openAda();
    await click(button(root, "Sessions2"));
    routes.current.on("POST", "/admin/sessions/revoke-all", DONE);
    routes.current.on("GET", "/admin/user", adaDetail());
    routes.current.on("GET", "/admin/user/sessions", sessions([]));
    await click(button(root, "Revoke all sessions"));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/sessions/revoke-all", { userId: ADA }]]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Revoked 2 sessions");
    expect(text(root)).toContain("No live sessions");
  });

  it("offers no write control on the signed-in admin", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/user", detail(ME, "Grace Hopper", [{ provider: "github", login: "ghopper", linkedAt: NOW }], { isAdmin: true }));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click($$(tab.container, "tr.evo-admin-user-row")[3] as HTMLElement);
    expect(text($(tab.container, ".evo-admin-lock-line"))).toBe("This is your account. Manage it from your profile.");
    await click(button(tab.container, "Sessions1"));
    for (const label of ["Ban", "Unban", "Delete user", "Revoke all sessions", "Revoke"]) expect(maybeButton(tab.container, label), label).toBeUndefined();
    expect($$(tab.container, "button.evo-admin-revoke-button")).toEqual([]);
  });

  it("offers no write control on another admin", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/user", detail(KJ, "Katherine Johnson", [{ provider: "harbor", login: "kjohnson", linkedAt: NOW }], { isAdmin: true }));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1, SID_2]));
    await click($$(tab.container, "tr.evo-admin-user-row")[2] as HTMLElement);
    expect(text($(tab.container, ".evo-admin-lock-line"))).toBe("Admins can't be banned, deleted or signed out here.");
    await click(button(tab.container, "Sessions2"));
    for (const label of ["Ban", "Unban", "Delete user", "Revoke all sessions"]) expect(maybeButton(tab.container, label), label).toBeUndefined();
    expect($$(tab.container, "button.evo-admin-revoke-button")).toEqual([]);
    expect(routes.current.posts()).toEqual([]);
  });
});

describe("errors", () => {
  it.each([
    [429, "rate_limited", "Too many requests. Wait a moment, then try again."],
    [503, "unavailable", "The server couldn't complete the request. Try again."],
  ] as const)("a list load answered %d shows the failed state with its error line and a retry", async (status, code, line) => {
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", refused(status, code));
    const tab = await mountPanel();
    const alert = $(tab.container, '[role="alert"]');
    expect(text(alert)).toContain("Couldn't load users");
    expect(text(alert)).toContain(line);
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    await click(button(alert, "Retry"));
    expect($$(tab.container, "tr.evo-admin-user-row")).toHaveLength(1);
  });

  it("a list load that fails on the network shows the failed state", async () => {
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", "network-error");
    const tab = await mountPanel();
    expect(text($(tab.container, '[role="alert"]'))).toContain("Check your connection");
  });

  it.each([
    [429, "rate_limited", "Too many requests. Wait a moment, then try again."],
    [503, "unavailable", "The server couldn't complete the request. Try again."],
  ] as const)("a revoke answered %d shows the error line and changes nothing", async (status, code, line) => {
    const root = await openAda();
    await click(button(root, "Sessions2"));
    routes.current.on("POST", "/admin/sessions/revoke", refused(status, code));
    await click($$(root, "button.evo-admin-revoke-button")[0] as HTMLElement);
    expect(text($(root, ".evo-admin-card > [role=alert]"))).toBe(line);
    expect($$(root, "li.evo-admin-session-row")).toHaveLength(2);
  });

  it.each([
    [429, "rate_limited", "Too many requests. Wait a moment, then try again."],
    [503, "unavailable", "The server couldn't complete the request. Try again."],
  ] as const)("a ban answered %d shows the error line in the confirmation", async (status, code, line) => {
    const root = await openAda();
    await click(button(root, "Ban"));
    routes.current.on("POST", "/admin/user/ban", refused(status, code));
    await click(button(document.body, "Ban user"));
    expect(text($(document.body, "dialog [role=alert]"))).toBe(line);
  });
});

describe("not available", () => {
  const assertOnlyNotAvailable = (root: HTMLElement): void => {
    expect(text(root)).toBe("Not availableThis page isn't available. If you expected to see it, ask whoever runs this app.");
    expect($$(root, "table, input, [role=tablist], .evo-admin-header")).toEqual([]);
  };

  it("when the list answers 404 shows only the not-available state", async () => {
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", NOT_FOUND);
    const tab = await mountPanel();
    assertOnlyNotAvailable(tab.container);
  });

  it("when every route answers 404, the site events too show only the not-available state", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/events", NOT_FOUND);
    await click(button(tab.container, "Events"));
    assertOnlyNotAvailable(tab.container);
  });

  it("signed out shows the not-available state and sends nothing", async () => {
    const tab = await mountPanel({}, makeContext({ isSignedIn: false }).value);
    assertOnlyNotAvailable(tab.container);
    expect(routes.current.calls).toEqual([]);
  });

  it("when getToken gives no token shows the not-available state", async () => {
    const context = adminContext();
    context.getToken.mockResolvedValue(null);
    const tab = await mountPanel({}, context.value);
    assertOnlyNotAvailable(tab.container);
  });
});

describe("events", () => {
  const siteEvents = ok({
    events: [
      { type: "user_banned", at: NOW - 60_000, userId: TURING, actorUserId: ME },
      { type: "session_revoked", at: NOW - 60_000, userId: TURING, sessionId: SID_2, reason: "ban", actorUserId: ME },
      { type: "user_deleted", at: NOW - 120_000, userId: GONE, actorUserId: ME },
      { type: "sign_in", at: NOW - 86_400_000, userId: ADA, sessionId: SID_1 },
      { type: "something_new", at: NOW - 86_400_000 * 3, userId: ADA },
    ],
    users: { [TURING]: { displayName: "Alan Turing", login: "aturing" }, [ME]: { displayName: "Grace Hopper", login: "ghopper" }, [ADA]: { displayName: "Ada Lovelace" } },
    nextCursor: "e1",
  });

  it("show each user and actor by the users map's name, and the short id marked deleted where the map has none", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/events", siteEvents);
    await click(button(tab.container, "Events"));
    expect(routes.current.to("GET", "/admin/events")[0]?.url).toBe("/api/auth/admin/events");
    const rows = $$(tab.container, "li.evo-admin-event-row");
    expect(rows).toHaveLength(5);
    expect(text(rows[0] as HTMLElement)).toContain("User banned");
    expect(text(rows[0] as HTMLElement)).toContain("Alan Turing");
    expect(text($(rows[0] as HTMLElement, "[data-evo-actor]"))).toBe("GHGrace HopperAdmin");
    expect(text(rows[1] as HTMLElement)).toContain("Ban");
    expect(text(rows[1] as HTMLElement)).toContain("222222…2222");
    expect(text($(rows[2] as HTMLElement, "[data-evo-gone]"))).toBe("jd71x9…a5s7Deleted");
    // A type the panel does not name is shown by its type.
    expect(text(rows[4] as HTMLElement)).toContain("something_new");
    // Grouped by day: today, yesterday and the date.
    expect($$(tab.container, "li.evo-admin-event-day").map((day) => day.firstChild?.textContent)).toEqual(["Today", "Yesterday", expect.any(String)]);
  });

  it("Older loads the next page with its cursor and keeps the earlier rows", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/events", siteEvents, ok({ events: [{ type: "sign_out", at: NOW - 86_400_000 * 5, userId: KJ }], users: { [KJ]: { displayName: "Katherine Johnson" } }, nextCursor: null }));
    await click(button(tab.container, "Events"));
    await click(button(tab.container, "Older"));
    expect(routes.current.to("GET", "/admin/events")[1]?.query.get("cursor")).toBe("e1");
    expect($$(tab.container, "li.evo-admin-event-row")).toHaveLength(6);
    expect(button(tab.container, "Older").disabled).toBe(true);
  });

  it("a user's Events tab asks for that user's events and shows no user column", async () => {
    const root = await openAda();
    routes.current.on("GET", "/admin/events", ok({ events: [{ type: "sign_in", at: NOW - 1000, userId: ADA, sessionId: SID_1 }], users: { [ADA]: { displayName: "Ada Lovelace" } }, nextCursor: null }));
    await click($$(root, ".evo-admin-tab")[2] as HTMLElement);
    expect(routes.current.to("GET", "/admin/events")[0]?.query.get("userId")).toBe(ADA);
    const head = $(root, ".evo-admin-event-row[data-evo-head]");
    expect(head.getAttribute("data-evo-columns")).toBe("user");
    expect($$(head, "span").map(text)).toEqual(["Time", "Event", "Session", "Reason", "By"]);
  });

  it("a user named in an event opens their page", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/events", siteEvents);
    await click(button(tab.container, "Events"));
    routes.current.on("GET", "/admin/user", adaDetail());
    routes.current.on("GET", "/admin/user/sessions", sessions([]));
    await click($(($$(tab.container, "li.evo-admin-event-row")[3] as HTMLElement), "button.evo-admin-person"));
    expect(text($(tab.container, ".evo-admin-user-name"))).toBe("Ada Lovelace");
  });
});

describe("keyboard", () => {
  it("opens a user with Enter on the row, moves between tabs with the arrow keys, and returns focus after the dialog", async () => {
    const tab = await openPanel();
    routes.current.on("GET", "/admin/user", adaDetail());
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await focus($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
    await press("Enter");
    const overview = $(tab.container, ".evo-admin-tab[aria-selected=true]");
    await focus(overview);
    await press("ArrowRight");
    expect(document.activeElement?.textContent).toBe("Sessions1");
    expect($(tab.container, ".evo-admin-tab[aria-selected=true]").textContent).toBe("Sessions1");
    await press("ArrowRight");
    routes.current.on("GET", "/admin/events", ok({ events: [], users: {}, nextCursor: null }));
    await settle();
    expect(document.activeElement?.textContent).toBe("Events");
    const ban = button(tab.container, "Ban");
    await focus(ban);
    await press("Enter");
    expect(document.activeElement?.textContent).toBe("Cancel");
    await press("Escape");
    expect($$(document.body, "dialog[open]")).toEqual([]);
    expect(document.activeElement).toBe(ban);
  });

  it("chooses the search field from its menu with the arrow keys and Enter, and Escape closes it with focus back", async () => {
    const tab = await openPanel();
    const scope = $(tab.container, "button.evo-admin-search-scope");
    await focus(scope);
    await press("ArrowDown");
    expect(document.activeElement?.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Login");
    await press("ArrowDown");
    expect(document.activeElement?.textContent).toBe("Email");
    await press("Enter");
    expect(scope.textContent).toBe("by Email");
    expect(document.activeElement).toBe(scope);
    await press("ArrowDown");
    await press("Escape");
    expect($$(tab.container, "[role=menu]")).toEqual([]);
    expect(document.activeElement).toBe(scope);
    expect(($(tab.container, "input.evo-admin-search-input") as HTMLInputElement).placeholder).toBe("Start of an email address");
  });
});

describe("markup and overrides", () => {
  it("no state renders a style attribute, script or inline handler", async () => {
    const root = await openAda();
    expect(inlineCode(root)).toEqual([]);
    await click(button(root, "Ban"));
    expect(inlineCode(document.body)).toEqual([]);
  });

  it("a partial localization, on the panel or the provider, changes only its own keys", async () => {
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    const tab = await mountPanel({ localization: { adminTitle: "Verwaltung", filterBanned: "Gesperrt" } }, adminContext({ localization: { filterAll: "Alle", adminTitle: "Ignored" } }).value);
    expect(text($(tab.container, ".evo-admin-title"))).toBe("Verwaltung");
    expect(maybeButton(tab.container, "Gesperrt")).toBeDefined();
    expect(maybeButton(tab.container, "Alle")).toBeDefined();
    expect(text(tab.container)).toContain("Newest first");
  });

  it("appearance classNames add the app's class beside each part's default, and variables are set on the root after mount", async () => {
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    const tab = await mountPanel(
      { appearance: { classNames: { userRow: "app-row", badge: "app-badge" }, variables: { "--evo-color-accent": "#123456" } } },
      adminContext({ appearance: { classNames: { adminPanel: "app-admin", avatar: "app-avatar" } } }).value,
    );
    const root = $(tab.container, ".evo-admin");
    expect(root.className).toBe("evo-root evo-admin app-admin");
    expect(root.style.getPropertyValue("--evo-color-accent")).toBe("#123456");
    expect($(tab.container, "tbody tr").className).toBe("evo-admin-user-row app-row");
    expect($(tab.container, ".evo-admin-badge").className).toBe("evo-admin-badge app-badge");
    expect($(tab.container, ".evo-avatar").className).toBe("evo-avatar app-avatar");
  });
});

async function setInput(input: HTMLInputElement, value: string): Promise<void> {
  const { act } = await import("react");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(input: HTMLInputElement): Promise<void> {
  const { act } = await import("react");
  await act(async () => {
    input.form?.requestSubmit();
  });
  await settle();
}

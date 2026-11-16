// The admin's organisations: the Organisations section only while organisations are on; the paged list; one
// organisation's page with every member across the route's pages; role change, remove, add by user id and the
// invitations, each sending what the route takes and saying each refusal in its own sentence; delete through the
// confirmation of identity and back; and the memberships block on a user's page.

import { act } from "react";
import { describe, expect, it } from "vitest";

import { ORGANIZATION_PENDING_KEY } from "../../src/admin/organizations.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { assign, click, currentPath, locate, settle } from "../components/setup.js";
import { $, $$, ADA, ADA_ACCOUNTS, ADA_ENTRY, ADMIN_CONFIG, DONE, ME, NOT_FOUND, NOW, type Reply, SID_1, adminContext, button, installAdmin, maybeButton, meReply, mountPanel, ok, routes, sessions, usersPage } from "./fixtures.js";

installAdmin();

const ROLES = [
  { key: "admin", label: "Admin" },
  { key: "member", label: "Member" },
  { key: "billing", label: "Billing" },
];
const ORG_CONFIG: PublicConfig = Object.freeze({ ...ADMIN_CONFIG, organizations: { enabled: true, roles: ROLES } });
const ORG = "org_harbour";
const NONCE = "Zq3xN0_aYb-7c8D9e1F2gH";
const LAST_MANAGER = "This would leave nobody who can manage members. Give another member that role first.";

const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const reason = (why: string): Reply => ({ status: 400, body: { error: "invalid_request", reason: why } });
const bodies = (path: string): unknown[] => routes.current.to("POST", path).map((call) => call.body);

const HARBOUR = { id: ORG, name: "Harbour Lights", slug: "harbour-lights", imageUrl: null, createdAt: NOW - 86_400_000 * 30, memberCount: 3 };
const KESTREL = { id: "org_kestrel", name: "Kestrel", slug: "kestrel", imageUrl: null, createdAt: NOW - 86_400_000 * 20, memberCount: 2 };
const PENNANT = { id: "org_pennant", name: "Pennant", slug: "pennant", imageUrl: null, createdAt: NOW - 86_400_000 * 10, memberCount: 1 };

const MEMBER_ME = { userId: ME, displayName: "Grace Hopper", avatarUrl: null, role: "admin", createdAt: NOW - 86_400_000 * 30 };
const MEMBER_ADA = { userId: ADA, displayName: "Ada Lovelace", avatarUrl: null, role: "admin", createdAt: NOW - 86_400_000 * 20 };
const MEMBER_OWEN = { userId: "user_owen", displayName: "Owen Achterberg", avatarUrl: null, role: "member", createdAt: NOW - 86_400_000 * 5 };
const INVITE = { id: "inv_1", role: "billing", invitedBy: ME, createdAt: NOW - 86_400_000, expiresAt: NOW + 86_400_000 * 6 };
const NEW_INVITE = { id: "inv_2", role: "member", invitedBy: ME, createdAt: NOW, expiresAt: NOW + 86_400_000 * 7 };

const listPage = (organizations: readonly unknown[], nextCursor: string | null = null): Reply => ok({ organizations, nextCursor });

function organizationPage(members: readonly unknown[], over: { nextCursor?: string | null; invitations?: readonly unknown[] } = {}): Reply {
  return ok({
    organization: { ...HARBOUR, createdBy: ME, updatedAt: NOW - 86_400_000, publicMetadata: { city: "Whitby" } },
    members,
    nextCursor: over.nextCursor ?? null,
    invitations: over.invitations ?? [INVITE],
    invitationsTruncated: false,
  });
}

const fullOrganization = (): Reply => organizationPage([MEMBER_ME, MEMBER_ADA, MEMBER_OWEN]);

/** The panel at /admin, organisations on unless another config is given, the users list first. */
async function openOrgPanel(config: PublicConfig = ORG_CONFIG): Promise<HTMLElement> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
  const tab = await mountPanel({}, adminContext({ publicConfig: config }).value);
  return tab.container;
}

/** Opens the Organisations section, then Harbour Lights. */
async function openHarbour(config: PublicConfig = ORG_CONFIG): Promise<HTMLElement> {
  const root = await openOrgPanel(config);
  routes.current.on("GET", "/admin/organizations", listPage([HARBOUR, KESTREL]));
  await click(button(root, "Organisations"));
  routes.current.on("GET", "/admin/organization", fullOrganization());
  await click($$(root, "tr.evo-admin-org-list-row")[0] as HTMLElement);
  return root;
}

async function setValue(element: Element | null | undefined, value: string): Promise<void> {
  const proto = element instanceof HTMLInputElement ? HTMLInputElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : null;
  if (proto === null || element === null || element === undefined) throw new Error("setValue: not an input or select");
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
  await settle();
}

const memberRow = (root: HTMLElement, name: string): HTMLElement => {
  const row = $$(root, "li.evo-admin-org-member-row").find((element) => text(element.querySelector("[data-evo-text-link]")) === name);
  if (row === undefined) throw new Error(`no member row ${name}`);
  return row;
};

const sections = (root: HTMLElement): string[] => $$(root, ".evo-admin-header .evo-admin-segment").map(text);
const names = (root: HTMLElement): string[] => $$(root, "tr.evo-admin-org-list-row").map((row) => text(row.querySelector("[data-evo-name]")));

describe("the Organisations section", () => {
  it("is not offered while organisations are off", async () => {
    const root = await openOrgPanel(ADMIN_CONFIG);
    expect(maybeButton(root, "Organisations")).toBeUndefined();
    expect(sections(root)).toEqual(["Users", "Events"]);
  });

  it("lists organisations a page at a time, oldest first, with next and previous", async () => {
    const root = await openOrgPanel();
    expect(sections(root)).toEqual(["Users", "Organisations", "Events"]);
    routes.current.on("GET", "/admin/organizations", listPage([HARBOUR, KESTREL], "cursor_2"));
    await click(button(root, "Organisations"));
    expect(routes.current.to("GET", "/admin/organizations")[0]?.query.get("cursor")).toBeNull();
    expect(names(root)).toEqual(["Harbour Lights", "Kestrel"]);
    const first = $$(root, "tr.evo-admin-org-list-row")[0];
    expect(first?.getAttribute("aria-label")).toBe("Open Harbour Lights");
    expect(text(first?.querySelector("td[data-evo-numeric]"))).toBe("3");
    expect(text($(root, ".evo-admin-footer"))).toContain("Oldest first");
    expect(button(root, "Previous").disabled).toBe(true);

    routes.current.on("GET", "/admin/organizations", listPage([PENNANT]));
    await click(button(root, "Next"));
    expect(routes.current.to("GET", "/admin/organizations")[1]?.query.get("cursor")).toBe("cursor_2");
    expect(names(root)).toEqual(["Pennant"]);
    expect(button(root, "Next").disabled).toBe(true);

    routes.current.on("GET", "/admin/organizations", listPage([HARBOUR, KESTREL], "cursor_2"));
    await click(button(root, "Previous"));
    expect(routes.current.to("GET", "/admin/organizations")[2]?.query.get("cursor")).toBeNull();
    expect(names(root)).toEqual(["Harbour Lights", "Kestrel"]);
  });

  it("says plainly when there are none, and when the list could not load", async () => {
    const root = await openOrgPanel();
    routes.current.on("GET", "/admin/organizations", listPage([]));
    await click(button(root, "Organisations"));
    expect(text(root)).toContain("No organisations");
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    await click(button(root, "Users"));
    routes.current.on("GET", "/admin/organizations", { status: 503, body: { error: "unavailable" } });
    await click(button(root, "Organisations"));
    expect(text($(root, "[role=alert]"))).toContain("Couldn't load organisations");
  });
});

describe("one organisation", () => {
  it("reads every page of members and shows each with the join date, the open invitations and the public metadata", async () => {
    const root = await openOrgPanel();
    routes.current.on("GET", "/admin/organizations", listPage([HARBOUR]));
    await click(button(root, "Organisations"));
    routes.current.on("GET", "/admin/organization", organizationPage([MEMBER_ME, MEMBER_ADA], { nextCursor: "m2" }), organizationPage([MEMBER_OWEN]));
    await click($$(root, "tr.evo-admin-org-list-row")[0] as HTMLElement);
    expect(routes.current.to("GET", "/admin/organization").map((call) => [call.query.get("organizationId"), call.query.get("cursor")])).toEqual([
      [ORG, null],
      [ORG, "m2"],
    ]);
    expect(text($(root, ".evo-admin-user-header h2"))).toBe("Harbour Lights");
    expect(text($(root, ".evo-admin-user-meta"))).toContain("by Grace Hopper");
    const rows = $$(root, "li.evo-admin-org-member-row");
    expect(rows.map((row) => text(row.querySelector("[data-evo-text-link]")))).toEqual(["Grace Hopper", "Ada Lovelace", "Owen Achterberg"]);
    expect(text(rows[0])).toContain("You");
    expect(text(rows[1])).not.toContain("You");
    for (const row of rows) expect(text(row.querySelector("time"))).toMatch(/^Joined /);
    expect(text(rows[2]?.querySelector(".evo-admin-role-menu-button"))).toBe("Member");
    const invitations = $$(root, "li.evo-admin-org-invitation-row");
    expect(invitations).toHaveLength(1);
    expect(text(invitations[0])).toContain("Billing");
    expect(text(invitations[0])).toContain("Made by Grace Hopper");
    expect(text(root)).toContain('"city"');
    expect(text(root)).toContain('"Whitby"');
  });

  it("a member's name opens their user page", async () => {
    const root = await openHarbour();
    routes.current.on("GET", "/admin/user", ok({ user: { id: ADA, displayName: "Ada Lovelace", avatarUrl: null, createdAt: NOW, bannedAt: null, publicMetadata: {} }, accounts: ADA_ACCOUNTS, isAdmin: false }));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click($(memberRow(root, "Ada Lovelace"), "[data-evo-text-link]"));
    expect(routes.current.to("GET", "/admin/user")[0]?.query.get("userId")).toBe(ADA);
    expect(text($(root, ".evo-admin-user-name"))).toContain("Ada Lovelace");
  });

  it("changes a role from the role menu, and says in a sentence when that would leave nobody to manage members", async () => {
    const root = await openHarbour();
    await click($(memberRow(root, "Ada Lovelace"), ".evo-admin-role-menu-button"));
    const items = $$(root, "button[role=menuitemradio]");
    expect(items.map(text)).toEqual(["Admin", "Member", "Billing"]);
    expect(items[0]?.getAttribute("aria-checked")).toBe("true");
    routes.current.on("POST", "/admin/organization/members/role", DONE);
    routes.current.on("GET", "/admin/organization", organizationPage([MEMBER_ME, { ...MEMBER_ADA, role: "member" }, MEMBER_OWEN]));
    await click(items[1] as HTMLElement);
    expect(bodies("/admin/organization/members/role")).toEqual([{ organizationId: ORG, userId: ADA, role: "member" }]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Ada Lovelace is now Member");
    expect(text($(memberRow(root, "Ada Lovelace"), ".evo-admin-role-menu-button"))).toBe("Member");

    await click($(memberRow(root, "Grace Hopper"), ".evo-admin-role-menu-button"));
    routes.current.on("POST", "/admin/organization/members/role", reason("last_manager"));
    await click(button(root, "Billing"));
    expect(text($(root, "p[role=alert]"))).toBe(LAST_MANAGER);
    expect(routes.current.to("GET", "/admin/organization")).toHaveLength(2);
  });

  it("removes a member after a confirmation, and says why when the server refuses", async () => {
    const root = await openHarbour();
    await click($(memberRow(root, "Owen Achterberg"), "button[aria-label='Remove Owen Achterberg']"));
    expect(text(dialog()?.querySelector("h2"))).toBe("Remove Owen Achterberg from Harbour Lights?");
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", "/admin/organization/members/remove", DONE);
    routes.current.on("GET", "/admin/organization", organizationPage([MEMBER_ME, MEMBER_ADA]));
    await click(button(dialog() as HTMLElement, "Remove member"));
    expect(bodies("/admin/organization/members/remove")).toEqual([{ organizationId: ORG, userId: "user_owen" }]);
    expect(dialog()).toBeNull();
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Owen Achterberg removed from Harbour Lights");
    expect($$(root, "li.evo-admin-org-member-row")).toHaveLength(2);

    await click($(memberRow(root, "Grace Hopper"), "button[aria-label='Remove Grace Hopper']"));
    routes.current.on("POST", "/admin/organization/members/remove", reason("last_manager"));
    await click(button(dialog() as HTMLElement, "Remove member"));
    expect(text(dialog()?.querySelector("[role=alert]"))).toBe(LAST_MANAGER);
  });

  it("adds a user by id with a role, and says when no user has that id or they are already a member", async () => {
    const root = await openHarbour();
    await click(button(root, "Add member"));
    const form = dialog() as HTMLElement;
    expect(text(form.querySelector("h2"))).toBe("Add a user to Harbour Lights");
    expect(($(form, "select") as HTMLSelectElement).value).toBe("member");

    await setValue(form.querySelector("input"), "user_none");
    routes.current.on("POST", "/admin/organization/members/add", NOT_FOUND);
    await click(button(form, "Add member"));
    expect(text(form.querySelector("[role=alert]"))).toBe("No user has that id. Check it and try again.");

    routes.current.on("POST", "/admin/organization/members/add", reason("already_member"));
    await click(button(form, "Add member"));
    expect(text(form.querySelector("[role=alert]"))).toBe("That user is already a member.");

    await setValue(form.querySelector("input"), "  user_new ");
    await setValue(form.querySelector("select"), "billing");
    routes.current.on("POST", "/admin/organization/members/add", DONE);
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click(button(form, "Add member"));
    expect(bodies("/admin/organization/members/add")).toEqual([
      { organizationId: ORG, userId: "user_none", role: "member" },
      { organizationId: ORG, userId: "user_none", role: "member" },
      { organizationId: ORG, userId: "user_new", role: "billing" },
    ]);
    expect(dialog()).toBeNull();
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Member added");
  });

  it("creates an invitation and shows its link once, and revokes an open one", async () => {
    const root = await openHarbour();
    await click(button(root, "Create invitation"));
    const url = `https://app.example.com/invite?evo_invitation=${"Ab3_".repeat(10)}xY-`;
    routes.current.on("POST", "/admin/organization/invitations/create", ok({ invitation: NEW_INVITE, url }));
    routes.current.on("GET", "/admin/organization", organizationPage([MEMBER_ME, MEMBER_ADA, MEMBER_OWEN], { invitations: [INVITE, NEW_INVITE] }));
    await click(button(dialog() as HTMLElement, "Create link"));
    expect(bodies("/admin/organization/invitations/create")).toEqual([{ organizationId: ORG, role: "member", expiresInSeconds: 7 * 86_400 }]);
    expect(text(dialog()?.querySelector("h2"))).toBe("Invitation link");
    expect(text(dialog()?.querySelector("output"))).toBe(url);
    await click(button(dialog() as HTMLElement, "Done"));
    expect(dialog()).toBeNull();
    expect(document.body.innerHTML).not.toContain("evo_invitation=");
    expect($$(root, "li.evo-admin-org-invitation-row")).toHaveLength(2);

    await click($$(root, "li.evo-admin-org-invitation-row button")[0] as HTMLElement);
    expect(text(dialog()?.querySelector("h2"))).toBe("Revoke this invitation?");
    routes.current.on("POST", "/admin/organization/invitations/revoke", DONE);
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click(button(dialog() as HTMLElement, "Revoke invitation"));
    expect(bodies("/admin/organization/invitations/revoke")).toEqual([{ organizationId: ORG, invitationId: "inv_1" }]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Invitation revoked.");
  });

  it("offers no address field while the server sends no email, and a publicConfig without emailDelivery is the same", async () => {
    const root = await openHarbour();
    await click(button(root, "Create invitation"));
    expect(dialog()?.querySelector("input[type=email]")).toBeNull();
  });

  it("with emailDelivery, an optional address goes with the create request when filled, none when empty, and the link is shown either way", async () => {
    const root = await openHarbour({ ...ORG_CONFIG, emailDelivery: true });
    const url = `https://app.example.com/invite?evo_invitation=${"Ab3_".repeat(10)}xY-`;
    await click(button(root, "Create invitation"));
    const field = dialog()?.querySelector<HTMLInputElement>("input[type=email]");
    expect(text(dialog()?.querySelector(`label[for="${field?.id}"]`))).toBe("Send the invitation toOptional");
    await setValue(field, " lena.marsh@example.test ");
    routes.current.on("POST", "/admin/organization/invitations/create", ok({ invitation: NEW_INVITE, url }));
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click(button(dialog() as HTMLElement, "Create link"));
    expect(text(dialog()?.querySelector("output"))).toBe(url);
    expect(text(dialog()?.querySelector(".evo-banner b"))).toBe("Sent to lena.marsh@example.test");
    await click(button(dialog() as HTMLElement, "Done"));

    await click(button(root, "Create invitation"));
    routes.current.on("POST", "/admin/organization/invitations/create", ok({ invitation: NEW_INVITE, url }));
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click(button(dialog() as HTMLElement, "Create link"));
    expect(text(dialog()?.querySelector("output"))).toBe(url);
    expect(text(dialog()?.querySelector(".evo-banner b"))).toBe("Copy it now. It's shown only once.");
    expect(bodies("/admin/organization/invitations/create")).toEqual([
      { organizationId: ORG, role: "member", expiresInSeconds: 7 * 86_400, email: "lena.marsh@example.test" },
      { organizationId: ORG, role: "member", expiresInSeconds: 7 * 86_400 },
    ]);
  });
});

describe("deleting an organisation", () => {
  it("a first confirm answered 403 stores the pending delete in this tab and goes to the provider with only a nonce in the address", async () => {
    const root = await openHarbour();
    await click(button(root, "Delete organisation"));
    expect(text(dialog()?.querySelector("h2"))).toBe("Delete Harbour Lights?");
    routes.current.on("POST", "/admin/organization/delete", { status: 403, body: { error: "reverification_required" } });
    await click(button(dialog() as HTMLElement, "Delete organisation"));
    expect(bodies("/admin/organization/delete")).toEqual([{ organizationId: ORG }]);
    const entry = JSON.parse(sessionStorage.getItem(ORGANIZATION_PENDING_KEY) as string) as Record<string, unknown>;
    expect(Object.keys(entry).sort()).toEqual(["expiresAt", "me", "nonce", "organizationId"]);
    expect(entry).toMatchObject({ me: ME, organizationId: ORG });
    expect(entry.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const back = `/admin?evo_reverified=admin-org-${entry.nonce as string}`;
    expect(assign.mock.calls).toEqual([[`/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(back)}`]]);
    expect(decodeURIComponent(assign.mock.calls[0]?.[0] as string)).not.toContain(ORG);
  });

  it("back on the page with the stored entry its confirmation opens, the entry and the marker are gone, and nothing is sent until confirm", async () => {
    sessionStorage.setItem(ORGANIZATION_PENDING_KEY, JSON.stringify({ me: ME, organizationId: ORG, nonce: NONCE, expiresAt: Date.now() + 600_000 }));
    locate(`/admin?evo_reverified=admin-org-${NONCE}`);
    routes.current.on("GET", "/me", meReply());
    routes.current.on("GET", "/admin/organization", fullOrganization());
    const tab = await mountPanel({}, adminContext({ publicConfig: ORG_CONFIG }).value);
    expect(currentPath()).toBe("/admin");
    expect(sessionStorage.getItem(ORGANIZATION_PENDING_KEY)).toBeNull();
    expect(text(dialog()?.querySelector("h2"))).toBe("Delete Harbour Lights?");
    expect(text(dialog()?.querySelector(".evo-admin-banner"))).toBe("You confirmed with GitHub. Confirm once more to delete Harbour Lights.");
    expect(routes.current.to("GET", "/admin/users")).toEqual([]);
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", "/admin/organization/delete", DONE);
    routes.current.on("GET", "/admin/organizations", listPage([KESTREL]));
    await click(button(dialog() as HTMLElement, "Delete organisation"));
    expect(bodies("/admin/organization/delete")).toEqual([{ organizationId: ORG }]);
    expect(dialog()).toBeNull();
    expect(text($(tab.container, "[data-evo-toast-region]"))).toBe("Harbour Lights deleted.");
    expect(names(tab.container)).toEqual(["Kestrel"]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("an admin with an authenticator confirms with its code inside the dialog, never the provider, and the delete is sent again", async () => {
    const twoStepConfig: PublicConfig = Object.freeze({ ...ORG_CONFIG, secondFactor: { enabled: true, required: false } });
    const factor = { authenticator: true, backupCodesRemaining: 7, enabledAt: NOW - 86_400_000 * 30 };
    const me = meReply() as { status: number; body: Record<string, unknown> };
    routes.current.on("GET", "/me", { ...me, body: { ...me.body, secondFactor: factor } });
    routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
    const root = (await mountPanel({}, adminContext({ publicConfig: twoStepConfig }).value)).container;
    routes.current.on("GET", "/admin/organizations", listPage([HARBOUR, KESTREL]));
    await click(button(root, "Organisations"));
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click($$(root, "tr.evo-admin-org-list-row")[0] as HTMLElement);
    await click(button(root, "Delete organisation"));
    routes.current.on("POST", "/admin/organization/delete", { status: 403, body: { error: "reverification_required" } });
    await click(button(dialog() as HTMLElement, "Delete organisation"));
    expect(assign).not.toHaveBeenCalled();
    const choices = $$(dialog() as HTMLElement, "[data-evo-choices] .evo-provider-button");
    expect(choices.map(text)).toEqual(["Use your authenticator app", "Use a backup code"]);
    await click(choices[0] as HTMLElement);
    await setValue((dialog() as HTMLElement).querySelector("input[autocomplete=one-time-code]"), "123456");
    routes.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: "a.b.c", expiresAt: NOW }));
    routes.current.on("POST", "/admin/organization/delete", DONE);
    routes.current.on("GET", "/admin/organizations", listPage([KESTREL]));
    await click((dialog() as HTMLElement).querySelector(".evo-dialog-footer button[type=submit]"));
    expect(routes.current.posts().map((call) => call.path)).toEqual(["/admin/organization/delete", "/second-factor/reverify", "/admin/organization/delete"]);
    expect(dialog()).toBeNull();
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Harbour Lights deleted.");
  });

  it("another admin's stored entry makes the marker a plain visit, and the entry is gone", async () => {
    sessionStorage.setItem(ORGANIZATION_PENDING_KEY, JSON.stringify({ me: "someone_else", organizationId: ORG, nonce: NONCE, expiresAt: Date.now() + 600_000 }));
    locate(`/admin?evo_reverified=admin-org-${NONCE}`);
    const root = await openOrgPanel();
    expect(dialog()).toBeNull();
    expect(routes.current.to("GET", "/admin/organization")).toEqual([]);
    expect(routes.current.to("GET", "/admin/users")).toHaveLength(1);
    expect(sessionStorage.getItem(ORGANIZATION_PENDING_KEY)).toBeNull();
    expect(root.querySelector(".evo-admin-user-header")).toBeNull();
  });
});

describe("a user's organisations", () => {
  const MEMBERSHIPS = [
    { organizationId: ORG, name: "Harbour Lights", slug: "harbour-lights", imageUrl: null, role: "admin" },
    { organizationId: "org_kestrel", name: "Kestrel", slug: "kestrel", imageUrl: null, role: "member" },
  ];
  const adaWith = (memberships: readonly unknown[] | undefined): Reply =>
    ok({ user: { id: ADA, displayName: "Ada Lovelace", avatarUrl: null, createdAt: NOW, bannedAt: null, publicMetadata: {} }, accounts: ADA_ACCOUNTS, isAdmin: false, ...(memberships === undefined ? {} : { memberships }) });

  async function openAda(memberships: readonly unknown[] | undefined): Promise<HTMLElement> {
    const root = await openOrgPanel();
    routes.current.on("GET", "/admin/user", adaWith(memberships));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click($$(root, "tr.evo-admin-user-row")[0] as HTMLElement);
    return root;
  }

  const card = (root: HTMLElement): HTMLElement | undefined => $$(root, "section.evo-admin-card").find((section) => text(section.querySelector("h3")) === "Organisations");

  it("lists each with its role; a name opens the organisation", async () => {
    const root = await openAda(MEMBERSHIPS);
    const block = card(root) as HTMLElement;
    expect($$(block, "li").map((row) => text(row.querySelector("[data-evo-text-link]")))).toEqual(["Harbour Lights", "Kestrel"]);
    expect(text($$(block, "li")[0])).toContain("Admin");
    routes.current.on("GET", "/admin/organization", fullOrganization());
    await click($$(block, "[data-evo-text-link]")[0] as HTMLElement);
    expect(routes.current.to("GET", "/admin/organization")[0]?.query.get("organizationId")).toBe(ORG);
    expect(text($(root, ".evo-admin-user-header h2"))).toBe("Harbour Lights");
  });

  it("says when there are none", async () => {
    expect(text(card(await openAda([])))).toContain("Not a member of any organisation.");
  });

  it("shows no block when the answer carries no memberships", async () => {
    expect(card(await openAda(undefined))).toBeUndefined();
  });

  it("removes the user from one after a confirmation, and says why when the server refuses", async () => {
    const root = await openAda(MEMBERSHIPS);
    await click($(card(root) as HTMLElement, "button[aria-label='Remove Ada Lovelace from Kestrel']"));
    expect(text(dialog()?.querySelector("h2"))).toBe("Remove Ada Lovelace from Kestrel?");
    routes.current.on("POST", "/admin/organization/members/remove", DONE);
    routes.current.on("GET", "/admin/user", adaWith(MEMBERSHIPS.slice(0, 1)));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click(button(dialog() as HTMLElement, "Remove member"));
    expect(bodies("/admin/organization/members/remove")).toEqual([{ organizationId: "org_kestrel", userId: ADA }]);
    expect(text($(root, "[data-evo-toast-region]"))).toBe("Ada Lovelace removed from Kestrel");
    expect($$(card(root) as HTMLElement, "li")).toHaveLength(1);

    await click($(card(root) as HTMLElement, "button[aria-label='Remove Ada Lovelace from Harbour Lights']"));
    routes.current.on("POST", "/admin/organization/members/remove", reason("last_manager"));
    await click(button(dialog() as HTMLElement, "Remove member"));
    expect(dialog()).toBeNull();
    expect(text($(card(root) as HTMLElement, "[role=alert]"))).toBe(LAST_MANAGER);
  });
});

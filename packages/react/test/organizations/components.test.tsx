// The organisation components' behaviour: what each shows to a manager and to a plain member, signed in and out; that
// actions send what the routes take and say each refusal in its own sentence; that <Protect> only hides; and that an
// invitation's token leaves the address at once and travels only in request bodies.

import { Fragment, act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { AcceptInvitation, CreateOrganization, OrganizationProfile, OrganizationSwitcher, Protect } from "../../src/components/index.js";
import { ORGANIZATION_PENDING_KEY } from "../../src/components/organizations/pending.js";
import { defaultLocalization as en, formatMessage } from "../../src/localization/index.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import { type ApiReply, CONFIG, NOW, api, assign, click, currentPath, installComponents, locate, makeContext, meReply, mountWith, ok, refused, settle } from "../components/setup.js";

installComponents();

const ROLES = [
  { key: "admin", label: "Admin" },
  { key: "member", label: "Member" },
  { key: "billing", label: "Billing" },
];
const ORGS: PublicConfig = { ...CONFIG, organizations: { enabled: true, roles: ROLES } };
const MANAGE = ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"];
const READ = ["org:memberships:read"];
const ACTIVE = { id: "org_1", slug: "harbour-lights", role: "admin" };
const HARBOUR = { id: "org_1", name: "Harbour Lights", slug: "harbour-lights", imageUrl: null, createdAt: NOW - 86_400_000, memberCount: 3 };
const KESTREL = { id: "org_2", name: "Kestrel", slug: "kestrel", imageUrl: null, createdAt: NOW - 86_400_000, memberCount: 2 };
const MEMBERS = [
  { userId: "user_a", displayName: "Ada Lovelace", avatarUrl: null, role: "admin", createdAt: NOW - 86_400_000 * 9 },
  { userId: "user_b", displayName: "Tomasz Brandt", avatarUrl: null, role: "admin", createdAt: NOW - 86_400_000 * 8 },
  { userId: "user_c", displayName: "Owen Achterberg", avatarUrl: null, role: "member", createdAt: NOW - 86_400_000 * 7 },
];
// A made-up invitation token in the shape core writes: 43 base64url characters.
const INVITATION = `${"Ab3_".repeat(10)}xY-`;

const reason = (why: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: why } });
const at = (route: string): string => `${route}?organizationId=org_1`;
const bodyOf = (path: string, index = 0): unknown => JSON.parse(api.current.calls.filter((call) => call.method === "POST" && call.path === path)[index]?.body ?? "null");

function context(over: Partial<AuthContextValue> = {}): AuthContextValue {
  return makeContext({ publicConfig: ORGS, organization: ACTIVE, ...over }).value;
}

const listReply = (canCreate = true): ApiReply => ok({ organizations: [{ ...HARBOUR, role: "admin" }, { ...KESTREL, role: "member" }], canCreate });

function queueProfile(permissions: readonly string[], role = "admin"): void {
  api.current.on("GET", at("/organizations/detail"), ok({ organization: HARBOUR, role, permissions }));
  api.current.on("GET", at("/organizations/members"), ok({ members: MEMBERS, nextCursor: null }));
  if (permissions.includes("org:invitations:manage")) api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [], truncated: false }));
  if (permissions.includes("org:profile:delete")) api.current.on("GET", "/me", meReply());
}

async function type(element: Element | undefined, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("type: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const all = (root: ParentNode, selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)];
const alertText = (root: ParentNode): string[] => all(root, '[role="alert"]').map((element) => element.textContent ?? "");

describe("OrganizationSwitcher", () => {
  it("renders nothing and asks for nothing while organisations are off", async () => {
    const tab = await mountWith(makeContext({ organization: ACTIVE }).value, () => createElement(OrganizationSwitcher));
    expect(tab.container.innerHTML).toBe("");
    expect(api.current.calls).toEqual([]);
  });

  it("lists Personal and each organisation with its role; choosing one makes it active, Personal makes none", async () => {
    const setActiveOrganization = vi.fn<AuthContextValue["setActiveOrganization"]>(async () => ({ ok: true }));
    api.current.on("GET", "/organizations", listReply());
    const tab = await mountWith(context({ setActiveOrganization }), () => createElement(OrganizationSwitcher));
    await click(q(tab.container, "button.evo-org-trigger"));
    const items = all(tab.container, '[role="menuitemradio"]');
    expect(items.map((item) => item.querySelector("[data-evo-text]")?.textContent)).toEqual(["PersonalAda Lovelace", "Harbour LightsAdmin", "KestrelMember"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    await click(items[2] as HTMLElement);
    expect(setActiveOrganization).toHaveBeenLastCalledWith("org_2");
    await click(q(tab.container, "button.evo-org-trigger"));
    await click(all(tab.container, '[role="menuitemradio"]')[0] as HTMLElement);
    expect(setActiveOrganization).toHaveBeenLastCalledWith(null);
  });

  it("Personal shows the person mark, never the user's picture, in the trigger and in its row; an active organisation keeps its mark", async () => {
    const user = { id: "user_a", name: "Ada Lovelace", picture: "https://avatars.example.com/ada.png" };
    api.current.on("GET", "/organizations", listReply(), listReply());
    const tab = await mountWith(context({ user, organization: null }), () => createElement(OrganizationSwitcher));
    const trigger = q(tab.container, "button.evo-org-trigger");
    expect(trigger.querySelector("img")).toBeNull();
    expect(trigger.querySelector('.evo-org-mark[data-evo-blank] svg[data-evo-icon="user"]')).not.toBeNull();
    await click(trigger);
    const personal = all(tab.container, '[role="menuitemradio"]')[0] as HTMLElement;
    expect(personal.querySelector("img")).toBeNull();
    expect(personal.querySelector('.evo-org-mark[data-evo-blank] svg[data-evo-icon="user"]')).not.toBeNull();

    const active = await mountWith(context({ user }), () => createElement(OrganizationSwitcher));
    const activeTrigger = q(active.container, "button.evo-org-trigger");
    expect(activeTrigger.querySelector('svg[data-evo-icon="user"]')).toBeNull();
    expect(activeTrigger.querySelector(".evo-org-mark")?.textContent).toBe("HL");
  });

  it("offers Create organisation only when the server says the user may create one", async () => {
    for (const canCreate of [true, false]) {
      api.current.on("GET", "/organizations", listReply(canCreate));
      const tab = await mountWith(context(), () => createElement(OrganizationSwitcher));
      await click(q(tab.container, "button.evo-org-trigger"));
      expect(all(tab.container, '[role="menuitem"]').some((item) => item.textContent === en.orgCreate)).toBe(canCreate);
      await tab.unmount();
    }
  });

  it("says so when the list cannot load", async () => {
    api.current.on("GET", "/organizations", refused(503, "unavailable"));
    const tab = await mountWith(context({ organization: null }), () => createElement(OrganizationSwitcher));
    await click(q(tab.container, "button.evo-org-trigger"));
    expect(tab.container.textContent).toContain(en.orgListFailed);
  });

  it("Manage goes to organizationProfileUrl when the app gives one", async () => {
    api.current.on("GET", "/organizations", listReply());
    const tab = await mountWith(context(), () => createElement(OrganizationSwitcher, { organizationProfileUrl: "/organization" }));
    await click(q(tab.container, "button.evo-org-trigger"));
    await click(all(tab.container, '[role="menuitem"]')[0] as HTMLElement);
    expect(assign).toHaveBeenCalledWith("/organization");
  });

  it("the organisation's dialog, closed by leaving it, does not open again when another organisation is made active", async () => {
    api.current.on("GET", "/organizations", listReply(), listReply());
    queueProfile(READ, "member");
    const tab = await mountWith(context(), () => createElement(OrganizationSwitcher));
    await click(q(tab.container, "button.evo-org-trigger"));
    await click(all(tab.container, '[role="menuitem"]')[0] as HTMLElement);
    expect(tab.container.querySelector("dialog")).not.toBeNull();
    // Leaving (or deleting) from inside the dialog makes no organisation active.
    await tab.setContext(context({ organization: null }));
    expect(tab.container.querySelector("dialog")).toBeNull();
    await tab.setContext(context({ organization: { id: "org_2", slug: "kestrel", role: "member" } }));
    await settle();
    expect(tab.container.querySelector("dialog")).toBeNull();
  });

  // Regression: the switcher loaded its list once, so after a rename or a delete on the profile page beside it, it kept
  // the old name and offered the deleted organisation until a reload.
  it("a rename or a delete on the profile page beside it shows in the switcher at once", async () => {
    const renamed = { ...HARBOUR, name: "Harbour Lights Studio" };
    api.current.on("GET", "/organizations", listReply(), ok({ organizations: [{ ...renamed, role: "admin" }, { ...KESTREL, role: "member" }], canCreate: true }));
    const afterDelete = api.current.hold("GET", "/organizations");
    queueProfile(MANAGE);
    const tab = await mountWith(context(), () => createElement(Fragment, null, createElement(OrganizationSwitcher), createElement(OrganizationProfile)));
    const trigger = (): HTMLElement => q(tab.container, "button.evo-org-trigger");
    expect(trigger().textContent).toContain("Harbour Lights");
    await click(all(tab.container, '[role="tab"]')[2] as HTMLElement);
    await type(all(tab.container, "[data-evo-settings] input")[0], renamed.name);
    api.current.on("POST", "/organizations/update", ok({ organization: renamed }));
    await click(q(tab.container, "[data-evo-settings] button[type=submit]"));
    expect(trigger().textContent).toContain(renamed.name);
    api.current.on("POST", "/organizations/delete", ok({}));
    await click(q(tab.container, "button.evo-delete-button"));
    await click(q(tab.container, "dialog .evo-confirm-button"));
    expect(tab.container.textContent).toContain(formatMessage(en.orgDeleted, { name: renamed.name }));
    // The delete makes no organisation active, as the provider's new token says, before the list answers.
    await tab.setContext(context({ organization: null }));
    await act(async () => afterDelete(ok({ organizations: [{ ...KESTREL, role: "member" }], canCreate: true })));
    await settle();
    await click(trigger());
    expect(all(tab.container, '[role="menuitemradio"]').map((item) => item.querySelector("[data-evo-text]")?.textContent)).toEqual(["PersonalAda Lovelace", "KestrelMember"]);
    expect(api.current.count("GET", "/organizations")).toBe(3);
  });
});

describe("CreateOrganization", () => {
  async function open(over: Partial<AuthContextValue> = {}, props: Record<string, unknown> = {}) {
    api.current.on("GET", "/organizations", listReply(), listReply());
    return mountWith(context({ organization: null, ...over }), () => createElement(CreateOrganization, { onClose: () => undefined, ...props }));
  }

  it("the slug follows the name until it is edited", async () => {
    const tab = await open();
    const [name, slug] = all(tab.container, "dialog input");
    await type(name, "Saltmarsh & Press");
    expect((slug as HTMLInputElement).value).toBe("saltmarsh-and-press");
    await type(slug, "saltmarsh");
    await type(name, "Saltmarsh Press Ltd");
    expect((slug as HTMLInputElement).value).toBe("saltmarsh");
  });

  it("a taken slug is said under the slug after Create, with nothing checked beforehand", async () => {
    const tab = await open();
    await type(all(tab.container, "dialog input")[0], "Harbour Lights");
    expect(api.current.count("POST", "/organizations")).toBe(0);
    api.current.on("POST", "/organizations", reason("slug_taken"));
    await click(q(tab.container, "button[type=submit]"));
    expect(bodyOf("/organizations")).toEqual({ name: "Harbour Lights", slug: "harbour-lights" });
    expect(q(tab.container, "[data-evo-error]").textContent).toBe(formatMessage(en.orgSlugTaken, { slug: "harbour-lights" }));
  });

  it("on success makes the new organisation active, then tells the app and closes", async () => {
    const order: string[] = [];
    const setActiveOrganization = vi.fn<AuthContextValue["setActiveOrganization"]>(async () => {
      order.push("active");
      return { ok: true };
    });
    const onCreated = vi.fn(() => order.push("created"));
    const onClose = vi.fn(() => order.push("closed"));
    const tab = await open({ setActiveOrganization }, { onCreated, onClose });
    await type(all(tab.container, "dialog input")[0], "Saltmarsh Press");
    api.current.on("POST", "/organizations", ok({ organization: { ...HARBOUR, id: "org_9", name: "Saltmarsh Press", slug: "saltmarsh-press", memberCount: 1 }, role: "admin" }));
    api.current.on("GET", "/organizations", listReply());
    await click(q(tab.container, "button[type=submit]"));
    expect(setActiveOrganization).toHaveBeenCalledWith("org_9");
    expect(onCreated).toHaveBeenCalledWith({ id: "org_9", name: "Saltmarsh Press", slug: "saltmarsh-press", role: "admin", roleLabel: "Admin" });
    expect(order).toEqual(["active", "created", "closed"]);
  });
});

describe("OrganizationProfile", () => {
  async function profile(permissions: readonly string[], role = "admin") {
    queueProfile(permissions, role);
    return mountWith(context(), () => createElement(OrganizationProfile));
  }

  it("a manager gets the tabs, a role menu on each member and Remove on everyone but themself", async () => {
    const tab = await profile(MANAGE);
    expect(all(tab.container, '[role="tab"]').map((element) => element.textContent?.replace(/\d+$/, ""))).toEqual([en.orgMembersTab, en.orgInvitationsTab, en.orgSettingsTab]);
    expect(all(tab.container, ".evo-role-button")).toHaveLength(3);
    expect(all(tab.container, ".evo-member-row .evo-revoke-button").map((button) => button.getAttribute("aria-label"))).toEqual([
      formatMessage(en.orgRemoveLabel, { name: "Tomasz Brandt" }),
      formatMessage(en.orgRemoveLabel, { name: "Owen Achterberg" }),
    ]);
  });

  it("what a person may do comes from the server's permissions, not the role's name: an admin key with read only is read-only", async () => {
    const tab = await profile(READ, "admin");
    expect(all(tab.container, '[role="tab"]')).toHaveLength(0);
    expect(all(tab.container, ".evo-role-button")).toHaveLength(0);
    expect(all(tab.container, ".evo-member-row .evo-revoke-button")).toHaveLength(0);
    expect(tab.container.textContent).toContain(en.orgReadOnly);
    expect(q(tab.container, "[data-evo-leave] button").textContent).toBe(en.orgLeave);
  });

  it("a role change sends the member and the role; last_manager is said in its own sentence", async () => {
    const tab = await profile(MANAGE);
    api.current.on("POST", "/organizations/members/role", reason("last_manager"));
    await click(all(tab.container, ".evo-role-button")[1] as HTMLElement);
    await click(all(tab.container, "[data-evo-role-menu] button")[1] as HTMLElement);
    expect(bodyOf("/organizations/members/role")).toEqual({ organizationId: "org_1", userId: "user_b", role: "member" });
    expect(alertText(tab.container)).toEqual([en.orgRefusedLastManager]);
  });

  it("forbidden says the permissions changed and loads what the person may do again", async () => {
    const tab = await profile(MANAGE);
    api.current.on("GET", at("/organizations/detail"), ok({ organization: HARBOUR, role: "member", permissions: READ }));
    api.current.on("GET", at("/organizations/members"), ok({ members: MEMBERS, nextCursor: null }));
    api.current.on("POST", "/organizations/members/role", reason("forbidden"));
    await click(all(tab.container, ".evo-role-button")[2] as HTMLElement);
    await click(all(tab.container, "[data-evo-role-menu] button")[0] as HTMLElement);
    expect(alertText(tab.container)).toEqual([en.orgRefusedForbidden]);
    expect(api.current.count("GET", at("/organizations/detail"))).toBe(2);
    expect(all(tab.container, ".evo-role-button")).toHaveLength(0);
  });

  it("Save sends only what changed", async () => {
    const tab = await profile(MANAGE);
    await click(all(tab.container, '[role="tab"]')[2] as HTMLElement);
    await type(all(tab.container, "[data-evo-settings] input")[0], "Harbour Lights Studio");
    api.current.on("POST", "/organizations/update", ok({ organization: { ...HARBOUR, name: "Harbour Lights Studio" } }));
    await click(q(tab.container, "[data-evo-settings] button[type=submit]"));
    expect(bodyOf("/organizations/update")).toEqual({ organizationId: "org_1", name: "Harbour Lights Studio" });
    expect(tab.container.textContent).toContain(en.orgSaved);
  });

  it("deleting waits for the confirmation, then goes to confirm identity with the pending delete kept in this tab", async () => {
    locate("/organization");
    const tab = await profile(MANAGE);
    await click(all(tab.container, '[role="tab"]')[2] as HTMLElement);
    await click(q(tab.container, "button.evo-delete-button"));
    expect(api.current.count("POST", "/organizations/delete")).toBe(0);
    api.current.on("POST", "/organizations/delete", refused(403, "reverification_required"));
    await click(q(tab.container, "dialog .evo-confirm-button"));
    const pending = JSON.parse(sessionStorage.getItem(ORGANIZATION_PENDING_KEY) ?? "{}") as Record<string, unknown>;
    expect(pending).toMatchObject({ me: "user_a", organizationId: "org_1" });
    const target = `/organization?evo_reverified=organization-${String(pending.nonce)}`;
    expect(assign).toHaveBeenCalledWith(`${CONFIG.basePath}/github/start?intent=reverify&redirect=${encodeURIComponent(target)}`);
  });

  // Regression: a person with an authenticator was sent to the provider, which the server refuses for them.
  it("a person with an authenticator confirms with its code inside the delete dialog, never the provider, and the delete is sent again", async () => {
    api.current.on("GET", at("/organizations/detail"), ok({ organization: HARBOUR, role: "admin", permissions: MANAGE }));
    api.current.on("GET", at("/organizations/members"), ok({ members: MEMBERS, nextCursor: null }));
    api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [], truncated: false }));
    const me = meReply() as { status: number; body: Record<string, unknown> };
    api.current.on("GET", "/me", { ...me, body: { ...me.body, secondFactor: { authenticator: true, backupCodesRemaining: 7, enabledAt: NOW - 86_400_000 } } });
    const tab = await mountWith(context({ publicConfig: { ...ORGS, secondFactor: { enabled: true, required: false } } }), () => createElement(OrganizationProfile));
    await click(all(tab.container, '[role="tab"]')[2] as HTMLElement);
    await click(q(tab.container, "button.evo-delete-button"));
    api.current.on("POST", "/organizations/delete", refused(403, "reverification_required"));
    await click(q(tab.container, "dialog .evo-confirm-button"));
    expect(assign).not.toHaveBeenCalled();
    const box = q(tab.container, "dialog[open]");
    const choices = all(box, "[data-evo-choices] .evo-provider-button");
    expect(choices.map((choice) => choice.textContent)).toEqual(["Use your authenticator app", "Use a backup code"]);
    await click(choices[0] as HTMLElement);
    await type(box.querySelector("input[autocomplete=one-time-code]") ?? undefined, "123456");
    api.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: "a.b.c", expiresAt: NOW }));
    api.current.on("POST", "/organizations/delete", ok({ done: true }));
    await click(q(box, ".evo-dialog-footer button[type=submit]"));
    expect(api.current.calls.filter((call) => call.method === "POST").map((call) => call.path)).toEqual(["/organizations/delete", "/second-factor/reverify", "/organizations/delete"]);
    expect(bodyOf("/second-factor/reverify")).toEqual({ method: "authenticator", code: "123456" });
  });

  // Regression: the return was read only by the Settings tab, so the person landed on Members with nothing open and the
  // markers still in the address until they opened Settings themselves.
  it("back from confirming identity, on a page of its own and in the switcher's dialog, the delete's confirmation is open at once and the markers are gone", async () => {
    const nonce = "Kq7_x2Lm9PzR4tVb8NcW1y";
    const cases = [
      { address: `/organization?tab=org&evo_reverified=organization-${nonce}`, ui: () => createElement(OrganizationProfile) },
      { address: `/dashboard?tab=org&evo_reverified=organization-${nonce}&evo_profile=organization`, ui: () => createElement(OrganizationSwitcher) },
    ];
    for (const { address, ui } of cases) {
      sessionStorage.setItem(ORGANIZATION_PENDING_KEY, JSON.stringify({ me: "user_a", organizationId: "org_1", nonce, expiresAt: Date.now() + 600_000 }));
      locate(address);
      api.current.on("GET", "/organizations", listReply());
      queueProfile(MANAGE);
      const tab = await mountWith(context(), ui);
      const confirmation = all(tab.container, "dialog").find((dialog) => dialog.textContent?.includes(formatMessage(en.orgDeleteConfirmTitle, { name: "Harbour Lights" })));
      expect(confirmation?.textContent, address).toContain(formatMessage(en.orgDeleteReturned, { provider: "GitHub", name: "Harbour Lights" }));
      expect(q(tab.container, '[role="tab"][aria-selected="true"]').textContent).toBe(en.orgSettingsTab);
      expect(currentPath()).toBe(`${address.split("?")[0]}?tab=org`);
      expect(sessionStorage.getItem(ORGANIZATION_PENDING_KEY)).toBeNull();
      // The delete itself still waits for a click.
      expect(api.current.count("POST", "/organizations/delete")).toBe(0);
      await tab.unmount();
    }
  });
});

describe("the Invitations tab", () => {
  async function invitations(over: Partial<AuthContextValue> = {}) {
    queueProfile(MANAGE);
    const tab = await mountWith(context(over), () => createElement(OrganizationProfile));
    await click(all(tab.container, '[role="tab"]')[1] as HTMLElement);
    await click(q(tab.container, "[data-evo-invitations] button.evo-button"));
    return tab;
  }

  it("creates a link for a role and an expiry and shows it once; after Done it is gone from the page and from storage", async () => {
    const tab = await invitations();
    const url = `https://app.example.com/invite?evo_invitation=${INVITATION}`;
    const made = { id: "inv_1", role: "member", invitedBy: "user_a", createdAt: NOW, expiresAt: NOW + 7 * 86_400_000 };
    api.current.on("POST", "/organizations/invitations/create", ok({ invitation: made, url }));
    api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [made], truncated: false }));
    await click(q(tab.container, "dialog button[type=submit]"));
    expect(bodyOf("/organizations/invitations/create")).toEqual({ organizationId: "org_1", role: "member", expiresInSeconds: 7 * 86_400 });
    expect(q(tab.container, ".evo-link-box output").textContent).toBe(url);
    await click(all(tab.container, "dialog .evo-button").find((button) => button.textContent === en.orgDone) as HTMLElement);
    expect(tab.container.innerHTML).not.toContain(INVITATION);
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(INVITATION);
    expect(all(tab.container, ".evo-invitation-row")).toHaveLength(1);
  });

  it("offers no address field while the server sends no email", async () => {
    const tab = await invitations();
    expect(tab.container.querySelector("dialog input[type=email]")).toBeNull();
  });

  it("with emailDelivery, an optional address goes with the create request when filled, none when empty, and the link is shown either way", async () => {
    const url = `https://app.example.com/invite?evo_invitation=${INVITATION}`;
    const made = { id: "inv_1", role: "member", invitedBy: "user_a", createdAt: NOW, expiresAt: NOW + 7 * 86_400_000 };
    const tab = await invitations({ publicConfig: { ...ORGS, emailDelivery: true } });
    const field = q(tab.container, "dialog input[type=email]");
    expect(q(tab.container, `label[for="${field.id}"]`).textContent).toBe(`${en.orgInviteTo}${en.orgInviteToOptional}`);
    await type(field, "jun.park@");
    await click(q(tab.container, "dialog button[type=submit]"));
    expect(api.current.count("POST", "/organizations/invitations/create")).toBe(0);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    await type(field, "jun.park@example.test");
    api.current.on("POST", "/organizations/invitations/create", ok({ invitation: made, url }));
    api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [made], truncated: false }));
    await click(q(tab.container, "dialog button[type=submit]"));
    expect(bodyOf("/organizations/invitations/create")).toEqual({ organizationId: "org_1", role: "member", expiresInSeconds: 7 * 86_400, email: "jun.park@example.test" });
    expect(q(tab.container, ".evo-link-box output").textContent).toBe(url);
    expect(q(tab.container, "dialog .evo-banner b").textContent).toBe(formatMessage(en.orgLinkSentTitle, { address: "jun.park@example.test" }));
    await click(all(tab.container, "dialog .evo-button").find((button) => button.textContent === en.orgDone) as HTMLElement);

    await click(q(tab.container, "[data-evo-invitations] [data-evo-intro] button.evo-button"));
    api.current.on("POST", "/organizations/invitations/create", ok({ invitation: made, url }));
    api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [made], truncated: false }));
    await click(q(tab.container, "dialog button[type=submit]"));
    expect(bodyOf("/organizations/invitations/create", 1)).toEqual({ organizationId: "org_1", role: "member", expiresInSeconds: 7 * 86_400 });
    expect(q(tab.container, ".evo-link-box output").textContent).toBe(url);
    expect(q(tab.container, "dialog .evo-banner b").textContent).toBe(en.orgLinkWarnTitle);
  });

  it("role_above_own is said in its own sentence", async () => {
    const tab = await invitations();
    api.current.on("POST", "/organizations/invitations/create", reason("role_above_own"));
    await click(q(tab.container, "dialog button[type=submit]"));
    expect(alertText(tab.container)).toEqual([en.orgRefusedRoleAboveOwn]);
  });
});

describe("AcceptInvitation", () => {
  const preview = ok({ organizationName: "Harbour Lights", role: "member" });

  it("removes the token from the address at once and sends it only in the preview's body", async () => {
    locate(`/invite?evo_invitation=${INVITATION}&from=mail#top`);
    const answer = api.current.hold("POST", "/invitations/preview");
    const tab = await mountWith(context({ organization: null }), () => createElement(AcceptInvitation));
    expect(currentPath()).toBe("/invite?from=mail#top");
    expect(bodyOf("/invitations/preview")).toEqual({ token: INVITATION });
    answer(preview);
    await settle();
    expect(tab.container.textContent).toContain(formatMessage(en.inviteJoin, { name: "Harbour Lights" }));
    expect(api.current.calls.every((call) => !call.path.includes(INVITATION))).toBe(true);
  });

  it("signed out, shows the sign-in card coming back to this page without the token, and keeps the token across the sign-in", async () => {
    locate(`/invite?evo_invitation=${INVITATION}`);
    api.current.on("POST", "/invitations/preview", preview, preview);
    const signedOut = context({ isSignedIn: false, userId: null, sessionId: null, user: null, organization: null });
    const first = await mountWith(signedOut, () => createElement(AcceptInvitation));
    await click(q(first.container, "button.evo-provider-button"));
    const started = String(assign.mock.calls[0]?.[0]);
    expect(started).not.toContain(INVITATION);
    expect(new URL(started, location.origin).searchParams.get("redirect")).toBe("/invite");
    await first.unmount();
    // Back from the provider: the address has no token; this tab still has it.
    const second = await mountWith(context({ organization: null }), () => createElement(AcceptInvitation));
    expect(bodyOf("/invitations/preview", 1)).toEqual({ token: INVITATION });
    expect(second.container.textContent).toContain(en.inviteAccept);
  });

  it("accepting sends the token in the body, makes the organisation active, forgets the token and goes on", async () => {
    locate(`/invite?evo_invitation=${INVITATION}`);
    api.current.on("POST", "/invitations/preview", preview);
    const setActiveOrganization = vi.fn<AuthContextValue["setActiveOrganization"]>(async () => ({ ok: true }));
    const tab = await mountWith(context({ organization: null, setActiveOrganization }), () => createElement(AcceptInvitation, { afterAcceptUrl: "/projects" }));
    api.current.on("POST", "/invitations/accept", ok({ organization: HARBOUR, role: "member" }));
    await click(q(tab.container, ".evo-card > button.evo-button"));
    expect(bodyOf("/invitations/accept")).toEqual({ token: INVITATION });
    expect(setActiveOrganization).toHaveBeenCalledWith("org_1");
    expect(assign).toHaveBeenCalledWith("/projects");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(INVITATION);
  });

  it("a token of the wrong shape is a link that does not work, with nothing sent", async () => {
    locate("/invite?evo_invitation=short");
    const tab = await mountWith(context({ organization: null }), () => createElement(AcceptInvitation));
    expect(tab.container.textContent).toContain(en.inviteInvalidTitle);
    expect(api.current.calls).toEqual([]);
    expect(currentPath()).toBe("/invite");
  });
});

describe("Protect", () => {
  const guarded = (props: Record<string, unknown>) => () => createElement(Protect, props, createElement("p", null, "secret"));
  const detail = (permissions: readonly string[]): ApiReply => ok({ organization: HARBOUR, role: "admin", permissions });

  it("shows its children only when the role holds the permission and is the role named", async () => {
    const cases: [Record<string, unknown>, readonly string[], boolean][] = [
      [{ permission: "reports:read" }, ["reports:read"], true],
      [{ permission: "reports:read" }, ["org:memberships:read"], false],
      [{ permission: "reports:read", role: "admin" }, ["reports:read"], true],
      [{ permission: "reports:read", role: "member" }, ["reports:read"], false],
    ];
    for (const [props, permissions, shown] of cases) {
      api.current.on("GET", at("/organizations/detail"), detail(permissions));
      const tab = await mountWith(context(), guarded(props));
      expect(tab.container.textContent, JSON.stringify(props)).toBe(shown ? "secret" : "");
      await tab.unmount();
    }
  });

  // Regression: the detail was loaded once per organisation, so a member made admin by someone else kept the member's
  // view until a reload, though the refreshed token named the new role.
  it("a role changed by someone else shows once the refreshed token names it, with no reload; a refresh with the same role asks nothing", async () => {
    const member = { ...ACTIVE, role: "member" };
    const asMember = ok({ organization: HARBOUR, role: "member", permissions: READ });
    const asAdmin = ok({ organization: HARBOUR, role: "admin", permissions: MANAGE });
    const membersReply = ok({ members: MEMBERS, nextCursor: null });
    const base = context({ organization: member });
    const ui = () => createElement(Fragment, null, createElement(Protect, { permission: "org:profile:manage" }, createElement("p", null, "secret")), createElement(OrganizationProfile));
    const details = () => api.current.count("GET", at("/organizations/detail"));
    api.current.on("GET", at("/organizations/detail"), asMember, asMember);
    api.current.on("GET", at("/organizations/members"), membersReply);
    const tab = await mountWith(base, ui);
    expect(tab.container.textContent).not.toContain("secret");
    expect(all(tab.container, '[role="tab"]')).toHaveLength(0);
    expect(details()).toBe(2);

    // An ordinary refresh: a new token, the same role.
    await tab.setContext({ ...base, organization: { ...member } });
    await settle();
    expect(details()).toBe(2);

    // Made admin: the refreshed token names the new role, and both the hook and the profile load the detail again.
    api.current.on("GET", at("/organizations/detail"), asAdmin, asAdmin);
    api.current.on("GET", at("/organizations/members"), membersReply);
    api.current.on("GET", at("/organizations/invitations"), ok({ invitations: [], truncated: false }));
    api.current.on("GET", "/me", meReply());
    await tab.setContext({ ...base, organization: ACTIVE });
    await settle();
    expect(details()).toBe(4);
    expect(tab.container.textContent).toContain("secret");
    expect(all(tab.container, '[role="tab"]').map((element) => element.textContent?.replace(/\d+$/, ""))).toEqual([en.orgMembersTab, en.orgInvitationsTab, en.orgSettingsTab]);

    // Made member again: what the admin role allowed goes.
    api.current.on("GET", at("/organizations/detail"), asMember, asMember);
    api.current.on("GET", at("/organizations/members"), membersReply);
    await tab.setContext({ ...base, organization: member });
    await settle();
    expect(tab.container.textContent).not.toContain("secret");
    expect(all(tab.container, '[role="tab"]')).toHaveLength(0);
    expect(api.current.unexpected).toEqual([]);
  });

  it("shows nothing while loading, with no active organisation, or with organisations off", async () => {
    api.current.hold("GET", at("/organizations/detail"));
    const loading = await mountWith(context(), guarded({}));
    expect(loading.container.textContent).toBe("");
    const none = await mountWith(context({ organization: null }), guarded({}));
    expect(none.container.textContent).toBe("");
    const off = await mountWith(makeContext({ organization: ACTIVE }).value, guarded({}));
    expect(off.container.textContent).toBe("");
  });
});

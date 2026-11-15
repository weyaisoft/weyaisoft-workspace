// Every state of the organisation components, rendered one by one for the same scans as the other components' states:
// no style attribute or inline script, classNames beside every default, every visible string from the localization.

import { act, createElement } from "react";

import { AcceptInvitation, CreateOrganization, OrganizationProfile, OrganizationSwitcher } from "../../src/components/index.js";
import { ORGANIZATION_PENDING_KEY } from "../../src/components/organizations/pending.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import type { Rendered, StateData } from "./states.js";
import { type ApiReply, NONCE, NOW, api, click, locate, makeContext, meReply, mountWith, ok, refused, settle } from "./setup.js";

/** The organisation data a state shows: three roles (the first manages), two organisations, three other members. */
export interface OrgData {
  readonly roles: readonly [{ key: string; label: string }, { key: string; label: string }, { key: string; label: string }];
  /** The second name is longer than the switcher repeats in Manage. */
  readonly names: readonly [string, string];
  readonly slugs: readonly [string, string];
  readonly members: readonly [string, string, string];
  /** A name a valid name can be changed to. */
  readonly rename: string;
  readonly inviteUrl: string;
}

export const ENGLISH_ORGS: OrgData = {
  roles: [
    { key: "admin", label: "Admin" },
    { key: "member", label: "Member" },
    { key: "billing", label: "Billing" },
  ],
  names: ["Harbour Lights Studio", "Northern Rivers Community Housing Association"],
  slugs: ["harbour-lights", "northern-rivers"],
  members: ["Tomasz Brandt", "Priya Raman", "Owen Achterberg"],
  rename: "Harbour Lights",
  inviteUrl: `https://app.example.com/invite?evo_invitation=${"q".repeat(43)}`,
};

const ORG_1 = "org_1";
const ORG_2 = "org_2";
const MANAGE = ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"];
const READ = ["org:memberships:read"];

const orgs = (data: StateData): OrgData => data.organizations ?? ENGLISH_ORGS;
const me = (data: StateData): string => data.userId ?? "user_a";

function orgConfig(data: StateData): PublicConfig {
  return { ...data.config, organizations: { enabled: true, roles: [...orgs(data).roles] } };
}

function context(data: StateData, over: Partial<AuthContextValue> = {}): AuthContextValue {
  const user = { id: me(data), name: data.name, picture: null };
  const o = orgs(data);
  return makeContext({
    userId: user.id,
    user,
    publicConfig: orgConfig(data),
    appearance: data.appearance,
    localization: data.localization,
    organization: { id: ORG_1, slug: o.slugs[0], role: o.roles[0].key },
    ...over,
  }).value;
}

const signedOut = (data: StateData): AuthContextValue => context(data, { isSignedIn: false, userId: null, sessionId: null, user: null, organization: null });

// ---- what the routes answer -----------------------------------------------------------------------------------------

function profileOf(data: StateData, index: 0 | 1, memberCount = 4): Record<string, unknown> {
  const o = orgs(data);
  return { id: index === 0 ? ORG_1 : ORG_2, name: o.names[index], slug: o.slugs[index], imageUrl: null, createdAt: NOW - 86_400_000 * 250, memberCount };
}

function listReply(data: StateData, count: 0 | 2 = 2, canCreate = true): ApiReply {
  const o = orgs(data);
  const entries = [
    { ...profileOf(data, 0), role: o.roles[0].key },
    { ...profileOf(data, 1), role: o.roles[1].key },
  ];
  return ok({ organizations: entries.slice(0, count), canCreate });
}

const detailReply = (data: StateData, permissions: readonly string[], memberCount = 4, index: 0 | 1 = 0): ApiReply =>
  ok({ organization: profileOf(data, index, memberCount), role: orgs(data).roles[permissions === MANAGE ? 0 : 1].key, permissions });

function membersReply(data: StateData, alone = false): ApiReply {
  const o = orgs(data);
  const mine = { userId: me(data), displayName: data.name, avatarUrl: null, role: o.roles[0].key, createdAt: NOW - 86_400_000 * 250 };
  const others = o.members.map((name, i) => ({ userId: `user_${i + 2}`, displayName: name, avatarUrl: null, role: o.roles[i === 0 ? 0 : i].key, createdAt: NOW - 86_400_000 * (200 - i * 50) }));
  return ok({ members: alone ? [mine] : [mine, ...others], nextCursor: null });
}

/** Two open invitations: one the signed-in user made, one made by someone no longer a member. */
function invitationsOf(data: StateData): Record<string, unknown>[] {
  const o = orgs(data);
  return [
    { id: "inv_1", role: o.roles[1].key, invitedBy: me(data), createdAt: NOW - 86_400_000 * 2, expiresAt: NOW + 86_400_000 * 5 },
    { id: "inv_2", role: o.roles[2].key, invitedBy: "user_gone", createdAt: NOW - 3_600_000, expiresAt: NOW + 86_400_000 * 30 },
  ];
}

const invitationsReply = (data: StateData, count: 0 | 2 = 2, truncated = false): ApiReply => ok({ invitations: invitationsOf(data).slice(0, count), truncated });

const path = (route: string, id = ORG_1): string => `${route}?organizationId=${id}`;
const reason = (why: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: why } });

interface ProfileQueue {
  readonly permissions?: readonly string[];
  readonly invitations?: 0 | 2;
  readonly truncated?: boolean;
  readonly alone?: boolean;
  /** How many times each list is answered: a reload after an action asks again. */
  readonly times?: number;
}

/** The answers OrganizationProfile asks for: detail, the members, the invitations, and GET /me for the danger zone. */
function queueProfile(data: StateData, queue: ProfileQueue = {}): void {
  const permissions = queue.permissions ?? MANAGE;
  const times = queue.times ?? 1;
  const alone = queue.alone === true;
  for (let i = 0; i < times; i++) {
    api.current.on("GET", path("/organizations/detail"), detailReply(data, permissions, alone ? 1 : 4));
    api.current.on("GET", path("/organizations/members"), membersReply(data, alone));
    if (permissions.includes("org:invitations:manage")) api.current.on("GET", path("/organizations/invitations"), invitationsReply(data, queue.invitations ?? 2, queue.truncated === true));
  }
  if (permissions.includes("org:profile:delete")) api.current.on("GET", "/me", meReply([{ provider: data.config.providers[0]?.id ?? "github", login: data.login }], me(data)));
}

// ---- interaction ----------------------------------------------------------------------------------------------------

const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};

/** Types into a controlled input as the browser does: the value changes, then an input event bubbles. */
async function type(element: Element, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("type: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

const inputs = (root: ParentNode): HTMLInputElement[] => [...root.querySelectorAll<HTMLInputElement>("dialog input, [data-evo-settings] input")];
const tab = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>('[role="tab"]')[index] as HTMLElement;
const submit = (root: ParentNode): HTMLElement => q(root, "button[type=submit]");

async function profile(data: StateData, queue: ProfileQueue = {}): Promise<Rendered> {
  queueProfile(data, queue);
  return mountWith(context(data), () => createElement(OrganizationProfile));
}

async function onTab(data: StateData, index: 1 | 2, queue: ProfileQueue = {}): Promise<Rendered> {
  const rendered = await profile(data, queue);
  await click(tab(rendered.container, index));
  return rendered;
}

/** The role menu of the second member, a fellow manager. */
const roleButton = (root: ParentNode): HTMLElement => root.querySelectorAll<HTMLElement>(".evo-role-button")[1] as HTMLElement;

/** Picks the third role for the second member, with the route's answer. */
async function changeRole(data: StateData, reply: ApiReply | "hold", queue: ProfileQueue = {}): Promise<Rendered> {
  const rendered = await profile(data, { ...queue, times: 2 });
  if (reply === "hold") api.current.hold("POST", "/organizations/members/role");
  else api.current.on("POST", "/organizations/members/role", reply);
  await click(roleButton(rendered.container));
  await click(rendered.container.querySelectorAll<HTMLElement>("[data-evo-role-menu] button")[2] as HTMLElement);
  return rendered;
}

const removeButton = (root: ParentNode): HTMLElement => q(root, ".evo-member-row .evo-revoke-button");
const leaveButton = (root: ParentNode): HTMLElement => q(root, "[data-evo-leave] button");
const confirmButton = (root: ParentNode): HTMLElement => q(root, "dialog .evo-confirm-button");

async function confirmed(data: StateData, opener: (root: ParentNode) => HTMLElement, method: string, reply: ApiReply | "hold"): Promise<Rendered> {
  const rendered = await profile(data, { times: 2 });
  if (reply === "hold") api.current.hold("POST", method);
  else api.current.on("POST", method, reply);
  await click(opener(rendered.container));
  await click(confirmButton(rendered.container));
  return rendered;
}

const createInvitationButton = (root: ParentNode): HTMLElement => q(root, "[data-evo-invitations] button.evo-button");

async function inviting(data: StateData): Promise<Rendered> {
  const rendered = await onTab(data, 1);
  await click(createInvitationButton(rendered.container));
  return rendered;
}

async function invite(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const rendered = await inviting(data);
  if (reply === "hold") api.current.hold("POST", "/organizations/invitations/create");
  else api.current.on("POST", "/organizations/invitations/create", reply);
  // A link made reloads the list, which now holds it first.
  if (reply !== "hold" && reply !== "network-error" && reply.status === 200) api.current.on("GET", path("/organizations/invitations"), ok({ invitations: [madeInvitation(data), ...invitationsOf(data)], truncated: false }));
  await click(submit(q(rendered.container, "dialog")));
  return rendered;
}

/** The data with the server able to send email, so the invitation form has its address field. */
const withEmail = (data: StateData): StateData => ({ ...data, config: { ...data.config, emailDelivery: true } });
/** An address in the user's script, so no Latin letter of it is taken for a hard-coded string. */
const INVITE_ADDRESS = "почта@пример.рф";

/** The form with the address field, the address typed, and Create link pressed. */
async function inviteTo(data: StateData, address: string, reply: ApiReply | null): Promise<Rendered> {
  const rendered = await inviting(withEmail(data));
  const dialog = q(rendered.container, "dialog");
  await type(q(dialog, "input[type=email]"), address);
  if (reply !== null) {
    api.current.on("POST", "/organizations/invitations/create", reply);
    api.current.on("GET", path("/organizations/invitations"), ok({ invitations: [madeInvitation(data), ...invitationsOf(data)], truncated: false }));
  }
  await click(submit(dialog));
  return rendered;
}

const madeInvitation = (data: StateData): Record<string, unknown> => ({ id: "inv_3", role: orgs(data).roles[1].key, invitedBy: me(data), createdAt: NOW, expiresAt: NOW + 86_400_000 * 7 });
const madeReply = (data: StateData): ApiReply => ok({ invitation: madeInvitation(data), url: orgs(data).inviteUrl });

async function revoke(data: StateData, reply: ApiReply | "hold" | null): Promise<Rendered> {
  const rendered = await onTab(data, 1, { times: 2 });
  await click(rendered.container.querySelectorAll<HTMLElement>(".evo-invitation-row .evo-revoke-button")[1] as HTMLElement);
  if (reply === null) return rendered;
  if (reply === "hold") api.current.hold("POST", "/organizations/invitations/revoke");
  else api.current.on("POST", "/organizations/invitations/revoke", reply);
  await click(confirmButton(rendered.container));
  return rendered;
}

async function save(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const rendered = await onTab(data, 2);
  await type(inputs(rendered.container)[0] as HTMLInputElement, orgs(data).rename);
  if (reply === "hold") api.current.hold("POST", "/organizations/update");
  else api.current.on("POST", "/organizations/update", reply);
  await click(submit(q(rendered.container, "[data-evo-settings]")));
  return rendered;
}

async function deleting(data: StateData, reply: ApiReply | "hold" | null): Promise<Rendered> {
  const rendered = await onTab(data, 2);
  await click(q(rendered.container, "button.evo-delete-button"));
  if (reply === null) return rendered;
  if (reply === "hold") api.current.hold("POST", "/organizations/delete");
  else api.current.on("POST", "/organizations/delete", reply);
  await click(confirmButton(rendered.container));
  return rendered;
}

// ---- the switcher and the creation dialog ---------------------------------------------------------------------------

async function switcher(data: StateData, list: ApiReply, over: Partial<AuthContextValue> = {}): Promise<Rendered> {
  api.current.on("GET", "/organizations", list, list, list);
  return mountWith(context(data, over), () => createElement(OrganizationSwitcher));
}

async function switcherOpen(data: StateData, list: ApiReply = listReply(data), over: Partial<AuthContextValue> = {}): Promise<Rendered> {
  const rendered = await switcher(data, list, over);
  await click(q(rendered.container, "button.evo-org-trigger"));
  return rendered;
}

async function creating(data: StateData): Promise<Rendered> {
  api.current.on("GET", "/organizations", listReply(data), listReply(data));
  return mountWith(context(data, { organization: null }), () => createElement(CreateOrganization, { onClose: () => undefined }));
}

/** The creation dialog with a valid name and slug typed, submitted with the route's answer. */
async function create(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const rendered = await creating(data);
  const [name, slug] = inputs(rendered.container);
  await type(name as HTMLInputElement, orgs(data).rename);
  await type(slug as HTMLInputElement, orgs(data).slugs[0]);
  if (reply === "hold") api.current.hold("POST", "/organizations");
  else api.current.on("POST", "/organizations", reply);
  await click(submit(rendered.container));
  return rendered;
}

// ---- accepting an invitation ----------------------------------------------------------------------------------------

const TOKEN = "Q".repeat(43);

async function accepting(data: StateData, preview: ApiReply | "hold", signedIn = true): Promise<Rendered> {
  locate(`/invite?evo_invitation=${TOKEN}`);
  if (preview === "hold") api.current.hold("POST", "/invitations/preview");
  else api.current.on("POST", "/invitations/preview", preview);
  return mountWith(signedIn ? context(data, { organization: null }) : signedOut(data), () => createElement(AcceptInvitation));
}

const previewReply = (data: StateData): ApiReply => ok({ organizationName: orgs(data).names[0], role: orgs(data).roles[1].key });

async function accept(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const rendered = await accepting(data, previewReply(data));
  if (reply === "hold") api.current.hold("POST", "/invitations/accept");
  else api.current.on("POST", "/invitations/accept", reply);
  await click(q(rendered.container, ".evo-card > button.evo-button"));
  return rendered;
}

// ---- the states -----------------------------------------------------------------------------------------------------

export const ORG_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "OrganizationSwitcher, closed": (data) => switcher(data, listReply(data)),

  "OrganizationSwitcher, menu open": (data) => switcherOpen(data),

  "OrganizationSwitcher, menu open with a long active name": (data) =>
    switcherOpen(data, listReply(data), { organization: { id: ORG_2, slug: orgs(data).slugs[1], role: orgs(data).roles[1].key } }),

  "OrganizationSwitcher, no organisations": (data) => switcherOpen(data, listReply(data, 0, false), { organization: null }),

  "OrganizationSwitcher, list failed": (data) => switcherOpen(data, refused(503, "unavailable"), { organization: null }),

  "OrganizationSwitcher, switch failed": async (data) => {
    const rendered = await switcherOpen(data, listReply(data), { setActiveOrganization: async () => ({ ok: false, error: "refused" }) });
    await click(rendered.container.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[2] as HTMLElement);
    return rendered;
  },

  "OrganizationSwitcher, Manage opens the page in a dialog": async (data) => {
    const rendered = await switcherOpen(data);
    queueProfile(data);
    await click(rendered.container.querySelectorAll<HTMLElement>('[role="menuitem"]')[0] as HTMLElement);
    return rendered;
  },

  "OrganizationSwitcher, organisation created": async (data) => {
    const rendered = await switcherOpen(data);
    await click(rendered.container.querySelectorAll<HTMLElement>('[role="menuitem"]')[1] as HTMLElement);
    const [name, slug] = inputs(rendered.container);
    await type(name as HTMLInputElement, orgs(data).rename);
    await type(slug as HTMLInputElement, orgs(data).slugs[0]);
    api.current.on("POST", "/organizations", ok({ organization: profileOf(data, 0, 1), role: orgs(data).roles[0].key }));
    await click(submit(rendered.container));
    return rendered;
  },

  "CreateOrganization, empty": creating,

  "CreateOrganization, every rule broken": async (data) => {
    const rendered = await creating(data);
    const [name, slug, image] = inputs(rendered.container);
    await type(name as HTMLInputElement, data.name.repeat(40));
    await type(slug as HTMLInputElement, data.name);
    await type(image as HTMLInputElement, data.name);
    return rendered;
  },

  "CreateOrganization, creating": (data) => create(data, "hold"),

  "CreateOrganization, slug taken": (data) => create(data, reason("slug_taken")),

  "CreateOrganization, not allowed": (data) => create(data, reason("creation_not_allowed")),

  "CreateOrganization, failed": (data) => create(data, refused(503, "unavailable")),

  "OrganizationProfile, loading": (data) => {
    api.current.hold("GET", path("/organizations/detail"));
    return mountWith(context(data), () => createElement(OrganizationProfile));
  },

  "OrganizationProfile, failed with retry": (data) => {
    api.current.on("GET", path("/organizations/detail"), refused(503, "unavailable"));
    return mountWith(context(data), () => createElement(OrganizationProfile));
  },

  "OrganizationProfile, no organisation active": (data) => mountWith(context(data, { organization: null }), () => createElement(OrganizationProfile)),

  "OrganizationProfile, not available": (data) => {
    api.current.on("GET", path("/organizations/detail"), refused(404, "not_found"));
    return mountWith(context(data), () => createElement(OrganizationProfile));
  },

  "OrganizationProfile, members as a manager": (data) => profile(data),

  "OrganizationProfile, members read-only, alone": (data) => profile(data, { permissions: READ, alone: true }),

  "OrganizationProfile, role menu open": async (data) => {
    const rendered = await profile(data);
    await click(roleButton(rendered.container));
    return rendered;
  },

  "OrganizationProfile, role changed": (data) => changeRole(data, ok({ done: true })),

  "OrganizationProfile, role above own": (data) => changeRole(data, reason("role_above_own")),

  "OrganizationProfile, unknown role": (data) => changeRole(data, reason("unknown_role")),

  "OrganizationProfile, last manager": (data) => changeRole(data, reason("last_manager")),

  "OrganizationProfile, permission changed": (data) => changeRole(data, reason("forbidden")),

  "OrganizationProfile, role change rate limited": (data) => changeRole(data, refused(429, "rate_limited")),

  "OrganizationProfile, remove confirmation": async (data) => {
    const rendered = await profile(data);
    await click(removeButton(rendered.container));
    return rendered;
  },

  "OrganizationProfile, removing": (data) => confirmed(data, removeButton, "/organizations/members/remove", "hold"),

  "OrganizationProfile, removed": (data) => confirmed(data, removeButton, "/organizations/members/remove", ok({ done: true })),

  "OrganizationProfile, remove refused, not a member": (data) => confirmed(data, removeButton, "/organizations/members/remove", reason("not_member")),

  "OrganizationProfile, leave confirmation": async (data) => {
    const rendered = await profile(data);
    await click(leaveButton(rendered.container));
    return rendered;
  },

  "OrganizationProfile, leaving": (data) => confirmed(data, leaveButton, "/organizations/leave", "hold"),

  "OrganizationProfile, left": (data) => confirmed(data, leaveButton, "/organizations/leave", ok({ done: true })),

  "OrganizationProfile, invitations listed": (data) => onTab(data, 1),

  "OrganizationProfile, invitations truncated": (data) => onTab(data, 1, { truncated: true }),

  "OrganizationProfile, no invitations": (data) => onTab(data, 1, { invitations: 0 }),

  "OrganizationProfile, new invitation": inviting,

  "OrganizationProfile, creating an invitation": (data) => invite(data, "hold"),

  "OrganizationProfile, invitation failed": (data) => invite(data, refused(503, "unavailable")),

  "OrganizationProfile, invitation link shown once": (data) => invite(data, madeReply(data)),

  "OrganizationProfile, new invitation with an address field": (data) => inviting(withEmail(data)),

  "OrganizationProfile, invitation address refused": (data) => inviteTo(data, "почта@", null),

  "OrganizationProfile, invitation sent to an address": (data) => inviteTo(data, INVITE_ADDRESS, madeReply(data)),

  "OrganizationProfile, invitation link copied": async (data) => {
    const rendered = await invite(data, madeReply(data));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => undefined } });
    await click(q(rendered.container, ".evo-link-box button"));
    delete (navigator as { clipboard?: unknown }).clipboard;
    return rendered;
  },

  "OrganizationProfile, revoke confirmation": (data) => revoke(data, null),

  "OrganizationProfile, revoking": (data) => revoke(data, "hold"),

  "OrganizationProfile, revoked": (data) => revoke(data, ok({ done: true })),

  "OrganizationProfile, settings": (data) => onTab(data, 2),

  "OrganizationProfile, settings with every rule broken": async (data) => {
    const rendered = await onTab(data, 2);
    const [name, slug, image] = inputs(rendered.container);
    await type(name as HTMLInputElement, data.name.repeat(40));
    await type(slug as HTMLInputElement, data.name);
    await type(image as HTMLInputElement, data.name);
    return rendered;
  },

  "OrganizationProfile, saving": (data) => save(data, "hold"),

  "OrganizationProfile, saved": (data) => save(data, ok({ organization: { ...profileOf(data, 0), name: orgs(data).rename } })),

  "OrganizationProfile, save failed": (data) => save(data, refused(503, "unavailable")),

  "OrganizationProfile, delete confirmation": (data) => deleting(data, null),

  "OrganizationProfile, deleting": (data) => deleting(data, "hold"),

  "OrganizationProfile, deleted": (data) => deleting(data, ok({ done: true })),

  "OrganizationProfile, delete failed": (data) => deleting(data, refused(503, "unavailable")),

  "OrganizationProfile, back from confirming identity to delete": async (data) => {
    sessionStorage.setItem(ORGANIZATION_PENDING_KEY, JSON.stringify({ me: me(data), organizationId: ORG_1, nonce: NONCE, expiresAt: Date.now() + 600_000 }));
    locate(`/organization?evo_reverified=organization-${NONCE}`);
    const rendered = await onTab(data, 2);
    return rendered;
  },

  "AcceptInvitation, loading": (data) => accepting(data, "hold"),

  "AcceptInvitation, signed out": (data) => accepting(data, previewReply(data), false),

  "AcceptInvitation, signed in": (data) => accepting(data, previewReply(data)),

  "AcceptInvitation, accepting": (data) => accept(data, "hold"),

  "AcceptInvitation, failed": (data) => accept(data, refused(503, "unavailable")),

  "AcceptInvitation, link does not work": (data) => accepting(data, refused(404, "not_found")),

  "AcceptInvitation, already a member": (data) => accept(data, reason("already_member")),
};

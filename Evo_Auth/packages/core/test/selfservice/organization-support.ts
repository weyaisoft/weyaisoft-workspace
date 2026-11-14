// Shared support for the organisation route tests (TST-0130): a world from the admin route tests' support with
// organisations on and four roles, so a role without a permission and a role below another both exist; organisations
// made through the storage operations as the app, and memberships added the same way. Every request goes through
// auth.handler.

import { expect } from "vitest";
import type { InvitationHook } from "../../src/api/invitation.js";
import type { AuthConfigInput } from "../../src/config/index.js";
import { organizationPolicy } from "../../src/config/organizations.js";
import { flows } from "../../src/storage/index.js";
import { PRIVATE_MARKER, type Person, type World, createWorld, run } from "../admin/support.js";

/** The roles of every organisation world: admin holds all five system permissions, viewer none. */
export const ROLES = {
  admin: {
    label: "Admin",
    permissions: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
  },
  manager: { label: "Manager", permissions: ["org:memberships:read", "org:memberships:manage"] },
  member: { label: "Member", permissions: ["org:memberships:read"] },
  viewer: { label: "Viewer", permissions: [] },
} as const;

export interface OrganizationWorldOptions {
  readonly people?: readonly string[];
  readonly admins?: readonly string[];
  readonly organizations?: Partial<NonNullable<AuthConfigInput["organizations"]>>;
  readonly config?: Partial<AuthConfigInput>;
  readonly onInvitationCreated?: InvitationHook;
}

/** A world with organisations on; people owner, manager, member, viewer, outsider and the app admin "admin". */
export function createOrganizationWorld(options: OrganizationWorldOptions = {}): Promise<World> {
  return createWorld({
    people: options.people ?? ["owner", "manager", "member", "viewer", "outsider", "admin"],
    admins: options.admins ?? ["admin"],
    config: {
      organizations: { enabled: true, invitationUrl: "/join", roles: ROLES, ...options.organizations },
      ...options.config,
    },
    ...(options.onInvitationCreated === undefined ? {} : { onInvitationCreated: options.onInvitationCreated }),
  });
}

const APP = { kind: "app" } as const;

/** Creates an organisation with `owner` as its first member, in admin, with the marker in its private metadata. */
export async function makeOrganization(world: World, owner: Person, slug = "acme"): Promise<string> {
  const policy = organizationPolicy(world.config);
  return run(world, async (tx) => {
    const created = await flows.createOrganization(tx, APP, owner.userId, { name: `Org ${slug}`, slug, imageUrl: null }, policy);
    if (created.outcome !== "created") throw new Error("test setup: the organisation was not created");
    await flows.setOrganizationPrivateMetadata(tx, created.organization.id, { [PRIVATE_MARKER]: PRIVATE_MARKER });
    await flows.setOrganizationPublicMetadata(tx, created.organization.id, { plan: "pro" });
    return created.organization.id;
  });
}

/** Adds `person` to the organisation in `role`, as the app. */
export async function addMembership(world: World, organizationId: string, person: Person, role: string): Promise<void> {
  const added = await run(world, (tx) => flows.addMember(tx, APP, organizationId, person.userId, role, organizationPolicy(world.config)));
  if (added.outcome !== "added") throw new Error("test setup: the member was not added");
}

/** The standard organisation: owner (admin), manager, member and viewer; the outsider and the app admin are not in it. */
export async function standardOrganization(world: World): Promise<string> {
  const { owner, manager, member, viewer } = world.people as Record<string, Person>;
  const id = await makeOrganization(world, owner as Person);
  await addMembership(world, id, manager as Person, "manager");
  await addMembership(world, id, member as Person, "member");
  await addMembership(world, id, viewer as Person, "viewer");
  return id;
}

/** The role each user holds in the organisation, read from storage. */
export function rolesIn(world: World, organizationId: string): Record<string, string> {
  return Object.fromEntries(
    world.adapter
      .dump("memberships")
      .filter((row) => row.organizationId === organizationId)
      .map((row) => [row.userId, row.role]),
  );
}

/** A plain refusal: 400 invalid_request with the reason, exactly. */
export async function expectReason(response: Response, reason: string): Promise<void> {
  expect(response.status).toBe(400);
  expect(await response.clone().text()).toBe(JSON.stringify({ error: "invalid_request", reason }));
}

/** No response that left the handler holds the private marker, and no log line holds anything but names and codes. */
export async function expectNothingPrivate(world: World): Promise<void> {
  for (const response of world.responses) expect(await response.clone().text()).not.toContain(PRIVATE_MARKER);
  for (const [event] of world.logLines) expect(event).toMatch(/^[a-z_]+\.[a-z_]+$/);
}

export function post(body: unknown): { method: "POST"; body: string } {
  return { method: "POST", body: JSON.stringify(body) };
}

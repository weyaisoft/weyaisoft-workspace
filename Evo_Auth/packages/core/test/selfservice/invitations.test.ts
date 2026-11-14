// TST-0131 (the routes): invitations through auth.handler. A member who may manage invitations creates one and gets its
// link once; the row holds only the token's hash; nothing in the log, the events or any other answer holds the token
// or the link; the preview, without a session, shows only the organisation's name and the role; accepting needs a
// session, works once and refuses a member; the admin creates and revokes; the paths exist only with organisations on.

import { describe, expect, it } from "vitest";
import { invitationTokenHash } from "../../src/api/invitation.js";
import { organizationPolicy } from "../../src/config/organizations.js";
import { type Person, type World, createWorld, expectRefusal } from "../admin/support.js";
import {
  addMembership,
  createOrganizationWorld,
  expectNothingPrivate,
  expectReason,
  makeOrganization,
  post,
  rolesIn,
  standardOrganization,
} from "./organization-support.js";

type People = Record<"owner" | "manager" | "member" | "viewer" | "outsider" | "admin", Person>;

function people(world: World): People {
  return world.people as People;
}

interface Created {
  readonly invitation: { readonly id: string; readonly role: string; readonly invitedBy: string; readonly createdAt: number; readonly expiresAt: number };
  readonly url: string;
}

async function create(world: World, as: Person, body: Record<string, unknown>, path = "/organizations/invitations/create"): Promise<Created> {
  const response = await world.send(path, { as, ...post(body) });
  expect(response.status).toBe(200);
  return (await response.json()) as Created;
}

function tokenOf(url: string): string {
  return new URL(url, "https://app.example.com").searchParams.get("evo_invitation") as string;
}

/** Every place a token or link could leak, apart from the creation answers: log lines, every table, every other answer. */
async function expectNowhere(world: World, secret: string, creations: number): Promise<void> {
  for (const line of world.logLines) expect(JSON.stringify(line)).not.toContain(secret);
  for (const table of ["invitations", "authEvents", "memberships", "organizations", "rateLimits", "cleanupJobs"] as const) {
    expect(JSON.stringify(world.adapter.dump(table))).not.toContain(secret);
  }
  let found = 0;
  for (const response of world.responses) if ((await response.clone().text()).includes(secret)) found += 1;
  expect(found).toBe(creations);
}

describe("onInvitationCreated (review 14 section 13 ruling 1)", () => {
  it("runs after the operation has committed, with the organisation row, the role, the link and the inviter, on the member's and the admin's routes", async () => {
    const seen: unknown[] = [];
    const world: World = await createOrganizationWorld({
      onInvitationCreated: async ({ organization, role, url, invitedBy }) => {
        // Read from storage in a transaction of its own: the invitation is already there.
        const preview = await world.storage.previewInvitation(await invitationTokenHash(tokenOf(url)), organizationPolicy(world.config));
        seen.push([organization._id, organization.name, role, url, invitedBy, preview]);
      },
    });
    const { owner, admin } = people(world);
    const id = await standardOrganization(world);
    const name = world.adapter.dump("organizations").find((row) => row._id === id)?.name;
    const byMember = await create(world, owner, { organizationId: id, role: "member" });
    const byAdmin = await create(world, admin, { organizationId: id, role: "admin" }, "/admin/organization/invitations/create");
    expect(seen).toEqual([
      [id, name, "member", byMember.url, owner.userId, { outcome: "found", organizationName: name, role: "member" }],
      [id, name, "admin", byAdmin.url, admin.userId, { outcome: "found", organizationName: name, role: "admin" }],
    ]);
  });

  it("that throws leaves the invitation and the answer intact, and logs invitation.hook_failed with no token or link", async () => {
    const world = await createOrganizationWorld({
      onInvitationCreated: ({ url }) => {
        throw new Error(`delivery failed for ${url}`);
      },
    });
    const { owner } = people(world);
    const id = await standardOrganization(world);
    const created = await create(world, owner, { organizationId: id, role: "member" });
    expect(created.url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    expect(world.adapter.dump("invitations").map((row) => row._id)).toEqual([created.invitation.id]);
    expect(world.logLines).toContainEqual(["invitation.hook_failed", undefined]);
    await expectNowhere(world, tokenOf(created.url), 1);
  });
});

describe("the invitation routes", () => {
  it("exist only while organizations.enabled is true", async () => {
    const off = await createWorld({ people: ["A"], admins: ["A"] });
    const A = off.people.A as Person;
    for (const path of ["/invitations/preview", "/invitations/accept", "/organizations/invitations/create", "/organizations/invitations/revoke", "/admin/organization/invitations/create"]) {
      await expectRefusal(await off.send(path, { as: A, ...post({ token: "x" }) }), 404, "not_found");
    }
    await expectRefusal(await off.send("/organizations/invitations?organizationId=x", { as: A }), 404, "not_found");
  });

  it("create returns the link once under organizations.invitationUrl; the row keeps only the token's hash, and no log, event or other answer holds either", async () => {
    const world = await createOrganizationWorld();
    const { owner } = people(world);
    const id = await standardOrganization(world);
    const at = world.clock.now();
    const created = await create(world, owner, { organizationId: id, role: "member" });
    expect(Object.keys(created).sort()).toEqual(["invitation", "url"]);
    expect(created.invitation).toEqual({ id: created.invitation.id, role: "member", invitedBy: owner.userId, createdAt: at, expiresAt: at + 604_800_000 });
    expect(created.url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    const token = tokenOf(created.url);
    const rows = world.adapter.dump("invitations");
    expect(rows).toHaveLength(1);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
    const hash = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(rows[0]?.tokenHash).toBe(hash);
    expect(world.adapter.dump("authEvents").filter((row) => row.type === "invitation_created")).toHaveLength(1);

    const longest = await create(world, owner, { organizationId: id, role: "member", expiresInSeconds: 2_592_000 });
    expect(longest.invitation.expiresAt - longest.invitation.createdAt).toBe(2_592_000_000);
    for (const expiresInSeconds of [2_592_001, 0, 1.5, "60"]) {
      await expectRefusal(await world.send("/organizations/invitations/create", { as: owner, ...post({ organizationId: id, role: "member", expiresInSeconds }) }), 400, "invalid_request");
    }

    // The preview and the accept carry the token in the body; afterwards it is still only in the two creation answers.
    expect((await world.send("/invitations/preview", post({ token }))).status).toBe(200);
    expect((await world.send("/invitations/accept", { as: people(world).outsider, ...post({ token }) })).status).toBe(200);
    await expectNowhere(world, token, 1);
    await expectNothingPrivate(world);
  });

  it("create needs org:invitations:manage and a role within the caller's own; someone outside learns nothing", async () => {
    const world = await createOrganizationWorld({
      organizations: { roles: { admin: { label: "Admin", permissions: ["org:memberships:manage", "org:invitations:manage"] }, inviter: { label: "Inviter", permissions: ["org:invitations:manage"] }, member: { label: "Member", permissions: [] } } },
    });
    const { owner, manager, member, outsider } = people(world);
    const org = await makeOrganization(world, owner);
    await addMembership(world, org, manager, "inviter");
    await addMembership(world, org, member, "member");
    await expectReason(await world.send("/organizations/invitations/create", { as: manager, ...post({ organizationId: org, role: "admin" }) }), "role_above_own");
    await expectReason(await world.send("/organizations/invitations/create", { as: member, ...post({ organizationId: org, role: "member" }) }), "forbidden");
    await expectReason(await world.send("/organizations/invitations/create", { as: owner, ...post({ organizationId: org, role: "owner" }) }), "unknown_role");
    await expectRefusal(await world.send("/organizations/invitations/create", { as: outsider, ...post({ organizationId: org, role: "member" }) }), 404, "not_found");
    expect(world.adapter.dump("invitations")).toHaveLength(0);
    expect((await create(world, manager, { organizationId: org, role: "inviter" })).invitation.role).toBe("inviter");
    await expectRefusal(await world.send("/organizations/invitations/create", post({ organizationId: org, role: "member" })), 401, "unauthenticated");
  });

  it("preview needs no session and answers only the name and the role; a missing, revoked or used link and text that is no token are one 404", async () => {
    const world = await createOrganizationWorld();
    const { owner, outsider } = people(world);
    const id = await standardOrganization(world);
    const open = await create(world, owner, { organizationId: id, role: "member" });
    const preview = await world.send("/invitations/preview", post({ token: tokenOf(open.url) }));
    expect(preview.status).toBe(200);
    expect(await preview.json()).toEqual({ organizationName: "Org acme", role: "member" });

    const revoked = await create(world, owner, { organizationId: id, role: "member" });
    expect((await world.send("/organizations/invitations/revoke", { as: owner, ...post({ organizationId: id, invitationId: revoked.invitation.id }) })).status).toBe(200);
    const used = await create(world, owner, { organizationId: id, role: "member" });
    expect((await world.send("/invitations/accept", { as: outsider, ...post({ token: tokenOf(used.url) }) })).status).toBe(200);
    const answers: string[] = [];
    for (const token of ["A".repeat(43), tokenOf(revoked.url), tokenOf(used.url), "not a token"]) {
      const response = await world.send("/invitations/preview", post({ token }));
      expect(response.status).toBe(404);
      answers.push(await response.text());
    }
    expect(new Set(answers).size).toBe(1);
    await expectRefusal(await world.send("/invitations/preview", post({ link: "x" })), 400, "invalid_request");
    await expectRefusal(await world.send(`/invitations/preview?token=${tokenOf(open.url)}`, post({ token: tokenOf(open.url) })), 404, "not_found");
  });

  it("accept needs a session, joins with the link's role once and refuses a member; an expired link is the same 404", async () => {
    const world = await createOrganizationWorld();
    const { owner, member, outsider } = people(world);
    const id = await standardOrganization(world);
    const link = await create(world, owner, { organizationId: id, role: "manager" });
    const token = tokenOf(link.url);
    await expectRefusal(await world.send("/invitations/accept", post({ token })), 401, "unauthenticated");
    await expectReason(await world.send("/invitations/accept", { as: member, ...post({ token }) }), "already_member");

    const accepted = await world.send("/invitations/accept", { as: outsider, ...post({ token }) });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ organization: { id, name: "Org acme", slug: "acme", imageUrl: null, createdAt: expect.any(Number), memberCount: 5 }, role: "manager" });
    expect(rolesIn(world, id)[outsider.userId]).toBe("manager");
    await expectRefusal(await world.send("/invitations/accept", { as: outsider, ...post({ token }) }), 404, "not_found");
    expect(world.adapter.dump("authEvents").filter((row) => row.type === "invitation_accepted").map((row) => [row.userId, row.organizationId])).toEqual([[outsider.userId, id]]);

    const late = await create(world, owner, { organizationId: id, role: "member", expiresInSeconds: 60 });
    world.clock.advance(60_000);
    await expectRefusal(await world.send("/invitations/preview", post({ token: tokenOf(late.url) })), 404, "not_found");
    const latecomer = people(world).admin;
    await expectRefusal(await world.send("/invitations/accept", { as: latecomer, ...post({ token: tokenOf(late.url) }) }), 404, "not_found");
    expect(rolesIn(world, id)[latecomer.userId]).toBeUndefined();
  });

  it("list shows the open invitations without token or hash, and revoke deletes one; both need org:invitations:manage", async () => {
    const world = await createOrganizationWorld();
    const { owner, manager } = people(world);
    const id = await standardOrganization(world);
    const first = await create(world, owner, { organizationId: id, role: "member" });
    const listed = await world.send(`/organizations/invitations?organizationId=${id}`, { as: owner });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ invitations: [first.invitation], truncated: false });
    await expectReason(await world.send(`/organizations/invitations?organizationId=${id}`, { as: manager }), "forbidden");
    await expectReason(await world.send("/organizations/invitations/revoke", { as: manager, ...post({ organizationId: id, invitationId: first.invitation.id }) }), "forbidden");
    expect(await (await world.send("/organizations/invitations/revoke", { as: owner, ...post({ organizationId: id, invitationId: first.invitation.id }) })).json()).toEqual({ done: true });
    await expectRefusal(await world.send("/organizations/invitations/revoke", { as: owner, ...post({ organizationId: id, invitationId: first.invitation.id }) }), 404, "not_found");
    expect(world.adapter.dump("invitations")).toHaveLength(0);
    await expectNowhere(world, tokenOf(first.url), 1);
  });

  it("the admin creates for any role as invitedBy, sees the open invitations on the organisation, and revokes, recorded as actor", async () => {
    const world = await createOrganizationWorld();
    const { admin } = people(world);
    const id = await standardOrganization(world);
    const created = await create(world, admin, { organizationId: id, role: "admin" }, "/admin/organization/invitations/create");
    expect(created.invitation.invitedBy).toBe(admin.userId);
    expect(created.url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    const detail = (await (await world.send(`/admin/organization?organizationId=${id}`, { as: admin })).json()) as Record<string, unknown>;
    expect(detail.invitations).toEqual([created.invitation]);
    expect(detail.invitationsTruncated).toBe(false);
    await expectReason(await world.send("/admin/organization/invitations/create", { as: admin, ...post({ organizationId: id, role: "owner" }) }), "unknown_role");
    await expectRefusal(await world.send("/admin/organization/invitations/create", { as: admin, ...post({ organizationId: "organizations:missing", role: "member" }) }), 404, "not_found");
    expect(await (await world.send("/admin/organization/invitations/revoke", { as: admin, ...post({ organizationId: id, invitationId: created.invitation.id }) })).json()).toEqual({ done: true });
    const events = world.adapter.dump("authEvents").filter((row) => row.type === "invitation_created" || row.type === "invitation_revoked");
    expect(events.map((row) => [row.type, row.actorUserId])).toEqual([
      ["invitation_created", admin.userId],
      ["invitation_revoked", admin.userId],
    ]);
    // A member's token on the admin path is the handler's own 404.
    await expectRefusal(await world.send("/admin/organization/invitations/create", { as: people(world).owner, ...post({ organizationId: id, role: "member" }) }), 404, "not_found");
    await expectNowhere(world, tokenOf(created.url), 1);
  });
});

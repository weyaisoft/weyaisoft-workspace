// TST-0130 (the member's routes): each organisation route through auth.handler as a member with the permission, a
// member without it and someone who is not a member; the last manager; nobody granting beyond their own role; creation
// under organizations.creation "admins" and its bucket; deleting with and without a recent reverification. Every
// permission is decided by storage from the membership, so a member removed a moment ago is refused with the same token.

import { describe, expect, it } from "vitest";
import { type Person, type World, capture, createWorld, expectRefusal, reverified } from "../admin/support.js";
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

function people(world: World): Record<"owner" | "manager" | "member" | "viewer" | "outsider" | "admin", Person> {
  return world.people as Record<"owner" | "manager" | "member" | "viewer" | "outsider" | "admin", Person>;
}

describe("the organisation routes", () => {
  it("exist only while organizations.enabled is true", async () => {
    const off = await createWorld({ people: ["A"], admins: ["A"] });
    const A = off.people.A as Person;
    for (const path of ["/organizations", "/organizations/detail?organizationId=x", "/organizations/members?organizationId=x"]) {
      await expectRefusal(await off.send(path, { as: A }), 404, "not_found");
    }
    await expectRefusal(await off.send("/organizations/leave", { as: A, ...post({ organizationId: "x" }) }), 404, "not_found");
    await expectRefusal(await off.send("/admin/organizations", { as: A }), 404, "not_found");

    const on = await createOrganizationWorld();
    expect((await on.send("/organizations", { as: people(on).outsider })).status).toBe(200);
    const wrong = await on.send("/organizations/detail", { method: "POST", as: people(on).outsider, body: "{}" });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toBe("GET");
  });

  it("refuse a POST from another origin and a request with no token, before any storage call", async () => {
    const world = await createOrganizationWorld();
    await expectRefusal(await world.send("/organizations", { as: people(world).owner, origin: "https://evil.example", ...post({ name: "A", slug: "a" }) }), 403, "origin_refused");
    await expectRefusal(await world.send("/organizations"), 401, "unauthenticated");
    expect(world.calls).toEqual([]);
  });

  it("GET /organizations lists the caller's own organisations with their role, and canCreate", async () => {
    const world = await createOrganizationWorld();
    const { owner, member, outsider } = people(world);
    const id = await standardOrganization(world);
    const response = await world.send("/organizations", { as: member });
    expect(await response.json()).toEqual({ organizations: [{ id, name: "Org acme", slug: "acme", imageUrl: null, memberCount: 4, role: "member" }], canCreate: true });
    expect(await (await world.send("/organizations", { as: owner })).json()).toMatchObject({ organizations: [{ id, role: "admin" }] });
    expect(await (await world.send("/organizations", { as: outsider })).json()).toEqual({ organizations: [], canCreate: true });
    expect(world.calls.filter((call) => call.operation === "hitRateLimit")).toHaveLength(3);
    await expectNothingPrivate(world);
  });

  it("POST /organizations creates one with the caller in creatorRole; a taken slug is slug_taken", async () => {
    const world = await createOrganizationWorld();
    const { outsider, member } = people(world);
    const response = await world.send("/organizations", { as: outsider, ...post({ name: "Acme", slug: "acme", imageUrl: "https://img.example.com/a.png" }) });
    expect(response.status).toBe(200);
    const created = (await response.json()) as { organization: { id: string }; role: string };
    expect(created).toEqual({
      organization: { id: created.organization.id, name: "Acme", slug: "acme", imageUrl: "https://img.example.com/a.png", createdAt: world.clock.now(), memberCount: 1 },
      role: "admin",
    });
    expect(rolesIn(world, created.organization.id)).toEqual({ [outsider.userId]: "admin" });
    await expectReason(await world.send("/organizations", { as: member, ...post({ name: "Other", slug: "acme" }) }), "slug_taken");
    await expectRefusal(await world.send("/organizations", { as: member, ...post({ name: "Other", slug: "Not A Slug" }) }), 400, "invalid_request");
    await expectRefusal(await world.send("/organizations", { as: member, ...post({ name: "Other", slug: "other", extra: 1 }) }), 400, "invalid_request");
  });

  it("with creation admins, only an app admin may create, and canCreate says so", async () => {
    const world = await createOrganizationWorld({ organizations: { creation: "admins" } });
    const { outsider, admin } = people(world);
    expect(await (await world.send("/organizations", { as: outsider })).json()).toEqual({ organizations: [], canCreate: false });
    expect(await (await world.send("/organizations", { as: admin })).json()).toEqual({ organizations: [], canCreate: true });
    await expectReason(await world.send("/organizations", { as: outsider, ...post({ name: "Acme", slug: "acme" }) }), "creation_not_allowed");
    expect(world.adapter.dump("organizations")).toEqual([]);
    expect((await world.send("/organizations", { as: admin, ...post({ name: "Acme", slug: "acme" }) })).status).toBe(200);
  });

  it("a full organization_create bucket is 429 rate_limited", async () => {
    const world = await createOrganizationWorld({ config: { rateLimits: { organization_create: { limit: 1, windowSeconds: 3600 } } } });
    const { outsider } = people(world);
    expect((await world.send("/organizations", { as: outsider, ...post({ name: "One", slug: "one" }) })).status).toBe(200);
    const limited = await world.send("/organizations", { as: outsider, ...post({ name: "Two", slug: "two" }) });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "rate_limited" });
    expect(world.adapter.dump("organizations")).toHaveLength(1);
  });

  it("GET /organizations/detail answers a member with their role and permissions, and a non-member as a missing organisation", async () => {
    const world = await createOrganizationWorld();
    const { member, viewer, outsider } = people(world);
    const id = await standardOrganization(world);
    const response = await world.send(`/organizations/detail?organizationId=${id}`, { as: member });
    expect(await response.json()).toEqual({
      organization: { id, name: "Org acme", slug: "acme", imageUrl: null, createdAt: world.clock.now(), memberCount: 4 },
      role: "member",
      permissions: ["org:memberships:read"],
    });
    expect(await (await world.send(`/organizations/detail?organizationId=${id}`, { as: viewer })).json()).toMatchObject({ role: "viewer", permissions: [] });
    const stranger = await world.send(`/organizations/detail?organizationId=${id}`, { as: outsider });
    const missing = await world.send("/organizations/detail?organizationId=organizations%3Amissing", { as: outsider });
    await expectRefusal(stranger, 404, "not_found");
    expect(await capture(stranger)).toBe(await capture(missing));
    await expectRefusal(await world.send(`/organizations/detail?organizationId=${id}&extra=1`, { as: member }), 400, "invalid_request");
    await expectNothingPrivate(world);
  });

  it("POST /organizations/update needs org:profile:manage; a non-member gets not_found, a taken slug slug_taken", async () => {
    const world = await createOrganizationWorld();
    const { owner, member, outsider } = people(world);
    const id = await standardOrganization(world);
    await makeOrganization(world, outsider, "taken");
    const response = await world.send("/organizations/update", { as: owner, ...post({ organizationId: id, name: "Acme Ltd", slug: "acme-ltd" }) });
    expect(await response.json()).toEqual({ organization: { id, name: "Acme Ltd", slug: "acme-ltd", imageUrl: null, createdAt: world.clock.now(), memberCount: 4 } });
    await expectReason(await world.send("/organizations/update", { as: member, ...post({ organizationId: id, name: "Mine" }) }), "forbidden");
    await expectRefusal(await world.send("/organizations/update", { as: outsider, ...post({ organizationId: id, name: "Mine" }) }), 404, "not_found");
    await expectReason(await world.send("/organizations/update", { as: owner, ...post({ organizationId: id, slug: "taken" }) }), "slug_taken");
    await expectRefusal(await world.send("/organizations/update", { as: owner, ...post({ organizationId: id }) }), 400, "invalid_request");
    await expectNothingPrivate(world);
  });

  it("POST /organizations/delete needs org:profile:delete, checked before a recent reverification, which it then needs", async () => {
    const world = await createOrganizationWorld();
    const { owner, manager, outsider } = people(world);
    const id = await standardOrganization(world);
    await reverified(world, manager);
    await reverified(world, outsider);
    await expectReason(await world.send("/organizations/delete", { as: manager, ...post({ organizationId: id }) }), "forbidden");
    await expectRefusal(await world.send("/organizations/delete", { as: outsider, ...post({ organizationId: id }) }), 404, "not_found");
    await expectRefusal(await world.send("/organizations/delete", { as: owner, ...post({ organizationId: id }) }), 403, "reverification_required");
    expect(world.adapter.dump("organizations")).toHaveLength(1);
    await reverified(world, owner);
    const deleted = await world.send("/organizations/delete", { as: owner, ...post({ organizationId: id }) });
    expect(await deleted.json()).toEqual({ done: true });
    expect(world.adapter.dump("organizations")).toEqual([]);
    const event = world.adapter.dump("authEvents").find((row) => row.type === "organization_deleted");
    expect([event?.organizationId, event?.userId, event?.actorUserId]).toEqual([id, owner.userId, undefined]);
  });

  it("GET /organizations/members needs org:memberships:read and pages the members", async () => {
    const world = await createOrganizationWorld();
    const { owner, member, viewer, outsider } = people(world);
    const id = await standardOrganization(world);
    const response = await world.send(`/organizations/members?organizationId=${id}`, { as: member });
    const page = (await response.json()) as { members: { userId: string; role: string; displayName: string }[]; nextCursor: null };
    expect(page.members.map((entry) => [entry.displayName, entry.role])).toEqual([
      ["owner name", "admin"],
      ["manager name", "manager"],
      ["member name", "member"],
      ["viewer name", "viewer"],
    ]);
    expect(Object.keys(page.members[0] as object).sort()).toEqual(["avatarUrl", "createdAt", "displayName", "role", "userId"]);
    expect(page.nextCursor).toBeNull();
    expect(page.members[0]?.userId).toBe(owner.userId);
    await expectReason(await world.send(`/organizations/members?organizationId=${id}`, { as: viewer }), "forbidden");
    await expectRefusal(await world.send(`/organizations/members?organizationId=${id}`, { as: outsider }), 404, "not_found");
    await expectRefusal(await world.send(`/organizations/members?organizationId=${id}&cursor=members.bm90LWEtcm93`, { as: member }), 400, "invalid_request");
    await expectNothingPrivate(world);
  });

  it("POST /organizations/members/role needs org:memberships:manage and never grants beyond the caller's own role", async () => {
    const world = await createOrganizationWorld();
    const { owner, manager, member, viewer, outsider } = people(world);
    const id = await standardOrganization(world);
    const role = (as: Person, userId: string, value: string) => world.send("/organizations/members/role", { as, ...post({ organizationId: id, userId, role: value }) });

    expect(await (await role(manager, viewer.userId, "member")).json()).toEqual({ done: true });
    await expectReason(await role(manager, viewer.userId, "admin"), "role_above_own");
    await expectReason(await role(manager, owner.userId, "member"), "role_above_own");
    await expectReason(await role(manager, manager.userId, "admin"), "role_above_own");
    await expectReason(await role(member, viewer.userId, "viewer"), "forbidden");
    await expectRefusal(await role(outsider, viewer.userId, "viewer"), 404, "not_found");
    await expectReason(await role(owner, viewer.userId, "ghost"), "unknown_role");
    await expectReason(await role(owner, outsider.userId, "member"), "not_member");
    await expectRefusal(await role(owner, viewer.userId, "Not-A-Role"), 400, "invalid_request");
    expect(await (await role(owner, member.userId, "admin")).json()).toEqual({ done: true });
    expect(rolesIn(world, id)).toEqual({ [owner.userId]: "admin", [manager.userId]: "manager", [member.userId]: "admin", [viewer.userId]: "member" });
    // The non-member learns nothing: the same answer as for an organisation that does not exist.
    const stranger = await role(outsider, viewer.userId, "ghost");
    const missing = await world.send("/organizations/members/role", { as: outsider, ...post({ organizationId: "organizations:missing", userId: viewer.userId, role: "ghost" }) });
    expect(await capture(stranger)).toBe(await capture(missing));
  });

  it("keeps the last member who can manage members, on a role change, a removal and leaving", async () => {
    const world = await createOrganizationWorld();
    const { owner, member } = people(world);
    const id = await makeOrganization(world, owner);
    await addMembership(world, id, member, "member");
    await expectReason(await world.send("/organizations/members/role", { as: owner, ...post({ organizationId: id, userId: owner.userId, role: "member" }) }), "last_manager");
    await expectReason(await world.send("/organizations/members/remove", { as: owner, ...post({ organizationId: id, userId: owner.userId }) }), "last_manager");
    await expectReason(await world.send("/organizations/leave", { as: owner, ...post({ organizationId: id }) }), "last_manager");
    expect(rolesIn(world, id)).toEqual({ [owner.userId]: "admin", [member.userId]: "member" });
  });

  it("POST /organizations/members/remove needs org:memberships:manage, except for yourself, which is leaving", async () => {
    const world = await createOrganizationWorld();
    const { owner, manager, member, viewer, outsider } = people(world);
    const id = await standardOrganization(world);
    const remove = (as: Person, userId: string) => world.send("/organizations/members/remove", { as, ...post({ organizationId: id, userId }) });
    await expectReason(await remove(member, viewer.userId), "forbidden");
    await expectRefusal(await remove(outsider, viewer.userId), 404, "not_found");
    await expectReason(await remove(manager, owner.userId), "role_above_own");
    await expectReason(await remove(owner, outsider.userId), "not_member");
    expect(await (await remove(viewer, viewer.userId)).json()).toEqual({ done: true });
    expect(await (await remove(manager, member.userId)).json()).toEqual({ done: true });
    expect(rolesIn(world, id)).toEqual({ [owner.userId]: "admin", [manager.userId]: "manager" });
    // Removed a moment ago: the same token is now a non-member's.
    await expectRefusal(await world.send(`/organizations/detail?organizationId=${id}`, { as: member }), 404, "not_found");
  });

  it("POST /organizations/leave needs no permission; a non-member gets not_found", async () => {
    const world = await createOrganizationWorld();
    const { viewer, outsider } = people(world);
    const id = await standardOrganization(world);
    expect(await (await world.send("/organizations/leave", { as: viewer, ...post({ organizationId: id }) })).json()).toEqual({ done: true });
    await expectRefusal(await world.send("/organizations/leave", { as: viewer, ...post({ organizationId: id }) }), 404, "not_found");
    await expectRefusal(await world.send("/organizations/leave", { as: outsider, ...post({ organizationId: id }) }), 404, "not_found");
    const event = world.adapter.dump("authEvents").find((row) => row.type === "member_removed");
    expect([event?.organizationId, event?.userId]).toEqual([id, viewer.userId]);
  });

  it("count one self_service hit per write and one self_read hit per read", async () => {
    const world = await createOrganizationWorld();
    const { owner } = people(world);
    const id = await standardOrganization(world);
    world.calls.length = 0;
    await world.send(`/organizations/detail?organizationId=${id}`, { as: owner });
    await world.send("/organizations/update", { as: owner, ...post({ organizationId: id, name: "New" }) });
    const keys = world.calls.filter((call) => call.operation === "hitRateLimit").map((call) => String(call.args[0]).split(":")[0]);
    expect(keys).toEqual(["self_read", "self_service"]);
  });
});

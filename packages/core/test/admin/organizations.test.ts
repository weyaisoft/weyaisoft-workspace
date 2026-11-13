// TST-0130 (the admin's routes): the admin's organisation routes through auth.handler, as an app admin who is no member
// of the organisation and as a user who is not an admin; the admin is exempt from the role-subset rule but not from the
// last-manager rule, is recorded as actor on each event, and needs a recent reverification to delete. GET /admin/user
// lists the user's memberships.

import { describe, expect, it } from "vitest";
import {
  addMembership,
  createOrganizationWorld,
  expectNothingPrivate,
  expectReason,
  makeOrganization,
  post,
  rolesIn,
  standardOrganization,
} from "../selfservice/organization-support.js";
import { type Person, type World, capture, createWorld, expectRefusal, reverified } from "./support.js";

function people(world: World): Record<"owner" | "manager" | "member" | "viewer" | "outsider" | "admin", Person> {
  return world.people as Record<"owner" | "manager" | "member" | "viewer" | "outsider" | "admin", Person>;
}

const ROUTES = [
  ["/admin/organizations", "GET"],
  ["/admin/organization?organizationId=x", "GET"],
  ["/admin/organization/update", "POST"],
  ["/admin/organization/delete", "POST"],
  ["/admin/organization/members/add", "POST"],
  ["/admin/organization/members/role", "POST"],
  ["/admin/organization/members/remove", "POST"],
] as const;

describe("the admin's organisation routes", () => {
  it("answer a user who is not an admin exactly as a path that does not exist, and are absent while organisations are off", async () => {
    const world = await createOrganizationWorld();
    const { owner } = people(world);
    const id = await standardOrganization(world);
    const missing = await capture(await world.send("/admin/no-such-path", { as: owner }));
    for (const [path, method] of ROUTES) {
      const response = await world.send(path, { method, as: owner, ...(method === "POST" ? { body: JSON.stringify({ organizationId: id }) } : {}) });
      await expectRefusal(response, 404, "not_found");
      expect(await capture(response)).toBe(missing);
    }
    expect(rolesIn(world, id)[owner.userId]).toBe("admin");

    const off = await createWorld({ people: ["A"], admins: ["A"] });
    for (const [path, method] of ROUTES) {
      await expectRefusal(await off.send(path, { method, as: off.people.A as Person, ...(method === "POST" ? { body: "{}" } : {}) }), 404, "not_found");
    }
  });

  it("GET /admin/organizations pages every organisation; GET /admin/organization shows it with members and publicMetadata", async () => {
    const world = await createOrganizationWorld();
    const { admin, outsider } = people(world);
    const id = await standardOrganization(world);
    const other = await makeOrganization(world, outsider, "other");
    const list = (await (await world.send("/admin/organizations", { as: admin })).json()) as { organizations: { id: string }[]; nextCursor: null };
    expect(list.organizations.map((entry) => entry.id)).toEqual([id, other]);
    expect(Object.keys(list.organizations[0] as object).sort()).toEqual(["createdAt", "id", "imageUrl", "memberCount", "name", "slug"]);
    expect((list.organizations as unknown as { memberCount: number }[]).map((entry) => entry.memberCount)).toEqual([4, 1]);
    expect(list.nextCursor).toBeNull();

    const detail = (await (await world.send(`/admin/organization?organizationId=${id}`, { as: admin })).json()) as Record<string, unknown>;
    expect(detail.organization).toMatchObject({ id, name: "Org acme", slug: "acme", memberCount: 4, publicMetadata: { plan: "pro" } });
    expect((detail.members as { role: string }[]).map((entry) => entry.role)).toEqual(["admin", "manager", "member", "viewer"]);
    expect(detail.nextCursor).toBeNull();
    await expectRefusal(await world.send("/admin/organization?organizationId=organizations%3Amissing", { as: admin }), 404, "not_found");
    await expectRefusal(await world.send("/admin/organizations?cursor=organizations.x", { as: admin }), 400, "invalid_request");
    await expectNothingPrivate(world);
  });

  it("GET /admin/user lists the user's memberships", async () => {
    const world = await createOrganizationWorld();
    const { admin, member } = people(world);
    const id = await standardOrganization(world);
    const body = (await (await world.send(`/admin/user?userId=${member.userId}`, { as: admin })).json()) as Record<string, unknown>;
    expect(body.memberships).toEqual([{ organizationId: id, name: "Org acme", slug: "acme", imageUrl: null, role: "member" }]);
    await expectNothingPrivate(world);
  });

  it("update an organisation as admin, whatever their role; a taken slug is slug_taken", async () => {
    const world = await createOrganizationWorld();
    const { admin, outsider } = people(world);
    const id = await standardOrganization(world);
    await makeOrganization(world, outsider, "taken");
    expect(await (await world.send("/admin/organization/update", { as: admin, ...post({ organizationId: id, name: "Renamed" }) })).json()).toEqual({ done: true });
    expect(world.adapter.dump("organizations").find((row) => row._id === id)?.name).toBe("Renamed");
    await expectReason(await world.send("/admin/organization/update", { as: admin, ...post({ organizationId: id, slug: "taken" }) }), "slug_taken");
    await expectRefusal(await world.send("/admin/organization/update", { as: admin, ...post({ organizationId: "organizations:missing", name: "X" }) }), 404, "not_found");
  });

  it("delete needs a recent reverification, asked only once the organisation is known to exist; the admin is the actor", async () => {
    const world = await createOrganizationWorld();
    const { admin } = people(world);
    const id = await standardOrganization(world);
    await expectRefusal(await world.send("/admin/organization/delete", { as: admin, ...post({ organizationId: "organizations:missing" }) }), 404, "not_found");
    await expectRefusal(await world.send("/admin/organization/delete", { as: admin, ...post({ organizationId: id }) }), 403, "reverification_required");
    expect(world.adapter.dump("organizations")).toHaveLength(1);
    await reverified(world, admin);
    expect(await (await world.send("/admin/organization/delete", { as: admin, ...post({ organizationId: id }) })).json()).toEqual({ done: true });
    expect(world.adapter.dump("organizations")).toEqual([]);
    const event = world.adapter.dump("authEvents").find((row) => row.type === "organization_deleted");
    expect([event?.organizationId, event?.actorUserId]).toEqual([id, admin.userId]);
  });

  it("add a member by user id with a role; already a member, an unknown role and a missing user are refused", async () => {
    const world = await createOrganizationWorld();
    const { admin, outsider, member } = people(world);
    const id = await standardOrganization(world);
    const add = (userId: string, role: string) => world.send("/admin/organization/members/add", { as: admin, ...post({ organizationId: id, userId, role }) });
    expect(await (await add(outsider.userId, "admin")).json()).toEqual({ done: true });
    expect(rolesIn(world, id)[outsider.userId]).toBe("admin");
    const event = world.adapter.dump("authEvents").find((row) => row.type === "member_added" && row.userId === outsider.userId);
    expect([event?.organizationId, event?.actorUserId]).toEqual([id, admin.userId]);
    await expectReason(await add(member.userId, "member"), "already_member");
    await expectReason(await add(admin.userId, "ghost"), "unknown_role");
    await expectRefusal(await add("users:missing", "member"), 404, "not_found");
    await expectRefusal(await world.send("/admin/organization/members/add", { as: admin, ...post({ organizationId: "organizations:missing", userId: admin.userId, role: "member" }) }), 404, "not_found");
    // An admin may add themselves, to repair an organisation.
    expect(await (await add(admin.userId, "admin")).json()).toEqual({ done: true });
  });

  it("set a role beyond any member's own, but never leave the organisation without a manager", async () => {
    const world = await createOrganizationWorld();
    const { admin, owner, viewer, outsider } = people(world);
    const id = await makeOrganization(world, owner);
    await addMembership(world, id, viewer, "viewer");
    const role = (userId: string, value: string) => world.send("/admin/organization/members/role", { as: admin, ...post({ organizationId: id, userId, role: value }) });
    await expectReason(await role(owner.userId, "member"), "last_manager");
    expect(await (await role(viewer.userId, "admin")).json()).toEqual({ done: true });
    expect(await (await role(owner.userId, "viewer")).json()).toEqual({ done: true });
    expect(rolesIn(world, id)).toEqual({ [owner.userId]: "viewer", [viewer.userId]: "admin" });
    const event = world.adapter.dump("authEvents").find((row) => row.type === "member_role_changed");
    expect(event?.actorUserId).toBe(admin.userId);
    await expectReason(await role(outsider.userId, "member"), "not_member");
    await expectReason(await role(viewer.userId, "ghost"), "unknown_role");
  });

  it("remove a member, never the last manager", async () => {
    const world = await createOrganizationWorld();
    const { admin, owner, member, outsider } = people(world);
    const id = await makeOrganization(world, owner);
    await addMembership(world, id, member, "member");
    const remove = (userId: string) => world.send("/admin/organization/members/remove", { as: admin, ...post({ organizationId: id, userId }) });
    await expectReason(await remove(owner.userId), "last_manager");
    await expectReason(await remove(outsider.userId), "not_member");
    expect(await (await remove(member.userId)).json()).toEqual({ done: true });
    expect(rolesIn(world, id)).toEqual({ [owner.userId]: "admin" });
    const event = world.adapter.dump("authEvents").find((row) => row.type === "member_removed");
    expect([event?.userId, event?.actorUserId]).toEqual([member.userId, admin.userId]);
  });

  it("count admin_read for the GETs and admin_write for the POSTs", async () => {
    const world = await createOrganizationWorld();
    const { admin } = people(world);
    const id = await standardOrganization(world);
    world.calls.length = 0;
    await world.send(`/admin/organization?organizationId=${id}`, { as: admin });
    await world.send("/admin/organization/update", { as: admin, ...post({ organizationId: id, name: "New" }) });
    const keys = world.calls.filter((call) => call.operation === "hitRateLimit").map((call) => String(call.args[0]).split(":")[0]);
    expect(keys).toEqual(["admin_read", "admin_write"]);
  });
});

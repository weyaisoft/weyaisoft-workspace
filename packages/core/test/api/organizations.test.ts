// TST-0129 (server API): the organisation methods of createAuthApi (ARC-0086) act as the app, with no role checked, and
// keep the last-manager rule; they need the validated config with organisations on. Deleting an organisation schedules
// the cleanup job, which removes its memberships, run through the in-memory adapter's job list.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/api/index.js";
import { validateConfig } from "../../src/config/index.js";
import { addUser, createFixture } from "../revoke/support.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function config(enabled = true) {
  return validateConfig({
    publicUrl: "https://auth.example.com/auth",
    providers: [github()],
    organizations: { enabled, invitationUrl: "/join", creation: "admins" },
  });
}

describe("the server API's organisation methods", () => {
  it("create an organisation for any user, whatever organizations.creation says, with both metadata objects", async () => {
    const adapter = createFixture();
    const api = createAuthApi(adapter, config());
    const owner = await addUser(adapter);
    const created = await api.createOrganization({ name: "Acme", slug: "acme", createdBy: owner });
    expect(created.outcome).toBe("created");
    if (created.outcome !== "created") return;
    expect(created.organization).toMatchObject({ name: "Acme", slug: "acme", imageUrl: null, createdBy: owner, publicMetadata: {}, privateMetadata: {} });
    expect(await api.createOrganization({ name: "Other", slug: "acme", createdBy: owner })).toEqual({ outcome: "slug_taken" });
    expect(await api.createOrganization({ name: "Other", slug: "other", createdBy: "users:missing" })).toEqual({ outcome: "user_not_found" });

    const id = created.organization.id;
    expect(await api.setOrganizationPublicMetadata(id, { plan: "pro" })).toEqual({ outcome: "updated" });
    expect(await api.setOrganizationPrivateMetadata(id, { customer: "c1" })).toEqual({ outcome: "updated" });
    expect(await api.getOrganization(id)).toMatchObject({ publicMetadata: { plan: "pro" }, privateMetadata: { customer: "c1" } });
    expect(await api.getOrganization("organizations:missing")).toBeNull();
    const updated = await api.updateOrganization(id, { name: "Acme Ltd" });
    expect(updated.outcome === "updated" ? updated.organization.name : null).toBe("Acme Ltd");
    expect((await api.listOrganizations()).organizations.map((organization) => organization.id)).toEqual([id]);
    await expect(api.listOrganizations({ limit: 101 })).rejects.toBeInstanceOf(TypeError);
  });

  it("add a member by id, change roles, list and remove members, and keep the last manager", async () => {
    const adapter = createFixture();
    const api = createAuthApi(adapter, config());
    const owner = await addUser(adapter, { displayName: "Owner" });
    const second = await addUser(adapter, { displayName: "Second" });
    const created = await api.createOrganization({ name: "Acme", slug: "acme", createdBy: owner });
    if (created.outcome !== "created") throw new Error("not created");
    const id = created.organization.id;

    expect(await api.setMemberRole(id, owner, "member")).toEqual({ outcome: "last_manager" });
    expect(await api.removeMember(id, owner)).toEqual({ outcome: "last_manager" });
    expect(await api.addMember(id, second, "owner")).toEqual({ outcome: "unknown_role" });
    expect(await api.addMember(id, second, "member")).toEqual({ outcome: "added" });
    const page = await api.listMembers(id);
    expect(page.outcome === "page" ? page.members.map((member) => [member.organizationId, member.displayName, member.role]) : null).toEqual([
      [id, "Owner", "admin"],
      [id, "Second", "member"],
    ]);
    expect(await api.setMemberRole(id, second, "admin")).toEqual({ outcome: "updated" });
    expect(await api.removeMember(id, owner)).toEqual({ outcome: "removed" });
    expect(await api.removeMember(id, second)).toEqual({ outcome: "last_manager" });
    expect(await api.listMembers("organizations:missing")).toEqual({ outcome: "not_found" });
  });

  it("delete an organisation at once and its memberships through the scheduled cleanup job", async () => {
    const adapter = createFixture();
    const api = createAuthApi(adapter, config());
    const owner = await addUser(adapter);
    const created = await api.createOrganization({ name: "Acme", slug: "acme", createdBy: owner });
    if (created.outcome !== "created") throw new Error("not created");
    expect(await api.deleteOrganization(created.organization.id)).toEqual({ outcome: "deleted" });
    expect(adapter.dump("organizations")).toEqual([]);
    expect(adapter.dump("memberships")).toHaveLength(1);
    const cleanup = adapter.jobs.list().find((pending) => pending.job.operation === "organizationCleanupBatch");
    expect(cleanup?.job).toEqual({ operation: "organizationCleanupBatch", organizationId: created.organization.id });
    while (adapter.jobs.list().some((pending) => pending.job.operation === "organizationCleanupBatch")) await adapter.jobs.runNext();
    expect(adapter.dump("memberships")).toEqual([]);
    const events = adapter.dump("authEvents").filter((event) => event.type === "organization_deleted");
    expect(events.map((event) => [event.organizationId, event.userId, event.actorUserId])).toEqual([[created.organization.id, undefined, undefined]]);
  });

  it("refuse, naming the setting, without the config or while organisations are off; the user methods need neither", async () => {
    const adapter = createFixture();
    const owner = await addUser(adapter);
    const without = createAuthApi(adapter);
    await expect(without.getOrganization("organizations:1")).rejects.toThrow(
      new TypeError("getOrganization: pass the validated config as createAuthApi's second argument to use organisations"),
    );
    const off = createAuthApi(adapter, config(false));
    await expect(off.createOrganization({ name: "Acme", slug: "acme", createdBy: owner })).rejects.toThrow(
      new TypeError("createOrganization: organisations are off; set organizations.enabled to true"),
    );
    expect((await off.getUser(owner))?.id).toBe(owner);
    expect(adapter.dump("organizations")).toEqual([]);
    expect(() => createAuthApi(adapter, { ...config() })).toThrow(new TypeError("createAuthApi: config must be the object validateConfig returns, or left out"));
  });

  it("TST-0131: createInvitation returns the link once, gives it to onInvitationCreated, keeps only the hash; revokeInvitation deletes", async () => {
    const seen: string[] = [];
    const adapter = createFixture({ hooks: { onInvitationCreated: ({ url, role, invitedBy }) => void seen.push(`${role} ${invitedBy} ${url}`) } });
    const api = createAuthApi(adapter, config());
    const owner = await addUser(adapter);
    const created = await api.createOrganization({ name: "Acme", slug: "acme", createdBy: owner });
    if (created.outcome !== "created") throw new Error("not created");
    const id = created.organization.id;

    const invited = await api.createInvitation({ organizationId: id, role: "admin", invitedBy: owner });
    if (invited.outcome !== "created") throw new Error(`createInvitation answered ${invited.outcome}`);
    expect(invited.url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    expect(invited.invitation).toEqual({
      id: invited.invitation.id,
      organizationId: id,
      role: "admin",
      invitedBy: owner,
      createdAt: invited.invitation.createdAt,
      expiresAt: invited.invitation.createdAt + 604_800_000,
    });
    expect(seen).toEqual([`admin ${owner} ${invited.url}`]);
    const token = invited.url.slice(invited.url.indexOf("=") + 1);
    expect(JSON.stringify(adapter.dump("invitations"))).not.toContain(token);
    expect(JSON.stringify(adapter.dump("authEvents"))).not.toContain(token);

    expect(await api.createInvitation({ organizationId: id, role: "owner", invitedBy: owner })).toEqual({ outcome: "unknown_role" });
    expect(await api.createInvitation({ organizationId: id, role: "member", invitedBy: "users:missing" })).toEqual({ outcome: "user_not_found" });
    expect(await api.createInvitation({ organizationId: "organizations:missing", role: "member", invitedBy: owner })).toEqual({ outcome: "not_found" });
    await expect(api.createInvitation({ organizationId: id, role: "member", invitedBy: owner, expiresInSeconds: 2_592_001 })).rejects.toBeInstanceOf(TypeError);
    await expect(api.createInvitation({ organizationId: id, role: "member", invitedBy: owner, extra: 1 } as never)).rejects.toBeInstanceOf(TypeError);
    expect(seen).toHaveLength(1);

    expect(await api.revokeInvitation(id, invited.invitation.id)).toEqual({ outcome: "revoked" });
    expect(await api.revokeInvitation(id, invited.invitation.id)).toEqual({ outcome: "not_found" });
    expect(adapter.dump("invitations")).toEqual([]);
    await expect(createAuthApi(adapter, config(false)).createInvitation({ organizationId: id, role: "member", invitedBy: owner })).rejects.toThrow(
      new TypeError("createInvitation: organisations are off; set organizations.enabled to true"),
    );
  });
});

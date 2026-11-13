// TST-0129 (flows): the organisation flows' argument checks and the role lookup. A wrong actor, policy or profile is a
// fault in the calling code: a TypeError naming the argument, before anything is read or written. A role is looked up
// only among the policy's own roles, so a stored role named after an inherited property holds nothing.

import { describe, expect, it } from "vitest";
import type { OrganizationPolicy } from "../../src/storage/index.js";
import { addUser, createFixture } from "../revoke/support.js";

const policy: OrganizationPolicy = {
  roles: { admin: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage"], member: ["org:memberships:read"] },
  creatorRole: "admin",
  creation: "anyone",
  adminUserIds: [],
  createLimit: { limit: 10, windowSeconds: 600 },
};

describe("organisation flows", () => {
  it("refuse a wrong actor, policy or profile with a TypeError naming it, writing nothing", async () => {
    const adapter = createFixture();
    const owner = await addUser(adapter);
    const input = { name: "Acme", slug: "acme", imageUrl: null };
    const cases: [unknown, unknown, unknown, string][] = [
      [{ kind: "owner", userId: owner }, input, policy, "createOrganization: actor must be"],
      [{ kind: "app", userId: owner }, input, policy, "createOrganization: actor must be"],
      [{ kind: "app" }, { ...input, slug: "Acme" }, policy, "createOrganization: input.slug must be"],
      [{ kind: "app" }, { ...input, name: "" }, policy, "createOrganization: input.name must be"],
      [{ kind: "app" }, { ...input, imageUrl: "javascript:alert(1)" }, policy, "createOrganization: input.imageUrl must be"],
      [{ kind: "app" }, { ...input, extra: 1 }, policy, "createOrganization: input must be"],
      [{ kind: "app" }, input, { ...policy, creatorRole: "owner" }, "createOrganization: policy.creatorRole must be"],
      [{ kind: "app" }, input, { ...policy, roles: { "Bad Key": [] } }, "createOrganization: policy.roles must be"],
      [{ kind: "app" }, input, { ...policy, createLimit: { limit: 0, windowSeconds: 600 } }, "createOrganization: policy.createLimit.limit must be"],
      [{ kind: "admin", userId: owner }, input, policy, "createOrganization: actor.userId must be a user in policy.adminUserIds"],
    ];
    for (const [actor, given, rules, message] of cases) {
      await expect(adapter.createOrganization(actor as never, owner, given as never, rules as never)).rejects.toThrow(message);
    }
    expect(adapter.dump("organizations")).toEqual([]);
    expect(adapter.dump("memberships")).toEqual([]);
  });

  it("give a stored role named after an inherited property no permission", async () => {
    const adapter = createFixture();
    const owner = await addUser(adapter);
    const member = await addUser(adapter);
    const created = await adapter.createOrganization({ kind: "app" }, owner, { name: "Acme", slug: "acme", imageUrl: null }, policy);
    if (created.outcome !== "created") throw new Error("not created");
    const id = created.organization.id;
    const now = adapter.clock.now();
    await adapter.transact((tx) => tx.insert("memberships", { organizationId: id, userId: member, role: "constructor", createdAt: now, updatedAt: now }));
    expect(await adapter.listMembers({ kind: "member", userId: member }, id, null, policy)).toEqual({ outcome: "forbidden" });
    expect((await adapter.getMembership(id, member, policy))?.permissions).toEqual([]);
    await expect(adapter.addMember({ kind: "app" }, id, owner, "constructor", policy)).resolves.toEqual({ outcome: "unknown_role" });
  });
});

// TST-0132, the storage part (ARC-0089): the webhook slot on the in-memory adapter for organisations and memberships.
// Each operation runs as one adapter operation through a transaction that carries a recording slot. Creating,
// updating and deleting an organisation, and adding, changing and removing a member, each call the slot in the same
// operation; an accepted invitation is a membership created and an invitation has no event; deleting an organisation
// gives organization.deleted alone; deleting a user gives one organizationMembership.deleted per membership.

import { describe, expect, it } from "vitest";
import { flows, type IndexRange, type OperationContext, type OrganizationPolicy, type ScheduledJob, type TableName, type Transaction } from "../../src/storage/index.js";
import type { MemoryAdapter } from "../../src/testing/index.js";
import { addUser, createFixture } from "../revoke/support.js";

type Slot = NonNullable<OperationContext["webhookSlot"]>;
type SlotEvent = Parameters<Slot>[0];

const policy: OrganizationPolicy = {
  roles: {
    admin: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
    member: ["org:memberships:read"],
  },
  creatorRole: "admin",
  creation: "anyone",
  adminUserIds: [],
  createLimit: { limit: 10, windowSeconds: 600 },
};
const APP = { kind: "app" } as const;

/** The transaction with the slot set, every other member the adapter's own. */
function withSlot(tx: Transaction, slot: Slot): Transaction {
  return {
    settings: tx.settings,
    hooks: tx.hooks,
    webhookSlot: slot,
    now: () => tx.now(),
    get: (table: TableName, id: string) => tx.get(table, id),
    query: (table: TableName, index: string, range?: IndexRange) => (tx.query as (t: TableName, i: string, r?: IndexRange) => Promise<unknown[]>)(table, index, range),
    insert: (table: TableName, fields: object) => (tx.insert as (t: TableName, f: object) => Promise<string>)(table, fields),
    patch: (table: TableName, id: string, fields: object) => (tx.patch as (t: TableName, i: string, f: object) => Promise<void>)(table, id, fields),
    delete: (table: TableName, id: string) => tx.delete(table, id),
    schedule: (delayMs: number, job: ScheduledJob) => tx.schedule(delayMs, job),
    jobPending: (jobId: string) => tx.jobPending(jobId),
  } as unknown as Transaction;
}

/** Runs `flow` as one adapter operation with a recording slot; returns its result and the slot's events. */
async function recorded<R>(adapter: MemoryAdapter, flow: (tx: Transaction) => Promise<R>): Promise<{ result: R; events: SlotEvent[] }> {
  const events: SlotEvent[] = [];
  const result = await adapter.transact((tx) => flow(withSlot(tx, (event) => void events.push(event))));
  return { result, events };
}

const types = (events: readonly SlotEvent[]): string[] => events.map((event) => event.type);

async function createOrg(adapter: MemoryAdapter, creator: string, slug = "acme"): Promise<string> {
  const { result } = await recorded(adapter, (tx) => flows.createOrganization(tx, APP, creator, { name: "Acme", slug, imageUrl: null }, policy));
  if (result.outcome !== "created") throw new Error("test: the organisation was not created");
  return result.organization.id;
}

async function addTo(adapter: MemoryAdapter, organizationId: string, userId: string, role = "member"): Promise<void> {
  const { result } = await recorded(adapter, (tx) => flows.addMember(tx, APP, organizationId, userId, role, policy));
  if (result.outcome !== "added") throw new Error("test: the member was not added");
}

describe("organisation webhook slot", () => {
  it("gives organization.created, then the creator's membership, with the count including the creator", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const { events } = await recorded(adapter, (tx) => flows.createOrganization(tx, APP, creator, { name: "Acme", slug: "acme", imageUrl: null }, policy));
    expect(types(events)).toEqual(["organization.created", "organizationMembership.created"]);
    const [organization, membership] = events;
    expect(organization).toMatchObject({ organization: { slug: "acme", memberCount: 1 } });
    expect(membership).toMatchObject({ membership: { userId: creator, role: "admin" } });
  });

  it("gives organization.updated for a name, slug, image or public metadata change, and not for a no-op or private metadata", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const id = await createOrg(adapter, creator);
    const update = (changes: object) => recorded(adapter, (tx) => flows.updateOrganization(tx, APP, id, changes, policy));
    expect(types((await update({ name: "Acme Ltd" })).events)).toEqual(["organization.updated"]);
    expect(types((await update({ slug: "acme-ltd" })).events)).toEqual(["organization.updated"]);
    expect(types((await update({ imageUrl: "https://example.com/a.png" })).events)).toEqual(["organization.updated"]);
    expect(types((await update({ name: "Acme Ltd" })).events)).toEqual([]);
    expect(types((await recorded(adapter, (tx) => flows.setOrganizationPublicMetadata(tx, id, { plan: "x" }))).events)).toEqual(["organization.updated"]);
    expect(types((await recorded(adapter, (tx) => flows.setOrganizationPrivateMetadata(tx, id, { note: "x" }))).events)).toEqual([]);
  });

  it("gives no organization.updated when only the member count changes", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const id = await createOrg(adapter, creator);
    const other = await addUser(adapter);
    const { events } = await recorded(adapter, (tx) => flows.addMember(tx, APP, id, other, "member", policy));
    expect(types(events)).toEqual(["organizationMembership.created"]);
  });

  it("gives the membership events for adding, a role change, a removal and a leaving", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const other = await addUser(adapter);
    const third = await addUser(adapter);
    const id = await createOrg(adapter, creator);

    const added = await recorded(adapter, (tx) => flows.addMember(tx, APP, id, other, "member", policy));
    expect(added.events).toMatchObject([{ type: "organizationMembership.created", membership: { organizationId: id, userId: other, role: "member" } }]);

    const changed = await recorded(adapter, (tx) => flows.setMemberRole(tx, APP, id, other, "admin", policy));
    expect(changed.events).toMatchObject([{ type: "organizationMembership.updated", membership: { userId: other, role: "admin" } }]);
    expect(types((await recorded(adapter, (tx) => flows.setMemberRole(tx, APP, id, other, "admin", policy))).events)).toEqual([]);

    const removed = await recorded(adapter, (tx) => flows.removeMember(tx, APP, id, other, policy));
    expect(removed.events).toMatchObject([{ type: "organizationMembership.deleted", membership: { userId: other, role: "admin" } }]);

    await addTo(adapter, id, third);
    const left = await recorded(adapter, (tx) => flows.leaveOrganization(tx, third, id, policy));
    expect(left.events).toMatchObject([{ type: "organizationMembership.deleted", membership: { userId: third, role: "member" } }]);
  });

  it("gives organizationMembership.created for an accepted invitation, and nothing for creating or revoking one", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const joiner = await addUser(adapter);
    const id = await createOrg(adapter, creator);
    const tokenHash = "a".repeat(43);
    const created = await recorded(adapter, (tx) =>
      flows.createInvitation(tx, APP, { organizationId: id, role: "member", expiresInSeconds: 3600, invitedBy: creator, tokenHash }, policy),
    );
    expect(created.events).toEqual([]);
    if (created.result.outcome !== "created") throw new Error("test: the invitation was not created");
    const accepted = await recorded(adapter, (tx) => flows.acceptInvitation(tx, joiner, tokenHash, policy));
    expect(accepted.events).toMatchObject([{ type: "organizationMembership.created", membership: { organizationId: id, userId: joiner, role: "member" } }]);

    const second = "b".repeat(43);
    const again = await recorded(adapter, (tx) =>
      flows.createInvitation(tx, APP, { organizationId: id, role: "member", expiresInSeconds: 3600, invitedBy: creator, tokenHash: second }, policy),
    );
    if (again.result.outcome !== "created") throw new Error("test: the second invitation was not created");
    const invitationId = again.result.invitation.id;
    expect((await recorded(adapter, (tx) => flows.revokeInvitation(tx, APP, id, invitationId, policy))).events).toEqual([]);
  });

  it("gives only organization.deleted when an organisation is deleted, and nothing from its cleanup", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const other = await addUser(adapter);
    const id = await createOrg(adapter, creator);
    await addTo(adapter, id, other);
    const deleted = await recorded(adapter, (tx) => flows.deleteOrganization(tx, APP, id, policy));
    expect(deleted.events).toEqual([{ type: "organization.deleted", organizationId: id }]);
    const cleanup = await recorded(adapter, (tx) => flows.organizationCleanupBatch(tx, id));
    expect(cleanup.events).toEqual([]);
    expect(adapter.dump("memberships")).toEqual([]);
  });

  it("gives one organizationMembership.deleted per membership when a user is deleted", async () => {
    const adapter = createFixture();
    const first = await addUser(adapter);
    const second = await addUser(adapter);
    const doomed = await addUser(adapter);
    const orgA = await createOrg(adapter, first, "org-a");
    const orgB = await createOrg(adapter, second, "org-b");
    await addTo(adapter, orgA, doomed);
    await addTo(adapter, orgB, doomed, "admin");

    const started = await recorded(adapter, (tx) => flows.deleteUserStart(tx, doomed));
    expect(types(started.events)).toEqual([]);
    const cleanup = await recorded(adapter, (tx) => flows.cleanupBatch(tx, doomed));
    expect(cleanup.result.outcome).toBe("done");
    expect(cleanup.events).toHaveLength(2);
    expect(types(cleanup.events)).toEqual(["organizationMembership.deleted", "organizationMembership.deleted"]);
    const gone = cleanup.events.map((event) => (event.type === "organizationMembership.deleted" ? [event.membership.organizationId, event.membership.role] : null));
    expect(gone).toEqual(expect.arrayContaining([[orgA, "member"], [orgB, "admin"]]));
  });

  it("gives no membership event for a membership whose organisation is already deleted", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    const member = await addUser(adapter);
    const id = await createOrg(adapter, creator);
    await addTo(adapter, id, member);
    await recorded(adapter, (tx) => flows.deleteOrganization(tx, APP, id, policy));
    await recorded(adapter, (tx) => flows.deleteUserStart(tx, member));
    const cleanup = await recorded(adapter, (tx) => flows.cleanupBatch(tx, member));
    expect(cleanup.events).toEqual([]);
  });

  it("discards the operation's writes when the slot throws", async () => {
    const adapter = createFixture();
    const creator = await addUser(adapter);
    await expect(
      adapter.transact((tx) =>
        flows.createOrganization(
          withSlot(tx, () => {
            throw new Error("slot refused");
          }),
          APP,
          creator,
          { name: "Acme", slug: "acme", imageUrl: null },
          policy,
        ),
      ),
    ).rejects.toThrow("slot refused");
    expect(adapter.dump("organizations")).toEqual([]);
    expect(adapter.dump("memberships")).toEqual([]);
  });
});

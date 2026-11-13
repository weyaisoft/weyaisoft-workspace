// TST-0132 (ARC-0089), end to end: a storage with two endpoints pointing at local receivers and a running delivery loop.
// One endpoint has no events list and the other lists the six organisation events. Creating, updating and deleting
// organisations, adding, changing and removing members, accepting an invitation and deleting a user with two
// memberships are done through the operations; each delivery is verified with verifyWebhook. The endpoint without a
// list gets only user events, the listing one gets exactly its types, an accepted invitation is
// organizationMembership.created, an organisation's deletion sends only organization.deleted, and a user's deletion sends
// one organizationMembership.deleted per membership. No payload holds private metadata.

import { describe, expect, it } from "vitest";
import { verifyWebhook, type WebhookEvent } from "@evo-auth/core";
import type { OrganizationPolicy } from "@evo-auth/core/storage";
import { freshPath, openAdapter } from "../storage/support.js";
import { GITHUB, deliveryRows, newSecret, signIn, startReceiver, webhookContext, webhooksOver, type Receiver } from "./support.js";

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
const ORGANIZATION_EVENTS = [
  "organization.created",
  "organization.updated",
  "organization.deleted",
  "organizationMembership.created",
  "organizationMembership.updated",
  "organizationMembership.deleted",
] as const;

const profile = (n: number) => ({ ...GITHUB, providerUserId: String(1000 + n), login: `user${n}`, displayName: `User ${n}`, email: `user${n}@example.com` });

async function verified(receiver: Receiver, secret: string): Promise<WebhookEvent[]> {
  const events: WebhookEvent[] = [];
  for (const request of receiver.received) events.push(await verifyWebhook({ secrets: [secret], headers: request.headers, body: request.body }));
  return events;
}

describe("organisation webhooks on a running server", () => {
  it("sends each organisation change to the endpoint that lists it, and only user events to the one without a list", async () => {
    const plainReceiver = await startReceiver();
    const orgReceiver = await startReceiver();
    const plainSecret = newSecret();
    const orgSecret = newSecret();
    const path = freshPath();
    const adapter = openAdapter({ now: () => Date.now() }, path);
    const webhooks = webhooksOver(adapter, [
      { id: "plain", url: plainReceiver.url, secret: plainSecret },
      { id: "orgs", url: orgReceiver.url, secret: orgSecret, events: ORGANIZATION_EVENTS },
    ]);
    const storage = adapter.operations(webhookContext(webhooks));
    webhooks.loop.start();

    const creator = (await signIn(storage, profile(1))).userId;
    const member = (await signIn(storage, profile(2))).userId;
    const invited = (await signIn(storage, profile(3))).userId;

    const first = await storage.createOrganization(APP, creator, { name: "Acme", slug: "acme", imageUrl: null }, policy);
    const second = await storage.createOrganization(APP, creator, { name: "Beta", slug: "beta", imageUrl: null }, policy);
    if (first.outcome !== "created" || second.outcome !== "created") throw new Error("test: the organisations were not created");
    const a = first.organization.id;
    const b = second.organization.id;

    expect(await storage.updateOrganization(APP, a, { name: "Acme Ltd" }, policy)).toMatchObject({ outcome: "updated" });
    expect(await storage.setOrganizationPrivateMetadata(a, { note: "private-note-value" })).toEqual({ outcome: "updated" });
    expect(await storage.addMember(APP, a, member, "member", policy)).toEqual({ outcome: "added" });
    expect(await storage.setMemberRole(APP, a, member, "admin", policy)).toEqual({ outcome: "updated" });
    expect(await storage.removeMember(APP, a, member, policy)).toEqual({ outcome: "removed" });

    const tokenHash = "t".repeat(43);
    const invitation = await storage.createInvitation(APP, { organizationId: a, role: "member", expiresInSeconds: 3600, invitedBy: creator, tokenHash }, policy);
    expect(invitation.outcome).toBe("created");
    expect(await storage.acceptInvitation(invited, tokenHash, policy)).toMatchObject({ outcome: "accepted" });
    expect(await storage.addMember(APP, b, invited, "admin", policy)).toEqual({ outcome: "added" });

    // The user with two memberships is deleted, then the second organisation.
    expect(await storage.deleteUserStart(invited)).toEqual({ outcome: "started" });
    expect(await storage.cleanupBatch(invited)).toMatchObject({ outcome: "done" });
    expect(await storage.deleteOrganization(APP, b, policy)).toEqual({ outcome: "deleted" });
    expect(await storage.organizationCleanupBatch(b)).toMatchObject({ outcome: "done" });

    await orgReceiver.waitFor(13);
    // The loop records each result after its send, so wait until every row is delivered before stopping it.
    const deadline = Date.now() + 5_000;
    while (!deliveryRows(path).every((row) => row.state === "delivered")) {
      if (Date.now() > deadline) throw new Error("test: the deliveries were not all recorded as delivered");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await webhooks.loop.stop();

    const orgEvents = await verified(orgReceiver, orgSecret);
    expect(orgEvents.map((event) => event.type)).toEqual([
      "organization.created",
      "organizationMembership.created",
      "organization.created",
      "organizationMembership.created",
      "organization.updated",
      "organizationMembership.created",
      "organizationMembership.updated",
      "organizationMembership.deleted",
      "organizationMembership.created",
      "organizationMembership.created",
      "organizationMembership.deleted",
      "organizationMembership.deleted",
      "organization.deleted",
    ]);
    const find = (type: string, index = 0) => orgEvents.filter((event) => event.type === type)[index];
    expect(find("organization.created")).toMatchObject({ data: { organization: { id: a, name: "Acme", slug: "acme", memberCount: 1 } } });
    expect(find("organization.updated")).toMatchObject({ data: { organization: { id: a, name: "Acme Ltd" } } });
    expect(find("organizationMembership.updated")).toMatchObject({ data: { membership: { organizationId: a, userId: member, role: "admin" } } });
    expect(find("organizationMembership.deleted", 0)).toMatchObject({ data: { membership: { organizationId: a, userId: member, role: "admin" } } });
    // The accepted invitation is a membership created; there is no invitation event.
    expect(find("organizationMembership.created", 3)).toMatchObject({ data: { membership: { organizationId: a, userId: invited, role: "member" } } });
    // The user's deletion: one membership deleted for each of the two memberships.
    const userDeleted = orgEvents.filter((event) => event.type === "organizationMembership.deleted").slice(1);
    expect(userDeleted.map((event) => (event.type === "organizationMembership.deleted" ? [event.data.membership.organizationId, event.data.membership.userId] : null))).toEqual(
      expect.arrayContaining([
        [a, invited],
        [b, invited],
      ]),
    );
    // The organisation's deletion sends only organization.deleted: no membership event follows it.
    expect(orgEvents[orgEvents.length - 1]).toMatchObject({ type: "organization.deleted", data: { id: b } });

    // The endpoint without a list got user events only, each one verified.
    await plainReceiver.waitFor(1);
    const plainEvents = await verified(plainReceiver, plainSecret);
    expect(plainEvents.length).toBeGreaterThanOrEqual(4);
    for (const event of plainEvents) expect(["user.created", "user.updated", "user.deleted"]).toContain(event.type);
    expect(plainEvents.filter((event) => event.type === "user.created")).toHaveLength(3);
    expect(plainEvents.filter((event) => event.type === "user.deleted")).toHaveLength(1);

    // The outbox agrees, and no body holds private metadata or any other private field.
    const rows = deliveryRows(path);
    expect(rows.every((row) => row.state === "delivered")).toBe(true);
    expect(rows.filter((row) => row.endpointId === "plain").every((row) => row.type.startsWith("user."))).toBe(true);
    expect(rows.filter((row) => row.endpointId === "orgs").map((row) => row.type)).toEqual(orgEvents.map((event) => event.type));
    for (const row of rows) {
      expect(row.body).not.toContain("private-note-value");
      if (row.type.startsWith("organization")) expect(row.body).not.toContain("privateMetadata");
    }
  });
});

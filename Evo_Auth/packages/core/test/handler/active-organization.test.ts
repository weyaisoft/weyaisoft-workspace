// TST-0130, core's part for the active organisation (ARC-0083, ARC-0088): POST {basePath}/organizations/active sets
// the session's active organisation and answers a token carrying o at once, or clears it for null; a non-member gets
// not_found with nothing written; every refresh reads storage again, so a changed role or slug is carried and a removal
// drops o and clears the session's field; a new session starts at the user's last organisation while still a member;
// with organisations off no token carries o and the route is not in the table. Everything goes through auth.handler
// over the in-memory adapter.

import { describe, expect, it } from "vitest";

import { organizationPolicy } from "../../src/config/organizations.js";
import { base64urlDecode } from "../../src/crypto/index.js";
import { flows } from "../../src/storage/index.js";
import {
  BASE,
  Browser,
  type World,
  cookieHeader,
  createWorld,
  expectRefusal,
  expectSignedIn,
  sessionRow,
  signInDirect,
} from "./support.js";

const SYSTEM = ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"];

const ORGANIZATIONS = {
  enabled: true,
  invitationUrl: "https://app.example.com/join",
  roles: {
    admin: { label: "Admin", permissions: [...SYSTEM, "docs:read", "docs:edit"] },
    member: { label: "Member", permissions: ["org:memberships:read", "docs:read"] },
    editor: { label: "Editor", permissions: ["org:memberships:read", "docs:read", "docs:edit"] },
  },
};

const APP = { kind: "app" } as const;

function payload(token: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(base64urlDecode(token.split(".")[1] as string) as Uint8Array)) as Record<string, unknown>;
}

/** A world with organisations on (unless told otherwise), an owner and an organisation the owner created. */
async function organizationWorld(enabled = true) {
  const world = await createWorld({ config: { organizations: { ...ORGANIZATIONS, enabled } } });
  const policy = organizationPolicy(world.config);
  const owner = await signInDirect(world);
  const created = await world.adapter.transact((tx) =>
    flows.createOrganization(tx, APP, owner.userId, { name: "Acme Research", slug: "acme-research", imageUrl: null }, policy),
  );
  if (created.outcome !== "created") throw new Error("test setup: createOrganization refused");
  return { world, policy, organizationId: created.organization.id };
}

/** A browser holding a live session's uat and refresh cookie, and the access token a first refresh gave it. */
async function signedIn(world: World, userId?: string): Promise<{ browser: Browser; userId: string; sessionId: string; token: string }> {
  const session = await signInDirect(world, userId);
  const browser = new Browser(world);
  browser.jar.set(world.cookies.names.uat, session.uat);
  browser.jar.set(world.cookies.names.refresh, session.first.value);
  const response = await browser.send("/token", { method: "POST" });
  expect(response.status).toBe(200);
  const { accessToken } = (await response.json()) as { accessToken: string };
  return { browser, userId: session.userId, sessionId: session.sessionId, token: accessToken };
}

async function setActive(browser: Browser, token: string, organizationId: string | null): Promise<Response> {
  return browser.send("/organizations/active", {
    method: "POST",
    bearer: token,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ organizationId }),
  });
}

async function refreshed(browser: Browser): Promise<Record<string, unknown>> {
  const response = await browser.send("/token", { method: "POST" });
  expect(response.status).toBe(200);
  return payload(((await response.json()) as { accessToken: string }).accessToken);
}

function userRow(world: World, userId: string) {
  return world.adapter.dump("users").find((user) => user._id === userId);
}

describe("TST-0130: the active organisation and the o claim", () => {
  it("sets the active organisation and answers a token carrying o at once, with the three cookies", async () => {
    const { world, policy, organizationId } = await organizationWorld();
    const member = await signedIn(world);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, member.userId, "member", policy));
    expect(payload(member.token)).not.toHaveProperty("o");

    const response = await setActive(member.browser, member.token, organizationId);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { accessToken: string; expiresAt: number };
    expect(Object.keys(body)).toEqual(["accessToken", "expiresAt"]);
    expectSignedIn(world, response);
    expect(member.browser.accessToken()).toBe(body.accessToken);
    expect(payload(body.accessToken).o).toEqual({ id: organizationId, slg: "acme-research", rol: "member" });
    expect(Object.keys(payload(body.accessToken)).at(-1)).toBe("o");
    expect(sessionRow(world, member.sessionId).activeOrganizationId).toBe(organizationId);
    expect(userRow(world, member.userId)?.lastActiveOrganizationId).toBe(organizationId);

  });

  it("clears the active organisation for null, and the next token carries no o", async () => {
    const { world, policy, organizationId } = await organizationWorld();
    const member = await signedIn(world);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, member.userId, "member", policy));
    const set = (await (await setActive(member.browser, member.token, organizationId)).json()) as { accessToken: string };

    const response = await setActive(member.browser, set.accessToken, null);
    expect(response.status).toBe(200);
    expect(payload(((await response.json()) as { accessToken: string }).accessToken)).not.toHaveProperty("o");
    expect(sessionRow(world, member.sessionId).activeOrganizationId).toBeUndefined();
    expect(userRow(world, member.userId)?.lastActiveOrganizationId).toBeUndefined();
  });

  it("answers not_found to someone who is not a member, or for an organisation that does not exist, and writes nothing", async () => {
    const { world, organizationId } = await organizationWorld();
    const stranger = await signedIn(world);
    const before = JSON.stringify([world.adapter.dump("sessions"), world.adapter.dump("users")]);
    const refreshCookie = stranger.browser.jar.get(world.cookies.names.refresh);
    for (const id of [organizationId, "organizations:999"]) {
      await expectRefusal(await setActive(stranger.browser, stranger.token, id), 404, "not_found");
    }
    expect(JSON.stringify([world.adapter.dump("sessions"), world.adapter.dump("users")])).toBe(before);
    expect(stranger.browser.jar.get(world.cookies.names.refresh)).toBe(refreshCookie);
  });

  it("refuses a refresh cookie of another session, and a body that is not exactly { organizationId }, writing nothing", async () => {
    const { world, policy, organizationId } = await organizationWorld();
    const member = await signedIn(world);
    const other = await signedIn(world, member.userId);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, member.userId, "member", policy));
    const before = JSON.stringify(world.adapter.dump("sessions"));

    // The Bearer token names one session while the refresh cookie belongs to another.
    const mixed = await member.browser.world.handle(
      new Request(`${BASE}/organizations/active`, {
        method: "POST",
        headers: {
          origin: "https://app.example.com",
          authorization: `Bearer ${member.token}`,
          "content-type": "application/json",
          cookie: cookieHeader(world, other.browser.jar.get(world.cookies.names.uat) as string, [other.browser.jar.get(world.cookies.names.refresh) as string]),
        },
        body: JSON.stringify({ organizationId }),
      }),
    );
    await expectRefusal(mixed, 401, "invalid_refresh");
    expect(mixed.headers.getSetCookie()).toEqual([]);

    for (const body of ['{"organizationId":5}', '{"organizationId":""}', '{"organizationId":"a","x":1}', "{}", "[]"]) {
      const response = await member.browser.send("/organizations/active", { method: "POST", bearer: member.token, body });
      await expectRefusal(response, 400, "invalid_request");
    }
    expect(JSON.stringify(world.adapter.dump("sessions"))).toBe(before);
  });

  it("carries a changed role and slug at the next refresh, and drops o and clears the session's field after a removal", async () => {
    const { world, policy, organizationId } = await organizationWorld();
    const member = await signedIn(world);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, member.userId, "member", policy));
    await setActive(member.browser, member.token, organizationId);

    await world.adapter.transact((tx) => flows.setMemberRole(tx, APP, organizationId, member.userId, "editor", policy));
    await world.adapter.transact((tx) => flows.updateOrganization(tx, APP, organizationId, { slug: "acme-labs" }, policy));
    expect((await refreshed(member.browser)).o).toEqual({ id: organizationId, slg: "acme-labs", rol: "editor" });

    await world.adapter.transact((tx) => flows.removeMember(tx, APP, organizationId, member.userId, policy));
    expect(await refreshed(member.browser)).not.toHaveProperty("o");
    expect(sessionRow(world, member.sessionId).activeOrganizationId).toBeUndefined();
  });

  it("starts a new session at the user's last organisation while still a member, and with none after leaving", async () => {
    const { world, policy, organizationId } = await organizationWorld();
    const first = await signedIn(world);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, first.userId, "member", policy));
    await setActive(first.browser, first.token, organizationId);

    const second = await signedIn(world, first.userId);
    expect(payload(second.token).o).toEqual({ id: organizationId, slg: "acme-research", rol: "member" });
    expect(sessionRow(world, second.sessionId).activeOrganizationId).toBe(organizationId);

    await world.adapter.transact((tx) => flows.leaveOrganization(tx, first.userId, organizationId, policy));
    const third = await signedIn(world, first.userId);
    expect(payload(third.token)).not.toHaveProperty("o");
    expect(sessionRow(world, third.sessionId).activeOrganizationId).toBeUndefined();
  });

  it("with organisations off, carries no o even for a session that names one, and has no route", async () => {
    const { world, policy, organizationId } = await organizationWorld(false);
    const member = await signedIn(world);
    await world.adapter.transact((tx) => flows.addMember(tx, APP, organizationId, member.userId, "member", policy));
    await world.adapter.transact(async (tx) => {
      const [row] = await tx.query("sessions", "by_sessionId", { eq: [member.sessionId], limit: 1 });
      await tx.patch("sessions", (row as { _id: string })._id, { activeOrganizationId: organizationId });
    });
    expect(await refreshed(member.browser)).not.toHaveProperty("o");
    await expectRefusal(await setActive(member.browser, member.token, organizationId), 404, "not_found");
  });
});

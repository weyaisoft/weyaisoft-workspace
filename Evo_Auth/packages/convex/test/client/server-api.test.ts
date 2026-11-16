// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0051 REQ-0072 TST-0049
// The createAuthApi cases of TST-0049: the server API reaching each of its operations from the app's own functions,
// holding none of the four operations that take refresh candidates, a write refused from a query's ctx, a throwing
// hook discarding the app's own earlier write, an error class not surviving the component boundary, and what
// setPublicMetadata gives the app for a key Convex itself refuses.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/client/index.js";
import { CONFIG_REFUSED } from "../../src/client/validated.js";
import { bindComponent, serverOperations, storageSettings } from "../../src/client/component.js";
import { components, internal } from "./app/_generated/api.js";
import { control } from "./control.js";
import { HOOKS, appRows, componentRows, createWorld, sessionIdOf, signIn, type Any, type World } from "./support.js";

const FOUR = ["exchangeRefresh", "signOut", "reverifyStart", "completeSignIn"];
const API_METHODS = [
  "addMember",
  "banUser",
  "createInvitation",
  "createOrganization",
  "deleteOrganization",
  "deleteUser",
  "getOrganization",
  "getUser",
  "listMembers",
  "listOrganizations",
  "listUsers",
  "removeMember",
  "removeSecondFactor",
  "revokeAllSessions",
  "revokeInvitation",
  "revokeSession",
  "setMemberRole",
  "setOrganizationPrivateMetadata",
  "setOrganizationPublicMetadata",
  "setPrivateMetadata",
  "setPublicMetadata",
  "setUsername",
  "unbanUser",
  "updateOrganization",
];
const STORAGE_OPERATIONS = [
  "addMember",
  "banUser",
  "changeUsername",
  "createInvitation",
  "createOrganization",
  "deleteOrganization",
  "deleteUserStart",
  "getOrganization",
  "getUser",
  "listMembers",
  "listOrganizations",
  "listUsers",
  "removeMember",
  "removeSecondFactor",
  "revokeAllSessions",
  "revokeInvitation",
  "revokeSession",
  "setMemberRole",
  "setOrganizationPrivateMetadata",
  "setOrganizationPublicMetadata",
  "setPrivateMetadata",
  "setPublicMetadata",
  "unbanUser",
  "updateOrganization",
];

const write = (world: World, entry: string, op: string, args: unknown[]): Promise<Any> =>
  world.t.mutation(internal["functions"]?.["apiWrite"], { entry, op, args });
const read = (world: World, op: string, args: unknown[]): Promise<Any> => world.t.query(internal["functions"]?.["apiRead"], { op, args });

/** A signed-in user and the server API made for the app's functions. */
async function setUp(): Promise<{ world: World; userId: string; sessionId: string }> {
  const world = await createWorld();
  const { browser } = await signIn(world);
  control.api = createAuthApi(components.evoauth, { config: world.config, hooks: HOOKS });
  const sessionId = sessionIdOf(browser);
  const user = (await read(world, "listUsers", [])).users[0];
  return { world, userId: user.id as string, sessionId };
}

describe("createAuthApi", () => {
  it("reaches each server API operation from the app's functions", async () => {
    const { world, userId, sessionId } = await setUp();
    expect(await read(world, "getUser", [userId])).toMatchObject({ id: userId, displayName: "Ada Lovelace", publicMetadata: {}, privateMetadata: {} });
    expect((await read(world, "listUsers", [{ limit: 10 }])).users.map((user: Any) => user.id)).toEqual([userId]);
    expect(await write(world, "a", "setPublicMetadata", [userId, { plan: "pro" }])).toEqual({ outcome: "updated" });
    expect(await write(world, "b", "setPrivateMetadata", [userId, { note: "vip" }])).toEqual({ outcome: "updated" });
    expect(await read(world, "getUser", [userId])).toMatchObject({ publicMetadata: { plan: "pro" }, privateMetadata: { note: "vip" } });
    expect(await write(world, "c", "revokeSession", [sessionId])).toEqual({ outcome: "revoked" });
    expect(await write(world, "d", "revokeAllSessions", [userId])).toEqual({ outcome: "revoked" });
    expect(await write(world, "e", "banUser", [userId])).toEqual({ outcome: "banned" });
    expect(await write(world, "f", "unbanUser", [userId])).toEqual({ outcome: "unbanned" });
    expect(await write(world, "g", "deleteUser", [userId])).toEqual({ outcome: "started" });
    expect((await read(world, "getUser", [userId])).deletedAt).toBeTypeOf("number");
    // The hooks ran in the app's mutations: onUserUpdated for the metadata writes.
    expect((await appRows(world, "hookLog")).map((row) => row.hook)).toEqual(expect.arrayContaining(["onUserUpdated"]));
    expect((await appRows(world, "appLog")).map((row) => row.entry)).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("TST-0131: createInvitation returns the link once to its caller and runs no hook, and revokeInvitation deletes the row", async () => {
    const world = await createWorld({ config: { organizations: { enabled: true, invitationUrl: "/join" } } });
    await signIn(world);
    control.api = createAuthApi(components.evoauth, { config: world.config, hooks: HOOKS });
    const user = (await read(world, "listUsers", [])).users[0];
    const created = await write(world, "a", "createOrganization", [{ name: "Acme", slug: "acme", createdBy: user.id }]);
    expect(created.outcome).toBe("created");
    const organizationId = created.organization.id as string;
    expect(created.organization.memberCount).toBe(1);

    const invited = await write(world, "b", "createInvitation", [{ organizationId, role: "member", invitedBy: user.id }]);
    expect(invited.outcome).toBe("created");
    expect(invited.url).toMatch(/^\/join\?evo_invitation=[A-Za-z0-9_-]{43}$/);
    expect(invited.invitation).toMatchObject({ organizationId, role: "member", invitedBy: user.id });
    expect(invited.invitation.expiresAt - invited.invitation.createdAt).toBe(604_800_000);
    expect((await appRows(world, "hookLog")).filter((row) => (row.hook as string).startsWith("onInvitationCreated"))).toEqual([]);
    const token = (invited.url as string).slice((invited.url as string).indexOf("=") + 1);
    const stored = (await world.t.run((ctx: Any) => ctx.db.system.query("_scheduled_functions").collect())) as unknown[];
    expect(JSON.stringify(stored)).not.toContain(token);

    expect(await write(world, "d", "revokeInvitation", [organizationId, invited.invitation.id])).toEqual({ outcome: "revoked" });
    expect(await write(world, "e", "revokeInvitation", [organizationId, invited.invitation.id])).toEqual({ outcome: "not_found" });
  });

  it("TST-0184: removeSecondFactor removes the factor, ends every session and records no actor; with no sender it queues no notice", async () => {
    const { world, userId, sessionId } = await setUp();
    expect(await write(world, "a", "removeSecondFactor", [userId])).toEqual({ outcome: "not_found" });
    await world.t.runInComponent("evoauth", async (ctx: Any) => {
      const now = Date.now();
      await ctx.db.insert("secondFactors", {
        userId,
        kind: "totp",
        secretSealed: "s".repeat(74),
        lastUsedStep: 1,
        confirmedAt: now,
        backupCodeHashes: [],
        createdAt: now,
      });
    });
    expect(await write(world, "b", "removeSecondFactor", [userId])).toEqual({ outcome: "removed" });
    expect(await componentRows(world, "secondFactors")).toEqual([]);
    const sessions = await componentRows(world, "sessions");
    const users = await componentRows(world, "users");
    expect(users.find((row) => row._id === userId)?.revokedAllAt).toBeTypeOf("number");
    expect(sessions.find((row) => row.sessionId === sessionId)?.sparedAt).toBeUndefined();
    const events = (await componentRows(world, "authEvents")).filter((row) => row.userId === userId);
    expect(events.find((row) => row.type === "second_factor_removed")?.actorUserId).toBeUndefined();
    expect(events.find((row) => row.type === "session_revoked" && row.reason === "credential_removed")).toBeDefined();
    expect(await componentRows(world, "emailChallenges")).toEqual([]);
  });

  it("TST-0220: setUsername sets a name through the component with no actor, the user read carries it, and a user with no email account is refused", async () => {
    const { world, userId } = await setUp();
    expect(await write(world, "a", "setUsername", [userId, "octo"])).toEqual({ outcome: "no_email_account" });
    await world.t.runInComponent("evoauth", async (ctx: Any) => {
      const address = "octo@example.test";
      await ctx.db.insert("accounts", { userId, provider: "email", providerUserId: address, login: address, linkedAt: Date.now(), email: address, emailVerified: true, emailLower: address });
    });
    expect(await write(world, "b", "setUsername", [userId, "Octo.Cat"])).toEqual({ outcome: "set", username: "octo.cat" });
    expect((await read(world, "getUser", [userId])).username).toBe("octo.cat");
    expect(await write(world, "c", "setUsername", [userId, "no@name"])).toEqual({ outcome: "invalid" });
    const events = (await componentRows(world, "authEvents")).filter((row) => row.userId === userId && row.type === "username_changed");
    expect(events.map((row) => row.actorUserId)).toEqual([undefined]);
    expect(await write(world, "d", "setUsername", [userId, null])).toEqual({ outcome: "removed", username: null });
    expect((await read(world, "getUser", [userId])).username).toBeNull();
  });

  it("refuses createAuthApi an emailJob that is not a function reference", async () => {
    const { world } = await setUp();
    expect(() => createAuthApi(components.evoauth, { config: world.config, emailJob: 42 as never })).toThrow(
      "createAuthApi: options.emailJob must be a reference to the app's action that createEmailJob() made, such as internal.auth.emailJob",
    );
  });

  it("holds none of exchangeRefresh, signOut, reverifyStart or completeSignIn, and builds from only the AuthApiStorage operations", async () => {
    const { world } = await setUp();
    const ctx = { runQuery: () => Promise.reject(new Error("not called")), runMutation: () => Promise.reject(new Error("not called")) };
    const apiObject = createAuthApi(components.evoauth, { config: world.config })(ctx);
    expect(Object.keys(apiObject).sort()).toEqual(API_METHODS);
    const settings = storageSettings(world.config);
    const storage = serverOperations(components.evoauth, bindComponent(ctx, settings, {}, "test"));
    expect(Object.keys(storage).sort()).toEqual(STORAGE_OPERATIONS);
    for (const name of FOUR) {
      expect(name in apiObject).toBe(false);
      expect(name in storage).toBe(false);
    }
  });

  it("refuses a write from a query's ctx, naming the operation, and serves reads there", async () => {
    const { world, userId } = await setUp();
    expect((await read(world, "getUser", [userId])).id).toBe(userId);
    await expect(read(world, "banUser", [userId])).rejects.toThrow(
      "createAuthApi: banUser writes, so it needs the ctx of a mutation, an action or an HTTP action; a query's ctx cannot run it",
    );
    expect((await read(world, "getUser", [userId])).bannedAt).toBeUndefined();
  });

  it("lets a throwing hook discard the app's own earlier write, the hook's write and the component's", async () => {
    const { world, userId } = await setUp();
    const hooksBefore = (await appRows(world, "hookLog")).length;
    control.throwIn = "onUserUpdated";
    await expect(write(world, "before the hook", "setPublicMetadata", [userId, { plan: "pro" }])).rejects.toThrow("the app's onUserUpdated hook refused");
    expect(await appRows(world, "appLog")).toEqual([]);
    expect(await appRows(world, "hookLog")).toHaveLength(hooksBefore);
    expect((await read(world, "getUser", [userId])).publicMetadata).toEqual({});
  });

  it("passes a flow's TypeError on as a plain Error with the same message, the class lost at the component boundary", async () => {
    const { world, userId } = await setUp();
    let caught: unknown;
    try {
      await write(world, "bigint", "setPublicMetadata", [userId, { count: 1n }]);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
    expect((caught as Error).message).toContain("metadata must be a plain JSON object");
    expect(await appRows(world, "appLog")).toEqual([]);
  });

  it("gives the app Convex's own refusal for a metadata key starting with $ or holding a non-ASCII character", async () => {
    const { world, userId } = await setUp();
    const writeKey = (key: string) => world.t.mutation(internal["functions"]?.["apiWriteKey"], { entry: key, userId, key });
    await expect(writeKey("$plan")).rejects.toThrow("Field name $plan starts with a '$', which is reserved.");
    await expect(writeKey("plän")).rejects.toThrow("Field name plän has invalid character 'ä': Field names can only contain non-control ASCII characters");
    expect(await appRows(world, "appLog")).toEqual([]);
    expect((await read(world, "getUser", [userId])).publicMetadata).toEqual({});
  });

  it("refuses options it does not know, naming them", async () => {
    const { world } = await setUp();
    expect(() => createAuthApi(components.evoauth, { config: world.config, logger: () => undefined } as never)).toThrow(
      "createAuthApi: options may hold only config, hooks and emailJob; logger is not one of them",
    );
    expect(() => createAuthApi(components.evoauth, { config: { ...world.config } })).toThrow(CONFIG_REFUSED);
  });
});

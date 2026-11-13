// TST-0129 (config): the organisation settings (ARC-0082). organizations.enabled defaults to false and with it off
// nothing else changes; the roles, the creator's role, who may create and the invitation page are checked at start-up,
// and a refusal names the setting and never the value.

import { describe, expect, it } from "vitest";
import { ConfigError, SETTINGS, validateConfig } from "../../src/config/index.js";
import { organizationPolicy } from "../../src/config/organizations.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function config(organizations?: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { publicUrl: "https://auth.example.com/auth", providers: [github()], ...(organizations === undefined ? {} : { organizations }), ...extra };
}

function issuesOf(input: unknown): { setting: string; problem: string }[] {
  try {
    validateConfig(input);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return [...(error as ConfigError).issues];
  }
  throw new Error("expected the configuration to be refused");
}

const ROLES = { owner: { label: "Owner", permissions: ["org:memberships:manage", "billing:read"] } };

describe("organisation settings", () => {
  it("are rows of the definition table, with the creation bucket, so the generated reference lists them", () => {
    const names = SETTINGS.map((setting) => setting.name);
    for (const name of [
      "organizations.enabled",
      "organizations.roles",
      "organizations.creatorRole",
      "organizations.creation",
      "organizations.invitationUrl",
      "rateLimits.organization_create.limit",
      "rateLimits.organization_create.windowSeconds",
    ]) {
      expect(names).toContain(name);
    }
  });

  it("are off by default, with the two default roles, and need no invitation page while off", () => {
    const validated = validateConfig(config());
    expect(validated.organizations).toEqual({
      enabled: false,
      roles: {
        admin: {
          label: "Admin",
          permissions: ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"],
        },
        member: { label: "Member", permissions: ["org:memberships:read"] },
      },
      creatorRole: "admin",
      creation: "anyone",
      invitationUrl: null,
    });
    expect(validated.rateLimits.organization_create).toEqual({ limit: 10, windowSeconds: 600 });
    expect(Object.isFrozen(validated.organizations.roles["admin"]?.permissions)).toBe(true);
  });

  it("validate again unchanged, as evo-auth check validates the config a project exports", () => {
    for (const input of [config(), config({ enabled: true, roles: ROLES, creatorRole: "owner", invitationUrl: "/join" })]) {
      const validated = validateConfig(input);
      expect(validateConfig(validated)).toEqual(validated);
    }
  });

  it("take given roles, creator role, creation rule and invitation page", () => {
    const validated = validateConfig(config({ enabled: true, roles: ROLES, creatorRole: "owner", creation: "admins", invitationUrl: "/join" }));
    expect(validated.organizations).toEqual({ enabled: true, roles: ROLES, creatorRole: "owner", creation: "admins", invitationUrl: "/join" });
  });

  it("need an invitation page while on, on this site or an allowed redirect origin", () => {
    expect(issuesOf(config({ enabled: true }))).toEqual([{ setting: "organizations.invitationUrl", problem: "is required while organizations.enabled is true" }]);
    expect(issuesOf(config({ enabled: true, invitationUrl: "https://other.example.com/join" }))).toEqual([
      { setting: "organizations.invitationUrl", problem: "is an absolute URL whose origin is not in allowedRedirectOrigins" },
    ]);
    expect(validateConfig(config({ enabled: true, invitationUrl: "https://auth.example.com/join" })).organizations.invitationUrl).toBe("https://auth.example.com/join");
  });

  it("refuse a creator role that is not one of the roles, and a creation rule other than anyone or admins", () => {
    expect(issuesOf(config({ creatorRole: "owner" }))).toEqual([{ setting: "organizations.creatorRole", problem: "must be a key of organizations.roles" }]);
    expect(issuesOf(config({ roles: ROLES }))).toEqual([{ setting: "organizations.creatorRole", problem: "must be a key of organizations.roles" }]);
    expect(issuesOf(config({ creation: "everyone" })).map((issue) => issue.setting)).toEqual(["organizations.creation"]);
    expect(issuesOf(config({ creatorRole: "member" }))).toEqual([{ setting: "organizations.creatorRole", problem: "must name a role that holds org:memberships:manage" }]);
    expect(issuesOf(config({ creatorRole: "Owner!" })).map((issue) => issue.setting)).toEqual(["organizations.creatorRole"]);
  });

  it.each([
    ["no role at all", {}, "organizations.roles"],
    ["a role key with a capital", { Owner: { label: "Owner", permissions: [] } }, "organizations.roles.Owner"],
    ["a role key too long", { [`r${"x".repeat(32)}`]: { label: "R", permissions: [] } }, `organizations.roles.r${"x".repeat(32)}`],
    ["a role key with a space", { "two words": { label: "R", permissions: [] } }, "organizations.roles.(unreadable key)"],
    ["a role that is not an object", { admin: "everything" }, "organizations.roles.admin"],
    ["a role member that does not exist", { admin: { label: "Admin", permissions: [], colour: "red" } }, "organizations.roles.admin.colour"],
    ["an empty label", { admin: { label: "", permissions: [] } }, "organizations.roles.admin.label"],
    ["a label with a control character", { admin: { label: "Ad\u0007min", permissions: [] } }, "organizations.roles.admin.label"],
    ["permissions that are not a list", { admin: { label: "Admin", permissions: "all" } }, "organizations.roles.admin.permissions"],
    ["a permission twice", { admin: { label: "Admin", permissions: ["a:b", "a:b"] } }, "organizations.roles.admin.permissions"],
    ["33 permissions", { admin: { label: "Admin", permissions: Array.from({ length: 33 }, (_, i) => `f${i}:read`) } }, "organizations.roles.admin.permissions"],
    ["an unknown system permission", { admin: { label: "Admin", permissions: ["org:everything"] } }, "organizations.roles.admin.permissions[0]"],
    ["an app permission whose action is org", { admin: { label: "Admin", permissions: ["billing:org"] } }, "organizations.roles.admin.permissions[0]"],
    ["an app permission in capitals", { admin: { label: "Admin", permissions: ["Billing:Read"] } }, "organizations.roles.admin.permissions[0]"],
    ["an app permission of 49 characters", { admin: { label: "Admin", permissions: [`b:${"r".repeat(47)}`] } }, "organizations.roles.admin.permissions[0]"],
    ["a permission with no action", { admin: { label: "Admin", permissions: ["billing"] } }, "organizations.roles.admin.permissions[0]"],
  ])("refuse roles with %s, naming the setting", (_, roles, setting) => {
    const issues = issuesOf(config({ roles, creatorRole: "admin" }));
    expect(issues.map((issue) => issue.setting)).toContain(setting);
    for (const issue of issues) {
      expect(issue.problem).not.toContain("everything");
      expect(issue.problem).not.toContain("red");
    }
  });

  it("accept an app permission of exactly 48 characters and 32 permissions", () => {
    const permissions = ["org:memberships:manage", `b:${"r".repeat(46)}`, ...Array.from({ length: 30 }, (_, i) => `f${i}:read`)];
    expect(validateConfig(config({ roles: { admin: { label: "Admin", permissions } } })).organizations.roles["admin"]?.permissions).toHaveLength(32);
  });

  it("give the operations a policy of each role's permissions, the creation rule, the admins and the bucket", () => {
    const validated = validateConfig(
      config({ enabled: true, roles: ROLES, creatorRole: "owner", creation: "admins", invitationUrl: "/join" }, { admins: { userIds: ["u1"] }, rateLimits: { organization_create: { limit: 3 } } }),
    );
    expect(organizationPolicy(validated)).toEqual({
      roles: { owner: ["org:memberships:manage", "billing:read"] },
      creatorRole: "owner",
      creation: "admins",
      adminUserIds: ["u1"],
      createLimit: { limit: 3, windowSeconds: 600 },
    });
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049
// getEvoIdentity(ctx, config), through the test app's whoami query under convex-test: the identity is evo-auth's only
// when its issuer is exactly config.publicUrl, the iss of the tokens the routes issue (TST-0034); another issuer's
// identity gives null whatever it carries; our own issuer's identity without sid or name is refused naming the claim;
// picture is read, not pictureUrl. convex-test hands the identity through as the case gives it, so each case gives the
// fields the real backend gives (docs/spikes/convex.md, Q6): subject, issuer and the custom claims as written, the o
// claim as the dotted keys o.id, o.slg and o.rol. TST-0130: the organisation, hasPermission, and requireMembership
// reading the component after a role change and a removal.

import { describe, expect, it, vi } from "vitest";
import { api } from "./app/_generated/api.js";
import { control } from "./control.js";
import { createWorld, decodeJwt, signIn, type World } from "./support.js";
import { components, internal } from "./app/_generated/api.js";
import { createAuthApi, hasPermission, type EvoIdentity } from "../../src/client/index.js";
import { storageSettings } from "../../src/client/component.js";
import { CONFIG_REFUSED } from "../../src/client/validated.js";

const OTHER_ISSUER = "https://issuer.other-provider.example";

async function whoami(world: World, identity?: Record<string, unknown>): Promise<unknown> {
  const accessor = identity === undefined ? world.t : world.t.withIdentity(identity);
  return accessor.query(api["functions"]?.["whoami"], {});
}

/** A world whose config whoami uses, and the full identity of a token the routes issued. */
async function setUp(): Promise<{ world: World; identity: Record<string, unknown> }> {
  const world = await createWorld();
  control.config = world.config;
  const { browser } = await signIn(world);
  const { payload } = decodeJwt(browser.cookie("session") as string);
  return {
    world,
    identity: { subject: payload["sub"], issuer: payload["iss"], name: payload["name"], picture: payload["picture"], sid: payload["sid"], v: payload["v"] },
  };
}

describe("getEvoIdentity", () => {
  it("returns null when the request carries no identity", async () => {
    const { world } = await setUp();
    expect(await whoami(world)).toBeNull();
  });

  it("returns the user id, session id, name and picture for an identity from our issuer with every claim", async () => {
    const { world, identity } = await setUp();
    expect(identity["issuer"]).toBe(world.config.publicUrl);
    const result = await whoami(world, identity);
    expect(result).toEqual({
      userId: identity["subject"],
      sessionId: identity["sid"],
      name: "Ada Lovelace",
      picture: "https://avatars.example.com/ada.png",
      organization: null,
      verifiedAt: null,
    });
    expect(Object.keys(result as object).sort()).toEqual(["name", "organization", "picture", "sessionId", "userId", "verifiedAt"]);
  });

  it("gives picture null when our issuer's identity has none, and does not read pictureUrl", async () => {
    const { world, identity } = await setUp();
    expect(((await whoami(world, { ...identity, picture: undefined })) as { picture: unknown }).picture).toBeNull();
    const typesOnly = await whoami(world, { ...identity, picture: undefined, pictureUrl: "https://elsewhere.example/p.png" });
    expect((typesOnly as { picture: unknown }).picture).toBeNull();
  });

  it("refuses an identity from our issuer without sid, naming the claim and no value", async () => {
    const { world, identity } = await setUp();
    const error = await whoami(world, { ...identity, sid: undefined }).catch((caught: unknown) => caught as Error);
    expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has no sid claim");
    for (const value of [identity["subject"], identity["name"], identity["issuer"]]) expect((error as Error).message.includes(String(value))).toBe(false);
  });

  it("refuses an identity from our issuer without name, naming the claim and no value", async () => {
    const { world, identity } = await setUp();
    const error = await whoami(world, { ...identity, name: undefined }).catch((caught: unknown) => caught as Error);
    expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has no name claim");
    for (const value of [identity["subject"], identity["sid"], identity["issuer"]]) expect((error as Error).message.includes(String(value))).toBe(false);
  });

  it("returns null for another issuer's identity that carries subject, sid and name", async () => {
    const { world, identity } = await setUp();
    expect(await whoami(world, { ...identity, issuer: OTHER_ISSUER })).toBeNull();
  });

  it("returns null, and does not throw, for another issuer's identity without sid", async () => {
    const { world } = await setUp();
    expect(await whoami(world, { subject: "other-user", issuer: OTHER_ISSUER, name: "Someone Else" })).toBeNull();
  });

  it("returns null for an issuer that differs from publicUrl only by a trailing slash or by letter case", async () => {
    const { world, identity } = await setUp();
    const publicUrl = world.config.publicUrl;
    for (const issuer of [`${publicUrl}/`, publicUrl.toUpperCase(), publicUrl.replace("app.example.com", "App.Example.com")]) {
      expect(issuer).not.toBe(publicUrl);
      expect(await whoami(world, { ...identity, issuer })).toBeNull();
    }
  });

  it("refuses a config validateConfig did not return", async () => {
    const { world, identity } = await setUp();
    control.config = { ...world.config };
    await expect(whoami(world, identity)).rejects.toThrow(CONFIG_REFUSED);
    await expect(whoami(world)).rejects.toThrow(CONFIG_REFUSED);
  });
});

const SYSTEM = ["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"];
const ORGANIZATIONS = {
  enabled: true,
  invitationUrl: "https://app.example.com/join",
  roles: {
    admin: { label: "Admin", permissions: [...SYSTEM, "docs:read", "docs:edit"] },
    member: { label: "Member", permissions: ["org:memberships:read", "docs:read"] },
    viewer: { label: "Viewer", permissions: ["org:memberships:read"] },
  },
};

describe("TST-0130: the organisation on getEvoIdentity, hasPermission and requireMembership", () => {
  /** A world with organisations on, the signed-in caller's identity, and an organisation another user owns. */
  async function organizationWorld(): Promise<{ world: World; identity: Record<string, unknown>; organizationId: string; userId: string }> {
    const world = await createWorld({ config: { organizations: ORGANIZATIONS } });
    control.config = world.config;
    control.api = createAuthApi(components.evoauth, { config: world.config });
    const { browser } = await signIn(world);
    const { payload } = decodeJwt(browser.cookie("session") as string);
    const owner = (await world.t.mutation(world.component.mutations.completeSignIn, {
      settings: storageSettings(world.config),
      hooks: {},
      profile: { provider: "github", providerUserId: "owner-1", login: "owner", displayName: "Owner", avatarUrl: null },
      accountSubject: "owner-subject",
      userAgent: "test",
      replaced: null,
      newSessionId: "AAAAAAAAAAAAAAAAAAAAAA",
      newNonceHash: "owner-nonce-hash",
    })) as { userId: string };
    const created = (await world.t.mutation(internal["functions"]?.["apiWrite"], {
      entry: "create",
      op: "createOrganization",
      args: [{ name: "Acme Research", slug: "acme-research", createdBy: owner.userId }],
    })) as { organization: { id: string } };
    const identity = { subject: payload["sub"], issuer: payload["iss"], name: payload["name"], sid: payload["sid"], v: payload["v"] };
    return { world, identity, organizationId: created.organization.id, userId: payload["sub"] as string };
  }

  const dotted = (organizationId: string, role: string) => ({ "o.id": organizationId, "o.slg": "acme-research", "o.rol": role });

  async function requireMember(world: World, identity: Record<string, unknown> | undefined, organizationId: string, permission: string) {
    const accessor = identity === undefined ? world.t : world.t.withIdentity(identity);
    return accessor.query(api["functions"]?.["requireMember"], { organizationId, permission });
  }

  it("reads the o claim from the dotted keys Convex hands over, or from an object, with the permissions of the config's role", async () => {
    const { world, identity, organizationId } = await organizationWorld();
    const expected = { id: organizationId, slug: "acme-research", role: "member", permissions: ["org:memberships:read", "docs:read"] };
    const fromDotted = (await whoami(world, { ...identity, ...dotted(organizationId, "member") })) as EvoIdentity;
    expect(fromDotted.organization).toEqual(expected);
    expect(hasPermission(fromDotted, "docs:read")).toBe(true);
    expect(hasPermission(fromDotted, "docs:edit")).toBe(false);
    const fromObject = (await whoami(world, { ...identity, o: { id: organizationId, slg: "acme-research", rol: "member" } })) as EvoIdentity;
    expect(fromObject.organization).toEqual(expected);
    expect(((await whoami(world, identity)) as EvoIdentity).organization).toBeNull();
    const unknownRole = (await whoami(world, { ...identity, ...dotted(organizationId, "constructor") })) as EvoIdentity;
    expect(unknownRole.organization).toEqual({ ...expected, role: "constructor", permissions: [] });
  });

  it("gives null while organisations are off, and refuses a malformed claim naming it and no value", async () => {
    const { world, identity, organizationId } = await organizationWorld();
    const error = await whoami(world, { ...identity, "o.id": organizationId, "o.slg": "Acme Marker", "o.rol": "member" }).catch((caught: unknown) => caught as Error);
    expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has a malformed o claim");
    expect((error as Error).message).not.toContain("Marker");
    const partial = await whoami(world, { ...identity, "o.id": organizationId }).catch((caught: unknown) => caught as Error);
    expect((partial as Error).message).toContain("malformed o claim");
    const off = await createWorld();
    control.config = off.config;
    const { browser } = await signIn(off);
    const { payload } = decodeJwt(browser.cookie("session") as string);
    const offIdentity = { subject: payload["sub"], issuer: payload["iss"], name: payload["name"], sid: payload["sid"], ...dotted(organizationId, "member") };
    expect(((await whoami(off, offIdentity)) as EvoIdentity).organization).toBeNull();
  });

  it("requireMembership reads the component: it refuses at once after a role change or a removal the claim does not show yet", async () => {
    const { world, identity, organizationId, userId } = await organizationWorld();
    const caller = { ...identity, ...dotted(organizationId, "member") };
    expect(await requireMember(world, caller, organizationId, "docs:read")).toEqual({ refused: "forbidden" });

    await world.t.mutation(internal["functions"]?.["apiWrite"], { entry: "add", op: "addMember", args: [organizationId, userId, "member"] });
    expect(await requireMember(world, caller, organizationId, "docs:read")).toEqual({
      membership: { organizationId, userId, role: "member", permissions: ["org:memberships:read", "docs:read"] },
    });
    expect(await requireMember(world, caller, organizationId, "docs:edit")).toEqual({ refused: "forbidden" });
    expect(await requireMember(world, undefined, organizationId, "docs:read")).toEqual({ refused: "unauthenticated" });

    await world.t.mutation(internal["functions"]?.["apiWrite"], { entry: "demote", op: "setMemberRole", args: [organizationId, userId, "viewer"] });
    expect(hasPermission((await whoami(world, caller)) as EvoIdentity, "docs:read")).toBe(true);
    expect(await requireMember(world, caller, organizationId, "docs:read")).toEqual({ refused: "forbidden" });

    await world.t.mutation(internal["functions"]?.["apiWrite"], { entry: "remove", op: "removeMember", args: [organizationId, userId] });
    expect(await requireMember(world, caller, organizationId, "org:memberships:read")).toEqual({ refused: "forbidden" });
  });

  it("requireMembership with organisations off throws a configuration error naming organizations.enabled, not forbidden (review 14 section 13 ruling 2)", async () => {
    const { world, identity, organizationId, userId } = await organizationWorld();
    await world.t.mutation(internal["functions"]?.["apiWrite"], { entry: "add", op: "addMember", args: [organizationId, userId, "member"] });
    const off = await createWorld();
    control.config = off.config;
    for (const caller of [{ ...identity, ...dotted(organizationId, "member") }, undefined]) {
      const error = await requireMember(world, caller, organizationId, "docs:read").catch((caught: unknown) => caught as Error);
      expect((error as Error).message).toContain("requireMembership: organisations are off; set organizations.enabled to true");
    }
  });
});

describe("TST-0192: requireRecentVerification on Convex reads vat from the identity and writes nothing", () => {
  const NOW_MS = 1_800_000_000_000;

  async function requireRecent(world: World, identity: Record<string, unknown> | undefined, maxAgeSeconds: number): Promise<unknown> {
    const accessor = identity === undefined ? world.t : world.t.withIdentity(identity);
    return accessor.query(api["functions"]?.["requireRecent"], { maxAgeSeconds });
  }

  it("gives the identity verifiedAt from vat, null without it, and refuses a vat that is not a whole number of seconds", async () => {
    const { world, identity } = await setUp();
    expect(((await whoami(world, { ...identity, vat: 1_800_000_000 })) as EvoIdentity).verifiedAt).toBe(1_800_000_000_000);
    expect(((await whoami(world, identity)) as EvoIdentity).verifiedAt).toBeNull();
    for (const vat of ["1800000000", 1.5, -1]) {
      const error = await whoami(world, { ...identity, vat }).catch((caught: unknown) => caught as Error);
      expect((error as Error).message).toContain("getEvoIdentity: an identity from this deployment's issuer has a malformed vat claim");
    }
  });

  it("returns inside the window, at maxAgeSeconds exactly, throws { code, maxAgeSeconds } one second past it or without vat, and { code: unauthenticated } with no evo-auth identity", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(NOW_MS);
      const { world, identity } = await setUp();
      const at = (secondsAgo: number) => ({ ...identity, vat: NOW_MS / 1000 - secondsAgo });
      expect(await requireRecent(world, at(0), 300)).toEqual({ ok: true });
      expect(await requireRecent(world, at(300), 300)).toEqual({ ok: true });
      const refused = { refused: { code: "reverification_required", maxAgeSeconds: 300 } };
      expect(await requireRecent(world, at(301), 300)).toEqual(refused);
      expect(await requireRecent(world, identity, 300)).toEqual(refused);
      const unauthenticated = { refused: { code: "unauthenticated" } };
      expect(await requireRecent(world, undefined, 300)).toEqual(unauthenticated);
      expect(await requireRecent(world, { ...at(0), issuer: OTHER_ISSUER }, 300)).toEqual(unauthenticated);
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts 60 and 3600 and refuses 59, 3601 and 1.5 as a TypeError naming maxAgeSeconds, whoever calls", async () => {
    const { world, identity } = await setUp();
    const fresh = { ...identity, vat: Math.floor(Date.now() / 1000) };
    expect(await requireRecent(world, fresh, 60)).toEqual({ ok: true });
    expect(await requireRecent(world, fresh, 3600)).toEqual({ ok: true });
    for (const bad of [59, 3601, 1.5]) {
      for (const caller of [fresh, undefined]) {
        const answer = (await requireRecent(world, caller, bad)) as { typeError?: string };
        expect(answer.typeError).toMatch(/requireRecentVerification: maxAgeSeconds must be a whole number of seconds from 60 to 3600/);
      }
    }
  });

  it("refuses a config validateConfig did not return", async () => {
    const { world, identity } = await setUp();
    control.config = { ...world.config };
    expect(await requireRecent(world, identity, 300)).toEqual({ typeError: expect.stringContaining(CONFIG_REFUSED) });
  });
});

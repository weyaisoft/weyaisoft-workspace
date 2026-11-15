// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The queries and mutations the local-backend cases call. Each does one measurable thing and returns what happened;
// a refusal comes back as the runtime's own message, which names no value. They are public only because this
// throwaway deployment listens on 127.0.0.1 for one run; no product code has functions like these.

import { action, mutation, query, type MutationCtx } from "./_generated/server.js";
import { createFunctionHandle } from "convex/server";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api.js";
import { createAuthApi, getEvoIdentity, hasPermission, requireMembership, requireRecentVerification } from "../../../../dist/client/index.js";
import { storageSettings } from "../../../../dist/client/component.js";
import { importSigningKey, newSessionId, signEs256 } from "../../../../../core/dist/crypto/index.js";
import { CLEANUP_BATCH, devConfig, hubConfig, orgConfig } from "../shared/configs.js";

declare const process: { readonly env: Readonly<Record<string, string | undefined>> };

function refusal(error: unknown): string {
  return `refused: ${(error instanceof Error ? error.message : String(error)).split("\n")[0] ?? ""}`;
}

/** ECDSA sign with the deployment's signing key, through core, and generateKey: each "ok" or the refusal. */
export async function ecdsaAttempts(): Promise<{ sign: string; generateKey: string }> {
  let sign: string;
  let generateKey: string;
  try {
    const key = await importSigningKey(JSON.parse(process.env.EVO_AUTH_SIGNING_KEY ?? "null"));
    await signEs256(key, "local-backend probe");
    sign = "ok";
  } catch (error) {
    sign = refusal(error);
  }
  try {
    await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    generateKey = "ok";
  } catch (error) {
    generateKey = refusal(error);
  }
  return { sign, generateKey };
}

export const cryptoInQuery = query({ args: {}, handler: () => ecdsaAttempts() });

export const cryptoInMutation = mutation({ args: {}, handler: () => ecdsaAttempts() });

export const whoami = query({ args: {}, handler: (ctx) => getEvoIdentity(ctx, devConfig) });

/**
 * TST-0191: one run of a query that depends on the caller's identity: the vat claim as ctx.auth hands it over and the
 * run's own time, so a subscriber sees a new value each time the deployment runs it again.
 */
export const verificationRun = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    const vat = identity === null ? undefined : (identity as Record<string, unknown>).vat;
    return { vat: vat ?? null, at: Date.now() };
  },
});

/** TST-0192: requireRecentVerification with devConfig and the window given: ok, or the ConvexError's data. */
export const recentVerification = query({
  args: { maxAgeSeconds: v.number() },
  handler: async (ctx, { maxAgeSeconds }) => {
    try {
      await requireRecentVerification(ctx, devConfig, { maxAgeSeconds });
      return { ok: true };
    } catch (error) {
      if (error instanceof ConvexError) return { refused: error.data as unknown };
      throw error;
    }
  },
});

/** The identity exactly as ctx.auth hands it over, every member included: how a claim whose value is an object arrives. */
export const rawIdentity = query({ args: {}, handler: (ctx) => ctx.auth.getUserIdentity() });

/**
 * What a function on the hub's own deployment sees of the caller (TST-0107): the identity Convex verified, as its issuer,
 * subject and sid, or null; and getEvoIdentity under the hub's config, or its refusal.
 */
export const hubWhoami = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    let evo: unknown;
    try {
      evo = await getEvoIdentity(ctx, hubConfig);
    } catch (error) {
      evo = refusal(error);
    }
    return {
      identity: identity === null ? null : { issuer: identity.issuer, subject: identity.subject, sid: typeof identity["sid"] === "string" ? identity["sid"] : null },
      evo,
    };
  },
});

export const insertRows = mutation({
  args: { tag: v.string(), count: v.number() },
  handler: async (ctx, { tag, count }) => {
    for (let n = 0; n < count; n += 1) await ctx.db.insert("rows", { tag, n });
    return count;
  },
});

export const listRowIds = query({
  args: { tag: v.string(), count: v.number() },
  handler: async (ctx, { tag, count }) =>
    (await ctx.db.query("rows").withIndex("by_tag", (q) => q.eq("tag", tag)).take(count)).map((row) => row._id),
});

/** One db.get per id and nothing else: each is one read. */
export const readIds = mutation({
  args: { ids: v.array(v.id("rows")) },
  handler: async (ctx, { ids }) => {
    let found = 0;
    for (const id of ids) if ((await ctx.db.get(id)) !== null) found += 1;
    return found;
  },
});

/** One db.delete per id and no other read: each delete is counted as a read. */
export const deleteIds = mutation({
  args: { ids: v.array(v.id("rows")) },
  handler: async (ctx, { ids }) => {
    for (const id of ids) await ctx.db.delete(id);
    return ids.length;
  },
});

async function deleteTagged(ctx: MutationCtx, tag: string, count: number): Promise<number> {
  const rows = await ctx.db.query("rows").withIndex("by_tag", (q) => q.eq("tag", tag)).take(count);
  for (const row of rows) await ctx.db.delete(row._id);
  return rows.length;
}

/** The component's cleanup pattern at the fixture's batch size: one query for the batch, then one delete per row. */
export const cleanupSizedBatch = mutation({
  args: { tag: v.string() },
  handler: async (ctx, { tag }) => ({ batch: CLEANUP_BATCH, deleted: await deleteTagged(ctx, tag, CLEANUP_BATCH) }),
});

export const stampMany = mutation({
  args: { batch: v.string(), count: v.number() },
  handler: async (ctx, { batch, count }) => {
    const times: number[] = [];
    for (let n = 0; n < count; n += 1) {
      const id = await ctx.db.insert("stamps", { batch });
      times.push((await ctx.db.get(id))?._creationTime ?? Number.NaN);
    }
    return times;
  },
});

export const stampOne = mutation({
  args: { batch: v.string() },
  handler: async (ctx, { batch }) => {
    const id = await ctx.db.insert("stamps", { batch });
    return (await ctx.db.get(id))?._creationTime ?? Number.NaN;
  },
});

const authApi = createAuthApi(components.evoauth, { config: devConfig });

/** Starts the deletion of a seeded user through the server API, as an app does. */
export const deleteSeededUser = mutation({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => authApi(ctx).deleteUser(userId),
});

export const seededUser = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => authApi(ctx).getUser(userId),
});

const orgApi = createAuthApi(components.evoauth, { config: orgConfig });

/**
 * TST-0130: two users signed in through the component (an owner and a member), an organisation the owner created and
 * the member added with the role member, all under orgConfig. Answers the member's id and the organisation's.
 */
export const organizationFixture = mutation({
  args: {},
  handler: async (ctx) => {
    const signInAs = async (providerUserId: string, displayName: string): Promise<string> => {
      const signedIn = (await ctx.runMutation(components.evoauth.mutations.completeSignIn, {
        settings: storageSettings(orgConfig),
        hooks: {},
        profile: { provider: "github", providerUserId, login: providerUserId, displayName, avatarUrl: null },
        accountSubject: `${providerUserId}-subject`,
        userAgent: "local-backend",
        replaced: null,
        newSessionId: newSessionId(),
        newNonceHash: newSessionId(),
      })) as { outcome: string; userId: string };
      if (signedIn.outcome !== "signed_in") throw new Error(`sign-in answered ${signedIn.outcome}`);
      return signedIn.userId;
    };
    const ownerId = await signInAs(`owner-${newSessionId()}`, "Owner");
    const memberId = await signInAs(`member-${newSessionId()}`, "Ada Lovelace");
    const created = await orgApi(ctx).createOrganization({ name: "Acme Research", slug: "acme-research", createdBy: ownerId });
    if (created.outcome !== "created") throw new Error(`createOrganization answered ${created.outcome}`);
    const added = await orgApi(ctx).addMember(created.organization.id, memberId, "member");
    if (added.outcome !== "added") throw new Error(`addMember answered ${added.outcome}`);
    return { memberId, organizationId: created.organization.id };
  },
});

export const removeFixtureMember = mutation({
  args: { organizationId: v.string(), userId: v.string() },
  handler: (ctx, { organizationId, userId }) => orgApi(ctx).removeMember(organizationId, userId),
});

/** The caller's organisation from the claim, hasPermission for docs:read, and requireMembership's answer, under orgConfig. */
export const organizationWhoami = query({
  args: { organizationId: v.string() },
  handler: async (ctx, { organizationId }) => {
    const identity = await getEvoIdentity(ctx, orgConfig);
    let required: unknown;
    try {
      required = { membership: await requireMembership(ctx, components.evoauth, organizationId, "docs:read", orgConfig) };
    } catch (error) {
      required = error instanceof ConvexError ? { refused: (error.data as { code: string }).code } : refusal(error);
    }
    return { organization: identity?.organization ?? null, canRead: hasPermission(identity, "docs:read"), required };
  },
});

/** The one public action of the fixture: the direct-call case's proof that /api/action reaches an app function. */
export const echoAction = action({ args: { said: v.string() }, handler: (_ctx, { said }) => said });

/**
 * Function handles for four of the component's functions, as createFunctionHandle makes them inside the app. The
 * direct-call case hands them to a stranger's request to show that a handle, even if an app ever leaked one, is not a
 * way in from outside.
 */
export const componentHandles = query({
  args: {},
  handler: async () => ({
    completeSignIn: await createFunctionHandle(components.evoauth.mutations.completeSignIn),
    revokeSession: await createFunctionHandle(components.evoauth.mutations.revokeSession),
    getUser: await createFunctionHandle(components.evoauth.queries.getUser),
    createOrganization: await createFunctionHandle(components.evoauth.mutations.createOrganization),
  }),
});

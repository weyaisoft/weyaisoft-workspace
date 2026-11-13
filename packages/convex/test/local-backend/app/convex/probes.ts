// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The queries and mutations the local-backend cases call. Each does one measurable thing and returns what happened;
// a refusal comes back as the runtime's own message, which names no value. They are public only because this
// throwaway deployment listens on 127.0.0.1 for one run; no product code has functions like these.

import { mutation, query, type MutationCtx } from "./_generated/server.js";
import { v } from "convex/values";
import { components } from "./_generated/api.js";
import { createAuthApi, getEvoIdentity } from "../../../../dist/client/index.js";
import { importSigningKey, signEs256 } from "../../../../../core/dist/crypto/index.js";
import { CLEANUP_BATCH, devConfig, hubConfig } from "../shared/configs.js";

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

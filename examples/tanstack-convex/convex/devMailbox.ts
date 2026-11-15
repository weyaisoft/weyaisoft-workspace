// SPDX-License-Identifier: MIT
// The development mailbox (ARC-0094, REQ-0158): the example's email.sender, which sends nothing and keeps each message
// in the devMailbox table instead, and the query the mailbox page (src/routes/mailbox.tsx) reads them with. Evo Auth runs
// `send` with ctx.runAction after the operation that asked for a message has committed, passing the message's members
// and `deadline` as its arguments.
//
// Development only, twice over. Both functions work only on a local Convex backend (the deployment's own address,
// CONVEX_CLOUD_URL, on a loopback host) with the shared config in the development cookie mode; anywhere else `send`
// refuses (Evo Auth logs email.send_failed and sends nothing) and `list` returns nothing. And the page that reads them
// does not exist in a production build of the app. The development cookie mode alone is not enough: a cloud deployment
// made by `npx convex dev` runs the same config, `list` is public, and anyone who knew the deployment's name could ask
// for a code for any address and read it here. The messages hold live codes and sign-in links, which is the point of a
// development mailbox: an app with a real sender gives email.sender its own action that calls its mail service, and
// keeps no message.

import { v } from "convex/values";
import { authConfig } from "../shared/auth-config.js";
import { internal } from "./_generated/api.js";
import { internalAction, internalMutation, query } from "./_generated/server.js";

/** How many messages the page shows, newest first. */
const SHOWN = 50;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** True on a local backend, reachable only from this machine, in the development cookie mode. */
function localDevelopment(): boolean {
  if (!authConfig.cookies.devMode) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(process.env.CONVEX_CLOUD_URL ?? "").hostname);
  } catch {
    return false;
  }
}

const message = {
  type: v.string(),
  to: v.string(),
  subject: v.string(),
  text: v.string(),
  html: v.string(),
  code: v.optional(v.string()),
  url: v.optional(v.string()),
  expiresAt: v.optional(v.number()),
};

export const send = internalAction({
  args: { ...message, deadline: v.number() },
  handler: async (ctx, { deadline: _deadline, ...kept }) => {
    if (!localDevelopment()) throw new Error("the development mailbox works only on a local backend in the development cookie mode");
    await ctx.runMutation(internal.devMailbox.store, kept);
  },
});

export const store = internalMutation({
  args: message,
  handler: async (ctx, kept) => {
    await ctx.db.insert("devMailbox", kept);
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    if (!localDevelopment()) return [];
    const rows = await ctx.db.query("devMailbox").order("desc").take(SHOWN);
    return rows.map(({ _id, _creationTime, ...kept }) => ({ id: _id, sentAt: _creationTime, ...kept }));
  },
});

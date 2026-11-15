// SPDX-License-Identifier: MIT
// The development mailbox (ARC-0094, REQ-0158): the example's email.sender, which sends nothing and keeps each message
// in the devMailbox table instead, and the query the mailbox page (src/routes/mailbox.tsx) reads them with. Evo Auth runs
// `send` with ctx.runAction after the operation that asked for a message has committed, passing the message's members
// and `deadline` as its arguments.
//
// Development only, twice over. Both functions work only while the shared config is in the development cookie mode,
// which core allows only on http://localhost (or another loopback host), so on any real deployment `send` refuses
// (Evo Auth logs email.send_failed and sends nothing) and `list` returns nothing; and the page that reads them does not
// exist in a production build of the app. The messages hold live codes and sign-in links, which is the point of a
// development mailbox: an app with a real sender gives email.sender its own action that calls its mail service, and
// keeps no message.

import { v } from "convex/values";
import { authConfig } from "../shared/auth-config.js";
import { internal } from "./_generated/api.js";
import { internalAction, internalMutation, query } from "./_generated/server.js";

/** How many messages the page shows, newest first. */
const SHOWN = 50;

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
    if (!authConfig.cookies.devMode) throw new Error("the development mailbox works only in the development cookie mode");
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
    if (!authConfig.cookies.devMode) return [];
    const rows = await ctx.db.query("devMailbox").order("desc").take(SHOWN);
    return rows.map(({ _id, _creationTime, ...kept }) => ({ id: _id, sentAt: _creationTime, ...kept }));
  },
});

// The client test app's email sender, as an app would write it: an internal action that takes the message with the
// package's validator and hands it on. Here it keeps the message in the case's control, where a real app would call its
// mail provider. registerRoutes runs it with ctx.runAction after the operation has committed.

import { internalActionGeneric as internalAction } from "convex/server";
import { v } from "convex/values";
import type { AuthConfig } from "@evo-auth/core";
import { createEmailJob, evoEmailMessageValidator } from "../../../src/client/index.js";
import { control } from "../control.js";
import { components } from "./_generated/api.js";

export const sendEmail = internalAction({
  args: evoEmailMessageValidator,
  handler: async (_ctx, message) => {
    control.mail.push(message);
  },
});

/**
 * The app's email job, which registerRoutes is given as emailJob. An app exports createEmailJob(components.evoauth,
 * { config }) directly; this app's config is the running case's, so the action is made from it when it runs.
 */
export const emailJob = internalAction({
  args: { challengeId: v.string() },
  handler: async (ctx, args) => {
    const job = createEmailJob(components.evoauth as never, { config: control.emailConfig as AuthConfig });
    await (job as unknown as { _handler: (inner: typeof ctx, given: typeof args) => Promise<void> })._handler(ctx, args);
  },
});

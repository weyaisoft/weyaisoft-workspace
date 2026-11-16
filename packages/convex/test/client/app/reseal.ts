// The client test app's second-factor reseal (REQ-0212), which an app exports as
// `export const secondFactorReseal = createSecondFactorReseal(components.evoauth, { config })`. This app's config is
// the running case's, so the action is made from it when it runs, and the ctx it is handed notes every component call,
// its argument object and its answer, before passing it on unchanged; the action runs as written.

import { internalActionGeneric as internalAction, type GenericActionCtx, type GenericDataModel } from "convex/server";
import { v } from "convex/values";
import type { AuthConfig } from "@evo-auth/core";
import { createSecondFactorReseal } from "../../../src/client/index.js";
import { control } from "../control.js";
import { components } from "./_generated/api.js";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

function tapped(ctx: GenericActionCtx<GenericDataModel>): GenericActionCtx<GenericDataModel> {
  return {
    ...ctx,
    runQuery: (async (reference: Any, args: Record<string, unknown>) => {
      const answer = await ctx.runQuery(reference, args);
      control.resealCalls.push({ kind: "query", args, answer });
      return answer;
    }) as Any,
    runMutation: (async (reference: Any, args: Record<string, unknown>) => {
      const answer = await ctx.runMutation(reference, args);
      control.resealCalls.push({ kind: "mutation", args, answer });
      return answer;
    }) as Any,
  };
}

export const secondFactorReseal = internalAction({
  args: { after: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<unknown> => {
    const action = createSecondFactorReseal(components.evoauth, { config: control.emailConfig as AuthConfig });
    return (action as unknown as { _handler: (inner: typeof ctx, given: typeof args) => Promise<unknown> })._handler(tapped(ctx), args);
  },
});

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0013 ARC-0015 IMP-0040
// createAuthApi for Convex (ARC-0013, ARC-0015): the server API from core over a storage bound to one app function's
// ctx. The storage it builds the API from holds exactly the operations AuthApiStorage names, so none of the four
// operations that take refresh candidates is reachable through it, by type or at run time (ARC-0015 condition 2). The
// validated config goes to core's createAuthApi too, for the organisation methods' roles (ARC-0086). The optional
// `emailJob`, the app's email job action (createEmailJob), lets removeSecondFactor queue its notice while email.sender
// is set (ARC-0119); without it, that one call is refused while a sender is set.
//
// The ctx: getUser and listUsers run with ctx.runQuery, so any function's ctx serves them; every other method writes
// through ctx.runMutation and needs a mutation's, an action's or an HTTP action's ctx. From a mutation the component's
// mutation joins the app's transaction, so a hook that throws discards the app's own earlier writes too (ARC-0013).

import { createFunctionHandle, getFunctionName, type FunctionReference } from "convex/server";
import { createAuthApi as createCoreAuthApi, type AuthApi } from "@evo-auth/core";
import type { Metadata } from "@evo-auth/core/storage";
import {
  bindComponent,
  readOptions,
  requireComponent,
  serverOperations,
  storageSettings,
  type ComponentCtx,
  type EvoAuthComponent,
  type EvoAuthOptions,
} from "./component.js";

/** createAuthApi's second argument: the validated config, the hooks and, optionally, the app's email job. */
export interface CreateAuthApiOptions extends EvoAuthOptions {
  /** A reference to the app's action that createEmailJob() made, such as internal.auth.emailJob; for removeSecondFactor's notice. */
  readonly emailJob?: FunctionReference<"action", "internal">;
}

/** The ctx of the app function calling the server API. */
export type AuthApiCtx = ComponentCtx;

const CALLER = "createAuthApi";

/**
 * `createAuthApi(components.evoauth, { config, hooks })` returns a function that takes a Convex ctx and gives core's
 * server API over the component for that ctx: `authApi(ctx).banUser(userId)`.
 */
export function createAuthApi<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata>(
  component: EvoAuthComponent,
  options: CreateAuthApiOptions,
): (ctx: AuthApiCtx) => AuthApi<PublicMeta, PrivateMeta> {
  requireComponent(component, CALLER, "first");
  const { config, hooks } = readOptions(options, CALLER, ["emailJob"]);
  const emailJob = readEmailJob((options as CreateAuthApiOptions).emailJob);
  const settings = storageSettings(config);
  const handle = emailJob === undefined ? undefined : () => createFunctionHandle(emailJob);
  return (ctx) => createCoreAuthApi<PublicMeta, PrivateMeta>(serverOperations(component, bindComponent(ctx, settings, hooks, CALLER), handle), config);
}

/** The emailJob option: absent, or a function reference. */
function readEmailJob(emailJob: unknown): FunctionReference<"action", "internal"> | undefined {
  if (emailJob === undefined) return undefined;
  try {
    if (typeof getFunctionName(emailJob as FunctionReference<"action">) === "string") return emailJob as FunctionReference<"action", "internal">;
  } catch {
    // Not a function reference: refused below.
  }
  throw new TypeError(`${CALLER}: options.emailJob must be a reference to the app's action that createEmailJob() made, such as internal.auth.emailJob`);
}

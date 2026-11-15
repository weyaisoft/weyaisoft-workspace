// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// The scheduled jobs (ARC-0036): internal mutations, reached only through the scheduler, never by the app. Each runs
// the core flow function of the same name with the settings and hooks of the mutation that scheduled it, which
// transaction.ts passes on. A flow schedules its own successor through the transaction; nothing here starts a chain.

import { v } from "convex/values";
import { flows } from "@evo-auth/core/storage";
import { internalMutation } from "./_generated/server.js";
import { mutationTransaction } from "./transaction.js";
import { operationContext } from "./validators.js";

export const cleanupBatch = internalMutation({
  args: { ...operationContext, userId: v.string() },
  handler: (ctx, { settings, hooks, userId }) => flows.cleanupBatch(mutationTransaction(ctx, settings, hooks), userId),
});

export const sweepRateLimits = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepRateLimits(mutationTransaction(ctx, settings, hooks)),
});

export const sweepAuthEvents = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepAuthEvents(mutationTransaction(ctx, settings, hooks)),
});

export const sweepSessions = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepSessions(mutationTransaction(ctx, settings, hooks)),
});

export const sweepAuthCodes = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepAuthCodes(mutationTransaction(ctx, settings, hooks)),
});

export const organizationCleanupBatch = internalMutation({
  args: { ...operationContext, organizationId: v.string() },
  handler: (ctx, { settings, hooks, organizationId }) => flows.organizationCleanupBatch(mutationTransaction(ctx, settings, hooks), organizationId),
});

export const sweepInvitations = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepInvitations(mutationTransaction(ctx, settings, hooks)),
});

export const sweepEmailChallenges = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepEmailChallenges(mutationTransaction(ctx, settings, hooks)),
});

export const sweepSecondFactors = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepSecondFactors(mutationTransaction(ctx, settings, hooks)),
});

export const sweepSignInChallenges = internalMutation({
  args: operationContext,
  handler: (ctx, { settings, hooks }) => flows.sweepSignInChallenges(mutationTransaction(ctx, settings, hooks)),
});

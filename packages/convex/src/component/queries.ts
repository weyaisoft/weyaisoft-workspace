// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// The component's queries (ARC-0015, ARC-0005). Each one runs the core flow function of the same name over a
// read-only transaction and returns its answer unchanged. They take no settings and no hooks: no read flow uses
// either. getUser and listUsers return whole user rows, privateMetadata included, because only the app's server code
// can call a component function; getSelf never carries privateMetadata (REQ-0068). The four admin reads behind the
// admin routes (ARC-0045) build their answers from allow-lists and never carry privateMetadata either (REQ-0102).

import { v } from "convex/values";
import { flows } from "@evo-auth/core/storage";
import { query } from "./_generated/server.js";
import { queryTransaction } from "./transaction.js";
import { organizationActor, organizationPolicy, settings } from "./validators.js";

export const getUser = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => flows.getUser(queryTransaction(ctx), userId),
});

export const listUsers = query({
  args: { cursor: v.union(v.string(), v.null()), limit: v.number() },
  handler: (ctx, { cursor, limit }) => flows.listUsers(queryTransaction(ctx), cursor, limit),
});

export const getSelf = query({
  args: { sessionId: v.string() },
  handler: (ctx, { sessionId }) => flows.getSelf(queryTransaction(ctx), sessionId),
});

export const listSessions = query({
  args: { sessionId: v.string() },
  handler: (ctx, { sessionId }) => flows.listSessions(queryTransaction(ctx), sessionId),
});

export const adminListUsers = query({
  args: {
    // The one field a search matches; any other value of `by` is refused here, before the flow runs.
    search: v.union(v.object({ by: v.union(v.literal("id"), v.literal("login"), v.literal("email"), v.literal("username")), text: v.string() }), v.null()),
    banned: v.boolean(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: (ctx, { search, banned, cursor }) => flows.adminListUsers(queryTransaction(ctx), { search, banned, cursor }),
});

export const adminGetUser = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => flows.adminGetUser(queryTransaction(ctx), userId),
});

export const adminListSessions = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => flows.adminListSessions(queryTransaction(ctx), userId),
});

export const adminListEvents = query({
  args: { userId: v.union(v.string(), v.null()), cursor: v.union(v.string(), v.null()) },
  handler: (ctx, { userId, cursor }) => flows.adminListEvents(queryTransaction(ctx), { userId, cursor }),
});

// A user's passkeys, without key, hash or counter, and the stored key a verify route checks a response against
// (ARC-0077).
export const listPasskeys = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => flows.listPasskeys(queryTransaction(ctx), userId),
});

export const getPasskeyByCredentialHash = query({
  args: { credentialIdHash: v.string() },
  handler: (ctx, { credentialIdHash }) => flows.getPasskeyByCredentialHash(queryTransaction(ctx), credentialIdHash),
});

export const checkSession = query({
  args: { sessionId: v.string() },
  handler: (ctx, { sessionId }) => flows.checkSession(queryTransaction(ctx), sessionId),
});

// Organisations (ARC-0086, ARC-0087). A read a member asks for checks the member's role from storage in the flow; only
// the server API's reads carry privateMetadata.
export const getOrganization = query({
  args: { actor: organizationActor, organizationId: v.string(), policy: organizationPolicy },
  handler: (ctx, { actor, organizationId, policy }) => flows.getOrganization(queryTransaction(ctx), actor, organizationId, policy),
});

export const listOrganizations = query({
  args: { cursor: v.union(v.string(), v.null()), limit: v.number() },
  handler: (ctx, { cursor, limit }) => flows.listOrganizations(queryTransaction(ctx), cursor, limit),
});

export const listMembers = query({
  args: { actor: organizationActor, organizationId: v.string(), cursor: v.union(v.string(), v.null()), policy: organizationPolicy },
  handler: (ctx, { actor, organizationId, cursor, policy }) => flows.listMembers(queryTransaction(ctx), actor, organizationId, cursor, policy),
});

export const listMyOrganizations = query({
  args: { userId: v.string(), policy: organizationPolicy },
  handler: (ctx, { userId, policy }) => flows.listMyOrganizations(queryTransaction(ctx), userId, policy),
});

export const getMembership = query({
  args: { organizationId: v.string(), userId: v.string(), policy: organizationPolicy },
  handler: (ctx, { organizationId, userId, policy }) => flows.getMembership(queryTransaction(ctx), organizationId, userId, policy),
});

export const adminListOrganizations = query({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: (ctx, { cursor }) => flows.adminListOrganizations(queryTransaction(ctx), cursor),
});

// Invitations (ARC-0084): the open invitations without tokens or hashes, and the preview by the token's hash.
export const listInvitations = query({
  args: { actor: organizationActor, organizationId: v.string(), policy: organizationPolicy },
  handler: (ctx, { actor, organizationId, policy }) => flows.listInvitations(queryTransaction(ctx), actor, organizationId, policy),
});

export const previewInvitation = query({
  args: { tokenHash: v.string(), policy: organizationPolicy },
  handler: (ctx, { tokenHash, policy }) => flows.previewInvitation(queryTransaction(ctx), tokenHash, policy),
});


// A password sign-in's read (ARC-0100): the stored hash of the address's email account, which the HTTP action verifies.
// Only the app's server code can call it, as for every component function.
export const readPassword = query({
  args: { emailLower: v.string() },
  handler: (ctx, { emailLower }) => flows.readPassword(queryTransaction(ctx), emailLower),
});

// A username sign-in's read (ARC-0136): the stored hash of the email account of the user holding the name, which the
// HTTP action verifies. Only the app's server code can call it, as for every component function.
export const readUsernameSignIn = query({
  args: { username: v.string() },
  handler: (ctx, { username }) => flows.readUsernameSignIn(queryTransaction(ctx), username),
});

// The user's authenticator row for the route handler, sealed secrets included (ARC-0115): only the app's server code
// can call a component function, and the handler opens the secret in its own memory.
export const readSecondFactor = query({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => flows.readSecondFactor(queryTransaction(ctx), userId),
});

// The reseal's page read (ARC-0145): a page of secondFactors rows with their sealed texts, for the app's
// createSecondFactorReseal action, which alone holds the keys and opens them. Nothing here opens or seals.
export const readSecondFactorPage = query({
  args: { after: v.union(v.string(), v.null()), limit: v.number() },
  handler: (ctx, { after, limit }) => flows.readSecondFactorPage(queryTransaction(ctx), after, limit),
});

// The pending sign-in challenge a cookie names (ARC-0116), read only. It needs the storage settings: the methods it shows
// depend on passkeys.enabled, and the decision's settings are refused when they are missing.
// Passkey sign-up's row, read by verify before it checks the registration (ARC-0126).
export const readPasskeySignUp = query({
  args: { challengeId: v.string(), binding: v.string() },
  handler: (ctx, { challengeId, binding }) => flows.readPasskeySignUp(queryTransaction(ctx), challengeId, binding),
});

export const readSignInChallenge = query({
  args: { settings, challengeId: v.string(), bindingHash: v.string() },
  handler: (ctx, { settings, challengeId, bindingHash }) => flows.readSignInChallenge(queryTransaction(ctx, settings), challengeId, bindingHash),
});

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// The component's mutations (ARC-0015, ARC-0005). Each one runs the core flow function of the same name over this
// mutation's transaction and returns the flow's outcome unchanged; an error a flow throws is not caught. They are
// Convex public functions of the component, which only the installing app's server code can call: a component's
// functions are not reachable from a client (docs/spikes/convex.md, Addendum 2), and the app passes caller input to
// exchangeRefresh, signOut, reverifyStart and completeSignIn only from its HTTP actions (ARC-0015 condition 2).
// A refresh candidate's brand does not survive the function boundary: the HTTP action verified it, and the validator
// sees the plain {generation, nonceHash} value. The optional actorUserId of the five admin writes is passed only by the
// admin routes, through the storage adapter, never by the server API (ARC-0045).

import { v } from "convex/values";
import { flows, type VerifiedCandidate } from "@evo-auth/core/storage";
import { mutation } from "./_generated/server.js";
import { mutationTransaction } from "./transaction.js";
import {
  authCodeGrant,
  candidate,
  emailChallengeInput,
  emailCodeProof,
  emailProof,
  invitationInput,
  metadata,
  operationContext,
  organizationActor,
  organizationChanges,
  organizationInput,
  organizationPolicy,
  passkeyAssertion,
  passkeyRegistration,
  passkeyRemover,
  passkeySignUpProof,
  failureBuckets,
  pendingSlot,
  providerAccount,
  redirectFallbackEvent,
  replacedSession,
  revokeReason,
  secondFactorRemover,
  usernameChanger,
  secondFactorProof,
  secondFactorReseal,
  secondFactorSealedTexts,
  secondFactorStarter,
  secondStepProof,
  signInProfile,
} from "./validators.js";

type Candidate = { readonly generation: number; readonly nonceHash: string };
const verified = (candidates: readonly Candidate[]) => candidates as unknown as readonly VerifiedCandidate[];

export const completeSignIn = mutation({
  args: {
    ...operationContext,
    profile: signInProfile,
    accountSubject: v.string(),
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
    pending: v.optional(v.union(pendingSlot, v.null())),
  },
  handler: (ctx, { settings, hooks, profile, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending }) =>
    flows.completeSignIn(
      mutationTransaction(ctx, settings, hooks),
      profile,
      accountSubject,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
      pending ?? null,
    ),
});

export const exchangeRefresh = mutation({
  args: { ...operationContext, sessionId: v.string(), candidates: v.array(candidate), newNonceHash: v.string() },
  handler: (ctx, { settings, hooks, sessionId, candidates, newNonceHash }) =>
    flows.exchangeRefresh(mutationTransaction(ctx, settings, hooks), sessionId, verified(candidates), newNonceHash),
});

export const signOut = mutation({
  args: { ...operationContext, sessionId: v.string(), candidates: v.array(candidate) },
  handler: (ctx, { settings, hooks, sessionId, candidates }) =>
    flows.signOut(mutationTransaction(ctx, settings, hooks), sessionId, verified(candidates)),
});

export const reverifyStart = mutation({
  args: { ...operationContext, sessionId: v.string(), candidates: v.array(candidate) },
  handler: (ctx, { settings, hooks, sessionId, candidates }) =>
    flows.reverifyStart(mutationTransaction(ctx, settings, hooks), sessionId, verified(candidates)),
});

export const revokeSession = mutation({
  args: { ...operationContext, sessionId: v.string(), reason: revokeReason, actorUserId: v.optional(v.string()) },
  handler: (ctx, { settings, hooks, sessionId, reason, actorUserId }) =>
    flows.revokeSession(mutationTransaction(ctx, settings, hooks), sessionId, reason, actorUserId),
});

export const revokeAllSessions = mutation({
  args: { ...operationContext, userId: v.string(), actorUserId: v.optional(v.string()) },
  handler: (ctx, { settings, hooks, userId, actorUserId }) =>
    flows.revokeAllSessions(mutationTransaction(ctx, settings, hooks), userId, actorUserId),
});

export const reverify = mutation({
  args: { ...operationContext, sessionId: v.string(), account: providerAccount },
  handler: (ctx, { settings, hooks, sessionId, account }) =>
    flows.reverify(mutationTransaction(ctx, settings, hooks), sessionId, account),
});

export const linkAccount = mutation({
  args: { ...operationContext, sessionId: v.string(), profile: signInProfile, maxAgeSeconds: v.number() },
  handler: (ctx, { settings, hooks, sessionId, profile, maxAgeSeconds }) =>
    flows.linkAccount(mutationTransaction(ctx, settings, hooks), sessionId, profile, maxAgeSeconds),
});

export const unlinkAccount = mutation({
  args: { ...operationContext, userId: v.string(), account: providerAccount, sessionId: v.string() },
  handler: (ctx, { settings, hooks, userId, account, sessionId }) => flows.unlinkAccount(mutationTransaction(ctx, settings, hooks), userId, account, sessionId),
});

export const banUser = mutation({
  args: { ...operationContext, userId: v.string(), actorUserId: v.optional(v.string()) },
  handler: (ctx, { settings, hooks, userId, actorUserId }) => flows.banUser(mutationTransaction(ctx, settings, hooks), userId, actorUserId),
});

export const unbanUser = mutation({
  args: { ...operationContext, userId: v.string(), actorUserId: v.optional(v.string()) },
  handler: (ctx, { settings, hooks, userId, actorUserId }) => flows.unbanUser(mutationTransaction(ctx, settings, hooks), userId, actorUserId),
});

export const setPublicMetadata = mutation({
  args: { ...operationContext, userId: v.string(), metadata },
  handler: (ctx, { settings, hooks, userId, metadata: value }) =>
    flows.setPublicMetadata(mutationTransaction(ctx, settings, hooks), userId, value),
});

export const setPrivateMetadata = mutation({
  args: { ...operationContext, userId: v.string(), metadata },
  handler: (ctx, { settings, hooks, userId, metadata: value }) =>
    flows.setPrivateMetadata(mutationTransaction(ctx, settings, hooks), userId, value),
});

export const deleteUserStart = mutation({
  args: { ...operationContext, userId: v.string(), actorUserId: v.optional(v.string()) },
  handler: (ctx, { settings, hooks, userId, actorUserId }) =>
    flows.deleteUserStart(mutationTransaction(ctx, settings, hooks), userId, actorUserId),
});

// The route helper's redirect_fallback event, the only event a caller outside a flow records. It runs core's
// recordEvent flow, so the row gets expiresAt and the event sweep's guard runs as for every other event.
export const recordEvent = mutation({
  args: { ...operationContext, event: redirectFallbackEvent },
  handler: (ctx, { settings, hooks, event }) =>
    flows.recordEvent(mutationTransaction(ctx, settings, hooks), { type: event.type }),
});

export const hitRateLimit = mutation({
  args: { ...operationContext, key: v.string(), limit: v.number(), windowSeconds: v.number(), peek: v.optional(v.boolean()) },
  handler: (ctx, { settings, hooks, key, limit, windowSeconds, peek }) =>
    flows.hitRateLimit(mutationTransaction(ctx, settings, hooks), key, limit, windowSeconds, peek),
});

// The hub's code store (ARC-0052). issueAuthCode takes refresh candidates, so the app passes it caller input only from
// its HTTP actions, as for reverifyStart; redeemAuthCode takes the hash of a code, never the code.
export const issueAuthCode = mutation({
  args: { ...operationContext, sessionId: v.string(), candidates: v.array(candidate), grant: authCodeGrant },
  handler: (ctx, { settings, hooks, sessionId, candidates, grant }) =>
    flows.issueAuthCode(mutationTransaction(ctx, settings, hooks), sessionId, verified(candidates), grant),
});

export const redeemAuthCode = mutation({
  args: { ...operationContext, codeHash: v.string() },
  handler: (ctx, { settings, hooks, codeHash }) => flows.redeemAuthCode(mutationTransaction(ctx, settings, hooks), codeHash),
});

// Passkeys (ARC-0077). The HTTP action verifies the browser's response against the key getPasskeyByCredentialHash read,
// then passes only the verified facts; each flow reads its rows again before it writes. A removal by an admin carries
// the admin's id as actorUserId, which only the admin route sends.
export const addPasskey = mutation({
  args: { ...operationContext, sessionId: v.string(), registration: passkeyRegistration, maxAgeSeconds: v.number() },
  handler: (ctx, { settings, hooks, sessionId, registration, maxAgeSeconds }) =>
    flows.addPasskey(mutationTransaction(ctx, settings, hooks), sessionId, registration, maxAgeSeconds),
});

export const passkeySignIn = mutation({
  args: {
    ...operationContext,
    assertion: passkeyAssertion,
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
  },
  handler: (ctx, { settings, hooks, assertion, userAgent, replaced, newSessionId, newNonceHash }) =>
    flows.passkeySignIn(
      mutationTransaction(ctx, settings, hooks),
      assertion,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
    ),
});

export const renamePasskey = mutation({
  args: { ...operationContext, userId: v.string(), passkeyId: v.string(), name: v.string() },
  handler: (ctx, { settings, hooks, userId, passkeyId, name }) =>
    flows.renamePasskey(mutationTransaction(ctx, settings, hooks), userId, passkeyId, name),
});

export const removePasskey = mutation({
  args: { ...operationContext, remover: passkeyRemover, passkeyId: v.string() },
  handler: (ctx, { settings, hooks, remover, passkeyId }) => flows.removePasskey(mutationTransaction(ctx, settings, hooks), remover, passkeyId),
});

export const reverifyWithPasskey = mutation({
  args: { ...operationContext, sessionId: v.string(), assertion: passkeyAssertion },
  handler: (ctx, { settings, hooks, sessionId, assertion }) =>
    flows.reverifyWithPasskey(mutationTransaction(ctx, settings, hooks), sessionId, assertion),
});

// Organisations (ARC-0086, ARC-0087). The route or the server API passes who acts and the policy it built from the
// validated config; each flow checks the actor's membership and role from storage, and the last-manager rule, itself.
export const createOrganization = mutation({
  args: { ...operationContext, actor: organizationActor, createdBy: v.string(), input: organizationInput, policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, createdBy, input, policy }) =>
    flows.createOrganization(mutationTransaction(ctx, settings, hooks), actor, createdBy, input, policy),
});

export const updateOrganization = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), changes: organizationChanges, policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, changes, policy }) =>
    flows.updateOrganization(mutationTransaction(ctx, settings, hooks), actor, organizationId, changes, policy),
});

export const deleteOrganization = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, policy }) =>
    flows.deleteOrganization(mutationTransaction(ctx, settings, hooks), actor, organizationId, policy),
});

export const addMember = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), userId: v.string(), role: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, userId, role, policy }) =>
    flows.addMember(mutationTransaction(ctx, settings, hooks), actor, organizationId, userId, role, policy),
});

export const setMemberRole = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), userId: v.string(), role: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, userId, role, policy }) =>
    flows.setMemberRole(mutationTransaction(ctx, settings, hooks), actor, organizationId, userId, role, policy),
});

export const removeMember = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), userId: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, userId, policy }) =>
    flows.removeMember(mutationTransaction(ctx, settings, hooks), actor, organizationId, userId, policy),
});

export const leaveOrganization = mutation({
  args: { ...operationContext, userId: v.string(), organizationId: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, userId, organizationId, policy }) =>
    flows.leaveOrganization(mutationTransaction(ctx, settings, hooks), userId, organizationId, policy),
});

export const setActiveOrganization = mutation({
  args: { ...operationContext, sessionId: v.string(), organizationId: v.union(v.string(), v.null()) },
  handler: (ctx, { settings, hooks, sessionId, organizationId }) =>
    flows.setActiveOrganization(mutationTransaction(ctx, settings, hooks), sessionId, organizationId),
});

export const setOrganizationPublicMetadata = mutation({
  args: { ...operationContext, organizationId: v.string(), metadata },
  handler: (ctx, { settings, hooks, organizationId, metadata: value }) =>
    flows.setOrganizationPublicMetadata(mutationTransaction(ctx, settings, hooks), organizationId, value),
});

export const setOrganizationPrivateMetadata = mutation({
  args: { ...operationContext, organizationId: v.string(), metadata },
  handler: (ctx, { settings, hooks, organizationId, metadata: value }) =>
    flows.setOrganizationPrivateMetadata(mutationTransaction(ctx, settings, hooks), organizationId, value),
});

// Invitations (ARC-0084). createInvitation receives the token's hash, which the row keeps, and never the token or the
// link; its answer carries the organisation row for onInvitationCreated, which the HTTP action runs after this mutation
// commits. acceptInvitation takes the hash of the token, never the token.
export const createInvitation = mutation({
  args: { ...operationContext, actor: organizationActor, input: invitationInput, policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, input, policy }) => flows.createInvitation(mutationTransaction(ctx, settings, hooks), actor, input, policy),
});

export const revokeInvitation = mutation({
  args: { ...operationContext, actor: organizationActor, organizationId: v.string(), invitationId: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, actor, organizationId, invitationId, policy }) =>
    flows.revokeInvitation(mutationTransaction(ctx, settings, hooks), actor, organizationId, invitationId, policy),
});

export const acceptInvitation = mutation({
  args: { ...operationContext, userId: v.string(), tokenHash: v.string(), policy: organizationPolicy },
  handler: (ctx, { settings, hooks, userId, tokenHash, policy }) => flows.acceptInvitation(mutationTransaction(ctx, settings, hooks), userId, tokenHash, policy),
});

// Email codes and links (ARC-0095; review 15 section 5, the code route's timing). The HTTP action makes the binding and
// starts the challenge with the address; startEmailChallenge schedules the email job, `emailJob`, a handle to the app's
// action that createEmailJob() made, with the challenge's id as its only argument. That action makes the code and the link
// token and their keyed hashes in its own memory, hands the hashes to claimEmailChallenge, which decides and writes them in
// one mutation, and calls the app's sender only when it says send; neither
// the code, the token nor the link is ever an argument of a component function or of a scheduled one.
export const startEmailChallenge = mutation({
  args: { ...operationContext, input: emailChallengeInput, emailJob: v.string() },
  handler: (ctx, { settings, hooks, input, emailJob }) => flows.startEmailChallenge(mutationTransaction(ctx, settings, hooks, { emailJob }), input),
});

export const claimEmailChallenge = mutation({
  args: {
    ...operationContext,
    challengeId: v.string(),
    signUp: v.boolean(),
    codeHash: v.union(v.string(), v.null()),
    linkHash: v.union(v.string(), v.null()),
    requiredCodeHash: v.optional(v.union(v.string(), v.null())),
  },
  handler: (ctx, { settings, hooks, challengeId, signUp, codeHash, linkHash, requiredCodeHash }) =>
    flows.claimEmailChallenge(mutationTransaction(ctx, settings, hooks), challengeId, signUp, codeHash, linkHash, requiredCodeHash ?? null),
});

// Passkey sign-up (ARC-0126): the options route's proof of the address, and verify's one write that makes the account.
export const verifyPasskeySignUp = mutation({
  args: { ...operationContext, proof: passkeySignUpProof, userHandle: v.string() },
  handler: (ctx, { settings, hooks, proof, userHandle }) => flows.verifyPasskeySignUp(mutationTransaction(ctx, settings, hooks), proof, userHandle),
});

export const completePasskeySignUp = mutation({
  args: {
    ...operationContext,
    challengeId: v.string(),
    binding: v.string(),
    emailLower: v.string(),
    registration: passkeyRegistration,
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
  },
  handler: (ctx, { settings, hooks, challengeId, binding, emailLower, registration, userAgent, replaced, newSessionId, newNonceHash }) =>
    flows.completePasskeySignUp(
      mutationTransaction(ctx, settings, hooks),
      challengeId,
      binding,
      emailLower,
      registration,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
    ),
});

export const completeEmailSignIn = mutation({
  args: {
    ...operationContext,
    proof: emailProof,
    signUp: v.boolean(),
    accountSubject: v.union(v.string(), v.null()),
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
    pending: v.optional(v.union(pendingSlot, v.null())),
    // usernames.enabled (ARC-0137): absent reads as false, so a caller from before it sets no pending name.
    usernames: v.optional(v.boolean()),
  },
  handler: (ctx, { settings, hooks, proof, signUp, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending, usernames }) =>
    flows.completeEmailSignIn(
      mutationTransaction(ctx, settings, hooks),
      proof,
      signUp,
      accountSubject,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
      pending ?? null,
      usernames ?? false,
    ),
});

// Passwords and adding an address (ARC-0099 to ARC-0103). The HTTP action hashes and verifies the password; a mutation
// receives the self-describing hash, never the password, and the keyed hash of a code, never the code. startAddEmail
// schedules the email job as startEmailChallenge does, so it takes the same `emailJob` handle.
export const startAddEmail = mutation({
  args: { ...operationContext, sessionId: v.string(), emailLower: v.string(), binding: v.string(), maxAgeSeconds: v.number(), emailJob: v.string() },
  handler: (ctx, { settings, hooks, sessionId, emailLower, binding, maxAgeSeconds, emailJob }) =>
    flows.startAddEmail(mutationTransaction(ctx, settings, hooks, { emailJob }), sessionId, emailLower, binding, maxAgeSeconds),
});

// Every refused password sign-in's one mutation (review 15 section 5, the first security review, point 1); it schedules
// the email job when the failure turns the password off, so it takes the same `emailJob` handle.
export const recordPasswordFailure = mutation({
  args: {
    ...operationContext,
    buckets: v.array(v.object({ key: v.string(), limit: v.number(), windowSeconds: v.number() })),
    password: v.union(v.object({ accountId: v.string(), verifiedHash: v.string() }), v.null()),
    emailJob: v.string(),
  },
  handler: (ctx, { settings, hooks, buckets, password, emailJob }) =>
    flows.recordPasswordFailure(mutationTransaction(ctx, settings, hooks, { emailJob }), buckets, password),
});

export const checkResetCode = mutation({
  args: { ...operationContext, proof: emailCodeProof, spend: v.boolean() },
  handler: (ctx, { settings, hooks, proof, spend }) => flows.checkResetCode(mutationTransaction(ctx, settings, hooks), proof, spend),
});

export const passwordSignIn = mutation({
  args: {
    ...operationContext,
    accountId: v.string(),
    verifiedHash: v.string(),
    rehash: v.union(v.string(), v.null()),
    accountSubject: v.string(),
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
    pending: v.optional(v.union(pendingSlot, v.null())),
  },
  handler: (ctx, { settings, hooks, accountId, verifiedHash, rehash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending }) =>
    flows.passwordSignIn(
      mutationTransaction(ctx, settings, hooks),
      accountId,
      verifiedHash,
      rehash,
      accountSubject,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
      pending ?? null,
    ),
});

export const completePasswordReset = mutation({
  args: {
    ...operationContext,
    proof: emailCodeProof,
    hash: v.string(),
    accountSubject: v.string(),
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
    pending: v.optional(v.union(pendingSlot, v.null())),
  },
  handler: (ctx, { settings, hooks, proof, hash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending }) =>
    flows.completePasswordReset(
      mutationTransaction(ctx, settings, hooks),
      proof,
      hash,
      accountSubject,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
      pending ?? null,
    ),
});

export const changePassword = mutation({
  args: { ...operationContext, sessionId: v.string(), hash: v.string(), maxAgeSeconds: v.number() },
  handler: (ctx, { settings, hooks, sessionId, hash, maxAgeSeconds }) =>
    flows.changePassword(mutationTransaction(ctx, settings, hooks), sessionId, hash, maxAgeSeconds),
});

export const completeAddEmail = mutation({
  args: { ...operationContext, proof: emailCodeProof, sessionId: v.string() },
  handler: (ctx, { settings, hooks, proof, sessionId }) => flows.completeAddEmail(mutationTransaction(ctx, settings, hooks), proof, sessionId),
});

// Confirming a signed-in person's identity by email (review 15 section 5, the five points found while the screens of gap
// 1 were drawn, point 1). startReverifyCode schedules the email job as startEmailChallenge does, so it takes the same
// `emailJob` handle; the other two end in the reverify family's one write of lastVerifiedAt.
export const startReverifyCode = mutation({
  args: { ...operationContext, sessionId: v.string(), emailLower: v.string(), binding: v.string(), emailJob: v.string() },
  handler: (ctx, { settings, hooks, sessionId, emailLower, binding, emailJob }) =>
    flows.startReverifyCode(mutationTransaction(ctx, settings, hooks, { emailJob }), sessionId, emailLower, binding),
});

export const reverifyWithPassword = mutation({
  args: { ...operationContext, sessionId: v.string(), accountId: v.string(), verifiedHash: v.string() },
  handler: (ctx, { settings, hooks, sessionId, accountId, verifiedHash }) =>
    flows.reverifyWithPassword(mutationTransaction(ctx, settings, hooks), sessionId, accountId, verifiedHash),
});

export const reverifyWithCode = mutation({
  args: { ...operationContext, proof: emailCodeProof, sessionId: v.string() },
  handler: (ctx, { settings, hooks, proof, sessionId }) => flows.reverifyWithCode(mutationTransaction(ctx, settings, hooks), proof, sessionId),
});

// POST /second-factor/reverify's change (ARC-0120): the matched step with the sealed secret, or a backup code's keyed
// hash; `emailJob` as for consumeBackupCode, whose notice a backup code used here starts.
export const reverifyWithSecondFactor = mutation({
  args: { ...operationContext, sessionId: v.string(), proof: secondFactorProof, emailJob: v.union(v.string(), v.null()) },
  handler: (ctx, { settings, hooks, sessionId, proof, emailJob }) =>
    flows.reverifyWithSecondFactor(mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)), sessionId, proof, emailJob !== null),
});

export const setDisplayName = mutation({
  args: { ...operationContext, userId: v.string(), displayName: v.string() },
  handler: (ctx, { settings, hooks, userId, displayName }) => flows.setDisplayName(mutationTransaction(ctx, settings, hooks), userId, displayName),
});

// A username's change (ARC-0138 to ARC-0140): POST /account/username for the person's session, the admin's clear and
// the server API's setUsername by user id. It checks the name is free and writes it, or removes it, in this one
// mutation, so Convex's serializable transactions decide a race for one name.
export const changeUsername = mutation({
  args: { ...operationContext, changer: usernameChanger, username: v.union(v.string(), v.null()) },
  handler: (ctx, { settings, hooks, changer, username }) => flows.changeUsername(mutationTransaction(ctx, settings, hooks), changer, username),
});

// Two-step sign-in (ARC-0115 to ARC-0119, review 16 sections 13 to 15). The route handler opens the sealed secret and
// matches the code; a mutation receives the sealed secret, the matched step and the backup codes' keyed hashes, never
// a secret or a code in the clear. The four that may start a notice take `emailJob`, the handle of the app's email job
// action, or null when the app has no sender: a handle is the flow's `notify` set to true.
export const startSecondFactor = mutation({
  args: { ...operationContext, starter: secondFactorStarter, secretSealed: v.string() },
  handler: (ctx, { settings, hooks, starter, secretSealed }) => flows.startSecondFactor(mutationTransaction(ctx, settings, hooks), starter, secretSealed),
});

// confirmSecondFactor, acceptTotpStep and consumeBackupCode take the stored text the HTTP action matched, and answer
// changed when it is no longer stored (review 20 Q2); the reseal beside a step or a code is sealed text the action made,
// written by the flow's compare-and-set in this same mutation (Q8). No mutation opens or seals anything.
export const confirmSecondFactor = mutation({
  args: {
    ...operationContext,
    userId: v.string(),
    matchedSealed: v.string(),
    currentSealed: v.string(),
    step: v.number(),
    backupCodes: v.union(v.array(v.string()), v.null()),
    emailJob: v.union(v.string(), v.null()),
  },
  handler: (ctx, { settings, hooks, userId, matchedSealed, currentSealed, step, backupCodes, emailJob }) =>
    flows.confirmSecondFactor(mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)), userId, matchedSealed, currentSealed, step, backupCodes, emailJob !== null),
});

export const acceptTotpStep = mutation({
  args: { ...operationContext, userId: v.string(), matchedSealed: v.string(), step: v.number(), reseal: v.union(secondFactorReseal, v.null()) },
  handler: (ctx, { settings, hooks, userId, matchedSealed, step, reseal }) =>
    flows.acceptTotpStep(mutationTransaction(ctx, settings, hooks), userId, matchedSealed, step, reseal),
});

export const consumeBackupCode = mutation({
  args: { ...operationContext, userId: v.string(), matchedSealedCode: v.string(), emailJob: v.union(v.string(), v.null()), reseal: v.union(secondFactorReseal, v.null()) },
  handler: (ctx, { settings, hooks, userId, matchedSealedCode, emailJob, reseal }) =>
    flows.consumeBackupCode(mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)), userId, matchedSealedCode, emailJob !== null, reseal),
});

// The reseal's compare-and-set (ARC-0145): createSecondFactorReseal's action opens and seals in the app's deployment and
// passes sealed text only; this writes `next` while the row's three sealed fields still equal `expected`.
export const resealSecondFactor = mutation({
  args: { ...operationContext, userId: v.string(), kind: v.string(), expected: secondFactorSealedTexts, next: secondFactorSealedTexts },
  handler: (ctx, { settings, hooks, userId, kind, expected, next }) => flows.resealSecondFactor(mutationTransaction(ctx, settings, hooks), userId, kind, expected, next),
});

export const regenerateBackupCodes = mutation({
  args: { ...operationContext, sessionId: v.string(), hashes: v.array(v.string()), maxAgeSeconds: v.number(), emailJob: v.union(v.string(), v.null()) },
  handler: (ctx, { settings, hooks, sessionId, hashes, maxAgeSeconds, emailJob }) =>
    flows.regenerateBackupCodes(mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)), sessionId, hashes, maxAgeSeconds, emailJob !== null),
});

export const removeSecondFactor = mutation({
  args: { ...operationContext, remover: secondFactorRemover, emailJob: v.union(v.string(), v.null()) },
  handler: (ctx, { settings, hooks, remover, emailJob }) =>
    flows.removeSecondFactor(mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)), remover, emailJob !== null),
});

// The second step at sign-in (ARC-0116 to ARC-0118). The HTTP action opens the sealed cookie, hashes the binding, opens
// the sealed secret and matches the code, hashes a backup code and verifies a passkey; a mutation receives the challenge
// id, the binding's hash and the checked proof, never a binding, a code or a secret in the clear. completeSignInChallenge
// may start the backup-code or enabled notice, so it takes `emailJob` as the second-factor writes do.
export const completeSignInChallenge = mutation({
  args: {
    ...operationContext,
    challengeId: v.string(),
    bindingHash: v.string(),
    proof: secondStepProof,
    failureBuckets,
    userAgent: v.string(),
    replaced: v.union(replacedSession, v.null()),
    newSessionId: v.string(),
    newNonceHash: v.string(),
    emailJob: v.union(v.string(), v.null()),
  },
  handler: (ctx, { settings, hooks, challengeId, bindingHash, proof, failureBuckets, userAgent, replaced, newSessionId, newNonceHash, emailJob }) =>
    flows.completeSignInChallenge(
      mutationTransaction(ctx, settings, hooks, notifyExtras(emailJob)),
      challengeId,
      bindingHash,
      proof,
      failureBuckets,
      userAgent,
      replaced === null ? null : { sessionId: replaced.sessionId, candidates: verified(replaced.candidates) },
      newSessionId,
      newNonceHash,
    ),
});

export const cancelSignInChallenge = mutation({
  args: { ...operationContext, challengeId: v.string(), bindingHash: v.string() },
  handler: (ctx, { settings, hooks, challengeId, bindingHash }) => flows.cancelSignInChallenge(mutationTransaction(ctx, settings, hooks), challengeId, bindingHash),
});

/** The transaction extras of a mutation that may start a notice: the email job's handle when there is one. */
function notifyExtras(emailJob: string | null): { readonly emailJob?: string } {
  return emailJob === null ? {} : { emailJob };
}

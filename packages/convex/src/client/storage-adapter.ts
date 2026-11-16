// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0005 ARC-0015 IMP-0040
// The convex storage adapter (ARC-0015): core's Storage over one Convex ctx and the component. Each operation calls the
// component function of the same name with the storage settings and hook handles, and returns its outcome unchanged;
// nothing is caught. It is internal to this package: only registerRoutes' HTTP actions build one, and no package entry
// exports it, because five of its operations (completeSignIn, exchangeRefresh, signOut, reverifyStart and issueAuthCode)
// take refresh candidates on trust from a caller that verified their MAC (ARC-0015 condition 2).
//
// What crosses the boundary: a verified candidate as a plain { generation, nonceHash }, since its brand does not
// survive serialization; the provider profile, account and event copied member by member, so nothing else rides along;
// hashes, ids, generations, the user agent, settings and hook handles, and a passkey's public key, counter, flags and
// name, each copied member by member. Never a secret, a token or a raw address: an invitation crosses as its token's
// hash alone, and the link goes to onInvitationCreated in the HTTP action, after the mutation (ARC-0084).
//
// The ctx: every query operation runs with ctx.runQuery and every other operation with ctx.runMutation, so the adapter
// needs a ctx that has both (an HTTP action's or an action's); a mutation operation asked of a query's ctx is refused
// with a TypeError naming it. cleanupBatch, organizationCleanupBatch, sweepRateLimits, sweepAuthEvents, sweepSessions, sweepAuthCodes and sweepInvitations are the component's
// internal jobs, which only its own flows schedule; the app cannot call them, so they reject with an error naming the
// operation.
//
// The email job (review 15 section 5, the code route's timing): startEmailChallenge passes the component the handle of
// the app's email job action, which the caller gives as `emailJob`, so the component's mutation can schedule it with
// the challenge's id; without it startEmailChallenge is refused before anything is sent. claimEmailChallenge is what
// that action calls. startAddEmail and startReverifyCode schedule the same job, so they need the same handle. The four
// second-factor writes that may start a notice (confirmSecondFactor, consumeBackupCode, regenerateBackupCodes and
// removeSecondFactor), and reverifyWithSecondFactor, which uses a backup code up, pass the handle when the flow is told
// to notify, and null otherwise.
//
// The admin routes (ARC-0046) run through this adapter only: its five admin writes pass the admin's id on as
// actorUserId, which the server API's operations (component.ts) never send, and its four admin reads run the
// component's admin queries.

import type { EmailCodeProof, PasskeySignUpProof, PendingSlot, ReplacedSession, RevokeReason, SecondFactorReseal, SecondFactorSealedTexts, SecondStepProof, Storage, VerifiedCandidate } from "@evo-auth/core/storage";

/** A verified passkey assertion, as passkeySignIn and reverifyWithPasskey take it. */
type PasskeyAssertion = Parameters<Storage["passkeySignIn"]>[0];
import { plainActor, plainChanger, plainPolicy, serverOperations, type Binding, type EvoAuthComponent } from "./component.js";

function plain(candidates: readonly VerifiedCandidate[]): { generation: number; nonceHash: string }[] {
  return candidates.map(({ generation, nonceHash }) => ({ generation, nonceHash }));
}

/** A replaced session with its candidates as plain values, or null. */
function plainReplaced(replaced: ReplacedSession | null): { sessionId: string; candidates: { generation: number; nonceHash: string }[] } | null {
  return replaced === null ? null : { sessionId: replaced.sessionId, candidates: plain(replaced.candidates) };
}

/** A passkey sign-up proof copied member by member. */
function plainSignUpProof(proof: PasskeySignUpProof): PasskeySignUpProof {
  switch (proof.kind) {
    case "code":
      return { kind: "code", challengeId: proof.challengeId, binding: proof.binding, codeHash: proof.codeHash };
    case "link":
      return { kind: "link", linkHash: proof.linkHash, challengeId: proof.challengeId, binding: proof.binding };
    case "none":
    case "ceremony_failed":
      return { kind: proof.kind, challengeId: proof.challengeId, binding: proof.binding };
  }
}

/** A code proof copied member by member. */
function plainCodeProof(proof: EmailCodeProof): { kind: "code"; challengeId: string; binding: string; codeHash: string; purposes: EmailCodeProof["purposes"][number][] } {
  return { kind: "code", challengeId: proof.challengeId, binding: proof.binding, codeHash: proof.codeHash, purposes: [...proof.purposes] };
}

/** A verified assertion copied member by member, so nothing else rides along. */
function plainAssertion(assertion: PasskeyAssertion): PasskeyAssertion {
  return {
    credentialIdHash: assertion.credentialIdHash,
    signCount: assertion.signCount,
    backupEligible: assertion.backupEligible,
    backedUp: assertion.backedUp,
    userHandle: assertion.userHandle,
  };
}

/** A pending slot copied member by member, or null. */
function plainPending(pending: PendingSlot | null | undefined): { challengeId: string; bindingHash: string; redirect: string | null } | null {
  return pending === null || pending === undefined ? null : { challengeId: pending.challengeId, bindingHash: pending.bindingHash, redirect: pending.redirect };
}

/** A second-step proof as the component's validator takes it: plain, writable lists. */
interface PlainTexts {
  secretSealed: string;
  pendingSecretSealed: string | null;
  backupCodeHashes: string[];
}

/** A row's three sealed fields copied member by member (review 20 section 2). */
function plainTexts(texts: SecondFactorSealedTexts): PlainTexts {
  return { secretSealed: texts.secretSealed, pendingSecretSealed: texts.pendingSecretSealed, backupCodeHashes: [...texts.backupCodeHashes] };
}

/** A reseal copied member by member, or null (review 20 Q8). */
function plainReseal(reseal: SecondFactorReseal | null): { expected: PlainTexts; next: PlainTexts } | null {
  return reseal === null ? null : { expected: plainTexts(reseal.expected), next: plainTexts(reseal.next) };
}

type PlainProof =
  | { method: "authenticator"; matchedSealed: string; step: number | null; reseal: { expected: PlainTexts; next: PlainTexts } | null }
  | { method: "backup_code"; matchedSealedCode: string | null; notify: boolean; reseal: { expected: PlainTexts; next: PlainTexts } | null }
  | Extract<SecondStepProof, { readonly method: "passkey" }>
  | { method: "set_up"; matchedSealed: string; currentSealed: string; step: number; backupCodeHashes: string[]; notify: boolean };

/** A second-step proof copied member by member, so nothing else rides along. */
function plainProof(proof: SecondStepProof): PlainProof {
  switch (proof.method) {
    case "authenticator":
      return { method: "authenticator", matchedSealed: proof.matchedSealed, step: proof.step, reseal: plainReseal(proof.reseal) };
    case "backup_code":
      return { method: "backup_code", matchedSealedCode: proof.matchedSealedCode, notify: proof.notify, reseal: plainReseal(proof.reseal) };
    case "passkey":
      return { method: "passkey", assertion: proof.assertion === null ? null : plainAssertion(proof.assertion) };
    case "set_up":
      return {
        method: "set_up",
        matchedSealed: proof.matchedSealed,
        currentSealed: proof.currentSealed,
        step: proof.step,
        backupCodeHashes: [...proof.backupCodeHashes],
        notify: proof.notify,
      };
  }
}

/** The proof's notice: a backup code's or set-up's, which may start one. */
function proofNotifies(proof: SecondStepProof): boolean {
  return (proof.method === "backup_code" || proof.method === "set_up") && proof.notify;
}

/** The actor member of an admin write's arguments: present only when the admin route passed one. */
function actor(actorUserId: string | undefined): { actorUserId?: string } {
  return actorUserId === undefined ? {} : { actorUserId };
}

async function internalJob(operation: string): Promise<never> {
  throw new Error(`convex storage adapter: ${operation} is an internal job of the component, scheduled only by its own flows; the app cannot run it`);
}

/**
 * Core's Storage over the binding's ctx and the component. `emailJob` makes the handle of the app's email job action
 * (registerRoutes' emailJob option), which startEmailChallenge needs.
 */
export function createStorageAdapter(component: EvoAuthComponent, binding: Binding, emailJob?: () => Promise<string>): Storage {
  const { mutations, queries } = component;
  /** The handle of the app's email job, which startEmailChallenge and startAddEmail schedule; refused without it. */
  const jobHandle = async (operation: string): Promise<string> => {
    if (emailJob === undefined) {
      throw new TypeError(`convex storage adapter: ${operation} needs the app's email job: give registerRoutes emailJob, such as internal.auth.emailJob`);
    }
    return emailJob();
  };
  /** A notifying second-factor write's handle: the email job's when it is to notify, null when it is not. */
  const noticeJob = async (operation: string, notify: boolean): Promise<string | null> => (notify === true ? jobHandle(operation) : null);
  return Object.freeze({
    ...serverOperations(component, binding),
    completeSignIn: (profile, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
      binding.mutate("completeSignIn", mutations.completeSignIn, {
        profile: {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          login: profile.login,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          ...(profile.email === undefined ? {} : { email: profile.email }),
          ...(profile.emailVerified === undefined ? {} : { emailVerified: profile.emailVerified }),
        },
        accountSubject,
        userAgent,
        replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plain(replaced.candidates) },
        newSessionId,
        newNonceHash,
        pending: plainPending(pending),
      }),
    exchangeRefresh: (sessionId, candidates, newNonceHash) =>
      binding.mutate("exchangeRefresh", mutations.exchangeRefresh, { sessionId, candidates: plain(candidates), newNonceHash }),
    signOut: (sessionId, candidates) => binding.mutate("signOut", mutations.signOut, { sessionId, candidates: plain(candidates) }),
    reverifyStart: (sessionId, candidates) =>
      binding.mutate("reverifyStart", mutations.reverifyStart, { sessionId, candidates: plain(candidates) }),
    issueAuthCode: (sessionId, candidates, grant) =>
      binding.mutate("issueAuthCode", mutations.issueAuthCode, {
        sessionId,
        candidates: plain(candidates),
        grant: {
          codeHash: grant.codeHash,
          clientId: grant.clientId,
          redirectUri: grant.redirectUri,
          codeChallenge: grant.codeChallenge,
          nonce: grant.nonce,
        },
      }),
    redeemAuthCode: (codeHash) => binding.mutate("redeemAuthCode", mutations.redeemAuthCode, { codeHash }),
    reverify: (sessionId, account) =>
      binding.mutate("reverify", mutations.reverify, { sessionId, account: { provider: account.provider, providerUserId: account.providerUserId } }),
    linkAccount: (sessionId, profile, maxAgeSeconds) =>
      binding.mutate("linkAccount", mutations.linkAccount, {
        sessionId,
        profile: {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          login: profile.login,
          displayName: profile.displayName,
          avatarUrl: profile.avatarUrl,
          ...(profile.email === undefined ? {} : { email: profile.email }),
          ...(profile.emailVerified === undefined ? {} : { emailVerified: profile.emailVerified }),
        },
        maxAgeSeconds,
      }),
    unlinkAccount: (userId, account, sessionId) =>
      binding.mutate("unlinkAccount", mutations.unlinkAccount, {
        userId,
        account: { provider: account.provider, providerUserId: account.providerUserId },
        sessionId,
      }),
    hitRateLimit: (key, limit, windowSeconds, peek) =>
      binding.mutate("hitRateLimit", mutations.hitRateLimit, peek === undefined ? { key, limit, windowSeconds } : { key, limit, windowSeconds, peek }),
    recordEvent: (event) => binding.mutate("recordEvent", mutations.recordEvent, { event: { type: event.type } }),
    getSelf: (sessionId) => binding.query(queries.getSelf, { sessionId }),
    listSessions: (sessionId) => binding.query(queries.listSessions, { sessionId }),
    checkSession: (sessionId) => binding.query(queries.checkSession, { sessionId }),
    banUser: (userId, actorUserId) => binding.mutate("banUser", mutations.banUser, { userId, ...actor(actorUserId) }),
    unbanUser: (userId, actorUserId) => binding.mutate("unbanUser", mutations.unbanUser, { userId, ...actor(actorUserId) }),
    deleteUserStart: (userId, actorUserId) => binding.mutate("deleteUserStart", mutations.deleteUserStart, { userId, ...actor(actorUserId) }),
    revokeSession: (sessionId, reason: RevokeReason, actorUserId) =>
      binding.mutate("revokeSession", mutations.revokeSession, { sessionId, reason, ...actor(actorUserId) }),
    revokeAllSessions: (userId, actorUserId) => binding.mutate("revokeAllSessions", mutations.revokeAllSessions, { userId, ...actor(actorUserId) }),
    adminListUsers: ({ search, banned, cursor }) => binding.query(queries.adminListUsers, { search, banned, cursor }),
    adminGetUser: (userId) => binding.query(queries.adminGetUser, { userId }),
    adminListSessions: (userId) => binding.query(queries.adminListSessions, { userId }),
    adminListEvents: ({ userId, cursor }) => binding.query(queries.adminListEvents, { userId, cursor }),
    listPasskeys: (userId) => binding.query(queries.listPasskeys, { userId }),
    getPasskeyByCredentialHash: (credentialIdHash) => binding.query(queries.getPasskeyByCredentialHash, { credentialIdHash }),
    addPasskey: (sessionId, registration, maxAgeSeconds) =>
      binding.mutate("addPasskey", mutations.addPasskey, {
        sessionId,
        registration: {
          credentialId: registration.credentialId,
          credentialIdHash: registration.credentialIdHash,
          publicKey: registration.publicKey,
          algorithm: registration.algorithm,
          signCount: registration.signCount,
          transports: [...registration.transports],
          backupEligible: registration.backupEligible,
          backedUp: registration.backedUp,
          name: registration.name,
        },
        maxAgeSeconds,
      }),
    verifyPasskeySignUp: (proof, userHandle) =>
      binding.mutate("verifyPasskeySignUp", mutations.verifyPasskeySignUp, { proof: plainSignUpProof(proof), userHandle }),
    readPasskeySignUp: (challengeId, bindingValue) => binding.query(queries.readPasskeySignUp, { challengeId, binding: bindingValue }),
    completePasskeySignUp: (challengeId, bindingValue, emailLower, registration, userAgent, replaced, newSessionId, newNonceHash) =>
      binding.mutate("completePasskeySignUp", mutations.completePasskeySignUp, {
        challengeId,
        binding: bindingValue,
        emailLower,
        registration: {
          credentialId: registration.credentialId,
          credentialIdHash: registration.credentialIdHash,
          publicKey: registration.publicKey,
          algorithm: registration.algorithm,
          signCount: registration.signCount,
          transports: [...registration.transports],
          backupEligible: registration.backupEligible,
          backedUp: registration.backedUp,
          name: registration.name,
        },
        userAgent,
        replaced: plainReplaced(replaced),
        newSessionId,
        newNonceHash,
      }),
    passkeySignIn: (assertion, userAgent, replaced, newSessionId, newNonceHash) =>
      binding.mutate("passkeySignIn", mutations.passkeySignIn, {
        assertion: plainAssertion(assertion),
        userAgent,
        replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plain(replaced.candidates) },
        newSessionId,
        newNonceHash,
      }),
    renamePasskey: (userId, passkeyId, name) => binding.mutate("renamePasskey", mutations.renamePasskey, { userId, passkeyId, name }),
    removePasskey: (remover, passkeyId) =>
      binding.mutate("removePasskey", mutations.removePasskey, {
        remover: "sessionId" in remover ? { sessionId: remover.sessionId, maxAgeSeconds: remover.maxAgeSeconds } : { userId: remover.userId, actorUserId: remover.actorUserId },
        passkeyId,
      }),
    reverifyWithPasskey: (sessionId, assertion) =>
      binding.mutate("reverifyWithPasskey", mutations.reverifyWithPasskey, { sessionId, assertion: plainAssertion(assertion) }),
    leaveOrganization: (userId, organizationId, policy) =>
      binding.mutate("leaveOrganization", mutations.leaveOrganization, { userId, organizationId, policy: plainPolicy(policy) }),
    listMyOrganizations: (userId, policy) => binding.query(queries.listMyOrganizations, { userId, policy: plainPolicy(policy) }),
    getMembership: (organizationId, userId, policy) => binding.query(queries.getMembership, { organizationId, userId, policy: plainPolicy(policy) }),
    setActiveOrganization: (sessionId, organizationId) =>
      binding.mutate("setActiveOrganization", mutations.setActiveOrganization, { sessionId, organizationId }),
    adminListOrganizations: (cursor) => binding.query(queries.adminListOrganizations, { cursor }),
    listInvitations: (actor, organizationId, policy) =>
      binding.query(queries.listInvitations, { actor: plainActor(actor), organizationId, policy: plainPolicy(policy) }),
    previewInvitation: (tokenHash, policy) => binding.query(queries.previewInvitation, { tokenHash, policy: plainPolicy(policy) }),
    acceptInvitation: (userId, tokenHash, policy) =>
      binding.mutate("acceptInvitation", mutations.acceptInvitation, { userId, tokenHash, policy: plainPolicy(policy) }),
    startEmailChallenge: async (input) =>
      binding.mutate("startEmailChallenge", mutations.startEmailChallenge, {
        input:
          input.purpose === "sign_up"
            ? {
                purpose: "sign_up",
                emailLower: input.emailLower,
                binding: input.binding,
                pendingPasswordHash: input.pendingPasswordHash,
                ...(input.pendingUsername === undefined ? {} : { pendingUsername: input.pendingUsername }),
              }
            : { purpose: input.purpose, emailLower: input.emailLower, binding: input.binding },
        emailJob: await jobHandle("startEmailChallenge"),
      }),
    claimEmailChallenge: (challengeId, signUp, codeHash, linkHash, requiredCodeHash) =>
      binding.mutate("claimEmailChallenge", mutations.claimEmailChallenge, {
        challengeId,
        signUp,
        codeHash,
        linkHash,
        ...(requiredCodeHash === undefined ? {} : { requiredCodeHash }),
      }),
    completeEmailSignIn: (proof, signUp, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending, usernames) =>
      binding.mutate("completeEmailSignIn", mutations.completeEmailSignIn, {
        proof:
          proof.kind === "code"
            ? { kind: "code", challengeId: proof.challengeId, binding: proof.binding, codeHash: proof.codeHash, purposes: [...proof.purposes] }
            : { kind: "link", linkHash: proof.linkHash, binding: proof.binding, purposes: [...proof.purposes] },
        signUp,
        accountSubject,
        userAgent,
        replaced: replaced === null ? null : { sessionId: replaced.sessionId, candidates: plain(replaced.candidates) },
        newSessionId,
        newNonceHash,
        pending: plainPending(pending),
        ...(usernames === undefined ? {} : { usernames }),
      }),
    startAddEmail: async (sessionId, emailLower, bindingValue, maxAgeSeconds) =>
      binding.mutate("startAddEmail", mutations.startAddEmail, { sessionId, emailLower, binding: bindingValue, maxAgeSeconds, emailJob: await jobHandle("startAddEmail") }),
    readPassword: (emailLower) => binding.query(queries.readPassword, { emailLower }),
    // Schedules the email job when the failure turns the password off, so it takes the same handle.
    recordPasswordFailure: async (buckets, password) =>
      binding.mutate("recordPasswordFailure", mutations.recordPasswordFailure, {
        buckets: buckets.map(({ key, limit, windowSeconds }) => ({ key, limit, windowSeconds })),
        password: password === null ? null : { accountId: password.accountId, verifiedHash: password.verifiedHash },
        emailJob: await jobHandle("recordPasswordFailure"),
      }),
    checkResetCode: (proof, spend) => binding.mutate("checkResetCode", mutations.checkResetCode, { proof: plainCodeProof(proof), spend }),
    passwordSignIn: (accountId, verifiedHash, rehash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
      binding.mutate("passwordSignIn", mutations.passwordSignIn, {
        accountId,
        verifiedHash,
        rehash,
        accountSubject,
        userAgent,
        replaced: plainReplaced(replaced),
        newSessionId,
        newNonceHash,
        pending: plainPending(pending),
      }),
    completePasswordReset: (proof, hash, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending) =>
      binding.mutate("completePasswordReset", mutations.completePasswordReset, {
        proof: plainCodeProof(proof),
        hash,
        accountSubject,
        userAgent,
        replaced: plainReplaced(replaced),
        newSessionId,
        newNonceHash,
        pending: plainPending(pending),
      }),
    changePassword: (sessionId, hash, maxAgeSeconds) => binding.mutate("changePassword", mutations.changePassword, { sessionId, hash, maxAgeSeconds }),
    completeAddEmail: (proof, sessionId) => binding.mutate("completeAddEmail", mutations.completeAddEmail, { proof: plainCodeProof(proof), sessionId }),
    startReverifyCode: async (sessionId, emailLower, bindingValue) =>
      binding.mutate("startReverifyCode", mutations.startReverifyCode, { sessionId, emailLower, binding: bindingValue, emailJob: await jobHandle("startReverifyCode") }),
    reverifyWithPassword: (sessionId, accountId, verifiedHash) =>
      binding.mutate("reverifyWithPassword", mutations.reverifyWithPassword, { sessionId, accountId, verifiedHash }),
    reverifyWithCode: (proof, sessionId) => binding.mutate("reverifyWithCode", mutations.reverifyWithCode, { proof: plainCodeProof(proof), sessionId }),
    setDisplayName: (userId, displayName) => binding.mutate("setDisplayName", mutations.setDisplayName, { userId, displayName }),
    readUsernameSignIn: (username) => binding.query(queries.readUsernameSignIn, { username }),
    changeUsername: (changer, username) => binding.mutate("changeUsername", mutations.changeUsername, { changer: plainChanger(changer), username }),
    readSecondFactor: (userId) => binding.query(queries.readSecondFactor, { userId }),
    startSecondFactor: (starter, secretSealed) =>
      binding.mutate("startSecondFactor", mutations.startSecondFactor, {
        starter: "sessionId" in starter ? { sessionId: starter.sessionId, maxAgeSeconds: starter.maxAgeSeconds } : { userId: starter.userId },
        secretSealed,
      }),
    confirmSecondFactor: async (userId, matchedSealed, currentSealed, step, backupCodes, notify) =>
      binding.mutate("confirmSecondFactor", mutations.confirmSecondFactor, {
        userId,
        matchedSealed,
        currentSealed,
        step,
        backupCodes: backupCodes === null ? null : [...backupCodes],
        emailJob: await noticeJob("confirmSecondFactor", notify),
      }),
    acceptTotpStep: (userId, matchedSealed, step, reseal) =>
      binding.mutate("acceptTotpStep", mutations.acceptTotpStep, { userId, matchedSealed, step, reseal: plainReseal(reseal) }),
    consumeBackupCode: async (userId, matchedSealedCode, notify, reseal) =>
      binding.mutate("consumeBackupCode", mutations.consumeBackupCode, {
        userId,
        matchedSealedCode,
        emailJob: await noticeJob("consumeBackupCode", notify),
        reseal: plainReseal(reseal),
      }),
    resealSecondFactor: (userId, kind, expected, next) =>
      binding.mutate("resealSecondFactor", mutations.resealSecondFactor, { userId, kind, expected: plainTexts(expected), next: plainTexts(next) }),
    readSecondFactorPage: (after, limit) => binding.query(queries.readSecondFactorPage, { after, limit }),
    reverifyWithSecondFactor: async (sessionId, proof, notify) =>
      binding.mutate("reverifyWithSecondFactor", mutations.reverifyWithSecondFactor, {
        sessionId,
        proof:
          proof.method === "authenticator"
            ? { method: "authenticator", matchedSealed: proof.matchedSealed, step: proof.step, reseal: plainReseal(proof.reseal) }
            : { method: "backup_code", matchedSealedCode: proof.matchedSealedCode, reseal: plainReseal(proof.reseal) },
        emailJob: await noticeJob("reverifyWithSecondFactor", notify),
      }),
    regenerateBackupCodes: async (sessionId, hashes, maxAgeSeconds, notify) =>
      binding.mutate("regenerateBackupCodes", mutations.regenerateBackupCodes, {
        sessionId,
        hashes: [...hashes],
        maxAgeSeconds,
        emailJob: await noticeJob("regenerateBackupCodes", notify),
      }),
    removeSecondFactor: async (remover, notify) =>
      binding.mutate("removeSecondFactor", mutations.removeSecondFactor, {
        remover: "sessionId" in remover ? { sessionId: remover.sessionId, maxAgeSeconds: remover.maxAgeSeconds } : { userId: remover.userId, actorUserId: remover.actorUserId },
        emailJob: await noticeJob("removeSecondFactor", notify),
      }),
    sweepSecondFactors: () => internalJob("sweepSecondFactors"),
    readSignInChallenge: (challengeId, bindingHash) => binding.query(queries.readSignInChallenge, { settings: binding.settings, challengeId, bindingHash }),
    completeSignInChallenge: async (challengeId, bindingHash, proof, failureBuckets, userAgent, replaced, newSessionId, newNonceHash) =>
      binding.mutate("completeSignInChallenge", mutations.completeSignInChallenge, {
        challengeId,
        bindingHash,
        proof: plainProof(proof),
        failureBuckets: failureBuckets.map(({ key, limit, windowSeconds }) => ({ key, limit, windowSeconds })),
        userAgent,
        replaced: plainReplaced(replaced),
        newSessionId,
        newNonceHash,
        emailJob: await noticeJob("completeSignInChallenge", proofNotifies(proof)),
      }),
    cancelSignInChallenge: (challengeId, bindingHash) => binding.mutate("cancelSignInChallenge", mutations.cancelSignInChallenge, { challengeId, bindingHash }),
    sweepSignInChallenges: () => internalJob("sweepSignInChallenges"),
    sweepEmailChallenges: () => internalJob("sweepEmailChallenges"),
    organizationCleanupBatch: () => internalJob("organizationCleanupBatch"),
    cleanupBatch: () => internalJob("cleanupBatch"),
    sweepRateLimits: () => internalJob("sweepRateLimits"),
    sweepAuthEvents: () => internalJob("sweepAuthEvents"),
    sweepSessions: () => internalJob("sweepSessions"),
    sweepAuthCodes: () => internalJob("sweepAuthCodes"),
    sweepInvitations: () => internalJob("sweepInvitations"),
  } satisfies Storage);
}

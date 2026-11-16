// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The flow registry: every operation of ARC-0005 as one flow function, grouped into the families whose files
// the later tasks fill in. An adapter runs these functions inside its own transaction, so the protocol has one code
// path. A flow function that is still a stub is not built; the contract suite asks `isOperationBuilt` for each
// operation a case calls, so the families only group the files.

import type { OperationName, Operations } from "../operations.js";
import * as admin from "./admin.js";
import * as audit from "./audit.js";
import * as email from "./email.js";
import * as hub from "./hub.js";
import * as link from "./link.js";
import * as organizations from "./organizations.js";
import * as passkey from "./passkey.js";
import * as passkeySignUp from "./passkey-sign-up.js";
import * as password from "./password.js";
import * as purge from "./purge.js";
import * as ratelimit from "./ratelimit.js";
import * as reverify from "./reverify.js";
import * as revoke from "./revoke.js";
import * as secondFactor from "./second-factor.js";
import * as session from "./session.js";
import * as signin from "./signin.js";
import * as signinChallenge from "./signin-challenge.js";
import * as username from "./username.js";
import { isNotBuilt } from "./not-built.js";

export { isNotBuilt, isNotBuiltError, notBuilt } from "./not-built.js";

/** The operations each family's file exports. */
export const FLOW_FAMILIES = Object.freeze({
  audit: Object.freeze(["recordEvent", "sweepAuthEvents"] as const),
  session: Object.freeze(["exchangeRefresh", "signOut", "checkSession", "listSessions"] as const),
  signin: Object.freeze(["completeSignIn"] as const),
  reverify: Object.freeze(["reverify", "reverifyStart", "reverifyWithPasskey", "reverifyWithPassword", "reverifyWithCode", "reverifyWithSecondFactor"] as const),
  revoke: Object.freeze(["revokeSession", "revokeAllSessions", "deleteUserStart", "cleanupBatch"] as const),
  admin: Object.freeze([
    "banUser",
    "unbanUser",
    "setPublicMetadata",
    "setPrivateMetadata",
    "getUser",
    "listUsers",
    "getSelf",
    "adminListUsers",
    "adminGetUser",
    "adminListSessions",
    "adminListEvents",
  ] as const),
  ratelimit: Object.freeze(["hitRateLimit", "sweepRateLimits"] as const),
  purge: Object.freeze(["sweepSessions"] as const),
  link: Object.freeze(["linkAccount", "unlinkAccount"] as const),
  hub: Object.freeze(["issueAuthCode", "redeemAuthCode", "sweepAuthCodes"] as const),
  passkey: Object.freeze(["listPasskeys", "getPasskeyByCredentialHash", "addPasskey", "passkeySignIn", "renamePasskey", "removePasskey"] as const),
  organizations: Object.freeze([
    "createOrganization",
    "getOrganization",
    "listOrganizations",
    "updateOrganization",
    "deleteOrganization",
    "addMember",
    "setMemberRole",
    "removeMember",
    "leaveOrganization",
    "listMembers",
    "listMyOrganizations",
    "getMembership",
    "setActiveOrganization",
    "setOrganizationPublicMetadata",
    "setOrganizationPrivateMetadata",
    "adminListOrganizations",
    "organizationCleanupBatch",
    "createInvitation",
    "revokeInvitation",
    "listInvitations",
    "previewInvitation",
    "acceptInvitation",
    "sweepInvitations",
  ] as const),
  email: Object.freeze([
    "startEmailChallenge",
    "claimEmailChallenge",
    "completeEmailSignIn",
    "sweepEmailChallenges",
    "startAddEmail",
    "startReverifyCode",
    "verifyPasskeySignUp",
    "readPasskeySignUp",
    "completePasskeySignUp",
  ] as const),
  password: Object.freeze([
    "readPassword",
    "recordPasswordFailure",
    "checkResetCode",
    "passwordSignIn",
    "completePasswordReset",
    "changePassword",
    "completeAddEmail",
    "setDisplayName",
  ] as const),
  secondFactor: Object.freeze([
    "readSecondFactor",
    "startSecondFactor",
    "confirmSecondFactor",
    "acceptTotpStep",
    "consumeBackupCode",
    "regenerateBackupCodes",
    "removeSecondFactor",
    "sweepSecondFactors",
    "resealSecondFactor",
    "readSecondFactorPage",
  ] as const),
  signinChallenge: Object.freeze(["readSignInChallenge", "completeSignInChallenge", "cancelSignInChallenge", "sweepSignInChallenges"] as const),
  username: Object.freeze(["readUsernameSignIn", "changeUsername"] as const),
});

export type FlowFamily = keyof typeof FLOW_FAMILIES;

/** Compile-time check that the families list every operation exactly once through `flows` below. */
type FamilyOperations = (typeof FLOW_FAMILIES)[FlowFamily][number];
type AssertNever<T extends never> = T;
export type FamiliesAreComplete = AssertNever<Exclude<OperationName, FamilyOperations>>;

/** Every flow function by operation name. */
export const flows: Operations = Object.freeze({
  recordEvent: audit.recordEvent,
  sweepAuthEvents: audit.sweepAuthEvents,
  exchangeRefresh: session.exchangeRefresh,
  signOut: session.signOut,
  checkSession: session.checkSession,
  listSessions: session.listSessions,
  completeSignIn: signin.completeSignIn,
  reverify: reverify.reverify,
  reverifyStart: reverify.reverifyStart,
  reverifyWithPasskey: reverify.reverifyWithPasskey,
  reverifyWithPassword: reverify.reverifyWithPassword,
  reverifyWithCode: reverify.reverifyWithCode,
  reverifyWithSecondFactor: reverify.reverifyWithSecondFactor,
  revokeSession: revoke.revokeSession,
  revokeAllSessions: revoke.revokeAllSessions,
  deleteUserStart: revoke.deleteUserStart,
  cleanupBatch: revoke.cleanupBatch,
  banUser: admin.banUser,
  unbanUser: admin.unbanUser,
  setPublicMetadata: admin.setPublicMetadata,
  setPrivateMetadata: admin.setPrivateMetadata,
  getUser: admin.getUser,
  listUsers: admin.listUsers,
  getSelf: admin.getSelf,
  adminListUsers: admin.adminListUsers,
  adminGetUser: admin.adminGetUser,
  adminListSessions: admin.adminListSessions,
  adminListEvents: admin.adminListEvents,
  hitRateLimit: ratelimit.hitRateLimit,
  sweepRateLimits: ratelimit.sweepRateLimits,
  sweepSessions: purge.sweepSessions,
  linkAccount: link.linkAccount,
  unlinkAccount: link.unlinkAccount,
  issueAuthCode: hub.issueAuthCode,
  redeemAuthCode: hub.redeemAuthCode,
  sweepAuthCodes: hub.sweepAuthCodes,
  listPasskeys: passkey.listPasskeys,
  getPasskeyByCredentialHash: passkey.getPasskeyByCredentialHash,
  addPasskey: passkey.addPasskey,
  passkeySignIn: passkey.passkeySignIn,
  renamePasskey: passkey.renamePasskey,
  removePasskey: passkey.removePasskey,
  createOrganization: organizations.createOrganization,
  getOrganization: organizations.getOrganization,
  listOrganizations: organizations.listOrganizations,
  updateOrganization: organizations.updateOrganization,
  deleteOrganization: organizations.deleteOrganization,
  addMember: organizations.addMember,
  setMemberRole: organizations.setMemberRole,
  removeMember: organizations.removeMember,
  leaveOrganization: organizations.leaveOrganization,
  listMembers: organizations.listMembers,
  listMyOrganizations: organizations.listMyOrganizations,
  getMembership: organizations.getMembership,
  setActiveOrganization: organizations.setActiveOrganization,
  setOrganizationPublicMetadata: organizations.setOrganizationPublicMetadata,
  setOrganizationPrivateMetadata: organizations.setOrganizationPrivateMetadata,
  adminListOrganizations: organizations.adminListOrganizations,
  organizationCleanupBatch: organizations.organizationCleanupBatch,
  createInvitation: organizations.createInvitation,
  revokeInvitation: organizations.revokeInvitation,
  listInvitations: organizations.listInvitations,
  previewInvitation: organizations.previewInvitation,
  acceptInvitation: organizations.acceptInvitation,
  sweepInvitations: organizations.sweepInvitations,
  startEmailChallenge: email.startEmailChallenge,
  claimEmailChallenge: email.claimEmailChallenge,
  completeEmailSignIn: email.completeEmailSignIn,
  sweepEmailChallenges: email.sweepEmailChallenges,
  startAddEmail: email.startAddEmail,
  startReverifyCode: email.startReverifyCode,
  verifyPasskeySignUp: passkeySignUp.verifyPasskeySignUp,
  readPasskeySignUp: passkeySignUp.readPasskeySignUp,
  completePasskeySignUp: passkeySignUp.completePasskeySignUp,
  readPassword: password.readPassword,
  recordPasswordFailure: password.recordPasswordFailure,
  checkResetCode: password.checkResetCode,
  passwordSignIn: password.passwordSignIn,
  completePasswordReset: password.completePasswordReset,
  changePassword: password.changePassword,
  completeAddEmail: password.completeAddEmail,
  setDisplayName: password.setDisplayName,
  readSecondFactor: secondFactor.readSecondFactor,
  startSecondFactor: secondFactor.startSecondFactor,
  confirmSecondFactor: secondFactor.confirmSecondFactor,
  acceptTotpStep: secondFactor.acceptTotpStep,
  consumeBackupCode: secondFactor.consumeBackupCode,
  regenerateBackupCodes: secondFactor.regenerateBackupCodes,
  removeSecondFactor: secondFactor.removeSecondFactor,
  sweepSecondFactors: secondFactor.sweepSecondFactors,
  resealSecondFactor: secondFactor.resealSecondFactor,
  readSecondFactorPage: secondFactor.readSecondFactorPage,
  readSignInChallenge: signinChallenge.readSignInChallenge,
  completeSignInChallenge: signinChallenge.completeSignInChallenge,
  cancelSignInChallenge: signinChallenge.cancelSignInChallenge,
  sweepSignInChallenges: signinChallenge.sweepSignInChallenges,
  readUsernameSignIn: username.readUsernameSignIn,
  changeUsername: username.changeUsername,
});

/** True when the operation's flow function is no longer a stub. */
export function isOperationBuilt(operation: OperationName): boolean {
  return !isNotBuilt(flows[operation]);
}

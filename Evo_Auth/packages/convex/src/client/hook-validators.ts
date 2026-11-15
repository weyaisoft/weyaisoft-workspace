// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0013 ARC-0015 IMP-0040
// The validators an app gives its hook mutations' arguments (ARC-0013, ARC-0015). The component calls each hook with
// { user } (onSignIn with { user, sessionId }) and checks those arguments with its own validators, so the user validator
// here is the component's own, not a copy: a field added to the stored row reaches the app's hooks with it. The HTTP
// action calls the app's onInvitationCreated action with { organization, role, url, invitedBy } after the invitation's
// mutation has committed; its organisation validator is the component's organisation document, the row the mutation
// answered.

import { v } from "convex/values";
import { organizationDoc, userDoc } from "../component/validators.js";

/**
 * The `user` argument of every hook: the stored user document, exactly as the component's hook validator states it. A
 * hook receives the stored document, so its id is `user._id`, while the server API returns its own view, whose id is
 * `user.id`.
 */
export const evoUserValidator = userDoc;

/** The `sessionId` argument of the onSignIn hook: the session id, a string. */
export const evoSessionIdValidator = v.string();

/**
 * The `organization` argument of the onInvitationCreated hook: the stored organisation document, exactly as the
 * component's hook validator states it. The hook's other arguments, role, url and invitedBy, are strings.
 */
export const evoOrganizationValidator = organizationDoc;

/**
 * The arguments of the app's sender action (email.sender on Convex, ARC-0094): the message's members, code, url and
 * expiresAt only when the message has them, and `deadline`, the time in milliseconds since the epoch at which Evo Auth
 * stops waiting for the send, from which the action can set its mail request's timeout (an action cannot be given an
 * AbortSignal). `args: evoEmailMessageValidator.fields` declares them. The code and the url sign someone in: the action
 * must not log them.
 */
export const evoEmailMessageValidator = v.object({
  type: v.union(
    v.literal("sign_in"),
    v.literal("sign_up"),
    v.literal("verify_address"),
    v.literal("reset_password"),
    v.literal("existing_account_notice"),
    v.literal("password_disabled"),
    v.literal("reverify"),
    v.literal("invitation"),
    v.literal("second_factor_enabled"),
    v.literal("second_factor_removed"),
    v.literal("backup_code_used"),
    v.literal("second_factor_changed"),
  ),
  to: v.string(),
  subject: v.string(),
  text: v.string(),
  html: v.string(),
  code: v.optional(v.string()),
  url: v.optional(v.string()),
  expiresAt: v.optional(v.number()),
  deadline: v.number(),
});

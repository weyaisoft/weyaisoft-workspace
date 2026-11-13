// SPDX-License-Identifier: MIT
// The invitation link (ARC-0084), made in one place for the member's route, the admin's route and the server API: a
// token of 32 random bytes in base64url, the link {organizations.invitationUrl}?evo_invitation={token}, and the token's
// SHA-256 in base64url, which is all storage keeps. The token leaves here only inside the link, which goes to the
// creator's answer and to onInvitationCreated, run by deliverInvitation once the operation has committed (review 14
// section 13 ruling 1); the line deliverInvitation logs when the hook throws names neither.

import { base64urlEncode, randomBytes, sha256 } from "../crypto/index.js";
import type { Logger } from "../log/index.js";
import type { InvitationCreatedEvent } from "../storage/transaction.js";

/** The query parameter an invitation link carries its token in. */
export const INVITATION_TOKEN_PARAMETER = "evo_invitation";

/** A token as this module makes one: 32 bytes in base64url, 43 characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A new invitation: the link to hand over and the hash to store. */
export interface InvitationLink {
  readonly url: string;
  readonly tokenHash: string;
}

/**
 * The link for `token` under `invitationUrl`: the parameter is added after any query the address already has, before
 * any fragment, and nothing else of the address is rewritten.
 */
function linkFor(invitationUrl: string, token: string): string {
  const hash = invitationUrl.indexOf("#");
  const base = hash === -1 ? invitationUrl : invitationUrl.slice(0, hash);
  const fragment = hash === -1 ? "" : invitationUrl.slice(hash);
  return `${base}${base.includes("?") ? "&" : "?"}${INVITATION_TOKEN_PARAMETER}=${token}${fragment}`;
}

/** Makes a new token and returns its link under `invitationUrl` and its hash. */
export async function newInvitationLink(invitationUrl: string): Promise<InvitationLink> {
  const token = base64urlEncode(randomBytes(32));
  return { url: linkFor(invitationUrl, token), tokenHash: await invitationTokenHash(token) };
}

/** The SHA-256 of a token in base64url, the value invitations.by_tokenHash is read by. */
export async function invitationTokenHash(token: string): Promise<string> {
  return base64urlEncode(await sha256(token));
}

/** True for text shaped like a token this module makes; anything else names no invitation. */
export function isInvitationToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

/** The app's onInvitationCreated, as a route runs it after createInvitation's operation has committed. */
export type InvitationHook = (event: InvitationCreatedEvent) => unknown;

/** The event name logged when onInvitationCreated throws. */
export const INVITATION_HOOK_FAILED = "invitation.hook_failed";

/**
 * Runs onInvitationCreated with the committed invitation's event. The invitation stands whatever the hook does: an
 * error it throws is caught and logged as invitation.hook_failed, with no token, link or message, and the caller still
 * answers the link to the inviter.
 */
export async function deliverInvitation(hook: InvitationHook | undefined, event: InvitationCreatedEvent, logger: Logger): Promise<void> {
  if (hook === undefined) return;
  try {
    await hook(event);
  } catch {
    logger(INVITATION_HOOK_FAILED);
  }
}

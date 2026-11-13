// SPDX-License-Identifier: MIT
// The session's active organisation as a token carries it (ARC-0083), read from storage inside the operation that
// issues the token: createSession starts a session at the user's last one, and exchangeRefresh, completeSignIn and
// passkeySignIn read it again every time, so a removal or a role change reaches the next token. It is not a registry
// operation; setActiveOrganization (organizations.ts) and the session and sign-in flows import it from here.

import type { SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";

/** An active organisation as a token carries it: the organisation's id and slug and the member's role key. */
export interface ActiveOrganization {
  readonly id: string;
  readonly slug: string;
  readonly role: string;
}

/**
 * The organisation `organizationId` as `user`'s active organisation, read now: null when the id is absent, the
 * organisation is gone, the user is banned or deleted, or the user holds no membership of it. A changed slug or role
 * is the current one.
 */
export async function activeOrganizationOf(tx: Transaction, organizationId: string | undefined, user: UserDoc): Promise<ActiveOrganization | null> {
  if (organizationId === undefined || user.bannedAt !== undefined || user.deletedAt !== undefined) return null;
  const organization = await tx.get("organizations", organizationId);
  if (organization === null) return null;
  const [membership] = await tx.query("memberships", "by_organizationId_userId", { eq: [organization._id, user._id], limit: 1 });
  if (membership === undefined) return null;
  return { id: organization._id, slug: organization.slug, role: membership.role };
}

/**
 * The session's active organisation for the token an issuing operation is about to return: when the session names one
 * that `user` is no longer a member of, or that is gone, the session's activeOrganizationId is cleared and the answer
 * is null.
 */
export async function sessionOrganization(tx: Transaction, session: SessionDoc, user: UserDoc): Promise<ActiveOrganization | null> {
  if (session.activeOrganizationId === undefined) return null;
  const organization = await activeOrganizationOf(tx, session.activeOrganizationId, user);
  if (organization === null) await tx.patch("sessions", session._id, { activeOrganizationId: undefined });
  return organization;
}

// SPDX-License-Identifier: MIT
// Deleting an organisation needs a recent confirmation of identity. When the person
// confirms with a provider, the page leaves and comes back; the pending delete is carried as every pending action in
// the product is (reverify.ts): this tab's sessionStorage holds the signed-in user's id, the organisation's id and a
// random nonce under its own key, and the address carries only evo_reverified=organization-{nonce}. Back on the page the
// confirmation reopens only when the nonce matches, the entry has not expired and it is this user's; the entry is
// deleted once read and the markers removed, matched or not. With the profile open in OrganizationSwitcher's dialog the
// address also carries evo_profile=organization, so the switcher reopens the dialog first.

import { isRelativeRedirect } from "../../controls/redirect.js";
import { PROFILE_PARAM, REVERIFIED_PARAM, forgetPending, readMarkers, readStoredPending, storePending } from "../reverify.js";

export const ORGANIZATION_PENDING_KEY = "evo-auth:organization-pending";
/** evo_profile's value when the organisation's page was open in the switcher's dialog. */
export const ORGANIZATION_HOST = "organization";

const MARKER = /^organization-([A-Za-z0-9_-]{22})$/;
const ENTRY_KEYS = ["expiresAt", "me", "nonce", "organizationId"];
const ID = /^[\x21-\x7e]{1,64}$/;

/** Stores the pending delete for this tab and returns the evo_reverified value for the way back. */
export function rememberOrganizationDelete(me: string, organizationId: string): string {
  return `organization-${storePending(ORGANIZATION_PENDING_KEY, { me, organizationId })}`;
}

/** True for an evo_reverified value of this kind, matched or not. */
export function isOrganizationMarker(value: string | null): value is string {
  return value !== null && value.startsWith("organization-");
}

/** The organisation the marker's stored entry names, when it matches exactly and is `me`'s; otherwise null. Reads only. */
export function readOrganizationReturn(value: string, me: string): string | null {
  const nonce = MARKER.exec(value)?.[1];
  if (nonce === undefined) return null;
  const entry = readStoredPending(ORGANIZATION_PENDING_KEY, nonce);
  if (entry === null || Object.keys(entry).sort().join() !== ENTRY_KEYS.join()) return null;
  if (entry.me !== me || typeof entry.organizationId !== "string" || !ID.test(entry.organizationId)) return null;
  return entry.organizationId;
}

export function forgetOrganizationReturn(): void {
  forgetPending(ORGANIZATION_PENDING_KEY);
}

/**
 * The way back to this page: its path and query without earlier markers, with evo_reverified set to `pending` and, when
 * the profile is in the switcher's dialog, evo_profile=organization; null when that is not a path the redirect rule takes.
 */
export function organizationReturnPath(pathname: string, search: string, pending: string, inDialog: boolean): string | null {
  const { rest } = readMarkers(search);
  const markers = `${REVERIFIED_PARAM}=${encodeURIComponent(pending)}${inDialog ? `&${PROFILE_PARAM}=${ORGANIZATION_HOST}` : ""}`;
  const value = `${pathname}${rest === "" ? "?" : `${rest}&`}${markers}`;
  return isRelativeRedirect(value) ? value : null;
}

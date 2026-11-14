// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// Formatting for the admin page: dates and times in the browser's locale and time zone (the admin routes load in the
// browser only), a short form of a long id, and the label, icon and tone of each event type and revoke reason.

import type { AdminIconName } from "./icons.js";
import type { AdminLocalizationKey } from "./strings.js";

const formatter = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(undefined, options);

/** A date such as 14 Sep 2026, or "" for a time that is not a valid date. */
export function day(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : formatter({ dateStyle: "medium" }).format(date);
}

/** A date and time such as 14 Sep 2026, 11:12. */
export function dayTime(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : formatter({ dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** The time of day, such as 14:32. */
export function clock(at: number): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : formatter({ timeStyle: "short" }).format(date);
}

/** The local calendar day of a time as yyyy-mm-dd, for grouping events by day. */
export function dayKey(at: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** ISO text for a <time dateTime>, or undefined for a time that is not a valid date. */
export function isoOf(at: number): string | undefined {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** A long id shortened to its first six and last four characters; an id of twelve or fewer is shown whole. */
export function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 6)}…${id.slice(-4)}`;
}

/** A provider login as shown: a handle such as GitHub's after an @, a login that is an email address as it is. */
export function loginText(login: string): string {
  return login.includes("@") ? login : `@${login}`;
}

export type Tone = "success" | "danger" | "warning" | "info" | "violet" | "neutral";

/** Each event type's label key, icon and tone. A type the panel does not know is shown by its name with a neutral tile. */
export const EVENT_KINDS: Readonly<Record<string, { readonly label: AdminLocalizationKey; readonly icon: AdminIconName; readonly tone: Tone }>> = Object.freeze({
  sign_in: { label: "eventSignIn", icon: "logIn", tone: "success" },
  sign_out: { label: "eventSignOut", icon: "logOut", tone: "neutral" },
  session_revoked: { label: "eventSessionRevoked", icon: "xCircle", tone: "warning" },
  refresh_reuse: { label: "eventRefreshReuse", icon: "alert", tone: "danger" },
  refresh_grace_reuse: { label: "eventRefreshGraceReuse", icon: "refresh", tone: "info" },
  user_banned: { label: "eventUserBanned", icon: "ban", tone: "danger" },
  user_unbanned: { label: "eventUserUnbanned", icon: "checkCircle", tone: "success" },
  user_deleted: { label: "eventUserDeleted", icon: "trash", tone: "danger" },
  reverified: { label: "eventReverified", icon: "shieldCheck", tone: "violet" },
  redirect_fallback: { label: "eventRedirectFallback", icon: "redirect", tone: "info" },
  passkey_added: { label: "eventPasskeyAdded", icon: "passkey", tone: "success" },
  passkey_removed: { label: "eventPasskeyRemoved", icon: "passkey", tone: "warning" },
});

/** Each revoke reason's label key; a reason the panel does not know is shown as it is. */
export const REASONS: Readonly<Record<string, AdminLocalizationKey>> = Object.freeze({
  sign_out: "reasonSignOut",
  self: "reasonSelf",
  admin: "reasonAdmin",
  revoke_all: "reasonRevokeAll",
  ban: "reasonBan",
  refresh_reuse: "reasonRefreshReuse",
  replaced: "reasonReplaced",
  delete: "reasonDelete",
  sign_failed: "reasonSignFailed",
  credential_removed: "reasonCredentialRemoved",
});

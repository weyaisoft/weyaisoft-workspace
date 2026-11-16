// SPDX-License-Identifier: MIT
// The username rule and the reserved list (review 18 sections 2 and 3, section 12 point 13; ARC-0134). A username is a
// second name for an email account's password: 3 to 30 characters of a-z, 0-9, ".", "_" and "-", ASCII only, starting
// and ending with a letter or digit, no two of "._-" side by side, not all digits, and so never an "@", which is what
// lets one sign-in field take either an address or a name. Anything typed is lower-cased first; nothing is trimmed (the
// card trims what a person types, section 13 point 2). The stored form is the lower-cased one, matched and shown as it is.
//
// A name is reserved when its comparison form (lower-cased, with ".", "-" and "_" removed) is the comparison form of a
// built-in name or of one in usernames.reserved, so "ad.min" is reserved too. The reserved list applies to new choices
// only: a name already held that becomes reserved is kept (section 9).
//
// The shape check (the lengths, normalizeUsername and isUsername) lives in ../storage/username-rule.ts, inside core's
// storage entry, so the username flow can use it there; it is re-exported here unchanged.
//
// React keeps its own copy of these rules (packages/react/src/email/username.ts), so its bundle imports nothing from core;
// the two give the same answer on every case of TST-0211.

import { isUsername, normalizeUsername } from "../storage/username-rule.js";

export { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH, isUsername, normalizeUsername } from "../storage/username-rule.js";

/** The most names usernames.reserved may list. */
export const MAX_RESERVED_USERNAMES = 200;

const SEPARATORS = /[._-]/g;

/**
 * The built-in reserved names (section 2, without "me", which has two characters and can never be chosen: section 12
 * point 13). usernames.reserved adds to it.
 */
export const BUILT_IN_RESERVED_USERNAMES: readonly string[] = Object.freeze([
  "admin",
  "administrator",
  "root",
  "system",
  "support",
  "help",
  "security",
  "staff",
  "moderator",
  "owner",
  "api",
  "auth",
  "login",
  "signin",
  "signup",
  "logout",
  "settings",
  "account",
  "www",
  "mail",
  "null",
  "undefined",
]);

/** The form reserved names are compared in: lower-cased, with ".", "-" and "_" removed. */
export function reservedForm(name: string): string {
  return normalizeUsername(name).replace(SEPARATORS, "");
}

/** True when the name is reserved, by the built-in list or by `extra` (usernames.reserved), in the comparison form. */
export function isReservedUsername(name: string, extra: readonly string[]): boolean {
  const form = reservedForm(name);
  return BUILT_IN_RESERVED_USERNAMES.some((reserved) => reserved === form) || extra.some((reserved) => reservedForm(reserved) === form);
}

/** A typed name checked for a new choice: its stored form, or why it is refused. */
export type UsernameCheck =
  | { readonly ok: true; readonly username: string }
  | { readonly ok: false; readonly reason: "username_invalid" | "username_reserved" };

/** Checks a name a person chose: the rule on its lower-cased form, then the reserved list. */
export function checkUsername(text: string, extra: readonly string[]): UsernameCheck {
  const username = normalizeUsername(text);
  if (!isUsername(username)) return { ok: false, reason: "username_invalid" };
  if (isReservedUsername(username, extra)) return { ok: false, reason: "username_reserved" };
  return { ok: true, username };
}

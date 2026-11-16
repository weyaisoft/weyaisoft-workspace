// SPDX-License-Identifier: MIT
// The shape of a username (review 18 section 3; ARC-0134), kept inside core's storage entry so the username flow can
// check what it is given without leaving that entry, which the Convex component bundles on its own. The reserved list
// and the rest of the rule are in ../usernames/rule.ts, which re-exports these.
//
// 3 to 30 characters of a-z, 0-9, ".", "_" and "-", ASCII only, starting and ending with a letter or digit, no two of
// "._-" side by side, and not all digits, so never an "@". Anything typed has its ASCII capitals lower-cased first;
// nothing is trimmed.

/** The fewest and most characters a username may have. */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

const SHAPE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const ALL_DIGITS = /^[0-9]+$/;
const ASCII_UPPER = /[A-Z]+/g;

/**
 * What was typed with its ASCII capitals lower-cased: the form a username is checked, stored and matched in. Only A to Z
 * change, so a letter from another alphabet that lower-cases to an ASCII one (the Kelvin sign to "k") stays itself and
 * fails the rule. Nothing is trimmed.
 */
export function normalizeUsername(text: string): string {
  return text.replace(ASCII_UPPER, (letters) => letters.toLowerCase());
}

/** True for a name in its stored form that passes the rule. */
export function isUsername(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= USERNAME_MIN_LENGTH &&
    value.length <= USERNAME_MAX_LENGTH &&
    SHAPE.test(value) &&
    !ALL_DIGITS.test(value)
  );
}

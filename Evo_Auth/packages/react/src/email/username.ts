// SPDX-License-Identifier: MIT
// React's copy of the username rule (review 18 section 3; ARC-0134), so the bundle imports nothing from core: 3 to 30 of
// a-z, 0-9, ".", "_" and "-", ASCII only, starting and ending with a letter or digit, no two of "._-" side by side, and
// not all digits, so never an "@". What is typed has its ASCII capitals lower-cased and nothing else changed; the card
// trims first, as it does an address. Core's rule (packages/core/src/usernames/rule.ts) gives the same answer on every
// case of TST-0211. The reserved list stays on the server, which names it in its refusal.

const SHAPE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const ALL_DIGITS = /^[0-9]+$/;
const ASCII_UPPER = /[A-Z]+/g;

/** What was typed with its ASCII capitals lower-cased: the form a username is checked and sent in. */
export function normalizeUsername(text: string): string {
  return text.replace(ASCII_UPPER, (letters) => letters.toLowerCase());
}

/** True for a name in its lower-cased form that passes the rule. */
export function isUsername(value: string): boolean {
  return value.length >= 3 && value.length <= 30 && SHAPE.test(value) && !ALL_DIGITS.test(value);
}

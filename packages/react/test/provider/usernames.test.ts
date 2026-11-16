// TST-0211, React's half (review 18 section 3; ARC-0134): the card's copy of the username rule gives core's answer on
// every case, so the card refuses on the spot exactly the names the server would refuse for their shape. The reserved
// list stays on the server and is not compared here.

import { describe, expect, it } from "vitest";

import { isUsername as coreIsUsername, normalizeUsername as coreNormalize } from "../../../core/src/usernames/rule.js";
import { isUsername, normalizeUsername } from "../../src/email/username.js";

const CASES = [
  // Accepted by core's rule test.
  "ada",
  "a.b-c_d9",
  "a".repeat(30),
  "ada9",
  "9ada",
  "a1b",
  // Refused by core's rule test.
  "ad",
  "a".repeat(31),
  "ada.",
  ".ada",
  "a..b",
  "a._b",
  "12345",
  "ada@x",
  "ada lovelace",
  " ada",
  "adé",
  "Kate",
  "",
  "a-",
  "_ab",
  // Capitals, the Kelvin sign (which lower-cases to k outside ASCII), a dotless i, digits around letters, reserved names
  // (the rule alone accepts them) and full-width letters.
  "ADA",
  "Ada.Lovelace",
  "Kate",
  "ıda",
  "0a0",
  "admin",
  "sign-in",
  "ａｄａ",
  "ada\n",
  "ada​",
];

describe("TST-0211: React's username rule against core's", () => {
  it.each(CASES)("%j: the same lower-casing and the same answer", (text) => {
    expect(normalizeUsername(text)).toBe(coreNormalize(text));
    expect(isUsername(normalizeUsername(text))).toBe(coreIsUsername(coreNormalize(text)));
  });

  it("accepts and refuses on both sides, so the list tests both answers", () => {
    const answers = new Set(CASES.map((text) => isUsername(normalizeUsername(text))));
    expect([...answers].sort()).toEqual([false, true]);
  });
});

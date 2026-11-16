// TST-0211, the setting and the rule (review 18 sections 2 and 3, section 12 point 13; ARC-0134): validateConfig's
// refusals of usernames.enabled and usernames.reserved, the username rule's cases and the reserved list in its comparison
// form. React's copy of the rule is checked against the same cases in packages/react/test/provider/usernames.test.ts.

import { describe, expect, it } from "vitest";

import { ConfigError, checkConfig, validateConfig } from "../../src/config/index.js";
import {
  BUILT_IN_RESERVED_USERNAMES,
  checkUsername,
  isReservedUsername,
  isUsername,
  normalizeUsername,
} from "../../src/usernames/rule.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const sender = (): Promise<void> => Promise.resolve();

function config(extra: Record<string, unknown>): Record<string, unknown> {
  return { publicUrl: "https://app.example.com/auth", providers: [github()], email: { sender }, emailAuth: { password: true }, ...extra };
}

function issuesOf(input: Record<string, unknown>): readonly { setting: string; problem: string }[] {
  const checked = checkConfig(input);
  return checked.ok ? [] : checked.issues;
}

/** The rule's cases (TST-0211), shared in shape with React's copy. */
export const ACCEPTED = ["ada", "a.b-c_d9", "a".repeat(30), "ada9", "9ada", "a1b"];
export const REFUSED = ["ad", "a".repeat(31), "ada.", ".ada", "a..b", "a._b", "12345", "ada@x", "ada lovelace", " ada", "adé", "Kate", "", "a-", "_ab"];

describe("usernames.enabled and usernames.reserved (ARC-0134, TST-0211)", () => {
  it("are off and empty by default, and taken as given with passwords on", () => {
    expect(validateConfig(config({})).usernames).toEqual({ enabled: false, reserved: [] });
    expect(validateConfig(config({ usernames: { enabled: true, reserved: ["fernhill", "Team.Lead"] } })).usernames).toEqual({
      enabled: true,
      reserved: ["fernhill", "Team.Lead"],
    });
  });

  it("refuses usernames.enabled without emailAuth.password, naming both settings and never a value", () => {
    const issues = issuesOf({ publicUrl: "https://app.example.com/auth", providers: [github()], usernames: { enabled: true } });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.setting).toBe("usernames.enabled");
    expect(issues[0]?.problem).toContain("emailAuth.password");
    // Off, the list may still be given and is checked, so turning the setting on later cannot fail.
    expect(issuesOf({ publicUrl: "https://app.example.com/auth", providers: [github()], usernames: { reserved: ["fernhill"] } })).toEqual([]);
  });

  it("refuses a reserved list of 201 names, and takes 200", () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `name${i}`);
    expect(validateConfig(config({ usernames: { enabled: true, reserved: names(200) } })).usernames.reserved).toHaveLength(200);
    expect(issuesOf(config({ usernames: { enabled: true, reserved: names(201) } }))).toEqual([{ setting: "usernames.reserved", problem: "must list at most 200 names" }]);
  });

  it("refuses an entry that fails the rule, naming its place in the list and never the value", () => {
    const issues = issuesOf(config({ usernames: { enabled: true, reserved: ["fernhill", "sécret-name", 7] } }));
    expect(issues.map((issue) => issue.setting)).toEqual(["usernames.reserved[1]", "usernames.reserved[2]"]);
    expect(JSON.stringify(issues)).not.toContain("sécret");
    try {
      validateConfig(config({ usernames: { reserved: ["sécret-name"] } }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as Error).message).not.toContain("sécret");
    }
  });

  it("refuses any other member of usernames and a value that is not a boolean", () => {
    expect(issuesOf(config({ usernames: { enabled: true, required: true } })).map((issue) => issue.setting)).toEqual(["usernames.required"]);
    expect(issuesOf(config({ usernames: { enabled: "yes" } })).map((issue) => issue.setting)).toEqual(["usernames.enabled"]);
  });
});

describe("the username rule (review 18 section 3, TST-0211)", () => {
  it("accepts names of 3 to 30 of a-z, 0-9, dot, dash and underscore in the right shape", () => {
    for (const name of ACCEPTED) expect(isUsername(name), name).toBe(true);
  });

  it("refuses 2 and 31 characters, an edge or doubled separator, all digits, @, a space and any non-ASCII letter", () => {
    for (const name of REFUSED) expect(isUsername(normalizeUsername(name)), JSON.stringify(name)).toBe(false);
  });

  it("lower-cases ASCII capitals only, and trims nothing", () => {
    expect(normalizeUsername("Ada")).toBe("ada");
    expect(checkUsername("Ada", [])).toEqual({ ok: true, username: "ada" });
    // The Kelvin sign lower-cases to an ASCII k in JavaScript; the rule must not let it through as one.
    expect(normalizeUsername("Kate")).toBe("Kate");
    expect(checkUsername(" ada", [])).toEqual({ ok: false, reason: "username_invalid" });
  });
});

describe("the reserved list (review 18 section 2, section 12 point 13, TST-0211)", () => {
  it("compares lower-cased with dots, dashes and underscores removed", () => {
    for (const name of ["ad.min", "ad-min", "ad_min", "Admin", "a.d.m.i.n", "sign-in", "Log.Out"]) {
      expect(checkUsername(name, []), name).toEqual({ ok: false, reason: "username_reserved" });
    }
  });

  it("adds usernames.reserved in the same comparison form", () => {
    expect(isReservedUsername("fern.hill", ["fernhill"])).toBe(true);
    expect(isReservedUsername("fernhill", ["Fern-Hill"])).toBe(true);
    expect(checkUsername("fern_hill", ["fernhill"])).toEqual({ ok: false, reason: "username_reserved" });
    expect(checkUsername("fernhill", [])).toEqual({ ok: true, username: "fernhill" });
  });

  it("does not hold me, which has two characters and can never be chosen", () => {
    expect(BUILT_IN_RESERVED_USERNAMES).not.toContain("me");
    expect(BUILT_IN_RESERVED_USERNAMES).toHaveLength(22);
    for (const name of BUILT_IN_RESERVED_USERNAMES) expect(isUsername(name), name).toBe(true);
  });

  it("gives username_invalid before username_reserved", () => {
    expect(checkUsername("ad..min", [])).toEqual({ ok: false, reason: "username_invalid" });
  });
});

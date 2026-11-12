// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0094 TST-0081
// TST-0081, the validator part: validateConfig checks the generic shape of every provider, however it was made, since
// an app's own provider object passes through no factory: the id grammar, duplicate ids, the label, the kind and the
// three functions. Each refusal names the provider, by its place in the list and, once its id is valid, by that id,
// and never quotes a value.

import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";
import { AuthError } from "../../src/errors/index.js";
import type { Provider } from "../../src/providers/index.js";

const failed = { ok: false as const, error: new AuthError("oauth_failed") };

/** An app's own provider object, written against the public type. */
function acme(over: Record<string, unknown> = {}): Record<string, unknown> {
  const provider: Provider = {
    id: "acme",
    kind: "oauth2",
    label: "Acme",
    authorizationUrl: () => "https://id.acme.test/authorize",
    exchangeCode: async () => failed,
    fetchProfile: async () => failed,
  };
  return { ...provider, ...over };
}

function issuesOf(providers: unknown[]): readonly { setting: string; problem: string }[] {
  try {
    validateConfig({ publicUrl: "https://app.example.com/auth", providers });
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).issues;
  }
  throw new Error("expected validateConfig to refuse");
}

const ID_RULE = "must be a lower-case letter followed by 1 to 31 lower-case letters or digits";

describe("TST-0081 validateConfig checks every provider's shape", () => {
  it.each([
    ["Acme", "Acme"],
    ["a", "a"],
    ["a 33-character id", "a".repeat(33)],
    ["an id with a hyphen", "acme-id"],
    ["an id that is not text", 7],
  ])("refuses %s as an id, naming the provider by its place and never quoting the id", (_, id) => {
    const issues = issuesOf([acme({ id })]);
    expect(issues).toEqual([{ setting: "providers[0].id", problem: ID_RULE }]);
    if (typeof id === "string" && id.length > 1) expect(JSON.stringify(issues)).not.toContain(id);
  });

  it("refuses a duplicate id, naming both places and the provider", () => {
    expect(issuesOf([acme(), acme({ label: "Acme again" })])).toEqual([
      { setting: "providers[1].id", problem: "is already used by providers[0] (provider acme)" },
    ]);
  });

  it("refuses an object without fetchProfile, naming the provider", () => {
    const { fetchProfile: _fetchProfile, ...rest } = acme();
    expect(issuesOf([rest])).toEqual([{ setting: "providers[0].fetchProfile", problem: "must be a function (provider acme)" }]);
  });

  it("refuses an object with an empty label, naming the provider", () => {
    expect(issuesOf([acme({ label: "" })])).toEqual([
      { setting: "providers[0].label", problem: "must be non-empty text with no control character (provider acme)" },
    ]);
  });

  it("refuses an object of kind saml, naming the provider and never quoting the kind", () => {
    const issues = issuesOf([acme({ kind: "saml" })]);
    expect(issues).toEqual([{ setting: "providers[0].kind", problem: "must be oauth2 or oidc (provider acme)" }]);
    expect(JSON.stringify(issues)).not.toContain("saml");
  });

  it("refuses an object whose authorizationUrl is not a function, naming the provider", () => {
    expect(issuesOf([acme({ authorizationUrl: "https://id.acme.test/authorize" })])).toEqual([
      { setting: "providers[0].authorizationUrl", problem: "must be a function (provider acme)" },
    ]);
  });

  it("names the second provider by its own place and id, beside a valid first one", () => {
    expect(issuesOf([acme(), acme({ id: "beta", exchangeCode: null })])).toEqual([
      { setting: "providers[1].exchangeCode", problem: "must be a function (provider beta)" },
    ]);
  });

  it("accepts an app's own provider object of either kind and copies it frozen, the functions by reference", () => {
    const given = acme();
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [given, acme({ id: "beta", kind: "oidc" })] });
    expect(config.providers.map((provider) => [provider.id, provider.kind])).toEqual([
      ["acme", "oauth2"],
      ["beta", "oidc"],
    ]);
    expect(config.providers[0]).not.toBe(given);
    expect(Object.isFrozen(config.providers[0])).toBe(true);
    expect(config.providers[0]?.fetchProfile).toBe(given["fetchProfile"]);
  });

  it("accepts ids of 2 and 32 characters", () => {
    const long = `a${"0".repeat(31)}`;
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [acme({ id: "ab" }), acme({ id: long })] });
    expect(config.providers.map((provider) => provider.id)).toEqual(["ab", long]);
  });
});

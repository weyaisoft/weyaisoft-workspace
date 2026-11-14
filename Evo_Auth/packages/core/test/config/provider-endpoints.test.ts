// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 ARC-0040 TST-0082
// TST-0082, the validator part: validateConfig reads a provider's endpoints member, whichever way the provider was
// made. A loopback http endpoint is refused without cookies.devMode and accepted with it; an endpoint list that breaks
// the endpoint rule is refused. Each refusal names the provider and never quotes a URL. The kept list is a frozen copy.

import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";
import { AuthError } from "../../src/errors/index.js";
import { oauth2 } from "../../src/providers/oauth2.js";
import type { Provider } from "../../src/providers/types.js";

const LOOPBACK = "http://127.0.0.1:8123";
const DEV_CONFIG = { publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } };
const failed = { ok: false as const, error: new AuthError("oauth_failed") };

function loopbackProvider(): Provider {
  return oauth2({
    id: "acme",
    label: "Acme",
    authorizationEndpoint: `${LOOPBACK}/authorize`,
    tokenEndpoint: "https://id.acme.example/token",
    userinfoEndpoint: "https://id.acme.example/userinfo",
    profile: { providerUserId: "sub" },
  });
}

/** An app's own provider object with the given endpoints member. */
function ownProvider(endpoints: unknown): Record<string, unknown> {
  return {
    id: "own",
    kind: "oauth2",
    label: "Own",
    authorizationUrl: () => "https://id.own.example/authorize",
    exchangeCode: async () => failed,
    fetchProfile: async () => failed,
    endpoints,
  };
}

function issuesOf(input: Record<string, unknown>): readonly { setting: string; problem: string }[] {
  try {
    validateConfig(input);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).issues;
  }
  throw new Error("expected validateConfig to refuse");
}

const ENDPOINTS_RULE = "must be a list of absolute https URLs, or http URLs on a loopback host, with no user name, password, query or fragment";

describe("TST-0082 validateConfig and a provider's endpoints", () => {
  it("refuses an oauth2() provider with a loopback http endpoint without cookies.devMode, naming the provider and not the URL", () => {
    const issues = issuesOf({ publicUrl: "https://app.example.com/auth", providers: [loopbackProvider()] });
    expect(issues).toEqual([
      { setting: "providers[0].endpoints", problem: "uses http on a loopback host, which is allowed only with cookies.devMode (provider acme)" },
    ]);
    expect(JSON.stringify(issues)).not.toContain("127.0.0.1");
  });

  it("refuses it with cookies.devMode set to false", () => {
    const issues = issuesOf({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: false }, providers: [loopbackProvider()] });
    expect(issues.map((issue) => issue.setting)).toContain("providers[0].endpoints");
  });

  it("accepts the loopback http endpoint with cookies.devMode", () => {
    const config = validateConfig({ ...DEV_CONFIG, providers: [loopbackProvider()] });
    expect(config.providers[0]?.endpoints).toEqual([`${LOOPBACK}/authorize`, "https://id.acme.example/token", "https://id.acme.example/userinfo"]);
  });

  it("accepts https endpoints without cookies.devMode", () => {
    const provider = oauth2({
      id: "acme",
      label: "Acme",
      authorizationEndpoint: "https://id.acme.example/authorize",
      tokenEndpoint: "https://id.acme.example/token",
      userinfoEndpoint: "https://id.acme.example/userinfo",
      profile: { providerUserId: "sub" },
    });
    expect(() => validateConfig({ publicUrl: "https://app.example.com/auth", providers: [provider] })).not.toThrow();
  });

  it("applies the same rule to an app's own provider object", () => {
    expect(issuesOf({ publicUrl: "https://app.example.com/auth", providers: [ownProvider([`${LOOPBACK}/token`])] })).toEqual([
      { setting: "providers[0].endpoints", problem: "uses http on a loopback host, which is allowed only with cookies.devMode (provider own)" },
    ]);
    expect(() => validateConfig({ ...DEV_CONFIG, providers: [ownProvider([`${LOOPBACK}/token`])] })).not.toThrow();
  });

  it("refuses an endpoints list holding an http URL on another host, a query, a fragment, a user name or a non-URL, even with devMode", () => {
    for (const bad of [
      "http://id.own.example/token",
      "https://id.own.example/token?hidden=1",
      "https://id.own.example/token#hidden",
      "https://hidden@id.own.example/token",
      "not a url",
      7,
    ]) {
      const issues = issuesOf({ ...DEV_CONFIG, providers: [ownProvider(["https://id.own.example/authorize", bad])] });
      expect(issues).toEqual([{ setting: "providers[0].endpoints", problem: `${ENDPOINTS_RULE} (provider own)` }]);
      if (typeof bad === "string") expect(JSON.stringify(issues)).not.toContain(bad);
    }
  });

  it("refuses an endpoints member that is not a list", () => {
    for (const bad of ["https://id.own.example/token", { 0: "https://id.own.example/token" }, null]) {
      expect(issuesOf({ publicUrl: "https://app.example.com/auth", providers: [ownProvider(bad)] })).toEqual([
        { setting: "providers[0].endpoints", problem: `${ENDPOINTS_RULE} (provider own)` },
      ]);
    }
  });

  it("keeps a frozen copy of the list, and leaves the app's own array unfrozen and unread afterwards", () => {
    const list = ["https://id.own.example/token"];
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [ownProvider(list)] });
    const kept = config.providers[0]?.endpoints;
    expect(kept).toEqual(["https://id.own.example/token"]);
    expect(kept).not.toBe(list);
    expect(Object.isFrozen(kept)).toBe(true);
    expect(Object.isFrozen(list)).toBe(false);
    list.push("http://id.own.example/elsewhere");
    expect(config.providers[0]?.endpoints).toEqual(["https://id.own.example/token"]);
  });

  it("accepts a provider with no endpoints member, as before", () => {
    const { endpoints: _endpoints, ...rest } = ownProvider([]);
    expect(() => validateConfig({ publicUrl: "https://app.example.com/auth", providers: [rest] })).not.toThrow();
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0106 REQ-0112 TST-0098
// TST-0098, hub mode's settings: hub.allowedClients takes the three entry forms of ARC-0050 and refuses every other
// entry naming the setting and its position, never the value; hub mode refuses more than one provider and an appId that
// parses as an origin. With hub.enabled unset the validated config is the one an existing deployment had, plus the
// two hub settings at their defaults.

import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";

const fn = (): undefined => undefined;
const provider = (id: string) => ({ id, kind: "oauth2", label: id, authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function base(hub: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { publicUrl: "https://hub.example.net/auth", appId: "evo-hub", hub, providers: [provider("github")], ...extra };
}

/** The refusal for a config, failing the test if it was accepted. */
function refusal(config: unknown): ConfigError {
  try {
    validateConfig(config);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("expected the configuration to be refused");
}

function exposedText(error: ConfigError): string {
  return [error.message, String(error), JSON.stringify(error.issues)].join("\n");
}

describe("TST-0098: hub.allowedClients", () => {
  it("accepts an exact origin, a wildcard, the two loopback entries and exact loopback origins with a port", () => {
    const allowedClients = ["https://app.example.com", "https://*.example.com", "http://localhost", "http://127.0.0.1", "http://localhost:3000", "https://app.example.com:8443"];
    const config = validateConfig(base({ enabled: true, allowedClients }));
    expect(config.hub.allowedClients).toEqual(allowedClients);
    expect(Object.isFrozen(config.hub.allowedClients)).toBe(true);
  });

  const SENTINEL = "zq-sentinel.example";
  const BAD: readonly (readonly [string, string])[] = [
    ["a path", `https://app.${SENTINEL}/path`],
    ["a trailing slash", `https://app.${SENTINEL}/`],
    ["a second star", `https://*.*.${SENTINEL}`],
    ["a star that is not the whole first label", `https://a*.${SENTINEL}`],
    ["a star that is not the first label", `https://app.*.${SENTINEL}`],
    ["a port on a wildcard", `https://*.${SENTINEL}:8443`],
    ["http for another host", `http://app.${SENTINEL}`],
    ["an http wildcard", `http://*.${SENTINEL}`],
    ["a loopback entry with a trailing slash", "http://localhost/"],
    ["https on a loopback entry's bare form with a path", "http://127.0.0.1/zq-sentinel"],
    ["upper case", `https://APP.${SENTINEL.toUpperCase()}`],
    ["the default port", `https://app.${SENTINEL}:443`],
    ["user information", `https://zq-user@app.${SENTINEL}`],
    ["a star in front of a host", `*${SENTINEL}`],
    ["not a URL", "zq-sentinel-not-a-url"],
  ];

  for (const [what, entry] of BAD) {
    it(`refuses an entry with ${what}, naming hub.allowedClients and its position, never the value`, () => {
      const error = refusal(base({ enabled: true, allowedClients: ["https://app.example.com", entry] }));
      expect(error.issues.map((issue) => issue.setting)).toEqual(["hub.allowedClients[1]"]);
      const shown = exposedText(error);
      expect(shown).not.toContain(entry);
      expect(shown).not.toContain("zq-");
    });
  }

  it("refuses an entry that is not a string, and a list that is not a list", () => {
    expect(refusal(base({ enabled: true, allowedClients: ["https://app.example.com", 7] })).issues.map((issue) => issue.setting)).toEqual([
      "hub.allowedClients[1]",
    ]);
    expect(refusal(base({ enabled: true, allowedClients: "https://app.example.com" })).issues.map((issue) => issue.setting)).toEqual([
      "hub.allowedClients",
    ]);
  });

  it("is empty by default", () => {
    expect(validateConfig(base({ enabled: true })).hub.allowedClients).toEqual([]);
  });
});

describe("TST-0098: hub.enabled", () => {
  it("is false by default, with an empty list, and a config without a hub key validates as before", () => {
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [provider("github"), provider("acme")] });
    expect(config.hub).toEqual({ enabled: false, allowedClients: [] });
    expect(config.appId).toBe("https://app.example.com");
  });

  it("refuses hub mode with two providers, in one message naming hub.enabled", () => {
    const error = refusal(base({ enabled: true }, { providers: [provider("github"), provider("acme")] }));
    expect(error.issues).toEqual([{ setting: "hub.enabled", problem: expect.stringContaining("exactly one provider") }]);
  });

  it("accepts two providers with hub mode off", () => {
    expect(validateConfig(base({ enabled: false }, { providers: [provider("github"), provider("acme")] })).providers).toHaveLength(2);
  });

  it("refuses in hub mode an appId that parses as an origin, naming appId and never its value, and accepts one that does not", () => {
    for (const appId of ["https://zq-sentinel.example", "http://localhost:3000", "https://zq-sentinel.example/path", "HTTPS://ZQ-SENTINEL.EXAMPLE"]) {
      const error = refusal(base({ enabled: true }, { appId }));
      expect(error.issues.map((issue) => issue.setting), appId).toEqual(["appId"]);
      expect(exposedText(error), appId).not.toContain(appId);
    }
    for (const appId of ["evo-hub", "urn:example:evo-hub", "zq-sentinel.example"]) {
      expect(validateConfig(base({ enabled: true }, { appId })).appId, appId).toBe(appId);
    }
  });

  it("refuses hub mode with appId left out, since it defaults to the origin of publicUrl", () => {
    const { appId: _dropped, ...rest } = base({ enabled: true });
    expect(refusal(rest).issues.map((issue) => issue.setting)).toEqual(["appId"]);
  });

  it("accepts an origin appId with hub mode off", () => {
    expect(validateConfig(base({ enabled: false }, { appId: "https://app.example.com" })).appId).toBe("https://app.example.com");
  });

  it("refuses a hub.enabled that is not a boolean", () => {
    expect(refusal(base({ enabled: "true" })).issues.map((issue) => issue.setting)).toEqual(["hub.enabled"]);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0106 REQ-0112 REQ-0113 TST-0098
// TST-0098, hub mode's settings: hub.allowedClients takes the three exact callback address forms of ARC-0050 (review 14 section 16.3) and refuses every other
// entry naming the setting and its position, never the value; hub mode accepts more than one provider and refuses an
// appId that parses as an origin. With hub.enabled unset the validated config is the one an existing deployment had, plus the
// two hub settings at their defaults.

import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/config/index.js";

const fn = (): undefined => undefined;
const provider = (id: string) => ({ id, kind: "oauth2", label: id, authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function base(hub: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { publicUrl: "https://auth.example.com/auth", appId: "evo-hub", hub, providers: [provider("github")], ...extra };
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

/** The callback path of an app using evoHub() with its default id and basePath. */
const P = "/auth/evo/callback";
const APP = `https://app.example.com${P}`;

describe("TST-0098: hub.allowedClients (exact callback addresses, review 14 section 16.3)", () => {
  it("accepts an exact address, a wildcard address, the two loopback addresses and exact loopback addresses with a port", () => {
    const allowedClients = [APP, `https://*.example.com${P}`, `http://localhost${P}`, `http://127.0.0.1${P}`, `http://localhost:3000${P}`, `https://app.example.com:8443${P}`, "https://app.example.com/a%20b/Callback"];
    const config = validateConfig(base({ enabled: true, allowedClients }));
    expect(config.hub.allowedClients).toEqual(allowedClients);
    expect(Object.isFrozen(config.hub.allowedClients)).toBe(true);
  });

  const SENTINEL = "zq-sentinel.example";
  const BAD: readonly (readonly [string, string])[] = [
    ["a query", `https://app.${SENTINEL}/cb?zq=1`],
    ["an empty query", `https://app.${SENTINEL}/cb?`],
    ["a fragment", `https://app.${SENTINEL}/cb#zq`],
    ["a second star", `https://*.*.${SENTINEL}/cb`],
    ["a star that is not the whole first label", `https://a*.${SENTINEL}/cb`],
    ["a star that is not the first label", `https://app.*.${SENTINEL}/cb`],
    ["a star in the path", `https://*.${SENTINEL}/zq*`],
    ["a port on a wildcard", `https://*.${SENTINEL}:8443/cb`],
    ["http for another host", `http://app.${SENTINEL}/cb`],
    ["an http wildcard", `http://*.${SENTINEL}/cb`],
    ["upper case in the host", `https://APP.${SENTINEL.toUpperCase()}/cb`],
    ["the default port", `https://app.${SENTINEL}:443/cb`],
    ["the default port on loopback", "http://localhost:80/zq-cb"],
    ["a dot segment in the path", `https://app.${SENTINEL}/zq/./cb`],
    ["a character the URL parser would encode", `https://app.${SENTINEL}/zq cb`],
    ["user information", `https://zq-user@app.${SENTINEL}/cb`],
    ["a star in front of a host", `*${SENTINEL}/cb`],
    ["not a URL", "zq-sentinel-not-a-url"],
    ["an exact address whose host ends in a dot", `https://app.${SENTINEL}./cb`],
    ["an exact loopback address whose host ends in a dot", "http://localhost.:3000/zq-cb"],
  ];

  for (const [what, entry] of BAD) {
    it(`refuses an entry with ${what}, naming hub.allowedClients and its position, never the value`, () => {
      const error = refusal(base({ enabled: true, allowedClients: [APP, entry] }));
      expect(error.issues.map((issue) => issue.setting)).toEqual(["hub.allowedClients[1]"]);
      const shown = exposedText(error);
      expect(shown).not.toContain(entry);
      expect(shown).not.toContain("zq-");
    });
  }

  for (const entry of [`https://app.${SENTINEL}`, `https://app.${SENTINEL}/`, `https://app.${SENTINEL}:8443`, `https://*.${SENTINEL}`, "http://localhost", "http://127.0.0.1/", "http://localhost:3000"]) {
    it(`refuses the origin-only entry ${entry}, naming the callback address form it needs and never the value`, () => {
      const error = refusal(base({ enabled: true, allowedClients: [APP, entry] }));
      expect(error.issues).toEqual([{ setting: "hub.allowedClients[1]", problem: expect.stringContaining("/<provider id>/callback") }]);
      expect(error.issues[0]?.problem).toContain("origin alone");
      const shown = exposedText(error);
      expect(shown).not.toContain(entry);
      expect(shown).not.toContain("zq-");
    });
  }

  it("refuses an entry that is not a string, and a list that is not a list", () => {
    expect(refusal(base({ enabled: true, allowedClients: [APP, 7] })).issues.map((issue) => issue.setting)).toEqual(["hub.allowedClients[1]"]);
    expect(refusal(base({ enabled: true, allowedClients: APP })).issues.map((issue) => issue.setting)).toEqual(["hub.allowedClients"]);
  });

  it("is empty by default", () => {
    expect(validateConfig(base({ enabled: true })).hub.allowedClients).toEqual([]);
  });
});

describe("TST-0098: a wildcard covers only the hub's own parent domain", () => {
  /** The refusal of a single wildcard entry for a hub at `publicUrl`, checked to name only its position. */
  function wildcardRefused(entry: string, publicUrl = "https://auth.example.com/auth", extra: Record<string, unknown> = {}): void {
    const error = refusal(base({ enabled: true, allowedClients: [APP, `${entry}${P}`] }, { publicUrl, ...extra }));
    expect(error.issues).toEqual([{ setting: "hub.allowedClients[1]", problem: expect.stringContaining("wildcard only over the hub's own parent domain") }]);
    expect(exposedText(error)).not.toContain(`${entry}${P}`);
  }

  it("accepts https://*.example.com/auth/evo/callback for a hub at https://auth.example.com", () => {
    expect(validateConfig(base({ enabled: true, allowedClients: [`https://*.example.com${P}`] })).hub.allowedClients).toEqual([`https://*.example.com${P}`]);
  });

  it("refuses https://*.com for a hub at https://auth.example.com", () => wildcardRefused("https://*.com"));
  it("refuses https://*.co.uk for a hub at https://auth.example.com", () => wildcardRefused("https://*.co.uk"));
  it("refuses https://*.convex.site for a hub at https://auth.example.com", () => wildcardRefused("https://*.convex.site"));
  it("refuses https://*.example.com. (a trailing dot) for a hub at https://auth.example.com", () => {
    const error = refusal(base({ enabled: true, allowedClients: [APP, `https://*.example.com.${P}`] }));
    expect(error.issues.map((issue) => issue.setting)).toEqual(["hub.allowedClients[1]"]);
    expect(exposedText(error)).not.toContain("https://*.example.com./");
  });
  it("refuses https://*.other.example for a hub at https://auth.example.com", () => wildcardRefused("https://*.other.example"));
  it("refuses a wildcard over a deeper or a higher domain than the parent", () => {
    wildcardRefused("https://*.auth.example.com");
    wildcardRefused("https://*.notes.example.com");
  });

  it("refuses any wildcard for a hub at http://localhost:3001", () => {
    wildcardRefused("https://*.example.net", "http://localhost:3001/auth", { cookies: { devMode: true } });
    wildcardRefused("https://*.localhost", "http://localhost:3001/auth", { cookies: { devMode: true } });
  });

  it("refuses any wildcard for a hub at https://example.com, whose parent is a single label", () => {
    wildcardRefused("https://*.com", "https://example.com/auth");
    wildcardRefused("https://*.example.net", "https://example.com/auth");
  });

  it("refuses any wildcard for a hub at an IP literal", () => {
    wildcardRefused("https://*.example.net", "https://192.0.2.1/auth");
    wildcardRefused("https://*.example.net", "https://[2001:db8::1]/auth");
  });

  it("refuses any wildcard for a hub on a single-label host", () => {
    wildcardRefused("https://*.example.net", "https://intranet/auth");
  });

  it("keeps exact addresses and the loopback addresses for a hub that may have no wildcard", () => {
    const local = validateConfig(
      base({ enabled: true, allowedClients: [APP, `http://localhost${P}`, `http://127.0.0.1${P}`] }, { publicUrl: "http://localhost:3001/auth", cookies: { devMode: true } }),
    );
    expect(local.hub.allowedClients).toHaveLength(3);
  });
});

describe("TST-0098: hub.enabled", () => {
  it("is false by default, with an empty list, and a config without a hub key validates as before", () => {
    const config = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [provider("github"), provider("acme")] });
    expect(config.hub).toEqual({ enabled: false, allowedClients: [] });
    expect(config.appId).toBe("https://app.example.com");
  });

  it("accepts hub mode with two providers, which the hub's sign-in page offers", () => {
    const config = validateConfig(base({ enabled: true }, { providers: [provider("github"), provider("acme")] }));
    expect(config.hub.enabled).toBe(true);
    expect(config.providers.map((entry) => entry.id)).toEqual(["github", "acme"]);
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

describe("one spelling per origin: a publicUrl whose host ends in a dot (review 12 section 10)", () => {
  it("is refused in hub mode, naming publicUrl and never its value", () => {
    const error = refusal(base({ enabled: true, allowedClients: [`https://*.example.com${P}`] }, { publicUrl: "https://auth.example.com./auth" }));
    expect(error.issues).toEqual([{ setting: "publicUrl", problem: expect.stringContaining("must not have a host ending in a dot while hub.enabled is true") }]);
    expect(exposedText(error)).not.toContain("auth.example.com.");
  });

  it("stays accepted with hub mode off, as before", () => {
    expect(validateConfig(base({ enabled: false }, { publicUrl: "https://auth.example.com./auth" })).publicUrl).toBe("https://auth.example.com./auth");
  });
});

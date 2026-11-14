// The passkeys settings (ARC-0073): passkeys.enabled defaults to false and passkeys.rpId to publicUrl's host name; a
// given rpId must equal that host name or be a parent domain of it, else start-up is refused naming passkeys.rpId and
// never the value. With nothing set, a config is the one an existing deployment had, plus the two settings' defaults.

import { describe, expect, it } from "vitest";
import { ConfigError, SETTINGS, validateConfig } from "../../src/config/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function config(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { publicUrl: "https://auth.example.com/auth", providers: [github()], ...extra };
}

function refusal(input: unknown): ConfigError {
  try {
    validateConfig(input);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("expected the configuration to be refused");
}

describe("passkeys settings", () => {
  it("are rows of the definition table, so the generated reference lists them", () => {
    const names = SETTINGS.map((setting) => setting.name);
    expect(names).toContain("passkeys.enabled");
    expect(names).toContain("passkeys.rpId");
  });

  it("default to off, with rpId the host name of publicUrl", () => {
    expect(validateConfig(config()).passkeys).toEqual({ enabled: false, rpId: "auth.example.com" });
    expect(validateConfig(config({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } })).passkeys.rpId).toBe("localhost");
  });

  it("accept the host name itself and a parent domain of it", () => {
    expect(validateConfig(config({ passkeys: { enabled: true } })).passkeys).toEqual({ enabled: true, rpId: "auth.example.com" });
    expect(validateConfig(config({ passkeys: { enabled: true, rpId: "auth.example.com" } })).passkeys.rpId).toBe("auth.example.com");
    expect(validateConfig(config({ passkeys: { enabled: true, rpId: "example.com" } })).passkeys.rpId).toBe("example.com");
  });

  const SENTINEL = "zq-sentinel";
  const refused: [string, unknown][] = [
    ["another site", `${SENTINEL}.example.org`],
    ["a name that only ends with the host's letters", `${SENTINEL}example.com`],
    ["a child of the host", `${SENTINEL}.auth.example.com`],
    ["a bare top-level name", "com"],
    ["upper-case letters", "Example.COM"],
    ["a URL", `https://${SENTINEL}.example.com`],
    ["an empty string", ""],
    ["a number", 42],
  ];
  it.each(refused)("refuse %s, naming passkeys.rpId and never the value", (_case, rpId) => {
    const error = refusal(config({ passkeys: { enabled: true, rpId } }));
    expect(error.issues.map((issue) => issue.setting)).toEqual(["passkeys.rpId"]);
    expect([error.message, JSON.stringify(error.issues)].join("\n")).not.toContain(SENTINEL);
  });

  it("refuse a parent domain of an IP address host", () => {
    const error = refusal(config({ publicUrl: "http://127.0.0.1:3000/auth", cookies: { devMode: true }, passkeys: { rpId: "0.0.1" } }));
    expect(error.issues.map((issue) => issue.setting)).toEqual(["passkeys.rpId"]);
  });

  it("check a given rpId while passkeys are off, so turning them on later cannot fail", () => {
    expect(refusal(config({ passkeys: { rpId: "example.org" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.rpId"]);
  });

  it("refuse an enabled flag that is not a boolean and an unknown member", () => {
    expect(refusal(config({ passkeys: { enabled: "yes" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.enabled"]);
    expect(refusal(config({ passkeys: { origin: "x" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.origin"]);
  });
});

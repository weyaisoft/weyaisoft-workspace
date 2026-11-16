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
    expect(names).toContain("passkeys.signUp");
  });

  it("default to off, with rpId the host name of publicUrl", () => {
    expect(validateConfig(config()).passkeys).toEqual({ enabled: false, signUp: false, rpId: "auth.example.com" });
    expect(validateConfig(config({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } })).passkeys.rpId).toBe("localhost");
  });

  it("accept the host name itself and a parent domain of it", () => {
    expect(validateConfig(config({ passkeys: { enabled: true } })).passkeys).toEqual({ enabled: true, signUp: false, rpId: "auth.example.com" });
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

  // TST-0200: passkeys.signUp needs passkeys.enabled, emailAuth.signUp, email.sender and one email method (ARC-0125).
  describe("passkeys.signUp", () => {
    const sender = (): Promise<void> => Promise.resolve();
    const on = (emailAuth: Record<string, boolean> = { code: true }, extra: Record<string, unknown> = {}) =>
      config({ passkeys: { enabled: true, signUp: true }, email: { sender }, emailAuth: { signUp: true, ...emailAuth }, ...extra });
    const problems = (input: unknown) => refusal(input).issues.filter((issue) => issue.setting === "passkeys.signUp").map((issue) => issue.problem);

    it("is accepted with each of emailAuth.code, emailAuth.link and emailAuth.password alone", () => {
      expect(validateConfig(on({ code: true })).passkeys.signUp).toBe(true);
      expect(validateConfig(on({ link: true })).passkeys.signUp).toBe(true);
      expect(validateConfig(on({ password: true })).passkeys.signUp).toBe(true);
    });

    it("is refused, naming it, with each of the four conditions missing in turn", () => {
      expect(problems(on({ code: true }, { passkeys: { enabled: false, signUp: true } }))).toEqual(["needs passkeys.enabled set to true"]);
      expect(problems(on({ code: true, signUp: false }))).toEqual(["needs emailAuth.signUp set to true"]);
      const noSender = refusal(config({ passkeys: { enabled: true, signUp: true }, emailAuth: { signUp: true, code: true } }));
      expect(noSender.issues.filter((issue) => issue.setting === "passkeys.signUp").map((issue) => issue.problem)).toEqual(["needs email.sender, the function that sends the email"]);
      expect(problems(on({}))).toEqual([
        "needs at least one of emailAuth.code, emailAuth.link and emailAuth.password set to true, so a person who signs up with a passkey has a way back by email",
      ]);
    });

    it("turning every email method off while it is on is refused", () => {
      expect(problems(on({ code: false, link: false, password: false })).length).toBe(1);
    });

    it("refuses a value that is not a boolean", () => {
      expect(refusal(config({ passkeys: { enabled: true, signUp: "yes" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.signUp"]);
    });
  });

  it("refuse an enabled flag that is not a boolean and an unknown member", () => {
    expect(refusal(config({ passkeys: { enabled: "yes" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.enabled"]);
    expect(refusal(config({ passkeys: { origin: "x" } })).issues.map((issue) => issue.setting)).toEqual(["passkeys.origin"]);
  });
});

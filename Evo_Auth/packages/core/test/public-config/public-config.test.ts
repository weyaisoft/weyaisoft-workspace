// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0018 IMP-0018 TST-0017
// TST-0017, the builder's half: publicConfig(config) gives the browser exactly thirteen fields from a validated config,
// frozen at every level, derived through the cookie module's own name rules, and refuses anything validateConfig did
// not return. The React package's half (core's type and output against React's own check) is in its test folder.

import { describe, expect, it } from "vitest";

import { type AuthConfig, validateConfig } from "../../src/config/index.js";
import * as root from "../../src/index.js";
import { publicConfig } from "../../src/public-config/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

function make(extra: Record<string, unknown> = {}): AuthConfig {
  return validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()], ...extra });
}

const TEN = ["afterSignOutUrl", "appName", "basePath", "emailAuth", "emailDelivery", "loopGuardParam", "organizations", "passkeySignUp", "passkeys", "providers", "signInUrl", "uatCookieName", "usernames"];

describe("publicConfig", () => {
  it("is a root export of the package", () => {
    expect(root.publicConfig).toBe(publicConfig);
  });

  it("gives the thirteen fields for a default config", () => {
    expect(publicConfig(make())).toEqual({
      basePath: "/auth",
      signInUrl: "/sign-in",
      afterSignOutUrl: "/",
      uatCookieName: "__Host-evo_uat",
      loopGuardParam: "evo_hs",
      providers: [{ id: "github", label: "GitHub" }],
      passkeys: false,
      passkeySignUp: false,
      organizations: { enabled: false, roles: [] },
      emailAuth: { password: false, code: false, link: false, signUp: false },
      usernames: false,
      emailDelivery: false,
      appName: null,
    });
  });

  it("carries usernames as usernames.enabled gives it, always present, and never the reserved list (ARC-0134, TST-0211)", () => {
    const sender = (): Promise<void> => Promise.resolve();
    const on = publicConfig(make({ email: { sender }, emailAuth: { password: true }, usernames: { enabled: true, reserved: ["fernhill"] } }));
    expect(on.usernames).toBe(true);
    expect(JSON.stringify(on)).not.toContain("fernhill");
    expect(publicConfig(make()).usernames).toBe(false);
  });

  it("carries password { minLength, breachCheck } with the configured values while passwords are on, and leaves the key out while they are off (review 15 section 5)", () => {
    const sender = (): Promise<void> => Promise.resolve();
    const on = (password?: Record<string, unknown>) => make({ email: { sender }, emailAuth: { password: true }, ...(password ? { password } : {}) });
    expect(publicConfig(on()).password).toEqual({ minLength: 15, breachCheck: true });
    const custom = publicConfig(on({ minLength: 10, breachCheck: false }));
    expect(custom.password).toEqual({ minLength: 10, breachCheck: false });
    expect(Object.isFrozen(custom.password)).toBe(true);
    expect(Object.keys(custom).sort()).toEqual([...TEN, "password"].sort());
    // Off: the key is absent, not undefined, whatever the password block holds.
    const off = publicConfig(make({ password: { minLength: 10, breachCheck: false } }));
    expect("password" in off).toBe(false);
    expect(Object.keys(off).sort()).toEqual(TEN);
  });

  it("carries secondFactor { enabled, required } while it is on, and leaves the key out while it is off (ARC-0111)", () => {
    const on = publicConfig(make({ secondFactor: { enabled: true } }));
    expect(on.secondFactor).toEqual({ enabled: true, required: false });
    expect(Object.isFrozen(on.secondFactor)).toBe(true);
    expect(Object.keys(on).sort()).toEqual([...TEN, "secondFactor"].sort());
    expect(publicConfig(make({ secondFactor: { enabled: true, required: true } })).secondFactor).toEqual({ enabled: true, required: true });
    const off = publicConfig(make({}));
    expect("secondFactor" in off).toBe(false);
    expect(Object.keys(off).sort()).toEqual(TEN);
  });

  it("carries appName as the config gives it, and null while it is unset", () => {
    expect(publicConfig(make({ appName: "Fernhill" })).appName).toBe("Fernhill");
    expect(publicConfig(make({ appName: "Fernhill" })).signInUrl).toBe("/sign-in");
    expect(publicConfig(make()).appName).toBeNull();
  });

  it("says whether organisations are on and names each role by key and label, with no permission (ARC-0090)", () => {
    const roles = {
      admin: { label: "Admin", permissions: ["org:profile:manage", "org:memberships:read", "org:memberships:manage"] },
      billing: { label: "Billing", permissions: ["invoices:read"] },
    };
    const result = publicConfig(make({ organizations: { enabled: true, invitationUrl: "https://app.example.com/invite", roles, creatorRole: "admin" } }));
    expect(result.organizations).toEqual({ enabled: true, roles: [{ key: "admin", label: "Admin" }, { key: "billing", label: "Billing" }] });
    expect(Object.isFrozen(result.organizations)).toBe(true);
    expect(Object.isFrozen(result.organizations.roles)).toBe(true);
    for (const entry of result.organizations.roles) expect(Object.isFrozen(entry)).toBe(true);
    const text = JSON.stringify(result);
    for (const absent of ["permissions", "invoices", "org:", "creatorRole", "creation", "invite"]) expect(text, absent).not.toContain(absent);
  });

  it("sends no role while organisations are off, whatever the roles setting holds", () => {
    const result = publicConfig(make({ organizations: { roles: { owner: { label: "Owner", permissions: ["org:memberships:manage"] } }, creatorRole: "owner" } }));
    expect(result.organizations).toEqual({ enabled: false, roles: [] });
  });

  it("says whether passkeys are on, and nothing of the relying party id (ARC-0073)", () => {
    const result = publicConfig(make({ passkeys: { enabled: true, rpId: "example.com" } }));
    expect(result.passkeys).toBe(true);
    expect(JSON.stringify(result)).not.toContain("example.com");
  });

  it("carries passkeySignUp, true while passkeys.signUp is on and false otherwise (ARC-0125)", () => {
    const sender = (): Promise<void> => Promise.resolve();
    const on = make({ passkeys: { enabled: true, signUp: true }, email: { sender }, emailAuth: { signUp: true, code: true } });
    expect(publicConfig(on).passkeySignUp).toBe(true);
    expect(publicConfig(make({ passkeys: { enabled: true } })).passkeySignUp).toBe(false);
  });

  it("follows a custom cookie prefix in both derived names", () => {
    const result = publicConfig(make({ cookies: { prefix: "acme" } }));
    expect(result.uatCookieName).toBe("__Host-acme_uat");
    expect(result.loopGuardParam).toBe("acme_hs");
  });

  it("follows the development cookie mode: no __Host- prefix on the uat name", () => {
    const result = publicConfig(make({ publicUrl: "http://localhost:3000/auth", cookies: { devMode: true } }));
    expect(result.uatCookieName).toBe("evo_uat");
    expect(result.loopGuardParam).toBe("evo_hs");
  });

  it("follows a custom base path, sign-in and sign-out target", () => {
    const result = publicConfig(
      make({ publicUrl: "https://app.example.com/api/auth", basePath: "/api/auth", signInUrl: "/login", afterSignOutUrl: "/bye" }),
    );
    expect(result.basePath).toBe("/api/auth");
    expect(result.signInUrl).toBe("/login");
    expect(result.afterSignOutUrl).toBe("/bye");
  });

  it("keeps an absolute sign-in target the config allows", () => {
    const result = publicConfig(
      make({ allowedRedirectOrigins: ["https://app.example.com", "https://id.example.com"], signInUrl: "https://id.example.com/sign-in" }),
    );
    expect(result.signInUrl).toBe("https://id.example.com/sign-in");
  });

  it("has exactly ten keys, and exactly id and label on each provider", () => {
    const result = publicConfig(make({ providers: [github(), { ...github(), id: "gitlab", label: "GitLab" }] }));
    expect(Object.keys(result).sort()).toEqual(TEN);
    for (const entry of result.providers) expect(Object.keys(entry).sort()).toEqual(["id", "label"]);
  });

  it("lists the providers in the config's order", () => {
    const result = publicConfig(make({ providers: [{ ...github(), id: "gitlab", label: "GitLab" }, github()] }));
    expect(result.providers).toEqual([
      { id: "gitlab", label: "GitLab" },
      { id: "github", label: "GitHub" },
    ]);
  });

  it("is frozen at each level", () => {
    const result = publicConfig(make());
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.providers)).toBe(true);
    for (const entry of result.providers) expect(Object.isFrozen(entry)).toBe(true);
    expect(() => {
      (result as unknown as Record<string, unknown>)["basePath"] = "/other";
    }).toThrow(TypeError);
    expect(() => (result.providers as unknown as unknown[]).push({})).toThrow(TypeError);
  });

  it("shares nothing mutable with the config and returns a new object each call", () => {
    const config = make();
    const first = publicConfig(config);
    expect(publicConfig(config)).not.toBe(first);
    expect(first.providers).not.toBe(config.providers);
    expect(first.providers[0]).not.toBe(config.providers[0]);
  });

  it("holds no secret name, publicUrl, origin list or function once serialised", () => {
    const config = make({
      allowedOrigins: ["https://zq-origin.example"],
      allowedRedirectOrigins: ["https://app.example.com", "https://zq-redirect.example"],
      afterSignInUrl: "/zq-after-sign-in",
      appId: "zq-app-id",
    });
    const result = publicConfig(config);
    const text = JSON.stringify(result);
    for (const absent of [
      "EVO_AUTH",
      "ecret",
      "publicUrl",
      "allowedOrigins",
      "allowedRedirectOrigins",
      "afterSignInUrl",
      "app.example.com",
      "zq-origin",
      "zq-redirect",
      "zq-after-sign-in",
      "zq-app-id",
      "oauth2",
      "kind",
      "devMode",
      "prefix",
    ]) {
      expect(text, absent).not.toContain(absent);
    }
    const seen: unknown[] = [];
    (function walk(value: unknown): void {
      seen.push(typeof value);
      if (value !== null && typeof value === "object") for (const item of Object.values(value)) walk(item);
    })(result);
    expect(seen).not.toContain("function");
  });

  describe("refuses anything validateConfig did not return, with the shared message", () => {
    const MESSAGE = "publicConfig: config must be the object validateConfig returned";

    it("refuses an unvalidated config", () => {
      const raw = { publicUrl: "https://app.example.com/auth", providers: [github()] };
      expect(() => publicConfig(raw as unknown as AuthConfig)).toThrow(new TypeError(MESSAGE));
    });

    it("refuses a copy of a validated config", () => {
      const config = make();
      expect(() => publicConfig({ ...config })).toThrow(new TypeError(MESSAGE));
      expect(() => publicConfig(structuredClone({ ...config, providers: [] }))).toThrow(new TypeError(MESSAGE));
    });

    it("refuses a look-alike: a proxy of a validated config, and values that are not objects", () => {
      const config = make();
      expect(() => publicConfig(new Proxy(config, {}))).toThrow(new TypeError(MESSAGE));
      for (const value of [null, undefined, "config", 7, []]) {
        expect(() => publicConfig(value as unknown as AuthConfig)).toThrow(new TypeError(MESSAGE));
      }
    });

    it("words the refusal as core's other functions that take a validated config do", async () => {
      const { createGetAuth } = await import("../../src/server/index.js");
      const raw = {} as unknown as AuthConfig;
      let other = "";
      try {
        createGetAuth(raw, undefined as never);
      } catch (error) {
        other = (error as Error).message;
      }
      expect(other.split(": ").slice(1).join(": ")).toBe(MESSAGE.split(": ").slice(1).join(": "));
    });
  });
});

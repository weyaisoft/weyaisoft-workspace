// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 TST-0051
// TST-0051, the validated-config check (ARC-0004): isValidatedConfig is true only for an object validateConfig or
// checkConfig returned. Copies and look-alikes are other objects, so none passes, and the check reads no member.
import { describe, expect, it } from "vitest";
import { type AuthConfig, checkConfig, isValidatedConfig, validateConfig } from "../../src/config/index.js";

const input = { publicUrl: "https://app.example.com/auth", providers: [] };

function checked(): AuthConfig {
  const result = checkConfig(input);
  if (!result.ok) throw new Error("the test input must be valid");
  return result.config;
}

describe("isValidatedConfig", () => {
  it("is true for what validateConfig returned", () => {
    expect(isValidatedConfig(validateConfig(input))).toBe(true);
  });

  it("is true for what checkConfig returned", () => {
    expect(isValidatedConfig(checked())).toBe(true);
  });

  it("is true for every result, each a new object", () => {
    const first = validateConfig(input);
    const second = validateConfig(input);
    expect(first).not.toBe(second);
    expect(isValidatedConfig(first)).toBe(true);
    expect(isValidatedConfig(second)).toBe(true);
  });

  it("is false for a hand-built object with the same members", () => {
    const config = validateConfig(input);
    const handBuilt = {
      publicUrl: config.publicUrl,
      basePath: config.basePath,
      appId: config.appId,
      cookies: { prefix: "evo", devMode: "false" },
      allowedOrigins: [...config.allowedOrigins],
      allowedRedirectOrigins: [...config.allowedRedirectOrigins],
      afterSignInUrl: config.afterSignInUrl,
      afterSignOutUrl: config.afterSignOutUrl,
      signInUrl: config.signInUrl,
      session: { ...config.session },
      accessToken: { ...config.accessToken },
      clockSkewSeconds: config.clockSkewSeconds,
      refresh: { ...config.refresh },
      reverification: { ...config.reverification },
      rateLimits: { ...config.rateLimits },
      authEvents: { ...config.authEvents },
      providers: [],
    };
    expect(isValidatedConfig(handBuilt)).toBe(false);
  });

  it("is false for a spread copy", () => {
    expect(isValidatedConfig({ ...validateConfig(input) })).toBe(false);
  });

  it("is false for a JSON copy", () => {
    expect(isValidatedConfig(JSON.parse(JSON.stringify(validateConfig(input))))).toBe(false);
  });

  it("is false for a frozen copy", () => {
    expect(isValidatedConfig(Object.freeze({ ...checked() }))).toBe(false);
  });

  it("is false for a Proxy around a validated config, and runs none of its traps", () => {
    const touched: string[] = [];
    const proxy = new Proxy(validateConfig(input), {
      get: (target, key) => {
        touched.push(`get ${String(key)}`);
        return Reflect.get(target, key);
      },
      has: (target, key) => {
        touched.push(`has ${String(key)}`);
        return Reflect.has(target, key);
      },
      getPrototypeOf: (target) => {
        touched.push("getPrototypeOf");
        return Reflect.getPrototypeOf(target);
      },
      ownKeys: (target) => {
        touched.push("ownKeys");
        return Reflect.ownKeys(target);
      },
      getOwnPropertyDescriptor: (target, key) => {
        touched.push(`descriptor ${String(key)}`);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    expect(isValidatedConfig(proxy)).toBe(false);
    expect(touched).toEqual([]);
  });

  it("is false for an object whose prototype is a validated config", () => {
    expect(isValidatedConfig(Object.create(validateConfig(input)))).toBe(false);
  });

  it("is false for values that are not objects", () => {
    for (const value of [undefined, null, "config", 1, true, Symbol("config"), () => undefined]) {
      expect(isValidatedConfig(value)).toBe(false);
    }
  });

  it("is false for a nested group of a validated config", () => {
    expect(isValidatedConfig(validateConfig(input).cookies)).toBe(false);
  });

  it("does not change what checkConfig reports for a refused input", () => {
    const result = checkConfig({ providers: [] });
    expect(result.ok).toBe(false);
    expect(isValidatedConfig(result)).toBe(false);
  });
});

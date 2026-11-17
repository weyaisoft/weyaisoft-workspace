// TST-0254, the config's half (review 21 Q4): validateConfig refuses devConsoleSender() unless cookies.devMode is on,
// naming email.sender and never a value, and accepts it with devMode on; another sender function is not affected.

import { describe, expect, it } from "vitest";

import { ConfigError, validateConfig } from "../../src/config/index.js";
import { devConsoleSender } from "../../src/email/index.js";

const LOCAL = { publicUrl: "http://localhost:3000/auth", cookies: { devMode: true }, providers: [] } as const;
const DEPLOYED = { publicUrl: "https://app.example.com/auth", providers: [] } as const;

function issuesOf(input: Record<string, unknown>): readonly { setting: string; problem: string }[] {
  try {
    validateConfig(input as never);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  return [];
}

describe("validateConfig and devConsoleSender", () => {
  it("accepts it with cookies.devMode on", () => {
    const input = { ...LOCAL, emailAuth: { password: true, signUp: true }, email: { sender: devConsoleSender() } };
    expect(issuesOf(input)).toEqual([]);
    expect(validateConfig(input).cookies.devMode).toBe(true);
  });

  it("refuses it without cookies.devMode, naming email.sender", () => {
    const issues = issuesOf({ ...DEPLOYED, emailAuth: { password: true }, email: { sender: devConsoleSender() } });
    expect(issues).toContainEqual({ setting: "email.sender", problem: "is devConsoleSender(), which is for local development only and needs cookies.devMode" });
  });

  it("refuses it with cookies.devMode set to false", () => {
    const issues = issuesOf({ ...DEPLOYED, cookies: { devMode: false }, email: { sender: devConsoleSender() } });
    expect(issues.map((issue) => issue.setting)).toContain("email.sender");
  });

  it("leaves any other sender function alone without devMode", () => {
    expect(issuesOf({ ...DEPLOYED, emailAuth: { password: true }, email: { sender: async () => undefined } })).toEqual([]);
  });
});

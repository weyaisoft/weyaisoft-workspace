// TST-0193, the provider's half (ARC-0123, REQ-0188): checkPublicConfig reads publicConfig.secondFactor as core sends it,
// present only while two-step sign-in is on, and refuses a malformed one by name.
// @vitest-environment node

import { github, publicConfig, validateConfig } from "@evo-auth/core";
import { describe, expect, it } from "vitest";

import { checkPublicConfig } from "../../src/provider/config.js";
import { CONFIG } from "./fakes.js";

describe("publicConfig.secondFactor", () => {
  it("is absent while off, and carried through as { enabled, required } while on", () => {
    expect("secondFactor" in checkPublicConfig(CONFIG)).toBe(false);
    expect(checkPublicConfig({ ...CONFIG, secondFactor: { enabled: true, required: false } }).secondFactor).toEqual({ enabled: true, required: false });
    expect(checkPublicConfig({ ...CONFIG, secondFactor: { enabled: true, required: true, later: 1 } }).secondFactor).toEqual({ enabled: true, required: true });
    expect("secondFactor" in checkPublicConfig({ ...CONFIG, secondFactor: { enabled: false, required: false } })).toBe(false);
  });

  it("refuses a malformed member by name", () => {
    expect(() => checkPublicConfig({ ...CONFIG, secondFactor: true })).toThrow(/publicConfig\.secondFactor/);
    expect(() => checkPublicConfig({ ...CONFIG, secondFactor: { enabled: "yes", required: false } })).toThrow(/publicConfig\.secondFactor\.enabled/);
    expect(() => checkPublicConfig({ ...CONFIG, secondFactor: { enabled: true } })).toThrow(/publicConfig\.secondFactor\.required/);
    expect(() => checkPublicConfig({ ...CONFIG, secondFactor: { enabled: false, required: true } })).toThrow(/publicConfig\.secondFactor\.required/);
  });

  it("matches what core's publicConfig sends, on and off", () => {
    const base = { publicUrl: "https://app.example.com/auth", providers: [github()] };
    expect("secondFactor" in checkPublicConfig(publicConfig(validateConfig(base)))).toBe(false);
    for (const required of [false, true]) {
      const given = publicConfig(validateConfig({ ...base, secondFactor: { enabled: true, required } }));
      expect(checkPublicConfig(given)).toEqual(given);
      expect(checkPublicConfig(given).secondFactor).toEqual({ enabled: true, required });
    }
  });
});

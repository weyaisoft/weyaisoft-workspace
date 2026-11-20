// Every pattern in the core's rules.json carries examples it must catch and must not catch; this runs them all, so a
// changed pattern shows at once what it breaks (docs/design/core-config.md, "Testing it").
import { describe, expect, it } from "vitest";
import { compile, CORE_CONFIG, readJson, type Pattern } from "../src/config.js";
import { join } from "node:path";

const rules = readJson(join(CORE_CONFIG, "rules.json")) as unknown as { patterns: Record<string, Pattern> };

describe("every core pattern keeps to its examples", () => {
  for (const [name, pattern] of Object.entries(rules.patterns)) {
    it(name, () => {
      expect(pattern.must_match.length, `${name} has no must_match examples`).toBeGreaterThan(0);
      expect(pattern.must_not_match.length, `${name} has no must_not_match examples`).toBeGreaterThan(0);
      for (const text of pattern.must_match) expect(compile(pattern).test(text), `${name} must match: ${text}`).toBe(true);
      for (const text of pattern.must_not_match) expect(compile(pattern).test(text), `${name} must not match: ${text}`).toBe(false);
    });
  }
});

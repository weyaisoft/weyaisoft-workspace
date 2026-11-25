// Every pattern and list in the core's rules.json carries examples it must catch and must not catch; this runs them
// all, so a changed pattern shows at once what it breaks (docs/design/core-config.md, "Testing it"). `sieve test` runs
// the same check over every layer.
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { runExamples } from "../src/examples.js";

const config = loadConfig("/nonexistent-project", { SIEVE_HOME: "/nonexistent-home" });
const results = runExamples(config);

describe("every core pattern and list keeps to its examples", () => {
  it("checks every pattern and list in rules.json", () => {
    expect(results.filter((r) => r.kind === "pattern").length).toBe(Object.keys(config.rules.patterns).length);
    expect(results.filter((r) => r.kind === "list").length).toBe(Object.keys(config.rules.lists).length);
  });
  for (const result of results) {
    it(`${result.kind} ${result.name}`, () => expect(result.failures).toEqual([]));
  }
});

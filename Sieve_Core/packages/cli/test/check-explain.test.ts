// `sieve check` validates every file in every layer before anything runs; `sieve explain` shows the final values and
// where each came from, and what a layer removed (docs/design/core-config.md, "Three layers" and "Testing it").
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/sieve.js";

let project: string;
let env: NodeJS.ProcessEnv;

function sieve(...args: string[]): { code: number; out: string } {
  const lines: string[] = [];
  const code = run([...args, "--project", project], env, (line) => lines.push(line));
  return { code, out: lines.join("\n") };
}

function layerFile(layer: "repo" | "user", name: string, value: object | string): void {
  const dir = layer === "repo" ? join(project, ".sieve", "config") : join(project, "home", "config");
  mkdirSync(join(dir, "instructions"), { recursive: true });
  writeFileSync(join(dir, name), typeof value === "string" ? value : JSON.stringify(value));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-check-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve check", () => {
  it("passes on the core as shipped", () => {
    const { code, out } = sieve("check");
    expect(code).toBe(0);
    expect(out).toContain("every file is valid");
  });

  it("fails on a setting of the wrong type, naming it, the type wanted and the layer", () => {
    layerFile("repo", "settings.json", { readback: { enabled: "yes" } });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain("settings.readback.enabled (repo): should be a boolean, not a string");
  });

  it("fails on a setting Sieve doesn't know, such as a misspelt one that would silently do nothing", () => {
    layerFile("user", "settings.json", { readbak: { enabled: false } });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain("settings.readbak (user): not a setting Sieve knows");
  });

  it("fails on a file that isn't valid JSON, naming the file", () => {
    layerFile("user", "rules.json", "{ nope");
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toMatch(/rules\.json is not valid JSON/);
  });

  it("fails on a rule naming a pattern or a moment that doesn't exist", () => {
    layerFile("repo", "rules.json", { rules: [{ id: "mine", what: "x", source: "me", moments: ["at_lunch"], needs_user_rule: true, patterns: ["mine.missing"], lists: [] }] });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain('rule mine: names a pattern "mine.missing" that isn\'t in rules.json');
    expect(out).toContain('rule mine: names a moment "at_lunch"');
  });

  it("fails on a pattern that isn't a valid regular expression", () => {
    layerFile("repo", "rules.json", { patterns: { "mine.bad": { what: "x", regex: "(", flags: "", must_match: ["a"], must_not_match: ["b"] } } });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain("pattern mine.bad (repo): not a valid regular expression");
  });

  it("fails on a bucket without its instructions file, or with an unknown moment or source", () => {
    layerFile("repo", "buckets.json", { buckets: { risks: { number: 11, name: "Risks", contains: "x", instructions: "bucket-risks", brief: "Open risks", moments: ["someday"], statuses: [], sources: ["gossip"] } } });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain('bucket risks (repo): instructions "bucket-risks" not found in any layer');
    expect(out).toContain('bucket risks (repo): names a moment "someday"');
    expect(out).toContain('bucket risks (repo): names a source "gossip"');
  });

  it("fails on hooks.json naming a part Sieve doesn't have", () => {
    layerFile("repo", "hooks.json", { parts: { Stop: ["nosuchpart"] } });
    const { code, out } = sieve("check");
    expect(code).toBe(1);
    expect(out).toContain("nosuchpart");
  });

  it("warns, without failing, when a layer's list drops items the core had", () => {
    layerFile("repo", "rules.json", { lists: { "readback.read_only": { programs: ["ls", "cat"] } } });
    const { code, out } = sieve("check");
    expect(code).toBe(0);
    expect(out).toContain("rules.lists.readback.read_only.programs (repo): removes head, tail");
  });

  // The known-faults gate (owner, 2026-11-23, the fix plan's read-back item 4).
  it("prints how many tests are still marked as known failures, and names each, where the repo names their paths", () => {
    mkdirSync(join(project, "test", "faults"), { recursive: true });
    writeFileSync(
      join(project, "test", "faults", "a.test.ts"),
      'const fails = process.env.RAW ? it : it.fails;\nit.fails("S73: one", () => {});\nfails("B4, B5: two", () => {});\nit("S1: fixed", () => {});\n',
    );
    expect(sieve("check").out).not.toContain("Known faults");
    layerFile("repo", "settings.json", { known_faults: { paths: ["test/faults"] } });
    const { code, out } = sieve("check");
    expect(code).toBe(0);
    expect(out).toContain("- Known faults: 2 tests are still marked as a known failure (in test/faults): S73 (test/faults/a.test.ts:2); B4, B5 (test/faults/a.test.ts:3).");
    expect(sieve("check", "--records").out).toContain("Known faults: 2 tests are still marked as a known failure");
    writeFileSync(join(project, "test", "faults", "a.test.ts"), 'it("S73: one", () => {});\n');
    expect(sieve("check").out).toContain("- Known faults: no test is marked as a known failure (in test/faults).");
  });
});

describe("sieve explain", () => {
  it("shows each value a layer changed, with the layer, and says the rest is the core's", () => {
    layerFile("repo", "settings.json", { readback: { impact: false } });
    const { code, out } = sieve("explain");
    expect(code).toBe(0);
    expect(out).toContain("settings.readback.impact = false (repo)");
    expect(out).not.toContain("settings.readback.enabled");
    expect(out).toContain("Everything else is the core's");
  });

  it("shows every value under a path, wherever it came from", () => {
    layerFile("user", "settings.json", { readback: { impact: false } });
    const { out } = sieve("explain", "settings");
    expect(out).toContain("settings.readback.enabled = true (core)");
    expect(out).toContain("settings.readback.impact = false (user)");
    expect(out).toContain('settings.state_dir = ".sieve/state" (core)');
  });

  it("shows what a layer removed from a list", () => {
    layerFile("repo", "rules.json", { lists: { "readback.read_only": { programs: ["ls", "cat"] } } });
    const { out } = sieve("explain");
    expect(out).toContain("rules.lists.readback.read_only.programs (repo): removes head, tail");
  });

  it("says so when no layer changed anything", () => {
    expect(sieve("explain").out).toContain("No layer changes the core");
  });
});

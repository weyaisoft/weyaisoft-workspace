// `sieve test` (docs/design/core-config.md, "Testing it"): every pattern and list, in every layer, keeps to its examples.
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

function repoRules(rules: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "rules.json"), JSON.stringify(rules));
}

function userRules(rules: object): void {
  mkdirSync(join(project, "home", "config"), { recursive: true });
  writeFileSync(join(project, "home", "config", "rules.json"), JSON.stringify(rules));
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve test", () => {
  it("passes on the core as shipped, and says how much it checked", () => {
    const { code, out } = sieve("test");
    expect(code).toBe(0);
    expect(out).toMatch(/\d+ patterns and \d+ lists?, every example passes/);
  });

  it("fails on a repo pattern that misses its own example, naming the pattern, the example and the layer", () => {
    repoRules({ patterns: { "mine.deploy": { what: "a deploy", regex: "\\bdeploy\\b", flags: "i", must_match: ["Deploying now"], must_not_match: ["redeploy plan"] } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("mine.deploy");
    expect(out).toContain("must match: Deploying now");
    expect(out).toContain("(repo)");
  });

  it("fails when a layer changes a core pattern so that the core's own examples break", () => {
    userRules({ patterns: { "readback.mark": { regex: "^Readback:" } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("readback.mark");
    expect(out).toContain("(user)");
  });

  it("fails on a pattern that isn't a valid regular expression", () => {
    repoRules({ patterns: { "mine.broken": { what: "x", regex: "(unclosed", flags: "", must_match: ["a"], must_not_match: ["b"] } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("mine.broken");
    expect(out).toContain("not a valid regular expression");
  });

  it("fails on a pattern without examples both ways", () => {
    repoRules({ patterns: { "mine.bare": { what: "x", regex: "x", flags: "", must_match: ["x"], must_not_match: [] } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("mine.bare");
    expect(out).toContain("no must_not_match examples");
  });

  it("fails when a layer widens a list so that one of its examples breaks", () => {
    repoRules({ lists: { "readback.read_only": { programs: ["ls", "cat", "rm"] } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("readback.read_only");
    expect(out).toContain("must hold: rm -rf dist");
  });

  it("fails on a list Sieve has no check for", () => {
    repoRules({ lists: { "mine.list": { what: "x", must_pass: ["a"], must_hold: ["b"] } } });
    const { code, out } = sieve("test");
    expect(code).toBe(1);
    expect(out).toContain("mine.list");
    expect(out).toContain("no check for this list");
  });
});

describe("the command line", () => {
  it("shows how to use it for an unknown command (after asking the switched-on extensions, so it answers later)", async () => {
    const lines: string[] = [];
    const code = await run(["frobnicate", "--project", project], env, (line) => lines.push(line));
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("sieve test");
  });
});

describe("sieve install", () => {
  it("writes the project's hooks, then reports them up to date", () => {
    const first = sieve("install");
    expect(first.code).toBe(0);
    expect(first.out).toContain("wrote");
    expect(first.out).toContain("UserPromptSubmit, PreToolUse");
    const second = sieve("install");
    expect(second.out).toContain("already up to date");
  });

  it("writes nothing and fails when hooks.json names an unknown part", () => {
    mkdirSync(join(project, ".sieve", "config"), { recursive: true });
    writeFileSync(join(project, ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { Stop: ["nosuchpart"] } }));
    const { code, out } = sieve("install");
    expect(code).toBe(1);
    expect(out).toContain("nothing written");
    expect(out).toContain("nosuchpart");
  });
});

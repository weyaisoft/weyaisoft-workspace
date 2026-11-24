// `sieve rules`: the Rules bucket as Sieve reads it, by file, so the owner can see what it takes their rules to be.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { run } from "../src/sieve.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sieve-cli-rules-"));
  mkdirSync(join(root, "home", ".claude"), { recursive: true });
  mkdirSync(join(root, "repo"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("lists every rule by file, with its line and section, and counts them", async () => {
  writeFileSync(join(root, "home", ".claude", "CLAUDE.md"), "- No force-push.\n");
  writeFileSync(join(root, "repo", "CLAUDE.md"), "# Repo\n\n- Tests run fail-fast.\n");
  const lines: string[] = [];
  const env = { SIEVE_HOME: join(root, "sieve-home"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  const code = await run(["rules", "--project", join(root, "repo")], env, (l) => lines.push(l));
  const out = lines.join("\n");
  expect(code).toBe(0);
  expect(out).toContain(join(root, "home", ".claude", "CLAUDE.md"));
  // Each rule says what enforces it, or that nothing does (S35; the guards extension is off in this repo).
  expect(out).toContain("  1  No force-push. (not enforced)");
  expect(out).toContain("  3  [Repo] Tests run fail-fast. (not enforced)");
  expect(out).toContain("sieve rules: 2 lines in 2 files: 2 rules, 2 not enforced by any part of Sieve; 0 pointers or facts.");
});

it("names what enforces each rule, the kind of a pointer, and when a rule applies", async () => {
  writeFileSync(join(root, "repo", "CLAUDE.md"), "# Repo\n\n- No force-push.\n- See docs/release.md for the release steps.\n- Run the tests before a commit.\n- No secrets in code.\n");
  mkdirSync(join(root, "repo", ".sieve", "config"), { recursive: true });
  writeFileSync(join(root, "repo", ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } } }));
  const lines: string[] = [];
  const env = { SIEVE_HOME: join(root, "sieve-home"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  expect(await run(["rules", "--project", join(root, "repo")], env, (l) => lines.push(l))).toBe(0);
  const out = lines.join("\n");
  expect(out).toContain("No force-push. (enforced by guards_force_push)");
  expect(out).toContain("See docs/release.md for the release steps. (pointer)");
  expect(out).toContain("Run the tests before a commit. (applies before a commit; not enforced)");
  expect(out).toContain("No secrets in code. (enforced by no_secrets)");
  expect(out).toContain("4 lines in 1 file: 3 rules, 1 not enforced by any part of Sieve; 1 pointers or facts.");
});

it("sieve check lists the rules nothing enforces and the events no part runs at, without failing", async () => {
  writeFileSync(join(root, "repo", "CLAUDE.md"), "## Hard rules\n\n- Every child process starts hidden.\n- No secrets in code.\n");
  mkdirSync(join(root, "repo", ".sieve", "config"), { recursive: true });
  writeFileSync(join(root, "repo", ".sieve", "config", "hooks.json"), JSON.stringify({ parts: { SubagentStop: [] } }));
  const lines: string[] = [];
  const env = { SIEVE_HOME: join(root, "sieve-home"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  expect(await run(["check", "--project", join(root, "repo")], env, (l) => lines.push(l))).toBe(0);
  const out = lines.join("\n");
  expect(out).toContain("No part of Sieve runs at: SubagentStop");
  expect(out).toContain("1 rule in the rule files no part of Sieve enforces");
  expect(out).toContain("CLAUDE.md:3  Every child process starts hidden.");
  expect(out).not.toContain("No secrets in code.");
});

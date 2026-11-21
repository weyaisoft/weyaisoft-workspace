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
  expect(out).toContain("  1  No force-push.");
  expect(out).toContain("  3  [Repo] Tests run fail-fast.");
  expect(out).toContain("sieve rules: 2 rules in 2 files.");
});

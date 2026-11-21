// `sieve setup` on the command line: it finds what it can, then prints the questions left, one per block, for the
// agent to ask the owner one at a time; answers and skips are recorded with `sieve setup answer` / `sieve setup skip`.
// `sieve install` says when the model roles haven't been chosen yet (owner, 2026-11-21).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Probe } from "sieve-core";
import { run } from "../src/sieve.js";

let project: string;
let env: NodeJS.ProcessEnv;

async function sieve(probe: Probe | undefined, ...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await run([...args, "--project", project], env, (line) => lines.push(line), probe);
  return { code, out: lines.join("\n") };
}

const offline: Probe = {
  home: "",
  platform: "linux",
  run: () => "hostname=box\ncores=4\nram_kb=8388608",
  get: async () => null,
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-setup-"));
  env = { SIEVE_HOME: join(project, "home") };
  offline.home = join(project, "nohome");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve setup", () => {
  it("finds what it can, says what it couldn't, and prints the questions left with how to answer or skip", async () => {
    const { code, out } = await sieve(offline, "setup");
    expect(code).toBe(0);
    expect(out).toContain("sieve setup: wrote");
    expect(out).toContain("no cliproxy on this machine listed its models");
    expect(out).toContain("roles.judge.model");
    expect(out).toContain("sieve setup answer <path> <value>");
    expect(out).toContain("sieve setup skip <path>");
  });

  it("lists the questions without looking around again", async () => {
    const { code, out } = await sieve(undefined, "setup", "questions");
    expect(code).toBe(0);
    expect(out).toContain("roles.summarise.model");
  });

  it("records an answer, and refuses one sieve check would fail", async () => {
    expect((await sieve(undefined, "setup", "answer", "roles.judge.timeout_seconds", "5")).code).toBe(0);
    const bad = await sieve(undefined, "setup", "answer", "roles.judge.when_all_fail", "wait");
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("nothing recorded");
    expect(bad.out).toContain('when_all_fail "wait"');
  });

  it("records a skip, after which the question is gone", async () => {
    expect((await sieve(undefined, "setup", "skip", "roles.batch")).code).toBe(0);
    expect((await sieve(undefined, "setup", "questions")).out).not.toContain("roles.batch");
  });

  it("says when nothing is left to ask", async () => {
    for (const path of ["remotes", "subscriptions", "roles", "machines"]) await sieve(undefined, "setup", "skip", path);
    expect((await sieve(undefined, "setup", "questions")).out).toContain("nothing left to ask");
  });
});

describe("sieve install and the model roles", () => {
  it("says which roles have no model yet, so they are chosen with the owner at setup", async () => {
    const { code, out } = await sieve(undefined, "install");
    expect(code).toBe(0);
    expect(out).toContain("No model chosen yet for: default, judge, batch, summarise");
    expect(out).toContain("sieve setup");
  });
});

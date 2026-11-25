// A merge commit that only brings the base branch in (git's own automatic merge of its parents, nothing added) carries
// no work of its own, so it needs no record (found live 2026-11-24: `git merge --no-edit origin/main` in a pull
// request's worktree made such a commit, and merge_when_clean stopped the pull request over it). A merge whose result
// differs from git's automatic merge (conflicts resolved by hand, or an edit made in the merge) still needs its record.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { commitScope } from "../src/parts/records.js";

let project: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: project,
    encoding: "utf8",
    windowsHide: true,
  });
const put = (file: string, text: string) => writeFileSync(join(project, file), text);
const commit = (message: string) => (git("add", "-A"), git("commit", "-qm", message), git("rev-parse", "HEAD").trim());
const unrecorded = (sha: string) => {
  const env = { ...process.env, HOME: project, USERPROFILE: project };
  return commitScope(loadConfig(project, env), join(project, ".sieve", "state"), [sha], project).unrecorded.map((u) => u.commit);
};

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-merge-"));
  git("init", "-q", "-b", "main");
  put("a.txt", "one\ntwo\nthree\n");
  put("b.txt", "bee\n");
  commit("start");
  git("checkout", "-q", "-b", "work");
  put("a.txt", "one\ntwo\nthree\nfour\n");
  commit("work on a");
  git("checkout", "-q", "main");
  put("b.txt", "bee\nbuzz\n");
  commit("main moves on b");
  git("checkout", "-q", "work");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("merge commits and their records", () => {
  it("a merge that is git's automatic merge of its parents needs no record", () => {
    git("merge", "-q", "--no-edit", "main");
    expect(unrecorded(git("rev-parse", "HEAD").trim())).toEqual([]);
  });

  it("the same with a merge message of the agent's own, and with the parents the other way round", () => {
    git("merge", "-q", "-m", "bring main in", "main");
    expect(unrecorded(git("rev-parse", "HEAD").trim())).toEqual([]);
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "--no-edit", "work");
    expect(unrecorded(git("rev-parse", "HEAD").trim())).toEqual([]);
  });

  it("a merge with an edit of its own still needs its record", () => {
    git("merge", "-q", "--no-commit", "main");
    put("b.txt", "bee\nbuzz\nand more\n");
    const sha = commit("merge with an edit");
    expect(unrecorded(sha)).toEqual([sha]);
  });

  it("a merge whose conflict was resolved by hand still needs its record", () => {
    git("checkout", "-q", "main");
    put("a.txt", "one\ntwo\nTHREE\n");
    commit("main changes a");
    git("checkout", "-q", "work");
    try {
      git("merge", "-q", "--no-edit", "main");
    } catch {
      // the conflict is expected
    }
    put("a.txt", "one\ntwo\nTHREE\nfour\n");
    const sha = commit("resolve");
    expect(unrecorded(sha)).toEqual([sha]);
  });

  it("an ordinary commit with no record still needs one", () => {
    put("c.txt", "new\n");
    const sha = commit("by hand");
    expect(unrecorded(sha)).toEqual([sha]);
  });
});

// Capture and records integrity (docs/reference-faults.md, group 11): the cases around each fault test in
// reference-faults/code-links-2.test.ts that weren't the one that failed: other tools and wordings, the project at the
// repository's top as well as in a folder of it, worktrees, clones, sub-agents, and real hook processes at once.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLinks, removeLinks } from "../src/atlas/index.js";
import { loadMap, saveMap } from "../src/atlas/map.js";
import { expand } from "../src/atlas/lines.js";
import { loadConfig } from "../src/config.js";
import { otherCopies, register } from "../src/copies.js";
import { handle, type HookOutput } from "../src/hook.js";
import { cleanStore, readChanges, readLinks, storeSize, UNFINISHED_AFTER_MS, type Change } from "../src/parts/changes.js";
import { addCommitment, changesScope, checkRecords, commitScope, sessionScope } from "../src/parts/records.js";
import { stateRoot } from "../src/state.js";
import { run as cli } from "../../cli/src/sieve.js";

const HOOK_JS = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "hook.js");

/** One repository with Sieve set up: the project at its top (`top`) or in its folder proj/. */
interface Fixture {
  repo: string;
  project: string;
  env: NodeJS.ProcessEnv;
  transcript: string;
  root: string;
}

let fx: Fixture;
let made: string[] = [];

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", windowsHide: true });

async function fixture(top = false, ignore = "temp/\n"): Promise<Fixture> {
  const repo = mkdtempSync(join(tmpdir(), "sieve-integrity-"));
  made.push(repo);
  const project = top ? repo : join(repo, "proj");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { SessionStart: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["record", "changes"], PostToolUseFailure: ["record", "changes"], Stop: [], SessionEnd: [] },
      background: { SessionStart: ["atlas"] },
    }),
  );
  writeFileSync(join(project, ".sieve", "config", "settings.json"), "{}");
  // The repository's own ignore file: Sieve's state, the transcripts, the test's homes, and `ignore` in the project.
  const at = top ? "" : "proj/";
  writeFileSync(join(repo, ".gitignore"), `${at}.sieve/state/\n*.jsonl\nsieve-home/\nhome/\n${ignore.split("\n").filter(Boolean).map((l) => at + l).join("\n")}\n`);
  writeFileSync(join(project, "notes.txt"), "notes\n");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, "src", "a.ts"), "export function a(n: number): number {\n  return n + 1;\n}\n");
  gitIn(repo, "init", "-q", "-b", "main");
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "start");
  const transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  const env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX" };
  const f = { repo, project, env, transcript, root: join(project, ".sieve", "state") };
  await handle({ hook_event_name: "SessionStart", session_id: "A", cwd: project, transcript_path: transcript, source: "startup" }, env, undefined, { background: true });
  return f;
}

const base = (f: Fixture, extra: object = {}) => ({ session_id: "A", cwd: f.project, transcript_path: f.transcript, ...extra });
const pre = (f: Fixture, tool: string, id: string, input: object, extra: object = {}) =>
  handle({ hook_event_name: "PreToolUse", ...base(f, extra), tool_name: tool, tool_use_id: id, tool_input: input }, f.env);
const post = (f: Fixture, tool: string, id: string, input: object, extra: object = {}) =>
  handle({ hook_event_name: "PostToolUse", ...base(f, extra), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, f.env);
async function call(f: Fixture, tool: string, id: string, input: object, act: () => void, extra: object = {}): Promise<HookOutput> {
  await pre(f, tool, id, input, extra);
  act();
  return post(f, tool, id, input, extra);
}
const put = (dir: string, path: string, text: string | Buffer) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const lines = (f: Fixture, session = "A"): Record<string, unknown>[] => {
  try {
    return readFileSync(join(f.root, session, "changes.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  } catch {
    return [];
  }
};
const changeOf = (f: Fixture, id: string): Change | undefined => readChanges(f.root).find((c) => c.id === id);
const pendingLeft = (f: Fixture, session = "A") => (existsSync(join(f.root, session, "changes-pending")) ? readdirSync(join(f.root, session, "changes-pending")) : []);
const said = (f: Fixture, ...entries: object[]) => appendFileSync(f.transcript, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
const toolUse = (id: string, name = "Bash") => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input: {} }] } });
const toolResult = (id: string) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "rejected" }] } });
const output = async (args: string[], env: NodeJS.ProcessEnv) => {
  const out: string[] = [];
  const code = await cli(args, env, (l) => out.push(l));
  return { code, text: out.join("\n") };
};

beforeEach(async () => {
  made = [];
  fx = await fixture();
});
afterEach(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ----------------------------------------------------------------------------------------------- worktrees

describe("a commit is recorded however the command reaches its checkout (found live, 2026-11-23)", () => {
  let tree: string;
  let other: string;
  beforeEach(() => {
    tree = join(fx.project, "temp", "wt");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree);
    other = join(tree, "proj");
  });
  const editThere = (id: string) =>
    call(fx, "Edit", id, { file_path: join(other, "src", "a.ts"), old_string: "x", new_string: "y" }, () => put(other, "src/a.ts", "export function a(n: number): number {\n  return n + 2;\n}\n"));
  const commitThere = () => {
    gitIn(tree, "add", "-A");
    gitIn(tree, "commit", "-qm", "a adds two");
  };

  it("Bash: a cd through a shell variable", async () => {
    await editThere("e1");
    await call(fx, "Bash", "c1", { command: `W=${other.replace(/\\/g, "/")}; cd "$W" && git add -A && git commit -qm "a adds two"` }, commitThere);
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    expect(readLinks(fx.root).find((l) => l.commit === sha)?.changes).toEqual(["e1"]);
  });

  it("and when the work itself was written into the worktree through a variable (unseen), the commit says it carries work with no record", async () => {
    // As live (2026-11-23, commit f3e01484): a script wrote "$W/docs/...", then `cd "$W" && git commit`.
    const w = other.replace(/\\/g, "/");
    await call(fx, "Bash", "g1", { command: `W=${w}; node gen.mjs "$W/docs/faults.md"` }, () => put(other, "docs/faults.md", "faults\n"));
    await call(fx, "Bash", "c1", { command: `W=${w}; cd "$W" && git add docs && git commit -qm "faults (c-0a1b2c3d)"` }, () => {
      gitIn(other, "add", "docs");
      gitIn(other, "commit", "-qm", "faults (c-0a1b2c3d)");
    });
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    const config = loadConfig(fx.project, fx.env);
    const report = checkRecords(config, fx.root, commitScope(config, fx.root, [sha], fx.project));
    expect(report.clean).toBe(false);
    expect(report.problems.join("\n")).toContain("docs/faults.md");
    expect(report.problems.join("\n")).toContain("carries work no recorded change holds");
  });

  // Found live 2026-11-26 (#562, c-49fdc9b2): a script run from the main checkout wrote into a worktree by naming its
  // path; the call was recorded against the main checkout, so the worktree's commit carried work no record held. The
  // checkout now comes from the paths the command names when they lie in another checkout of the project.
  it("a script run from the main checkout that writes into a worktree by naming its path: recorded there, and the commit is clean", async () => {
    const reason = addCommitment(fx.root, "Write the faults list");
    for (const [tool, path] of [
      ["Bash", `${other.replace(/\\/g, "/")}/docs/faults.md`],
      ["PowerShell", join(other, "docs", "more.md")],
    ] as const) {
      await call(fx, tool, `g-${tool}`, { command: `node gen.mjs "${path}"` }, () => put(other, path.endsWith("more.md") ? "docs/more.md" : "docs/faults.md", "faults\n"));
      expect(changeOf(fx, `g-${tool}`)).toMatchObject({ checkout: other.replace(/\\/g, "/") });
    }
    await call(fx, "Bash", "c1", { command: `cd ${other.replace(/\\/g, "/")} && git add docs && git commit -qm "faults (${reason})"` }, () => {
      gitIn(other, "add", "docs");
      gitIn(other, "commit", "-qm", `faults (${reason})`);
    });
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    const config = loadConfig(fx.project, fx.env);
    expect(checkRecords(config, fx.root, commitScope(config, fx.root, [sha], fx.project))).toMatchObject({ clean: true });
  });

  it("PowerShell: Set-Location to a variable", async () => {
    await editThere("e1");
    await call(fx, "PowerShell", "c1", { command: `$w = "${other}"; Set-Location $w; git commit -am "a adds two"` }, commitThere);
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    expect(readLinks(fx.root).find((l) => l.commit === sha)?.changes).toEqual(["e1"]);
  });

  it("a script that commits, with no git commit in the command's own words, when its commit carries the session's change", async () => {
    await editThere("e1");
    await call(fx, "Bash", "s1", { command: "node tools/ship.js" }, commitThere);
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    expect(readLinks(fx.root).find((l) => l.commit === sha)?.changes).toEqual(["e1"]);
  });

  it("but not a commit the call didn't make: one carrying none of the session's changes, or one a pull brought (made before)", async () => {
    put(other, "free.txt", "made outside any call\n");
    await call(fx, "Bash", "s1", { command: "node tools/other.js" }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-qm", "someone else's");
    });
    expect(readLinks(fx.root)).toEqual([]);
    const sha = gitIn(tree, "rev-parse", "HEAD").trim();
    const report = checkRecords(loadConfig(fx.project, fx.env), fx.root, commitScope(loadConfig(fx.project, fx.env), fx.root, [sha], fx.project));
    expect(report.problems.join("\n")).toContain("has no record");
  });
});

describe("a checkout the command itself creates: its work and commit are recorded (found live, 2026-11-26, #549)", () => {
  // As live (#543, #545): `git worktree add temp/wt-x -b x origin/main && cd temp/wt-x && git cherry-pick <sha>` in one
  // call. Before it ran, the worktree didn't exist, so the call was the main checkout's; its commit went unrecorded.
  let tree: string;
  let other: string;
  let reason: string;
  beforeEach(() => {
    tree = join(fx.project, "temp", "wt");
    other = join(tree, "proj");
    reason = addCommitment(fx.root, "Make sure everything Sieve does works");
  });
  const twoInA = "export function a(n: number): number {\n  return n + 2;\n}\n";
  const headOf = (dir: string) => gitIn(dir, "rev-parse", "HEAD").trim();
  const carried = (sha: string) => readLinks(fx.root).filter((l) => l.commit === sha).flatMap((l) => l.changes);
  const check = (shas: string[]) => {
    const config = loadConfig(fx.project, fx.env);
    return checkRecords(config, fx.root, commitScope(config, fx.root, shas, fx.project));
  };
  const createAndCommit = () => {
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree);
    put(other, "src/a.ts", twoInA);
    gitIn(other, "add", "-A");
    gitIn(other, "commit", "-qm", `a adds two (${reason})`);
  };

  it("Bash: worktree add, an edit and a commit in one command", async () => {
    const command = `git worktree add -q -b work temp/wt && cd temp/wt/proj && node edit.mjs src/a.ts && git add -A && git commit -qm "a adds two (${reason})"`;
    await call(fx, "Bash", "c1", { command }, createAndCommit);
    const sha = headOf(tree);
    expect(carried(sha)).toEqual(["c1"]);
    expect(changeOf(fx, "c1")).toMatchObject({ checkout: other.replace(/\\/g, "/"), files: [{ path: "src/a.ts", status: "M" }] });
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("PowerShell: the same, with Set-Location", async () => {
    const command = `git worktree add -q -b work temp\\wt; Set-Location temp\\wt\\proj; node edit.mjs src\\a.ts; git add -A; git commit -qm "a adds two (${reason})"`;
    await call(fx, "PowerShell", "c1", { command }, createAndCommit);
    const sha = headOf(tree);
    expect(carried(sha)).toEqual(["c1"]);
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("a cherry-pick into the new worktree of a commit recorded in another checkout", async () => {
    const first = join(fx.project, "temp", "wt1");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "first", first);
    const there = join(first, "proj");
    await call(fx, "Edit", "e1", { file_path: join(there, "src", "a.ts"), old_string: "1", new_string: "2" }, () => put(there, "src/a.ts", twoInA));
    await call(fx, "Bash", "c0", { command: `cd ${there.replace(/\\/g, "/")} && git commit -qam "a adds two (${reason})"` }, () => gitIn(there, "commit", "-qam", `a adds two (${reason})`));
    const picked = headOf(first);
    const command = `git worktree add -q -b work temp/wt main && cd temp/wt/proj && git cherry-pick ${picked}`;
    await call(fx, "Bash", "c1", { command }, () => {
      gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree, "main");
      gitIn(other, "cherry-pick", picked);
    });
    const sha = headOf(tree);
    expect(readLinks(fx.root).some((l) => l.commit === sha)).toBe(true);
    expect(check([sha]).problems.join("\n")).not.toContain("has no record");
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("control: the worktree made in one call and the work and commit in the next record the same", async () => {
    await call(fx, "Bash", "w1", { command: "git worktree add -q -b work temp/wt" }, () => gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree));
    await call(fx, "Bash", "c1", { command: `cd temp/wt/proj && node edit.mjs src/a.ts && git add -A && git commit -qm "a adds two (${reason})"` }, () => {
      put(other, "src/a.ts", twoInA);
      gitIn(other, "add", "-A");
      gitIn(other, "commit", "-qm", `a adds two (${reason})`);
    });
    const sha = headOf(tree);
    expect(carried(sha)).toEqual(["c1"]);
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("a script that makes a worktree and commits there, its place not named: the work went unseen, and the check says so", async () => {
    await call(fx, "Bash", "s1", { command: "node tools/ship.js" }, createAndCommit);
    const sha = headOf(tree);
    expect(check([sha])).toMatchObject({ clean: false });
  });
});

describe("a pull is no one's work, and a commit carries only changes made in its own checkout (found live, 2026-11-24)", () => {
  // As live (commit 6c562925): a sub-agent committed in a worktree while another call of the session ran long; the
  // lead merged its pull request and pulled it into the main checkout before that call ended. The long call saw the main
  // checkout's HEAD move to a commit made during it, and the commit carried the main checkout's pulls of the day.
  let tree: string;
  let other: string;
  let reason: string;
  beforeEach(() => {
    tree = join(fx.project, "temp", "wt");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree);
    other = join(tree, "proj");
    reason = addCommitment(fx.root, "Make sure everything Sieve does works");
  });
  const w = () => other.replace(/\\/g, "/");
  const main = () => fx.project.replace(/\\/g, "/");
  const twoInA = "export function a(n: number): number {\n  return n + 2;\n}\n";
  const workThere = (id: string) => call(fx, "Edit", id, { file_path: join(other, "src", "a.ts"), old_string: "1", new_string: "2" }, () => put(other, "src/a.ts", twoInA));
  const commitThere = (id: string, message: string, tool = "Bash") =>
    call(fx, tool, id, { command: tool === "Bash" ? `cd ${w()} && git add -A && git commit -qm "${message}"` : `Set-Location ${other}; git add -A; git commit -qm "${message}"` }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-qm", message);
    });
  const headOf = (dir: string) => gitIn(dir, "rev-parse", "HEAD").trim();
  const carried = (sha: string) => readLinks(fx.root).filter((l) => l.commit === sha).flatMap((l) => l.changes);
  const check = (shas: string[]) => {
    const config = loadConfig(fx.project, fx.env);
    return checkRecords(config, fx.root, commitScope(config, fx.root, shas, fx.project));
  };
  const sessionProblems = () => checkRecords(loadConfig(fx.project, fx.env), fx.root, sessionScope(fx.root, join(fx.root, "A"), fx.project, "2000-01-01")).problems.join("\n");
  // Work in the main checkout on the same file, put back: changes made there, which no worktree commit holds.
  const triedInMain = async () => {
    await call(fx, "Edit", "m1", { file_path: join(fx.project, "src", "a.ts"), old_string: "1", new_string: "9" }, () =>
      put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 9;\n}\n"),
    );
    await call(fx, "Bash", "m2", { command: "git checkout -- src/a.ts" }, () => gitIn(fx.project, "checkout", "--", "src/a.ts"));
  };

  it("Bash: a pull in the main checkout during a long call, of a commit a worktree made meanwhile, isn't carried by that commit", async () => {
    await triedInMain();
    await pre(fx, "Bash", "long", { command: "cd /tmp/scratch && timeout 580 node donecheck-real.mjs 2>&1 | tail -5" }, { agent_id: "sub1", agent_type: "general-purpose" });
    await workThere("e1");
    await commitThere("c1", `a adds two (${reason})`);
    const sha = headOf(tree);
    await call(fx, "Bash", "p1", { command: `gh pr merge 7 --merge && cd ${main()} && git pull -q --ff-only` }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    await post(fx, "Bash", "long", { command: "cd /tmp/scratch && timeout 580 node donecheck-real.mjs 2>&1 | tail -5" }, { agent_id: "sub1", agent_type: "general-purpose" });
    expect(headOf(fx.project)).toBe(sha);
    expect(carried(sha)).toEqual(["e1"]);
    // Both main-checkout changes are the pull: no work, so they need no reason.
    expect(changeOf(fx, "p1")?.pull).toMatchObject({ to: sha });
    expect(changeOf(fx, "long")?.pull).toMatchObject({ to: sha });
    expect(check([sha])).toMatchObject({ clean: true });
    expect(sessionProblems()).not.toMatch(/\bp1\b|\blong\b/);
  });

  it("PowerShell: a real pull from the origin during a long call, the commit made in the worktree meanwhile", async () => {
    const bare = mkdtempSync(join(tmpdir(), "sieve-integrity-origin-"));
    made.push(bare);
    gitIn(bare, "init", "-q", "--bare");
    gitIn(fx.repo, "remote", "add", "origin", bare);
    gitIn(fx.repo, "push", "-q", "origin", "main");
    await triedInMain();
    const long = { command: "Set-Location C:\\scratch; node measure.mjs | Select-Object -Last 3" };
    await pre(fx, "PowerShell", "long", long);
    await workThere("e1");
    await commitThere("c1", `a adds two (${reason})`, "PowerShell");
    const sha = headOf(tree);
    gitIn(tree, "push", "-q", "origin", "work:main");
    await call(fx, "PowerShell", "p1", { command: `gh pr merge 8 --merge; Set-Location ${fx.project}; git pull -q --ff-only origin main` }, () => gitIn(fx.project, "pull", "-q", "--ff-only", "origin", "main"));
    await post(fx, "PowerShell", "long", long);
    expect(headOf(fx.project)).toBe(sha);
    expect(carried(sha)).toEqual(["e1"]);
    expect(changeOf(fx, "p1")?.pull).toMatchObject({ from: expect.any(String), to: sha });
    expect(changeOf(fx, "long")?.pull).toMatchObject({ to: sha });
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("the call's own pull is marked, needs no reason, and a later commit in that checkout touching the same file doesn't carry it", async () => {
    // A commit made elsewhere (GitHub's merge, an hour before), brought in by the call.
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only" }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    expect(changeOf(fx, "p1")?.pull).toBeTruthy();
    expect(changeOf(fx, "p1")?.for).toBeUndefined();
    await call(fx, "Edit", "m1", { file_path: join(fx.project, "notes.txt"), old_string: "notes", new_string: "notes!" }, () => put(fx.project, "notes.txt", "notes, merged on GitHub, and more\n"));
    await call(fx, "Bash", "c1", { command: `git commit -qam "more notes (${reason})"` }, () => gitIn(fx.project, "commit", "-qam", `more notes (${reason})`));
    expect(carried(headOf(fx.project))).toEqual(["m1"]);
    expect(check([headOf(fx.project)])).toMatchObject({ clean: true });
    expect(sessionProblems()).not.toMatch(/\bp1\b/);
  });

  it("but a command that edits a file and commits it itself made that commit: its change is work, carried by its commit", async () => {
    await call(fx, "Bash", "s1", { command: `sed -i s/1/3/ src/a.ts && git commit -qam "a adds three (${reason})"` }, () => {
      put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 3;\n}\n");
      gitIn(fx.project, "commit", "-qam", `a adds three (${reason})`);
    });
    expect(changeOf(fx, "s1")?.pull).toBeUndefined();
    expect(carried(headOf(fx.project))).toEqual(["s1"]);
    expect(check([headOf(fx.project)])).toMatchObject({ clean: true });
  });

  // Found live 2026-11-24: `git pull && npm install`, npm rewriting the lock file, made the whole pull reasonless work
  // (fourteen pulled files, and a merge commit elsewhere then "carried" them). The call's own files are its work; the
  // files the pull brought, as HEAD now has them, are no one's.
  it("and a pull with an edit in the same call: the edit is the call's work, the pulled files are no one's", async () => {
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only && echo more >> extra.txt" }, () => {
      gitIn(fx.project, "merge", "--ff-only", "-q", "work");
      put(fx.project, "extra.txt", "more\n");
    });
    const c = changeOf(fx, "p1");
    expect(c?.pull).toBeUndefined();
    expect(c?.files.map((f) => f.path)).toEqual(["extra.txt"]);
    expect(c?.pulled).toMatchObject({ to: headOf(fx.project), files: ["notes.txt"] });
    expect(c?.diff).not.toContain("merged on GitHub");
    expect(sessionProblems()).toContain("extra.txt");
    expect(sessionProblems()).not.toContain("notes.txt");
  });

  it("and a file the pull brought that the call then changed again is the call's work, the rest the pull's", async () => {
    put(other, "notes.txt", "notes, merged on GitHub\n");
    put(other, "src/a.ts", twoInA);
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only && npm install" }, () => {
      gitIn(fx.project, "merge", "--ff-only", "-q", "work");
      put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 3;\n}\n");
    });
    const c = changeOf(fx, "p1");
    expect(c?.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(c?.pulled?.files).toEqual(["notes.txt"]);
    // committed with a reason, the call's own work is clean, and nothing asks a reason for the pulled file
    await call(fx, "Bash", "c1", { command: `git commit -qam "a adds three (${reason})"` }, () => gitIn(fx.project, "commit", "-qam", `a adds three (${reason})`));
    expect(carried(headOf(fx.project))).toEqual(["p1"]);
    expect(check([headOf(fx.project)])).toMatchObject({ clean: true });
  });

  it("but a call with no pull keeps all its files, and a pull with nothing else stays a whole pull", async () => {
    await call(fx, "Bash", "s1", { command: "echo more >> extra.txt" }, () => put(fx.project, "extra.txt", "more\n"));
    expect(changeOf(fx, "s1")?.files.map((f) => f.path)).toEqual(["extra.txt"]);
    expect(changeOf(fx, "s1")?.pulled).toBeUndefined();
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only" }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    expect(changeOf(fx, "p1")?.pull).toBeTruthy();
    expect(changeOf(fx, "p1")?.pulled).toBeUndefined();
  });

  it("with no reflog kept, a pull of commits made before the call is still marked by their time", async () => {
    gitIn(fx.repo, "config", "core.logAllRefUpdates", "false");
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "add", "-A");
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "merged elsewhere"], {
      cwd: tree,
      windowsHide: true,
      env: { ...process.env, GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z" },
    });
    rmSync(join(fx.repo, ".git", "logs"), { recursive: true, force: true });
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only" }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    expect(existsSync(join(fx.repo, ".git", "logs", "HEAD"))).toBe(false);
    expect(changeOf(fx, "p1")?.pull).toBeTruthy();
  });

  // Found by the meaning agent, 2026-11-24: switching a checkout to a branch that doesn't descend from the one it was on
  // was recorded as reasonless work, so the next commit there carried main's changes. Any move of HEAD that brings the
  // files to the commit it moved to, with no work committed in the checkout meanwhile, is no one's work: a commit's
  // own changes are measured against HEAD, so nothing the move did can reach one.
  const mainOwn = () => {
    put(fx.project, "mine.txt", "made on main, before\n");
    gitIn(fx.project, "add", "-A");
    gitIn(fx.project, "commit", "-qm", "main's own");
    put(other, "notes.txt", "notes, on the branch\n");
    gitIn(tree, "commit", "-qam", "the branch's own");
  };
  it.each([
    ["Bash", "git switch -q -c side work"],
    ["PowerShell", "git checkout -q -b side work"],
  ])("%s: a switch to a branch that doesn't descend from this one is no one's work, and the next commit carries only its own", async (tool, command) => {
    mainOwn();
    const was = headOf(fx.project);
    await call(fx, tool, "s1", { command }, () => gitIn(fx.project, "checkout", "-q", "-b", "side", "work"));
    expect(() => gitIn(fx.project, "merge-base", "--is-ancestor", was, headOf(fx.project))).toThrow();
    expect(changeOf(fx, "s1")?.pull).toMatchObject({ from: was, to: headOf(tree) });
    expect(sessionProblems()).not.toMatch(/\bs1\b/);
    await call(fx, "Edit", "m1", { file_path: join(fx.project, "notes.txt"), old_string: "notes", new_string: "notes!" }, () => put(fx.project, "notes.txt", "notes, on the branch, and more\n"));
    await call(fx, tool, "c1", { command: `git commit -qam "more notes (${reason})"` }, () => gitIn(fx.project, "commit", "-qam", `more notes (${reason})`));
    expect(carried(headOf(fx.project))).toEqual(["m1"]);
    expect(check([headOf(fx.project)])).toMatchObject({ clean: true });
  });

  it("and a reset to an earlier commit is no one's work either", async () => {
    mainOwn();
    const was = headOf(fx.project);
    await call(fx, "Bash", "r1", { command: "git reset -q --hard HEAD~1" }, () => gitIn(fx.project, "reset", "-q", "--hard", "HEAD~1"));
    expect(changeOf(fx, "r1")?.pull).toMatchObject({ from: was, to: headOf(fx.project) });
    expect(sessionProblems()).not.toMatch(/\br1\b/);
  });

  it("but a switch that carries an edit made in the same call keeps the edit as the call's work", async () => {
    mainOwn();
    await call(fx, "Bash", "s1", { command: "git switch -q -c side work && echo more >> extra.txt" }, () => {
      gitIn(fx.project, "checkout", "-q", "-b", "side", "work");
      put(fx.project, "extra.txt", "more\n");
    });
    const c = changeOf(fx, "s1");
    expect(c?.pull).toBeUndefined();
    expect(c?.files.map((f) => f.path)).toEqual(["extra.txt"]);
    expect(c?.pulled?.files.sort()).toEqual(["mine.txt", "notes.txt"]);
    expect(sessionProblems()).toContain("extra.txt");
  });

  it("old records: a switch recorded as work is marked by tie-old", async () => {
    mainOwn();
    await call(fx, "Bash", "s1", { command: "git switch -q -c side work" }, () => gitIn(fx.project, "checkout", "-q", "-b", "side", "work"));
    const file = join(fx.root, "A", "changes.jsonl");
    writeFileSync(file, `${readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => { const { pull: _p, ...c } = JSON.parse(l) as Record<string, unknown>; return JSON.stringify(c); }).join("\n")}\n`);
    expect(changeOf(fx, "s1")?.pull).toBeUndefined();
    expect((await output(["tie-old", "--project", fx.project], fx.env)).code).toBe(0);
    expect(changeOf(fx, "s1")?.pull).toMatchObject({ to: headOf(fx.project) });
  });

  it("a commit naming an open commitment in its own message ties its untied changes, though the command's words don't name it", async () => {
    await workThere("e1");
    await call(fx, "Bash", "s1", { command: "node tools/ship.js" }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-qm", `a adds two (${reason})`);
    });
    const link = readLinks(fx.root).find((l) => l.commit === headOf(tree));
    expect(link?.changes).toEqual(["e1"]);
    expect(link?.tied?.map((t) => [t.change, t.items.map((i) => i.id)])).toEqual([["e1", [reason]]]);
    expect(check([headOf(tree)])).toMatchObject({ clean: true });
  });
});

describe("a merge of commits made elsewhere is no one's work, and old records are repaired (found live, 2026-11-24)", () => {
  // As live: `git merge origin/main` in a pull request's worktree (b1550270) was reported as work made outside a
  // recorded commit; and the records written before pulls were marked (6c562925) kept failing the check.
  let tree: string;
  let other: string;
  let reason: string;
  beforeEach(() => {
    tree = join(fx.project, "temp", "wt");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree);
    other = join(tree, "proj");
    reason = addCommitment(fx.root, "Make sure everything Sieve does works");
  });
  const w = () => other.replace(/\\/g, "/");
  const headOf = (dir: string) => gitIn(dir, "rev-parse", "HEAD").trim();
  const carried = (sha: string) => readLinks(fx.root).filter((l) => l.commit === sha).flatMap((l) => l.changes);
  const check = (shas: string[]) => {
    const config = loadConfig(fx.project, fx.env);
    return checkRecords(config, fx.root, commitScope(config, fx.root, shas, fx.project));
  };
  const sessionProblems = () => checkRecords(loadConfig(fx.project, fx.env), fx.root, sessionScope(fx.root, join(fx.root, "A"), fx.project, "2000-01-01")).problems.join("\n");
  const workThere = async (text: string) => {
    await call(fx, "Edit", "e1", { file_path: join(other, "src", "a.ts"), old_string: "1", new_string: "2" }, () => put(other, "src/a.ts", `export function a(n: number): number {\n  return n + ${text};\n}\n`));
    await call(fx, "Bash", "c1", { command: `cd ${w()} && git commit -qam "a adds ${text} (${reason})"` }, () => gitIn(tree, "commit", "-qam", `a adds ${text} (${reason})`));
  };
  /** The records as Sieve wrote them before pulls were marked: no change says it is a pull. */
  const unmark = () => {
    const file = join(fx.root, "A", "changes.jsonl");
    const old = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        const { pull: _pull, ...c } = JSON.parse(l) as Record<string, unknown>;
        return JSON.stringify(c);
      });
    writeFileSync(file, `${old.join("\n")}\n`);
  };
  const repair = () => output(["tie-old", "--project", fx.project], fx.env);

  // Found 2026-11-24 on a copy of this repo's records: a run of tie-old withdrew 18 repairs it had made while their
  // worktrees existed, because a removed worktree's reflog isn't read. What can't be read any more is no evidence
  // against a repair: it stays.
  it("old records: a repair stays when the worktree its change was made in has since been removed", async () => {
    await workThere("2");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "commit", "-qam", "main moves on");
    await call(fx, "Bash", "g1", { command: `cd ${w()} && git merge --no-edit main` }, () => gitIn(tree, "merge", "-q", "--no-edit", "main"));
    unmark();
    expect((await repair()).code).toBe(0);
    expect(changeOf(fx, "g1")?.pull).toBeTruthy();
    gitIn(fx.repo, "worktree", "remove", "--force", tree);
    const again = await repair();
    expect(again.code).toBe(0);
    expect(again.text).not.toMatch(/[1-9]\d* (earlier )?repairs? withdrawn/);
    expect(changeOf(fx, "g1")?.pull).toBeTruthy();
  });

  it("Bash: `git merge main` in a worktree, with no conflict, is marked a pull and needs no reason", async () => {
    await workThere("2");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "commit", "-qam", "main moves on");
    await call(fx, "Bash", "g1", { command: `cd ${w()} && git merge --no-edit main` }, () => gitIn(tree, "merge", "-q", "--no-edit", "main"));
    const merge = headOf(tree);
    expect(gitIn(tree, "show", "-s", "--format=%P", merge).trim().split(" ")).toHaveLength(2);
    expect(changeOf(fx, "g1")?.pull).toMatchObject({ to: merge });
    expect(carried(merge)).toEqual([]);
    expect(check([merge])).toMatchObject({ clean: true });
    expect(sessionProblems()).not.toMatch(/\bg1\b/);
  });

  it("PowerShell: the same merge, with the branch's own work in other files", async () => {
    await workThere("2");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "commit", "-qam", "main moves on");
    await call(fx, "PowerShell", "g1", { command: `Set-Location ${other}; git merge --no-edit main` }, () => gitIn(tree, "merge", "-q", "--no-edit", "main"));
    expect(changeOf(fx, "g1")?.pull).toBeTruthy();
    expect(sessionProblems()).not.toMatch(/\bg1\b/);
  });

  it("but a merge whose conflict is resolved by hand is work, carried by its commit", async () => {
    await workThere("2");
    put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 5;\n}\n");
    gitIn(fx.project, "commit", "-qam", "main adds five");
    await call(fx, "Bash", "g1", { command: `cd ${w()} && git merge main; git add -A && git commit -q --no-edit` }, () => {
      try {
        gitIn(tree, "merge", "-q", "main");
      } catch {
        // the conflict
      }
      put(other, "src/a.ts", "export function a(n: number): number {\n  return n + 7;\n}\n");
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-q", "--no-edit");
    });
    expect(changeOf(fx, "g1")?.pull).toBeUndefined();
    expect(carried(headOf(tree))).toContain("g1");
  });

  it("old records: pulls with no mark and a commit linked where it wasn't made are repaired, and the check comes out clean", async () => {
    // Work tried in the main checkout, then a long call during which a worktree's commit is pulled there.
    await call(fx, "Edit", "m1", { file_path: join(fx.project, "src", "a.ts"), old_string: "1", new_string: "9" }, () => put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 9;\n}\n"));
    await call(fx, "Bash", "m2", { command: "git checkout -- src/a.ts" }, () => gitIn(fx.project, "checkout", "--", "src/a.ts"));
    const long = { command: "cd /tmp/scratch && timeout 580 node donecheck-real.mjs" };
    await pre(fx, "Bash", "long", long);
    await workThere("2");
    const sha = headOf(tree);
    await call(fx, "Bash", "p1", { command: `gh pr merge 7 --merge && cd ${fx.project.replace(/\\/g, "/")} && git pull -q --ff-only` }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    await post(fx, "Bash", "long", long);
    // And a merge of main into the worktree's branch.
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "commit", "-qam", "main moves on");
    await call(fx, "Bash", "g1", { command: `cd ${w()} && git merge --no-edit main` }, () => gitIn(tree, "merge", "-q", "--no-edit", "main"));
    // As the records were before: no pull marks, and the commit also linked in the main checkout, carrying its changes.
    unmark();
    appendFileSync(
      join(fx.root, "links.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), session: "A", commit: sha, subject: `a adds 2 (${reason})`, files: ["src/a.ts"], items: [], changes: ["m1", "m2", "p1", "long"], without_item: 4 })}\n`,
    );
    expect(changeOf(fx, "p1")?.pull).toBeUndefined();
    expect(check([sha]).problems.join("\n")).toContain("no reason");
    expect(sessionProblems()).toMatch(/\bp1\b/);

    const first = await repair();
    expect(first.code).toBe(0);
    expect(first.text).toContain("3 changes marked as pulls");
    expect(changeOf(fx, "p1")?.pull).toMatchObject({ to: sha });
    expect(changeOf(fx, "long")?.pull).toMatchObject({ to: sha });
    expect(changeOf(fx, "g1")?.pull).toBeTruthy();
    expect(changeOf(fx, "m1")?.pull).toBeUndefined();
    // The commit carries only the change made where it was made.
    expect(carried(sha)).toEqual(["e1"]);
    expect(check([sha])).toMatchObject({ clean: true });
    expect(sessionProblems()).not.toMatch(/\b(p1|long|g1|m1|m2)\b/);
    // Safe to run again: nothing more to repair.
    const again = await repair();
    expect(again.text).toContain("0 changes marked as pulls");
    expect(again.text).toContain("0 changes taken off");
  });

  // Found live 2026-11-24: a long call during which main was pulled (2026-11-24 00:14, before pulls were marked) had
  // every line the pull brought tagged as its own in SemAtlas's line record. tie-old later marked it a pull, but the map
  // kept the tags, so before an edit Sieve said that call "wrote 27 of its 27 lines" of code it never touched, and that
  // earlier work there was "replaced since by" it; carrying origins between checkouts then spread the tags.
  it("old records: a change tie-old marks as a pull no longer has lines in SemAtlas's line record, in any checkout", async () => {
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only" }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    // As the records and the map were before pulls were marked: no pull mark, and the pull's lines tagged as the call's.
    unmark();
    const tagged = (key: string | null) => {
      const map = loadMap(fx.root, key);
      if (!map) return;
      map.lines["notes.txt"] = [["p1", 1]];
      saveMap(fx.root, map, key);
    };
    tagged(null);
    const keys = existsSync(join(fx.root, "atlas", "checkouts")) ? readdirSync(join(fx.root, "atlas", "checkouts")) : [];
    for (const key of keys) tagged(key);
    expect(loadMap(fx.root)?.lines["notes.txt"]).toEqual([["p1", 1]]);

    const done = await repair();
    expect(done.code).toBe(0);
    expect(changeOf(fx, "p1")?.pull).toBeTruthy();
    expect(loadMap(fx.root)?.lines["notes.txt"]).toBeUndefined();
    for (const key of keys) expect(loadMap(fx.root, key)?.lines["notes.txt"]).toBeUndefined();
    expect(done.text).toMatch(/line(s)? of \d+ pulls? taken off SemAtlas's line record/);
  });

  // Found live 2026-11-24: lines a worktree's recorded change wrote (c-a753e30b's, in reading.ts), merged and pulled
  // into the main checkout before origins were carried across checkouts, were still in the file but credited to no one
  // in the main checkout's map, so before an edit Sieve said the change's lines were "replaced since, outside recorded
  // sessions". The worktree's map, kept on disk, still had them.
  it("old records: lines that came in from a worktree before origins were carried take them back from its map", async () => {
    await workThere("2");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only" }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    const map = loadMap(fx.root)!;
    const carried = expand(map.lines["src/a.ts"]);
    expect(carried[1]).toBe("e1");
    // As the main checkout's map was before origins were carried: the pulled lines credited to no one.
    delete map.lines["src/a.ts"];
    saveMap(fx.root, map);
    const done = await repair();
    expect(done.code).toBe(0);
    expect(done.text).toMatch(/[1-9]\d* lines? given back the origin another checkout's map keeps/);
    expect(expand(loadMap(fx.root)!.lines["src/a.ts"])[1]).toBe("e1");
    // safe to run again
    expect((await repair()).text).toMatch(/ 0 lines given back/);
  });

  it("old records: a call that was partly a pull has its pulled files taken off its work, and only its own file asks a reason", async () => {
    put(other, "notes.txt", "notes, merged on GitHub\n");
    gitIn(tree, "commit", "-qam", "merged elsewhere");
    await call(fx, "Bash", "p1", { command: "git pull -q --ff-only && npm install" }, () => {
      gitIn(fx.project, "merge", "--ff-only", "-q", "work");
      put(fx.project, "extra.txt", "more\n");
    });
    // As the record was written before calls were split: every file the call's work, no pulled part.
    const file = join(fx.root, "A", "changes.jsonl");
    const old = readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => {
      const c = JSON.parse(l) as Change;
      if (c.pulled) {
        c.files = [...c.files, ...c.pulled.files.map((path) => ({ path, status: "M" }))];
        delete c.pulled;
      }
      return JSON.stringify(c);
    });
    writeFileSync(file, `${old.join("\n")}\n`);
    expect(changeOf(fx, "p1")?.files.map((f) => f.path).sort()).toEqual(["extra.txt", "notes.txt"]);

    const done = await repair();
    expect(done.code).toBe(0);
    // Said in the summary too (found live 2026-11-24: it said "0 changes marked as pulls" and nothing of this one).
    expect(done.text).toContain("1 change partly a pull");
    expect(changeOf(fx, "p1")?.pulled).toMatchObject({ to: headOf(fx.project), files: ["notes.txt"] });
    expect(changeOf(fx, "p1")?.files.map((f) => f.path)).toEqual(["extra.txt"]);
    expect(changeOf(fx, "p1")?.pull).toBeUndefined();
    expect(sessionProblems()).not.toContain("notes.txt");
    expect(sessionProblems()).toContain("extra.txt");
  });

  // The test above failed 2 runs in 3 on main (2026-11-24): the reflog keeps whole seconds, and when the next commit
  // made in the main checkout ("main moves on") fell in the same second as the long call's end, the repair took it as
  // HEAD at the call's end, saw work committed there, and didn't mark the long call as a pull. Here that second is
  // forced, so the case runs every time.
  it("old records: a commit made in the second the long call ended doesn't stop the call being marked as a pull", async () => {
    const long = { command: "cd /tmp/scratch && timeout 580 node donecheck-real.mjs" };
    await pre(fx, "Bash", "long", long);
    await workThere("2");
    const sha = headOf(tree);
    await call(fx, "Bash", "p1", { command: `cd ${fx.project.replace(/\\/g, "/")} && git pull -q --ff-only` }, () => gitIn(fx.project, "merge", "--ff-only", "-q", "work"));
    await post(fx, "Bash", "long", long);
    const end = Math.floor(Date.parse(changeOf(fx, "long")!.at) / 1000);
    put(fx.project, "notes.txt", "notes from main\n");
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", "main moves on"], {
      cwd: fx.project,
      windowsHide: true,
      env: { ...process.env, GIT_COMMITTER_DATE: `${end} +0000`, GIT_AUTHOR_DATE: `${end} +0000` },
    });
    unmark();
    const first = await repair();
    expect(first.code).toBe(0);
    expect(changeOf(fx, "long")?.pull).toMatchObject({ to: sha });
    expect(changeOf(fx, "p1")?.pull).toMatchObject({ to: sha });
  });

  // Found live 2026-11-24 (#464, 0f38a51b): a merge of main into a branch, with one conflict resolved by a recorded
  // edit, was reported as carrying "work no recorded change holds" for every file main brought in.
  it("a merge with a conflict resolved by a recorded edit isn't reported for the files the merge brought in", async () => {
    await workThere("2");
    put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 5;\n}\n");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "add", "-A");
    gitIn(fx.project, "commit", "-qm", "main adds five and notes");
    try {
      gitIn(tree, "merge", "-q", "main");
    } catch {
      // the conflict in src/a.ts
    }
    await call(fx, "Edit", "r2", { file_path: join(other, "src", "a.ts"), old_string: "<<<", new_string: "7" }, () => put(other, "src/a.ts", "export function a(n: number): number {\n  return n + 7;\n}\n"));
    await call(fx, "Bash", "c3", { command: `cd ${w()} && git add -A && git commit -q -m "merge main (${reason})"` }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-q", "-m", `merge main (${reason})`);
    });
    const merge = headOf(tree);
    const report = check([merge]);
    expect(report.problems.join("\n")).not.toMatch(/notes\.txt/);
    expect(report).toMatchObject({ clean: true });
  });

  it("a merge with an edit no recorded change holds is still reported for that file, and only that file", async () => {
    await workThere("2");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "add", "-A");
    gitIn(fx.project, "commit", "-qm", "main adds notes");
    // The merge and an edit made outside any call, then committed by a recorded call.
    gitIn(tree, "merge", "-q", "--no-commit", "main");
    put(other, "src/a.ts", `${readFileSync(join(other, "src", "a.ts"), "utf8")}// extra\n`);
    await call(fx, "Bash", "c4", { command: `cd ${w()} && git add -A && git commit -q -m "merge main (${reason})"` }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-q", "-m", `merge main (${reason})`);
    });
    const merge = headOf(tree);
    const problems = check([merge]).problems.join("\n");
    expect(problems).toMatch(/src\/a\.ts/);
    expect(problems).not.toMatch(/notes\.txt/);
  });

  // Found live 2026-11-26 (#541, bac10169 and 33d22992): main merged in without committing, a file main brought in
  // edited by recorded calls, the merge committed with main's version of it (only the conflicts staged), then the
  // edits committed. The merge's record took the edits (it changed that file against its first parent), and the commit
  // that carries them was reported as holding "work no recorded change holds".
  it("a merge doesn't keep edits to a file it brought in but didn't commit; the commit carrying them holds them", async () => {
    await workThere("2");
    put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 5;\n}\n");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "add", "-A");
    gitIn(fx.project, "commit", "-qm", "main adds five and notes");
    await call(fx, "Bash", "m0", { command: `cd ${w()} && git merge -q --no-commit main` }, () => {
      try {
        gitIn(tree, "merge", "-q", "--no-commit", "main");
      } catch {
        // the conflict in src/a.ts
      }
    });
    await call(fx, "Edit", "r1", { file_path: join(other, "src", "a.ts"), old_string: "<<<", new_string: "7" }, () => put(other, "src/a.ts", "export function a(n: number): number {\n  return n + 7;\n}\n"));
    await call(fx, "Edit", "n1", { file_path: join(other, "notes.txt"), old_string: "notes from main", new_string: "notes from main, and ours" }, () => put(other, "notes.txt", "notes from main, and ours\n"));
    // In one call, as live: the merge committed with the conflict staged and main's notes, then the notes edit.
    let merge = "";
    await call(fx, "Bash", "c5", { command: `cd ${w()} && git add src/a.ts && git commit -q -m "merge main (${reason})" && git add notes.txt && git commit -q -m "our notes (${reason})"` }, () => {
      gitIn(other, "add", "src/a.ts");
      gitIn(tree, "commit", "-q", "-m", `merge main (${reason})`);
      merge = headOf(tree);
      gitIn(other, "add", "notes.txt");
      gitIn(other, "commit", "-q", "-m", `our notes (${reason})`);
    });
    const ours = headOf(tree);
    expect(carried(merge)).not.toContain("n1");
    const report = check([merge, ours]);
    expect(report.problems.join("\n")).not.toMatch(/carries work no recorded change holds/);
    expect(report).toMatchObject({ clean: true });
    // The same when only the later commit is checked.
    expect(check([ours]).problems.join("\n")).not.toMatch(/carries work no recorded change holds/);

    // Old records (as #541's were written): the merge's record took the notes edit, the later commit's record didn't.
    const file = join(fx.root, "links.jsonl");
    const ids = (sha: string) => carried(sha);
    const notes = changeOf(fx, "n1")!.id;
    expect(ids(ours)).toContain(notes);
    const old = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        const link = JSON.parse(l) as { commit: string; changes: string[]; files: string[] };
        if (link.commit === merge) return JSON.stringify({ ...link, changes: [...link.changes, notes], files: [...new Set([...link.files, "notes.txt"])] });
        if (link.commit === ours) return JSON.stringify({ ...link, changes: link.changes.filter((c) => c !== notes) });
        return l;
      });
    writeFileSync(file, `${old.join("\n")}\n`);
    expect(carried(merge)).toContain(notes);
    expect(carried(ours)).not.toContain(notes);
    expect(check([merge, ours])).toMatchObject({ clean: true });
    expect(check([ours]).problems.join("\n")).not.toMatch(/carries work no recorded change holds/);
  });

  // The read-time reading of old records holds only where the later commit's diff carries the change's work.
  it("old records: a change a merge's record took for a file it brought in doesn't cover a later commit with other work there", async () => {
    await workThere("2");
    put(fx.project, "notes.txt", "notes from main\n");
    gitIn(fx.project, "add", "-A");
    gitIn(fx.project, "commit", "-qm", "main adds notes");
    gitIn(tree, "merge", "-q", "--no-commit", "main");
    await call(fx, "Edit", "n2", { file_path: join(other, "notes.txt"), old_string: "notes from main", new_string: "notes from main, and ours" }, () => put(other, "notes.txt", "notes from main, and ours\n"));
    // The merge committed with main's notes, outside any call; its old-style record is written below.
    gitIn(other, "checkout", "--", "notes.txt");
    gitIn(tree, "commit", "-q", "-m", `merge main (${reason})`);
    const merge = headOf(tree);
    // Different work in notes.txt, made outside any call, committed by a recorded call.
    put(other, "notes.txt", "something else entirely\n");
    await call(fx, "Bash", "c7", { command: `cd ${w()} && git commit -qam "other notes (${reason})"` }, () => gitIn(other, "commit", "-qam", `other notes (${reason})`));
    const later = headOf(tree);
    const notes = changeOf(fx, "n2")!.id;
    const file = join(fx.root, "links.jsonl");
    const lines = readFileSync(file, "utf8").split("\n").filter((l) => l.trim());
    const old = lines.map((l) => {
      const link = JSON.parse(l) as { commit: string; changes: string[] };
      return link.commit === later ? JSON.stringify({ ...link, changes: link.changes.filter((c) => c !== notes) }) : l;
    });
    const at = (JSON.parse(lines.at(-1)!) as { at: string; session: string });
    old.push(JSON.stringify({ at: at.at, session: at.session, commit: merge, subject: `merge main (${reason})`, files: ["notes.txt"], items: [], changes: [notes] }));
    writeFileSync(file, `${old.join("\n")}\n`);
    expect(carried(merge)).toContain(notes);
    expect(carried(later)).not.toContain(notes);
    expect(check([later]).problems.join("\n")).toMatch(/carries work no recorded change holds[\s\S]*notes\.txt/);
  });

  it("old records: a merge recorded with no files (git showed it none) gets the change that resolved it", async () => {
    // As live (2026-11-24, e508b678): the conflict resolved with file edits, then `git commit`; the old record listed
    // no files and carried nothing, so the edits looked committed outside a recorded commit.
    await workThere("2");
    put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 5;\n}\n");
    gitIn(fx.project, "commit", "-qam", "main adds five");
    try {
      gitIn(tree, "merge", "-q", "main");
    } catch {
      // the conflict, outside any call
    }
    await call(fx, "Edit", "r1", { file_path: join(other, "src", "a.ts"), old_string: "<<<", new_string: "7" }, () => put(other, "src/a.ts", "export function a(n: number): number {\n  return n + 7;\n}\n"));
    await call(fx, "Bash", "c2", { command: `cd ${w()} && git add -A && git commit -q -m "merge main (${reason})"` }, () => {
      gitIn(tree, "add", "-A");
      gitIn(tree, "commit", "-q", "-m", `merge main (${reason})`);
    });
    const merge = headOf(tree);
    expect(carried(merge)).toEqual(["r1"]);
    // As the old code wrote it.
    const file = join(fx.root, "links.jsonl");
    const old = readFileSync(file, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        const link = JSON.parse(l) as Record<string, unknown>;
        return JSON.stringify(link.commit === merge ? { at: link.at, session: link.session, commit: merge, subject: link.subject, files: [], items: [], changes: [] } : link);
      });
    // ... and, as live, the commit the merge brought in (made in the main checkout) recorded as carrying the change.
    const brought = gitIn(tree, "rev-parse", `${merge}^2`).trim();
    old.push(JSON.stringify({ at: new Date().toISOString(), session: "A", commit: brought, subject: "main adds five", files: ["src/a.ts"], items: [], changes: ["r1"] }));
    writeFileSync(file, `${old.join("\n")}\n`);
    expect(carried(merge)).toEqual([]);
    const got = await repair();
    expect(got.text).toContain("1 change taken off");
    expect(got.text).toContain("1 change added to merge commits' records");
    expect(carried(brought)).toEqual([]);
    expect(carried(merge)).toEqual(["r1"]);
    expect(changeOf(fx, "r1")?.for?.items.map((i) => i.id)).toEqual([reason]);
    expect(check([merge])).toMatchObject({ clean: true });
    expect(sessionProblems()).not.toMatch(/\br1\b/);
    expect((await repair()).text).toContain("0 changes added");
  });

  it("a worktree removed with its folder left behind isn't read as the main checkout: its commits keep their changes", async () => {
    // As live (2026-11-24): removed worktrees' folders stayed inside the main checkout, where git reads the main
    // checkout's reflog, which never shows the worktree's commits; the first repair took 1,116 changes off them.
    await workThere("2");
    const sha = headOf(tree);
    gitIn(fx.repo, "worktree", "remove", "--force", tree);
    put(other, "src/a.ts", "left behind\n");
    unmark();
    const got = await repair();
    expect(got.text).toContain("0 changes taken off");
    expect(carried(sha)).toEqual(["e1"]);
  });

  it("an earlier repair that no longer holds is withdrawn, and an untie applies only while no commit carries the change", async () => {
    await workThere("2");
    const sha = headOf(tree);
    // What the first version of the repair wrote, wrongly: e1 taken off its own commit; and tie-old's untie after it.
    appendFileSync(join(fx.root, "repairs.jsonl"), `${JSON.stringify({ at: "2026-11-24T01:07:54.001Z", commit: sha, change: "e1", how: "taken off the commit's record: it was made in elsewhere" })}\n`);
    appendFileSync(join(fx.root, "ties.jsonl"), `${JSON.stringify({ at: "2026-11-24T01:07:54.001Z", change: "e1", readback_at: "", items: [], how: "untied: a read-back's only item, carried by no commit" })}\n`);
    // ... and the untie took e1's SemAtlas links away with it.
    removeLinks(fx.root, new Set(["e1"]), null, Infinity);
    expect(carried(sha)).toEqual([]);
    const got = await repair();
    expect(got.text).toContain("1 earlier repair withdrawn");
    expect(got.text).toContain("1 tied change's missing SemAtlas links restored");
    expect(Object.values(loadLinks(fx.root)).flat().some((l) => l.change === "e1" && l.item === reason)).toBe(true);
    expect(carried(sha)).toEqual(["e1"]);
    expect(changeOf(fx, "e1")?.for?.items.map((i) => i.id)).toEqual([reason]);
    expect(check([sha])).toMatchObject({ clean: true });
  });

  it("a change carried by a commit made in its own checkout is kept, and a change that isn't a pull is never marked", async () => {
    await call(fx, "Bash", "s1", { command: `sed -i s/1/3/ src/a.ts && git commit -qam "a adds three (${reason})"` }, () => {
      put(fx.project, "src/a.ts", "export function a(n: number): number {\n  return n + 3;\n}\n");
      gitIn(fx.project, "commit", "-qam", `a adds three (${reason})`);
    });
    unmark();
    await repair();
    expect(changeOf(fx, "s1")?.pull).toBeUndefined();
    expect(carried(headOf(fx.project))).toEqual(["s1"]);
    expect(check([headOf(fx.project)])).toMatchObject({ clean: true });
  });
});

describe("the records are the project's, from any of its checkouts (found live, 2026-11-23)", () => {
  let tree: string;
  let other: string;
  beforeEach(() => {
    tree = join(fx.project, "temp", "wt");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "work", tree);
    other = join(tree, "proj");
    mkdirSync(join(other, ".sieve", "config"), { recursive: true });
    for (const f of ["hooks.json", "settings.json"]) writeFileSync(join(other, ".sieve", "config", f), readFileSync(join(fx.project, ".sieve", "config", f)));
  });

  it("the state folder of a worktree's project is the main checkout's", () => {
    expect(stateRoot(other, ".sieve/state", {})).toBe(join(fx.project, ".sieve/state"));
    expect(stateRoot(fx.project, ".sieve/state", {})).toBe(join(fx.project, ".sieve/state"));
    expect(stateRoot(other, ".sieve/state", { SIEVE_STATE: "/somewhere" })).toBe("/somewhere");
  });

  it("a session opened in the worktree keeps its records with the main checkout's, naming the worktree", async () => {
    const wt: Fixture = { ...fx, project: other, env: { ...fx.env, SIEVE_PROJECT: other } };
    await call(wt, "Edit", "w1", { file_path: join(other, "notes.txt"), old_string: "x", new_string: "y" }, () => put(other, "notes.txt", "from the worktree\n"), { cwd: other });
    expect(existsSync(join(other, ".sieve", "state"))).toBe(false);
    const c = changeOf(fx, "w1");
    expect(c?.files.map((f) => f.path)).toEqual(["notes.txt"]);
    expect(c?.checkout?.toLowerCase()).toBe(other.replace(/\\/g, "/").toLowerCase());
    // The CLI reads the same records from either checkout.
    expect((await output(["changes", "--project", other], fx.env)).text).toContain("notes.txt");
    const fromMain = await output(["check", "--records", "--since", "2000-01-01", "--project", fx.project], fx.env);
    const fromWorktree = await output(["check", "--records", "--since", "2000-01-01", "--project", other], fx.env);
    expect(fromWorktree).toEqual(fromMain);
    expect(fromMain.text).toContain("notes.txt");
  });

  it("`sieve check --records --pr` run in the pull request's worktree finds the commits' records", async () => {
    // An origin, so the branch's commits are known without GitHub (gh can't answer for this repository).
    const bare = mkdtempSync(join(tmpdir(), "sieve-integrity-origin-"));
    made.push(bare);
    gitIn(bare, "init", "-q", "--bare");
    gitIn(fx.repo, "remote", "add", "origin", bare);
    gitIn(fx.repo, "push", "-q", "origin", "main");
    gitIn(fx.repo, "fetch", "-q", "origin");
    await call(fx, "Edit", "e1", { file_path: join(other, "notes.txt"), old_string: "x", new_string: "y" }, () => put(other, "notes.txt", "work for c-0a1b2c3d\n"));
    await call(fx, "Bash", "c1", { command: `git -C ${other.replace(/\\/g, "/")} commit -qam "notes (c-0a1b2c3d)"` }, () => gitIn(tree, "commit", "-qam", "notes (c-0a1b2c3d)"));
    const fromWorktree = await output(["check", "--records", "--pr", "999999", "--project", other], fx.env);
    expect(fromWorktree.text).not.toContain("has no record");
    expect(fromWorktree.text).toContain("1 committed change");
  });
});

// ----------------------------------------------------------------------------------------------- same-size rewrites

describe("a rewrite that keeps the size and an older time is still seen (B21, other shapes)", () => {
  const old = () => new Date(Date.now() - 7200_000);
  for (const top of [false, true]) {
    it(`a file in a folder, put back by a script (the project ${top ? "at the repository's top" : "in a folder of it"})`, async () => {
      const f = top ? await fixture(true) : fx;
      put(f.project, "deep/er/conf.ini", "a=1\n");
      utimesSync(join(f.project, "deep/er/conf.ini"), old(), old());
      await call(f, "Edit", "e0", { file_path: join(f.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(f.project, "notes.txt", "n2\n"));
      await call(f, "Bash", "b1", { command: "python restore.py" }, () => {
        put(f.project, "deep/er/conf.ini", "a=2\n");
        utimesSync(join(f.project, "deep/er/conf.ini"), old(), old());
      });
      expect(changeOf(f, "b1")?.diff).toContain("+a=2");
    });
  }

  it("a Write tool that puts the same-size content back with its old time", async () => {
    utimesSync(join(fx.project, "notes.txt"), old(), old());
    await call(fx, "Edit", "e0", { file_path: join(fx.project, "src/a.ts"), old_string: "x", new_string: "y" }, () => put(fx.project, "src/a.ts", "export const z = 1;\n"));
    await call(fx, "Write", "w1", { file_path: join(fx.project, "notes.txt"), content: "NOTES\n" }, () => {
      put(fx.project, "notes.txt", "NOTES\n");
      utimesSync(join(fx.project, "notes.txt"), old(), old());
    });
    expect(changeOf(fx, "w1")?.diff).toContain("+NOTES");
  });
});

// ----------------------------------------------------------------------------------------------- the store

describe("what the snapshot store keeps is recorded, binary content is left out, and the store can be cleaned (B17)", () => {
  const binary = (n: number, seed: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * seed + 7) % 256));

  it("a binary file already in the repository isn't left out while unchanged; changed, its new content is", async () => {
    put(fx.project, "img/logo.png", binary(300_000, 31));
    gitIn(fx.repo, "add", "-A");
    gitIn(fx.repo, "commit", "-qm", "logo");
    await call(fx, "Edit", "e0", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    const at = gitIn(fx.repo, "rev-parse", "HEAD:proj/img/logo.png").trim();
    const after = String(changeOf(fx, "e0")?.after);
    const env = { ...process.env, GIT_OBJECT_DIRECTORY: join(fx.root, "snapshots", "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: join(fx.repo, ".git", "objects") };
    expect(execFileSync("git", ["rev-parse", `${after}:img/logo.png`], { cwd: fx.repo, env, encoding: "utf8", windowsHide: true }).trim()).toBe(at);
    const was = storeSize(fx.root).bytes;
    await call(fx, "Bash", "b1", { command: "node draw.js" }, () => put(fx.project, "img/logo.png", binary(300_000, 37)));
    const c = changeOf(fx, "b1");
    expect(c?.left_out?.map((l) => [l.path, l.bytes])).toEqual([["img/logo.png", 300_000]]);
    expect(c?.store_note).toContain("left out of Sieve's snapshot store");
    expect(storeSize(fx.root).bytes - was).toBeLessThan(50_000);
  });

  it("new text content is stored whole (no cap) and the change says how much it put in the store", async () => {
    const text = Array.from({ length: 40_000 }, (_, i) => `line ${i} of the generated report ${i * 7919}`).join("\n");
    const was = storeSize(fx.root).bytes;
    await call(fx, "Bash", "b1", { command: "node report.js > out/report.txt" }, () => put(fx.project, "out/report.txt", text));
    const c = changeOf(fx, "b1");
    expect(c?.diff).toContain("+line 39999 of the generated report");
    const stored = c?.stored?.find((s) => s.path === "out/report.txt")?.bytes ?? 0;
    expect(stored).toBeGreaterThan(10_000);
    expect(storeSize(fx.root).bytes - was).toBeGreaterThanOrEqual(stored);
  });

  it("cleaning removes what nothing needs, and the next changes are still recorded exactly", async () => {
    for (let i = 0; i < 4; i++) await call(fx, "Bash", `b${i}`, { command: `node step.js ${i}` }, () => put(fx.project, `gen/${i}.txt`, `step ${i}\n`.repeat(200)));
    await call(fx, "Bash", "bin", { command: "node bin.js" }, () => put(fx.project, "gen/blob.bin", binary(100_000, 11)));
    const before = storeSize(fx.root);
    const got = cleanStore(fx.project, fx.root);
    expect(got.objects).toBeGreaterThan(0);
    expect(storeSize(fx.root).objects).toBe(before.objects - got.objects);
    await call(fx, "Bash", "b9", { command: "node step.js 9" }, () => put(fx.project, "gen/0.txt", "step zero, again\n"));
    expect(changeOf(fx, "b9")?.diff).toContain("+step zero, again");
    await call(fx, "Bash", "bin2", { command: "node bin.js 2" }, () => put(fx.project, "gen/blob.bin", binary(100_000, 13)));
    expect(changeOf(fx, "bin2")?.left_out?.[0]?.path).toBe("gen/blob.bin");
    // And the CLI says what is there.
    expect((await output(["store", "--project", fx.project], fx.env)).text).toMatch(/objects, \d+ bytes/);
  });
});

// ----------------------------------------------------------------------------------------------- unfinished calls

describe("a call that never got a result is closed as unfinished, not lost (L77, other cases)", () => {
  it("as soon as its result is in the transcript without a record (refused at the permission prompt), with what it changed", async () => {
    await pre(fx, "Bash", "b1", { command: "node migrate.js" });
    put(fx.project, "db/schema.sql", "create table t (id int);\n");
    said(fx, toolUse("b1"), toolResult("b1"));
    await call(fx, "Edit", "e2", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    const b1 = lines(fx).find((l) => l.id === "b1");
    expect(String(b1?.unfinished)).toContain("result is in the transcript");
    expect((b1?.files as { path: string }[]).map((f) => f.path)).toEqual(["db/schema.sql"]);
    expect(changeOf(fx, "e2")?.files.map((f) => f.path)).toEqual(["notes.txt"]);
    expect(pendingLeft(fx)).toEqual([]);
  });

  it("never while the transcript shows its request without a result (still waiting or running), however old", async () => {
    await pre(fx, "Bash", "b1", { command: "npm run long" });
    const file = join(fx.root, "A", "changes-pending", "b1.json");
    const at = new Date(Date.now() - 2 * UNFINISHED_AFTER_MS).toISOString();
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), at }));
    said(fx, toolUse("b1"));
    await call(fx, "Edit", "e2", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    expect(lines(fx).filter((l) => l.id === "b1")).toEqual([]);
    expect(pendingLeft(fx)).toEqual(["b1.json"]);
  });

  it("a sub-agent's call, by the sub-agent's own transcript beside the session's", async () => {
    await pre(fx, "Bash", "b1", { command: "node gen.js" }, { agent_id: "sub7" });
    mkdirSync(join(fx.repo, "t", "subagents"), { recursive: true });
    writeFileSync(join(fx.repo, "t", "subagents", "agent-sub7.jsonl"), `${JSON.stringify(toolUse("b1"))}\n${JSON.stringify(toolResult("b1"))}\n`);
    await call(fx, "Edit", "e2", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    expect(lines(fx).find((l) => l.id === "b1")?.agent).toEqual({ id: "sub7", type: null });
  });

  it("a call whose after-snapshot fails (its worktree removed while it ran) keeps its pending file, and is closed later", async () => {
    const tree = join(fx.project, "temp", "gone");
    gitIn(fx.repo, "worktree", "add", "-q", "-b", "gone", tree);
    const input = { file_path: join(tree, "proj", "notes.txt"), old_string: "x", new_string: "y" };
    await pre(fx, "Edit", "e1", input);
    gitIn(fx.repo, "worktree", "remove", "--force", tree);
    const out = await post(fx, "Edit", "e1", input);
    expect(String(out.systemMessage)).toContain("Sieve part failed");
    expect(pendingLeft(fx)).toEqual(["e1.json"]);
    said(fx, toolUse("e1", "Edit"), toolResult("e1"));
    await call(fx, "Edit", "e2", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    expect(String(lines(fx).find((l) => l.id === "e1")?.unfinished)).toContain("checkout is gone");
    expect(pendingLeft(fx)).toEqual([]);
  });
});

// ----------------------------------------------------------------------------------------------- coverage

describe("writes outside what Sieve records are marked as such (L78, other cases)", () => {
  const outsideOf = (id: string) => lines(fx).find((l) => l.id === id)?.outside as { path: string; why: string }[] | undefined;

  it("an Edit of a file outside the project's folder", async () => {
    await call(fx, "Edit", "e1", { file_path: join(fx.repo, "elsewhere.md"), old_string: "x", new_string: "y" }, () => writeFileSync(join(fx.repo, "elsewhere.md"), "x\n"));
    expect(outsideOf("e1")?.[0]?.why).toBe("outside the project");
  });

  it("PowerShell writing up the tree, and Bash writing into an ignored folder", async () => {
    await call(fx, "PowerShell", "p1", { command: "Set-Content -Path ..\\logs\\run.txt -Value done" }, () => put(fx.repo, "logs/run.txt", "done\n"));
    expect(outsideOf("p1")?.[0]?.why).toBe("outside the project");
    await call(fx, "Bash", "b1", { command: "node build.js > temp/build.log" }, () => put(fx.project, "temp/build.log", "built\n"));
    expect(outsideOf("b1")).toEqual([{ path: "temp/build.log", why: "ignored by git" }]);
  });

  it("a command that changed project files and also wrote outside: its change line names both", async () => {
    await call(fx, "Bash", "b1", { command: "node fix.js && echo done >> ../fix.log" }, () => {
      put(fx.project, "notes.txt", "fixed\n");
      writeFileSync(join(fx.repo, "fix.log"), "done\n");
    });
    expect(changeOf(fx, "b1")?.files.map((f) => f.path)).toEqual(["notes.txt"]);
    expect(outsideOf("b1")?.[0]?.path).toMatch(/fix\.log$/);
  });

  it("a command that may change files and changed nothing Sieve covers says so", async () => {
    await call(fx, "Bash", "b1", { command: "npm test" }, () => undefined);
    const line = lines(fx).find((l) => l.id === "b1");
    expect(line?.coverage).toBe("unseen");
    expect(String(line?.note)).toContain("isn't seen");
    // and it isn't a change for the records check
    const scope = changesScope(fx.root, fx.project, readChanges(fx.root), "x");
    expect(checkRecords(loadConfig(fx.project, fx.env), fx.root, scope).clean).toBe(true);
  });
});

// ----------------------------------------------------------------------------------------------- at once

describe("hooks at the same moment, mixed tools (separate hook processes, the built dist)", () => {
  const hook = (input: object): Promise<string> =>
    new Promise((resolve, reject) => {
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ...fx.env, SIEVE_PROJECT: fx.project };
      delete childEnv.CLAUDE_PROJECT_DIR;
      delete childEnv.SIEVE_STATE;
      const p = spawn(process.execPath, [HOOK_JS], { cwd: fx.project, env: childEnv, windowsHide: true });
      let out = "";
      p.stdout.on("data", (d) => (out += String(d)));
      p.on("error", reject);
      p.on("close", () => resolve(out));
      p.stdin.end(JSON.stringify(input));
    });

  it("shell commands and file tools at once, three rounds: one record each, nothing lost or left pending, no part failed", async () => {
    const outs: string[] = [];
    const all: { id: string; tool: string; file: string }[] = [];
    for (let r = 0; r < 3; r++) {
      const calls = Array.from({ length: 8 }, (_, i) => ({ id: `m${r}x${i}`, tool: i % 2 ? "Write" : "Bash", file: `mix/r${r}f${i}.txt` }));
      all.push(...calls);
      const event = (name: string, c: (typeof calls)[number]) => ({
        hook_event_name: name,
        session_id: "A",
        cwd: fx.project,
        transcript_path: fx.transcript,
        tool_name: c.tool,
        tool_use_id: c.id,
        tool_input: c.tool === "Write" ? { file_path: join(fx.project, c.file), content: c.id } : { command: `node write.js ${c.file}` },
        tool_response: {},
      });
      outs.push(...(await Promise.all(calls.map((c) => hook(event("PreToolUse", c))))));
      for (const c of calls) put(fx.project, c.file, `${c.id}\n`);
      outs.push(...(await Promise.all(calls.map((c) => hook(event("PostToolUse", c))))));
    }
    expect(outs.filter((o) => o.includes("part failed"))).toEqual([]);
    const got = lines(fx);
    for (const c of all) {
      const mine = got.filter((l) => l.id === c.id && !l.note);
      expect(mine, c.id).toHaveLength(1);
      const paths = (mine[0]!.files as { path: string }[]).map((f) => f.path);
      if (c.tool === "Write") expect(paths, c.id).toEqual([c.file]);
      else expect(paths, c.id).toContain(c.file);
    }
    expect(pendingLeft(fx)).toEqual([]);
    expect(existsSync(join(fx.root, "errors.log")) ? readFileSync(join(fx.root, "errors.log"), "utf8") : "").toBe("");
  }, 300_000);
});

// ----------------------------------------------------------------------------------------------- damage

describe("a damaged records file is reported, never read as clean (B61, other cases)", () => {
  it("a line cut short in the commits' file is named; setting it aside moves it and the check stops naming it", async () => {
    mkdirSync(fx.root, { recursive: true });
    writeFileSync(join(fx.root, "links.jsonl"), `{"at":"2026-11-23T10:00:00Z","session":"A","commit":"abc","subject":"s","files":[],"items":[],"changes":[]}\n{"at":"2026-11-23T10:01:00Z","sess`);
    const first = await output(["check", "--records", "--since", "2000-01-01", "--project", fx.project], fx.env);
    expect(first.code).toBe(1);
    expect(first.text).toMatch(/links\.jsonl has 1 unreadable line \(line 2\)/);
    const second = await output(["check", "--records", "--set-aside-damage", "--since", "2000-01-01", "--project", fx.project], fx.env);
    expect(second.text).toContain("set aside 1 unreadable line");
    expect(second.text).not.toMatch(/unreadable line \(line/);
    expect(readFileSync(join(fx.root, "links.jsonl.damaged"), "utf8")).toContain('"line":2');
    expect(readLinks(fx.root).map((l) => l.commit)).toEqual(["abc"]);
  });

  it("one null-filled line among good ones in a session's changes is named by its number", async () => {
    await call(fx, "Edit", "e1", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n2\n"));
    appendFileSync(join(fx.root, "A", "changes.jsonl"), `${"\u0000".repeat(40)}\n`);
    await call(fx, "Edit", "e2", { file_path: join(fx.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(fx.project, "notes.txt", "n3\n"));
    const report = checkRecords(loadConfig(fx.project, fx.env), fx.root, changesScope(fx.root, fx.project, readChanges(fx.root), "x"));
    expect(report.clean).toBe(false);
    expect(report.problems.join("\n")).toMatch(/changes\.jsonl has 1 unreadable line \(line 2\)/);
  });
});

// ----------------------------------------------------------------------------------------------- one cause

describe("one cause is reported once, with its changes under it (S126, other cases)", () => {
  const edit = (id: string, path: string) => call(fx, "Edit", id, { file_path: join(fx.project, path), old_string: "x", new_string: "y" }, () => put(fx.project, path, `${id}\n`));

  it("a recorded commit that named no reason: one problem naming the commit and its three changes", async () => {
    for (const [i, p] of ["a.md", "b.md", "c.md"].entries()) await edit(`e${i}`, `docs/${p}`);
    await call(fx, "Bash", "c1", { command: 'git commit -qam "docs" && git add -A && git commit -qm "docs"' }, () => {
      gitIn(fx.repo, "add", "-A");
      gitIn(fx.repo, "commit", "-qm", "docs");
    });
    const sha = gitIn(fx.repo, "rev-parse", "HEAD").trim();
    const report = checkRecords(loadConfig(fx.project, fx.env), fx.root, commitScope(loadConfig(fx.project, fx.env), fx.root, [sha], fx.project));
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]).toContain(sha.slice(0, 8));
    for (const id of ["e0", "e1", "e2"]) expect(report.problems[0]).toContain(`change ${id} `);
  });

  it("two hand-made commits: two problems, each with its own changes", async () => {
    await edit("e0", "docs/a.md");
    await edit("e1", "docs/b.md");
    gitIn(fx.repo, "add", "-A");
    gitIn(fx.repo, "commit", "-qm", "first by hand");
    await edit("e2", "docs/c.md");
    await edit("e3", "docs/d.md");
    gitIn(fx.repo, "add", "-A");
    gitIn(fx.repo, "commit", "-qm", "second by hand");
    const report = checkRecords(loadConfig(fx.project, fx.env), fx.root, changesScope(fx.root, fx.project, readChanges(fx.root), "x"));
    const outside = report.problems.filter((p) => p.includes("outside a recorded commit"));
    expect(outside).toHaveLength(2);
    expect(outside.find((p) => p.includes("first by hand"))).toMatch(/change e0 .*change e1 /);
    expect(outside.find((p) => p.includes("second by hand"))).toMatch(/change e2 .*change e3 /);
  });
});

// ----------------------------------------------------------------------------------------------- copies

describe("records in the project's other copies are searched, or the answer says they weren't (L65, L70, other cases)", () => {
  it("a pull request's commit checked in a clone (the project at the repository's top) is found in the original's records", async () => {
    const f = await fixture(true);
    await call(f, "Edit", "e1", { file_path: join(f.project, "notes.txt"), old_string: "x", new_string: "y" }, () => put(f.project, "notes.txt", "for c-0a1b2c3d\n"));
    await call(f, "Bash", "c1", { command: 'git commit -qam "notes (c-0a1b2c3d)"' }, () => gitIn(f.repo, "commit", "-qam", "notes (c-0a1b2c3d)"));
    const sha = gitIn(f.repo, "rev-parse", "HEAD").trim();
    const clone = `${f.repo}-clone`;
    made.push(clone);
    execFileSync("git", ["clone", "-q", f.repo, clone], { windowsHide: true });
    mkdirSync(join(clone, ".sieve", "config"), { recursive: true });
    for (const n of ["hooks.json", "settings.json"]) writeFileSync(join(clone, ".sieve", "config", n), readFileSync(join(f.project, ".sieve", "config", n)));
    const cloneRoot = join(clone, ".sieve", "state");
    const config = loadConfig(clone, f.env);
    const alone = checkRecords(config, cloneRoot, commitScope(config, cloneRoot, [sha], clone, "x", []));
    expect(alone.problems.join("\n")).toContain("has no record");
    expect(alone.note).toMatch(/copies on other machines .* weren't searched/);
    const copies = otherCopies(clone, cloneRoot, f.env);
    expect(copies.map((c) => c.project.toLowerCase())).toEqual([f.project.toLowerCase()]);
    const found = commitScope(config, cloneRoot, [sha], clone, "x", copies);
    expect(found.unrecorded).toEqual([]);
    expect(found.committed.map((c) => c.id)).toEqual(["e1"]);
  });

  it("another project (a different repository) registered in the same place is never taken for a copy", async () => {
    // (Its first commit differs: two repositories made in the same second with the same files would share it, and be
    // one project's copies by git's own account.)
    const g = await fixture(false, "temp/\nbuild/\n");
    register(g.project, g.root, fx.env);
    expect(Object.keys(JSON.parse(readFileSync(join(String(fx.env.SIEVE_HOME), "projects.json"), "utf8")))).toHaveLength(2);
    expect(otherCopies(fx.project, fx.root, fx.env)).toEqual([]);
    expect(otherCopies(g.project, g.root, fx.env)).toEqual([]);
  });

  it("`sieve where` in a copy with no copies registered says that copies elsewhere weren't searched", async () => {
    const out = await output(["where", "r-0a1b2c3d", "--project", fx.project], fx.env);
    expect(out.text).toMatch(/No code is tied to it on record/);
    expect(out.text).toMatch(/this copy only; copies on other machines/);
    expect(statSync(fx.root).isDirectory()).toBe(true);
  });
});

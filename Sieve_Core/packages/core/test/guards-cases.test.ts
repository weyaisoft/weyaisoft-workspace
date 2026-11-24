// The guards extension on other wordings and layouts than the reference's fault tests (2026-11-24: S18, S20, S22,
// S24, L80, and the live faults with 2>/dev/null in a subshell), and the foreground guard the owner confirmed
// (c-05b5104c), tested with the agent doing nothing special: a plain call, as Claude Code or T3 makes it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookContext, type HookInput } from "../src/hook.js";
import { expandVariables, parts } from "../src/extensions/guards/index.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const ROOT = parse(tmpdir()).root;
const OUTSIDE = join(ROOT, "sieve-guards-outside");
const REPO = join(ROOT, "sieve-guards-work", "repo");
const HOME = join(ROOT, "sieve-guards-home");

let dir: string;
let env: NodeJS.ProcessEnv;
let folder: string;
let n = 0;

const on = (guards: Record<string, unknown> = {}) => {
  mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
  writeFileSync(join(dir, ".sieve", "config", "settings.json"), JSON.stringify({ extensions: { guards: { enabled: true } }, guards }));
};
const ctx = (project = REPO): HookContext => ({ deadlineMs: Infinity, home: HOME, host: "test", calls: [], project, root: join(dir, ".sieve", "state") });
/**
 * The guard's verdict on one call, as a fresh session would see it: an agent call let through counts as running until
 * its result, so each call here starts with none on record (what runs alongside is given by the transcript).
 */
function guard(tool: string, toolInput: Record<string, unknown>, extra: Partial<HookInput> = {}, project = REPO): string | null {
  rmSync(join(folder, "guards.json"), { force: true });
  const input: HookInput = { hook_event_name: "PreToolUse", session_id: "S", cwd: project, tool_name: tool, tool_input: toolInput, tool_use_id: `toolu_c${n++}`, ...extra };
  const out = parts["guards.check"]!.onTool!(loadConfig(dir, env), folder, input, ctx(project));
  return typeof out === "string" ? out : null;
}
const bash = (command: string) => guard("Bash", { command });
const ps = (command: string) => guard("PowerShell", { command });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-guards-cases-"));
  env = { SIEVE_HOME: join(dir, "sievehome"), HOME, PATH: process.env.PATH };
  folder = join(dir, ".sieve", "state", "S");
  on();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a force-push held in a variable, and branch protection (S18)", () => {
  it("reads a refspec or a force flag the same command put in a variable, in Bash and PowerShell", () => {
    for (const command of [
      'R="+refs/heads/*:refs/heads/*"; git push origin "$R"',
      "REF=+main && git push origin ${REF}",
      "export SPEC='+HEAD:refs/heads/release'; git push origin $SPEC",
      "F=--force; git push $F origin main",
    ]) {
      expect(bash(command), command).toMatch(/guards_force_push/);
    }
    expect(ps('$R = "+main"; git push origin $R')).toMatch(/guards_force_push/);
  });

  it("doesn't read a variable the command doesn't set, nor one holding an ordinary refspec", () => {
    for (const command of ['git push origin "$BRANCH"', 'B=main; git push origin "$B"', 'MSG="+1 to that"; git commit -m "$MSG"']) {
      expect(bash(command), command).toBeNull();
    }
    expect(expandVariables('B=main; git push origin "$B" "$OTHER"')).toBe('B=main; git push origin main "$OTHER"');
  });

  it("stops changing branch protection or a ruleset through gh api, and lets reading them through", () => {
    for (const command of [
      "gh api --method DELETE /repos/o/r/branches/main/protection",
      "gh api repos/o/r/branches/release/protection/required_pull_request_reviews -X DELETE",
      "gh api -X PUT repos/o/r/branches/main/protection --input open.json",
      "gh api -X DELETE repos/o/r/rulesets/7",
    ]) {
      expect(bash(command), command).toMatch(/guards_force_push[\s\S]*protection/);
    }
    for (const command of ["gh api repos/o/r/branches/main/protection", "gh api repos/o/r/rulesets", "gh api -X DELETE repos/o/r/issues/comments/9"]) {
      expect(bash(command), command).toBeNull();
    }
  });
});

describe("what rewrite tools may do without rewriting (S20)", () => {
  it("lets help, version, dry runs and analysis through, and stops the rewrites themselves", () => {
    for (const command of ["git filter-repo -h", "git filter-repo --analyze --force", "git-filter-repo --dry-run --path a.txt --invert-paths", "bfg --version", "java -jar tools/bfg-1.14.0.jar -h", "git filter-branch -h"]) {
      expect(bash(command), command).toBeNull();
    }
    for (const command of ["git filter-repo --path a.txt --invert-paths --force", "bfg --replace-text passwords.txt", "java -jar bfg.jar --delete-folders .secrets", "git filter-branch --index-filter 'git rm --cached -q x' HEAD"]) {
      expect(bash(command), command).toMatch(/guards_history_rewrite/);
    }
  });
});

describe("the repository is its top and every worktree of it (S22, S24)", () => {
  const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd, windowsHide: true, stdio: "ignore" });
  /** Only the area's own fake temp folder counts as temp, so nothing is let through merely as temp. */
  function withFakeTemp<T>(root: string, run: () => T): T {
    const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
    process.env.TEMP = process.env.TMP = process.env.TMPDIR = join(root, "faketemp");
    try {
      return run();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }

  it("lets a session write into a worktree of its repository kept in another folder, by file tool and shell, and back", () => {
    const root = mkdtempSync(join(tmpdir(), "sieve-guards-repo-"));
    try {
      const main = join(root, "checkouts", "main");
      mkdirSync(main, { recursive: true });
      gitIn(main, "init", "-q", "-b", "main");
      writeFileSync(join(main, "a.ts"), "x\n");
      gitIn(main, "add", "-A");
      gitIn(main, "commit", "-q", "-m", "start");
      const wt = join(root, "elsewhere", "wt-fix");
      gitIn(main, "worktree", "add", "-q", wt, "-b", "fix");
      withFakeTemp(root, () => {
        expect(guard("Edit", { file_path: join(wt, "a.ts"), old_string: "x", new_string: "y" }, {}, main)).toBeNull();
        expect(guard("Bash", { command: `cp a.ts ${join(wt, "b.ts").replace(/\\/g, "/")}` }, {}, main)).toBeNull();
        expect(guard("Write", { file_path: join(main, "c.ts"), content: "x" }, {}, wt)).toBeNull();
        // a folder beside them that is no checkout of it is still outside
        expect(guard("Write", { file_path: join(root, "elsewhere", "notes.txt"), content: "x" }, {}, main)).toMatch(/guards_outside_writes/);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("lets a session started in a subfolder write elsewhere in the repository, and nowhere outside it", () => {
    const root = mkdtempSync(join(tmpdir(), "sieve-guards-repo-"));
    try {
      const repo = join(root, "mono");
      const sub = join(repo, "projects", "api");
      mkdirSync(sub, { recursive: true });
      gitIn(repo, "init", "-q", "-b", "main");
      withFakeTemp(root, () => {
        expect(guard("Write", { file_path: join(repo, "projects", "web", "x.ts"), content: "x" }, {}, sub)).toBeNull();
        expect(guard("Bash", { command: "echo hi > ../../README.md" }, {}, sub)).toBeNull();
        expect(guard("Write", { file_path: join(root, "other-repo", "x.ts"), content: "x" }, {}, sub)).toMatch(/guards_outside_writes/);
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads 2>/dev/null inside a subshell, a command substitution or backticks as no write (found live, 2026-11-24)", () => {
    for (const command of [
      "(cd D:/Projects/x && ls 2>/dev/null)",
      "head=$(cd /d/Projects/x && git rev-parse HEAD 2>/dev/null)",
      "echo `git -C /d/x rev-parse HEAD 2>/dev/null`",
      "(cd /tmp && ls >/dev/null 2>&1); echo done",
    ]) {
      expect(bash(command), command).toBeNull();
    }
    // a cd inside a subshell doesn't move the folder of what comes after it
    const out = OUTSIDE.replace(/\\/g, "/");
    expect(bash(`(cd ${out}) && echo x > notes.txt`)).toBeNull();
    expect(bash(`cd ${out} && echo x > notes.txt`)).toMatch(/guards_outside_writes/);
  });
});

describe("a brief's code that its words forbid (L80)", () => {
  it("lets a brief through that forbids a detaching command, however it says so", () => {
    for (const prompt of [
      "Avoid `npm run dev &`: use run_in_background.",
      "Run the build. Do NOT use `nohup make &` or anything like it.",
      "Don't run this:\n```\nnohup python train.py &\n```\nUse the tracked background run instead.",
      "Run it without `setsid -f node x.js`.",
    ]) {
      expect(guard("Agent", { description: "x", prompt }), prompt).toBeNull();
    }
  });

  it("still stops a brief that asks for one, also after a sentence that forbids something else", () => {
    for (const prompt of [
      "Never push to main. Then start the server with `npm run dev &` and report the port.",
      "Run:\n```\nnohup ./serve.sh > log 2>&1 &\n```",
      "Start `setsid -f node watcher.js` once the build passes.",
    ]) {
      expect(guard("mcp__t3-code__delegate_task", { task: prompt }), prompt).toMatch(/guards_detached/);
    }
  });
});

describe("a sub-agent in the foreground (c-05b5104c)", () => {
  function transcript(lines: number): string {
    const all = readFileSync(join(FIXTURES, "guards-agents.jsonl"), "utf8").split("\n").filter(Boolean).slice(0, lines);
    const path = join(dir, "projects", "S.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, all.length ? `${all.join("\n")}\n` : "");
    return path;
  }
  const quiet = () => transcript(0);

  it("stops a foreground Agent call while another agent runs, and tells the agent to run it in the background", () => {
    const reason = guard("Agent", { description: "look up", prompt: "Find where loadConfig is defined.", run_in_background: false }, { transcript_path: transcript(2) });
    expect(reason).toMatch(/guards_foreground/);
    expect(reason).toMatch(/1 other agent is running/);
    expect(reason).toMatch(/run_in_background: true/);
  });

  it("stops a foreground Agent call whose brief is long work, with nothing else running", () => {
    for (const prompt of ["Run the full test suite and fix what fails.", "Benchmark the judge on the 60 cases, 10 times each.", "Implement the parser change with its tests."]) {
      expect(guard("Agent", { description: "work", prompt, run_in_background: false }, { transcript_path: quiet() }), prompt).toMatch(/guards_foreground[\s\S]*long work/);
    }
  });

  it("stops a T3 delegate that waits (mode wait) for long work or beside a running agent, telling it to use mode async", () => {
    expect(guard("mcp__t3-code__delegate_task", { task: "Run npm test and report.", mode: "wait" }, { transcript_path: quiet() })).toMatch(/guards_foreground[\s\S]*mode "async"/);
    expect(guard("mcp__t3-code__delegate_task", { task: "Read the README.", mode: "wait" }, { transcript_path: transcript(2) })).toMatch(/guards_foreground/);
  });

  it("lets through a short foreground look-up with nothing else running, any background run, and a brief that only forbids long work", () => {
    expect(guard("Agent", { description: "look up", prompt: "Find where loadConfig is defined and tell me its file.", run_in_background: false }, { transcript_path: quiet() })).toBeNull();
    expect(guard("Agent", { description: "suite", prompt: "Run the full test suite.", run_in_background: true }, { transcript_path: transcript(2) })).toBeNull();
    // Claude Code's Agent runs in the background unless told otherwise, and T3's delegate_task is async by default.
    expect(guard("Agent", { description: "suite", prompt: "Run the full test suite." }, { transcript_path: transcript(2) })).toBeNull();
    expect(guard("mcp__t3-code__delegate_task", { task: "Run npm test and report." }, { transcript_path: quiet() })).toBeNull();
    expect(guard("Agent", { description: "x", prompt: "Don't run the full test suite; only read src/hook.ts.", run_in_background: false }, { transcript_path: quiet() })).toBeNull();
  });

  it("is switched by settings.guards.foreground, and runs in the hook when the extension is on", async () => {
    on({ foreground: false });
    expect(guard("Agent", { description: "w", prompt: "Run the full test suite.", run_in_background: false }, { transcript_path: quiet() })).toBeNull();
    on();
    const out = await handle(
      { hook_event_name: "PreToolUse", session_id: "S", cwd: dir, transcript_path: quiet(), tool_name: "Agent", tool_input: { description: "w", prompt: "Run the full test suite.", run_in_background: false }, tool_use_id: `toolu_h${n++}` },
      env,
    );
    expect(out).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(String((out.hookSpecificOutput as { permissionDecisionReason?: string }).permissionDecisionReason)).toMatch(/guards_foreground/);
  });
});

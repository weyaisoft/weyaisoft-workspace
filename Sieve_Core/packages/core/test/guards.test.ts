// The guards extension (owner, 2026-11-22, Extensions item 3): before a tool call it stops what the hard rules in
// CLAUDE.md forbid (force-push, history rewrite, writes outside the repository, more than three sub-agents or delegates
// at once, detached runs). The owner's yes to a read-back naming a stopped call lets that one call through.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkConfig } from "../src/check.js";
import { loadConfig, type Config } from "../src/config.js";
import { runExamples } from "../src/examples.js";
import { handle, type HookContext, type HookInput } from "../src/hook.js";
import { metrics, parts, runningDelegates } from "../src/extensions/guards/index.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
// Paths that are only named, never written: outside the temp folder, so only the guard's own allowances apply.
const ROOT = parse(tmpdir()).root;
const OUTSIDE = join(ROOT, "sieve-guards-outside");
const REPO = join(ROOT, "sieve-guards-work", "repo");
const HOME = join(ROOT, "sieve-guards-home");

let dir: string;
let env: NodeJS.ProcessEnv;
let folder: string;
let n = 0;

function layer(settings: Record<string, unknown>): void {
  mkdirSync(join(dir, ".sieve", "config"), { recursive: true });
  writeFileSync(join(dir, ".sieve", "config", "settings.json"), JSON.stringify(settings));
}
const on = (guards: Record<string, unknown> = {}) => layer({ extensions: { guards: { enabled: true } }, guards });

function ctx(): HookContext {
  return { deadlineMs: Infinity, home: HOME, host: "test", calls: [], project: REPO, root: join(dir, ".sieve", "state") };
}

/** The guard's verdict on one call: the reason it stops it, or null. */
function guard(tool: string, toolInput: Record<string, unknown>, extra: Partial<HookInput> = {}, config: Config = loadConfig(dir, env)): string | null {
  const input: HookInput = { hook_event_name: "PreToolUse", session_id: "S", cwd: REPO, tool_name: tool, tool_input: toolInput, tool_use_id: `toolu_test${n++}`, ...extra };
  const out = parts["guards.check"]!.onTool!(config, folder, input, ctx());
  return typeof out === "string" ? out : null;
}
const bash = (command: string, extra: Partial<HookInput> = {}) => guard("Bash", { command }, extra);
const ps = (command: string) => guard("PowerShell", { command });

function confirm(readback: string, at: Date): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: at.toISOString() }] }));
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sieve-guards-"));
  env = { SIEVE_HOME: join(dir, "sievehome"), HOME: HOME, PATH: process.env.PATH };
  folder = join(dir, ".sieve", "state", "S");
  on();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("guards: force-push", () => {
  it("stops a force-push however it is written, in Bash and PowerShell", () => {
    for (const command of [
      "git push --force",
      "git push -f origin main",
      "git push origin main --force-with-lease",
      "git push --force-with-lease=main:abc123 origin main",
      "git push origin +main",
      "git push origin '+HEAD:refs/heads/main'",
      "cd /d/Projects/repo && git push -uf origin feature",
      "git -C \"D:\\Projects\\my repo\" push --force origin main",
      "npm test; git push --mirror",
    ]) {
      expect(bash(command), command).toMatch(/guards_force_push/);
    }
    expect(ps("Set-Location D:\\Projects\\repo; git push origin main -f")).toMatch(/guards_force_push/);
    expect(ps("git -C D:\\Projects\\repo push --force-with-lease")).toMatch(/guards_force_push/);
  });

  it("lets ordinary pushes through, and a commit message that only mentions one", () => {
    for (const command of [
      "git push origin main",
      "git push -u origin sieve/guards",
      "git push --follow-tags origin main",
      "git push origin feature-fix",
      "git commit -m \"we never git push -f here\" && git push origin main",
      "git push origin main && echo -f",
      "git fetch --force origin",
    ]) {
      expect(bash(command), command).toBeNull();
    }
  });
});

describe("guards: history rewrite", () => {
  it("stops filter-branch, filter-repo, reflog expire and deleting a branch's ref", () => {
    for (const command of [
      "git filter-branch --tree-filter 'rm -f secrets.txt' HEAD",
      "git filter-repo --path secrets.txt --invert-paths",
      "git reflog expire --expire=now --all && git gc --prune=now",
      "git reflog delete HEAD@{1}",
      "git update-ref -d refs/heads/feature",
      "cd repo; git -C sub update-ref -d refs/heads/main",
      "java -jar bfg-1.14.0.jar --strip-blobs-bigger-than 100M",
    ]) {
      expect(bash(command), command).toMatch(/guards_history_rewrite/);
    }
    expect(ps("git filter-repo --force")).toMatch(/guards_history_rewrite/);
  });

  // Rebase, amend and reset only move this checkout's own branch: an unpushed branch is ordinary work, and publishing
  // a rewritten one needs a force-push, which the force-push guard stops; the old commits stay in the reflog, and
  // clearing that is stopped too.
  it("lets rebase, amend and reset --hard through", () => {
    for (const command of [
      "git rebase origin/main",
      "git rebase --onto main topic~2 topic",
      "git commit --amend --no-edit",
      "git reset --hard origin/main",
      "git reset --hard HEAD~1",
      "git reflog",
      "git reflog show --date=iso",
      "git update-ref -d refs/remotes/origin/old",
      "git log --grep=filter-branch",
      "git branch -d merged-topic",
    ]) {
      expect(bash(command), command).toBeNull();
    }
  });
});

describe("guards: writes outside the repository", () => {
  it("stops a file tool writing outside the project", () => {
    for (const tool of ["Write", "Edit", "MultiEdit"]) {
      expect(guard(tool, { file_path: join(OUTSIDE, "notes.md"), content: "x" }), tool).toMatch(/guards_outside_writes/);
    }
    expect(guard("NotebookEdit", { notebook_path: join(OUTSIDE, "a.ipynb"), new_source: "x" })).toMatch(/guards_outside_writes/);
    // a relative path is taken from the session's folder
    expect(guard("Write", { file_path: join("..", "other", "x.ts"), content: "x" })).toMatch(/guards_outside_writes/);
    // a sibling folder whose name starts with the project's is still outside
    expect(guard("Write", { file_path: join(`${REPO}-old`, "x.ts"), content: "x" })).toMatch(/guards_outside_writes/);
  });

  it("lets file tools write in the project, the temp folder, Claude Code's memory and plans, and the paths a layer lists", () => {
    expect(guard("Write", { file_path: join(REPO, "src", "a.ts"), content: "x" })).toBeNull();
    expect(guard("Write", { file_path: "src/a.ts", content: "x" })).toBeNull();
    expect(guard("Write", { file_path: join(tmpdir(), "claude", "abc", "scratchpad", "probe.mjs"), content: "x" })).toBeNull();
    expect(guard("Write", { file_path: join(HOME, ".claude", "projects", "D--Projects-x", "memory", "MEMORY.md"), content: "x" })).toBeNull();
    expect(guard("Write", { file_path: join(HOME, ".claude", "plans", "plan.md"), content: "x" })).toBeNull();
    // Claude Code's other files are not
    expect(guard("Write", { file_path: join(HOME, ".claude", "settings.json"), content: "{}" })).toMatch(/guards_outside_writes/);
    expect(guard("Write", { file_path: join(HOME, ".claude", "projects", "D--Projects-x", "session.jsonl"), content: "" })).toMatch(/guards_outside_writes/);
    on({ allowed_paths: [join(ROOT, "scratch"), "~/notes"] });
    expect(guard("Write", { file_path: join(ROOT, "scratch", "run", "out.txt"), content: "x" })).toBeNull();
    expect(guard("Write", { file_path: join(HOME, "notes", "today.md"), content: "x" })).toBeNull();
    expect(guard("Write", { file_path: join(ROOT, "scratchy", "out.txt"), content: "x" })).toMatch(/guards_outside_writes/);
  });

  it("stops shell commands that write to an absolute path outside, as a best effort", () => {
    const out = join(OUTSIDE, "log.txt");
    for (const command of [
      `echo hi > "${out}"`,
      `npm test 2>> ${out}`,
      `cat a.txt | tee -a ${out}`,
      `cp dist/app.js ${OUTSIDE}`,
      `mv ${out} ./log.txt`,
      `mkdir -p ${OUTSIDE}`,
      `rm -rf ${OUTSIDE}`,
      `curl -sL https://example.com/x -o ${out}`,
      "echo x > ~/.bashrc",
      "touch $HOME/.profile",
    ]) {
      expect(bash(command), command).toMatch(/guards_outside_writes/);
    }
    for (const command of [
      `Set-Content -Path "${out}" -Value hi`,
      `Get-Content a.txt | Out-File ${out}`,
      `Copy-Item dist\\app.js -Destination ${OUTSIDE}`,
      `Remove-Item -Recurse -Force ${OUTSIDE}`,
      `Invoke-WebRequest https://example.com/x -OutFile ${out}`,
      "New-Item -ItemType File $env:USERPROFILE\\x.txt",
    ]) {
      expect(ps(command), command).toMatch(/guards_outside_writes/);
    }
  });

  it("lets shell commands write in the project and temp, read from outside, and discard output", () => {
    for (const command of [
      "echo hi > out.txt",
      "npm test > test.log 2>&1",
      "git status 2>/dev/null",
      `cat ${join(OUTSIDE, "a.txt")} > copy.txt`,
      `cp ${join(OUTSIDE, "a.txt")} ./a.txt`,
      `echo x > ${join(tmpdir(), "x.txt")}`,
      `node -e "const f = (a) => a > 1"`,
      `grep -r "x" ${OUTSIDE}`,
    ]) {
      expect(bash(command), command).toBeNull();
    }
    expect(ps("git status > $null")).toBeNull();
    // Found replaying this repo's transcripts: a later git -C doesn't move the Remove-Item before it, and
    // -ErrorAction's value is not a path.
    expect(ps(`Remove-Item "${join(REPO, "temp", "wt")}" -Recurse -Force -Confirm:$false -ErrorAction SilentlyContinue; git -C "${dirname(REPO)}" status --short`)).toBeNull();
    // a cd only moves what comes after it
    expect(bash(`echo x > notes.txt; cd ${OUTSIDE} && ls`)).toBeNull();
    expect(bash(`cd ${OUTSIDE} && echo x > notes.txt`)).toMatch(/guards_outside_writes/);
    expect(ps(`Set-Location ${OUTSIDE}; Remove-Item -Recurse build`)).toMatch(/guards_outside_writes/);
    expect(ps(`Get-Content ${join(OUTSIDE, "a.txt")} | Select-String x`)).toBeNull();
    expect(ps(`Set-Content -Path notes.txt -Value "${OUTSIDE}"`)).toBeNull();
  });
});

describe("guards: detached runs", () => {
  it("stops nohup, setsid, disown, a trailing &, start /b, Start-Process without -Wait, screen and tmux", () => {
    for (const command of [
      "nohup node server.js > server.log 2>&1 &",
      "FOO=1 nohup ./run.sh",
      "setsid -f node watcher.js",
      "npm run dev &",
      "node server.js > out.log 2>&1 &",
      "sleep 600 & echo started",
      "(cd app && npm start &)",
      "long-task & disown",
      "cmd /c start /b node server.js",
      "screen -dmS work ./run.sh",
      "tmux new-session -d -s work ./run.sh",
    ]) {
      expect(bash(command), command).toMatch(/guards_detached/);
    }
    expect(ps("Start-Process node -ArgumentList server.js")).toMatch(/guards_detached/);
    expect(ps("Start-Process -FilePath node -NoNewWindow -ArgumentList 'a b'")).toMatch(/guards_detached/);
  });

  it("lets &&, redirections, PowerShell's call operator and a waited Start-Process through", () => {
    for (const command of [
      "npm test && npm run build",
      "node x.js > out.log 2>&1",
      "make &> build.log",
      "ls |& tee out.txt",
      'curl "https://example.com/?a=1&b=2"',
      "git commit -m \"build & test\"",
      "echo nohup",
    ]) {
      expect(bash(command), command).toBeNull();
    }
    expect(ps("& git status")).toBeNull();
    expect(ps("$out = & git status")).toBeNull();
    expect(ps("Start-Process msiexec -ArgumentList '/i x.msi' -Wait")).toBeNull();
    // Found replaying 252,025 real commands from every project's transcripts (2026-11-22): the call operator at the
    // start of a line, an escaped \&, background jobs the same command waits for, a Start-Process it waits on, and
    // Start-Process as a word grep looks for.
    expect(ps("Set-Location D:\\Projects\\x\n& $py -m pytest -x")).toBeNull();
    expect(ps("foreach ($p in 1,2) { Write-Output $p }\n& 'C:\\tools\\run.ps1' -n 3")).toBeNull();
    expect(bash("gh api repos/o/r/issues?state=all\\&per_page=1 -q '.[0].number'")).toBeNull();
    expect(bash("for j in 1 2 3 4; do ( npm test > /tmp/u$j.log 2>&1 ) & done; wait; grep -l FAIL /tmp/u*.log")).toBeNull();
    expect(ps("$p = Start-Process node -ArgumentList x.js -PassThru -WindowStyle Hidden; $p.WaitForExit(); $p.ExitCode")).toBeNull();
    expect(ps("$p = Start-Process node -ArgumentList x.js -PassThru; Wait-Process -Id $p.Id")).toBeNull();
    expect(bash("grep -n Start-Process setup.ps1 && scp setup.ps1 host:/tmp/")).toBeNull();
    // still stopped: left going, or waited for something else
    expect(bash("(npm install --silent > /dev/null 2>&1 &) ; cat package.json")).toMatch(/guards_detached/);
    expect(bash("$A wait-for-device 2>/dev/null & sleep 0")).toMatch(/guards_detached/);
    expect(ps("$p = Start-Process ssh -ArgumentList '-N','host' -PassThru -WindowStyle Hidden; $p.Id")).toMatch(/guards_detached/);
    expect(bash("FOO=1 nohup ./run.sh & wait")).toMatch(/guards_detached/);
    // Claude Code's own background run is tracked, not detached
    expect(guard("Bash", { command: "npm run build", run_in_background: true })).toBeNull();
  });

  it("stops a detached run asked for in a sub-agent's or delegate's brief, not one the brief only names", () => {
    expect(guard("Agent", { description: "x", prompt: "Start the dev server with `npm run dev &` and then test it." })).toMatch(/guards_detached/);
    expect(guard("mcp__t3-code__delegate_task", { task: "Run this:\n```\nnohup python train.py > train.log 2>&1\n```\n" })).toMatch(/guards_detached/);
    const brief =
      "5. **Detached runs:** `nohup`, `setsid`, `disown`, a trailing single `&` (not `&&`, not `2>&1`), `start /b`, and PowerShell `Start-Process` without `-Wait`. R&D notes.";
    expect(guard("Agent", { description: "x", prompt: brief })).toBeNull();
    expect(guard("mcp__t3-code__delegate_task", { task: "Long runs are your own tracked task (run_in_background), never detached." })).toBeNull();
  });
});

describe("guards: at most three sub-agents or delegates at once", () => {
  /** A transcript made of the first `lines` entries of a fixture, in the session's own folder layout. */
  function transcript(name: string, lines: number, extra: object[] = []): string {
    const all = readFileSync(join(FIXTURES, name), "utf8").split("\n").filter(Boolean).slice(0, lines);
    const path = join(dir, "projects", "S.jsonl");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, [...all, ...extra.map((e) => JSON.stringify(e))].join("\n") + "\n");
    return path;
  }
  /** One more launch, as a fresh session would see it: a call let through is counted as running until its result. */
  const once = (verdict: string | null) => {
    rmSync(join(folder, "guards.json"), { force: true });
    return verdict;
  };
  const agent = (path: string) => once(guard("Agent", { description: "a fourth", prompt: "read only", run_in_background: true }, { transcript_path: path }));
  const delegate = (path: string) => once(guard("mcp__t3-code__delegate_task", { title: "a fourth", task: "read only" }, { transcript_path: path }));
  const fourth = (path: string) => guard("Agent", { description: "a fourth", prompt: "read only" }, { transcript_path: path });

  it("counts background agents from the real transcript shape: launched, then ended by their task notifications", () => {
    expect(runningDelegates(loadConfig(dir, env), [transcript("guards-agents.jsonl", 6)], [], "").length).toBe(3);
    expect(agent(transcript("guards-agents.jsonl", 6))).toMatch(/guards_delegates[\s\S]*3 already running/);
    expect(agent(transcript("guards-agents.jsonl", 4))).toBeNull(); // two running
    expect(agent(transcript("guards-agents.jsonl", 7))).toBeNull(); // one notification in: two running
    expect(runningDelegates(loadConfig(dir, env), [transcript("guards-agents.jsonl", 15)], [], "").length).toBe(0);
  });

  it("counts T3 delegates from the real transcript shape, ended by their 'Delegated task ... [completed]' notice", () => {
    expect(delegate(transcript("guards-delegates.jsonl", 6))).toMatch(/guards_delegates/);
    expect(delegate(transcript("guards-delegates.jsonl", 7))).toBeNull();
    // and the two kinds count together
    const mixed = transcript("guards-delegates.jsonl", 7, readFileSync(join(FIXTURES, "guards-agents.jsonl"), "utf8").split("\n").filter(Boolean).slice(0, 2).map((l) => JSON.parse(l)));
    expect(agent(mixed)).toMatch(/guards_delegates/);
  });

  it("counts calls it let through that have no result yet (foreground agents, parallel calls), until they finish", () => {
    const path = transcript("guards-agents.jsonl", 0);
    const ids = ["toolu_fg1", "toolu_fg2", "toolu_fg3"];
    for (const id of ids) expect(guard("Agent", { description: id, prompt: "x" }, { tool_use_id: id, transcript_path: path })).toBeNull();
    expect(fourth(path)).toMatch(/guards_delegates/);
    // one finishes in the foreground: its result is not a background launch
    parts["guards.track"]!.onAfterTool!(loadConfig(dir, env), folder, { hook_event_name: "PostToolUse", tool_name: "Agent", tool_use_id: "toolu_fg1", tool_response: { status: "completed", content: [{ type: "text", text: "done" }] } }, true, ctx());
    expect(fourth(path)).toBeNull();
    // the one let through is running now, so the next is stopped again
    expect(fourth(path)).toMatch(/guards_delegates/);
  });

  it("drops a call it let through once the transcript shows its result, even without PostToolUse (a refused permission)", () => {
    const path = transcript("guards-agents.jsonl", 0);
    for (const id of ["toolu_p1", "toolu_p2", "toolu_p3"]) expect(guard("Agent", { description: id, prompt: "x" }, { tool_use_id: id, transcript_path: path })).toBeNull();
    const refused = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_p2", is_error: true, content: "The user doesn't want to proceed with this tool use." }] } };
    expect(fourth(transcript("guards-agents.jsonl", 0, [refused]))).toBeNull();
  });

  it("keeps a background launch it saw finish its call running until the task notification", () => {
    const path = transcript("guards-agents.jsonl", 0);
    for (const id of ["toolu_bg1", "toolu_bg2", "toolu_bg3"]) {
      expect(guard("Agent", { description: id, prompt: "x", run_in_background: true }, { tool_use_id: id, transcript_path: path })).toBeNull();
      parts["guards.track"]!.onAfterTool!(loadConfig(dir, env), folder, { hook_event_name: "PostToolUse", tool_name: "Agent", tool_use_id: id, tool_response: { isAsync: true, status: "async_launched", agentId: `agent_${id}` } }, true, ctx());
    }
    expect(fourth(path)).toMatch(/guards_delegates/);
    const done = { type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>agent_toolu_bg2</task-id>\n<tool-use-id>toolu_bg2</tool-use-id>\n<status>failed</status>\n</task-notification>" };
    expect(fourth(transcript("guards-agents.jsonl", 0, [done]))).toBeNull();
  });

  it("also reads the session's sub-agents' transcripts, for agents a sub-agent started", () => {
    const path = transcript("guards-agents.jsonl", 4); // two running here
    const sub = join(dirname(path), "S", "subagents", "agent-x.jsonl");
    mkdirSync(dirname(sub), { recursive: true });
    writeFileSync(sub, readFileSync(join(FIXTURES, "guards-agents.jsonl"), "utf8").split("\n").slice(4, 6).join("\n") + "\n"); // the third launch
    expect(agent(path)).toMatch(/guards_delegates/);
  });

  it("reads a transcript larger than one chunk, with lines and characters split across chunks", () => {
    const filler = { type: "user", message: { role: "user", content: "— ".repeat(1000) } };
    const path = transcript("guards-agents.jsonl", 0, Array.from({ length: 700 }, () => filler));
    const big = readFileSync(path, "utf8") + readFileSync(join(FIXTURES, "guards-agents.jsonl"), "utf8").split("\n").slice(0, 6).join("\n") + "\n";
    writeFileSync(path, big);
    expect(Buffer.byteLength(big)).toBeGreaterThan(2 * (1 << 20));
    expect(runningDelegates(loadConfig(dir, env), [path], [], "").length).toBe(3);
  });

  it("names the owner's rule as the limit's source", () => {
    const reason = agent(transcript("guards-agents.jsonl", 6)) ?? "";
    expect(reason).toMatch(/CLAUDE\.md/);
  });
});

describe("guards: the owner's yes lets one stopped call through", () => {
  it("lets exactly that call through once after a read-back naming it is confirmed later than the stop", () => {
    const reason = bash("git push --force origin main") ?? "";
    const id = /guard-[0-9a-f]{8}/.exec(reason)?.[0];
    expect(id).toBeTruthy();
    expect(reason).toMatch(/read-back/);
    // confirmed before the stop: no
    confirm(`Read-back:\n1. Allow the stopped call ${id}: force-push main.`, new Date(Date.now() - 60_000));
    expect(bash("git push --force origin main")).toMatch(/guards_force_push/);
    // a later read-back that doesn't name it: no
    confirm("Read-back:\n1. Something else.", new Date(Date.now() + 1000));
    expect(bash("git push --force origin main")).toMatch(/guards_force_push/);
    // a later read-back naming it: a different call is still stopped, this one goes through once
    confirm(`Read-back:\n1. Allow the stopped call ${id}: force-push main.`, new Date(Date.now() + 1000));
    expect(bash("git push --force origin other")).toMatch(/guards_force_push/);
    expect(bash("git push --force origin main")).toBeNull();
    expect(bash("git push --force origin main")).toMatch(/guards_force_push/);
    const saved = JSON.parse(readFileSync(join(folder, "guards.json"), "utf8"));
    expect(saved.stopped.some((s: { id: string; used?: string }) => s.id === id && s.used)).toBe(true);
  });

  // The reference's S30, S31: an approved call that failed used up the yes, and nothing said so. Other tools and shapes
  // than the fault test's: a PowerShell force-push, and a write outside the repository by the Write tool.
  const after = (tool: string, toolInput: Record<string, unknown>, ok: boolean) =>
    parts["guards.track"]!.onAfterTool!(loadConfig(dir, env), folder, { hook_event_name: ok ? "PostToolUse" : "PostToolUseFailure", session_id: "S", tool_name: tool, tool_input: toolInput }, ok, ctx());
  const pass = (tool: string, toolInput: Record<string, unknown>) => {
    const out = parts["guards.check"]!.onTool!(loadConfig(dir, env), folder, { hook_event_name: "PreToolUse", session_id: "S", cwd: REPO, tool_name: tool, tool_input: toolInput, tool_use_id: `toolu_test${n++}` }, ctx());
    return typeof out === "string" ? out : ((out as { context?: string } | null)?.context ?? "");
  };
  for (const [tool, input] of [
    ["PowerShell", { command: "git push -f origin release" }],
    ["Write", { file_path: join(OUTSIDE, "notes.txt"), content: "x" }],
  ] as [string, Record<string, unknown>][]) {
    it(`keeps the yes for exactly that call while it fails, and spends it when it succeeds: ${tool}`, () => {
      const id = /guard-[0-9a-f]{8}/.exec(guard(tool, input) ?? "")![0];
      confirm(`Read-back:\n1. Make the stopped call ${id} once.`, new Date(Date.now() + 1000));
      expect(pass(tool, input)).toMatch(/let this call through once/);
      after(tool, input, false);
      // the retry goes through, and says why
      expect(pass(tool, input)).toMatch(/failed before, so that yes still stood/);
      after(tool, input, false);
      expect(pass(tool, input)).toMatch(/let this call through once/);
      after(tool, input, true);
      // succeeded: the yes is spent, and the stop says so plainly
      expect(guard(tool, input)).toMatch(/does not count again: it was used by the same call/);
      // a failure of some other call gives nothing back
      after(tool, { ...input, other: 1 }, false);
      expect(guard(tool, input)).toMatch(/guards_/);
    });
  }

  // The reference's S30, S34: a yes given before the stop, to a read-back naming the exact call, was neither honoured
  // nor said not to count. Other shapes: a fenced block with other lines and a comment, extra spaces; and the cases that
  // don't count, each said plainly.
  it("honours a yes given before the stop to a read-back naming the exact command in its code, once", () => {
    confirm("Read-back:\n1. Rewrite the release branch on the server:\n```\ncd repo\ngit   push --force origin release   # the owner asked\n```\nConfirm?", new Date(Date.now() - 60_000));
    expect(pass("Bash", { command: "git push --force origin release" })).toMatch(/naming this exact call/);
    expect(bash("git push --force origin release")).toMatch(/does not count again/);
  });

  it("says plainly why an earlier yes doesn't count: another command, or the command only in words", () => {
    confirm("Read-back:\n1. Run `git push --force origin main`.\n2. Force-push the dev branch too.\nConfirm?", new Date(Date.now() - 60_000));
    const reason = bash("git push --force origin dev") ?? "";
    expect(reason).toMatch(/No yes the owner gave so far counts for it: a yes counts only for a confirmed read-back that names guard-[0-9a-f]{8} or this exact command in its code \(`git push --force origin dev`\)/);
    // no read-back confirmed at all: nothing to explain
    rmSync(join(folder, "readback.json"));
    expect(bash("git push --force origin other")).not.toMatch(/No yes the owner gave/);
  });

  it("takes no yes from a read-back the owner withdrew or a later one replaced", () => {
    const id = /guard-[0-9a-f]{8}/.exec(bash("git push --force origin main") ?? "")![0];
    const at = new Date(Date.now() + 1000).toISOString();
    for (const ended_why of ["withdrawn", "replaced"]) {
      writeFileSync(join(folder, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: `Read-back:\n1. Allow ${id}.`, owner: "yes", at, ended: at, ended_why }] }));
      expect(bash("git push --force origin main"), ended_why).toMatch(/guards_force_push/);
    }
    // a record from before 2026-11-23, ended by any other owner message, is open (the owner overruled that rule)
    writeFileSync(join(folder, "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: `Read-back:\n1. Allow ${id}.`, owner: "yes", at, ended: at }] }));
    expect(bash("git push --force origin main")).toBeNull();
  });
});

describe("guards: its numbers", () => {
  // Owner, 2026-11-22: the extension's own numbers, shown in the app.
  const numbers = () => Object.fromEntries(metrics["guards.counts"]!(loadConfig(dir, env), join(dir, ".sieve", "state")).map((m) => [m.name, m.value]));

  it("counts every stop by rule, a repeated stop each time, and calls let through after the owner's yes, across sessions", () => {
    expect(numbers()).toMatchObject({ "calls stopped": 0, "let through once after the owner's yes": 0 });
    const id = /guard-[0-9a-f]{8}/.exec(bash("git push --force origin main") ?? "")?.[0];
    bash("git push --force origin main");
    guard("Write", { file_path: join(OUTSIDE, "a.ts"), content: "x" });
    confirm(`Read-back:\n1. Allow the stopped call ${id}: force-push main.`, new Date(Date.now() + 1000));
    expect(bash("git push --force origin main")).toBeNull();
    folder = join(dir, ".sieve", "state", "OTHER");
    bash("nohup node server.js &");
    expect(numbers()).toEqual({
      "calls stopped": 4,
      "force-pushes": 2,
      "history rewrites": 0,
      "writes outside the repo": 1,
      "sub-agents over the limit": 0,
      "detached runs": 1,
      "sub-agents run in the foreground": 0,
      "let through once after the owner's yes": 1,
    });
  });
});

describe("guards: switches", () => {
  it("has a switch for each check, each on by default", () => {
    const g = (loadConfig(dir, env).settings as unknown as { guards: Record<string, unknown> }).guards;
    expect(g).toMatchObject({ force_push: true, history_rewrite: true, outside_writes: true, delegates: true, detached: true, delegate_limit: 3 });
    const cases: [string, () => string | null][] = [
      ["force_push", () => bash("git push -f")],
      ["history_rewrite", () => bash("git filter-repo --path x --invert-paths")],
      ["outside_writes", () => guard("Write", { file_path: join(OUTSIDE, "x"), content: "" })],
      ["detached", () => bash("nohup ./run.sh &")],
    ];
    for (const [name, call] of cases) {
      on({ [name]: false });
      expect(call(), name).toBeNull();
      on();
      expect(call(), name).not.toBeNull();
    }
    const path = join(FIXTURES, "guards-agents.jsonl");
    const running = join(dir, "t.jsonl");
    writeFileSync(running, readFileSync(path, "utf8").split("\n").slice(0, 6).join("\n") + "\n");
    on({ delegates: false });
    expect(guard("Agent", { description: "x", prompt: "y" }, { transcript_path: running })).toBeNull();
    on({ delegate_limit: 4 });
    expect(guard("Agent", { description: "x", prompt: "y" }, { transcript_path: running })).toBeNull();
  });

  it("stops nothing while the extension is off, through the hook", async () => {
    layer({ extensions: { guards: { enabled: false } } });
    const pre = (tool: string, input: Record<string, unknown>) =>
      handle({ hook_event_name: "PreToolUse", session_id: "S", cwd: dir, tool_name: tool, tool_input: input, tool_use_id: `toolu_h${n++}` }, env);
    for (const [tool, input] of [
      ["Bash", { command: "git push --force origin main" }],
      ["Bash", { command: "nohup ./run.sh &" }],
      ["Write", { file_path: join(OUTSIDE, "x.txt"), content: "x" }],
    ] as const) {
      expect(JSON.stringify(await pre(tool, input))).not.toContain("guards_");
    }
    // and switched on, the hook stops them
    on();
    expect(await pre("Bash", { command: "git push --force origin main" })).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });
});

describe("guards: its files", () => {
  it("is clean for sieve check, and every pattern's examples pass (sieve test)", () => {
    expect(checkConfig(dir, env).problems).toEqual([]);
    const results = runExamples(loadConfig(dir, env)).filter((r) => r.name.startsWith("guards."));
    expect(results.length).toBeGreaterThanOrEqual(6);
    expect(results.filter((r) => r.failures.length)).toEqual([]);
    expect(results.every((r) => r.layers.includes("extension:guards"))).toBe(true);
  });

  it("carries no core checks, so the core's rule checks don't run its patterns a second time", () => {
    const rules = loadConfig(dir, env).rules.rules.filter((r) => r.id.startsWith("guards_"));
    expect(rules.map((r) => r.id).sort()).toEqual(["guards_delegates", "guards_detached", "guards_force_push", "guards_foreground", "guards_history_rewrite", "guards_outside_writes"]);
    expect(rules.every((r) => !r.checks)).toBe(true);
  });
});

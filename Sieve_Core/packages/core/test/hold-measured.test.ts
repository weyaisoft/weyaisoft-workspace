// The read-back hold measures instead of guessing (#555, found by the confirmations audit, 2026-11-26): of 23 holds, 19
// stopped commands that only read, because whether a command writes was guessed from a list of read-only words, and a
// script (`node x.mjs`), `ssh host "..."` or a PowerShell loop can't be listed. Now a command known to write, publish or
// push is held as before; one Sieve can't tell is let through, and the change record, which snapshots every call,
// measures it: what it changed in the project while the read-back waited is put back, and the agent is told.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import { readChanges } from "../src/parts/changes.js";

let repo: string;
let transcript: string;
let env: NodeJS.ProcessEnv;

const QUESTIONS = "Three things need your call:\n1. Use Redis for the cache?\n2. Add a CACHE_TTL setting?\n3. Rename reports.py?";
const A = "export function a(n: number): number {\n  return n + 1;\n}\n";
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};

function setup(settings: object = { readback: { judge: false } }): void {
  repo = mkdtempSync(join(tmpdir(), "sieve-hold-"));
  mkdirSync(join(repo, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(repo, ".sieve", "config", "hooks.json"),
    JSON.stringify({ parts: { SessionStart: [], UserPromptSubmit: ["readback"], PreToolUse: ["readback", "changes"], PostToolUse: ["record", "changes"], Stop: ["stopcheck"], SessionEnd: [] } }),
  );
  writeFileSync(join(repo, ".sieve", "config", "settings.json"), JSON.stringify(settings));
  writeFileSync(join(repo, ".gitignore"), ".sieve/state/\n*.jsonl\nhome/\n");
  put("src/a.ts", A);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "start");
  transcript = join(repo, "t.jsonl");
  env = { SIEVE_HOME: join(repo, "home"), HOME: join(repo, "home"), PATH: process.env.PATH };
}

const base = { session_id: "A", cwd: "", transcript_path: "" };
const input = (extra: object) => ({ ...base, cwd: repo, transcript_path: transcript, ...extra });
function agentSaid(text: string): void {
  writeFileSync(transcript, [{ type: "user", message: { role: "user", content: "start" } }, { type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } }].map((l) => JSON.stringify(l)).join("\n") + "\n");
}
/** A read-back now waits: the patterns read "yes go ahead" to three questions as an answer. */
async function waiting(): Promise<void> {
  agentSaid(QUESTIONS);
  const out = await handle({ hook_event_name: "UserPromptSubmit", ...input({ prompt: "yes go ahead" }) }, env);
  expect(JSON.stringify(out)).toContain("Read-back:");
}
const denied = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision === "deny";
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
async function call(tool: string, id: string, command: string, act: () => void = () => {}): Promise<{ pre: HookOutput; post?: HookOutput }> {
  const tool_input = { command };
  const pre = await handle({ hook_event_name: "PreToolUse", ...input({ tool_name: tool, tool_use_id: id, tool_input }) }, env);
  if (denied(pre)) return { pre };
  act();
  const post = await handle({ hook_event_name: "PostToolUse", ...input({ tool_name: tool, tool_use_id: id, tool_input, tool_response: {} }) }, env);
  return { pre, post };
}

beforeEach(() => setup());
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("while a read-back waits, a command Sieve can't tell is let through and measured", () => {
  it("a script that only reads runs, and nothing is said about it", async () => {
    await waiting();
    const { pre, post } = await call("Bash", "r1", "node C:/scratch/report.mjs src/a.ts | head -5");
    expect(denied(pre)).toBe(false);
    expect(context(post!)).not.toMatch(/put back/i);
  });

  it("over ssh, and in PowerShell with a loop, the same", async () => {
    await waiting();
    expect(denied((await call("Bash", "r1", 'ssh linux-host "node /tmp/x.mjs"')).pre)).toBe(false);
    expect(denied((await call("PowerShell", "r2", "foreach ($f in Get-ChildItem *.json) { node C:\\scratch\\count.mjs $f }")).pre)).toBe(false);
  });

  it("a script that changed project files: what it changed is put back, and the agent is told", async () => {
    await waiting();
    const { pre, post } = await call("Bash", "w1", "node C:/scratch/gen.mjs", () => {
      put("src/a.ts", "export const changed = true;\n");
      put("src/new.ts", "export const added = 1;\n");
    });
    expect(denied(pre)).toBe(false);
    expect(readFileSync(join(repo, "src", "a.ts"), "utf8")).toBe(A);
    expect(existsSync(join(repo, "src", "new.ts"))).toBe(false);
    expect(context(post!)).toMatch(/put back/i);
    expect(context(post!)).toContain("src/a.ts");
    expect(context(post!)).toMatch(/before their yes/);
    const change = readChanges(join(repo, ".sieve", "state")).find((c) => c.id === "w1");
    expect(change?.note).toMatch(/put back/i);
  });

  it("and a file it deleted comes back", async () => {
    await waiting();
    await call("Bash", "w2", "node C:/scratch/clean.mjs", () => rmSync(join(repo, "src", "a.ts")));
    expect(readFileSync(join(repo, "src", "a.ts"), "utf8")).toBe(A);
  });

  it("with no change record to measure by (changes off), such a command is held as before", async () => {
    rmSync(repo, { recursive: true, force: true });
    setup({ readback: { judge: false }, changes: { enabled: false } });
    await waiting();
    expect(denied((await call("Bash", "r1", "node C:/scratch/report.mjs")).pre)).toBe(true);
  });

  it("no read-back waiting: nothing is put back", async () => {
    agentSaid("Done.");
    await call("Bash", "w1", "node C:/scratch/gen.mjs", () => put("src/a.ts", "export const changed = true;\n"));
    expect(readFileSync(join(repo, "src", "a.ts"), "utf8")).toBe("export const changed = true;\n");
  });
});

describe("while a read-back waits, a command known to write, publish or push is held up front", () => {
  for (const [tool, command] of [
    ["Bash", "rm src/a.ts"],
    ["Bash", "git commit -am wip"],
    ["Bash", "git push origin main"],
    ["Bash", "echo x > src/a.ts"],
    ["Bash", "npm publish"],
    ["Bash", "gh pr merge 3 --merge"],
    ["Bash", "curl -X POST -d x http://example.com/api"],
    ["Bash", "sed -i s/1/2/ src/a.ts"],
    ["Bash", "mv src/a.ts src/b.ts"],
    ["PowerShell", "Set-Content src\\a.ts x"],
    ["PowerShell", "Remove-Item src\\a.ts"],
    ["PowerShell", "node x.mjs > out.txt"],
  ] as const) {
    it(`${tool}: ${command}`, async () => {
      await waiting();
      expect(denied((await call(tool, "x1", command)).pre)).toBe(true);
    });
  }

  it("a plain read (curl without data, a listed reader) passes as before", async () => {
    await waiting();
    expect(denied((await call("Bash", "r1", "curl -s http://127.0.0.1:8317/v1/models | head -c 200")).pre)).toBe(false);
    expect(denied((await call("Bash", "r2", "git log --oneline -3")).pre)).toBe(false);
  });
});

describe("the end-of-turn report of changes made while a read-back waited", () => {
  it("names only what really changed files, not a let-through read", async () => {
    await waiting();
    await call("Bash", "r1", "node C:/scratch/report.mjs");
    const out = await handle({ hook_event_name: "Stop", ...input({ stop_hook_active: false }) }, env);
    expect(JSON.stringify(out)).not.toMatch(/changes were made while a read-back was waiting/);
  });

  it("and still names a change that was made and not put back (a file tool the hold didn't stop: a sub-agent at work before it)", async () => {
    await waiting();
    // A change the record holds, made after the read-back began and not put back.
    const at = new Date().toISOString();
    writeFileSync(join(repo, ".sieve", "state", "A", "changes.jsonl"), `${JSON.stringify({ at, id: "e9", tool: "Edit", ok: true, input: "Edit src/a.ts", files: [{ path: "src/a.ts", status: "M" }] })}\n`, { flag: "a" });
    const out = await handle({ hook_event_name: "Stop", ...input({ stop_hook_active: false }) }, env);
    expect(JSON.stringify(out)).toMatch(/changes were made while a read-back was waiting/);
  });
});

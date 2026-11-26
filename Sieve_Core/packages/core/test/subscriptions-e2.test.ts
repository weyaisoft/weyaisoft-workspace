// E2, does a subscription fire right (research #564, design B, §5 stage 2), for the version Sieve makes from its own
// records (owner, 2026-11-26, r-f5f9829f). Pass: on scripted sessions, a record that names a file fires across edits,
// a rename, a worktree, a compaction, a sub-agent and a second session exactly once per real event, given once to each
// agent; no wrong confident trigger; hooks writing at once lose nothing. Each script is the hook inputs Claude Code
// sends, through the real hook, in a real git repository.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import { all } from "../src/subscriptions.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let n = 0;
const hex = (i: number) => i.toString(16).padStart(8, "0");
const REC = `c-${hex(9)}`;
const TEXT = "Keep the old key format in src/a.ts";
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, windowsHide: true, stdio: "pipe" }).toString();
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const root = () => join(project, ".sieve", "state");
const base = (session: string, agent?: string) => ({ session_id: session, cwd: project, ...(agent ? { agent_id: agent } : {}) });
const bash = (command: string, session = "S", agent?: string, ok = true) =>
  handle({ hook_event_name: ok ? "PostToolUse" : "PostToolUseFailure", ...base(session, agent), tool_name: "Bash", tool_input: { command }, tool_use_id: `t${++n}`, tool_response: { stdout: "" } }, env);
const edit = (file: string, session = "S", agent?: string, tool = "Edit") =>
  handle({ hook_event_name: "PreToolUse", ...base(session, agent), tool_name: tool, tool_input: { file_path: file, old_string: "a", new_string: "b" }, tool_use_id: `t${++n}` }, env);
const gives = (out: HookOutput) => context(out).includes(TEXT);
/** The pointer given once the record's words were given earlier. */
const points = (out: HookOutput) => context(out).includes(`- [${REC}] applies to`);
const records = (items: object[]) => writeFileSync(join(root(), "buckets", "commitments_tasks.json"), JSON.stringify({ items }));
const rec = (id: string, when: object, text = TEXT) => ({ id, text, status: "outstanding", source: { session: "old", role: "owner", at: "2026-11-20T10:00:00Z" }, author: "owner", history: [], when });

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "sieve-e2-"));
  project = join(repo, "proj");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, "src", "a.ts"), "a\n");
  git(repo, "init", "-q");
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "add", ".");
  git(repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "start");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX", PATH: process.env.PATH };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ subscriptions: { enabled: true } }));
  mkdirSync(join(root(), "buckets"), { recursive: true });
  records([rec(REC, { event: "edit", path: "src/a.ts" })]);
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("E2: fires exactly once per real event, given once to each agent", () => {
  it("the same file across several edits: every edit fires; the words come the first time, a pointer the second, then nothing", async () => {
    const outs = [await edit(join(project, "src", "a.ts")), await edit(join(project, "src", "a.ts")), await edit(join(project, "src", "a.ts"))];
    expect(outs.map(gives)).toEqual([true, false, false]);
    expect(outs.map(points)).toEqual([false, true, false]);
    expect(all(root())[0]!.fired).toHaveLength(3);
  });

  it("a file the record names follows a rename, recorded by the change record", async () => {
    const id = `t${++n}`;
    await handle({ hook_event_name: "PreToolUse", ...base("S"), tool_name: "Bash", tool_input: { command: "git mv src/a.ts src/b.ts" }, tool_use_id: id }, env);
    git(project, "mv", "src/a.ts", "src/b.ts");
    await handle({ hook_event_name: "PostToolUse", ...base("S"), tool_name: "Bash", tool_input: { command: "git mv src/a.ts src/b.ts" }, tool_use_id: id, tool_response: { stdout: "" } }, env);
    expect(all(root())[0]!.path).toBe("src/b.ts");
    expect(gives(await edit(join(project, "src", "b.ts")))).toBe(true);
  });

  it("the same file edited in another checkout of the project (a worktree) fires", async () => {
    git(repo, "worktree", "add", "-q", join(project, "temp", "wt"), "-b", "w");
    expect(gives(await edit(join(project, "temp", "wt", "proj", "src", "a.ts")))).toBe(true);
  });

  it("after a compaction, the brief gives the words again and the next edit points to them again", async () => {
    expect(gives(await edit(join(project, "src", "a.ts")))).toBe(true);
    expect(points(await edit(join(project, "src", "a.ts")))).toBe(true);
    const brief = context(await handle({ hook_event_name: "SessionStart", ...base("S"), source: "compact" }, env));
    expect(brief).toContain(TEXT);
    expect(points(await edit(join(project, "src", "a.ts")))).toBe(true);
  });

  it("a sub-agent, and a second session, each get it once: their contexts are their own", async () => {
    expect(gives(await edit(join(project, "src", "a.ts")))).toBe(true);
    expect(gives(await edit(join(project, "src", "a.ts"), "S", "sub-1"))).toBe(true);
    const again = await edit(join(project, "src", "a.ts"), "S", "sub-1");
    expect(gives(again)).toBe(false);
    expect(points(again)).toBe(true);
    expect(gives(await edit(join(project, "src", "a.ts"), "S2"))).toBe(true);
  });

  it("a record settled since doesn't fire any more", async () => {
    records([{ ...rec(REC, { event: "edit", path: "src/a.ts" }), status: "completed" }]);
    const out = await edit(join(project, "src", "a.ts"));
    expect(gives(out) || points(out)).toBe(false);
  });
});

describe("E2: no wrong confident trigger", () => {
  beforeEach(() => records([rec(REC, { event: "edit", path: "src/a.ts" }), rec(`c-${hex(10)}`, { event: "commit" }, "Commit messages name the area")]));
  it("a file whose path only contains the named one, or a read of it, doesn't fire", async () => {
    expect(gives(await edit(join(project, "lib", "src", "a.ts")))).toBe(false);
    expect(gives(await edit(join(project, "src", "a.ts.bak")))).toBe(false);
    expect(gives(await edit(join(project, "src", "a.ts"), "S", undefined, "Read"))).toBe(false);
  });
  it("a command that only mentions a commit, or a dry-run commit, doesn't fire; a commit fires before it runs, not after", async () => {
    const before = async (command: string) =>
      context(await handle({ hook_event_name: "PreToolUse", ...base(`S${++n}`), tool_name: "Bash", tool_input: { command }, tool_use_id: `t${++n}` }, env)).includes("Commit messages name the area");
    const after = async (command: string, ok = true) => context(await bash(command, `S${++n}`, undefined, ok)).includes("Commit messages name the area");
    for (const command of ['echo "git commit"', "git log --grep commit", "git commit --dry-run -m x"]) expect(await before(command)).toBe(false);
    expect(await before('git add . && git -c core.quotepath=off commit -m "x"')).toBe(true);
    expect(await after('git commit -m "x"')).toBe(false);
    expect(await after('git commit -m "x"', false)).toBe(false);
  });
});

describe("E2: hooks writing at once lose nothing", () => {
  it("eight processes logging at the same time", async () => {
    records(Array.from({ length: 8 }, (_, w) => rec(`c-${hex(100 + w)}`, { event: "commit" }, `Record ${w}`)));
    const ids = all(root()).map((s) => s.id);
    expect(ids).toHaveLength(8);
    const dist = join(__dirname, "..", "dist", "subscriptions.js");
    expect(existsSync(dist)).toBe(true);
    const script = join(repo, "worker.mjs");
    writeFileSync(script, `const m = await import(${JSON.stringify(pathToFileURL(dist).href)});\nconst [root, id] = process.argv.slice(2);\nfor (let i = 0; i < 20; i++) m.missed(root, id, ["x" + i], new Date().toISOString());\n`);
    await Promise.all(
      ids.map((id) => new Promise<void>((done, fail) => {
        const p = spawn(process.execPath, [script, root(), id], { windowsHide: true, stdio: "ignore" });
        p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`worker for ${id} exited ${code}`))));
      })),
    );
    expect(all(root()).every((s) => s.missed?.length === 20)).toBe(true);
    expect(readFileSync(join(root(), "subscriptions.jsonl"), "utf8").trim().split("\n")).toHaveLength(160);
  });
});

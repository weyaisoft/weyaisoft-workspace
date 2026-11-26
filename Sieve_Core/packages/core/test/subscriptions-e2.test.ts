// E2, does a subscription fire right (research #564, design B, §5 stage 2; owner, 2026-11-26, r-323eabc1). Pass: on
// scripted sessions, the same target across edits, a rename, a worktree, a compaction, a sub-agent and a second session
// fires exactly once per real event; no wrong confident trigger; two hooks writing at once lose no record. Each script
// is a sequence of the hook inputs Claude Code sends, through the real hook, in a real git repository.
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
const OLD = `d-${hex(9)}`;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, windowsHide: true, stdio: "pipe" }).toString();
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const root = () => join(project, ".sieve", "state");
const base = (session: string, agent?: string, cwd = project) => ({ session_id: session, cwd, ...(agent ? { agent_id: agent } : {}) });
const bash = (command: string, session = "S", agent?: string, ok = true) =>
  handle({ hook_event_name: ok ? "PostToolUse" : "PostToolUseFailure", ...base(session, agent), tool_name: "Bash", tool_input: { command }, tool_use_id: `t${++n}`, tool_response: { stdout: "" } }, env);
const subscribe = (args: string, session = "S", agent?: string) => bash(`node packages/cli/dist/sieve.js subscribe ${args}`, session, agent);
const edit = (file: string, session = "S", agent?: string, tool = "Edit") =>
  handle({ hook_event_name: "PreToolUse", ...base(session, agent), tool_name: tool, tool_input: { file_path: file, old_string: "a", new_string: "b" }, tool_use_id: `t${++n}` }, env);
const fired = (out: HookOutput) => context(out).includes(`[${OLD}]`) || context(out).includes(`not repeated: ${OLD}`);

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
  writeFileSync(join(root(), "buckets", "decisions.json"), JSON.stringify({ items: [{ id: OLD, text: "Keep the old key format", status: "superseded", source: { session: "old", role: "owner", at: "2026-11-20T10:00:00Z" }, author: "owner", history: [] }] }));
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("E2: fires exactly once per real event", () => {
  it("the same file across several edits: every edit fires, the record is given the first time only", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    const outs = [await edit(join(project, "src", "a.ts")), await edit(join(project, "src", "a.ts")), await edit(join(project, "src", "a.ts"))];
    expect(outs.map(fired)).toEqual([true, true, true]);
    expect(context(outs[0]!)).toContain("Keep the old key format");
    expect(context(outs[1]!)).not.toContain("Keep the old key format");
    expect(all(root())[0]!.fired).toHaveLength(3);
  });

  it("a file it names follows a rename, recorded by the change record", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    const id = `t${++n}`;
    await handle({ hook_event_name: "PreToolUse", ...base("S"), tool_name: "Bash", tool_input: { command: "git mv src/a.ts src/b.ts" }, tool_use_id: id }, env);
    git(project, "mv", "src/a.ts", "src/b.ts");
    await handle({ hook_event_name: "PostToolUse", ...base("S"), tool_name: "Bash", tool_input: { command: "git mv src/a.ts src/b.ts" }, tool_use_id: id, tool_response: { stdout: "" } }, env);
    expect(all(root())[0]!.path).toBe("src/b.ts");
    expect(fired(await edit(join(project, "src", "b.ts")))).toBe(true);
  });

  it("the same file edited in another checkout of the project (a worktree) fires", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    git(repo, "worktree", "add", "-q", join(project, "temp", "wt"), "-b", "w");
    expect(fired(await edit(join(project, "temp", "wt", "proj", "src", "a.ts")))).toBe(true);
  });

  it("after a compaction, the record is given again", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    expect(context(await edit(join(project, "src", "a.ts")))).toContain("Keep the old key format");
    await handle({ hook_event_name: "SessionStart", ...base("S"), source: "compact" }, env);
    expect(context(await edit(join(project, "src", "a.ts")))).toContain("Keep the old key format");
  });

  it("a sub-agent's own subscription fires on its edits and gives it the record; the main conversation's doesn't", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "main"`);
    expect(context(await edit(join(project, "src", "a.ts")))).toContain("Keep the old key format");
    expect(fired(await edit(join(project, "src", "a.ts"), "S", "sub-1"))).toBe(false);
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "sub"`, "S", "sub-1");
    expect(context(await edit(join(project, "src", "a.ts"), "S", "sub-1"))).toContain("Keep the old key format");
  });

  it("a second session never sets it off", async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    expect(fired(await edit(join(project, "src", "a.ts"), "S2"))).toBe(false);
  });
});

describe("E2: no wrong confident trigger", () => {
  beforeEach(async () => {
    await subscribe(`--when edit:src/a.ts --bring ${OLD} --why "w"`);
    await subscribe(`--when commit --bring ${OLD} --why "w"`);
  });
  it("a file whose path only contains the named one, or a read of it, doesn't fire", async () => {
    expect(fired(await edit(join(project, "lib", "src", "a.ts")))).toBe(false);
    expect(fired(await edit(join(project, "src", "a.ts.bak")))).toBe(false);
    expect(fired(await edit(join(project, "src", "a.ts"), "S", undefined, "Read"))).toBe(false);
  });
  it("a command that only mentions a commit, or a failed or dry-run commit, doesn't fire", async () => {
    for (const command of ['echo "git commit"', "git log --grep commit", "git commit --dry-run -m x"]) expect(fired(await bash(command))).toBe(false);
    expect(fired(await bash('git commit -m "x"', "S", undefined, false))).toBe(false);
    expect(fired(await bash('git add . && git -c core.quotepath=off commit -m "x"'))).toBe(true);
  });
});

describe("E2: hooks writing at once lose no record", () => {
  it("eight processes registering and firing at the same time", async () => {
    const dist = join(__dirname, "..", "dist", "subscriptions.js");
    expect(existsSync(dist)).toBe(true);
    const script = join(repo, "worker.mjs");
    writeFileSync(
      script,
      `const m = await import(${JSON.stringify(pathToFileURL(dist).href)});\nconst [root, w] = process.argv.slice(2);\nfor (let i = 0; i < 20; i++) {\n  const s = m.register(root, { kind: "subscribe", when: "commit", bring: [${JSON.stringify(OLD)}], why: "w" + w + "-" + i }, "S", "main", "call-" + w + "-" + i, new Date().toISOString());\n  m.missed(root, s.id, [${JSON.stringify(OLD)}], new Date().toISOString());\n}\n`,
    );
    await Promise.all(
      Array.from({ length: 8 }, (_, w) => new Promise<void>((done, fail) => {
        const p = spawn(process.execPath, [script, root(), String(w)], { windowsHide: true, stdio: "ignore" });
        p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`worker ${w} exited ${code}`))));
      })),
    );
    const subs = all(root());
    expect(subs).toHaveLength(160);
    expect(subs.every((s) => s.missed?.length === 1)).toBe(true);
    expect(readFileSync(join(root(), "subscriptions.jsonl"), "utf8").trim().split("\n")).toHaveLength(320);
  });
});

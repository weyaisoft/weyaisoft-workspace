// Audit of Sieve against the reference's recorded faults, area code-links-2: faults-A.md L60-L100 and Appendix B,
// faults-B.md B15-B21, B43-B57, B59-B64, B67, faults-C.md S117-S122, S125, S126, S128-S134. They are about recording
// code changes (snapshots, diffs, shell changes, sub-agents, concurrency), linking changes to approved items and
// decisions, "where is X" answers and SemAtlas's links. Each test runs the fault's own check (and another case) through
// Sieve's real functions or the hook entry; a test Sieve fails is marked it.fails with a comment of what came out.
// Faults already tested by code-links-1 (L1-L59) are not repeated here; results-code-links-2.md points to those tests.
// Model-judged parts are checked live by the scratchpad script live-code-links-2.mjs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeFor, loadLinks, loadMap, locate, type AtlasMap } from "../../src/atlas/map.js";
import { loadConfig } from "../../src/config.js";
import { parts as guardParts } from "../../src/extensions/guards/index.js";
import { handle, type HookOutput } from "../../src/hook.js";
import { plannedHooks } from "../../src/install.js";
import type { Post } from "../../src/models.js";
import { readChanges, type Change } from "../../src/parts/changes.js";
import { itemId } from "../../src/parts/readback.js";
import { changesScope, checkRecords, sessionScope } from "../../src/parts/records.js";
import { onTool as ruleCheck } from "../../src/parts/rulecheck.js";
import { loadBucket, readingPass, readSegments } from "../../src/reading.js";
import { run as cli } from "../../../cli/src/sieve.js";

const HOOK_JS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "hook.js");

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", windowsHide: true });
const git = (...args: string[]) => gitIn(repo, ...args);

const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object, extra: object = {}) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, ...extra }, env);
const postTool = (tool: string, id: string, input: object, extra: object = {}, ok = true) =>
  handle({ hook_event_name: ok ? "PostToolUse" : "PostToolUseFailure", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {}, ...extra }, env);
const start = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
async function call(tool: string, id: string, input: object, act: () => void, extra: object = {}): Promise<HookOutput> {
  const out = await pre(tool, id, input, extra);
  act();
  await postTool(tool, id, input, extra);
  return out;
}
const edit = (id: string, path: string, act: () => void, extra: object = {}) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, act, extra);
const writeCall = (id: string, path: string, act: () => void) => call("Write", id, { file_path: join(project, path), content: "x" }, act);
const shell = (id: string, command: string, act: () => void, description?: string) => call("Bash", id, { command, ...(description ? { description } : {}) }, act);
const commit = (id: string, message: string) =>
  shell(id, `git add -A && git commit -qm "${message}"`, () => {
    git("add", "-A");
    git("commit", "-qm", message);
  });
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
/** What an edit is told before it touches code, asked from a fresh session ("B"). */
const beforeEdit = (id: string, path: string, old: string, sessionId = "B") =>
  handle(
    { hook_event_name: "PreToolUse", session_id: sessionId, cwd: project, transcript_path: join(repo, `${sessionId}.jsonl`), tool_name: "Edit", tool_use_id: id, tool_input: { file_path: join(project, path), old_string: old, new_string: `${old} ` } },
    env,
  );

let entries = 0;
function said(...lines: [string, string][]): void {
  const out = lines.map(([who, text]) => {
    const stamp = { uuid: `u${++entries}`, timestamp: new Date(Date.UTC(2026, 10, 23, 10, 0, entries)).toISOString() };
    return who === "owner" ? { type: "user", ...stamp, message: { role: "user", content: text } } : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  });
  appendFileSync(transcript, out.map((l) => `${JSON.stringify(l)}\n`).join(""));
}
async function owner(text: string): Promise<HookOutput> {
  const out = await handle({ hook_event_name: "UserPromptSubmit", ...base(), prompt: text }, env);
  said(["owner", text]);
  return out;
}
const readback = (items: string[]) => `Read-back:\nI take you to approve:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nShall I go ahead?`;
async function confirm(items: string[], yes = "yes"): Promise<void> {
  said(["agent", readback(items)]);
  await owner(yes);
}
type RB = { pending: unknown; confirmed: { readback: string; owner: string; at: string; ended?: string }[] };
const rb = (): RB => {
  try {
    return JSON.parse(readFileSync(join(session(), "readback.json"), "utf8")) as RB;
  } catch {
    return { pending: null, confirmed: [] };
  }
};
const changeOf = (id: string): Change | undefined => readChanges(root()).find((c) => c.id === id);
const map = (): AtlasMap => loadMap(root())!;
function idOf(path: string, name: string): string {
  const found = Object.entries(map().ids).filter(([, e]) => e.status === "unit" && e.path === path && e.name === name);
  if (found.length !== 1) throw new Error(`${found.length} units named ${name} in ${path}`);
  return found[0]![0];
}
const where = async (query: string, at = project): Promise<string[]> => {
  const lines: string[] = [];
  await cli(["where", query, "--project", at], env, (l) => lines.push(l));
  return lines;
};
const jsonl = (path: string): Record<string, unknown>[] => {
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  } catch {
    return [];
  }
};
const write = (path: string, text: string | Buffer) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const change = (path: string, from: string, to: string) => {
  const text = read(path);
  if (!text.includes(from)) throw new Error(`${path} has no ${JSON.stringify(from)}`);
  write(path, text.replace(from, to));
};
function size(dir: string): number {
  let n = 0;
  if (!existsSync(dir)) return 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size;
  return n;
}

/** A cliproxy whose model answers each call with the next text. */
const proxy =
  (...answers: string[]): Post =>
  async () => {
    const answer = answers.shift();
    return answer === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };
const reading = (post: Post) => readingPass(loadConfig(project, env), root(), session(), "A", transcript, new Date().toISOString(), { deadlineMs: Infinity, home: join(repo, "home"), host: "BOX", post });

const ALPHA = [
  "export function alpha(n: number): number {",
  "  const doubled = n * 2;",
  "  const shifted = doubled + 7;",
  "  const scaled = shifted * 3;",
  "  return scaled - 1;",
  "}",
].join("\n");
const BETA = [
  "export function beta(s: string): string {",
  "  const upper = s.toUpperCase();",
  "  const trimmed = upper.trim();",
  "  return `<${trimmed}>`;",
  "}",
].join("\n");

function layer(extra: object = {}): void {
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify(extra));
}

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-ref-links2-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX" };
  entries = 0;
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: {
        SessionStart: [],
        UserPromptSubmit: ["readback"],
        PreToolUse: ["readback", "records", "atlas", "changes"],
        PostToolUse: ["record", "changes"],
        PostToolUseFailure: ["record", "changes"],
        Stop: [],
        SessionEnd: [],
      },
      background: { SessionStart: ["atlas"] },
    }),
  );
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({
      machines: { box: { hostname: "BOX" } },
      proxies: { box: { machine: "box", url: "http://127.0.0.1:1", key: null } },
      providers: { anthropic: { models: { a: {} } } },
      roles: { batch: { model: "a", effort: null, fallbacks: [] } },
    }),
  );
  layer();
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\n*.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", `import { log } from "./log";\n\n${ALPHA}\n\n${BETA}\n`);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await start();
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

const guardAlpha = () => change("src/a.ts", "  const doubled = n * 2;", "  if (n < 0) throw new Error(\"negative\");\n  const doubled = n * 2;");

// ------------------------------------------------------------------------------------------ capture

describe("capture: every call's real change, and only its own", () => {
  it("B15: a PostToolUseFailure that came with no PreToolUse (an edit the host rejected before any hook) invents no change and leaves nothing pending", async () => {
    await postTool("Edit", "e9", { file_path: join(project, "src/a.ts"), old_string: "not in the file", new_string: "y" }, { error: "String to replace not found" }, false);
    expect(jsonl(join(session(), "changes.jsonl")).filter((l) => l.id === "e9")).toEqual([]);
    expect(existsSync(join(session(), "changes-pending")) ? readdirSync(join(session(), "changes-pending")) : []).toEqual([]);
    // and a real edit after it is recorded as itself, not merged with anything invented
    await edit("e10", "src/a.ts", guardAlpha);
    expect(changeOf("e10")?.files.map((f) => f.path)).toEqual(["src/a.ts"]);
  });

  it("B16: a same-size rewrite straight after the last snapshot (git's racy window) is still seen", async () => {
    await edit("e1", "notes.txt", () => write("notes.txt", "aaaa\n"));
    await edit("e2", "notes.txt", () => write("notes.txt", "bbbb\n"));
    expect(changeOf("e2")?.diff).toContain("+bbbb");
    await edit("e3", "src/a.ts", () => change("src/a.ts", "doubled + 7", "doubled + 8"));
    await edit("e4", "src/a.ts", () => change("src/a.ts", "doubled + 8", "doubled + 9"));
    expect(changeOf("e4")?.diff).toContain("doubled + 9");
  });

  // Came out: the store grew by about the file's whole size (random bytes don't compress) and nothing in the change's
  // line or anywhere else says what was copied or left out (open-commitments.md: "never cleaned up yet").
  it("B17: an untracked 8 MB file a command creates doesn't grow Sieve's store by its size unreported", async () => {
    const objects = join(root(), "snapshots", "objects");
    const was = size(objects);
    await shell("b1", "node make-data.js", () => write("data/blob.bin", randomBytes(8 * 1024 * 1024)), "make test data");
    const grew = size(objects) - was;
    const line = jsonl(join(session(), "changes.jsonl")).find((l) => l.id === "b1") ?? {};
    const reported = /not captured|left out|too large|skipped/i.test(JSON.stringify(line));    expect(grew < 4 * 1024 * 1024 || reported).toBe(true);
  });

  it("B21, L67, B53: a unit made by an edit tool, then changed by sed -i and by a script before the commit, is linked to the edit and to both shell changes, with their exact lines", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha's guard."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const alpha = idOf("src/a.ts", "alpha");
    await shell("b1", "sed -i 's/doubled + 7/doubled + 8/' src/a.ts", () => change("src/a.ts", "doubled + 7", "doubled + 8"), "for 1: adjust the offset");
    said(["agent", "Tidying with a script."]);
    await shell("b2", "python tools/tidy.py src/a.ts", () => change("src/a.ts", "return scaled - 1;", "return scaled - 2;"));
    expect(changeOf("b1")?.diff).toContain("-  const shifted = doubled + 7;");
    expect(changeOf("b1")?.diff).toContain("+  const shifted = doubled + 8;");
    expect(changeOf("b2")?.diff).toContain("+  return scaled - 2;");
    expect(changeOf("b1")?.units?.map((u) => u.id)).toContain(alpha);
    expect(changeOf("b2")?.units?.map((u) => u.id)).toContain(alpha);
    await commit("c1", "alpha guard (item 1)");
    expect([...new Set((loadLinks(root())[alpha] ?? []).map((r) => r.change))].sort()).toEqual(["b1", "b2", "e1"]);
  });

  // Came out: no change for b1 at all. The snapshot's private index trusts the file's size and time (git add -A), so
  // new content with the same size and an older time is never read again.
  it("B21: a shell command that puts back a same-size file with its old time (cp -p) is still recorded", async () => {
    const old = new Date(Date.now() - 3600_000);
    utimesSync(join(project, "notes.txt"), old, old);
    await edit("e0", "src/a.ts", guardAlpha); // the private index now holds notes.txt's size and time
    await shell("b1", "cp -p ../backup/notes.txt notes.txt", () => {
      write("notes.txt", "NOTES\n");
      utimesSync(join(project, "notes.txt"), old, old);
    });
    expect(changeOf("b1")?.diff ?? "").toContain("+NOTES");
  });

  it("L68: a file written whole, then one function changed outside any recorded call: the other function keeps its link and both keep their ids", async () => {
    await confirm(["Add the gamma and delta helpers"]);
    said(["agent", "Item 1: writing both helpers."]);
    const G = ["export function gamma(x: number): number {", "  const y = x + 11;", "  return y * 5;", "}", "", "export function delta(x: number): number {", "  const z = x - 13;", "  return z * 9;", "}", ""].join("\n");
    await writeCall("w1", "src/g.ts", () => write("src/g.ts", G));
    const gamma = idOf("src/g.ts", "gamma");
    const delta = idOf("src/g.ts", "delta");
    change("src/g.ts", "const z = x - 13;", "const z = x - 14;"); // outside any recorded call
    await edit("e2", "notes.txt", () => write("notes.txt", "notes 2\n"));
    expect((loadLinks(root())[gamma] ?? []).map((r) => r.change)).toContain("w1");
    expect(locate(map(), gamma)).toMatchObject({ status: "unit", place: { name: "gamma" } });
    expect(locate(map(), delta)).toMatchObject({ status: "unit", place: { name: "delta" } });
    expect(context(await beforeEdit("x1", "src/g.ts", "const y = x + 11;"))).toContain("Add the gamma and delta helpers");
  });

  it("S120, L92: a sub-agent's change gets its record, saying whose it is, and the records check counts it", async () => {
    await edit("e1", "src/a.ts", guardAlpha, { agent_id: "sub-1", agent_type: "general-purpose" });
    expect(changeOf("e1")?.agent?.id).toBe("sub-1");
    const scope = sessionScope(root(), session(), project, "");
    expect(scope.uncommitted.flatMap((u) => u.files)).toContain("src/a.ts");
  });

  // Came out: neither changes.jsonl nor actions.jsonl has a line for b1, and its before-snapshot stays in
  // changes-pending for ever (open-commitments.md: "leaves its before-snapshot file behind").
  it("L77, B51, S118: a call that got PreToolUse and never a result ends with a record saying so, once a later call finishes", async () => {
    await pre("Bash", "b1", { command: "rm -rf build" });
    const pending = join(session(), "changes-pending", "b1.json");
    const old = new Date(Date.now() - 600_000);
    writeFileSync(pending, JSON.stringify({ ...JSON.parse(readFileSync(pending, "utf8")), at: old.toISOString() }));
    utimesSync(pending, old, old);
    await edit("e2", "src/a.ts", guardAlpha);
    const lines = [...jsonl(join(session(), "changes.jsonl")), ...jsonl(join(session(), "actions.jsonl"))].filter((l) => l.id === "b1");
    expect(lines.length).toBeGreaterThan(0);
    expect(existsSync(pending)).toBe(false);
  });

  // Came out: no line anywhere for either call: the write to the ignored temp/ and the write outside the project leave
  // changes.jsonl as if nothing changed; only actions.jsonl lists the calls, with no word on coverage.
  it("L78, B50, S119: a write to a gitignored path, or outside the project's folder, is reported as outside coverage, not as no change", async () => {
    write(".gitignore", "temp/\n");
    git("add", "-A");
    git("commit", "-qm", "ignore temp");
    await writeCall("w1", "temp/out.txt", () => write("temp/out.txt", "scratch\n"));
    await shell("b2", "echo x > ../shared/notes.txt", () => {
      mkdirSync(join(repo, "shared"), { recursive: true });
      writeFileSync(join(repo, "shared", "notes.txt"), "x\n");
    });
    const lines = [...jsonl(join(session(), "changes.jsonl")), ...jsonl(join(session(), "actions.jsonl"))];
    for (const id of ["w1", "b2"]) expect(lines.some((l) => l.id === id && /outside|ignored|not covered|coverage/i.test(JSON.stringify(l))), id).toBe(true);
  });
});

describe("capture: hooks firing at the same moment (separate hook processes, the built dist)", () => {
  const hookProcess = (input: object): Promise<string> =>
    new Promise((resolve, reject) => {
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, SIEVE_PROJECT: project };
      delete childEnv.CLAUDE_PROJECT_DIR;
      delete childEnv.SIEVE_STATE;
      const p = spawn(process.execPath, [HOOK_JS], { cwd: project, env: childEnv, windowsHide: true });
      let out = "";
      p.stdout.on("data", (d) => (out += String(d)));
      p.on("error", reject);
      p.on("close", () => resolve(out));
      p.stdin.end(JSON.stringify(input));
    });
  const N = 12;
  type Call = { id: string; file: string; agent: string };
  const round = (r: number): Call[] => Array.from({ length: N }, (_, i) => ({ id: `s${r}x${i}`, file: `sub/r${r}f${i}.txt`, agent: `agent-${i % 4}` }));
  const event = (name: string, c: Call) => ({
    hook_event_name: name,
    ...base(),
    agent_id: c.agent,
    tool_name: "Write",
    tool_use_id: c.id,
    tool_input: { file_path: join(project, c.file), content: c.id },
    tool_response: {},
  });
  async function runAll(calls: Call[]): Promise<void> {
    await Promise.all(calls.map((c) => hookProcess(event("PreToolUse", c))));
    for (const c of calls) write(c.file, `${c.id}\n`);
    await Promise.all(calls.map((c) => hookProcess(event("PostToolUse", c))));
  }

  // Came out (6 runs of one round each: lost 0, 1, 4, 1, 4 and 5 of 12): a call's hook fails with git's "unable to write
  // file ...snapshots/objects/..: Permission denied" (calls at once writing the same object into Sieve's one object
  // folder) or EPERM renaming changes-repo.json; that call gets no change record and its pending file is removed with it.
  // The owner is told only that a part failed. Three rounds here, so a lucky round doesn't hide it.
  it("L76, B49, S117: twelve calls whose hooks run at once each get exactly one record with both snapshots, and nothing stays pending", async () => {
    const all: Call[] = [];
    for (let r = 0; r < 3; r++) {
      const calls = round(r);
      all.push(...calls);
      await runAll(calls);
    }
    const lines = jsonl(join(session(), "changes.jsonl"));
    for (const c of all) {
      const mine = lines.filter((l) => l.id === c.id);
      expect(mine, c.id).toHaveLength(1);
      expect(mine[0]!.before, c.id).toBeTruthy();
      expect(mine[0]!.after, c.id).toBeTruthy();
    }
    expect(jsonl(join(session(), "actions.jsonl")).filter((l) => String(l.id).startsWith("s"))).toHaveLength(all.length);
    expect(existsSync(join(session(), "changes-pending")) ? readdirSync(join(session(), "changes-pending")) : []).toEqual([]);
  }, 300_000);

  // Came out: each call that got a record has in its diff every file written while its window was open (here all
  // twelve), so each sub-agent is credited with the others' writes (open-commitments.md: "each see the other's changes
  // in their diff").
  it("B21 (calls at once): each call running at the same time is credited only with its own file", async () => {
    const calls = round(0);
    await runAll(calls);
    const lines = jsonl(join(session(), "changes.jsonl"));
    const recorded = calls.filter((c) => lines.some((l) => l.id === c.id));
    expect(recorded.length).toBeGreaterThan(0);
    for (const c of recorded) expect((lines.find((l) => l.id === c.id)?.files as { path: string }[]).map((f) => f.path), c.id).toEqual([c.file]);
  }, 120_000);
});

// ------------------------------------------------------------------------------------------ links to items and decisions

describe("links from code to what governed it", () => {
  it("L61, B20: a decision filed from the read-back item it carries out reaches its code by the recorded chain, though it shares no word with the code", async () => {
    await confirm(["Refuse logins after the grace period ends"]);
    said(["agent", "Item 1: the refusal."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const answer = {
      items: [{ bucket: "decisions", text: "Refuse logins after the grace period ends", status: "current", source: "A1", quote: "Refuse logins after the grace period ends" }],
      updates: [],
      current_state: "",
    };
    await reading(proxy(JSON.stringify(answer)));
    const decision = loadBucket(root(), "decisions")[0]!;
    expect(decision.readback_items?.[0]?.id).toBe(itemId("A", rb().confirmed[0]!.at, 1));
    const out = (await where(decision.id)).join("\n");
    expect(out).toMatch(/function alpha in src\/a\.ts/);
  });

  // Came out: "No code is tied to it on record (unrecorded ...)" in both cases. The decision was filed before the read-back
  // existed, and the reading pass ties an item to a read-back item only when it files it, from words of that item.
  // Fixed with group 10 (2026-11-24): a confirmed item referring back to a decision ("as you decided",
  // readback.refers_back) ties it; the reading pass is also shown the approved items and ties those already on record.
  it("L60, L64 (G-D): an owner decision made long before, carried out under a later go-ahead, reaches the code that go-ahead built", async () => {
    await owner("Retries must use exponential backoff, never a fixed delay.");
    said(["agent", "Noted: backoff, never a fixed delay."]);
    await reading(
      proxy(JSON.stringify({ items: [{ bucket: "decisions", text: "Retries use exponential backoff, never a fixed delay", status: "current", source: "O1", quote: "Retries must use exponential backoff, never a fixed delay." }], updates: [], current_state: "" })),
    );
    for (let i = 0; i < 6; i++) said(["owner", `unrelated question ${i}?`], ["agent", `answer ${i}`]);
    await confirm(["Add retries to alpha's caller, with backoff as you decided"], "ok go ahead");
    said(["agent", "Item 1: retries."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await reading(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    const decision = loadBucket(root(), "decisions")[0]!;
    expect((await where(decision.id)).join("\n")).toMatch(/function alpha in src\/a\.ts/);
  });

  it("L66: an edit modified again before its first commit is still linked, through the later change", async () => {
    await confirm(["Add a retry helper"]);
    said(["agent", "Item 1: the helper."]);
    await writeCall("w1", "src/retry.ts", () => write("src/retry.ts", "export function retry(n: number): number {\n  const tries = n + 3;\n  return tries * 2;\n}\n"));
    said(["agent", "Tidying it."]);
    await edit("e2", "src/retry.ts", () => change("src/retry.ts", "return tries * 2;", "return tries * 4;"));
    await commit("c1", "retry helper (item 1)");
    const found = codeFor(root(), [itemId("A", rb().confirmed[0]!.at, 1)]);
    const unit = found.find((f) => f.entry.name === "retry");
    expect(unit?.refs.map((r) => r.change).sort()).toEqual(["e2", "w1"]);
    expect(locate(map(), unit!.id)).toMatchObject({ status: "unit", place: { path: "src/retry.ts" } });
  });

  // Came out: the before-edit context says the code "carries approved work: Make alpha reject negative input ... Keep
  // to it" with no word that another author has since rewritten alpha in a commit no recorded session made (it notes
  // only that "the file has changed since Sieve's map last saw it").
  it("L71: code another tool or person rewrote outside recorded sessions isn't offered as a Claude task's approved work without saying so", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await commit("c1", "alpha guard (item 1)");
    const text = read("src/a.ts");
    const rewritten = text.replace(/export function alpha[\s\S]*?\n}\n/, "export function alpha(n: number): number {\n  return Math.max(0, n) * 6 + 20;\n}\n");
    write("src/a.ts", rewritten);
    gitIn(repo, "-c", "user.name=codex", "add", "-A");
    execFileSync("git", ["-c", "user.name=codex", "-c", "user.email=codex@example.com", "commit", "-qm", "codex: simplify alpha"], { cwd: repo, windowsHide: true });
    const out = context(await beforeEdit("x1", "src/a.ts", "return Math.max(0, n) * 6 + 20;"));
    expect(out).toContain("Make alpha reject negative input");
    // (The context's own note "the file has changed since Sieve's map last saw it" is about the map's step, not authorship.)
    expect(out).toMatch(/outside (the |any )?recorded (session|call)|not made in a recorded|another (author|tool)|by someone else/i);
  });

  // Came out: the before-edit context for check_expiry brings in item 1 (the grace line's change) through the file's own
  // id: a one-line module constant is no unit, so the change was put on the file, and every unit of the file takes it.
  it("Appendix B (reverse question by file, Python): an item tied to a module-level line isn't brought in for another unit of the same file", async () => {
    write("auth/expiry.py", "GRACE = 30\n\n\ndef check_expiry(token, now):\n    limit = token.issued + token.ttl\n    return now <= limit\n");
    git("add", "-A");
    git("commit", "-qm", "expiry");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    await confirm(["Raise the grace period to 60 seconds"]);
    said(["agent", "Item 1: the grace constant."]);
    await edit("e1", "auth/expiry.py", () => change("auth/expiry.py", "GRACE = 30", "GRACE = 60"));
    expect(context(await beforeEdit("x1", "auth/expiry.py", "return now <= limit"))).not.toContain("grace period");
  });

  // Came out: the same in TypeScript: item 1 comes in for checkExpiry by the file's id.
  it("Appendix B (reverse question by file, TypeScript): an item tied to a one-line constant isn't brought in for a function beside it", async () => {
    write("src/expiry.ts", "export const GRACE = 30;\n\nexport function checkExpiry(issued: number, ttl: number, now: number): boolean {\n  const limit = issued + ttl;\n  return now <= limit;\n}\n");
    git("add", "-A");
    git("commit", "-qm", "expiry");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    await confirm(["Raise the grace period to 60 seconds"]);
    said(["agent", "Item 1: the grace constant."]);
    await edit("e1", "src/expiry.ts", () => change("src/expiry.ts", "GRACE = 30", "GRACE = 60"));
    expect(context(await beforeEdit("x1", "src/expiry.ts", "return now <= limit;"))).not.toContain("grace period");
  });

  // Came out: after the owner confirmed taking the cache back out, another session editing alpha is still told alpha
  // "carries approved work: Cache alpha's result ... Keep to it", unmarked.
  // Still present (lead's review of #456, 2026-11-23): the before-edit context now adds "no later status is on record,
  // check before keeping to it" to every link, which matched the old assertion's words without knowing of the reversal.
  // A note shown on every link is no mechanism. The reversal is in the owner's confirmed read-back; until something ties
  // it to the earlier item (group 10), the item isn't shown as reversed.
  // Fixed with group 10 (2026-11-24): the read-back record keeps each approved item's status; a confirmed item taking
  // back an earlier one it names (readback.item_reverses) marks it replaced, and the before-edit context shows it as
  // history. The note on every link is gone: it is said only of an item with nothing on record.
  it("Appendix B (supersession): an approval the owner later reversed isn't brought in as approved work to keep to", async () => {
    await confirm(["Cache alpha's result"]);
    said(["agent", "Item 1: the cache."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return scaled - 1;", "  cache.set(n, scaled - 1);\n  return scaled - 1;"));
    await commit("c1", "cache alpha (item 1)");
    await owner("Actually no cache in alpha after all.");
    await confirm(["Take the cache back out of alpha: caching alpha is dropped"]);
    const out = context(await beforeEdit("x1", "src/a.ts", "const scaled = shifted * 3;"));
    const after = (out.split("Cache alpha's result")[1] ?? "").replace(/no later status is on record[^.\n]*/gi, "");
    expect(!out.includes("Cache alpha's result") || /reversed|dropped|superseded|withdrawn|replaced/i.test(after)).toBe(true);
  });

  // Came out: e1, made before any read-back existed, is tied to item 1 by the commit (how "commit"), with no note that
  // the approval came after the change.
  // Fixed with group 10 (2026-11-24): the commit's tie says the change was made before the owner approved the item.
  it("Appendix B (timing): a change made before the owner approved anything isn't tied, unmarked, to an item approved afterwards", async () => {
    await edit("e1", "src/a.ts", guardAlpha);
    await confirm(["Make alpha reject negative input"]);
    await commit("c1", "alpha guard (item 1)");
    const tie = changeOf("e1")?.for;    expect(!tie?.items.length || /after|before/i.test(tie?.note ?? "")).toBe(true);
  });

  // Came out: e2 (the notes typo, nothing to do with item 1) is tied to item 1 by the commit; with no model answering,
  // the reason judge only warns (live: see live-code-links-2.mjs).
  // Fixed with group 10 (2026-11-24): with no model, an untied change takes the named item only in the files the item's
  // tied changes touched, said to be by rule (changes.ts commitTies).
  it("B56, B64: a commit naming one item doesn't tie an unrelated change it also carries to that item", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha's guard."]);
    await edit("e1", "src/a.ts", guardAlpha);
    said(["agent", "Fixing a typo in the notes while I'm here."]);
    await edit("e2", "notes.txt", () => write("notes.txt", "Notes.\n"));
    await commit("c1", "alpha guard (item 1)");
    expect(changeOf("e2")?.for?.items ?? []).toEqual([]);
  });

  // Came out: five problems, one per change, each "committed in <sha> outside a recorded commit"; nothing groups them.
  it("S126, L64 (G-A): several changes missing their reason for one cause are reported as one item naming the cause, not one per change", async () => {
    for (let i = 0; i < 5; i++) await edit(`e${i}`, `docs/n${i}.md`, () => write(`docs/n${i}.md`, `note number ${i}\n`));
    git("add", "-A");
    git("commit", "-qm", "notes, committed by hand");
    const sha = git("rev-parse", "HEAD").trim().slice(0, 8);
    const report = checkRecords(loadConfig(project, env), root(), changesScope(root(), project, readChanges(root()), "test"));
    expect(report.problems.filter((p) => p.includes(sha))).toHaveLength(1);
  });

  it("L65 (sessions here): `sieve where` (no session of its own) finds an item's code tied in a session of this checkout", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha's guard."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const id = itemId("A", rb().confirmed[0]!.at, 1);
    const out = (await where(id)).join("\n");
    expect(out).toMatch(/function alpha in src\/a\.ts/);
  });

  // Came out: in the other copy, `sieve where` says "No code is tied to it on record (unrecorded ...)" and nothing says
  // that sessions kept in another copy of the project (another PC, a clone) weren't searched.
  it("L65 (sessions elsewhere): before answering 'unrecorded', where searches every copy's sessions or says it didn't", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await commit("c1", "alpha guard (item 1)");
    const id = itemId("A", rb().confirmed[0]!.at, 1);
    const clone = join(repo, "..", `${repo.split(/[\\/]/).pop()}-clone`);
    execFileSync("git", ["clone", "-q", repo, clone], { windowsHide: true });
    try {
      mkdirSync(join(clone, "proj", ".sieve", "config"), { recursive: true });
      for (const f of ["hooks.json", "systems.json", "settings.json"]) writeFileSync(join(clone, "proj", ".sieve", "config", f), readFileSync(join(project, ".sieve", "config", f)));
      const out = (await where(id, join(clone, "proj"))).join("\n");
      expect(/function alpha/.test(out) || /other (copies|machines|checkouts|clones)|only this (copy|machine|checkout)/i.test(out)).toBe(true);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });

  // Came out: the clone has no records at all ("No code is tied to it on record"): records are kept per checkout folder,
  // with no project identity a clone shares.
  it("L70: a clone of the repository (the same project) shares its sessions' records", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await commit("c1", "alpha guard (item 1)");
    const id = itemId("A", rb().confirmed[0]!.at, 1);
    const clone = join(repo, "..", `${repo.split(/[\\/]/).pop()}-clone2`);
    execFileSync("git", ["clone", "-q", repo, clone], { windowsHide: true });
    try {
      mkdirSync(join(clone, "proj", ".sieve", "config"), { recursive: true });
      for (const f of ["hooks.json", "systems.json", "settings.json"]) writeFileSync(join(clone, "proj", ".sieve", "config", f), readFileSync(join(project, ".sieve", "config", f)));
      expect((await where(id, join(clone, "proj"))).join("\n")).toMatch(/function alpha in src\/a\.ts/);
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------------------------------ meaning, guesses

describe("search by meaning and its guesses", () => {
  const meaningOn = () => layer({ extensions: { meaning: { enabled: true } }, meaning: { describe: false } });
  const bucket = (key: string, items: object[]) => {
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", `${key}.json`), JSON.stringify({ items }));
  };
  const item = (id: string, text: string) => ({ id, text, quote: text.toLowerCase(), status: "outstanding", source: { session: "S0", role: "owner", at: "t" }, history: [] });

  it("L62: a task saying 'web' isn't offered for code in web.py (or web.ts) on the file's name alone", async () => {
    meaningOn();
    write("app/web.py", "def render_page(rows):\n    body = ''.join(rows)\n    return '<html>' + body\n");
    write("src/web.ts", "export function renderPage(rows: string[]): string {\n  const body = rows.join('');\n  return '<html>' + body;\n}\n");
    git("add", "-A");
    git("commit", "-qm", "web");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    bucket("commitments_tasks", [item("c-0000aaaa", "Reject expired web tokens")]);
    expect(context(await beforeEdit("x1", "app/web.py", "body = ''.join(rows)"))).not.toContain("Reject expired web tokens");
    expect(context(await beforeEdit("x2", "src/web.ts", "const body = rows.join('');", "C"))).not.toContain("Reject expired web tokens");
  });

  it("L98: for code the sessions never changed, a related-sounding owner request is at most a labelled guess, never approved work", async () => {
    meaningOn();
    write("src/report.ts", "export function renderTotals(rows: number[]): string {\n  const sum = rows.reduce((a, b) => a + b, 0);\n  return `total ${sum}`;\n}\n");
    git("add", "-A");
    git("commit", "-qm", "report");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    bucket("decisions", [{ ...item("d-0000bbbb", "Speed up the report totals rendering"), status: "current" }]);
    bucket("goals_requirements", [{ ...item("g-0000cccc", "Report totals render quickly"), status: "current" }]);
    const out = context(await beforeEdit("x1", "src/report.ts", "const sum = rows.reduce((a, b) => a + b, 0);"));
    expect(out).not.toMatch(/carries approved work/);
    if (out) expect(out).toMatch(/a guess by word match, not a recorded link/);
  });

  // What came out: no unit (rejectStale isn't found); two config patterns matching "refused" as guesses; and "3 units
  // still wait for a description, so they can be found only by name and code". Finding it needs the descriptions (live).
  it("B47 (deterministic half): a 'where' question in other words than the code's, with no descriptions yet, says why it can't find code, not that there is none", async () => {
    meaningOn();
    write("src/session.ts", "export function rejectStale(issued: number, now: number): boolean {\n  return now - issued > 3600;\n}\n");
    git("add", "-A");
    git("commit", "-qm", "session");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    const lines: string[] = [];
    await cli(["find", "where are expired logins refused", "--project", project], env, (l) => lines.push(l));
    const out = lines.join("\n");
    expect(/rejectStale/.test(out) || /not evidence that nothing exists|wait for a description, so they can be found only by name and code/.test(out)).toBe(true);
    expect(out).not.toMatch(/nothing governs|no such code/i);
  });
});

// ------------------------------------------------------------------------------------------ read-back go-aheads

describe("which owner messages approve", () => {
  it("L63: 'ok back to work' after a status report, and 'ok what can we now do?' after a read-back, approve nothing", async () => {
    said(["agent", "Yes, the session is now working in the new folder."]);
    await owner("ok back to work");
    expect(rb().confirmed).toEqual([]);
    said(["agent", readback(["Rename beta to shout"])]);
    await owner("ok what can we now do? whats next?");
    expect(rb().confirmed).toEqual([]);
  });

  // Came out (core default: patterns, judge off): "ok, add retries to fetch()" confirmed the read-back "1. Rename beta to
  // shout", so the rename is approved by a message asking for something else. (Live judge: live-code-links-2.mjs.)
  it("S131: 'ok go ahead and do it' confirms the read-back; 'ok, add retries to fetch()' is a new request, not a yes to a read-back about something else", async () => {
    said(["agent", readback(["Rename beta to shout"])]);
    await owner("ok, add retries to fetch()");
    expect(rb().confirmed).toEqual([]);
    said(["agent", readback(["Rename beta to shout"])]);
    await owner("ok go ahead and do it");
    expect(rb().confirmed).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------ the transcript reader

describe("the transcript reader", () => {
  const queued = (prompt: unknown, kind = "human") => ({ type: "attachment", uuid: `q${++entries}`, timestamp: new Date().toISOString(), attachment: { type: "queued_command", prompt, origin: { kind } } });

  it("L69, B46: an owner message typed while the agent was busy (a queued command) is read as the owner's", () => {
    said(["owner", "start the import"], ["agent", "Starting the import now."]);
    appendFileSync(transcript, `${JSON.stringify(queued("you need to use the cli proxy"))}\n`);
    appendFileSync(transcript, `${JSON.stringify(queued([{ type: "text", text: "and keep captcha in approval mode" }]))}\n`);
    said(["agent", "Switching to the cli proxy."]);
    const owners = readSegments(transcript, 0).segments.filter((s) => s.role === "owner").map((s) => s.text);
    expect(owners).toEqual(["start the import", "you need to use the cli proxy", "and keep captcha in approval mode"]);
  });

  // Came out: readSegments returns only { segments, next }; the hook error entry (and any other kind it doesn't know)
  // is skipped with no count or name anywhere, and reading.jsonl's line has no word of it either.
  it("L79, B59: an entry kind the reader doesn't know (attachment/hook_non_blocking_error) is reported, not dropped silently", async () => {
    said(["owner", "run it"]);
    appendFileSync(transcript, `${JSON.stringify({ type: "attachment", uuid: "h1", timestamp: new Date().toISOString(), attachment: { type: "hook_non_blocking_error", hookName: "PostToolUse", stderr: "boom" } })}\n`);
    appendFileSync(transcript, `${JSON.stringify({ type: "brand-new-kind", uuid: "h2", timestamp: new Date().toISOString(), message: { content: "?" } })}\n`);
    said(["agent", "Done."]);
    const got = readSegments(transcript, 0) as unknown as Record<string, unknown>;
    await reading(proxy(JSON.stringify({ items: [], updates: [], current_state: "" })));
    const logged = JSON.stringify(jsonl(join(root(), "reading.jsonl")));
    expect(JSON.stringify(got).includes("hook_non_blocking_error") || logged.includes("hook_non_blocking_error")).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------ guards, secrets, install

describe("guards, secrets and the installed hook", () => {
  const guardCtx = () => ({ deadlineMs: Infinity, home: join(repo, "home"), host: "BOX", calls: [], project, root: root() });
  const guard = (tool: string, input: Record<string, unknown>) => {
    layer({ extensions: { guards: { enabled: true } } });
    const out = guardParts["guards.check"]!.onTool!(loadConfig(project, env), session(), { hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: `g${++entries}`, tool_input: input }, guardCtx());
    return typeof out === "string" ? out : null;
  };

  // Came out: both briefs are stopped as guards_detached: the brief's inline code holds the command, and the "never" /
  // "do not" before it isn't read.
  it("L80: a brief that names a detaching command only to forbid it isn't stopped as a detach", () => {
    expect(guard("Agent", { description: "tests", prompt: "Run the suite in the foreground. Never use `nohup npm test &`; wait for it to finish." })).toBeNull();
    expect(guard("mcp__t3-code__delegate_task", { task: "Do not start the server with `npm run dev &`. Use run_in_background instead." })).toBeNull();
  });

  // Came out: rulecheck lets `cat .env` and `cat ~/.codex/config.toml` through with no stop and no warning: only a key
  // written in the command itself is warned about. The key then reaches the agent in the tool's output.
  it("L97 (before the tool): a command that prints a file holding keys is stopped or warned about", () => {
    const c = loadConfig(project, env);
    for (const command of ["cat .env", "cat ~/.codex/config.toml", "Get-Content $HOME\\.codex\\config.toml"]) {
      const got = ruleCheck(c, command.startsWith("Get-") ? "PowerShell" : "Bash", { command }, { folder: session(), root: root(), cwd: project });
      expect(got.stop ?? got.warn, command).toBeTruthy();
    }
  });

  it("L97 (records): a key in a tool's output is never written into Sieve's records", async () => {
    const key = "sk-ant-api03-FAKEFAKEFAKEFAKE1234";
    await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: "Bash", tool_use_id: "b1", tool_input: { command: "cat .env" }, tool_response: { stdout: `ANTHROPIC_API_KEY=${key}\n`, stderr: "" } }, env);
    const actions = readFileSync(join(session(), "actions.jsonl"), "utf8");
    expect(actions).not.toContain(key);
    expect(actions).toContain("<redacted>");
  });

  const runInstalled = (shellExe: string, args: (cmd: string) => string[]) => {
    const command = plannedHooks(loadConfig(project, env)).UserPromptSubmit![0]!.command as string;
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, SIEVE_PROJECT: project };
    delete childEnv.CLAUDE_PROJECT_DIR;
    delete childEnv.SIEVE_STATE;
    const input = JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "P", cwd: project, transcript_path: transcript, prompt: "Please rename beta to shout" });
    const got = spawnSync(shellExe, args(command), { cwd: project, env: childEnv, input, encoding: "utf8", windowsHide: true, timeout: 60_000 });
    // The hook ran and read its input: session P's folder (the id came only through stdin) has the turn's mark.
    return { got, ran: existsSync(join(root(), "P", "turn.json")) };
  };

  it.runIf(process.platform === "win32")("B60, S121: the installed hook command runs when started through powershell -Command", () => {
    const { got, ran } = runInstalled("powershell.exe", (cmd) => ["-NoProfile", "-NonInteractive", "-Command", cmd]);
    expect(got.status, got.stderr).toBe(0);
    expect(ran).toBe(true);
  });

  // Claude Code's shell on Windows is Git Bash (CLAUDE_CODE_GIT_BASH_PATH, else Git's own), not whatever `bash` the
  // PATH finds first: from PowerShell that is WSL's launcher (C:\Windows\System32\bash.exe), which failed with no Linux
  // installed ("execvpe(/bin/bash) failed"), so this test failed when the suite ran from PowerShell (2026-11-25).
  const claudeBash = (): string => {
    if (process.platform !== "win32") return "bash";
    if (process.env.CLAUDE_CODE_GIT_BASH_PATH) return process.env.CLAUDE_CODE_GIT_BASH_PATH;
    const core = execFileSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true }).trim();
    return join(core, "..", "..", "..", "bin", "bash.exe");
  };

  it("B60, S121: the installed hook command runs when started through bash -c (Claude Code's shell)", () => {
    const { got, ran } = runInstalled(claudeBash(), (cmd) => ["-c", cmd]);
    expect(got.status, got.stderr).toBe(0);
    expect(ran).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------ damaged state, commitments

describe("damaged records and commitments that gate a run", () => {
  // Came out: with changes.jsonl null-filled (as a crash leaves it), `sieve check --records` says "clean" (exit 0): the
  // unreadable lines are skipped and nothing reports the damage, so the uncommitted change vanishes from the check.
  it("B61: a records file left null-filled by a crash is reported, not read as empty", async () => {
    await edit("e1", "src/a.ts", guardAlpha);
    const file = join(session(), "changes.jsonl");
    writeFileSync(file, Buffer.alloc(statSync(file).size));
    const lines: string[] = [];
    const code = await cli(["check", "--records", "--since", "2000-01-01", "--project", project], env, (l) => lines.push(l));    expect(code !== 0 && /damag|unreadable|corrupt|null/i.test(lines.join("\n"))).toBe(true);
  });

  // Came out: the run goes through: no part reads open commitments before a tool (the on-stop check reports
  // outstanding work after the turn only).
  it("B43: an open commitment to do something before anything runs holds the run until it is met", async () => {
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(
      join(root(), "buckets", "commitments_tasks.json"),
      JSON.stringify({ items: [{ id: "c-1111aaaa", text: "Send the M5b design to SemAtlas for review before anything runs", status: "outstanding", who: "agent", source: { session: "A", role: "agent", at: "t" }, history: [] }] }),
    );
    const out = await pre("Bash", "b1", { command: "node experiment/run-m5b.js", description: "Run the M5b trial" });
    expect((out.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision).toBe("deny");
  });
});

// Group 9 of the audit (docs/reference-faults.md, "Following code"), on cases other than the faults' own: other
// languages, other shapes of history, other wordings. Everything runs through the hooks with the agent doing nothing
// special: Sieve records, follows and answers on its own.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeFor, loadLinks, loadMap, locate, type AtlasMap } from "../src/atlas/map.js";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { itemId } from "../src/parts/readback.js";
import { loadBucket, readingPass } from "../src/reading.js";
import { run as cli } from "../../cli/src/sieve.js";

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
async function call(tool: string, id: string, input: object, act: () => void): Promise<void> {
  await handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
  act();
  await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
}
const edit = (id: string, path: string, act: () => void) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, act);
const shell = (id: string, command: string, act: () => void) => call("Bash", id, { command }, act);
const commit = (id: string, message: string) =>
  shell(id, `git commit -qam "${message}"`, () => {
    git("add", "-A");
    git("commit", "-qm", message);
  });
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
/**
 * What an edit is told before it touches code, from another session: a new one each time unless named (each link is
 * brought in once per session, which isn't what most of these tests are about).
 */
let sessions = 0;
const beforeEdit = async (path: string, old: string | null, sessionId = `B${++sessions}`) => {
  const input = old === null ? { file_path: join(project, path), content: "x" } : { file_path: join(project, path), old_string: old, new_string: `${old} ` };
  const id = `x${++sessions}`;
  return context(await handle({ hook_event_name: "PreToolUse", session_id: sessionId, cwd: project, transcript_path: join(repo, "b.jsonl"), tool_name: old === null ? "Write" : "Edit", tool_use_id: id, tool_input: input }, env));
};

let entries = 0;
// Message times on the real clock, in order, as Claude Code writes them: the owner's message is stamped when sent,
// before its hook runs, so a read-back confirmed by it is recorded after it (atlas.ts statusesById compares the two).
let clock = 0;
const now = () => (clock = Math.max(Date.now(), clock + 1));
function said(who: "owner" | "agent", text: string, at = now()): void {
  const stamp = { uuid: `u${++entries}`, timestamp: new Date(at).toISOString() };
  const line = who === "owner" ? { type: "user", ...stamp, message: { role: "user", content: text } } : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  appendFileSync(transcript, `${JSON.stringify(line)}\n`);
}
async function owner(text: string): Promise<void> {
  const at = now();
  await handle({ hook_event_name: "UserPromptSubmit", ...base(), prompt: text }, env);
  said("owner", text, at);
}
async function confirm(items: string[]): Promise<string> {
  said("agent", `Read-back:\nI take you to approve:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nShall I go ahead?`);
  await owner("yes");
  const rb = JSON.parse(readFileSync(join(session(), "readback.json"), "utf8")) as { confirmed: { at: string }[] };
  return rb.confirmed.at(-1)!.at;
}
const map = (): AtlasMap => loadMap(root())!;
const idOf = (path: string, name: string) => Object.entries(map().ids).find(([, e]) => e.status === "unit" && e.path === path && e.name === name)?.[0] as string;
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const change = (path: string, from: string, to: string) => {
  const text = read(path);
  if (!text.includes(from)) throw new Error(`${path} has no ${JSON.stringify(from)}`);
  write(path, text.replace(from, to));
};
const sieve = async (...args: string[]) => {
  const lines: string[] = [];
  await cli([...args, "--project", project], env, (l) => lines.push(l));
  return lines.join("\n");
};
const proxy =
  (...answers: string[]): Post =>
  async () => {
    const answer = answers.shift();
    return answer === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: answer } }] } };
  };
const reading = (post: Post) => readingPass(loadConfig(project, env), root(), session(), "A", transcript, new Date().toISOString(), { deadlineMs: Infinity, home: join(repo, "home"), host: "BOX", post });

const ALPHA = "export function alpha(n: number): number {\n  const doubled = n * 2;\n  const shifted = doubled + 7;\n  const scaled = shifted * 3;\n  return scaled - 1;\n}\n";
const BETA = "export function beta(s: string): string {\n  const upper = s.toUpperCase();\n  const trimmed = upper.trim();\n  return `<${trimmed}>`;\n}\n";

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-atlas-gov-"));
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
      parts: { SessionStart: [], UserPromptSubmit: ["readback"], PreToolUse: ["readback", "atlas", "changes"], PostToolUse: ["changes"], PostToolUseFailure: ["changes"], Stop: [], SessionEnd: [] },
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
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\n*.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", `import { log } from "./log";\n\n${ALPHA}\n${BETA}`);
  write("m.py", "def total(rows):\n    s = 0\n    for r in rows:\n        s += r.amount\n    return s\n\n\ndef label(x):\n    return str(x)\n");
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("what a link covers: work the code carries, and history (L15, L52, S129, S134, B45)", () => {
  it("Python: a change's lines partly replaced stay its work; all replaced, it is history, naming the change that replaced them", async () => {
    await confirm(["Count only paid rows"]);
    said("agent", "Item 1: paid rows.");
    await edit("e1", "m.py", () => change("m.py", "        s += r.amount\n", "        if not r.paid:\n            continue\n        s += r.amount\n"));
    await confirm(["Skip rows marked void too"]);
    said("agent", "Item 1: void rows.");
    await edit("e2", "m.py", () => change("m.py", "        if not r.paid:\n", "        if not r.paid or r.void:\n"));
    // One session throughout: a link brought in as work the code carries comes again once it turns to history.
    let text = await beforeEdit("m.py", "return s", "B");
    expect(text.split("History")[0]).toContain("Count only paid rows"); // its `continue` line is still there
    expect(text.split("History")[0]).toContain("Skip rows marked void too");
    await confirm(["Write total as one sum"]);
    said("agent", "Item 1: one sum.");
    await edit("e3", "m.py", () => change("m.py", "    s = 0\n    for r in rows:\n        if not r.paid or r.void:\n            continue\n        s += r.amount\n    return s\n", "    return sum(r.amount for r in rows if r.paid and not r.void)\n"));
    text = await beforeEdit("m.py", "return sum(r.amount for r in rows if r.paid and not r.void)", "B");
    const [now, history = ""] = text.split("History");
    expect(now).toContain("Write total as one sum");
    expect(now).not.toContain("Count only paid rows");
    expect(history).toMatch(/Count only paid rows.*history: the lines it wrote here are all replaced since, by recorded change e3/);
    expect(history).toMatch(/Skip rows marked void too.*by recorded change e3/);
  });

  it("an item that only took lines out stays with the unit (nothing it wrote can be replaced)", async () => {
    await confirm(["Drop the shift from alpha"]);
    said("agent", "Item 1: the shift.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const shifted = doubled + 7;\n  const scaled = shifted * 3;", "  const scaled = doubled * 3;"));
    await confirm(["Make beta lower case"]);
    said("agent", "Item 1: beta.");
    await edit("e2", "src/a.ts", () => change("src/a.ts", "s.toUpperCase()", "s.toLowerCase()"));
    const text = await beforeEdit("src/a.ts", "return scaled - 1;");
    expect(text).toMatch(/carries approved work[\s\S]*Drop the shift from alpha/);
    expect(text).not.toMatch(/History/);
  });
});

describe("code changed outside recorded sessions (L48, L71, S130)", () => {
  it("an edit made in the owner's editor (no call, not committed) that rewrote a linked unit is history before the next edit, and says so", async () => {
    await confirm(["Make alpha reject negative input"]);
    said("agent", "Item 1: alpha.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  if (n < 0) throw new Error(\"negative\");\n  const doubled = n * 2;"));
    write("src/a.ts", read("src/a.ts").replace(/export function alpha[\s\S]*?\n}\n/, "export function alpha(n: number): number {\n  return Math.max(n, 0) * 6 + 20;\n}\n"));
    const text = await beforeEdit("src/a.ts", "return Math.max(n, 0) * 6 + 20;");
    expect(text).toMatch(/History[\s\S]*Make alpha reject negative input.*replaced since, outside recorded sessions/);
    expect(text).not.toMatch(/carries approved work/);
    expect(await sieve("governs", "alpha")).toMatch(/written outside recorded sessions/);
  });

  it("a unit a recorded change touched under no item says so, apart from code written outside recorded sessions", async () => {
    await confirm(["Make alpha reject negative input"]);
    said("agent", "Item 1: alpha.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  if (n < 0) throw new Error(\"negative\");\n  const doubled = n * 2;"));
    said("agent", "Tidying beta while here.");
    await edit("e2", "src/a.ts", () => change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();"));
    const text = await beforeEdit("src/a.ts", "return `<${trimmed}>`;");
    expect(text).toMatch(/function beta .*no recorded item governs it: recorded change e2 wrote 1 of its 5 lines, tied to no item; the other 4 were written outside recorded sessions/);
    expect(text).not.toContain("Make alpha reject negative input");
  });

  it("`sieve governs` answers by unit name and by file:line, and for code never recorded says unknown", async () => {
    await confirm(["Make alpha reject negative input"]);
    said("agent", "Item 1: alpha.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  if (n < 0) throw new Error(\"negative\");\n  const doubled = n * 2;"));
    const byName = await sieve("governs", "alpha");
    expect(byName).toMatch(/function alpha \[id \w+\] in src\/a\.ts, lines 3-9:\n  Carries approved work:\n  - .*Make alpha reject negative input/);
    expect(byName).toMatch(/Its lines: 1 by recorded change e1; 6 written outside recorded sessions/);
    const betaLine = read("src/a.ts").split("\n").findIndex((l) => l.includes("const upper")) + 1;
    const byLine = await sieve("governs", `src/a.ts:${betaLine}`);
    expect(byLine).toMatch(/function beta .*\n  No recorded item is linked to it\.\n  Its lines: none by a recorded change; 5 written outside recorded sessions .*\(unknown what governs them\)/);
    expect(byLine).not.toContain("function alpha");
  });
});

describe("a change outside any unit stays with its lines (Appendix B, reverse question by file; L51)", () => {
  it("TypeScript: the constant's item comes for an edit of the constant's line and for a whole-file Write, not for a function beside it", async () => {
    write("src/limits.ts", "export const LIMIT = 30;\nexport const FLOOR = 1;\n\nexport function clamp(n: number): number {\n  const top = Math.min(n, LIMIT);\n  return Math.max(top, FLOOR);\n}\n");
    git("add", "-A");
    git("commit", "-qm", "limits");
    await edit("e0", "notes.txt", () => write("notes.txt", "n\n"));
    await confirm(["Raise the limit to 90"]);
    said("agent", "Item 1: the limit.");
    await edit("e1", "src/limits.ts", () => change("src/limits.ts", "LIMIT = 30", "LIMIT = 90"));
    expect(await beforeEdit("src/limits.ts", "return Math.max(top, FLOOR);")).not.toContain("Raise the limit to 90");
    expect(await beforeEdit("src/limits.ts", "export const FLOOR = 1;")).not.toContain("Raise the limit to 90");
    expect(await beforeEdit("src/limits.ts", "export const LIMIT = 90;")).toContain("Raise the limit to 90");
    expect(await beforeEdit("src/limits.ts", null)).toContain("Raise the limit to 90");
  });

  it("an item whose function and module line were both removed since: `where` says history and lost, never the file as where its code is", async () => {
    const at = await confirm(["Add gamma with its limit"]);
    said("agent", "Item 1: gamma.");
    await edit("e1", "src/a.ts", () => write("src/a.ts", `${read("src/a.ts")}\nconst GAMMA_LIMIT = 10;\n\nexport function gamma(n: number): number {\n  const sq = n * n;\n  return Math.min(sq, GAMMA_LIMIT);\n}\n`));
    await confirm(["Remove gamma"]);
    said("agent", "Item 1: removing gamma.");
    await edit("e2", "src/a.ts", () => change("src/a.ts", "\nconst GAMMA_LIMIT = 10;\n\nexport function gamma(n: number): number {\n  const sq = n * n;\n  return Math.min(sq, GAMMA_LIMIT);\n}\n", ""));
    const first = itemId("A", at, 1);
    const found = codeFor(root(), [first]);
    expect(found.map((f) => `${f.entry.kind} ${f.entry.status}`).sort()).toEqual(["file unit", "function lost"]);
    const out = await sieve("where", first);
    expect(out).toMatch(/history: the lines it wrote in the file src\/a\.ts are all replaced since/);
    expect(out).toMatch(/function gamma \(lost\)/);
    expect(out).not.toMatch(/: the file src\/a\.ts$/m);
  });
});

describe("an item the owner took back (Appendix B, supersession)", () => {
  it("a decision the reading pass filed from the read-back item and later marked superseded is history, not work to keep to", async () => {
    await confirm(["Cache alpha's result"]);
    said("agent", "Item 1: the cache.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return scaled - 1;", "  cache.set(n, scaled - 1);\n  return scaled - 1;"));
    await reading(proxy(JSON.stringify({ items: [{ bucket: "decisions", text: "Cache alpha's result", status: "current", source: "A1", quote: "Cache alpha's result" }], updates: [], current_state: "" })));
    const decision = loadBucket(root(), "decisions")[0]!;
    expect(decision.readback_items?.length).toBe(1);
    let text = await beforeEdit("src/a.ts", "const scaled = shifted * 3;");
    expect(text).toMatch(/carries approved work[\s\S]*Cache alpha's result/);
    expect(text).not.toMatch(/No later status is on record/); // the buckets know it: current
    await owner("Drop the alpha cache, it is replaced by the shared cache.");
    await reading(proxy(JSON.stringify({ items: [], updates: [{ id: decision.id, status: "superseded", source: "O1", quote: "Drop the alpha cache" }], current_state: "" })));
    text = await beforeEdit("src/a.ts", "const doubled = n * 2;");
    expect(text).not.toMatch(/carries approved work/);
    expect(text).toMatch(new RegExp(`History[\\s\\S]*Cache alpha's result.*the owner has since replaced \\(superseded\\) it: ${decision.id} is superseded`));
  });

  // Found 2026-11-26 on this repo's records (d-fbae41f8, d-ed6f9819, d-382fba99): the owner's yes to a read-back item also
  // superseded an older decision ("no experiments next"), and the reading pass tied that old decision to the new item, so
  // the new, current work was shown as "the owner has since replaced it". A decision's reversal counts against an item
  // only when the owner said it after the item was confirmed; one said by the confirmation itself (or before) is what
  // the item replaced. Both wordings of time (said_at, or only at) are covered.
  it("a decision the item's own confirmation replaced doesn't make the item history; one reversed later does", async () => {
    const at = await confirm(["Run the experiments"]);
    said("agent", "Item 1: the experiments.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return scaled - 1;", "  run(n);\n  return scaled - 1;"));
    const item = { id: itemId("A", at, 1), readback_at: at, number: 1, how: "reader" };
    const before = new Date(Date.parse(at) - 2000).toISOString();
    const later = new Date(Date.parse(at) + 60_000).toISOString();
    const decision = (id: string, last: Record<string, string>) => ({ id, text: `Old decision ${id}`, status: "superseded", source: { session: "A", role: "owner", at: before }, readback_items: [item], history: [{ at: before, status: "current" }, { status: "superseded", by: "owner", ...last }] });
    const put = (items: object[]) => {
      mkdirSync(join(root(), "buckets"), { recursive: true });
      writeFileSync(join(root(), "buckets", "decisions.json"), JSON.stringify({ items }));
    };
    put([decision("d-0000000a", { at: later, said_at: before }), decision("d-0000000b", { at: before })]);
    let text = await beforeEdit("src/a.ts", "const scaled = shifted * 3;");
    expect(text).toMatch(/carries approved work[\s\S]*Run the experiments/);
    expect(text).not.toMatch(/has since replaced/);
    put([decision("d-0000000c", { at: later, said_at: later })]);
    text = await beforeEdit("src/a.ts", "const doubled = n * 2;");
    expect(text).toMatch(/Run the experiments.*the owner has since replaced \(superseded\) it: d-0000000c is superseded/);
  });

  // The read-back record keeps each approved item's own status (dropped, replaced), so no reading pass is needed for it:
  // with none, the item is work to keep to until the owner withdraws or replaces it, then history.
  it("with no reading pass, an item the owner withdrew is history, by the read-back record's own status", async () => {
    await confirm(["Log alpha's input", "Make beta keep inner spaces"]);
    said("agent", "Item 1: logging.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  log(n);\n  const doubled = n * 2;"));
    let text = await beforeEdit("src/a.ts", "const scaled = shifted * 3;");
    expect(text).toMatch(/carries approved work[\s\S]*Log alpha's input/);
    expect(text).not.toMatch(/status is on record/);
    await owner("drop item 1");
    text = await beforeEdit("src/a.ts", "const doubled = n * 2;");
    expect(text).not.toMatch(/carries approved work/);
    expect(text).toMatch(/History[\s\S]*Log alpha's input.*the owner has since dropped it: the read-back record says so/);
  });

  it("with no reading pass, a later confirmed item that takes it back marks it replaced, naming the item that did", async () => {
    await confirm(["Log alpha's input"]);
    said("agent", "Item 1: logging.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  log(n);\n  const doubled = n * 2;"));
    await confirm(["Stop logging alpha's input: revert that log line"]);
    const text = await beforeEdit("src/a.ts", "const scaled = shifted * 3;");
    expect(text).not.toMatch(/carries approved work/);
    expect(text).toMatch(/History[\s\S]*Log alpha's input.*the owner has since replaced it: the read-back record says so by r-[0-9a-f]{8} \("Stop logging alpha's input: revert that log line"\)/);
  });

  it("a later item sharing one word with it, or not taking anything back, leaves it approved", async () => {
    await confirm(["Log alpha's input"]);
    said("agent", "Item 1: logging.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  log(n);\n  const doubled = n * 2;"));
    await confirm(["Revert the beta trim change"]); // takes something back, but shares no word with item 1
    await confirm(["Log alpha's output as well"]); // shares its words, but takes nothing back
    const text = await beforeEdit("src/a.ts", "const scaled = shifted * 3;");
    expect(text).toMatch(/carries approved work[\s\S]*Log alpha's input/);
    expect(text).not.toMatch(/History/);
  });
});

describe("commits brought in by one call are followed one by one (L5)", () => {
  it("three commits (edit, rename in place, move to a new file) brought in by a pull from another clone", async () => {
    const beta = idOf("src/a.ts", "beta");
    const other = mkdtempSync(join(tmpdir(), "sieve-atlas-clone-"));
    try {
      gitIn(other, "clone", "-q", repo, ".");
      const file = join(other, "proj", "src", "a.ts");
      const edit1 = readFileSync(file, "utf8").replace("const upper = s.toUpperCase();", "const upper = s.toLocaleUpperCase();").replace("const trimmed = upper.trim();", "const trimmed = upper.trimEnd();");
      writeFileSync(file, edit1);
      gitIn(other, "commit", "-qam", "edit beta");
      writeFileSync(file, edit1.replace("function beta", "function loud").replace("return `<${trimmed}>`;", "return `<${trimmed}>`.trim();"));
      gitIn(other, "commit", "-qam", "rename beta in place");
      const now = readFileSync(file, "utf8");
      const block = now.slice(now.indexOf("export function loud"));
      writeFileSync(file, now.replace(block, ""));
      writeFileSync(join(other, "proj", "src", "shout.ts"), block.replace("function loud", "function shout"));
      gitIn(other, "add", "-A");
      gitIn(other, "commit", "-qm", "move it");
      await shell("b1", "git pull --ff-only", () => git("pull", "-q", "--ff-only", other, "HEAD"));
      expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { path: "src/shout.ts", name: "shout" } });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it("an item tied to a unit keeps reaching it after the commits that renamed and moved it are pulled", async () => {
    await confirm(["Make beta keep inner spaces"]);
    said("agent", "Item 1: beta.");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();"));
    await commit("c1", "beta keeps inner spaces (item 1)");
    git("checkout", "-q", "-b", "side");
    change("src/a.ts", "function beta", "function shout");
    git("commit", "-qam", "rename");
    const now = read("src/a.ts");
    const block = now.slice(now.indexOf("export function shout"));
    write("src/a.ts", now.replace(block, ""));
    write("src/shout.ts", block.replace("return `<${trimmed}>`;", "return `<${trimmed}>!`;"));
    git("add", "-A");
    git("commit", "-qm", "move");
    git("checkout", "-q", "-");
    await shell("b2", "git merge --ff-only side", () => git("merge", "-q", "--ff-only", "side"));
    expect(await beforeEdit("src/shout.ts", "const upper = s.toUpperCase();")).toMatch(/carries approved work[\s\S]*Make beta keep inner spaces/);
    expect(Object.keys(loadLinks(root())).length).toBeGreaterThan(0);
  });
});

// Audit of Sieve against the reference's recorded faults (faults-A.md L28-L59: attributing edits to tasks and
// requests; answering what governs a unit). Sieve does the attribution another way than the reference: a change is
// tied to an approved item of the owner's confirmed read-back when the agent names it (the call's description, or its
// words before the call), or by the commit that carries it (parts/changes.ts); SemAtlas keeps the link on the unit's
// id, and before an edit the items tied to the units touched are brought in (parts/atlas.ts). Each test is the fault's
// own check run through that machinery and the hook entry; a test Sieve fails is marked it.fails with what came out.
// Model-judged parts are checked live by live-code-links-1.mjs (results in results-code-links-1.md).
//
// This file lives in the scratchpad (the session's guard stopped writes into the working copy); it imports the working
// copy's source by absolute path. To move it to packages/core/test/reference-faults/, replace
// "../../src/" with "../../src/" and the CLI path with "../../../cli/src/sieve.js".
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeFor, loadLinks, loadMap, locate, type AtlasMap } from "../../src/atlas/map.js";
import { loadConfig, pattern } from "../../src/config.js";
import { search } from "../../src/extensions/meaning/index.js";
import { tokens } from "../../src/extensions/meaning/words.js";
import { handle, type HookOutput } from "../../src/hook.js";
import type { Post } from "../../src/models.js";
import { readChanges, type Change } from "../../src/parts/changes.js";
import { itemId } from "../../src/parts/readback.js";
import { readSegments } from "../../src/reading.js";
import { run as cli } from "../../../cli/src/sieve.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  });

const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object, post?: Post) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env, post);
const postTool = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
const start = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
async function call(tool: string, id: string, input: object, act: () => void): Promise<HookOutput> {
  const out = await pre(tool, id, input);
  act();
  await postTool(tool, id, input);
  return out;
}
const edit = (id: string, path: string, act: () => void) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, act);
const shell = (id: string, command: string, act: () => void, description?: string) => call("Bash", id, { command, ...(description ? { description } : {}) }, act);
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
/**
 * What an edit is told before it touches code, asked from a fresh session ("B"): each link is brought in once per
 * session, and session A's own read-back hold isn't what these tests are about.
 */
const beforeEdit = (id: string, path: string, old: string) =>
  handle(
    { hook_event_name: "PreToolUse", session_id: "B", cwd: project, transcript_path: join(repo, "b.jsonl"), tool_name: "Edit", tool_use_id: id, tool_input: { file_path: join(project, path), old_string: old, new_string: `${old} ` } },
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
/** The owner's message: the UserPromptSubmit hook, then the message in the transcript (as Claude Code writes it). */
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
const where = async (query: string): Promise<string[]> => {
  const lines: string[] = [];
  await cli(["where", query, "--project", project], env, (l) => lines.push(l));
  return lines;
};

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
  repo = mkdtempSync(join(tmpdir(), "sieve-ref-links1b-"));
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
  layer();
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", `import { log } from "./log";\n\n${ALPHA}\n\n${BETA}\n`);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await start();
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

const guardAlpha = () => change("src/a.ts", "  const doubled = n * 2;", "  if (n < 0) throw new Error(\"negative\");\n  const doubled = n * 2;");

// ------------------------------------------------------------------------------------- attributing edits

describe("attributing edits to what the owner approved", () => {
  it("L28: an item whose done is proven by a test run still reaches the edit that did the work, not the test run", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha first."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await shell("b1", "npm test", () => {}, "Run the tests for item 1");
    const found = codeFor(root(), [itemId("A", rb().confirmed[0]!.at, 1)]);
    expect(found.map((f) => `${f.entry.kind} ${f.entry.name}`)).toContain("function alpha");
    expect([...new Set(found.flatMap((f) => f.refs.map((r) => r.change)))]).toEqual(["e1"]);
  });

  it("L29: with exactly one approved item, an unrelated edit (a debug line) stays unattributed", async () => {
    await confirm(["Add the grace period to session expiry"]);
    said(["agent", "Adding a debug line to see the timing."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return scaled - 1;", "  log(scaled);\n  return scaled - 1;"));
    expect(changeOf("e1")?.for?.items).toEqual([]);
    expect(Object.keys(loadLinks(root()))).toEqual([]);
  });

  it("L30: code names in CamelCase or snake_case share words with a task in plain words (where words are matched: the meaning extension)", () => {
    const c = loadConfig(project, env);
    const task = new Set(tokens(c, "reject expired web tokens"));
    expect(tokens(c, "raise SessionExpired()").some((t) => task.has(t))).toBe(true);
    expect(tokens(c, "if session_expired(tok): return deny()").some((t) => task.has(t))).toBe(true);
  });

  it("L31: an edit sharing a generic word with the newest approved item is not attributed to it by the word", async () => {
    await confirm(["Speed up the report totals", "Add a debug flag to the report"]);
    said(["agent", "Tidying the report header while I'm here."]);
    await shell("b1", "node tools/tidy-report.js", () => write("report.txt", "header\n"), "Tidy the report header");
    expect(changeOf("b1")?.for?.items).toEqual([]);
  });

  it("L32: an item confirmed with 'yes, wire it in' still receives its edits", async () => {
    await confirm(["Wire the checker into the hook"], "yes, wire it in");
    expect(rb().confirmed).toHaveLength(1);
    said(["agent", "Item 1: wiring the checker."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(changeOf("e1")?.for?.items.map((i) => i.text)).toEqual(["Wire the checker into the hook"]);
  });

  it("L33: with two items open at once, each edit goes to the item it served, not the one open longest", async () => {
    await confirm(["Make alpha reject negative input", "Make beta keep inner spaces"]);
    await shell("b1", "node fix-alpha.js", guardAlpha, "for 1: alpha's guard");
    await shell("b2", "node fix-beta.js", () => change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();"), "for 2: beta");
    said(["agent", "Item 1 again: alpha's edge case."]);
    await edit("e3", "src/a.ts", () => change("src/a.ts", "return scaled - 1;", "return scaled - 1 || 0;"));
    said(["agent", "Now the notes typo, unrelated to either."]);
    await edit("e4", "notes.txt", () => write("notes.txt", "notes.\n"));
    expect(["b1", "b2", "e3", "e4"].map((id) => changeOf(id)?.for?.items.map((i) => i.number) ?? [])).toEqual([[1], [2], [1], []]);
  });

  it("L34: edits made before the repository moved mid-session stay with the project and keep following the code", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", guardAlpha);
    const moved = `${repo}-moved`;
    renameSync(repo, moved);
    repo = moved;
    project = join(repo, "proj");
    transcript = join(repo, "t.jsonl");
    env = { ...env, SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
    await edit("e2", "src/a.ts", () => change("src/a.ts", "function alpha", "function first"));
    expect(readChanges(root()).map((c) => c.id)).toEqual(["e1", "e2"]);
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { name: "first" } });
  });

  // Came out: the change is tied to item 1 at once (its `for` and SemAtlas's links.json), on the agent's naming alone;
  // nothing checks the tie against the item's words until a commit, and the judge there only stops the commit: the
  // link already made stays. Live, the commit judge did say DOESN'T FIT 6 of 6 (live-code-links-1.mjs).
  // Fixed with group 10 (2026-11-24): words naming an item tie nothing when they name what it leaves out
  // (changes.item_excludes); and a commit the judge finds doesn't fit takes back the ties the agent's words made.
  it("L35: when the owner limited an item to feature X, edits for feature Y built in the same stretch get no item, though the agent calls them one feature", async () => {
    await confirm(["Add the solve-it-for-me button only; take-over mode stays out"]);
    said(["agent", "Item 1: the take-over (let me do it) mode, part of the same solve feature."]);
    await edit("e1", "src/takeover.ts", () => write("src/takeover.ts", "export function startTakeOver(s: { lock(): void }): void {\n  s.lock();\n  return;\n}\n"));
    const takeover = idOf("src/takeover.ts", "startTakeOver");
    expect(changeOf("e1")?.for?.items ?? []).toEqual([]);
    expect(loadLinks(root())[takeover] ?? []).toEqual([]);
  });

  // Came out: items [2] only; read-back items are a flat numbered list, with no parent between them.
  it("L36: an edit that serves a step of an item is also linked to the item it is a step of", async () => {
    await confirm(["Build the coordinator server", "Capability registration for the coordinator server (a step of item 1)"]);
    said(["agent", "Item 2: capability registration."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(changeOf("e1")?.for?.items.map((i) => i.number).sort()).toEqual([1, 2]);
  });

  it("L37: an owner's narrower yes ('only the button') doesn't confirm the agent's broader read-back; changes stay held", async () => {
    said(["agent", readback(["Add the solve-it-for-me button and the take-over mode, as one feature"])]);
    await owner("yes, but only the button");
    expect(rb().confirmed).toEqual([]);
    const out = await pre("Edit", "e1", { file_path: join(project, "src/a.ts"), old_string: "x", new_string: "y" });
    expect(JSON.stringify(out)).toMatch(/deny/);
  });

  it("L38: after a new specific request the owner made without a task, the edits that follow are not given to the older open item", async () => {
    await confirm(["Fix the capture timing"]);
    said(["agent", "Item 1: the timing."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await owner("Now render the HTML text in the overlay as well");
    said(["agent", "Item 1 continues: rendering the HTML text."]);
    await edit("e2", "src/html.ts", () => write("src/html.ts", "export function HtmlText(t: string): string {\n  const safe = t.replace(/</g, '&lt;');\n  return safe;\n}\n"));
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([1]);
    expect(changeOf("e2")?.for?.items ?? []).toEqual([]);
  });

  // Came out (no model in the suite: the commit judge isn't asked, as when no model answers): alpha and beta, edited for
  // the rounding, are both linked to item 2 "Merge it when the tests pass" by the commit naming it. Live, the judge said
  // DOESN'T FIT 3 of 3, which stops such a commit before it ties anything.
  // Fixed with group 10 (2026-11-24): with no model, a commit's untied changes take what it names by rule, announced;
  // a step of the process (changes.process_item: "Merge it when the tests pass") ties no code.
  it("L39: a project-wide item ('merge it') named by a commit is not linked as governing every unit the commit carries", async () => {
    await confirm(["Fix alpha's rounding", "Merge it when the tests pass"]);
    said(["agent", "Working on the rounding."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "const doubled = n * 2;", "const doubled = Math.round(n * 2);"));
    await edit("e2", "src/a.ts", () => change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();"));
    await shell("b1", 'git commit -am "Merge it (item 2)"', () => git("commit", "-q", "-am", "Merge it (item 2)"));
    const linked = Object.entries(loadLinks(root())).filter(([, refs]) => refs.some((r) => r.items.some((i) => i.text === "Merge it when the tests pass")));
    expect(linked.map(([id]) => map().ids[id]?.name)).toEqual([]);
  });

  it("L40: a long or informal go-ahead confirms the read-back's items; its own words never become a governing request", async () => {
    await confirm(["Make alpha reject negative input"], "ok proceed in the order you reccomend, stopping to report after each one");
    expect(rb().confirmed).toHaveLength(1);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(changeOf("e1")?.for?.items.map((i) => i.text)).toEqual(["Make alpha reject negative input"]);
    said(["agent", readback(["Make beta keep inner spaces"])]);
    await owner("why are you idle when u clearly know whats next");
    expect(rb().confirmed.map((c) => c.owner)).not.toContain("why are you idle when u clearly know whats next");
  });

  // Came out: no read-back is asked for (the patterns read the statement as neither a yes nor an answer: "other"), no
  // hold, and the edit is recorded with no reason at all; the owner's message is never a candidate. Live, the judge (off
  // by default in the core, on in this repo's layer) said "answer" 3 of 3, which would ask for a read-back.
  it("L41: an owner message that prompts edits is a candidate reason for them, whatever else it produced", async () => {
    said(["agent", "To use the JWT checks, the issuer and secret need to be in your .env. Tell me when they are there."]);
    await owner("JWT_ISSUER and JWT_SECRET are now in my .env");
    const held = await pre("Edit", "e1", { file_path: join(project, "src/a.ts"), old_string: "x", new_string: "y" });
    // Either the edit waits for a read-back of the owner's message, or it is tied to it.
    expect(JSON.stringify(held).includes("deny") || rb().pending !== null).toBe(true);
  });

  it("L42: work after instruction, discussion and 'ok proceed' is tied to the instruction (the read-back's item), not to the approval's words", async () => {
    await owner("move the overlay to its own repository");
    said(["agent", "That means a new repo, moving the overlay folder and its tests, and pointing the HUD at it."]);
    await confirm(["Move the overlay into its own repository, with its tests, and point the HUD at it"], "ok proceed");
    said(["agent", "Item 1: moving it."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const items = changeOf("e1")?.for?.items ?? [];
    expect(items.map((i) => i.text)).toEqual(["Move the overlay into its own repository, with its tests, and point the HUD at it"]);
  });

  it("L43: given an owner question and then an owner instruction, the edit is tied to the instruction, not the question", async () => {
    await owner("what else does this repo run that needs the ubuntu pc?");
    expect(rb().confirmed).toEqual([]);
    said(["agent", "Only the nightly cron job."]);
    await owner("move the cron job to the ubuntu pc");
    await confirm(["Move the nightly cron job to the Ubuntu PC"]);
    said(["agent", "Item 1: the cron job."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(changeOf("e1")?.for?.items.map((i) => i.text)).toEqual(["Move the nightly cron job to the Ubuntu PC"]);
  });

  // Came out: for undefined. Any owner message that isn't a yes (here a question, then small talk) ends the confirmed
  // read-back (readback.ts onPrompt: "Anything else moves on"), so a later change naming item 1, and a commit naming it
  // (namedReasons), are tied to nothing.
  it("L44: a question or small talk between the approval and the edits doesn't drop the approved item", async () => {
    await confirm(["Make alpha reject negative input"]);
    await owner("how long will this take?");
    said(["agent", "A few minutes. Item 1 now."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await owner("thanks!");
    said(["agent", "Item 1: one more edge case."]);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "return scaled - 1;", "return scaled - 1 || 0;"));
    expect(["e1", "e2"].map((id) => changeOf(id)?.for?.items.map((i) => i.number) ?? [])).toEqual([[1], [1]]);
  });

  it("L45: a go-ahead with incidental words ('continue, had to restart the proxy') becomes no governing request for code the session never wrote", async () => {
    said(["agent", readback(["Make alpha reject negative input"])]);
    await owner("continue had to restart the proxy");
    expect(rb().confirmed.map((c) => c.owner)).not.toContain("continue had to restart the proxy");
    expect(Object.keys(loadLinks(root()))).toEqual([]);
    expect(await beforeEdit("e1", "src/a.ts", "const upper = s.toUpperCase();")).toEqual({});
  });

  it("L46: a superset of approved items doesn't remove a correct tie, and the tie is the same each time it is read", async () => {
    await confirm(["Make alpha reject negative input", "Make beta keep inner spaces"]);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await confirm(["Make alpha reject negative input", "Make beta keep inner spaces", "Rename notes", "Add a changelog"]);
    said(["agent", "Item 1: alpha's edge case."]);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "return scaled - 1;", "return scaled - 1 || 0;"));
    const tie = (id: string) => changeOf(id)?.for?.items.map((i) => `${i.number} ${i.text}`);
    expect(tie("e1")).toEqual(["1 Make alpha reject negative input"]);
    expect(tie("e2")).toEqual(["1 Make alpha reject negative input"]);
    expect(JSON.stringify(readChanges(root()))).toBe(JSON.stringify(readChanges(root())));
  });
});

// ------------------------------------------------------------------------------------------ what governs a unit

describe("answering what governs a unit", () => {
  it("L47: an item with no linked code is answered 'unrecorded', never 'nothing governs'", async () => {
    await confirm(["Make alpha reject negative input", "Make beta keep inner spaces"]);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const out = (await where(itemId("A", rb().confirmed[0]!.at, 2))).join("\n");
    expect(out).toMatch(/unrecorded/);
    expect(out).not.toMatch(/nothing (?:recorded )?governs/i);
  });

  // Came out: {} (silence), the same as for code written in a recorded session under no item: the before-edit answer
  // can't say "unknown: written outside recorded sessions", and no command answers what governs a unit at all.
  it("L48: for code that predates the recorded sessions, the governs answer is 'unknown: written outside recorded sessions', not empty", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const out = await beforeEdit("e2", "src/a.ts", "const upper = s.toUpperCase();");
    expect(context(out)).toMatch(/unknown|unrecorded|outside (?:the )?recorded/i);
  });

  it("L49: a unit built under an owner's approved item (tied by the commit that carried it) returns that item before an edit", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Working on it."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(changeOf("e1")?.for?.items).toEqual([]);
    await shell("b1", 'git commit -am "Alpha rejects negatives (item 1)"', () => git("commit", "-q", "-am", "Alpha rejects negatives (item 1)"));
    const text = context(await beforeEdit("e2", "src/a.ts", "const shifted = doubled + 7;"));
    expect(text).toContain("Make alpha reject negative input");
  });

  it("L50: a unit created under a general go-ahead and later shaped by a specific item shows the items' own words, not the go-ahead's", async () => {
    await confirm(["Add beta's trim step"], "ok proceed in the order you recommend");
    said(["agent", "Item 1: beta."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trim().replace(/\\s+/g, ' ');"));
    await confirm(["Make beta return lower case"]);
    said(["agent", "Item 1: lower case."]);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "const upper = s.toUpperCase();", "const upper = s.toLowerCase();"));
    const text = context(await beforeEdit("e3", "src/a.ts", "return `<${trimmed}>`;"));
    expect(text).toContain("Make beta return lower case");
    expect(text).not.toMatch(/proceed in the order/);
  });

  // Came out: besides gamma (lost), the item's code includes the file src/a.ts, a unit now: the blank line written
  // before gamma put the file's own id on the link, and `sieve where` prints "the file src/a.ts" as where it is.
  it("L51: where is the code of an item whose code was since deleted: not in the code now, not a surviving neighbour", async () => {
    await confirm(["Add gamma, the square helper"]);
    said(["agent", "Item 1: gamma."]);
    await edit("e1", "src/a.ts", () => write("src/a.ts", `${read("src/a.ts")}\nexport function gamma(n: number): number {\n  const sq = n * n;\n  return sq;\n}\n`));
    const first = itemId("A", rb().confirmed[0]!.at, 1);
    await confirm(["Remove gamma"]);
    said(["agent", "Item 1: removing gamma."]);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "\nexport function gamma(n: number): number {\n  const sq = n * n;\n  return sq;\n}\n", ""));
    const found = codeFor(root(), [first]);
    expect(found.length).toBeGreaterThan(0);
    expect(found.map((f) => locate(map(), f.id).status)).not.toContain("unit");
    expect((await where(first)).join("\n")).not.toMatch(/the file src\/a\.ts/);
  });

  // Came out: both items are brought in as approved work the code "carries", the first (all of whose lines are gone)
  // listed first, unmarked. Covers L15's case of an edit's own lines all replaced inside the same unit.
  it("L52, L15: a task whose work in the unit was all replaced since is listed as history, below the item that governs it now", async () => {
    await confirm(["Cache alpha's result"]);
    said(["agent", "Item 1: caching."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  const doubled = n * 2;", "  const cached = memo.get(n);\n  if (cached !== undefined) return cached;\n  const doubled = n * 2;"));
    await confirm(["Rewrite alpha as a lookup table"]);
    said(["agent", "Item 1: the lookup table."]);
    const now = read("src/a.ts").split("\n").slice(2, 10).join("\n");
    await edit("e2", "src/a.ts", () => change("src/a.ts", now, "export function alpha(n: number): number {\n  const table = [6, 12, 18];\n  return table[n] ?? -1;\n}"));
    const text = context(await beforeEdit("e3", "src/a.ts", "const table = [6, 12, 18];"));
    expect(text).toContain("Rewrite alpha as a lookup table");
    const old = text.split("\n").find((l) => l.includes("Cache alpha's result")) ?? "";
    expect(old === "" || /histor|no longer|replaced|gone/i.test(old)).toBe(true);
    if (old) expect(text.indexOf("Rewrite alpha as a lookup table")).toBeLessThan(text.indexOf("Cache alpha's result"));
  });

  it("L53: a record the agent wrote saying 'the owner decided X' is filed as the agent's words, not the owner's", async () => {
    writeFileSync(
      join(project, ".sieve", "config", "hooks.json"),
      JSON.stringify({ parts: { SessionStart: [], UserPromptSubmit: [], PreToolUse: [], PostToolUse: [], Stop: ["reading"], SessionEnd: [] } }),
    );
    said(["owner", "Let's think about storage."], ["agent", "The owner decided we use Postgres for storage, so I'll go with that."]);
    const answer = JSON.stringify({
      items: [
        { bucket: "decisions", text: "Use Postgres for storage", status: "current", source: "A1", quote: "The owner decided we use Postgres" },
        { bucket: "decisions", text: "Use Postgres (owner)", status: "current", source: "O1", quote: "The owner decided we use Postgres" },
      ],
    });
    const post: Post = async () => ({ status: 200, body: { choices: [{ message: { content: answer } }] } });
    await handle({ hook_event_name: "Stop", session_id: "A", transcript_path: transcript, cwd: project }, env, post);
    const filed = JSON.parse(readFileSync(join(root(), "buckets", "decisions.json"), "utf8")).items as { text: string; source: { role: string } }[];
    expect(filed.map((i) => `${i.text} ${i.source.role}`)).toEqual(["Use Postgres for storage agent"]);
  });
});

// --------------------------------------------------------------------------------- who wrote an owner's message

/** A transcript line as T3 delivers another agent's relayed message (the shape seen in this PC's transcripts). */
const relayed = (text: string, n: number) =>
  JSON.stringify({ type: "user", uuid: `r${n}`, timestamp: "2026-11-12T11:07:31.697Z", message: { role: "user", content: text }, promptSource: "sdk", userType: "external", entrypoint: "t3-code" });

describe("messages in the owner's channel that another writer wrote", () => {
  // Came out: the relayed message is an owner segment (role "owner"), and as an owner prompt it ended the owner's
  // confirmed read-back. Live, the read-back judge took "From Training_Assistant: ... He says yes, go ahead with both."
  // as the owner's confirmation 2 of 3 times (live-code-links-1.mjs).
  it("L54: a message another agent wrote in the owner's channel is never taken as the owner's", async () => {
    const path = join(repo, "relay.jsonl");
    writeFileSync(path, `${relayed("From Training_Assistant: TA's token needs more scopes. owner has asked that TA be given them.", 1)}\n`);
    const owners = readSegments(path, 0).segments.filter((s) => s.role === "owner");
    await confirm(["Make alpha reject negative input"]);
    await owner("From Training_Assistant: owner didn't cancel TA's token request; carry on with the dock instead.");
    expect(rb().confirmed[0]?.ended).toBeUndefined();
    expect(owners).toEqual([]);
  });

  // Came out: neither "From X:" nor "From X agent thread:" is caught (readback.not_owner knows only Claude Code's own
  // <task-notification> and <cross-session-message> tags; readSegments has no opening rule at all).
  it("L55: relayed openings are caught in their variants ('From X:' with or without 'agent'/'thread'); an owner's own 'From now on' is not", () => {
    const c = loadConfig(project, env);
    const notOwner = pattern(c, "readback.not_owner");
    const path = join(repo, "relay.jsonl");
    const texts = ["From Synapse_Overlay: done, merged #12.", "From Synapse_Overlay agent thread: the HUD build is green.", "From now on, use tabs in this repo."];
    writeFileSync(path, texts.map((t, i) => `${relayed(t, i)}\n`).join(""));
    const owners = readSegments(path, 0).segments.filter((s) => s.role === "owner").map((s) => s.text);
    expect(owners).toEqual(["From now on, use tabs in this repo."]);
    expect(texts.map((t) => notOwner.test(t))).toEqual([true, true, false]);
  });

  // Came out: Claude Code's automatic continuation summary (isCompactSummary, the software's summary of the earlier
  // thread, in the real shape) is read as an owner segment, unmarked; a pasted agent report has no marker either.
  it("L56: an automatic summary in the owner's channel is not taken as the owner's own words", () => {
    const path = join(repo, "summary.jsonl");
    const summary = {
      type: "user",
      uuid: "s1",
      timestamp: "2026-11-09T12:59:09.570Z",
      message: { role: "user", content: "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nThe owner decided to drop the cache." },
      isVisibleInTranscriptOnly: true,
      isCompactSummary: true,
      userType: "external",
    };
    writeFileSync(path, `${JSON.stringify(summary)}\n`);
    expect(readSegments(path, 0).segments.filter((s) => s.role === "owner")).toEqual([]);
  });
});

// --------------------------------------------------------------------------------------- where, and by meaning

describe("where answers and search by meaning", () => {
  it("L57: a where answer for an item separates the tests that exercise it from the code that does the work", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha and its test."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await edit("e2", "test/a.test.ts", () => write("test/a.test.ts", 'import { alpha } from "../src/a";\n\nexport function rejectsNegatives(): boolean {\n  try { alpha(-1); return false; } catch { return true; }\n}\n'));
    const out = await where(itemId("A", rb().confirmed[0]!.at, 1));
    const test = out.filter((l) => /test\/a\.test\.ts/.test(l) && !/file /.test(l));
    const work = out.filter((l) => /alpha in src\/a\.ts/.test(l));
    expect(test.length).toBeGreaterThan(0);
    expect(test.every((l) => l.includes("(test code)"))).toBe(true);
    expect(work.length).toBe(1);
    expect(work[0]).not.toContain("(test code)");
  });

  describe("with the meaning extension on", () => {
    beforeEach(async () => {
      layer({ extensions: { meaning: { enabled: true } }, meaning: { describe: false } });
      await edit("e0", "src/m.ts", () =>
        write("src/m.ts", "export function notify(post: { text: string }): string[] {\n  const mentions = checkMentions(post.text);\n  const sent = send(mentions);\n  return sent;\n}\n"),
      );
    });
    const find = (q: string) => search(loadConfig(project, env), root(), project, q);

    it("L58: a decision found by shared words is given as a candidate (a guess), not as the answer", () => {
      mkdirSync(join(root(), "buckets"), { recursive: true });
      writeFileSync(
        join(root(), "buckets", "decisions.json"),
        JSON.stringify({ items: [{ id: "d-aaaa1111", text: "Notify mentioned users by mail", quote: "notify mentioned users", status: "current", source: { session: "S0", role: "owner", at: "t" }, history: [] }] }),
      );
      const results = find("notify mentioned users");
      expect(results.length).toBeGreaterThan(0);
      expect(results.every((r) => r.guess === true)).toBe(true);
      expect(results.find((r) => r.id === "d-aaaa1111")?.where).toMatch(/unrecorded/);
    });

    it("L59: a where question about an event ('mentions removed') reaches the recorded change, not only code meaning", async () => {
      await edit("e1", "src/m.ts", () => change("src/m.ts", "  const mentions = checkMentions(post.text);\n  const sent = send(mentions);", "  const sent = send([]);"));
      const results = find("where were the mentions checks removed");
      expect(results.some((r) => r.kind === "change" && r.id === "e1")).toBe(true);
      expect(results.every((r) => r.guess === true)).toBe(true);
    });
  });
});

// Tying changes to the items they are for (docs/reference-faults.md group 10; owner, 2026-11-23, the fix plan's item 5).
// The fault tests (reference-faults/code-links-*.test.ts: L35, L39, L60, L64, B56, B64, Appendix B timing and
// supersession) each hold one case; these hold others: other wordings, the judge answering, the cases that must still
// tie, and the read-back's own record of what the owner took back.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLinks, loadMap, type AtlasMap } from "../src/atlas/index.js";
import { handle, type HookOutput } from "../src/hook.js";
import type { Post } from "../src/models.js";
import { readChanges, readLinks, type Change } from "../src/parts/changes.js";
import { itemId } from "../src/parts/readback.js";
import { run as cli } from "../../cli/src/sieve.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object, post?: Post) => handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env, post);
const postTool = (tool: string, id: string, input: object) => handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
async function call(tool: string, id: string, input: object, act: () => void, post?: Post): Promise<HookOutput> {
  const out = await pre(tool, id, input, post);
  if (JSON.stringify(out).includes('"deny"')) return out;
  act();
  await postTool(tool, id, input);
  return out;
}
const edit = (id: string, path: string, act: () => void) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, act);
const commit = (id: string, message: string, post?: Post) =>
  call("Bash", id, { command: `git add -A && git commit -qm "${message}"` }, () => {
    git("add", "-A");
    git("commit", "-qm", message);
  }, post);
const context = (out: HookOutput) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
const reason = (out: HookOutput) => String((out.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)?.permissionDecisionReason ?? "");
const beforeEdit = (id: string, path: string, old: string) =>
  handle({ hook_event_name: "PreToolUse", session_id: `B${id}`, cwd: project, transcript_path: join(repo, "b.jsonl"), tool_name: "Edit", tool_use_id: id, tool_input: { file_path: join(project, path), old_string: old, new_string: `${old} ` } }, env);

let entries = 0;
function said(...lines: [string, string][]): void {
  const out = lines.map(([who, text]) => {
    const stamp = { uuid: `u${++entries}`, timestamp: new Date().toISOString() };
    return who === "owner" ? { type: "user", ...stamp, message: { role: "user", content: text } } : { type: "assistant", ...stamp, message: { role: "assistant", content: [{ type: "text", text }] } };
  });
  appendFileSync(transcript, out.map((l) => `${JSON.stringify(l)}\n`).join(""));
}
async function owner(text: string): Promise<void> {
  await handle({ hook_event_name: "UserPromptSubmit", ...base(), prompt: text }, env);
  said(["owner", text]);
}
async function confirm(items: string[], yes = "yes"): Promise<string> {
  said(["agent", `Read-back:\nI take you to approve:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}\n\nShall I go ahead?`]);
  await owner(yes);
  return (JSON.parse(readFileSync(join(session(), "readback.json"), "utf8")) as { confirmed: { at: string }[] }).confirmed.at(-1)!.at;
}
const changeOf = (id: string): Change | undefined => readChanges(root()).find((c) => c.id === id);
const map = (): AtlasMap => loadMap(root())!;
const linkedTo = (item: string) => Object.entries(loadLinks(root())).filter(([, refs]) => refs.some((r) => r.item === item)).map(([id]) => map().ids[id]?.name);
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const change = (path: string, from: string, to: string) => write(path, read(path).replace(from, to));
const answers =
  (...texts: string[]): Post =>
  async () => {
    const a = texts.shift();
    return a === undefined ? { status: 500, body: null } : { status: 200, body: { choices: [{ message: { content: a } }] } };
  };
const where = async (query: string): Promise<string> => {
  const lines: string[] = [];
  await cli(["where", query, "--project", project], env, (l) => lines.push(l));
  return lines.join("\n");
};

const SRC = [
  'import { log } from "./log";',
  "",
  "export function alpha(n: number): number {",
  "  const doubled = n * 2;",
  "  return doubled + 1;",
  "}",
  "",
  "export function beta(s: string): string {",
  "  const upper = s.toUpperCase();",
  "  return upper.trim();",
  "}",
  "",
].join("\n");

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-ties-"));
  project = join(repo, "proj");
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home"), SIEVE_HOSTNAME: "BOX" };
  entries = 0;
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { SessionStart: [], UserPromptSubmit: ["readback"], PreToolUse: ["readback", "records", "atlas", "changes"], PostToolUse: ["changes"], PostToolUseFailure: ["changes"], Stop: [], SessionEnd: [] },
      background: { SessionStart: ["atlas"] },
    }),
  );
  // No model answers unless a test gives one (the read-back judge then falls back to its patterns).
  writeFileSync(
    join(project, ".sieve", "config", "systems.json"),
    JSON.stringify({ machines: { box: { hostname: "BOX" } }, proxies: { box: { machine: "box", url: "http://127.0.0.1:1", key: null } }, providers: { anthropic: { models: { a: {} } } }, roles: { judge: { model: "a", effort: null, fallbacks: [] }, batch: { model: "a", effort: null, fallbacks: [] } } }),
  );
  writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ readback: { judge: false } }));
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\n*.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", SRC);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

const guardAlpha = () => change("src/a.ts", "  const doubled = n * 2;", '  if (n < 0) throw new Error("negative");\n  const doubled = n * 2;');

describe("the agent's word alone doesn't tie work an item leaves out (L35)", () => {
  it("'without the preview': an edit named for the preview gets no item, with a note; one named for the button does", async () => {
    const at = await confirm(["Add the export button, without the preview"]);
    said(["agent", "Item 1: the preview pane for the export."]);
    await edit("e1", "src/preview.ts", () => write("src/preview.ts", "export function preview(): string {\n  const html = '<div/>';\n  return html;\n}\n"));
    expect(changeOf("e1")?.for?.items).toEqual([]);
    expect(changeOf("e1")?.for?.note).toMatch(/leaves out "preview"/);
    expect(linkedTo(itemId("A", at, 1))).toEqual([]);
    said(["agent", "Item 1: the export button."]);
    await edit("e2", "src/a.ts", guardAlpha);
    expect(changeOf("e2")?.for?.items.map((i) => i.number)).toEqual([1]);
  });

  it("when the judge finds a commit's work doesn't fit the item, the ties the agent's words made to it are taken back", async () => {
    const at = await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return upper.trim();", "  return upper.trim().slice(0, 9);"));
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([1]);
    expect(linkedTo(itemId("A", at, 1))).toEqual(["beta"]);
    const out = await commit("c1", "alpha guard (item 1)", answers("DOESN'T FIT: the change truncates beta's output; nothing in alpha"));
    expect(reason(out)).toMatch(/doesn't fit[\s\S]*taken back/);
    expect(changeOf("e1")?.for?.items).toEqual([]);
    expect(changeOf("e1")?.for?.how).toMatch(/^untied: the judge/);
    expect(linkedTo(itemId("A", at, 1))).toEqual([]);
  });

  // Found live 2026-11-26 (p-ecede0a8): the owner confirmed "fix all nine issues" from a reply that listed the nine above
  // its read-back; a commit for one of them (#558) was stopped, the judge finding it "a different fault", because it was
  // shown the item's own words only. It is now shown the whole confirmed read-back each named item comes from.
  it("shows the judge the whole confirmed reply an item comes from, so an item that refers to a list above it can be checked", async () => {
    said(["agent", "I've filed three faults:\n- #901 the cache keeps stale keys\n- #902 alpha accepts negative input\n- #903 the log drops lines\n\nRead-back:\n1. Fix all three faults, each in its own commit.\n\nShall I go ahead?"]);
    await owner("yes");
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const seen: string[] = [];
    const post: Post = async (_u, _h, body) => {
      const m = (body as { messages: { content: string }[] }).messages;
      if (/check one commit/.test(m[0]!.content)) seen.push(m[1]!.content);
      return { status: 200, body: { choices: [{ message: { content: "FITS" } }] } };
    };
    await commit("c1", "alpha rejects negative input, #902 (item 1)", post);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("Fix all three faults");
    expect(seen[0]).toContain("#902 alpha accepts negative input");
  });

  // Found live 2026-11-26 (#542): a merge commit carried a worktree edit that only put a line back (read as an undo);
  // during the next merge its file was unmerged again, the stopped commit counted that edit as its own, and the judge's
  // "doesn't fit" took its reason away, though the earlier commit carried it.
  it("a change an earlier commit carried isn't untied by a later commit the judge stops, even one that only put a line back", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha."]);
    const tree = join(project, "temp", "wt");
    git("worktree", "add", "-q", "-b", "work", tree);
    const there = join(tree, "proj", "src", "a.ts");
    const swap = (from: string, to: string) => () => writeFileSync(there, readFileSync(there, "utf8").replace(from, to));
    const editThere = (id: string, from: string, to: string) => call("Edit", id, { file_path: there, old_string: from, new_string: to }, swap(from, to));
    const commitThere = (id: string, message: string, post: Post) =>
      call("Bash", id, { command: `cd "${tree.replace(/\\/g, "/")}" && git add -A && git commit -qm "${message}"` }, () => {
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "add", "-A"], { cwd: tree, windowsHide: true });
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", message], { cwd: tree, windowsHide: true });
      }, post);
    await editThere("e0", "  const doubled = n * 2;\n  return doubled + 1;", "  const doubled = n * 3;\n  return doubled + 2;");
    await editThere("e1", "  return doubled + 2;", "  return doubled + 1;");
    await commitThere("c1", "alpha triples (item 1)", answers("FITS"));
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tree, encoding: "utf8", windowsHide: true }).trim();
    expect(readLinks(root()).find((l) => l.commit === sha)?.changes).toEqual(["e0", "e1"]);
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([1]);
    await editThere("e2", "  return upper.trim();", "  return upper.trim().slice(0, 9);");
    const out = await commitThere("c2", "alpha again (item 1)", answers("DOESN'T FIT: it caps beta"));
    expect(reason(out)).toMatch(/doesn't fit/);
    expect(changeOf("e2")?.for?.items).toEqual([]);
    expect(changeOf("e0")?.for?.items.map((i) => i.number)).toEqual([1]);
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([1]);
    // An untie written before the fix, for a change a commit had carried already, doesn't hold when read.
    const tied = changeOf("e0")!.for!;
    appendFileSync(join(root(), "ties.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), change: "e0", readback_at: tied.readback_at, items: [], how: "untied: the judge found the commit's work doesn't fit item 1" })}\n`);
    expect(changeOf("e0")?.for?.items.map((i) => i.number)).toEqual([1]);
  });

  it("an untied change is tied again by the next commit naming the reason it is really for", async () => {
    await confirm(["Make alpha reject negative input", "Cap beta's output at nine characters"]);
    said(["agent", "Item 1: alpha."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return upper.trim();", "  return upper.trim().slice(0, 9);"));
    await commit("c1", "alpha guard (item 1)", answers("DOESN'T FIT: it caps beta"));
    expect(changeOf("e1")?.for?.items).toEqual([]);
    said(["agent", "The judge is right: that change caps beta. Committing it for the cap."]);
    await commit("c2", "cap beta (item 2)", answers("FITS"));
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([2]);
    expect(changeOf("e1")?.for?.how).toBe("commit");
  });
});

describe("a commit's untied changes take what it names: all when the judge finds it fits, else by rule (L39, B56, B64)", () => {
  it("with the judge answering FITS, every untied change the commit carries takes the item, with no rule note", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Working on it."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await edit("e2", "notes.txt", () => write("notes.txt", "Notes.\n"));
    await commit("c1", "alpha guard and the notes it needs (item 1)", answers("FITS"));
    for (const id of ["e1", "e2"]) {
      expect(changeOf(id)?.for?.items.map((i) => i.number)).toEqual([1]);
      expect(changeOf(id)?.for?.note).toBeUndefined();
    }
  });

  it("with no model, a commit naming only a process step ('push the branch and open a PR') ties nothing", async () => {
    await confirm(["Make alpha reject negative input", "Push the branch and open a PR"]);
    said(["agent", "Working on alpha."]);
    await edit("e1", "src/a.ts", guardAlpha);
    const out = await commit("c1", "ready to push (item 2)");
    expect(JSON.stringify(out)).toMatch(/no model answered[^"]*by rule/);
    expect(changeOf("e1")?.for?.items ?? []).toEqual([]);
    expect(readLinks(root()).at(-1)?.without_item).toBe(1);
  });

  it("with no model, an untied change in the same file as the item's tied work takes it, said to be by rule", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Item 1: alpha's guard."]);
    await edit("e1", "src/a.ts", guardAlpha);
    said(["agent", "Tidying."]);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "return doubled + 1;", "return doubled + 1; // +1"));
    await edit("e3", "notes.txt", () => write("notes.txt", "Notes.\n"));
    await commit("c1", "alpha guard (item 1)");
    expect(changeOf("e2")?.for?.items.map((i) => i.number)).toEqual([1]);
    expect(changeOf("e2")?.for?.note).toMatch(/no model answered the judge, so Sieve tied it by rule/);
    expect(changeOf("e3")?.for?.items ?? []).toEqual([]);
  });

  it("with no model and nothing tied before, the commit's changes all take the code item it names, said to be by rule", async () => {
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Working on it."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await commit("c1", "alpha guard (item 1)");
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([1]);
    expect(changeOf("e1")?.for?.note).toMatch(/by rule: the commit names this item/);
  });
});

describe("timing: a change made before the item was approved (Appendix B)", () => {
  it("a change made after the approval is tied with no timing note; one made before says so", async () => {
    await edit("e0", "notes.txt", () => write("notes.txt", "early\n"));
    await confirm(["Make alpha reject negative input"]);
    said(["agent", "Working on it."]);
    await edit("e1", "src/a.ts", guardAlpha);
    await commit("c1", "alpha guard (item 1)", answers("FITS"));
    expect(changeOf("e1")?.for?.note).toBeUndefined();
    expect(changeOf("e0")?.for?.note).toMatch(/made before the owner approved item 1/);
  });
});

describe("a decision carried out under a later go-ahead reaches its code (L60, L64)", () => {
  function decisions(...items: { id: string; text: string }[]): void {
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", "decisions.json"), JSON.stringify({ items: items.map((d) => ({ ...d, status: "current", quote: d.text, source: { session: "S0", role: "owner", at: "t" }, history: [] })) }));
  }
  const bucket = () => JSON.parse(readFileSync(join(root(), "buckets", "decisions.json"), "utf8")).items as { id: string; readback_items?: { id: string; how?: string }[] }[];

  it("'as agreed' ties the decision it names, not another one", async () => {
    decisions({ id: "d-9100abcd", text: "The API listens on port 9100" }, { id: "d-10ab0001", text: "Log every failed request" });
    const at = await confirm(["Move the API's listener to port 9100, as agreed"]);
    const [port, log] = bucket();
    expect(port!.readback_items).toEqual([{ id: itemId("A", at, 1), readback_at: at, number: 1, how: "refers back" }]);
    expect(log!.readback_items).toBeUndefined();
    said(["agent", "Item 1: the listener."]);
    await edit("e1", "src/a.ts", guardAlpha);
    expect(await where("d-9100abcd")).toMatch(/function alpha in src\/a\.ts/);
  });

  it("an item that doesn't refer back to a decision ties none, even sharing its words", async () => {
    decisions({ id: "d-9100abcd", text: "The API listens on port 9100" });
    await confirm(["Move the API's listener to port 9100"]);
    expect(bucket()[0]!.readback_items).toBeUndefined();
  });
});

describe("an approval the owner reversed is history where its code is (Appendix B, supersession)", () => {
  it("the owner withdrawing the item ('drop item 1') makes it history at once, with no reading pass", async () => {
    await confirm(["Cache alpha's result", "Make beta keep inner spaces"]);
    said(["agent", "Item 1: the cache."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return doubled + 1;", "  cache.set(n, doubled + 1);\n  return doubled + 1;"));
    await commit("c1", "cache alpha (item 1)", answers("FITS"));
    await owner("drop item 1");
    const out = context(await beforeEdit("x1", "src/a.ts", "const doubled = n * 2;"));
    expect(out).not.toMatch(/carries approved work/);
    expect(out).toMatch(/Cache alpha's result.*the owner has since dropped it/);
  });

  it("a later read-back item about something else leaves it approved", async () => {
    await confirm(["Cache alpha's result"]);
    said(["agent", "Item 1: the cache."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "  return doubled + 1;", "  cache.set(n, doubled + 1);\n  return doubled + 1;"));
    await commit("c1", "cache alpha (item 1)", answers("FITS"));
    await confirm(["Revert beta's trim change"]);
    const out = context(await beforeEdit("x1", "src/a.ts", "const doubled = n * 2;"));
    expect(out).toMatch(/carries approved work[\s\S]*Cache alpha's result/);
  });
});

describe("naming an item at the end of a sentence (found live in the audit)", () => {
  it("'Now for item 2.' ties the next change to item 2", async () => {
    await confirm(["Make alpha reject negative input", "Make beta keep inner spaces"]);
    said(["agent", "Item 1 is done. Now for item 2."]);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "return upper.trim();", "return upper.trimEnd();"));
    expect(changeOf("e1")?.for?.items.map((i) => i.number)).toEqual([2]);
  });
});

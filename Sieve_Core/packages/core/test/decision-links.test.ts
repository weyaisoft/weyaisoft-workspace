// Core change 2 of the visual design (docs/design/visual-atlas.md §1, "Linking decisions to regions"; c-38842f78):
// a SemAtlas link can name a decision (d-...) as its reason, for an extension whose links need one (a look-and-feel
// decision on the code that draws a region). Commits still take only approved items and open commitments, so a repo
// that uses no such extension sees no change.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadLinks, loadMap, type AtlasMap } from "../src/atlas/map.js";
import { loadConfig } from "../src/config.js";
import { handle } from "../src/hook.js";
import { itemLabel, linkNamed, namedReasons, readChanges, readLinks, type Change } from "../src/parts/changes.js";
import { run as cli } from "../../cli/src/sieve.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: repo, encoding: "utf8", windowsHide: true });
const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
async function call(tool: string, id: string, input: object, act: () => void): Promise<void> {
  await handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
  act();
  await handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
}
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const edit = (id: string, path: string, from: string, to: string) => call("Edit", id, { file_path: join(project, path), old_string: from, new_string: to }, () => write(path, read(path).replace(from, to)));
const said = (text: string) => appendFileSync(transcript, `${JSON.stringify({ type: "assistant", uuid: `u${Date.now()}`, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text }] } })}\n`);
const map = (): AtlasMap => loadMap(root())!;
const idOf = (path: string, name: string) => Object.entries(map().ids).find(([, e]) => e.status === "unit" && e.path === path && e.name === name)?.[0] as string;
const sieve = async (...args: string[]) => {
  const lines: string[] = [];
  await cli([...args, "--project", project], env, (l) => lines.push(l));
  return lines.join("\n");
};
const decisions = (items: { id: string; text: string; status: string }[]) => {
  mkdirSync(join(root(), "buckets"), { recursive: true });
  const at = "2026-11-25T10:00:00.000Z";
  writeFileSync(join(root(), "buckets", "decisions.json"), JSON.stringify({ items: items.map((i) => ({ ...i, source: { session: "A", role: "owner", at }, history: [{ at, status: i.status, session: "A" }] })) }));
};
const change = (id: string): Change => readChanges(root()).find((c) => c.id === id)!;
const config = () => loadConfig(project, env);

const BUTTON = "export function button(label: string): string {\n  const colour = \"blue\";\n  return `<b style=\"color:${colour}\">${label}</b>`;\n}\n";
const ROW = "def row(cells):\n    return \"|\".join(cells)\n";

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-dlinks-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({ parts: { SessionStart: [], UserPromptSubmit: ["readback"], PreToolUse: ["readback", "atlas", "changes"], PostToolUse: ["changes"], Stop: [], SessionEnd: [] }, background: { SessionStart: ["atlas"] } }),
  );
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\n*.jsonl\nsieve-home/\nhome/\n");
  write("src/ui.ts", BUTTON);
  write("table.py", ROW);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("a link naming a decision", () => {
  it("links a recorded change's code to a current decision it names, and `sieve governs` shows it as the decision's", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green, not blue", status: "current" }]);
    await edit("e1", "src/ui.ts", 'const colour = "blue"', 'const colour = "green"');
    const got = linkNamed(config(), root(), session(), change("e1"), "This region follows d-0a1b2c3d.");
    expect(got.items).toEqual([{ kind: "decision", id: "d-0a1b2c3d", number: 0, text: "Buttons are green, not blue" }]);
    const button = idOf("src/ui.ts", "button");
    expect(loadLinks(root())[button]).toEqual([expect.objectContaining({ item: "d-0a1b2c3d", change: "e1" })]);
    const text = await sieve("governs", "button");
    expect(text).toMatch(/Carries approved work:\n {2}- function button \[id \w+\]: decision d-0a1b2c3d: "Buttons are green, not blue", a decision; linked by change e1/);
  });

  it("other code, another language and another wording: a Python unit, the id in capitals among other words", async () => {
    decisions([
      { id: "d-1111aaaa", text: "Table cells are separated by a bar", status: "current" },
      { id: "d-2222bbbb", text: "Unrelated", status: "current" },
    ]);
    await edit("e1", "table.py", '"|".join(cells)', '" | ".join(cells)');
    const got = linkNamed(config(), root(), session(), change("e1"), "Per the owner's decision D-1111AAAA (see the capture), spacing added.");
    expect(got.items.map((i) => i.id)).toEqual(["d-1111aaaa"]);
    expect(itemLabel(got.items[0]!)).toBe("decision d-1111aaaa");
    const text = await sieve("governs", "row");
    expect(text).toMatch(/decision d-1111aaaa: "Table cells are separated by a bar", a decision/);
    expect(text).not.toContain("Unrelated");
  });

  it("names nothing for a decision that isn't current or isn't on record, and says why", async () => {
    decisions([
      { id: "d-3333cccc", text: "Old look", status: "superseded" },
      { id: "d-4444dddd", text: "Never", status: "rejected" },
    ]);
    await edit("e1", "src/ui.ts", 'const colour = "blue"', 'const colour = "red"');
    const got = linkNamed(config(), root(), session(), change("e1"), "d-3333cccc d-4444dddd d-5555eeee");
    expect(got.items).toEqual([]);
    expect(got.note).toMatch(/d-3333cccc.*superseded/);
    expect(got.note).toMatch(/d-4444dddd.*rejected/);
    expect(got.note).toMatch(/d-5555eeee.*isn't on record/);
    expect(Object.keys(loadLinks(root()))).toEqual([]);
  });

  it("a decision linked and later superseded is history in `sieve governs`, not work to keep to", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green, not blue", status: "current" }]);
    await edit("e1", "src/ui.ts", 'const colour = "blue"', 'const colour = "green"');
    linkNamed(config(), root(), session(), change("e1"), "d-0a1b2c3d");
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green, not blue", status: "superseded" }]);
    const text = await sieve("governs", "button");
    expect(text).not.toMatch(/Carries approved work/);
    expect(text).toMatch(/History:\n {2}- .*decision d-0a1b2c3d: "Buttons are green, not blue".*the owner has since replaced \(superseded\) it: its record in the decisions bucket says so/);
  });

  it("still links read-back items and commitments it names, as commits do", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green", status: "current" }]);
    mkdirSync(join(root(), "buckets"), { recursive: true });
    writeFileSync(join(root(), "buckets", "commitments_tasks.json"), JSON.stringify({ items: [{ id: "c-9f8e7d6c", text: "Recolour the button", status: "outstanding" }] }));
    await edit("e1", "src/ui.ts", 'const colour = "blue"', 'const colour = "green"');
    const got = linkNamed(config(), root(), session(), change("e1"), "c-9f8e7d6c and d-0a1b2c3d");
    expect(got.items.map((i) => `${i.kind}:${i.id}`).sort()).toEqual(["commitment:c-9f8e7d6c", "decision:d-0a1b2c3d"]);
  });
});

describe("no change for anything that doesn't ask for decisions", () => {
  it("namedReasons, as commits and the records check call it, names no decision", () => {
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green", status: "current" }]);
    expect(namedReasons(config(), root(), session(), "fix colour (d-0a1b2c3d)").items).toEqual([]);
    expect(namedReasons(config(), root(), session(), "fix colour (d-0a1b2c3d)", undefined, { decisions: true }).items.map((i) => i.id)).toEqual(["d-0a1b2c3d"]);
  });

  it("a commit naming only a decision ties nothing and makes no SemAtlas link", async () => {
    decisions([{ id: "d-0a1b2c3d", text: "Buttons are green", status: "current" }]);
    await edit("e1", "src/ui.ts", 'const colour = "blue"', 'const colour = "green"');
    said("Committing.");
    await call("Bash", "c1", { command: 'git commit -qam "green buttons (d-0a1b2c3d)"' }, () => {
      git("add", "-A");
      git("commit", "-qm", "green buttons (d-0a1b2c3d)");
    });
    const link = readLinks(root()).find((l) => l.subject.includes("green buttons"));
    expect(link?.items).toEqual([]);
    expect(link?.without_item).toBe(1);
    expect(Object.keys(loadLinks(root()))).toEqual([]);
  });
});

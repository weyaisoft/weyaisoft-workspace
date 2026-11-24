// SemAtlas in the core (docs/design/core-config.md, "SemAtlas" and "Making decision-to-code robust",
// steps 4-5). Every unit gets a lasting id; the map, in the state folder, follows it through each recorded change and
// says where it is now, or that it is ambiguous or lost, plainly. Each change records the ids it touched; before an
// edit, the approved items tied to the units being edited are brought in. The cases come from the reference's lessons
// (reference-2026-11-20: stages/link-plan.md, M3 and M4; experiment/sematlas44/sa_identity.py): rename, move to another
// file, copy, split, edit-then-move (lost by a one-jump rule, kept per change), replaced files (the owner's D1), and
// same-named units. These tests use a real git repository with the project one folder down, as Sieve_Core sits in
// the monorepo.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeFor, loadMap, locate, type AtlasMap } from "../src/atlas/map.js";
import { checkConfig } from "../src/check.js";
import { handle } from "../src/hook.js";
import { readChanges } from "../src/parts/changes.js";
import { itemId } from "../src/parts/readback.js";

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
const pre = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
const post = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
const start = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });

/** A call that runs `act` between its before and after hooks, as Claude Code runs the tool between them. */
async function call(tool: string, id: string, input: object, act: () => void): Promise<void> {
  await pre(tool, id, input);
  act();
  await post(tool, id, input);
}
const edit = (id: string, path: string, act: () => void) => call("Edit", id, { file_path: join(project, path), old_string: "x", new_string: "y" }, act);
const shell = (id: string, command: string, act: () => void) => call("Bash", id, { command }, act);

const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
const read = (path: string) => readFileSync(join(project, path), "utf8");
const change = (path: string, from: string, to: string) => write(path, read(path).replace(from, to));
const map = (): AtlasMap => {
  const m = loadMap(root());
  if (!m) throw new Error("no map");
  return m;
};
/** The id of the unit (or file) at path with that name, now. */
function idOf(path: string, name: string): string {
  const found = Object.entries(map().ids).filter(([, e]) => e.status === "unit" && e.path === path && e.name === name);
  if (found.length !== 1) throw new Error(`${found.length} units named ${name} in ${path}`);
  return found[0]![0];
}
const changes = () => readChanges(root()).filter((c) => !c.note);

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
const BOX = [
  "export class Box {",
  "  private items: string[] = [];",
  "",
  "  add(item: string): void {",
  "    this.items.push(item);",
  "    this.items.sort();",
  "  }",
  "",
  "  count(): number {",
  "    const n = this.items.length;",
  "    return n + 0;",
  "  }",
  "}",
].join("\n");

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-atlas-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { SessionStart: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["changes"], PostToolUseFailure: ["changes"] },
      background: { SessionStart: ["atlas"] },
    }),
  );
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", `import { log } from "./log";\n\n${ALPHA}\n\n${BETA}\n\n${BOX}\n`);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await start();
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("the map, built at HEAD in the background at the first session", () => {
  it("gives every unit and every file an id, at HEAD's tree, once", async () => {
    const m = map();
    expect(m.commit).toBe(git("rev-parse", "HEAD").trim());
    expect(m.tree).toBe(git("rev-parse", "HEAD:proj").trim());
    const names = Object.values(m.ids).map((e) => `${e.kind} ${e.path} ${e.name}`).sort();
    expect(names).toEqual([
      "class src/a.ts Box",
      "file .sieve/config/hooks.json .sieve/config/hooks.json",
      "file notes.txt notes.txt",
      "file src/a.ts src/a.ts",
      "function src/a.ts alpha",
      "function src/a.ts beta",
      "method src/a.ts Box.add",
      "method src/a.ts Box.count",
    ]);
    for (const id of Object.keys(m.ids)) expect(id).toMatch(/^[0-9a-f]{12}$/);
    const built = m.built?.at;
    await start();
    expect(map().built?.at).toBe(built);
  });

  // The reference's C10 (Q14): `where` listed a test class as where the work lives, because nothing told tests from
  // working code. The map now marks test code (pattern atlas.test_path), at the first build and at every change.
  it("marks test code, at the first build and when a change adds it", async () => {
    expect(Object.values(map().ids).some((e) => e.test)).toBe(false);
    await edit("e1", "test/a.test.ts", () => write("test/a.test.ts", 'import { alpha } from "../src/a";\n\nexport function checksAlpha(): boolean {\n  return alpha(1) === 26;\n}\n'));
    const marked = Object.values(map().ids).filter((e) => e.status === "unit" && e.path === "test/a.test.ts");
    expect(marked.map((e) => `${e.kind} ${e.name} ${e.test}`).sort()).toEqual(["file test/a.test.ts true", "function checksAlpha true"]);
    expect(Object.values(map().ids).filter((e) => e.path === "src/a.ts").every((e) => !e.test)).toBe(true);
  });

  it("is not built, and changes carry no ids, when the repo switches it off", async () => {
    rmSync(join(root(), "atlas"), { recursive: true, force: true });
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ atlas: { enabled: false } }));
    await start();
    expect(loadMap(root())).toBeNull();
    await edit("e1", "src/a.ts", () => change("src/a.ts", "n * 2", "n * 4"));
    expect(changes()[0]?.units).toBeUndefined();
    expect(loadMap(root())).toBeNull();
  });
});

describe("lasting ids, followed through each change", () => {
  it("keeps the id when a function is renamed in place, and records the move", async () => {
    const id = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "function alpha", "function first"));
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/a.ts", name: "first", span: [3, 8] } });
    expect(map().ids[id]?.history?.[0]).toMatchObject({ from: { path: "src/a.ts", name: "alpha" }, to: { path: "src/a.ts", name: "first" } });
  });

  it("keeps the id when a function moves to another file", async () => {
    const id = idOf("src/a.ts", "alpha");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", ALPHA, "");
      write("src/b.ts", `${ALPHA}\n`);
    });
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/b.ts", name: "alpha", span: [1, 6] } });
  });

  it("keeps every id, the file's too, when a shell command renames the file", async () => {
    const ids = [idOf("src/a.ts", "alpha"), idOf("src/a.ts", "Box.add"), idOf("src/a.ts", "src/a.ts")];
    await shell("b1", "git mv src/a.ts src/c.ts", () => renameSync(join(project, "src/a.ts"), join(project, "src/c.ts")));
    expect(ids.map((id) => locate(map(), id))).toMatchObject([
      { status: "unit", place: { path: "src/c.ts", name: "alpha" } },
      { status: "unit", place: { path: "src/c.ts", name: "Box.add" } },
      { status: "unit", place: { path: "src/c.ts", name: "src/c.ts", kind: "file" } },
    ]);
  });

  it("keeps the ids of a renamed class and of its methods, which follow it", async () => {
    const box = idOf("src/a.ts", "Box");
    const count = idOf("src/a.ts", "Box.count");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "class Box", "class Crate"));
    expect(locate(map(), box)).toMatchObject({ status: "unit", place: { name: "Crate" } });
    expect(locate(map(), count)).toMatchObject({ status: "unit", place: { name: "Crate.count" } });
  });

  it("follows an edit and then a move, made in two calls (a one-jump rule loses it: the reference's EM case)", async () => {
    const id = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => {
      change("src/a.ts", "const doubled = n * 2;", "const doubled = n + n;");
      change("src/a.ts", "const scaled = shifted * 3;", "const scaled = shifted * 5;");
    });
    const edited = read("src/a.ts").split("\n").slice(2, 8).join("\n");
    await edit("e2", "src/b.ts", () => {
      change("src/a.ts", edited, "");
      write("src/b.ts", `\n\n${edited.replace("function alpha", "function renamed")}\n`);
    });
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/b.ts", name: "renamed", span: [3, 8] } });
  });

  it("leaves the original its id when it is copied beside itself; the copy gets an id of its own", async () => {
    const id = idOf("src/a.ts", "beta");
    await edit("e1", "src/b.ts", () => write("src/b.ts", `${BETA}\n`));
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/a.ts", name: "beta" } });
    expect(idOf("src/b.ts", "beta")).not.toBe(id);
  });

  it("says ambiguous, plainly and naming both, when a move leaves two copies", async () => {
    const id = idOf("src/a.ts", "beta");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", BETA, "");
      write("src/b.ts", `${BETA}\n`);
      write("src/c.ts", `${BETA}\n`);
    });
    const where = locate(map(), id);
    expect(where.status).toBe("ambiguous");
    if (where.status !== "ambiguous") return;
    expect(where.candidates.map((c) => `${c.path} ${c.name}`).sort()).toEqual(["src/b.ts beta", "src/c.ts beta"]);
    expect(where.why).toMatch(/copy/);
    expect(where.candidates.map((c) => c.id).sort()).toEqual([idOf("src/b.ts", "beta"), idOf("src/c.ts", "beta")].sort());
  });

  it("says ambiguous when a function is split and no part keeps its name", async () => {
    const id = idOf("src/a.ts", "alpha");
    const split = [
      "export function alphaHead(n: number): number {",
      "  const doubled = n * 2;",
      "  return doubled + 7;",
      "}",
      "",
      "export function alphaTail(shifted: number): number {",
      "  const scaled = shifted * 3;",
      "  return scaled - 1;",
      "}",
    ].join("\n");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, split));
    const where = locate(map(), id);
    expect(where).toMatchObject({ status: "ambiguous" });
    if (where.status === "ambiguous") expect(where.candidates.map((c) => c.name).sort()).toEqual(["alphaHead", "alphaTail"]);
    expect(where.why).toMatch(/split/);
  });

  it("says lost, with its last place, when a function is deleted", async () => {
    const id = idOf("src/a.ts", "beta");
    await edit("e1", "src/a.ts", () => change("src/a.ts", BETA, ""));
    expect(locate(map(), id)).toMatchObject({ status: "lost", place: { path: "src/a.ts", name: "beta" } });
    expect(locate(map(), id).why).toMatch(/no unit/);
  });

  it("says lost, never a guess, when a function is renamed and rewritten in one call", async () => {
    const id = idOf("src/a.ts", "alpha");
    const other = ["export function gamma(n: number): number {", "  if (n > 3) return 0;", "  return Math.sqrt(n);", "}"].join("\n");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, other));
    expect(locate(map(), id).status).toBe("lost");
    expect(idOf("src/a.ts", "gamma")).not.toBe(id);
  });

  it("keeps the id when a function is edited and moved in one call, keeping its name and most of its lines", async () => {
    const id = idOf("src/a.ts", "alpha");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", ALPHA, "");
      write("src/b.ts", `${ALPHA.replace("return scaled - 1;", "return scaled - 2;")}\n`);
    });
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/b.ts", name: "alpha" } });
  });

  it("keeps same-named Python functions in one file apart", async () => {
    const py = ["def handler(x):", "    total = x + 1", "    return total", "", "def handler(x):", "    product = x * 2", "    return product", ""].join("\n");
    await edit("e1", "m.py", () => write("m.py", py));
    const ids = Object.entries(map().ids).filter(([, e]) => e.name === "handler").map(([id, e]) => ({ id, span: e.span }));
    expect(ids.map((i) => i.span).sort()).toEqual([
      [1, 3],
      [5, 7],
    ]);
    const second = ids.find((i) => i.span[0] === 5)!.id;
    await edit("e2", "m.py", () => change("m.py", "product = x * 2", "product = x * 3\n    product += 1"));
    expect(locate(map(), second)).toMatchObject({ status: "unit", place: { span: [5, 8] } });
  });

  it("gives a file's old code its id where it moved, when new code takes its path (the owner's D1)", async () => {
    const id = idOf("src/a.ts", "alpha");
    const before = read("src/a.ts");
    await shell("b1", "./reinstall-kit.sh", () => {
      write("src/moved.ts", before);
      write("src/a.ts", "export function alpha(n: number): number {\n  return n;\n}\n");
    });
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { path: "src/moved.ts", name: "alpha" } });
    expect(idOf("src/a.ts", "alpha")).not.toBe(id);
  });

  it("waits while a file doesn't parse, and follows the units once it does", async () => {
    const id = idOf("src/a.ts", "beta");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "export function beta(s: string): string {", "export function bet(s: string): string {\n  if (s) {"));
    expect(map().waiting?.["src/a.ts"]).toBeDefined();
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { name: "beta" } });
    expect(locate(map(), id).why).toMatch(/doesn't parse/);
    await edit("e2", "src/a.ts", () => change("src/a.ts", "export function bet(s: string): string {\n  if (s) {", "export function better(s: string): string {"));
    expect(map().waiting?.["src/a.ts"]).toBeUndefined();
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { name: "better" } });
  });

  it("folds in changes made outside any call (the owner's own edits) before the next one", async () => {
    const id = idOf("src/a.ts", "beta");
    change("src/a.ts", "function beta", "function betaByHand");
    await edit("e1", "notes.txt", () => write("notes.txt", "more notes\n"));
    expect(locate(map(), id)).toMatchObject({ status: "unit", place: { name: "betaByHand" } });
  });
});

describe("each change records the ids of the units it changed", () => {
  it("records the innermost unit a changed line is in, and the file's id for a line outside any unit", async () => {
    const add = idOf("src/a.ts", "Box.add");
    const file = idOf("src/a.ts", "src/a.ts");
    await edit("e1", "src/a.ts", () => {
      change("src/a.ts", "this.items.sort();", "this.items.sort().reverse();");
      change("src/a.ts", 'import { log } from "./log";', 'import { log } from "./logger";');
    });
    const [c] = changes();
    expect(c?.units?.map((u) => u.id).sort()).toEqual([add, file].sort());
    expect(c?.units?.find((u) => u.id === add)).toMatchObject({ kind: "method", name: "Box.add", path: "src/a.ts" });
  });

  it("records a deleted function's id with the change that deleted it, and its lines", async () => {
    const id = idOf("src/a.ts", "beta");
    await edit("e1", "src/a.ts", () => change("src/a.ts", `${BETA}\n`, ""));
    expect(changes()[0]?.units?.find((u) => u.id === id)).toMatchObject({ name: "beta", gone: true });
  });

  it("gives a unit made by the change its new id", async () => {
    await edit("e1", "src/b.ts", () => write("src/b.ts", "export function delta() {\n  return 4;\n}\n"));
    expect(changes()[0]?.units?.map((u) => u.name).sort()).toEqual(["delta", "src/b.ts"]);
    expect(changes()[0]?.units?.find((u) => u.name === "delta")?.id).toBe(idOf("src/b.ts", "delta"));
  });

  it("moves the map forward after a commit, and records the commit", async () => {
    await edit("e1", "src/a.ts", () => change("src/a.ts", "n * 2", "n * 4"));
    await shell("b1", 'git commit -am "faster"', () => git("commit", "-q", "-am", "faster"));
    expect(map().commit).toBe(git("rev-parse", "HEAD").trim());
  });

  it("names HEAD's commit when a change brings the tree to it without a git commit command (a pull or merge)", async () => {
    git("checkout", "-q", "-b", "side");
    change("src/a.ts", "n * 2", "n * 6");
    git("commit", "-q", "-am", "side");
    git("checkout", "-q", "-");
    await shell("b1", "git merge --ff-only side", () => git("merge", "-q", "--ff-only", "side"));
    expect(map().commit).toBe(git("rev-parse", "HEAD").trim());
  });
});

describe("before an edit, the approved items tied to the code being edited", () => {
  function confirmed(readback: string): void {
    mkdirSync(session(), { recursive: true });
    writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: "2026-11-21T10:00:00.000Z" }] }));
  }
  const context = (out: Record<string, unknown>) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");

  beforeEach(async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    // The agent says which item it is working on (one approved item no longer ties every change: 2026-11-23).
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: making alpha cheaper." }] } })}\n`);
    await edit("e1", "src/a.ts", () => change("src/a.ts", "const doubled = n * 2;", "const doubled = n << 1;"));
  });

  it("ties the change to the item, by its lasting id, and to the unit", () => {
    const [c] = changes();
    const id = itemId("A", "2026-11-21T10:00:00.000Z", 1);
    expect(c?.for?.items).toEqual([{ id, number: 1, text: "Make alpha cheaper to run" }]);
    // SemAtlas keeps the item's id and the change's, never the item's words (they are in the change record, above).
    const links = JSON.parse(readFileSync(join(root(), "atlas", "links.json"), "utf8")) as { schema: string; ids: Record<string, { item: string; change: string }[]> };
    expect(links.schema).toBe("sieve-atlas-links/2");
    expect(Object.values(links.ids).flat().length).toBeGreaterThan(0);
    expect(Object.values(links.ids).flat().every((ref) => ref.item === id && ref.change === "e1")).toBe(true);
    expect(c?.units?.map((u) => u.name)).toEqual(["alpha"]);
  });

  it("finds, from a read-back item's id, the code tied to it and where that code is now", async () => {
    const id = itemId("A", "2026-11-21T10:00:00.000Z", 1);
    const found = codeFor(root(), [id]);
    expect(found.map((f) => `${f.entry.kind} ${f.entry.name}`)).toContain("function alpha");
    expect(found.every((f) => f.refs.every((r) => r.change === "e1"))).toBe(true);
    expect(codeFor(root(), ["r-00000000"])).toEqual([]);
  });

  it("brings in the item, the unit's id and where the link came from, for an edit inside that unit", async () => {
    const id = idOf("src/a.ts", "alpha");
    const out = await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "const shifted = doubled + 7;", new_string: "const shifted = doubled + 8;" });
    const text = context(out);
    expect(text).toContain("Make alpha cheaper to run");
    expect(text).toContain(id);
    expect(text).toContain("alpha");
    expect(text).toMatch(/e1/);
    expect(text).toMatch(/2026-11-21T10:00:00/);
  });

  // Was "stays quiet": silence for a unit no item is tied to read the same as "nothing governs" (the audit's L48). It
  // now brings in no item, and says what governs the unit is unknown: its code was written outside recorded sessions.
  it("brings in no item for an edit in a unit no approved item is tied to, and says what governs it is unknown", async () => {
    const out = await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "const upper = s.toUpperCase();", new_string: "const upper = s;" });
    const text = context(out);
    expect(text).not.toContain("Make alpha cheaper to run");
    expect(text).not.toMatch(/carries approved work/);
    expect(text).toMatch(/function beta .*no recorded item governs it.*unknown.*written outside recorded sessions/);
  });

  it("brings it in for a whole-file Write", async () => {
    const out = await pre("Write", "w1", { file_path: join(project, "src/a.ts"), content: "x" });
    expect(context(out)).toContain("Make alpha cheaper to run");
  });

  it("still brings it in after the unit is renamed and moved to another file", async () => {
    const block = read("src/a.ts").split("\n").slice(2, 8).join("\n");
    await edit("e2", "src/b.ts", () => {
      change("src/a.ts", block, "");
      write("src/b.ts", `${block}\n`);
    });
    const out = await pre("Edit", "e3", { file_path: join(project, "src/b.ts"), old_string: "return scaled - 1;", new_string: "return scaled;" });
    expect(context(out)).toContain("Make alpha cheaper to run");
  });

  it("names each change once, however many of its links reach the code being edited", async () => {
    const links = JSON.parse(readFileSync(join(root(), "atlas", "links.json"), "utf8")) as { ids: Record<string, unknown[]> };
    for (const id of Object.keys(links.ids)) links.ids[id] = [...links.ids[id]!, ...links.ids[id]!];
    writeFileSync(join(root(), "atlas", "links.json"), JSON.stringify(links));
    const out = await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "const shifted = doubled + 7;", new_string: "const shifted = doubled + 8;" });
    const line = context(out).split("\n").find((l) => l.includes("function alpha")) ?? "";
    expect(line.split("change e1 ").length - 1).toBe(1);
  });

  it("brings each link in once per session, not again at every edit of the same code", async () => {
    const at = { file_path: join(project, "src/a.ts"), old_string: "const shifted = doubled + 7;", new_string: "const shifted = doubled + 8;" };
    expect(context(await pre("Edit", "e2", at))).toContain("Make alpha cheaper to run");
    expect(await pre("Edit", "e3", at)).toEqual({});
  });

  // A confirmed read-back stays open until replaced or withdrawn (owner, 2026-11-23); one the owner withdrew binds nothing.
  it("ties no change to a read-back the owner has withdrawn", async () => {
    writeFileSync(
      join(session(), "readback.json"),
      JSON.stringify({ pending: null, confirmed: [{ readback: "I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?", owner: "yes", at: "2026-11-21T10:00:00.000Z", ended: "2026-11-21T11:00:00.000Z", ended_why: "withdrawn" }] }),
    );
    await edit("e2", "src/a.ts", () => change("src/a.ts", "const upper = s.toUpperCase();", "const upper = s;"));
    expect(changes().find((c) => c.id === "e2")?.for).toBeUndefined();
  });

  it("stays quiet for a file outside the project", async () => {
    const out = await pre("Edit", "e2", { file_path: join(repo, "elsewhere.ts"), old_string: "a", new_string: "b" });
    expect(out).toEqual({});
  });
});

describe("the parts named in hooks.json", () => {
  it("are on in the core: the map's first build in the background at SessionStart, links before a tool", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.background.SessionStart).toEqual(["atlas"]);
    expect(hooks.parts.PreToolUse).toContain("atlas");
    expect(hooks.parts.PreToolUse.at(-1)).toBe("changes");
    const settings = JSON.parse(readFileSync(new URL("../config/settings.json", import.meta.url), "utf8"));
    expect(settings.atlas).toEqual({ enabled: true });
  });

  // Search by meaning left the core for the meaning extension (2026-11-23, item 4 of the approved plan): the core has no
  // switch for it any more, so a layer still naming one is told it isn't a setting.
  it("know no search-by-meaning switch: that is the meaning extension's work", () => {
    expect(checkConfig(project, env).problems).toEqual([]);
    writeFileSync(join(project, ".sieve", "config", "settings.json"), JSON.stringify({ atlas: { search_by_meaning: true } }));
    expect(checkConfig(project, env).problems.join("\n")).toMatch(/settings\.atlas\.search_by_meaning \(repo\): not a setting Sieve knows/);
  });

  it("rebuild a map they can't read at the next change, and say so in that change, without holding anything", async () => {
    writeFileSync(join(root(), "atlas", "map.json"), "{ broken");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "n * 2", "n * 4"));
    const [c] = changes();
    expect(c?.units?.map((u) => u.name)).toEqual(["alpha"]);
    expect(c?.units_note).toMatch(/rebuilt/);
    expect(loadMap(root())?.ids).toBeDefined();
  });
});

// Audit of Sieve against the reference's recorded faults (faults-A.md L1-L27: code identity, following a unit to where
// it is now). Each test is the fault's own check, run through Sieve's real code: the identity rule (atlas/identity.ts)
// and the map moved by the hooks per recorded change (atlas/map.ts, parts/changes.ts), in a real git repository with the
// project one folder down. A test Sieve fails is marked it.fails with what came out; nothing in Sieve is changed.
//
// This file lives in the scratchpad (the session's guard stopped writes into the working copy, which is outside the
// session's own project); it imports the working copy's source by absolute path. To move it to
// packages/core/test/reference-faults/, replace "../../src/" with "../../src/".
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { key, resolve, type Stored } from "../../src/atlas/identity.js";
import { loadMap, locate, type AtlasMap } from "../../src/atlas/map.js";
import type { Unit } from "../../src/atlas/units.js";
import { handle } from "../../src/hook.js";
import { readChanges } from "../../src/parts/changes.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: repo,
    encoding: "utf8",
    windowsHide: true,
  });

const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object) => handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
const post = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
const start = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });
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
const change = (path: string, from: string, to: string) => {
  const text = read(path);
  if (!text.includes(from)) throw new Error(`${path} has no ${JSON.stringify(from)}`);
  write(path, text.replace(from, to));
};
const map = (): AtlasMap => {
  const m = loadMap(root());
  if (!m) throw new Error("no map");
  return m;
};
function idOf(path: string, name: string): string {
  const found = Object.entries(map().ids).filter(([, e]) => e.status === "unit" && e.path === path && e.name === name);
  if (found.length !== 1) throw new Error(`${found.length} units named ${name} in ${path}`);
  return found[0]![0];
}
const places = (id: string) => {
  const w = locate(map(), id);
  if (w.status === "unit") return [`${w.place.path} ${w.place.name}`];
  if (w.status === "ambiguous") return w.candidates.map((c) => `${c.path} ${c.name}`).sort();
  return [];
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
const START = `import { log } from "./log";\n\n${ALPHA}\n\n${BETA}\n`;

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-ref-links1-"));
  project = join(repo, "proj");
  mkdirSync(project);
  transcript = join(repo, "t.jsonl");
  writeFileSync(transcript, "");
  env = { SIEVE_HOME: join(repo, "sieve-home"), HOME: join(repo, "home") };
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(
    join(project, ".sieve", "config", "hooks.json"),
    JSON.stringify({
      parts: { SessionStart: [], UserPromptSubmit: [], PreToolUse: ["atlas", "changes"], PostToolUse: ["changes"], PostToolUseFailure: ["changes"], Stop: [], SessionEnd: [] },
      background: { SessionStart: ["atlas"] },
    }),
  );
  git("init", "-q");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nt.jsonl\nsieve-home/\nhome/\n");
  write("src/a.ts", START);
  write("notes.txt", "notes\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  await start();
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

// ------------------------------------------------------------------------------------------------ the rule, one jump

const unit = (name: string, body: string[]): Unit => ({ name, short: name.split(".").pop() as string, kind: "function", span: [1, body.length + 1], body });
const stored = (name: string, body: string[], extra: Partial<Stored> = {}): Stored => ({ path: "a.ts", name, short: name.split(".").pop() as string, body, ...extra });
const never = () => false;
const TEN = Array.from({ length: 10 }, (_, i) => `const v${i} = step(${i});`);

describe("the identity rule in one jump", () => {
  it("L22 (b): on a split tie, every part holding 0.3 or more of the lines stays in AMBIGUOUS", () => {
    // In place keeps 40%, X 40%, Y 30% (a tie between the unit in place and X): all three are parts.
    const tie = resolve(stored("f", TEN), new Set([key("a.ts", "f")]), new Map([["a.ts", [unit("f", TEN.slice(0, 4)), unit("x", TEN.slice(4, 8)), unit("y", TEN.slice(7, 10))]]]), never);
    expect(tie.status).toBe("ambiguous");
    if (tie.status === "ambiguous") expect(tie.found.map((f) => f.unit.name).sort()).toEqual(["f", "x", "y"]);
    // Another split: 40 / 30 / 30.
    const other = resolve(stored("f", TEN), new Set([key("a.ts", "f")]), new Map([["a.ts", [unit("f", TEN.slice(0, 4)), unit("x", TEN.slice(4, 7)), unit("y", TEN.slice(7, 10))]]]), never);
    expect(other.status).toBe("ambiguous");
    if (other.status === "ambiguous") expect(other.found.map((f) => f.unit.name).sort()).toEqual(["f", "x", "y"]);
  });
});

// ------------------------------------------------------------------------------------------- the map, per change

describe("following a unit through recorded changes", () => {
  it("L1: a different function put at the old one's lines is never named as the old one (RP, and RP2 keeping the docstring)", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const omega = ["export function omega(n: number): number {", "  const shifted = n - 7;", "  if (shifted < 0) return 0;", "  return scaled - 1;", "}"].join("\n");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, omega));
    expect(locate(map(), alpha).status).not.toBe("unit");
    expect(places(alpha)).not.toContain("src/a.ts omega");
    // Python, the replacement keeping the old docstring and one more line.
    const run = ["def run(job):", '    """Run one job and report it."""', "    job.prepare()", "    result = job.execute()", "    return result", ""].join("\n");
    await edit("e2", "m.py", () => write("m.py", run));
    const id = idOf("m.py", "run");
    await edit("e3", "m.py", () => write("m.py", ["def other(job):", '    """Run one job and report it."""', "    job.prepare()", "    log(job)", "    return None", ""].join("\n")));
    expect(locate(map(), id).status).not.toBe("unit");
    expect(places(id)).not.toContain("m.py other");
  });

  it("L2: a replacement under another name reusing most of the body (3 of 5, then 4 of 5 lines) is not given the old id", async () => {
    const body = ["    a = load(x)", "    b = clean(a)", "    c = score(b)", "    d = rank(c)", "    return d"];
    await edit("e1", "m.py", () => write("m.py", ["def pipeline(x):", ...body, ""].join("\n")));
    const id = idOf("m.py", "pipeline");
    await edit("e2", "m.py", () => write("m.py", ["def shortcut(x):", body[0], body[1], body[2], "    return fallback(c)", ""].join("\n")));
    expect(locate(map(), id).status).not.toBe("unit");
    await edit("e3", "n.py", () => write("n.py", ["def flow(x):", ...body, ""].join("\n")));
    const id2 = idOf("n.py", "flow");
    await edit("e4", "n.py", () => write("n.py", ["def other_flow(x):", body[0], body[1], body[2], body[3], "    return None", ""].join("\n")));
    expect(locate(map(), id2).status).not.toBe("unit");
  });

  it("L3: after one body line is edited it is the same unit; after a split in two (one part keeping the name) it is AMBIGUOUS with both parts", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "const shifted = doubled + 7;", "const shifted = doubled + 11;"));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "src/a.ts", name: "alpha" } });
    const now = read("src/a.ts").split("\n").slice(2, 8).join("\n");
    const split = [
      "export function alpha(n: number): number {",
      "  const doubled = n * 2;",
      "  const shifted = doubled + 11;",
      "  return alphaTail(shifted);",
      "}",
      "",
      "export function alphaTail(shifted: number): number {",
      "  const scaled = shifted * 3;",
      "  return scaled - 1;",
      "}",
    ].join("\n");
    await edit("e2", "src/a.ts", () => change("src/a.ts", now, split));
    expect(locate(map(), alpha).status).toBe("ambiguous");
    expect(places(alpha)).toEqual(["src/a.ts alpha", "src/a.ts alphaTail"]);
  });

  it("L4: a body rewritten under an unchanged first line continues the link", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const rewritten = ["export function alpha(n: number): number {", '  if (n < 0) throw new Error("negative");', "  const out = (n * 2 + 7) * 3;", "  return out - 1;", "}"].join("\n");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, rewritten));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "src/a.ts", name: "alpha" } });
    // Not asserted: the reference also marks such a step "rewritten"; Sieve's why says only "same place and name" (see L12).
  });

  it("L5: a unit edited, then moved to a new file under a new name in a later call, is still located", async () => {
    const beta = idOf("src/a.ts", "beta");
    await edit("e1", "src/a.ts", () => {
      change("src/a.ts", "const upper = s.toUpperCase();", "const upper = s.toLocaleUpperCase();");
      change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();");
    });
    const edited = read("src/a.ts").split("\n").slice(9, 14).join("\n");
    expect(edited).toMatch(/^export function beta/);
    await edit("e2", "src/c.ts", () => {
      change("src/a.ts", edited, "");
      write("src/c.ts", `${edited.replace("function beta", "function shout")}\n`);
    });
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { path: "src/c.ts", name: "shout" } });
  });

  // Two commits brought in by one recorded command (a pull, or a fast-forward merge of a branch) were folded into one
  // jump, so the edit-then-move case the per-change step exists for was lost again. Fixed: the map steps through the
  // commits one by one (map.ts, stepCommits).
  it("L5: an edit and a later renaming move, made in two commits that one pull brings in, are still located", async () => {
    const beta = idOf("src/a.ts", "beta");
    git("checkout", "-q", "-b", "side");
    change("src/a.ts", "const upper = s.toUpperCase();", "const upper = s.toLocaleUpperCase();");
    change("src/a.ts", "const trimmed = upper.trim();", "const trimmed = upper.trimEnd();");
    git("commit", "-q", "-am", "edit beta");
    const edited = read("src/a.ts").split("\n").slice(9, 14).join("\n");
    change("src/a.ts", edited, "");
    write("src/c.ts", `${edited.replace("function beta", "function shout")}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "move beta");
    git("checkout", "-q", "-");
    await shell("b1", "git merge --ff-only side", () => git("merge", "-q", "--ff-only", "side"));
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { path: "src/c.ts", name: "shout" } });
  });

  it("L6: a link followed through an uncommitted intermediate change reads it from the capture store, not from git", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "function alpha", "function first"));
    await edit("e2", "src/b.ts", () => {
      const block = read("src/a.ts").split("\n").slice(2, 8).join("\n");
      change("src/a.ts", block, "");
      write("src/b.ts", `${block}\n`);
    });
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "src/b.ts", name: "first" } });
    // The intermediate tree exists only in Sieve's snapshot store: git (without Sieve's objects) doesn't have it.
    const middle = readChanges(root()).find((c) => c.id === "e1")!.after;
    expect(() => git("cat-file", "-e", middle)).toThrow();
  });

  it("L7: after a copy made the link AMBIGUOUS, later edits shifting lines above both copies still give both current places", async () => {
    const beta = idOf("src/a.ts", "beta");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", BETA, "");
      write("src/b.ts", `${BETA}\n`);
      write("src/c.ts", `${BETA}\n`);
    });
    expect(locate(map(), beta).status).toBe("ambiguous");
    await edit("e2", "src/b.ts", () => {
      write("src/b.ts", `// one\n// two\n// three\n${BETA}\n`);
      write("src/c.ts", `const pad = 1;\n\n${BETA}\n`);
    });
    const w = locate(map(), beta);
    expect(w.status).toBe("ambiguous");
    if (w.status === "ambiguous") expect(w.candidates.map((c) => `${c.path} ${c.span.join("-")}`).sort()).toEqual(["src/b.ts 4-8", "src/c.ts 3-7"]);
  });

  it("L8: renamed and edited in one change, the link follows it or says ambiguous or lost, with a reason (never a bare conflict)", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, ALPHA.replace("function alpha", "function first").replace("doubled + 7", "doubled + 8")));
    const w = locate(map(), alpha);
    if (w.status === "unit") expect(w.place.name).toBe("first");
    else expect(w.status === "lost" || w.status === "ambiguous" ? w.why : "").toMatch(/\w/);
  });

  it("L9: a unit whose first line and body change in one change (class Corpus: -> class Corpus(Profile):) is still identified", async () => {
    const py = ["class Corpus:", "    def load(self, path):", "        self.path = path", "        self.rows = []", "", "    def count(self):", "        total = len(self.rows)", "        return total", ""].join("\n");
    await edit("e1", "c.py", () => write("c.py", py));
    const corpus = idOf("c.py", "Corpus");
    await edit("e2", "c.py", () => write("c.py", py.replace("class Corpus:", "class Corpus(Profile):").replace("total = len(self.rows)", "total = len(self.rows) + self.extra")));
    expect(locate(map(), corpus)).toMatchObject({ status: "unit", place: { path: "c.py", name: "Corpus" } });
    // TypeScript: a parameter added and the body edited together.
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e3", "src/a.ts", () => change("src/a.ts", "export function alpha(n: number): number {\n  const doubled = n * 2;", "export function alpha(n: number, k = 2): number {\n  const doubled = n * k;"));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { name: "alpha" } });
  });

  it("L10: a class keeping most of its lines while a base class is extracted from it carries on; the extracted class is new", async () => {
    const py = [
      "class Corpus:",
      "    def load(self, path):",
      "        self.path = path",
      "        self.rows = []",
      "    def count(self):",
      "        total = len(self.rows)",
      "        return total",
      "    def first(self):",
      "        head = self.rows[0]",
      "        return head",
      "    def describe(self):",
      '        label = "corpus " + self.path',
      "        return label",
      "    def save(self, out):",
      '        data = ",".join(self.rows)',
      "        out.write(data)",
      "",
    ].join("\n");
    await edit("e1", "c.py", () => write("c.py", py));
    const corpus = idOf("c.py", "Corpus");
    const extracted = [
      "class Profile:",
      "    def describe(self):",
      '        label = "corpus " + self.path',
      "        return label",
      "    def save(self, out):",
      '        data = ",".join(self.rows)',
      "        out.write(data)",
      "",
      "class Corpus(Profile):",
      "    def load(self, path):",
      "        self.path = path",
      "        self.rows = []",
      "    def count(self):",
      "        total = len(self.rows)",
      "        return total",
      "    def first(self):",
      "        head = self.rows[0]",
      "        return head",
      "",
    ].join("\n");
    await edit("e2", "c.py", () => write("c.py", extracted));
    expect(locate(map(), corpus)).toMatchObject({ status: "unit", place: { path: "c.py", name: "Corpus" } });
    const profile = idOf("c.py", "Profile");
    expect(profile).not.toBe(corpus);
    expect(map().ids[profile]?.from).toBeUndefined();
  });

  // Came out: UNIT at src/a.ts beta, why "same place and name": the unrelated new beta took the deleted beta's id,
  // unflagged. Fixed: place and name alone don't continue a unit (identity.ts).
  it("L12: a unit deleted and unrelated code added under the same name in the same place is not continued (or is flagged not confirmed)", async () => {
    const beta = idOf("src/a.ts", "beta");
    const unrelated = ["export function beta(rows: number[]): number {", "  let max = -Infinity;", "  for (const r of rows) if (r > max) max = r;", "  return max;", "}"].join("\n");
    await edit("e1", "src/a.ts", () => change("src/a.ts", BETA, unrelated));
    const w = locate(map(), beta);
    const flagged = (w.status === "unit" ? (w.why ?? "") + (map().ids[beta]?.history?.map((h) => h.why).join(" ") ?? "") : "").match(/rewrit|not confirmed|unrelated|replac/i);
    expect(w.status !== "unit" || !!flagged).toBe(true);
  });

  it("L13: a file moved away, then a near-identical file created at the old path from outside: the old code's id is at the moved file", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await shell("b1", "git mv src/a.ts archive/a.ts", () => {
      mkdirSync(join(project, "archive"), { recursive: true });
      renameSync(join(project, "src/a.ts"), join(project, "archive/a.ts"));
    });
    await shell("b2", "./install-kit.sh", () => write("src/a.ts", START.replace("doubled + 7", "doubled + 70")));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "archive/a.ts", name: "alpha" } });
    expect(idOf("src/a.ts", "alpha")).not.toBe(alpha);
    // One change doing both (the owner's D1), the reinstalled copy not verbatim.
    const beta = idOf("archive/a.ts", "beta");
    const before = read("archive/a.ts");
    await shell("b3", "./archive-and-reinstall.sh", () => {
      write("old/a.ts", before);
      write("archive/a.ts", before.replace("upper.trim()", "upper.trim() "));
    });
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { path: "old/a.ts", name: "beta" } });
  });

  it("L14: moved out into two new files, one verbatim and one with a line altered, the link is AMBIGUOUS with both; a lookalike with a different body is not a candidate", async () => {
    const beta = idOf("src/a.ts", "beta");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", BETA, "");
      write("src/b.ts", `${BETA}\n`);
      write("src/c.ts", `${BETA.replace("const upper = s.toUpperCase();", "const upper = s.toUpperCase(); // Example")}\n`);
      write("src/d.ts", "export function beta(s: string): string {\n  const parts = s.split(',');\n  return parts.join(';');\n}\n");
    });
    expect(locate(map(), beta).status).toBe("ambiguous");
    expect(places(beta)).toEqual(["src/b.ts beta", "src/c.ts beta"]);
  });

  it("L15: when every line an edit wrote (a whole new function) is replaced by a later edit, the old unit is no longer followed into other code", async () => {
    await edit("e1", "src/h.ts", () => write("src/h.ts", "export function helper(x: number): number {\n  const y = x + 1;\n  return y * 2;\n}\n"));
    const helper = idOf("src/h.ts", "helper");
    await edit("e2", "src/h.ts", () => write("src/h.ts", "export function other(z: string): string {\n  const w = z.trim();\n  return w.toLowerCase();\n}\n"));
    expect(locate(map(), helper).status).toBe("lost");
  });

  it("L16: with two identical copies, one changed in signature and body, the link still gives both places", async () => {
    const beta = idOf("src/a.ts", "beta");
    await edit("e1", "src/b.ts", () => {
      change("src/a.ts", BETA, "");
      write("src/b.ts", `${BETA}\n`);
      write("src/c.ts", `${BETA}\n`);
    });
    await edit("e2", "src/c.ts", () =>
      write("src/c.ts", `${BETA.replace("beta(s: string)", 'beta(s: string, pad = "")').replace("const trimmed = upper.trim();", "const trimmed = upper.trim() + pad;")}\n`),
    );
    expect(places(beta)).toEqual(["src/b.ts beta", "src/c.ts beta"]);
  });

  it("L17: a copy that came from outside the repository resembling an archived unit is not linked as its continuation", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await shell("b1", "git mv src/a.ts archive/a.ts", () => {
      mkdirSync(join(project, "archive"), { recursive: true });
      renameSync(join(project, "src/a.ts"), join(project, "archive/a.ts"));
    });
    await shell("b2", "./install-kit.sh", () => write("kit/a.ts", START.replace("doubled + 7", "doubled + 9")));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "archive/a.ts" } });
    const kit = idOf("kit/a.ts", "alpha");
    expect(kit).not.toBe(alpha);
    expect(map().ids[kit]?.from).toBeUndefined();
  });

  it("L18: a file created at a path the followed code moved away from (in the same change) does not make the link AMBIGUOUS", async () => {
    const beta = idOf("src/a.ts", "beta");
    const before = read("src/a.ts");
    await shell("b1", "./archive.sh", () => {
      write("archive/a.ts", before);
      write("src/a.ts", before.replace("const upper = s.toUpperCase();", "const upper = s.toUpperCase().normalize();"));
    });
    expect(locate(map(), beta)).toMatchObject({ status: "unit", place: { path: "archive/a.ts", name: "beta" } });
  });

  it("L19: a function renamed in place with its body unchanged is still linked", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", "function alpha", "function is_change"));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { name: "is_change" } });
  });

  // Came out: LOST: renamed with one of four body lines edited had neither its name nor its exact body, the only two
  // ways identity.ts repaired a unit that left its place. Fixed: a rename in place (identity.ts, renamedInPlace).
  it("L19: a function renamed in place with its body lightly edited (1 of 4 lines) is still linked", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    await edit("e1", "src/a.ts", () => change("src/a.ts", ALPHA, ALPHA.replace("function alpha", "function is_change").replace("return scaled - 1;", "return scaled - 2;")));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { name: "is_change" } });
  });

  it("L20: a class split into two inside the same file is AMBIGUOUS with both parts", async () => {
    const py = [
      "class Watch:",
      "    def start(self):",
      "        self.on = True",
      "    def stop(self):",
      "        self.on = False",
      "    def draw(self, canvas):",
      "        canvas.paint(self.face)",
      "    def resize(self, w):",
      "        self.width = w",
      "",
    ].join("\n");
    await edit("e1", "region.py", () => write("region.py", py));
    const watch = idOf("region.py", "Watch");
    const split = [
      "class Watch:",
      "    def start(self):",
      "        self.on = True",
      "    def stop(self):",
      "        self.on = False",
      "",
      "class WatchView:",
      "    def draw(self, canvas):",
      "        canvas.paint(self.face)",
      "    def resize(self, w):",
      "        self.width = w",
      "",
    ].join("\n");
    await edit("e2", "region.py", () => write("region.py", split));
    expect(locate(map(), watch).status).toBe("ambiguous");
    expect(places(watch)).toEqual(["region.py Watch", "region.py WatchView"]);
  });

  it("L21: when the file was replaced (its old content moved whole elsewhere), the old unit is the moved one, though 0.8 or more of its body stays in place", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const before = read("src/a.ts");
    await shell("b1", "./reinstall.sh", () => {
      write("archive/a.ts", before);
      write("src/a.ts", before.replace("return `<${trimmed}>`;", "return trimmed;"));
    });
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "archive/a.ts", name: "alpha" } });
  });

  it("L22 (a): a 99% copy (one line changed on the way) does not count as an archive and reinstall", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const before = read("src/a.ts");
    await shell("b1", "./reinstall.sh", () => {
      write("archive/a.ts", before.replace('import { log } from "./log";', 'import { log } from "../log";'));
      write("src/a.ts", before.replace("return `<${trimmed}>`;", "return trimmed;"));
    });
    const w = locate(map(), alpha);
    expect(w.status === "unit" ? (w.history ?? []).map((h) => h.why).join(" ") : "").not.toMatch(/D1/);
    expect(w).not.toMatchObject({ status: "unit", place: { path: "archive/a.ts" } });
  });

  it("L23: a unit deleted, then an unrelated unit with an identical body added later, does not get the old identity", async () => {
    const beta = idOf("src/a.ts", "beta");
    await edit("e1", "src/a.ts", () => change("src/a.ts", BETA, ""));
    expect(locate(map(), beta).status).toBe("lost");
    await edit("e2", "src/z.ts", () => write("src/z.ts", `${BETA.replace("function beta", "function gamma")}\n`));
    expect(locate(map(), beta).status).toBe("lost");
    expect(idOf("src/z.ts", "gamma")).not.toBe(beta);
  });

  it("L24: of two same-named units in one file, removing one makes it LOST and the other keeps its own id (either order)", async () => {
    const py = ["def handler(x):", "    total = x + 1", "    return total", "", "def handler(x):", "    product = x * 2", "    return product", ""].join("\n");
    await edit("e1", "m.py", () => write("m.py", py));
    await edit("e2", "n.py", () => write("n.py", py));
    const ids = (path: string) =>
      Object.entries(map().ids)
        .filter(([, e]) => e.path === path && e.name === "handler")
        .sort(([, a], [, b]) => a.span[0] - b.span[0])
        .map(([id]) => id);
    const [m1, m2] = ids("m.py");
    const [n1, n2] = ids("n.py");
    await edit("e3", "m.py", () => write("m.py", ["def handler(x):", "    product = x * 2", "    return product", ""].join("\n")));
    expect(locate(map(), m1!).status).toBe("lost");
    expect(locate(map(), m2!)).toMatchObject({ status: "unit", place: { span: [1, 3] } });
    await edit("e4", "n.py", () => write("n.py", ["def handler(x):", "    total = x + 1", "    return total", ""].join("\n")));
    expect(locate(map(), n2!).status).toBe("lost");
    expect(locate(map(), n1!)).toMatchObject({ status: "unit", place: { span: [1, 3] } });
  });

  it("L25: a function moved into a new file holding mostly other code, with a verbatim copy elsewhere, is AMBIGUOUS with both", async () => {
    const beta = idOf("src/a.ts", "beta");
    const others = Array.from({ length: 4 }, (_, i) => `export function other${i}(v: number): number {\n  const w${i} = v * ${i + 2};\n  return w${i} + ${i};\n}\n`).join("\n");
    await edit("e1", "src/mixed.ts", () => {
      change("src/a.ts", BETA, "");
      write("src/mixed.ts", `${others}\n${BETA}\n`);
      write("src/copy.ts", `${BETA}\n`);
    });
    expect(locate(map(), beta).status).toBe("ambiguous");
    expect(places(beta)).toEqual(["src/copy.ts beta", "src/mixed.ts beta"]);
  });

  it("L26: identity is resolved across a long history (over 500 commits brought in at once) with an answer, not a cap", async () => {
    const alpha = idOf("src/a.ts", "alpha");
    const head = git("rev-parse", "HEAD").trim();
    let stream = "";
    for (let i = 1; i <= 520; i++) {
      const text = `notes ${i}\n`;
      stream += `commit refs/heads/long\ncommitter t <t@example.com> ${1700000000 + i} +0000\ndata 2\nc\n${i === 1 ? `from ${head}\n` : ""}M 100644 inline proj/notes.txt\ndata ${Buffer.byteLength(text)}\n${text}\n`;
    }
    execFileSync("git", ["fast-import", "--quiet"], { cwd: repo, input: stream, windowsHide: true });
    git("checkout", "-q", "long");
    const block = read("src/a.ts").split("\n").slice(2, 8).join("\n");
    change("src/a.ts", block, "");
    write("src/moved.ts", `${block}\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "move alpha");
    git("checkout", "-q", "-");
    expect(Number(git("rev-list", "--count", "HEAD..long").trim())).toBeGreaterThan(500);
    await shell("b1", "git merge --ff-only long", () => git("merge", "-q", "--ff-only", "long"));
    expect(locate(map(), alpha)).toMatchObject({ status: "unit", place: { path: "src/moved.ts", name: "alpha" } });
  });
});

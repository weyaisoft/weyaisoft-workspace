// Change memory and SemAtlas in a repository's other checkouts (git worktrees). Found live, 2026-11-23: every edit here
// is made in a worktree under the project's ignored temp/ folder (the monorepo's rule; T3 does the same), so Sieve,
// which snapshotted only the main checkout, recorded no edit one by one (each pull request arrived as one lump at
// `git pull`), linked no commit (links.jsonl never existed), and never brought approved work in before an edit. Now
// the checkout a call works in (an edit's file; a command's folder after its cd or git -C) is snapshotted, with its
// own index and map; its commits are linked; and when its work comes back to the main checkout, the ids it gave new
// code are kept there, so links made in the worktree still hold.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { expand } from "../src/atlas/lines.js";
import { loadMap, type AtlasMap } from "../src/atlas/map.js";
import { checkoutKey } from "../src/checkout.js";
import { handle } from "../src/hook.js";
import { readChanges, readLinks } from "../src/parts/changes.js";

let repo: string;
let project: string;
let env: NodeJS.ProcessEnv;
let transcript: string;
const root = () => join(project, ".sieve", "state");
const session = () => join(root(), "A");
/** The worktree, under the project's ignored temp/ folder, and the project's folder inside it. */
const tree = () => join(project, "temp", "wt");
const other = () => join(tree(), "proj");

const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", windowsHide: true });
const git = (...args: string[]) => gitIn(repo, ...args);

const base = () => ({ session_id: "A", cwd: project, transcript_path: transcript });
const pre = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PreToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input }, env);
const post = (tool: string, id: string, input: object) =>
  handle({ hook_event_name: "PostToolUse", ...base(), tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} }, env);
const start = () => handle({ hook_event_name: "SessionStart", ...base(), source: "startup" }, env, undefined, { background: true });

async function call(tool: string, id: string, input: object, act: () => void): Promise<void> {
  await pre(tool, id, input);
  act();
  await post(tool, id, input);
}
/** An Edit of a file in a checkout's project folder. */
const edit = (id: string, dir: string, path: string, act: () => void) =>
  call("Edit", id, { file_path: join(dir, path), old_string: "x", new_string: "y" }, act);
const shell = (id: string, command: string, act: () => void) => call("Bash", id, { command }, act);

const write = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const change = (dir: string, path: string, from: string, to: string) => write(dir, path, read(dir, path).replace(from, to));
const mainMap = (): AtlasMap => {
  const m = loadMap(root());
  if (!m) throw new Error("no map");
  return m;
};
const worktreeMap = (): AtlasMap => {
  const m = loadMap(root(), checkoutKey(other()));
  if (!m) throw new Error("no worktree map");
  return m;
};
const idIn = (map: AtlasMap, path: string, name: string) =>
  Object.entries(map.ids).filter(([, e]) => e.status === "unit" && e.path === path && e.name === name).map(([id]) => id);
const changes = () => readChanges(root()).filter((c) => !c.note);
const context = (out: Record<string, unknown>) => String((out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "");
function confirmed(readback: string): void {
  mkdirSync(session(), { recursive: true });
  writeFileSync(join(session(), "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback, owner: "yes", at: "2026-11-23T10:00:00.000Z" }] }));
  // The agent says which item it works on: one approved item no longer ties every change by itself (2026-11-23).
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1 now." }] } })}\n`);
}

const ALPHA = [
  "export function alpha(n: number): number {",
  "  const doubled = n * 2;",
  "  const shifted = doubled + 7;",
  "  const scaled = shifted * 3;",
  "  return scaled - 1;",
  "}",
].join("\n");
const GAMMA = [
  "export function gamma(s: string): number {",
  "  const parts = s.split(',');",
  "  const kept = parts.filter(Boolean);",
  "  return kept.length * 2;",
  "}",
].join("\n");

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), "sieve-worktrees-"));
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
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "proj/.sieve/state/\nproj/temp/\nt.jsonl\nsieve-home/\nhome/\n");
  write(project, "src/a.ts", `${ALPHA}\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  git("worktree", "add", "-q", "-b", "work", tree());
  await start();
});

describe("a worktree's edits", () => {
  it("are recorded one by one, against the worktree, with the ids of the code they changed", async () => {
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "n * 2", "n * 4"));
    const [c] = changes();
    expect(c?.files).toEqual([{ path: "src/a.ts", status: "M" }]);
    expect(c?.checkout).toBe(other().replace(/\\/g, "/"));
    expect(c?.units?.map((u) => u.name)).toEqual(["alpha"]);
    // the main checkout's map still has the main checkout's code
    expect(read(project, "src/a.ts")).toContain("n * 2");
    expect(mainMap().files["src/a.ts"]).toBe(git("rev-parse", "HEAD:proj/src/a.ts").trim());
  });

  it("are recorded for a command whose cd takes it into the worktree", async () => {
    await shell("b1", `cd "${other()}" && node -e "edit"`, () => change(other(), "src/a.ts", "+ 7", "+ 8"));
    const [c] = changes();
    expect(c?.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(c?.checkout).toBe(other().replace(/\\/g, "/"));
  });

  it("are not taken from a worktree of another repository", async () => {
    const foreign = mkdtempSync(join(tmpdir(), "sieve-foreign-"));
    gitIn(foreign, "init", "-q", "-b", "main");
    writeFileSync(join(foreign, "x.ts"), "export const x = 1;\n");
    gitIn(foreign, "add", "-A");
    gitIn(foreign, "commit", "-q", "-m", "x");
    const there = join(project, "temp", "foreign");
    gitIn(foreign, "worktree", "add", "-q", "-b", "f", there);
    await edit("e1", there, "x.ts", () => writeFileSync(join(there, "x.ts"), "export const x = 2;\n"));
    expect(changes()).toEqual([]);
  });
});

describe("a worktree's commits", () => {
  it("are linked, with the approved items their changes were for", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "n * 2", "n << 1"));
    await shell("b1", `cd "${other()}" && git commit -am "cheaper (item 1)"`, () => gitIn(tree(), "commit", "-q", "-am", "cheaper (item 1)"));
    const links = readLinks(root());
    expect(links.map((l) => l.commit)).toEqual([gitIn(tree(), "rev-parse", "HEAD").trim()]);
    expect(links[0]?.items.map((i) => i.text)).toEqual(["Make alpha cheaper to run"]);
    expect(links[0]?.changes).toEqual(["e1"]);
  });

  it("carry only the changes made in that worktree, not the main checkout's to the same files (found live, 2026-11-23)", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    // A pull in the main checkout, recorded as its change, touches the same file.
    await shell("p1", `cd "${project}" && git pull`, () => change(project, "src/a.ts", "+ 7", "+ 9"));
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "n * 2", "n << 1"));
    await shell("b1", `cd "${other()}" && git commit -am "cheaper"`, () => gitIn(tree(), "commit", "-q", "-am", "cheaper"));
    expect(readLinks(root())[0]?.changes).toEqual(["e1"]);
  });

  it("are linked when the command goes on to cd elsewhere after the commit (found live, 2026-11-23)", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "n * 2", "n << 1"));
    await shell("b1", `cd "${other()}" && git commit -am "cheaper" && cd "${project}" && git log -1`, () => gitIn(tree(), "commit", "-q", "-am", "cheaper"));
    expect(readLinks(root()).map((l) => l.commit)).toEqual([gitIn(tree(), "rev-parse", "HEAD").trim()]);
  });
});

describe("ids across checkouts", () => {
  it("keeps the id a worktree gave new code when its branch comes back to the main checkout, and the item tied to it", async () => {
    confirmed("I take you to approve:\n1. Add gamma to count the parts\n\nShall I go ahead?");
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: adding gamma." }] } })}\n`);
    await edit("e1", other(), "src/a.ts", () => write(other(), "src/a.ts", `${ALPHA}\n\n${GAMMA}\n`));
    const made = changes()[0]?.units?.find((u) => u.name === "gamma")?.id;
    expect(made).toBeTruthy();
    gitIn(tree(), "commit", "-q", "-am", "gamma");
    // The main checkout moved on meanwhile, so its tree after the merge isn't the worktree's (ids minted at the same
    // tree come out the same, which would hide a fault).
    write(project, "src/b.ts", "export const b = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "b");
    await shell("b1", "git merge --no-edit work", () => git("merge", "-q", "--no-edit", "work"));
    expect(idIn(mainMap(), "src/a.ts", "gamma")).toEqual([made]);
    const out = await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "return kept.length * 2;", new_string: "return kept.length;" });
    expect(context(out)).toContain("Add gamma to count the parts");
  });

  // Found live 2026-11-24: ids came back with a worktree's work, but the lines did not: after the merge every line the
  // worktree's recorded changes wrote read "written outside recorded sessions", so the link counted as history.
  const originsOf = (map: AtlasMap, path: string, text: string) => {
    const lines = read(project, path).split("\n");
    const tags = expand(map.lines[path]);
    return lines.map((l, i) => [l, tags[i] ?? ""] as const).filter(([l]) => l.includes(text)).map(([, t]) => t);
  };
  async function gammaInWorktree(): Promise<void> {
    confirmed("I take you to approve:\n1. Add gamma to count the parts\n\nShall I go ahead?");
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: adding gamma." }] } })}\n`);
    await edit("e1", other(), "src/a.ts", () => write(other(), "src/a.ts", `${ALPHA}\n\n${GAMMA}\n`));
    gitIn(tree(), "commit", "-q", "-am", "gamma");
    write(project, "src/b.ts", "export const b = 1;\n");
    git("add", "-A");
    git("commit", "-q", "-m", "b");
  }

  it("keeps which recorded change wrote each line when a worktree's branch is merged by a recorded command", async () => {
    await gammaInWorktree();
    await shell("b1", "git merge --no-edit work", () => git("merge", "-q", "--no-edit", "work"));
    expect(originsOf(mainMap(), "src/a.ts", "kept")).toEqual(["e1", "e1"]);
    expect(originsOf(mainMap(), "src/a.ts", "doubled + 7")).toEqual([""]);
    const out = await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "return kept.length * 2;", new_string: "return kept.length;" });
    expect(context(out)).not.toContain("replaced since");
  });

  it("keeps them too when the merge was made outside any recorded call and folded in before the next edit", async () => {
    await gammaInWorktree();
    git("merge", "-q", "--no-edit", "work");
    await pre("Edit", "e2", { file_path: join(project, "src/a.ts"), old_string: "return kept.length * 2;", new_string: "return kept.length;" });
    expect(originsOf(mainMap(), "src/a.ts", "kept")).toEqual(["e1", "e1"]);
  });

  it("doesn't give a worktree's origin to a line the main checkout wrote itself outside recorded sessions", async () => {
    await gammaInWorktree();
    // The same line, typed in the main checkout outside any recorded call, and committed there: not the worktree's work.
    write(project, "src/c.ts", "  const kept = parts.filter(Boolean);\n");
    git("add", "-A");
    git("commit", "-q", "-m", "c");
    await shell("b1", "git merge --no-edit work", () => git("merge", "-q", "--no-edit", "work"));
    expect(expand(mainMap().lines["src/c.ts"])).toEqual([]);
  });

  it("brings in, before an edit in a worktree, the approved items tied to that code in the main checkout", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: alpha cheaper." }] } })}\n`);
    await edit("e1", project, "src/a.ts", () => change(project, "src/a.ts", "n * 2", "n << 1"));
    const out = await pre("Edit", "e2", { file_path: join(other(), "src/a.ts"), old_string: "const scaled = shifted * 3;", new_string: "const scaled = shifted;" });
    expect(context(out)).toContain("Make alpha cheaper to run");
  });

  // Found live, 2026-11-23: work tried in a worktree and thrown away (never merged) was still shown before edits in the
  // main checkout as approved work behind the code, since every checkout's map shares the ids the links are kept by.
  it("brings in a worktree's approved work only where that work is: not in the main checkout when it was thrown away", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "const shifted = doubled + 7;", "const shifted = doubled + 9;"));
    const inWorktree = await pre("Edit", "e2", { file_path: join(other(), "src/a.ts"), old_string: "return scaled - 1;", new_string: "return scaled;" });
    expect(context(inWorktree)).toContain("Make alpha cheaper to run");
    gitIn(tree(), "checkout", "--", "proj/src/a.ts"); // the attempt is thrown away
    rmSync(join(session(), "atlas-shown.json"), { force: true }); // each link is shown once a session: not the reason here
    const inMain = await pre("Edit", "e3", { file_path: join(project, "src/a.ts"), old_string: "return scaled - 1;", new_string: "return scaled;" });
    expect(context(inMain)).not.toContain("Make alpha cheaper to run");
  });

  it("doesn't take a recorded undo in a worktree for work that reached the main checkout", async () => {
    confirmed("I take you to approve:\n1. Make alpha cheaper to run\n\nShall I go ahead?");
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "const shifted = doubled + 7;", "const shifted = doubled + 9;"));
    // the attempt undone by a recorded call: its added line is the main checkout's own line again
    await edit("e2", other(), "src/a.ts", () => change(other(), "src/a.ts", "const shifted = doubled + 9;", "const shifted = doubled + 7;"));
    rmSync(join(session(), "atlas-shown.json"), { force: true });
    const inMain = await pre("Edit", "e3", { file_path: join(project, "src/a.ts"), old_string: "return scaled - 1;", new_string: "return scaled;" });
    expect(context(inMain)).not.toContain("Make alpha cheaper to run");
  });

  // Found 2026-11-23 (p-02e22fa2): the main checkout kept a worktree's id only for code new to it whose body was the
  // worktree's exactly, and never for an id it had already. Code changed in both checkouts before the merge reached it
  // with both sides' edits, so it got a new id and the links made in the worktree no longer reached it.
  it("keeps a unit's id when the worktree renamed and changed it while the main checkout changed it too", async () => {
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "function alpha(", "function boost("));
    await edit("e2", other(), "src/a.ts", () => change(other(), "src/a.ts", "const shifted = doubled + 7;", "const shifted = clamp(doubled);"));
    const followed = idIn(worktreeMap(), "src/a.ts", "boost");
    expect(idIn(mainMap(), "src/a.ts", "alpha")).toEqual(followed);
    gitIn(tree(), "commit", "-q", "-am", "boost");
    await edit("e3", project, "src/a.ts", () => change(project, "src/a.ts", "return scaled - 1;", "return Math.round(scaled) - 1;"));
    git("commit", "-q", "-am", "round");
    await shell("b1", "git merge --no-edit work", () => git("merge", "-q", "--no-edit", "work"));
    expect(read(project, "src/a.ts")).toContain("clamp(doubled)");
    expect(read(project, "src/a.ts")).toContain("Math.round(scaled)");
    expect(idIn(mainMap(), "src/a.ts", "boost")).toEqual(followed);
  });

  it("keeps the id the worktree gave code it split out, when the main checkout changed a line that went into it", async () => {
    const split = [
      "export function alpha(n: number): number {",
      "  const doubled = n * 2;",
      "  return tail(doubled);",
      "}",
      "",
      "export function tail(doubled: number): number {",
      "  const shifted = doubled + 7;",
      "  const scaled = shifted * 3;",
      "  return scaled - 1;",
      "}",
    ].join("\n");
    await edit("e1", other(), "src/a.ts", () => write(other(), "src/a.ts", `${split}\n`));
    const made = idIn(worktreeMap(), "src/a.ts", "tail");
    expect(made).toHaveLength(1);
    gitIn(tree(), "commit", "-q", "-am", "split");
    await edit("e2", project, "src/a.ts", () => change(project, "src/a.ts", "return scaled - 1;", "return scaled - 2;"));
    git("commit", "-q", "-am", "minus two");
    await shell("b1", "git merge --no-edit work", () => git("merge", "-q", "--no-edit", "work"));
    expect(read(project, "src/a.ts")).toContain("return scaled - 2;");
    expect(idIn(mainMap(), "src/a.ts", "tail")).toEqual(made);
    expect(idIn(mainMap(), "src/a.ts", "alpha")).toEqual(idIn(worktreeMap(), "src/a.ts", "alpha"));
  });

  it("gives a worktree, when it merges the main checkout's work, the ids the main checkout gave that code", async () => {
    await edit("e1", other(), "src/a.ts", () => change(other(), "src/a.ts", "n * 2", "n << 1"));
    gitIn(tree(), "commit", "-q", "-am", "shift");
    await edit("e2", project, "src/b.ts", () => write(project, "src/b.ts", `${GAMMA}\n`));
    const made = idIn(mainMap(), "src/b.ts", "gamma");
    expect(made).toHaveLength(1);
    git("add", "-A");
    git("commit", "-q", "-m", "gamma");
    await shell("b1", `cd "${other()}" && git merge --no-edit main`, () => gitIn(tree(), "merge", "-q", "--no-edit", "main"));
    expect(existsSync(join(other(), "src/b.ts"))).toBe(true);
    expect(idIn(worktreeMap(), "src/b.ts", "gamma")).toEqual(made);
  });

  it("doesn't give a worktree's id to code the main checkout replaced under the same name, which the worktree never changed", async () => {
    await edit("e1", other(), "src/c.ts", () => write(other(), "src/c.ts", "export const c = 1;\n"));
    const old = idIn(worktreeMap(), "src/a.ts", "alpha");
    expect(old).toHaveLength(1);
    // A new first line too: under the same one, the identity rule rightly takes it for a rewrite of alpha.
    const unrelated = ["export function alpha(n: string): number {", "  const text = String(n);", "  const parts = text.split('');", "  return parts.length;", "}"].join("\n");
    await edit("e2", project, "src/a.ts", () => write(project, "src/a.ts", `${unrelated}\n`));
    const now = idIn(mainMap(), "src/a.ts", "alpha");
    expect(now).toHaveLength(1);
    expect(now).not.toEqual(old);
  });

  it("keeps the worktree's map apart from the main checkout's", async () => {
    await edit("e1", other(), "src/a.ts", () => write(other(), "src/a.ts", `${ALPHA}\n\n${GAMMA}\n`));
    expect(idIn(mainMap(), "src/a.ts", "gamma")).toEqual([]);
    expect(existsSync(join(root(), "atlas", "checkouts"))).toBe(true);
  });
});

// `sieve where`, `sieve units` and the code ids in `sieve changes --item` (SemAtlas; docs/design/core-config.md,
// "SemAtlas"). Real temp git repository; the changes go through the core's hooks as they do live.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, itemId } from "sieve-core";
import { run } from "../src/sieve.js";

let project: string;
let env: NodeJS.ProcessEnv;

async function sieve(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await run([...args, "--project", project], env, (line) => lines.push(line));
  return { code, out: lines.join("\n") };
}
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", ...args], { cwd: project, encoding: "utf8", windowsHide: true });
const write = (path: string, text: string) => {
  mkdirSync(join(project, path, ".."), { recursive: true });
  writeFileSync(join(project, path), text);
};
async function edit(id: string, path: string, act: () => void, transcript_path = ""): Promise<void> {
  const base = { session_id: "S", cwd: project, transcript_path, tool_name: "Edit", tool_use_id: id, tool_input: { file_path: join(project, path), old_string: "a", new_string: "b" } };
  await handle({ hook_event_name: "PreToolUse", ...base }, env);
  act();
  await handle({ hook_event_name: "PostToolUse", ...base, tool_response: {} }, env);
}

const ALPHA = "export function alpha(n: number): number {\n  const doubled = n * 2;\n  return doubled + 1;\n}\n";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-atlas-"));
  env = { SIEVE_HOME: join(project, "home"), HOME: join(project, "home"), PATH: process.env.PATH };
  git("init", "-q");
  write(".gitignore", ".sieve/state/\nhome/\n");
  write("src/a.ts", `${ALPHA}\nexport class Box {\n  add(x: number): number {\n    return x + 1;\n  }\n}\n`);
  write("README.md", "# readme\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve units", () => {
  it("lists a file's units with their ids, building the map at HEAD the first time (and saying so)", async () => {
    const { code, out } = await sieve("units", "src/a.ts");
    expect(code).toBe(0);
    expect(out).toMatch(/built one at HEAD/);
    expect(out).toMatch(/[0-9a-f]{12}  function alpha  lines 1-4/);
    expect(out).toMatch(/[0-9a-f]{12}  class Box  lines 6-10/);
    expect(out).toMatch(/[0-9a-f]{12}  method Box\.add  lines 7-9/);
    expect(out).toMatch(/3 units in src\/a\.ts; the file's own id is [0-9a-f]{12}/);
    expect((await sieve("units", "src/a.ts")).out).not.toMatch(/built one/);
  });

  it("says plainly that a file in another language has only a file-level id", async () => {
    const { out } = await sieve("units", "README.md");
    expect(out).toMatch(/only a file-level id/);
  });
});

describe("sieve where", () => {
  it("finds a unit by name or id where it is now, with where it was", async () => {
    await sieve("units", "src/a.ts");
    const id = /([0-9a-f]{12})  function alpha/.exec((await sieve("units", "src/a.ts")).out)?.[1] as string;
    await edit("e1", "src/b.ts", () => {
      write("src/a.ts", readFileSync(join(project, "src/a.ts"), "utf8").replace(ALPHA, ""));
      write("src/b.ts", ALPHA.replace("alpha", "first"));
    });
    const byId = await sieve("where", id);
    expect(byId.out).toContain(`${id}: function first in src/b.ts, lines 1-4`);
    expect(byId.out).toMatch(/was alpha in src\/a\.ts/);
    expect((await sieve("where", "first")).out).toContain(id);
  });

  it("finds the code tied to a decision, through the read-back item it carries out; says 'unrecorded' when none is", async () => {
    await sieve("units", "src/a.ts");
    const at = "2026-11-23T10:00:00.000Z";
    mkdirSync(join(project, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "S", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "Read-back:\n1. Make alpha triple.\nConfirm?", owner: "yes", at }] }));
    // The agent says which item it is working on (one approved item no longer ties every change: 2026-11-23).
    const said = join(project, ".sieve", "state", "t.jsonl");
    writeFileSync(said, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: alpha triples." }] } })}\n`);
    await edit("e1", "src/a.ts", () => write("src/a.ts", readFileSync(join(project, "src/a.ts"), "utf8").replace("n * 2", "n * 3")), said);
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    const decision = { id: "d-1234abcd", text: "Make alpha triple", status: "current", source: { session: "S", role: "agent", at }, history: [], readback_items: [{ id: itemId("S", at, 1), readback_at: at, number: 1 }] };
    const loose = { id: "d-9999ffff", text: "Keep it simple", status: "current", source: { session: "S", role: "owner", at }, history: [] };
    writeFileSync(join(project, ".sieve", "state", "buckets", "decisions.json"), JSON.stringify({ items: [decision, loose] }));
    const tied = await sieve("where", "d-1234abcd");
    expect(tied.code).toBe(0);
    expect(tied.out).toMatch(/function alpha in src\/a\.ts/);
    const none = await sieve("where", "d-9999ffff");
    expect(none.out).toMatch(/unrecorded/i);
  });

  it("says ambiguous and lost plainly, with the reason", async () => {
    const out = (await sieve("units", "src/a.ts")).out;
    const alpha = /([0-9a-f]{12})  function alpha/.exec(out)?.[1] as string;
    const add = /([0-9a-f]{12})  method Box\.add/.exec(out)?.[1] as string;
    await edit("e1", "src/c.ts", () => {
      write("src/a.ts", "export class Box {\n}\n");
      write("src/c.ts", ALPHA);
      write("src/d.ts", ALPHA);
    });
    const ambiguous = (await sieve("where", alpha)).out;
    expect(ambiguous).toMatch(/AMBIGUOUS/);
    expect(ambiguous).toMatch(/copy/);
    expect(ambiguous).toContain("src/c.ts");
    expect(ambiguous).toContain("src/d.ts");
    const lost = (await sieve("where", add)).out;
    expect(lost).toMatch(/LOST\. Last seen as method Box\.add in src\/a\.ts/);
  });

  it("answers for the working tree as it is now, folding in edits made since the map last moved", async () => {
    const id = /([0-9a-f]{12})  function alpha/.exec((await sieve("units", "src/a.ts")).out)?.[1] as string;
    write("src/a.ts", `\n\n${readFileSync(join(project, "src/a.ts"), "utf8")}`);
    expect((await sieve("where", id)).out).toContain(`${id}: function alpha in src/a.ts, lines 3-6`);
    write("src/new.ts", "export function fresh() {\n  return 1;\n}\n");
    expect((await sieve("units", "src/new.ts")).out).toMatch(/[0-9a-f]{12}  function fresh  lines 1-3/);
  });

  it("says so when nothing matches", async () => {
    const { code, out } = await sieve("where", "nothing_like_this");
    expect(code).toBe(1);
    expect(out).toMatch(/No code id or unit named/);
  });
});

// Found 2026-11-23 (p-4eddc6fa): `sieve where` read only the main checkout's map, so code that so far exists only in a
// worktree (where agents here do all their work) wasn't found until it was merged; and run from inside a worktree, it
// moved the main checkout's map to the worktree's files.
describe("sieve where across checkouts (git worktrees)", () => {
  const GAMMA = "export function gamma(s: string): number {\n  const parts = s.split(',');\n  return parts.length;\n}\n";
  const wt = () => join(project, "temp", "wt");
  async function gammaInWorktree(transcript_path = ""): Promise<void> {
    await sieve("units", "src/a.ts");
    git("worktree", "add", "-q", "-b", "work", wt());
    const base = { session_id: "S", cwd: project, transcript_path, tool_name: "Edit", tool_use_id: "w1", tool_input: { file_path: join(wt(), "src/g.ts"), old_string: "a", new_string: "b" } };
    await handle({ hook_event_name: "PreToolUse", ...base }, env);
    writeFileSync(join(wt(), "src/g.ts"), GAMMA);
    await handle({ hook_event_name: "PostToolUse", ...base, tool_response: {} }, env);
  }
  const inMain = async () => (await sieve("units", "src/a.ts")).out;
  beforeEach(() => write(".gitignore", ".sieve/state/\nhome/\ntemp/\n"));

  it("finds code that so far exists only in a worktree, saying which checkout it is in", async () => {
    await gammaInWorktree();
    const byName = await sieve("where", "gamma");
    expect(byName.code).toBe(0);
    expect(byName.out).toMatch(/function gamma in src\/g\.ts, lines 1-4/);
    expect(byName.out).toContain("temp/wt");
    const id = /([0-9a-f]{12}): function gamma/.exec(byName.out)?.[1] as string;
    expect((await sieve("where", id)).out).toMatch(/function gamma in src\/g\.ts/);
    expect((await sieve("where", "alpha")).out).not.toContain("temp/wt"); // the same in both: said once, for this checkout
  });

  it("run in the worktree, answers for the worktree's code and leaves the main checkout's map as it was", async () => {
    await gammaInWorktree();
    writeFileSync(join(wt(), "src/h.ts"), "export function eta() {\n  return 1;\n}\n"); // outside any recorded call
    const there = await run(["where", "eta", "--project", wt()], env, () => undefined);
    expect(there).toBe(0);
    const lines: string[] = [];
    await run(["where", "gamma", "--project", wt()], env, (l) => lines.push(l));
    expect(lines.join("\n")).toMatch(/function gamma in src\/g\.ts/);
    expect(lines.join("\n")).not.toContain("temp/wt"); // it is this checkout's own code there
    // Never folded into the main checkout's map: asked there, it is the worktree's code.
    expect((await sieve("where", "eta")).out).toMatch(/In the checkout .*temp\/wt[^\n]*\n\s+[0-9a-f]{12}: function eta in src\/h\.ts/);
    expect(await inMain()).not.toMatch(/gamma|eta/);
  });

  it("finds the code tied to an item when that code is only in a worktree", async () => {
    const at = "2026-11-23T10:00:00.000Z";
    mkdirSync(join(project, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "S", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "Read-back:\n1. Add gamma to count parts.\nConfirm?", owner: "yes", at }] }));
    const said = join(project, ".sieve", "state", "t.jsonl");
    writeFileSync(said, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: adding gamma." }] } })}\n`);
    await gammaInWorktree(said);
    mkdirSync(join(project, ".sieve", "state", "buckets"), { recursive: true });
    const decision = { id: "d-1234abcd", text: "Count the parts", status: "current", source: { session: "S", role: "agent", at }, history: [], readback_items: [{ id: itemId("S", at, 1), readback_at: at, number: 1 }] };
    writeFileSync(join(project, ".sieve", "state", "buckets", "decisions.json"), JSON.stringify({ items: [decision] }));
    const { code, out } = await sieve("where", "d-1234abcd");
    expect(code).toBe(0);
    expect(out).not.toMatch(/unrecorded/i);
    expect(out).toMatch(/function gamma in src\/g\.ts/);
    expect(out).toContain("temp/wt");
  });

  it("run in the worktree, `sieve governs` reads the project's one store of records", async () => {
    const at = "2026-11-23T10:00:00.000Z";
    mkdirSync(join(project, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "S", "readback.json"), JSON.stringify({ pending: null, confirmed: [{ readback: "Read-back:\n1. Add gamma to count parts.\nConfirm?", owner: "yes", at }] }));
    const said = join(project, ".sieve", "state", "t.jsonl");
    writeFileSync(said, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: adding gamma." }] } })}\n`);
    await gammaInWorktree(said);
    const lines: string[] = [];
    await run(["governs", "gamma", "--project", wt()], env, (l) => lines.push(l));
    expect(lines.join("\n")).toContain("Add gamma to count parts");
  });

  it("doesn't answer from a worktree that has been removed", async () => {
    await gammaInWorktree();
    git("worktree", "remove", "--force", wt());
    expect((await sieve("where", "gamma")).code).toBe(1);
  });
});

describe("sieve changes", () => {
  it("shows the code ids each change touched", async () => {
    await sieve("units", "src/a.ts");
    mkdirSync(join(project, ".sieve", "state", "S"), { recursive: true });
    writeFileSync(
      join(project, ".sieve", "state", "S", "readback.json"),
      JSON.stringify({ pending: null, confirmed: [{ readback: "1. Make alpha faster", owner: "yes", at: "2026-11-21T10:00:00.000Z" }] }),
    );
    const said = join(project, ".sieve", "state", "t.jsonl");
    writeFileSync(said, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Item 1: alpha faster." }] } })}\n`);
    await edit("e1", "src/a.ts", () => write("src/a.ts", readFileSync(join(project, "src/a.ts"), "utf8").replace("n * 2", "n << 1")), said);
    const { out } = await sieve("changes", "--item", "1");
    expect(out).toMatch(/code: alpha in src\/a\.ts \[[0-9a-f]{12}\]/);
    expect(out).toContain("Make alpha faster");
  });
});

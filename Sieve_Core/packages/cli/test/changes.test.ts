// `sieve changes`: the recorded changes with the approved items they were for, and `--item` to find the code changes
// for one approved item (docs/design/core-config.md, "Making decision-to-code robust").
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/sieve.js";

let project: string;
let env: NodeJS.ProcessEnv;

async function sieve(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await run([...args, "--project", project], env, (line) => lines.push(line));
  return { code, out: lines.join("\n") };
}

const at = "2026-11-21T10:00:00.000Z";
const redis = { readback_at: at, number: 1, text: "Redis for the cache: yes." };
const setting = { readback_at: at, number: 2, text: "The setting: yes." };

function lines(path: string, items: object[]): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, items.map((i) => JSON.stringify(i)).join("\n") + "\n");
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-cli-changes-"));
  env = { SIEVE_HOME: join(project, "home"), PATH: process.env.PATH };
  const state = join(project, ".sieve", "state");
  lines(join(state, "S1", "changes.jsonl"), [
    { at: "2026-11-21T10:01:00.000Z", id: "c1", tool: "Edit", ok: true, input: "src/cache.ts", files: [{ path: "src/cache.ts", status: "M" }], diff: "-old cache\n+redis cache\n", for: { readback_at: at, how: "description", items: [{ number: 1, text: redis.text }] } },
    { at: "2026-11-21T10:02:00.000Z", id: "c2", tool: "Bash", ok: true, input: "./set.sh", files: [{ path: "config.json", status: "A" }], diff: "+setting\n", for: { readback_at: at, how: "description", items: [{ number: 2, text: setting.text }] } },
  ]);
  lines(join(state, "S2", "changes.jsonl"), [
    { at: "2026-11-21T09:00:00.000Z", id: "c0", tool: "Write", ok: true, input: "notes.md", files: [{ path: "notes.md", status: "A" }], diff: "+notes\n" },
  ]);
  lines(join(state, "links.jsonl"), [{ at: "2026-11-21T10:03:00.000Z", session: "S1", commit: "abc1234def", subject: "Use Redis", files: ["src/cache.ts"], items: [redis], changes: ["c1"] }]);
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("sieve changes", () => {
  it("lists every recorded change, oldest first, with the item each was for", async () => {
    const { code, out } = await sieve("changes");
    expect(code).toBe(0);
    const order = ["notes.md", "src/cache.ts", "config.json"].map((f) => out.indexOf(f));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out).toContain("item 1: Redis for the cache: yes.");
    expect(out).toContain("item 2: The setting: yes.");
    expect(out).toMatch(/notes\.md.*no approved item/);
    expect(out).toContain("commit abc1234def");
    expect(out).not.toContain("+redis cache");
  });

  it("finds the code changes for an item by number, with their diffs and commits", async () => {
    const { code, out } = await sieve("changes", "--item", "1");
    expect(code).toBe(0);
    expect(out).toContain("+redis cache");
    expect(out).toContain("commit abc1234def Use Redis");
    expect(out).not.toContain("config.json");
  });

  it("finds them by words of the item", async () => {
    const { code, out } = await sieve("changes", "--item", "the setting");
    expect(code).toBe(0);
    expect(out).toContain("+setting");
    expect(out).not.toContain("src/cache.ts");
  });

  it("says plainly when nothing was recorded for the item", async () => {
    const { code, out } = await sieve("changes", "--item", "rename");
    expect(code).toBe(0);
    expect(out).toContain('No recorded change was for an approved item matching "rename".');
  });
});

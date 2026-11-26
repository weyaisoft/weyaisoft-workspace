// Staged delivery (owner, 2026-11-26, r-81f03c01; fault c-e2801ffd; research #564, E0a-E0b). Claude Code passes on
// 10,000 characters per hook output, and the session-start brief here had grown to ~86,000: everything past the limit
// reached the agent only if it read a saved file, which relies on the agent remembering (owner, 2026-11-23). Now what
// doesn't fit is split into standalone parts of whole items: the main hook gives part 1, the extra SessionStart hook
// entries (`--part k`) each give one more (E0a: each hook's output is capped on its own and all arrive, in any order),
// and anything beyond them is queued and given with the next prompt and tool calls; a call that would change files
// while parts are queued is refused, its reason carrying the next part. Nothing is compressed and nothing is cut.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { handle, type HookOutput } from "../src/hook.js";
import { plannedHooks } from "../src/install.js";
import { splitParts } from "../src/staged.js";

let project: string;
let env: NodeJS.ProcessEnv;
const LIMIT = 10_000;

const decision = (i: number) => ({
  id: `d-${String(i).padStart(8, "0")}`,
  text: `Decision number ${i}: keep the ${"x".repeat(60)} as it is`,
  status: "current",
  quote: "q",
  source: { session: "old", role: "owner", at: "2026-11-20T10:00:00Z" },
  history: [],
});
function decisions(n: number): void {
  const dir = join(project, ".sieve", "state", "buckets");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "decisions.json"), JSON.stringify({ items: Array.from({ length: n }, (_, i) => decision(i)) }));
}
function layer(name: string, value: object): void {
  mkdirSync(join(project, ".sieve", "config"), { recursive: true });
  writeFileSync(join(project, ".sieve", "config", name), JSON.stringify(value));
}
const startInput = () => ({ hook_event_name: "SessionStart", session_id: "N", cwd: project, source: "startup" });
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";
const denied = (out: HookOutput) => (out.hookSpecificOutput as { permissionDecision?: string; permissionDecisionReason?: string } | undefined);
const tool = (tool_name: string, tool_input: object, n: number) =>
  handle({ hook_event_name: "PreToolUse", session_id: "N", cwd: project, tool_name, tool_input, tool_use_id: `t${n}` }, env);
/** How many times each decision's line was given across the outputs. */
const counts = (texts: string[], n: number) => Array.from({ length: n }, (_, i) => texts.join("\n").split(`[${decision(i).id}]`).length - 1);

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-staged-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("splitting a long text into standalone parts", () => {
  it("keeps every item whole in exactly one part, each part within the limit, saying which part it is, with its section heading", () => {
    const lines = ["Sieve's brief (what is still live):", "Current decisions (the owner's):"];
    for (let i = 0; i < 300; i++) lines.push(`- Decision ${i} ${"y".repeat(90)} [d-${i}]`, `  (continued detail of decision ${i})`);
    const parts = splitParts(lines.join("\n"), LIMIT);
    expect(parts.length).toBeGreaterThan(3);
    parts.forEach((p, k) => {
      expect(p.length).toBeLessThanOrEqual(LIMIT);
      expect(p).toMatch(new RegExp(`^Sieve \\(part ${k + 1} of ${parts.length}`));
      if (k > 0) expect(p).toContain("Current decisions (the owner's):");
    });
    for (let i = 0; i < 300; i++) {
      const holding = parts.filter((p) => p.includes(`- Decision ${i} `));
      expect(holding.length).toBe(1);
      expect(holding[0]).toContain(`(continued detail of decision ${i})`);
    }
  });

  it("leaves a text within the limit as it is", () => {
    expect(splitParts("short", LIMIT)).toEqual(["short"]);
  });
});

describe("the session-start brief past Claude Code's limit", () => {
  it("gives part 1 from the main hook and the rest from the part hooks, every decision once, with no file to read", async () => {
    decisions(250);
    const main = handle(startInput(), env);
    const parts = Array.from({ length: 7 }, (_, k) => handle(startInput(), env, undefined, { part: k + 2 }));
    const outs = await Promise.all([main, ...parts]);
    const texts = outs.map(context).filter(Boolean);
    for (const t of texts) expect(t.length).toBeLessThanOrEqual(LIMIT);
    expect(texts.join("\n")).not.toMatch(/saved whole|Read that file/);
    expect(texts[0]).toMatch(/^Sieve \(part 1 of \d+/m);
    expect(counts(texts, 250).every((c) => c === 1)).toBe(true);
  });

  it("a part hook that starts before the main hook has written the parts waits for them", async () => {
    decisions(250);
    const early = handle(startInput(), env, undefined, { part: 2 });
    await new Promise((r) => setTimeout(r, 50));
    const main = await handle(startInput(), env);
    expect(context(main)).toMatch(/part 1 of/);
    expect(context(await early)).toMatch(/part 2 of/);
  });

  it("a part hook gives nothing when everything fit in the main hook's output", async () => {
    decisions(3);
    const [main, part] = await Promise.all([handle(startInput(), env), handle(startInput(), env, undefined, { part: 2 })]);
    expect(context(main)).toContain("Decision number 2");
    expect(part).toEqual({});
  });

  it("parts beyond the installed part hooks come with the next tool calls, and a change waits until they have", async () => {
    layer("hooks.json", { part_hooks: { SessionStart: 1 } });
    decisions(250);
    const texts = (await Promise.all([handle(startInput(), env), handle(startInput(), env, undefined, { part: 2 })])).map(context);
    // A read goes through and carries the next part.
    const read = await tool("Read", { file_path: join(project, "a.txt") }, 1);
    expect(denied(read)?.permissionDecision).toBeUndefined();
    texts.push(context(read));
    // A change is refused while parts are still queued, its reason carrying the next part.
    let n = 2;
    for (;;) {
      const edit = await tool("Write", { file_path: join(project, "a.txt"), content: "x" }, n++);
      const d = denied(edit);
      if (d?.permissionDecision !== "deny") break;
      expect(d.permissionDecisionReason).toMatch(/Sieve \(part \d+ of \d+/);
      texts.push(d.permissionDecisionReason ?? "");
      if (n > 40) throw new Error("the queue never emptied");
    }
    expect(counts(texts, 250).every((c) => c === 1)).toBe(true);
  });
});

describe("the brief before the first message, past the limit", () => {
  it("gives part 1 at once and the rest with the next tool calls", async () => {
    decisions(250);
    const first = await handle({ hook_event_name: "UserPromptSubmit", session_id: "N", cwd: project, prompt: "hello", transcript_path: join(project, "none.jsonl") }, env);
    const texts = [context(first)];
    expect(texts[0].length).toBeLessThanOrEqual(LIMIT);
    for (let n = 1; n < 40; n++) {
      const t = context(await tool("Read", { file_path: join(project, "a.txt") }, n));
      if (!/Sieve \(part/.test(t)) break;
      texts.push(t);
    }
    expect(counts(texts, 250).every((c) => c === 1)).toBe(true);
  });
});

describe("installing the part hooks", () => {
  it("writes the SessionStart part hook entries hooks.json asks for, each with its part number", () => {
    const planned = plannedHooks(loadConfig(project, env));
    const commands = (planned.SessionStart ?? []).map((e) => String(e.command));
    const parts = commands.filter((c) => /--part \d+/.test(c));
    expect(parts.length).toBe(loadConfig(project, env).hooks.part_hooks?.SessionStart);
    expect(parts.map((c) => /--part (\d+)/.exec(c)![1])).toEqual(parts.map((_, k) => String(k + 2)));
  });
});

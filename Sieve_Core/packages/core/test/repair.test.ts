// Compaction repair (part 5; owner, 2026-11-20): before a compaction Sieve tells the summary what must survive; after
// it, Sieve compares the summary with the buckets; when the session starts again it re-sends what the summary dropped,
// with the whole brief, and reminds the agent of a read-back still waiting.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";
import { inSummary } from "../src/repair.js";

let project: string;
let env: NodeJS.ProcessEnv;

const item = (id: string, text: string, status: string) => ({ id, text, status, quote: "q", source: { session: "old", role: "owner", at: "t" }, history: [] });

function buckets(content: Record<string, object[]>): void {
  const dir = join(project, ".sieve", "state", "buckets");
  mkdirSync(dir, { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ items }));
}

const event = (name: string, extra: object = {}) => handle({ hook_event_name: name, session_id: "C", cwd: project, ...extra }, env);
const context = (out: Record<string, unknown>) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-repair-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
  buckets({
    decisions: [item("d-1", "Use Redis for the cache", "current"), item("d-2", "Rename reports.py to summaries.py", "current"), item("d-3", "Use Memcached", "rejected")],
    commitments_tasks: [item("c-1", "Add a cache_key(user_id, page) helper with tests", "outstanding")],
    questions: [item("q-1", "Which TTL should the cache use?", "open")],
  });
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("before a compaction", () => {
  it("tells the summary, as plain instructions, which live items must survive, by id", async () => {
    const out = await event("PreCompact", { trigger: "auto", custom_instructions: null });
    const text = String(out.plain ?? "");
    expect(text).toContain("Keep these, with their ids");
    expect(text).toContain("[d-1] Use Redis for the cache");
    expect(text).toContain("[c-1]");
    expect(text).toContain("[q-1]");
    expect(text).not.toContain("Use Memcached");
    expect(out.hookSpecificOutput).toBeUndefined();
  });
});

describe("after a compaction", () => {
  it("re-sends, when the session starts again, what the summary dropped, with the whole brief", async () => {
    const summary = "We chose Redis for the cache [d-1]. Still to do: add a cache_key(user_id, page) helper with tests. Open: which TTL?";
    await event("PostCompact", { trigger: "auto", compact_summary: summary });
    const lost = JSON.parse(readFileSync(join(project, ".sieve", "state", "C", "compaction.json"), "utf8"));
    expect(lost.dropped.map((d: { id: string }) => d.id)).toEqual(["d-2"]);
    const text = context(await event("SessionStart", { source: "compact" }));
    expect(text).toContain("Sieve's brief");
    expect(text).toContain("The compaction summary dropped these; they still stand:");
    expect(text).toMatch(/dropped these; they still stand:\n- Rename reports.py to summaries.py \[d-2\]/);
    expect(text.split("dropped these")[1]).not.toContain("Use Redis");
  });

  it("reminds the agent that a read-back still waits for the owner's yes", async () => {
    mkdirSync(join(project, ".sieve", "state", "C"), { recursive: true });
    writeFileSync(join(project, ".sieve", "state", "C", "readback.json"), JSON.stringify({ pending: { owner: "yes go ahead", at: "t" }, confirmed: [] }));
    await event("PostCompact", { trigger: "auto", compact_summary: "Nothing much." });
    const text = context(await event("SessionStart", { source: "compact" }));
    expect(text).toContain("A read-back is still waiting for the owner's yes");
  });

  it("adds nothing to a session that starts without a compaction", async () => {
    const text = context(await event("SessionStart", { source: "startup" }));
    expect(text).not.toContain("compaction");
  });
});

describe("whether an item is in the summary", () => {
  // Old fault (memory-like-a-sieve, stages/core-recheck.md): a detail was reported lost when it sat inside a longer
  // word with punctuation ("cache_key(user_id, page)").
  it("finds an item by its id, or by most of its words, whatever punctuation surrounds them", () => {
    expect(inSummary({ id: "c-1", text: "Add a cache_key(user_id, page) helper" }, "todo: cache_key(user_id,page) helper still to add")).toBe(true);
    expect(inSummary({ id: "d-9", text: "Something else entirely" }, "as decided in [d-9]")).toBe(true);
    expect(inSummary({ id: "d-2", text: "Rename reports.py to summaries.py" }, "We chose Redis for the cache.")).toBe(false);
    expect(inSummary({ id: "d-1", text: "Use Redis" }, "redis was mentioned once, use it")).toBe(true);
  });

  it("is switched on before and after compactions and at session start by the core's hooks.json", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.PreCompact).toContain("repair");
    expect(hooks.parts.PostCompact).toContain("repair");
    expect(hooks.parts.SessionStart).toEqual(["readback", "brief", "repair"]);
  });
});

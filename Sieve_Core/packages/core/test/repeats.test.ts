// The repeat rule (owner, 2026-11-26, r-85697f92; research #564, E0c). A quarter of what Sieve injected in one long
// session was lines the conversation already held: the brief again after a resume, the same approved-work lines for
// each file an edit touched. A record line ("- " item) Sieve already gave this agent since the last compaction isn't
// given again; instructions are (they matter where they are said), a compaction or /clear starts afresh, and each
// sub-agent has its own (its context isn't the main conversation's). Deny and block reasons never pass through it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle, type HookOutput } from "../src/hook.js";
import { dropRepeats, resetRepeats } from "../src/repeats.js";

let project: string;
let folder: string;
let env: NodeJS.ProcessEnv;
const decision = (i: number) => ({ id: `d-${String(i).padStart(8, "0")}`, text: `Decision number ${i}`, status: "current", quote: "q", source: { session: "old", role: "owner", at: "2026-11-20T10:00:00Z" }, history: [] });
function decisions(ids: number[]): void {
  const dir = join(project, ".sieve", "state", "buckets");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "decisions.json"), JSON.stringify({ items: ids.map(decision) }));
}
const start = (source: string) => handle({ hook_event_name: "SessionStart", session_id: "N", cwd: project, source }, env);
const context = (out: HookOutput) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-repeats-"));
  folder = join(project, "state-folder");
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("dropping record lines already given", () => {
  it("drops an item line given before, keeps new ones and every instruction line", () => {
    const first = "Read this carefully.\nCurrent decisions:\n- Use Redis [d-1]\n- Keep the cache [d-2]";
    expect(dropRepeats(folder, "main", first)).toBe(first);
    const again = dropRepeats(folder, "main", "Read this carefully.\nCurrent decisions:\n- Use Redis [d-1]\n- Rename reports [d-3]");
    expect(again).toBe("Read this carefully.\nCurrent decisions:\n- Rename reports [d-3]");
  });

  it("drops a heading, or a whole block, left with none of the items it had", () => {
    dropRepeats(folder, "main", "Goals:\n- Ship it\nDecisions:\n- Use Redis [d-1]");
    expect(dropRepeats(folder, "main", "Goals:\n- Ship it\nDecisions:\n- Use Redis [d-1]\n- Rename [d-3]")).toBe("Decisions:\n- Rename [d-3]");
    const block = "Sieve (SemAtlas): the code this edit touches carries approved work. Keep to it:\n- item 1: build it [r-1]\nEach link was recorded when the change was made.";
    dropRepeats(folder, "main", block);
    expect(dropRepeats(folder, "main", `${block}\n\nSomething else to say.`)).toBe("Something else to say.");
  });

  // Found 2026-11-26 (c-7f5ccd64): a task the owner put off moved from "Outstanding work" to "Deferred work" with the
  // same line, and was dropped as a repeat, so the agent was never told it was put off. The heading a line is under is
  // part of what it says.
  it("gives a line again when it comes under another heading (a status change), not under the same one", () => {
    dropRepeats(folder, "main", "Outstanding work (the owner's):\n- Publish 0.2.0 [c-1]");
    expect(dropRepeats(folder, "main", "Deferred work, put off by the owner:\n- Publish 0.2.0 [c-1]")).toBe("Deferred work, put off by the owner:\n- Publish 0.2.0 [c-1]");
    expect(dropRepeats(folder, "main", "Outstanding work (the owner's):\n- Publish 0.2.0 [c-1]\n- New task [c-2]")).toBe("Outstanding work (the owner's):\n- New task [c-2]");
    // A line with no heading above it in its block keeps to the line alone.
    dropRepeats(folder, "main", "Sieve (SemAtlas): the code this edit touches carries approved work. Keep to it:\n- item 1: build it [r-1]");
    expect(dropRepeats(folder, "main", "- item 1: build it [r-1]")).toBe("- item 1: build it [r-1]");
  });

  it("keeps each agent's own record: a sub-agent gets lines the main conversation already had", () => {
    dropRepeats(folder, "main", "- Use Redis [d-1]");
    expect(dropRepeats(folder, "agent-7", "- Use Redis [d-1]")).toBe("- Use Redis [d-1]");
    expect(dropRepeats(folder, "agent-7", "- Use Redis [d-1]")).toBe("");
  });

  it("starts afresh after a compaction", () => {
    dropRepeats(folder, "main", "- Use Redis [d-1]");
    resetRepeats(folder, "main");
    expect(dropRepeats(folder, "main", "- Use Redis [d-1]")).toBe("- Use Redis [d-1]");
  });
});

describe("in the hooks", () => {
  it("a resumed session isn't given the brief's items again, only what is new; a compaction or /clear gives everything again", async () => {
    decisions([1, 2]);
    expect(context(await start("startup"))).toContain("Decision number 2");
    decisions([1, 2, 3]);
    const resumed = context(await start("resume"));
    expect(resumed).toContain("Decision number 3");
    expect(resumed).not.toContain("Decision number 1");
    for (const source of ["compact", "clear"]) {
      const fresh = context(await start(source));
      expect(fresh).toContain("Decision number 1");
      expect(fresh).toContain("Decision number 3");
    }
  });
});

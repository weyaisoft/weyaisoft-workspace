// The brief (part 4; owner, 2026-11-20): before execution, the agent gets what is still live from the buckets: where
// things stand, the goals, open questions, current decisions with their reasons, outstanding work and what went wrong.
// The whole brief when a session starts; before each owner message only what is new since the last brief.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/hook.js";

let project: string;
let env: NodeJS.ProcessEnv;

const item = (id: string, text: string, status: string, extra: object = {}) => ({
  id,
  text,
  status,
  quote: "q",
  source: { session: "old", role: "owner", at: "2026-11-20T10:00:00Z" },
  history: [],
  ...extra,
});

function buckets(content: Record<string, object[]>): void {
  const dir = join(project, ".sieve", "state", "buckets");
  mkdirSync(dir, { recursive: true });
  for (const [key, items] of Object.entries(content)) writeFileSync(join(dir, `${key}.json`), JSON.stringify({ items }));
}

const start = (source = "startup") => handle({ hook_event_name: "SessionStart", session_id: "N", cwd: project, source }, env);
const say = (prompt: string) => handle({ hook_event_name: "UserPromptSubmit", session_id: "N", cwd: project, prompt, transcript_path: join(project, "none.jsonl") }, env);
const context = (out: Record<string, unknown>) => (out.hookSpecificOutput as { additionalContext?: string } | undefined)?.additionalContext ?? "";

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "sieve-brief-"));
  env = { SIEVE_HOME: join(project, "sieve-home"), HOME: join(project, "home") };
});
afterEach(() => rmSync(project, { recursive: true, force: true }));

describe("the brief at session start", () => {
  it("shows what is still live, bucket by bucket, and leaves out what is settled", async () => {
    buckets({
      current_state: [item("s-current", "The judge is live; the brief is next.", "")],
      // A goal filed before goals had statuses ("") is live; a dropped one is not (found live, 2026-11-22: a message
      // meant for another repo was filed as seven goals, and goals couldn't be dropped).
      goals_requirements: [
        item("g-1", "Sieve Core working in this repository", ""),
        item("g-2", "Collect research papers", "dropped"),
        item("g-3", "Long lists are collapsible", "current"),
      ],
      questions: [item("q-1", "Which tunnel does Ubuntu use?", "open"), item("q-2", "Use Redis?", "answered")],
      decisions: [
        item("d-1", "The judge is Sonnet 5.5 at low effort", "current", { reason: "best score, 0.7 s" }),
        item("d-2", "Track plans and tiers", "rejected"),
      ],
      commitments_tasks: [item("c-1", "Build the brief", "outstanding"), item("c-2", "Build the judge", "completed")],
      problems_corrections: [item("p-1", "Asked about subscriptions without reading the cliproxy docs first", "")],
    });
    const brief = context(await start());
    expect(brief).toContain("Sieve's brief");
    expect(brief).toContain("Where things stand: The judge is live; the brief is next.");
    expect(brief).toContain("- Sieve Core working in this repository");
    expect(brief).toContain("- Long lists are collapsible");
    expect(brief).not.toContain("Collect research papers");
    expect(brief).toContain("- Which tunnel does Ubuntu use? [q-1]");
    expect(brief).toContain("- The judge is Sonnet 5.5 at low effort (because best score, 0.7 s) [d-1]");
    expect(brief).toContain("- Build the brief [c-1]");
    expect(brief).toContain("- Asked about subscriptions without reading the cliproxy docs first");
    for (const settled of ["Use Redis?", "Track plans and tiers", "Build the judge"]) expect(brief).not.toContain(settled);
  });

  it("says nothing when the buckets are empty", async () => {
    // The session start also carries the read-back's own instruction (readback part); the brief adds nothing to it.
    expect(JSON.stringify(await start())).not.toContain("Sieve's brief");
  });

  // No cap without proof (owner, 2026-11-21). Claude Code's real limit is 10,000 characters per field; past it Claude
  // Code keeps only a preview, so Sieve saves the whole text to a file and tells the agent to read it. Nothing is cut.
  it("gives every live item, and when the text is past Claude Code's limit, saves it whole and says to read it", async () => {
    const many = Array.from({ length: 200 }, (_, i) => item(`d-${i}`, `Decision number ${i} ${"x".repeat(80)}`, "current"));
    buckets({ decisions: many });
    const shown = context(await start());
    expect(shown.length).toBeLessThanOrEqual(10_000);
    const path = /saved whole in (\S+?\.md)/.exec(shown)?.[1];
    expect(path).toBeTruthy();
    const whole = readFileSync(path!, "utf8");
    for (const n of [0, 100, 199]) expect(whole).toContain(`Decision number ${n} `);
    expect(whole).not.toMatch(/and \d+ older/);
  });
});

describe("the brief before each owner message", () => {
  it("adds only what is new since the last brief, and nothing when nothing is", async () => {
    buckets({ decisions: [item("d-1", "Use Redis", "current")] });
    await start();
    expect(context(await say("hello"))).not.toContain("Sieve's brief");
    buckets({ decisions: [item("d-1", "Use Redis", "current"), item("d-2", "Rename reports.py", "current")] });
    const next = context(await say("next"));
    expect(next).toContain("New since Sieve's last brief");
    expect(next).toContain("Rename reports.py");
    expect(next).not.toContain("Use Redis");
  });

  it("gives the whole brief before the first message of a session that had no start brief", async () => {
    buckets({ decisions: [item("d-1", "Use Redis", "current")] });
    expect(context(await say("hello"))).toContain("Sieve's brief");
  });

  it("is switched on at SessionStart and before each owner message by the core's hooks.json", () => {
    const hooks = JSON.parse(readFileSync(new URL("../config/hooks.json", import.meta.url), "utf8"));
    expect(hooks.parts.SessionStart).toContain("brief");
    expect(hooks.parts.UserPromptSubmit).toContain("brief");
  });
});

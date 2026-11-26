// The ten buckets as configuration (docs/design/core-config.md step 5; definitions in docs/design/buckets.md).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const core = loadConfig("/nonexistent-project", { SIEVE_HOME: "/nonexistent-home" });
const KEYS = [
  "rules", "goals_requirements", "questions", "decisions", "commitments_tasks",
  "actions", "results_evidence", "knowledge_facts", "problems_corrections", "current_state",
];
// Approved by the owner, 2026-11-17 (buckets.md, "Status values").
const STATUSES: Record<string, string[]> = {
  // Goals got current and dropped on 2026-11-22 (owner): a goal filed from a message the owner withdrew couldn't be dropped.
  goals_requirements: ["current", "dropped"],
  // deferred: owner, 2026-11-26, r-92ba77ca (#558).
  questions: ["open", "answered", "needs_revisiting", "deferred"],
  decisions: ["current", "superseded", "rejected"],
  // Tasks got deferred on 2026-11-24 (an audit of real use: a task the owner put off stood as outstanding work).
  commitments_tasks: ["outstanding", "completed", "dropped", "deferred"],
  // Facts got retracted and outdated on 2026-11-24, with the fix plan the owner confirmed on 2026-11-23 (group 4, the
  // reference's S65 and S68): a fact shown false couldn't be withdrawn, nor one no longer true marked so.
  knowledge_facts: ["established", "assumption", "retracted", "outdated"],
  // Problems got open, fixed and retracted on 2026-11-24 (an audit of real use: fixed problems stayed in every brief and
  // in compaction repair, as no problem could be settled). One filed before then has no status and counts as open.
  problems_corrections: ["open", "fixed", "retracted"],
};

let project = "";
afterEach(() => project && rmSync(project, { recursive: true, force: true }));

describe("the buckets", () => {
  const buckets = core.buckets.buckets;

  it("are the ten, numbered 1 to 10 in the design's order", () => {
    const ordered = Object.entries(buckets).sort((a, b) => a[1].number - b[1].number);
    expect(ordered.map(([key]) => key)).toEqual(KEYS);
    expect(ordered.map(([, b]) => b.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  for (const key of KEYS) {
    it(`${key}: has a reader's instructions file saying what belongs and what doesn't`, () => {
      const text = core.instructions(buckets[key]!.instructions);
      expect(text).toContain("Belongs:");
      expect(text).toContain("Does not belong:");
    });
  }

  it("are used only at the four hook moments", () => {
    const moments = Object.keys(core.hooks.moments);
    for (const [key, bucket] of Object.entries(buckets)) {
      expect(bucket.moments.length, key).toBeGreaterThan(0);
      for (const moment of bucket.moments) expect(moments, `${key}: ${moment}`).toContain(moment);
    }
  });

  it("carry exactly the approved status values, and the others none", () => {
    for (const key of KEYS) expect(buckets[key]!.statuses, key).toEqual(STATUSES[key] ?? []);
  });

  it("name a default status only where it is one of their own: problems are open until settled", () => {
    for (const key of KEYS) {
      const d = buckets[key]!.default_status;
      if (d !== undefined) expect(buckets[key]!.statuses, key).toContain(d);
    }
    expect(buckets.problems_corrections!.default_status).toBe("open");
  });

  it("are filled from the sources the design allows: only rule files fill Rules, and rule files fill nothing else", () => {
    expect(buckets.rules!.sources).toEqual(["rule_files"]);
    for (const key of KEYS.filter((k) => k !== "rules")) expect(buckets[key]!.sources, key).not.toContain("rule_files");
    expect(buckets.current_state!.sources).toEqual([]); // worked out from the other nine
    for (const key of KEYS) expect(buckets[key]!.sources, key).not.toContain("compaction"); // summaries add nothing
  });

  it("each say what the brief shows from them", () => {
    for (const key of KEYS) expect(buckets[key]!.brief.length, key).toBeGreaterThan(10);
  });

  it("can be extended by a layer with a new bucket and its instructions, without code", () => {
    project = mkdtempSync(join(tmpdir(), "sieve-buckets-"));
    const config = join(project, ".sieve", "config");
    mkdirSync(join(config, "instructions"), { recursive: true });
    writeFileSync(
      join(config, "buckets.json"),
      JSON.stringify({ buckets: { risks: { number: 11, name: "Risks", contains: "What could go wrong", instructions: "bucket-risks", brief: "Open risks", moments: ["before_execution"], statuses: ["open", "closed"], sources: ["owner"] } } }),
    );
    writeFileSync(join(config, "instructions", "bucket-risks.md"), "Belongs: a risk.\nDoes not belong: a problem that happened.");
    const extended = loadConfig(project, { SIEVE_HOME: join(project, "home") });
    expect(Object.keys(extended.buckets.buckets)).toHaveLength(11);
    expect(extended.buckets.buckets.rules).toEqual(buckets.rules); // the ten are kept
    expect(extended.instructions("bucket-risks")).toContain("Belongs: a risk.");
    expect(extended.origin["buckets.buckets.risks"]).toBe("repo");
  });
});

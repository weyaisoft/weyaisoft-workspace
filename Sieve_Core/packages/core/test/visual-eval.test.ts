/**
 * V1 (docs/design/visual-atlas.md §9): the identity rule scored on the labelled cases from Sieve's own app
 * (test/fixtures/visual-cases.json), against the structure alone, position alone and pixels alone. The design's fail
 * condition: no better than the best single signal, or continuing regions a person says differ more than it does.
 */
import { describe, expect, it } from "vitest";
import { loadCases, METHODS, runEval } from "../src/extensions/visual/eval.js";

describe("V1: region identity on labelled cases", () => {
  const cases = loadCases();
  const r = runEval(cases);

  it("has cases from several commits and screens, with tuning and held-out sets", () => {
    expect(cases.length).toBeGreaterThanOrEqual(7);
    expect(new Set(cases.map((c) => c.screen)).size).toBeGreaterThanOrEqual(5);
    expect(cases.some((c) => c.set === "held")).toBe(true);
    for (const c of cases) for (const [from, to] of Object.entries(c.labels)) {
      expect(c.before.length, c.id).toBeGreaterThan(0);
      if (to !== "gone" && to !== "ambiguous") expect(c.after.some((x) => x.path === to.replace(/#\d+$/, "")), `${c.id} ${from}`).toBe(true);
    }
  });

  it("beats every single signal, on the held-out cases and on all", () => {
    for (const set of ["held", "all"] as const) {
      const rule = r.totals[set].rule.right;
      for (const m of METHODS.filter((x) => x !== "rule")) expect(rule, `${set}: rule vs ${m}`).toBeGreaterThan(r.totals[set][m].right);
    }
  });

  it("continues regions a person says differ less often than any single signal", () => {
    const wrong = (m: (typeof METHODS)[number]) => r.totals.all[m].wrong_region + r.totals.all[m].continued_gone + r.totals.all[m].picked_copy;
    for (const m of METHODS.filter((x) => x !== "rule")) expect(wrong("rule"), m).toBeLessThan(wrong(m));
  });

  it("scores what V1 recorded (docs/design/visual-atlas.md §9), so a change to the rule shows here", () => {
    expect(r.totals.tune.rule.right).toBe(236);
    expect(r.totals.held.rule.right).toBe(125);
  });
});

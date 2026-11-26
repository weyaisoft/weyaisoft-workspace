/**
 * The identity rule's labelled cases and their score (V1, docs/design/visual-atlas.md §9; `sieve visual eval`), as
 * SemAtlas's are (src/atlas/eval.ts). A case is two captures of one screen of Sieve's own app at two commits of its UI
 * history, their regions with each region's look, and the answer a person gave, by reading both, for a sample of the
 * earlier capture's regions: the later region it is, or gone, or ambiguous (copies). The rule is scored against three
 * baselines with one signal each: the structure alone (unique test id or element id, unique role and name, then the
 * same place in the tree, with no check), position alone (the box that overlaps most) and pixels alone (the crop that
 * looks most alike at the same size).
 *
 * The cases are data (schema "sieve-visual-cases/1"); they hold the app's own text, so they live with the tests
 * (test/fixtures/visual-cases.json), not in the package: elsewhere `sieve visual eval` says there are none.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lookLikeness, matchRegions, PARAMS, signatures, type Match, type Params, type Sig } from "./identity.js";
import type { Region } from "./regions.js";

export const CASES_SCHEMA = "sieve-visual-cases/1";
/** In the repository: packages/core/test/fixtures/visual-cases.json (from dist/extensions/visual or src/extensions/visual). */
export const CASES_FILE = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "test", "fixtures", "visual-cases.json");

export type CaseRegion = Region & { look?: string };
export type Label = string | "gone" | "ambiguous";

export interface Case {
  id: string;
  screen: string;
  source: string;
  /** Which part the case belongs to: "tune" (the weights were set on these) or "held" (scored only after). */
  set: "tune" | "held";
  before: CaseRegion[];
  after: CaseRegion[];
  /** Earlier region key → the later region key a person said it is, or gone, or ambiguous. */
  labels: Record<string, Label>;
}

export function loadCases(file = CASES_FILE): Case[] {
  if (!existsSync(file)) return [];
  const v = JSON.parse(readFileSync(file, "utf8")) as { schema?: string; cases?: Case[] };
  if (v.schema !== CASES_SCHEMA || !Array.isArray(v.cases)) throw new Error(`${file} isn't a ${CASES_SCHEMA} file`);
  return v.cases;
}

export type Method = "rule" | "structure" | "position" | "pixels";
export const METHODS: Method[] = ["rule", "structure", "position", "pixels"];

export interface Score {
  labelled: number;
  right: number;
  /** Continued as another region than the person said. */
  wrong_region: number;
  /** Continued though the person said it is gone. */
  continued_gone: number;
  /** Said gone though the person named the region it is. */
  lost: number;
  /** Said ambiguous though the person could tell. */
  needless_ambiguous: number;
  /** Picked one of copies the person said can't be told apart. */
  picked_copy: number;
}

const empty = (): Score => ({ labelled: 0, right: 0, wrong_region: 0, continued_gone: 0, lost: 0, needless_ambiguous: 0, picked_copy: 0 });

const sigsOf = (regions: CaseRegion[]): Sig[] => signatures(regions, null, regions.map((r) => r.look));

const iou = (a: Sig["box"], b: Sig["box"]) => {
  const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const both = x * y;
  return both / (a[2] * a[3] + b[2] * b[3] - both || 1);
};

/** Greedy one-to-one by a score (ties are ambiguous), for the baselines. */
function greedy(before: Sig[], after: Sig[], score: (a: Sig, b: Sig) => number, min: number): Match[] {
  const pairs: [number, number, number][] = [];
  before.forEach((a, i) => after.forEach((b, j) => {
    const s = score(a, b);
    if (s >= min) pairs.push([s, i, j]);
  }));
  pairs.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
  const out = new Map<number, Match>();
  const used = new Set<number>();
  for (const [s, i, j] of pairs) {
    if (out.has(i) || used.has(j)) continue;
    const ties = pairs.filter((p) => p[1] === i && p[0] === s && !used.has(p[2])).map((p) => p[2]);
    if (ties.length > 1) {
      out.set(i, { from: before[i]!.key, status: "ambiguous", candidates: ties.map((t) => after[t]!.key), score: s, how: "" });
      ties.forEach((t) => used.add(t));
    } else {
      out.set(i, { from: before[i]!.key, status: "region", to: after[j]!.key, score: s, how: "" });
      used.add(j);
    }
  }
  return before.map((a, i) => out.get(i) ?? { from: a.key, status: "gone", why: "" });
}

/** The matches one method gives on a case. */
export function matchesBy(method: Method, before: Sig[], after: Sig[], p: Params = PARAMS): Match[] {
  if (method === "rule") return matchRegions(before, after, p).matches;
  if (method === "position") return greedy(before, after, (a, b) => iou(a.box, b.box), 0.5);
  if (method === "pixels") {
    const sameSize = (a: Sig, b: Sig) => Math.max(a.box[2], b.box[2]) / Math.max(1e-9, Math.min(a.box[2], b.box[2])) <= 1.1 && Math.max(a.box[3], b.box[3]) / Math.max(1e-9, Math.min(a.box[3], b.box[3])) <= 1.1;
    return greedy(before, after, (a, b) => (a.look && b.look && sameSize(a, b) ? lookLikeness(a.look, b.look) : 0), 0.95);
  }
  const count = (list: Sig[], f: (s: Sig) => string | undefined) => {
    const c = new Map<string, number>();
    for (const s of list) {
      const v = f(s);
      if (v) c.set(v, (c.get(v) ?? 0) + 1);
    }
    return c;
  };
  const keyOf = [(s: Sig) => s.testid && `t:${s.testid}`, (s: Sig) => s.elid && `e:${s.elid}`, (s: Sig) => (s.role && s.name ? `${s.role}\0${s.name}` : undefined)];
  const counts = keyOf.map((f) => [count(before, f), count(after, f)] as const);
  const unique = (k: number, s: Sig, side: 0 | 1) => {
    const v = keyOf[k]!(s);
    return v !== undefined && counts[k]![side].get(v) === 1 ? v : undefined;
  };
  return greedy(
    before,
    after,
    (a, b) => {
      for (let k = 0; k < keyOf.length; k++) {
        const va = unique(k, a, 0);
        if (va && va === unique(k, b, 1)) return 3 - k * 0.5;
      }
      return a.key === b.key ? 1 : 0;
    },
    1,
  );
}

export function scoreCase(c: Case, matches: Match[]): Score {
  const s = empty();
  const by = new Map(matches.map((m) => [m.from, m]));
  for (const [from, label] of Object.entries(c.labels)) {
    const m = by.get(from);
    if (!m) throw new Error(`case ${c.id}: no region ${from} in its earlier capture`);
    s.labelled++;
    if (label === "ambiguous") {
      if (m.status === "ambiguous") s.right++;
      else if (m.status === "region") s.picked_copy++;
      else s.lost++;
    } else if (label === "gone") {
      if (m.status === "gone") s.right++;
      else if (m.status === "region") s.continued_gone++;
      else s.needless_ambiguous++;
    } else if (m.status === "region") {
      if (m.to === label) s.right++;
      else s.wrong_region++;
    } else if (m.status === "gone") s.lost++;
    else s.needless_ambiguous++;
  }
  return s;
}

export interface EvalResult {
  cases: { id: string; set: string; source: string; scores: Record<Method, Score> }[];
  totals: Record<"tune" | "held" | "all", Record<Method, Score>>;
}

const add = (a: Score, b: Score) => {
  for (const k of Object.keys(a) as (keyof Score)[]) a[k] += b[k];
};

/** Scores the rule and the baselines on every case. */
export function runEval(cases: Case[], p: Params = PARAMS): EvalResult {
  const totals = { tune: {}, held: {}, all: {} } as EvalResult["totals"];
  for (const t of Object.values(totals)) for (const m of METHODS) t[m] = empty();
  const out: EvalResult["cases"] = [];
  for (const c of cases) {
    const before = sigsOf(c.before);
    const after = sigsOf(c.after);
    const scores = {} as Record<Method, Score>;
    for (const m of METHODS) {
      scores[m] = scoreCase(c, matchesBy(m, before, after, p));
      add(totals[c.set][m], scores[m]);
      add(totals.all[m], scores[m]);
    }
    out.push({ id: c.id, set: c.set, source: c.source, scores });
  }
  return { cases: out, totals };
}

/** The result in words, one line per case and method, then the totals. */
export function sayEval(r: EvalResult): string[] {
  const pct = (s: Score) => (s.labelled ? `${s.right}/${s.labelled} (${Math.round((s.right / s.labelled) * 100)}%)` : "0/0");
  const errs = (s: Score) =>
    [s.wrong_region && `${s.wrong_region} to the wrong region`, s.continued_gone && `${s.continued_gone} gone but continued`, s.lost && `${s.lost} lost`, s.needless_ambiguous && `${s.needless_ambiguous} needlessly ambiguous`, s.picked_copy && `${s.picked_copy} copies picked`]
      .filter(Boolean)
      .join(", ");
  const lines: string[] = [];
  for (const c of r.cases) lines.push(`${c.id} (${c.set}): ${METHODS.map((m) => `${m} ${pct(c.scores[m])}`).join(", ")}`);
  for (const t of ["tune", "held", "all"] as const) {
    lines.push(`${t === "all" ? "All cases" : t === "tune" ? "Tuning cases" : "Held-out cases"}:`);
    for (const m of METHODS) {
      const e = errs(r.totals[t][m]);
      lines.push(`  ${m}: ${pct(r.totals[t][m])}${e ? `; ${e}` : ""}`);
    }
  }
  return lines;
}

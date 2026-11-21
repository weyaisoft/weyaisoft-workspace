/**
 * The identity rule: given a unit as it was before a change, which unit(s) after the change continue it, or none.
 *
 * Rewritten in TypeScript from the reference's identity contract (reference-2026-11-20,
 * experiment/sematlas44/sa_identity.py: `resolve` and `_in_place`, which passed M3's eight cases and M4's ten in
 * stages/link-plan.md). Taken over: the rule's steps, its thresholds (experiment 22's arm C, used unchanged there),
 * the owner's D1 (a file whose old content moved elsewhere while new code took its path: the moved code continues the
 * id) and D2 (a unit in place keeping most of its lines carries on; parts taken out of it are new), and the steps for
 * same-named units in one file. Left out: the markers in source (off by default there), replaying commits one by one
 * (Sieve applies the rule after every recorded change instead, which is what made the edit-then-move case pass in M4),
 * and the wait across commits (map.ts keeps a simpler wait for files that don't parse).
 *
 * Changed for units inside units: a method whose class continued under another name or in another file is looked for
 * in place under the class's new place first; and the repair by name compares the short name, so a method that moves
 * to another class can be followed by its name and most of its body.
 *
 * Every answer says why, in words. Nothing is ever picked between candidates: two or more is AMBIGUOUS, none is LOST.
 */
import type { Nth, Unit } from "./units.js";

/** Thresholds of the rule, from the reference (experiment 22's arm C, and the owner's D2 "most" = more than half). */
export const KEEP_SPLIT = 0.8;
export const NEW_SPLIT = 0.3;
export const REPAIR = 0.6;
export const MOST = 0.5;
/** A repair by body alone needs this many lines: one line repeats too often (the reference's MIN_BODY). */
export const MIN_BODY = 2;

/** A unit as it was before the change. */
export interface Stored {
  path: string;
  name: string;
  short: string;
  body: string[];
  nth?: Nth;
  /** Where its parent went in this change, when the parent continued (path and qualified name). */
  parentAt?: { path: string; name: string };
}

export interface Found {
  path: string;
  unit: Unit;
}

export type Answer =
  | { status: "unit"; found: Found; how: "in_place" | "repair"; why: string }
  | { status: "ambiguous"; found: Found[]; why: string }
  | { status: "lost"; why: string };

export const key = (path: string, name: string) => `${path}\u0000${name}`;

/** The share of the stored body's lines found in the unit's body. */
export function share(body: string[], unit: Unit): number {
  if (!body.length) return 0;
  const lines = new Set(unit.body);
  return body.filter((l) => lines.has(l)).length / body.length;
}

/** Every stored line, in order, in the unit's body. */
function holds(body: string[], unit: Unit): boolean {
  let at = 0;
  for (const line of body) {
    while (at < unit.body.length && unit.body[at] !== line) at++;
    if (at >= unit.body.length) return false;
    at++;
  }
  return true;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * Among the units with its name in its place now, for a unit stored beside same-named units (the reference's
 * `_in_place`, steps 0, a, d, b, c, e in that order).
 */
function inPlace(stored: Stored, here: Unit[]): { units: Unit[]; ambiguous: boolean; step: string } {
  const { body } = stored;
  const nth = stored.nth as Nth;
  const twin = nth.siblings.some((s) => same(s, body));
  const exact = here.filter((u) => same(u.body, body));
  if (exact.length === 1 && !twin) return { units: exact, ambiguous: false, step: "0" };
  const maybeSibling = here.map((u) => nth.siblings.some((s) => holds(s, u) || share(s, u) > MOST));
  const holders = here.filter((u) => holds(body, u));
  if (holders.length === 1 && !maybeSibling[here.indexOf(holders[0] as Unit)]) return { units: holders, ambiguous: false, step: "a" };
  const ordinal = here.length === nth.n && !twin;
  if ((holders.length > 1 || (twin && holders.length)) && !ordinal) return { units: holders, ambiguous: true, step: "a" };
  if (body.length < MIN_BODY) return { units: here, ambiguous: true, step: "d" };
  if (ordinal) return { units: [here[nth.i - 1] as Unit], ambiguous: false, step: "b" };
  const shares = here.map((u) => share(body, u));
  for (let i = 0; i < here.length; i++) {
    const s = shares[i] as number;
    if (!maybeSibling[i] && s > MOST && shares.every((o, j) => j === i || s > o)) return { units: [here[i] as Unit], ambiguous: false, step: "c" };
  }
  return { units: [], ambiguous: false, step: "e" };
}

const STEP_WHY: Record<string, string> = {
  "0": "the only one with the stored body exactly",
  a: "the only one holding the stored body that can't be one of the others",
  b: "the same place among them, and as many of them as before",
  c: "keeps more than half of the stored body, and more than any other",
};

/**
 * The rule. `known` holds every (path, name) that existed before the change in the files it changed; units after the
 * change whose (path, name) isn't in it are new. `replaced(path)` says whether the file at the path had its old
 * content moved whole to another path while new content took its place (the owner's D1).
 */
export function resolve(stored: Stored, known: Set<string>, after: Map<string, Unit[]>, replaced: (path: string) => boolean): Answer {
  const { body } = stored;
  const fresh: Found[] = [];
  for (const [path, units] of after) for (const unit of units) if (!known.has(key(path, unit.name))) fresh.push({ path, unit });
  const repairs = fresh.filter(({ unit }) => (body.length >= MIN_BODY && same(unit.body, body)) || (unit.short === stored.short && share(body, unit) >= REPAIR));

  // In place: under the parent's new place when the parent continued, else at the stored path and name.
  const places: { path: string; name: string }[] = [];
  if (stored.parentAt) places.push({ path: stored.parentAt.path, name: `${stored.parentAt.name}.${stored.short}` });
  places.push({ path: stored.path, name: stored.name });
  let cont: Found[] = [];
  for (const place of places) {
    cont = (after.get(place.path) ?? []).filter((u) => u.name === place.name).map((unit) => ({ path: place.path, unit }));
    if (cont.length) break;
  }
  let how: "in_place" | "repair" = "in_place";
  let step: string | null = null;
  let moved = false;
  if (cont.length && stored.nth) {
    const got = inPlace(stored, cont.map((c) => c.unit));
    const path = (cont[0] as Found).path;
    if (got.ambiguous) {
      return {
        status: "ambiguous",
        found: got.units.map((unit) => ({ path, unit })),
        why:
          got.step === "a"
            ? "more than one unit with its name holds its body: a copy, and no rule says which keeps the id"
            : "its body is under 2 lines, too small to tell the units with its name apart",
      };
    }
    cont = got.units.map((unit) => ({ path, unit }));
    step = got.step;
  }
  if (cont.length === 1 && repairs.length && replaced(stored.path)) {
    cont = repairs;
    how = "repair";
    moved = true;
  }
  if (!cont.length) {
    cont = repairs;
    how = "repair";
  }
  if (cont.length > 1) {
    return { status: "ambiguous", found: cont, why: `more than one unit continues it (${how === "repair" ? "each has its body, or its name and most of it" : "same place and name"}): a copy, and no rule says which keeps the id` };
  }
  if (cont.length === 1) {
    const found = cont[0] as Found;
    const keep = share(body, found.unit);
    let parts = fresh.filter((f) => f.unit !== found.unit && share(body, f.unit) >= NEW_SPLIT);
    const d2 = how === "in_place" && keep > MOST && parts.every((p) => share(body, p.unit) < keep);
    if (d2) parts = [];
    if (keep < KEEP_SPLIT && parts.length) {
      return {
        status: "ambiguous",
        found: [found, ...parts],
        why: `a split: ${found.path} ${found.unit.name} keeps ${Math.round(keep * 100)}% of its body and new code holds the rest; no rule says which part keeps the id`,
      };
    }
    let why: string;
    if (moved) why = "its file's old content moved here whole while new code took its path (the owner's D1): the old code keeps the id";
    else if (how === "repair") why = "it was gone from its place; this new unit has its body, or its name and most of its body";
    else why = `same place and name${step ? ` among units with the same name (${STEP_WHY[step]})` : ""}`;
    return { status: "unit", found, how, why };
  }
  const pieces = fresh.filter((f) => f.path === stored.path && share(body, f.unit) > 0);
  if (pieces.length >= 2) {
    return { status: "ambiguous", found: pieces, why: "a split: no unit kept its name or its body, and its lines are spread over new units in its file" };
  }
  return { status: "lost", why: "no unit has its name in its place, its body, or its name with most of its body" };
}

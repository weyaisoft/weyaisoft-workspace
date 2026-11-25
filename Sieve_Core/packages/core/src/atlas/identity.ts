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
 *
 * Two rules added in Sieve (2026-11-23, the audit's faults L12 and L19; group 9 of docs/reference-faults.md):
 * - Place and name alone don't continue a unit. A unit found at its place under its name continues it only when it
 *   keeps more than half of the stored body, or has the same first line apart from the name (a rewrite under the same
 *   signature: said "rewritten"), or keeps at least NEW_SPLIT of the body ("rewritten, not confirmed"). Otherwise it is
 *   unrelated code that took the name and place (L12, the reference's probe NR): the stored unit is looked for
 *   elsewhere, as when nothing has its name, and the new code gets its own id.
 * - A rename in place: when nothing has its name in its place and no new unit elsewhere has its body, a new unit in
 *   the same file of the same kind whose body is the stored body lightly edited (every stored line, in order, there
 *   as it was or with at most a quarter of its characters changed, and the stored lines most of the new body) continues
 *   it (L19: `changed_pixels` renamed to `is_change`). A replacement reusing most lines but changing others
 *   outright (L2) is not one.
 */
import type { Nth, Unit } from "./units.js";

/** Thresholds of the rule, from the reference (experiment 22's arm C, and the owner's D2 "most" = more than half). */
export const KEEP_SPLIT = 0.8;
export const NEW_SPLIT = 0.3;
export const REPAIR = 0.6;
export const MOST = 0.5;
/** A repair by body alone needs this many lines: one line repeats too often (the reference's MIN_BODY). */
export const MIN_BODY = 2;
/**
 * A light edit of a line keeps at least this share of its characters (1 - edit distance / the longer line's length).
 * Sieve's own threshold for the rename in place, checked by the labelled cases (`sieve atlas eval`): "return scaled - 1"
 * to "return scaled - 2" is 0.94; this repository's real rename of untiedHere to carriedHere (commit 757ec91b7b) took
 * 24 of 122 characters out of a line, 0.80; the replacement of L2, "return d" to "return None", is 0.64.
 */
export const LIGHT = 0.75;

/** A unit as it was before the change. */
export interface Stored {
  path: string;
  name: string;
  short: string;
  /** Its kind and header (units.ts); absent when unknown. */
  kind?: string;
  head?: string;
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
  | { status: "unit"; found: Found; how: "in_place" | "repair" | "renamed"; why: string }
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

/** The share of the longer line's characters an edit kept: 1 - edit distance / the longer length. */
export function likeness(a: string, b: string): number {
  if (a === b) return 1;
  const longer = Math.max(a.length, b.length);
  if (!longer) return 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return 1 - (prev[b.length] as number) / longer;
}

/**
 * The stored body lightly edited in the unit: every stored line, in order, in the unit's body as it was or as a light
 * edit (LIGHT), and the stored lines more than half of the unit's body. Null when it isn't; else how many were exact.
 */
export function lightlyEdited(body: string[], unit: Unit): { exact: number } | null {
  if (body.length < MIN_BODY || body.length * 2 <= unit.body.length) return null;
  let at = 0;
  let exact = 0;
  for (const line of body) {
    while (at < unit.body.length && unit.body[at] !== line && likeness(unit.body[at] as string, line) < LIGHT) at++;
    if (at >= unit.body.length) return null;
    if (unit.body[at] === line) exact++;
    at++;
  }
  return { exact };
}

/** A header without the unit's name, spaces evened: the signature a rewrite keeps. */
function signature(head: string | undefined, short: string): string | null {
  if (head === undefined) return null;
  const escaped = short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return head.replace(new RegExp(`(^|[^\\w$])${escaped}(?![\\w$])`), "$1").replace(/\s+/g, " ").trim();
}

/**
 * What ties a unit found at the stored unit's place under its name to it, beyond the place and name: a reason in
 * words, or null when nothing does (unrelated code took the name).
 */
function evidence(stored: Stored, unit: Unit): { why: string } | null {
  const keep = share(stored.body, unit);
  if (keep > MOST) return { why: "" };
  const before = signature(stored.head, stored.short);
  const after = signature(unit.head, unit.short);
  if (before !== null && before === after) return { why: `rewritten under the same first line: it keeps ${Math.round(keep * 100)}% of its body` };
  if (stored.body.length >= MIN_BODY && keep >= NEW_SPLIT) return { why: `rewritten, not confirmed: its first line changed and it keeps only ${Math.round(keep * 100)}% of its body` };
  if (stored.body.length < MIN_BODY && unit.body.length < MIN_BODY) return { why: "too small to compare (its body is under 2 lines), so not confirmed" };
  if (before === null || after === null) return { why: `not confirmed: it keeps only ${Math.round(keep * 100)}% of its body` };
  return null;
}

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
/**
 * Per step (one `after` map and its `known` set), worked out once for all the units the step resolves: the new units,
 * and each file's units by name. Measured on django, 1,000 commits: without it every unit rescanned its whole file.
 */
const perStep = new WeakMap<Map<string, Unit[]>, { known: Set<string>; fresh: Found[]; byName: Map<string, Map<string, Unit[]>> }>();

function stepOf(after: Map<string, Unit[]>, known: Set<string>): { fresh: Found[]; byName: Map<string, Map<string, Unit[]>> } {
  const seen = perStep.get(after);
  if (seen && seen.known === known) return seen;
  const fresh: Found[] = [];
  const byName = new Map<string, Map<string, Unit[]>>();
  for (const [path, units] of after) {
    const names = new Map<string, Unit[]>();
    for (const unit of units) {
      if (!known.has(key(path, unit.name))) fresh.push({ path, unit });
      const same = names.get(unit.name);
      if (same) same.push(unit);
      else names.set(unit.name, [unit]);
    }
    byName.set(path, names);
  }
  const got = { known, fresh, byName };
  perStep.set(after, got);
  return got;
}

export function resolve(stored: Stored, known: Set<string>, after: Map<string, Unit[]>, replaced: (path: string) => boolean): Answer {
  const { body } = stored;
  const { fresh, byName } = stepOf(after, known);
  const repairs = fresh.filter(({ unit }) => (body.length >= MIN_BODY && same(unit.body, body)) || (unit.short === stored.short && share(body, unit) >= REPAIR));

  // In place: under the parent's new place when the parent continued, else at the stored path and name.
  const places: { path: string; name: string }[] = [];
  if (stored.parentAt) places.push({ path: stored.parentAt.path, name: `${stored.parentAt.name}.${stored.short}` });
  places.push({ path: stored.path, name: stored.name });
  let cont: Found[] = [];
  for (const place of places) {
    cont = (byName.get(place.path)?.get(place.name) ?? []).map((unit) => ({ path: place.path, unit }));
    if (cont.length) break;
  }
  let how: "in_place" | "repair" | "renamed" = "in_place";
  let step: string | null = null;
  let moved = false;
  let rewritten = "";
  let unrelated: Found | null = null;
  // Place and name alone don't continue it: a lone unit there must keep its body or signature (L12).
  if (cont.length === 1 && !stored.nth) {
    const tie = evidence(stored, (cont[0] as Found).unit);
    if (tie) rewritten = tie.why;
    else {
      unrelated = cont[0] as Found;
      cont = [];
    }
  }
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
  let renamedExact = 0;
  if (!cont.length) {
    // A rename in place (L19): a new unit in its file, of its kind, holding its body lightly edited.
    const renamed = fresh
      .filter((f) => f.path === stored.path && (!stored.kind || f.unit.kind === stored.kind))
      .map((f) => ({ f, got: lightlyEdited(body, f.unit) }))
      .filter((r) => r.got);
    cont = renamed.map((r) => r.f);
    renamedExact = renamed[0]?.got?.exact ?? 0;
    how = "renamed";
  }
  if (cont.length > 1) {
    const each = how === "repair" ? "each has its body, or its name and most of it" : how === "renamed" ? "each is a new unit in its file holding its body lightly edited" : "same place and name";
    return { status: "ambiguous", found: cont, why: `more than one unit continues it (${each}): a copy, and no rule says which keeps the id` };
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
    else if (how === "renamed") why = `renamed in place: nothing has its name in its file now, and this new unit there has its body lightly edited (${renamedExact} of ${body.length} lines as they were)`;
    else why = `same place and name${step ? ` among units with the same name (${STEP_WHY[step]})` : ""}${rewritten ? `; ${rewritten}` : ""}`;
    return { status: "unit", found, how, why };
  }
  const pieces = fresh.filter((f) => f.path === stored.path && share(body, f.unit) > 0);
  if (pieces.length >= 2) {
    return { status: "ambiguous", found: pieces, why: "a split: no unit kept its name or its body, and its lines are spread over new units in its file" };
  }
  if (unrelated) {
    const keep = Math.round(share(body, unrelated.unit) * 100);
    return {
      status: "lost",
      why: `unrelated code took its name and place (${unrelated.unit.kind} ${unrelated.unit.name} keeps ${keep}% of its body and its first line changed), and no unit elsewhere has its body`,
    };
  }
  return { status: "lost", why: "no unit has its name in its place, its body, or its name with most of its body" };
}

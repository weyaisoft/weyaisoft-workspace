/**
 * Region identity (docs/design/visual-atlas.md §2), in the spirit of SemAtlas's identity rule (src/atlas/identity.ts):
 * which region of a later capture of the same screen and viewport continues each region of an earlier one, and the
 * lasting ids (`vr-<8 hex>`) kept across captures in a schema-checked identity map in the visual store.
 *
 * The rule. A region continues when the structure says so, checked against position and look:
 * - signals of the structure: a test id or element id; role and accessible name; the region's own text; the words it
 *   and everything inside it show; its place in the tree (the same path, the same last step); its tag; and, from a
 *   first matching, whether its parent continued as the other's parent and how many of the regions inside it went
 *   inside the other;
 * - checks: its box's position and size, and its look (a small grey grid and mean colour of its crop of the picture).
 * Every pair gets a score from the signals that agree (WEIGHTS); the pairs are taken best first, one to one. A region
 * whose best candidates score the same is AMBIGUOUS (a copy appeared, a split): nothing is picked between them. As many
 * identical copies continuing as before are paired in order, and the record says so (V4: otherwise an unchanged screen
 * reported its list markers gone and appeared on every capture). One whose best
 * score is under the bar (MIN) is GONE. Every answer says which signals agreed, in words. Nothing is lost silently: a
 * gone or ambiguous id stays in the map with the capture it went at.
 *
 * The weights and the bar are settled by V1 on labelled cases from Sieve's own app, not chosen in advance
 * (test/fixtures/visual-cases.json, `sieve visual eval`; the numbers are in docs/design/visual-atlas.md §9).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Rgba } from "./png.js";
import type { Region } from "./regions.js";

/** A region as the rule sees it. */
export interface Sig {
  /** Its place in the tree, with `#n` for the browser's repeated entries at one place (a marker reported twice). */
  key: string;
  path: string;
  parent: string | null;
  /** The last step of its path ("li[3]"). */
  seg: string;
  tag: string;
  role?: string;
  name?: string;
  testid?: string;
  elid?: string;
  text?: string;
  box: [number, number, number, number];
  /** The words it and the regions inside it show (lower case). */
  words: string[];
  /**
   * For a region with no text of its own (a row, a card, a list item): the first text inside it, which names it in
   * the way a person reads it (a row's first cell, a card's title).
   */
  label?: string;
  /** Its look, from the picture (lookOf); absent without one. */
  look?: string;
}

export interface Params {
  weights: { id: number; rn: number; text: number; label: number; words: number; path: number; seg: number; tag: number; pos: number; size: number; look: number; parent: number; kids: number };
  /** A centre this many CSS pixels away or nearer is "near". */
  pos: number;
  /** Width and height each within this ratio are "the same size". */
  size: number;
  /** Looks at least this alike are "the same look" (1 is identical). */
  look: number;
  /** The least score that continues a region. */
  min: number;
  /** Rounds of matching that use the parent and inside signals of the round before. */
  rounds: number;
}

/**
 * Settled by V1 (docs/design/visual-atlas.md §9, "Result (2026-11-26)"): a first guess written before any scoring
 * (parent 3, the rest as here) scored 234 of the 238 tuning labels; a search over the weights of words, parent, what
 * it holds, text, place in the tree and the bar, on the tuning cases only, reached 236 with 83 settings, and the one
 * nearest the first guess was kept (a tie-break fixed before the held-out cases were scored): 121 of 129 held out.
 * The made-up case of a list item put in front of others (test/visual-identity.test.ts, written before any scoring)
 * still failed: a row was taken for the row now at its old place. The first text inside a row or card names it as a
 * person reads it, so that became a signal (label); the tuning cases score the same for every label weight from 0 to
 * 5, and 2 is the least that follows the made-up case. Held out after that change: 126 of 129 (no longer blind: the
 * held-out misses had been seen).
 */
export const PARAMS: Params = {
  weights: { id: 6, rn: 2, text: 2, label: 2, words: 3, path: 1, seg: 1, tag: 1, pos: 1, size: 1, look: 1, parent: 2, kids: 4 },
  pos: 48,
  size: 1.5,
  look: 0.9,
  min: 4,
  rounds: 2,
};

export type Match =
  | { from: string; status: "region"; to: string; score: number; how: string }
  | { from: string; status: "ambiguous"; candidates: string[]; score: number; how: string }
  | { from: string; status: "gone"; why: string };

/** Region keys: the path, with `#n` on the n-th region at the same path (n from 2). */
export function keysOf(regions: Pick<Region, "path">[]): string[] {
  const seen = new Map<string, number>();
  return regions.map((r) => {
    const n = (seen.get(r.path) ?? 0) + 1;
    seen.set(r.path, n);
    return n === 1 ? r.path : `${r.path}#${n}`;
  });
}

const tokens = (s: string | undefined): string[] => (s ? (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) : []);

/** A region's look: the crop's mean colour and a 4×4 grid of grey levels, as hex; null when the box is off the picture. */
export function lookOf(img: Rgba, box: [number, number, number, number]): string | null {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(img.width, Math.ceil(box[0] + box[2]));
  const y1 = Math.min(img.height, Math.ceil(box[1] + box[3]));
  if (x1 <= x0 || y1 <= y0) return null;
  const grid = new Float64Array(16);
  const count = new Float64Array(16);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  // Every pixel for small crops; a stride for big ones (a whole page is 1.3 million pixels).
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 40000)));
  for (let y = y0; y < y1; y += step) {
    const gy = Math.min(3, Math.floor(((y - y0) * 4) / (y1 - y0)));
    for (let x = x0; x < x1; x += step) {
      const i = (y * img.width + x) * 4;
      const pr = img.data[i]!;
      const pg = img.data[i + 1]!;
      const pb = img.data[i + 2]!;
      r += pr;
      g += pg;
      b += pb;
      n++;
      const gx = Math.min(3, Math.floor(((x - x0) * 4) / (x1 - x0)));
      grid[gy * 4 + gx]! += 0.299 * pr + 0.587 * pg + 0.114 * pb;
      count[gy * 4 + gx]!++;
    }
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  let out = hex(r / n) + hex(g / n) + hex(b / n);
  for (let k = 0; k < 16; k++) out += hex(count[k] ? grid[k]! / count[k]! : 0);
  return out;
}

/** How alike two looks are: 1 - the mean difference of their 19 values / 255. */
export function lookLikeness(a: string, b: string): number {
  if (a.length !== b.length) return 0;
  let d = 0;
  for (let i = 0; i < a.length; i += 2) d += Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16));
  return 1 - d / ((a.length / 2) * 255);
}

/** The regions as the rule sees them; `img` gives each its look (or `looks`, already read, by index). */
export function signatures(regions: Region[], img: Rgba | null, looks?: (string | null | undefined)[]): Sig[] {
  const keys = keysOf(regions);
  const byPath = new Map<string, number>();
  regions.forEach((r, i) => {
    if (!byPath.has(r.path)) byPath.set(r.path, i);
  });
  const kids: number[][] = regions.map(() => []);
  const parentOf = regions.map((r) => {
    const at = r.path.lastIndexOf("/");
    if (at < 0) return -1;
    const p = byPath.get(r.path.slice(0, at));
    return p === undefined ? -1 : p;
  });
  parentOf.forEach((p, i) => p >= 0 && kids[p]!.push(i));
  const words: (Set<string> | undefined)[] = [];
  const wordsOf = (i: number): Set<string> => {
    const known = words[i];
    if (known) return known;
    const own = new Set(tokens(regions[i]!.text));
    words[i] = own;
    for (const k of kids[i]!) for (const w of wordsOf(k)) own.add(w);
    return own;
  };
  const labelOf = (i: number): string | undefined => {
    for (const k of kids[i]!) {
      const t = regions[k]!.masked ? undefined : regions[k]!.text || labelOf(k);
      if (t) return t;
    }
    return undefined;
  };
  return regions.map((r, i) => {
    const s: Sig = { key: keys[i]!, path: r.path, parent: parentOf[i]! >= 0 ? keys[parentOf[i]!]! : null, seg: r.path.slice(r.path.lastIndexOf("/") + 1), tag: r.tag, box: r.box, words: [...wordsOf(i)] };
    if (!r.text) {
      const first = labelOf(i);
      if (first) s.label = first;
    }
    if (r.role) s.role = r.role;
    if (r.name && !r.masked) s.name = r.name;
    if (r.testid) s.testid = r.testid;
    if (r.elid) s.elid = r.elid;
    if (r.text && !r.masked) s.text = r.text;
    const look = looks ? looks[i] : img ? lookOf(img, r.box) : null;
    if (look) s.look = look;
    return s;
  });
}

const SAY: Record<keyof Params["weights"], string> = {
  id: "test id or element id",
  rn: "role and name",
  text: "text",
  words: "words",
  label: "first text inside it",
  path: "place in the tree",
  seg: "place among its siblings",
  tag: "tag",
  pos: "position",
  size: "size",
  look: "look",
  parent: "parent",
  kids: "what it holds",
};

/** The signals of one pair that agree, each with its weight (words and kids in part). */
function agree(a: Sig, b: Sig, p: Params, wordShare: number): [keyof Params["weights"], number][] {
  const w = p.weights;
  const out: [keyof Params["weights"], number][] = [];
  if ((a.testid && a.testid === b.testid) || (a.elid && a.elid === b.elid)) out.push(["id", w.id]);
  if (a.role && a.name && a.role === b.role && a.name === b.name) out.push(["rn", w.rn]);
  if (a.text && a.text === b.text) out.push(["text", w.text]);
  if (wordShare > 0) out.push(["words", w.words * wordShare]);
  if (a.label && a.label === b.label) out.push(["label", w.label]);
  // The path, not the key: which of the browser's repeated entries at one place a region is says nothing.
  if (a.path === b.path) out.push(["path", w.path]);
  if (a.seg === b.seg) out.push(["seg", w.seg]);
  if (a.tag === b.tag) out.push(["tag", w.tag]);
  const dx = a.box[0] + a.box[2] / 2 - (b.box[0] + b.box[2] / 2);
  const dy = a.box[1] + a.box[3] / 2 - (b.box[1] + b.box[3] / 2);
  if (Math.hypot(dx, dy) <= p.pos) out.push(["pos", w.pos]);
  const ratio = (x: number, y: number) => Math.max(x, y) / Math.max(1e-9, Math.min(x, y));
  if (ratio(a.box[2], b.box[2]) <= p.size && ratio(a.box[3], b.box[3]) <= p.size) out.push(["size", w.size]);
  if (a.look && b.look && lookLikeness(a.look, b.look) >= p.look) out.push(["look", w.look]);
  return out;
}

const jaccard = (a: Set<string>, b: string[]): number => {
  if (!a.size || !b.length) return 0;
  let both = 0;
  for (const x of b) if (a.has(x)) both++;
  return both / (a.size + b.length - both);
};

/**
 * Matches the regions of an earlier capture (`before`) to a later one's (`after`). `fresh` lists the later regions
 * nothing continues into (new regions).
 */
export function matchRegions(before: Sig[], after: Sig[], p: Params = PARAMS): { matches: Match[]; fresh: string[] } {
  const n = before.length;
  const m = after.length;
  const local = new Float64Array(n * m);
  const why: [keyof Params["weights"], number][][] = new Array(n * m);
  const wordSets = before.map((a) => new Set(a.words));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const sigs = agree(before[i]!, after[j]!, p, jaccard(wordSets[i]!, after[j]!.words));
      why[i * m + j] = sigs;
      let s = 0;
      for (const [, v] of sigs) s += v;
      local[i * m + j] = s;
    }
  }
  const afterIndex = new Map(after.map((b, j) => [b.key, j]));
  const beforeIndex = new Map(before.map((a, i) => [a.key, i]));
  const afterParent = after.map((b) => (b.parent === null ? -1 : (afterIndex.get(b.parent) ?? -1)));
  const beforeParent = before.map((a) => (a.parent === null ? -1 : (beforeIndex.get(a.parent) ?? -1)));
  const beforePaths = before.map((a) => a.path);
  const afterPaths = after.map((b) => b.path);
  let assigned = assign(local, n, m, p.min, beforePaths, afterPaths);
  for (let round = 0; round < p.rounds; round++) {
    const score = Float64Array.from(local);
    const extra: [keyof Params["weights"], number][][] = new Array(n * m);
    // Parent: the after region's parent is what the before region's parent continued as.
    for (let i = 0; i < n; i++) {
      const pi = beforeParent[i]!;
      const pm = pi >= 0 ? assigned.to[pi]! : -1;
      if (pm < 0) continue;
      for (let j = 0; j < m; j++) {
        if (afterParent[j] === pm) {
          score[i * m + j] = score[i * m + j]! + p.weights.parent;
          (extra[i * m + j] ??= []).push(["parent", p.weights.parent]);
        }
      }
    }
    // What it holds: of the regions inside it that continued, the share that went inside the candidate (and of the
    // regions inside the candidate that something continues into, the share that came from inside it).
    const inside: number[][] = before.map(() => []);
    for (let i = 0; i < n; i++) for (let a = beforeParent[i]!; a >= 0; a = beforeParent[a]!) inside[a]!.push(i);
    const targets = new Int32Array(m);
    for (let i = 0; i < n; i++) {
      const j = assigned.to[i]!;
      if (j < 0) continue;
      for (let b = afterParent[j]!; b >= 0; b = afterParent[b]!) targets[b]!++;
    }
    for (let i = 0; i < n; i++) {
      const held = inside[i]!.filter((d) => assigned.to[d]! >= 0);
      if (!held.length) continue;
      const count = new Map<number, number>();
      for (const d of held) for (let b = afterParent[assigned.to[d]!]!; b >= 0; b = afterParent[b]!) count.set(b, (count.get(b) ?? 0) + 1);
      for (const [j, c] of count) {
        const share = c / Math.max(held.length, targets[j]!);
        score[i * m + j] = score[i * m + j]! + p.weights.kids * share;
        (extra[i * m + j] ??= []).push(["kids", p.weights.kids * share]);
      }
    }
    assigned = assign(score, n, m, p.min, beforePaths, afterPaths);
    if (round === p.rounds - 1) {
      local.set(score);
      for (let k = 0; k < n * m; k++) if (extra[k]) why[k] = [...why[k]!, ...extra[k]!];
    }
  }
  const say = (k: number) =>
    why[k]!.filter(([, v]) => v > 0)
      .sort((x, y) => y[1] - x[1])
      .map(([s]) => SAY[s])
      .join(", ");
  const matches: Match[] = before.map((a, i) => {
    const j = assigned.to[i]!;
    if (j >= 0) return { from: a.key, status: "region", to: after[j]!.key, score: round2(local[i * m + j]!), how: say(i * m + j) + (assigned.ordered.has(i) ? "; one of identical copies, paired in order" : "") };
    const tied = assigned.tied.get(i);
    if (tied) return { from: a.key, status: "ambiguous", candidates: tied.map((t) => after[t]!.key), score: round2(local[i * m + tied[0]!]!), how: say(i * m + tied[0]!) };
    return { from: a.key, status: "gone", why: "nothing in the later capture agrees with it enough" };
  });
  const taken = new Set<number>(assigned.to.filter((j) => j >= 0));
  for (const t of assigned.tied.values()) for (const j of t) taken.add(j);
  return { matches, fresh: after.filter((_, j) => !taken.has(j)).map((b) => b.key) };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * One to one, best pairs first. A before region whose best free candidates tie is ambiguous between them, and they are
 * held for it (nothing else takes them).
 */
function assign(score: Float64Array, n: number, m: number, min: number, beforePaths: string[], afterPaths: string[]): { to: Int32Array; tied: Map<number, number[]>; ordered: Set<number> } {
  const to = new Int32Array(n).fill(-1);
  const tied = new Map<number, number[]>();
  const ordered = new Set<number>();
  const used = new Uint8Array(m);
  const done = new Uint8Array(n);
  const pairs: number[] = [];
  for (let k = 0; k < n * m; k++) if (score[k]! >= min) pairs.push(k);
  pairs.sort((x, y) => score[y]! - score[x]! || x - y);
  const EPS = 1e-9;
  for (const k of pairs) {
    const i = Math.floor(k / m);
    const j = k % m;
    if (done[i] || used[j]) continue;
    const s = score[k]!;
    const ties: number[] = [];
    for (let jj = 0; jj < m; jj++) if (!used[jj] && Math.abs(score[i * m + jj]! - s) <= EPS) ties.push(jj);
    // Copies on the earlier side: another unplaced region scoring the same on this candidate, and on no better one.
    let copies = false;
    for (let ii = 0; ii < n && !copies; ii++) {
      if (ii === i || done[ii] || Math.abs(score[ii * m + j]! - s) > EPS) continue;
      let best = 0;
      for (let jj = 0; jj < m; jj++) if (!used[jj] && score[ii * m + jj]! > best) best = score[ii * m + jj]!;
      if (best <= s + EPS) copies = true;
    }
    done[i] = 1;
    if (ties.length > 1 || copies) {
      const held = ties.length > 1 ? ties : [j];
      // Its copies on the earlier side: scoring the same on every held candidate.
      const group = [i];
      for (let ii = 0; ii < n; ii++) if (!done[ii] && held.every((jj) => Math.abs(score[ii * m + jj]! - s) <= EPS)) group.push(ii);
      for (const g of group) done[g] = 1;
      for (const jj of held) used[jj] = 1;
      // Only the browser's repeated entries at one place (one path, `#n`) are copies to pair: equal-looking regions in
      // different places (the "0" of several table rows) stay ambiguous (V1's held-out cases: pairing those took a
      // row below the shot for a health tile).
      const onePlace = (list: number[], paths: string[]) => list.every((x) => paths[x] === paths[list[0]!]);
      if (group.length === held.length && onePlace(group, beforePaths) && onePlace(held, afterPaths)) {
        // As many identical copies as before (the browser's two entries for one list marker, found by V4 on Sieve's
        // app: calling them ambiguous made every capture of an unchanged screen report regions gone and appeared):
        // none can be told from another, so pairing them in order loses nothing; the record says so.
        group.sort((x, y) => x - y);
        held.sort((x, y) => x - y);
        group.forEach((g, t) => {
          to[g] = held[t]!;
          ordered.add(g);
        });
      } else for (const g of group) tied.set(g, held);
      continue;
    }
    to[i] = j;
    used[j] = 1;
  }
  return { to, tied, ordered };
}

// ------------------------------------------------------------------------------------------ the identity map

export const IDENTITY_SCHEMA = "sieve-visual-identity/1";

export interface IdEntry {
  status: "region" | "gone" | "ambiguous";
  /** The capture it was first given in, and the last it was seen in. */
  first: string;
  last: string;
  gone_at?: string;
  /** For an ambiguous id: the ids of the regions it may have become, and the capture. */
  candidates?: string[];
  ambiguous_at?: string;
}

export interface IdentityMap {
  schema: string;
  screen: string;
  viewport: string;
  ids: Record<string, IdEntry>;
  /** Each capture assigned, in order: its regions' ids by key, and how each continued id was matched. */
  captures: { id: string; regions: Record<string, string>; how: Record<string, string> }[];
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, "_");
export const identityFile = (root: string, screen: string, viewport: string) => join(root, "visual", "identity", `${safe(screen)}@${safe(viewport)}.json`);

/** What is wrong with an identity map, by its schema; none when it is well formed. */
export function identityProblems(v: unknown): string[] {
  const x = v as Partial<IdentityMap> | null;
  if (!x || typeof x !== "object") return ["not an object"];
  const p: string[] = [];
  if (x.schema !== IDENTITY_SCHEMA) p.push(`schema is ${String(x.schema)}, expected ${IDENTITY_SCHEMA}`);
  if (typeof x.screen !== "string" || typeof x.viewport !== "string") p.push("screen or viewport missing");
  if (!x.ids || typeof x.ids !== "object") p.push("ids missing");
  else
    for (const [id, e] of Object.entries(x.ids)) {
      if (!/^vr-[0-9a-f]{8}$/.test(id)) p.push(`id ${id} isn't vr-<8 hex>`);
      if (!e || !["region", "gone", "ambiguous"].includes(e.status)) p.push(`${id}: status is ${String(e?.status)}`);
      if (!e || typeof e.first !== "string" || typeof e.last !== "string") p.push(`${id}: first or last missing`);
    }
  if (!Array.isArray(x.captures)) p.push("captures missing");
  else for (const c of x.captures) if (!c || typeof c.id !== "string" || !c.regions || typeof c.regions !== "object" || !c.how) p.push(`a capture record is malformed`);
  return p;
}

/** The identity map of one screen at one viewport (an empty one when none is kept); throws when it fails its schema. */
export function readIdentity(root: string, screen: string, viewport: string): IdentityMap {
  const file = identityFile(root, screen, viewport);
  if (!existsSync(file)) return { schema: IDENTITY_SCHEMA, screen, viewport, ids: {}, captures: [] };
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} isn't JSON: ${(error as Error).message}`);
  }
  const problems = identityProblems(value);
  if (problems.length) throw new Error(`${file} fails its schema (${IDENTITY_SCHEMA}): ${problems.join("; ")}`);
  return value as IdentityMap;
}

function writeIdentity(root: string, map: IdentityMap): void {
  const problems = identityProblems(map);
  if (problems.length) throw new Error(`identity map not written: ${problems.join("; ")}`);
  const file = identityFile(root, map.screen, map.viewport);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(map));
  renameSync(tmp, file);
}

export interface CaptureRegions {
  id: string;
  regions: Region[];
  /** The capture's picture, read when needed (null when its bytes are gone). */
  image: (() => Rgba | null) | null;
}

/**
 * Gives lasting ids to the regions of each capture of one screen and viewport, in the order given (oldest first), each
 * matched against the capture assigned before it. A capture already in the map keeps its ids. Returns every listed
 * capture's ids by region key.
 */
export function assignIds(root: string, screen: string, viewport: string, caps: CaptureRegions[], p: Params = PARAMS): Record<string, Record<string, string>> {
  const map = readIdentity(root, screen, viewport);
  const known = new Set(map.captures.map((c) => c.id));
  const byId = new Map(caps.map((c) => [c.id, c]));
  const sigCache = new Map<string, Sig[]>();
  const sigsOf = (c: CaptureRegions) => {
    let s = sigCache.get(c.id);
    if (!s) {
      s = signatures(c.regions, c.image ? c.image() : null);
      sigCache.set(c.id, s);
    }
    return s;
  };
  const newId = (capture: string, key: string) => {
    for (let salt = 0; ; salt++) {
      const id = `vr-${createHash("sha1").update(`${screen}\0${viewport}\0${capture}\0${key}\0${salt}`).digest("hex").slice(0, 8)}`;
      if (!map.ids[id]) return id;
    }
  };
  let changed = false;
  for (const cap of caps) {
    if (known.has(cap.id)) continue;
    const prevRecord = map.captures[map.captures.length - 1];
    const prev = prevRecord ? byId.get(prevRecord.id) : undefined;
    const record = { id: cap.id, regions: {} as Record<string, string>, how: {} as Record<string, string> };
    const sigs = sigsOf(cap);
    if (prevRecord && prev) {
      const { matches } = matchRegions(sigsOf(prev), sigs, p);
      const held = new Map<string, string[]>();
      for (const mt of matches) {
        const id = prevRecord.regions[mt.from];
        if (!id) continue;
        const e = map.ids[id]!;
        if (mt.status === "region") {
          record.regions[mt.to] = id;
          record.how[id] = mt.how;
          e.status = "region";
          e.last = cap.id;
        } else if (mt.status === "ambiguous") held.set(id, mt.candidates);
        else {
          e.status = "gone";
          e.gone_at = cap.id;
        }
      }
      // Regions that come back (found by V4: a change pushed rows below the shot, and undoing it brought them back):
      // ids gone at an earlier capture, newest first, matched against what nothing here continues.
      const heldKeys = new Set([...held.values()].flat());
      const lastOf = new Map<string, string[]>();
      for (const [id, e] of Object.entries(map.ids)) if (e.status === "gone" && e.gone_at !== cap.id && byId.has(e.last)) lastOf.set(e.last, [...(lastOf.get(e.last) ?? []), id]);
      for (const lc of map.captures.map((c) => c.id).reverse()) {
        const goneIds = lastOf.get(lc);
        if (!goneIds) continue;
        const rest = sigs.filter((s) => !record.regions[s.key] && !heldKeys.has(s.key));
        if (!rest.length) break;
        const lrec = map.captures.find((c) => c.id === lc)!;
        const wanted = new Set(goneIds);
        const idByKey = new Map(Object.entries(lrec.regions).filter(([, id]) => wanted.has(id)));
        const earlier = sigsOf(byId.get(lc)!).filter((s) => idByKey.has(s.key));
        for (const mt of matchRegions(earlier, rest, p).matches) {
          if (mt.status !== "region") continue;
          const id = idByKey.get(mt.from)!;
          record.regions[mt.to] = id;
          record.how[id] = `came back (last seen in ${lc}): ${mt.how}`;
          const e = map.ids[id]!;
          e.status = "region";
          e.last = cap.id;
          delete e.gone_at;
        }
      }
      for (const s of sigs) if (!record.regions[s.key]) record.regions[s.key] = newId(cap.id, s.key);
      for (const [id, keys] of held) {
        const e = map.ids[id]!;
        e.status = "ambiguous";
        e.ambiguous_at = cap.id;
        e.candidates = keys.map((k) => record.regions[k]!);
      }
    } else if (prevRecord && !prev) {
      throw new Error(`the capture before ${cap.id} (${prevRecord.id}) isn't listed, so ${cap.id} can't be matched against it`);
    } else for (const s of sigs) record.regions[s.key] = newId(cap.id, s.key);
    for (const [key, id] of Object.entries(record.regions)) {
      if (!map.ids[id]) {
        map.ids[id] = { status: "region", first: cap.id, last: cap.id };
        void key;
      }
    }
    map.captures.push(record);
    known.add(cap.id);
    changed = true;
  }
  if (changed) writeIdentity(root, map);
  const out: Record<string, Record<string, string>> = {};
  for (const c of map.captures) if (byId.has(c.id)) out[c.id] = c.regions;
  return out;
}

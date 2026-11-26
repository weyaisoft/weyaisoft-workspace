/**
 * Origins beyond code (docs/design/visual-atlas.md §12; c-38842f78, part 6).
 *
 * - **Entry ids for structured data files**, a sibling identity rule to SemAtlas's, in this module (not in SemAtlas:
 *   whether SemAtlas gives data files sub-file units is the owner's choice): in a list of objects, an entry continues by
 *   its own id field (`id`, `key` or `name`, the first one more than half the list's entries have as text); any
 *   other entry by its key path, a name (`visual.clock`) or a place in a list (`viewports[1]`). A place in a list is
 *   checked against content: an entry whose content now sits at another place is followed there; one whose place holds
 *   content that is mostly new is another entry (gone, and a new one appeared). An entry of a list named by an id
 *   field whose id another entry shares (or that has none) is named by its place. Corrections (`visual/entry-corrections.jsonl`)
 *   apply first; the rule is scored on labelled cases kept with Sieve's tests (`test/fixtures/visual-entry-cases.json`).
 * - **Each capture's declared data**: the bytes of each file a screen declares (`visual.screens[].data`), read before
 *   the page loads, kept once by SHA-256 (`visual/data/blobs/`), and a record per capture naming them
 *   (`visual/data/<capture>.json`, schema `sieve-visual-data/1`), so two captures' sources can be diffed entry by entry
 *   and a reproduction can rebuild either state (attribute.ts).
 * - **Ties and attribution, kept apart.** A tie says a region may depend on an origin: *traced* (its element, or one
 *   holding it, carries a source location into that code, or a `data-sieve-entry` mark naming that entry) or *inferred*
 *   (its text matches the entry's). An attribution says how far a change is put down to an origin: *co-changed* (it
 *   changed between the captures), *dependency traced* (co-changed and traced), *causally demonstrated* (a reproduction
 *   showed it: attribute.ts). Always labelled; a change with no co-changed origin is *unexplained*; a source not
 *   observed in both captures can't be credited.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homeProject } from "../../checkout.js";
import { readChanges } from "../../parts/changes.js";
import { samePath } from "./paths.js";
import { dataPath, type Screen } from "./capture.js";
import type { Region } from "./regions.js";
import { visualDir, type Capture } from "./store.js";

// ------------------------------------------------------------------------------------------ entries

/** Fields that name an entry in a list of objects, tried in this order. */
export const ID_FIELDS = ["id", "key", "name"] as const;

/**
 * A place in a list whose content changed is still the same entry when its content is at least this alike (`alike`);
 * content that moved to another place in the list is followed there when at least MOVED_ALIKE alike. Settled on the
 * labelled cases (test/fixtures/visual-entry-cases.json, 54 labels in 12 cases, scored by `sieve visual eval`): every
 * label is met for a same-place value from 0.7 to 0.9 and a moved value from 0.7 to 0.8 (2026-11-26); the middle of
 * each is kept. Baselines on the same labels: the key path alone 46, equal content alone 21.
 */
export const SAME_PLACE_ALIKE = 0.8;
export const MOVED_ALIKE = 0.75;

export interface Entry {
  /** Its lasting key: `items[id=g-1]`, `visual.clock`, `viewports[1]`. */
  key: string;
  by: "id field" | "key path";
  /** The id field's value, for an entry named by one. */
  id?: string;
  /** Where it sits now (for an entry named by an id field, its place in the list). */
  path: string;
  /** SHA-256 of its canonical JSON, 16 hex. */
  hash: string;
  value: unknown;
}

const canonical = (v: unknown): string =>
  v === null || typeof v !== "object"
    ? JSON.stringify(v)
    : Array.isArray(v)
      ? `[${v.map(canonical).join(",")}]`
      : `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(",")}}`;
const hashOf = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex").slice(0, 16);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const step = (path: string, k: string) => (/^[A-Za-z_$][\w$-]*$/.test(k) ? (path ? `${path}.${k}` : k) : `${path}[${JSON.stringify(k)}]`);
const WHOLE = "(whole file)";

function walk(v: unknown, path: string, out: Entry[]): void {
  if (Array.isArray(v)) {
    if (v.length && v.every(isObject)) {
      // The first field more than half the entries have as a text value; each entry with a value no other shares is
      // named by it, the rest by their place (found on Sieve's own state, 2026-11-26: one id filed twice in a bucket
      // of 122 items had taken the id away from every one of them).
      const valueOf = (o: unknown, f: string) => (o as Record<string, unknown>)[f];
      const field = ID_FIELDS.find((f) => v.filter((o) => typeof valueOf(o, f) === "string" && valueOf(o, f) !== "").length * 2 > v.length);
      const count = new Map<unknown, number>();
      if (field) for (const o of v) count.set(valueOf(o, field), (count.get(valueOf(o, field)) ?? 0) + 1);
      v.forEach((o, i) => {
        const at = `${path}[${i}]`;
        const id = field ? valueOf(o, field) : undefined;
        if (field && typeof id === "string" && id !== "" && count.get(id) === 1) out.push({ key: `${path}[${field}=${id}]`, by: "id field", id, path: at, hash: hashOf(o), value: o });
        else out.push({ key: at, by: "key path", path: at, hash: hashOf(o), value: o });
      });
      return;
    }
    out.push({ key: path || WHOLE, by: "key path", path: path || WHOLE, hash: hashOf(v), value: v });
    return;
  }
  if (isObject(v) && Object.keys(v).length) {
    for (const [k, x] of Object.entries(v)) walk(x, step(path, k), out);
    return;
  }
  out.push({ key: path || WHOLE, by: "key path", path: path || WHOLE, hash: hashOf(v), value: v });
}

const JSONL = /\.(?:jsonl|ndjson)$/i;
const JSONF = /\.json$/i;

/** Whether a file is read as structured data (its entries), by its name. */
export const structured = (file: string) => JSONF.test(file) || JSONL.test(file);

/** A structured file's entries, or why it can't be read as one (then it is a whole-file origin). */
export function entriesOf(text: string, file: string): { entries: Entry[] } | { problem: string } {
  const out: Entry[] = [];
  if (JSONL.test(file)) {
    const lines: unknown[] = [];
    for (const [i, l] of text.split(/\r?\n/).entries()) {
      if (!l.trim()) continue;
      try {
        lines.push(JSON.parse(l));
      } catch {
        return { problem: `line ${i + 1} isn't JSON` };
      }
    }
    walk(lines, "", out);
    return { entries: out };
  }
  if (!JSONF.test(file)) return { problem: "not JSON or JSON lines (only those are read entry by entry)" };
  try {
    walk(JSON.parse(text.replace(/^﻿/, "")), "", out);
  } catch (error) {
    return { problem: `not JSON: ${(error as Error).message}` };
  }
  return { entries: out };
}

/** Leaf values of a value by their path inside it. */
function leaves(v: unknown, path = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(v)) v.forEach((x, i) => leaves(x, `${path}[${i}]`, out));
  else if (isObject(v)) for (const [k, x] of Object.entries(v)) leaves(x, `${path}.${k}`, out);
  else out.set(path, v);
  return out;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? []);

/** How alike two leaf values are: 1 equal; two strings by the words they share (Jaccard); two numbers by closeness; else 0. */
function valueAlike(a: unknown, b: unknown): number {
  if (a === b) return 1;
  if (typeof a === "number" && typeof b === "number") return Math.max(0, 1 - Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)));
  if (typeof a !== "string" || typeof b !== "string") return 0;
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/**
 * How alike two values are, 0 to 1: each leaf path both have counts half for being there and half by how alike its
 * values are, over the leaf paths of the smaller of the two (an entry that grew, or shrank, is still itself). Found on
 * this repo's history, 2026-11-26: with exact leaf values only, a hook entry whose one command string gained a word was
 * called a new entry, and so was one that gained a second hook; a person calls both the same entry, changed.
 */
export function alike(a: unknown, b: unknown): number {
  const x = leaves(a);
  const y = leaves(b);
  if (!x.size && !y.size) return 1;
  if (!x.size || !y.size) return 0;
  let sum = 0;
  for (const [p, v] of x) if (y.has(p)) sum += 0.5 + 0.5 * valueAlike(v, y.get(p));
  return Math.min(1, sum / Math.min(x.size, y.size));
}

export interface Correction {
  at: string;
  file: string;
  from: string;
  /** The key the entry has in the later version, or null: the entry at `from` is another entry there. */
  to: string | null;
  why: string;
  who: string;
}

export interface EntryChange {
  key: string;
  status: "changed" | "appeared" | "gone";
  how: string;
  from?: Entry;
  to?: Entry;
}

export interface EntryDiff {
  changes: EntryChange[];
  /** Entries at a new place in a list with the same content (followed by content; unchanged). */
  moved: { from: string; to: string }[];
  unchanged: number;
  /** Each earlier key's later key, or null for gone: what the labelled cases score. */
  pairs: Record<string, string | null>;
}

const indexed = (key: string) => /\[\d+\]/.test(key);

/** Follows one file's entries from an earlier version to a later one. */
export function matchEntries(file: string, a: Entry[], b: Entry[], corrections: Correction[] = [], p = { same: SAME_PLACE_ALIKE, moved: MOVED_ALIKE }): EntryDiff {
  const out: EntryDiff = { changes: [], moved: [], unchanged: 0, pairs: {} };
  const restA = new Map(a.map((e) => [e.key, e]));
  const restB = new Map(b.map((e) => [e.key, e]));
  const pair = (x: Entry, y: Entry, how: string) => {
    restA.delete(x.key);
    restB.delete(y.key);
    out.pairs[x.key] = y.key;
    if (x.hash !== y.hash) out.changes.push({ key: y.key, status: "changed", how, from: x, to: y });
    else {
      out.unchanged++;
      if (x.key !== y.key) out.moved.push({ from: x.key, to: y.key });
    }
  };
  const mine = corrections.filter((c) => c.file === file);
  const apart = new Set(mine.filter((c) => c.to === null).map((c) => c.from));
  for (const c of mine) {
    const x = restA.get(c.from);
    const y = c.to ? restB.get(c.to) : undefined;
    if (x && y) pair(x, y, `by a correction (${c.who}, ${c.at}: ${c.why})`);
  }
  // Named entries (an id field, or a key path with no place in a list): the name is the identity.
  for (const x of [...restA.values()]) {
    if (indexed(x.key) && x.by === "key path") continue;
    const y = restB.get(x.key);
    if (y && !apart.has(x.key)) pair(x, y, x.by === "id field" ? "by its id field" : "by its key path");
  }
  // Places in a list: the same content first (the same place before another), then the same place with content alike.
  const placesA = [...restA.values()].filter((e) => indexed(e.key) && e.by === "key path");
  const placesB = () => [...restB.values()].filter((e) => indexed(e.key) && e.by === "key path");
  for (const x of placesA) {
    const same = restB.get(x.key);
    if (same && same.hash === x.hash && !apart.has(x.key)) pair(x, same, "by its key path");
  }
  for (const x of placesA.filter((e) => restA.has(e.key))) {
    const y = placesB().find((e) => e.hash === x.hash && e.key.replace(/\[\d+\]$/, "") === x.key.replace(/\[\d+\]$/, ""));
    if (y) pair(x, y, "followed by its content to a new place");
  }
  // Then the most alike pairs first (the same place before another on a tie), each above its threshold.
  const list = (k: string) => k.replace(/\[\d+\]$/, "");
  const cands: { x: Entry; y: Entry; s: number; same: boolean }[] = [];
  for (const x of placesA.filter((e) => restA.has(e.key)))
    for (const y of placesB()) {
      if (list(x.key) !== list(y.key)) continue;
      const same = x.key === y.key;
      if (same && apart.has(x.key)) continue;
      const s = alike(x.value, y.value);
      if (s >= (same ? p.same : p.moved)) cands.push({ x, y, s, same });
    }
  cands.sort((p, q) => q.s - p.s || Number(q.same) - Number(p.same));
  for (const c of cands) {
    if (!restA.has(c.x.key) || !restB.has(c.y.key)) continue;
    pair(c.x, c.y, c.same ? `by its key path, content checked: ${Math.round(c.s * 100)}% alike` : `followed by its content to a new place: ${Math.round(c.s * 100)}% alike`);
  }
  for (const x of restA.values()) {
    out.pairs[x.key] = null;
    out.changes.push({ key: x.key, status: "gone", how: apart.has(x.key) ? "a correction says the entry here now is another" : "not found in the later version", from: x });
  }
  for (const y of restB.values()) out.changes.push({ key: y.key, status: "appeared", how: "not in the earlier version", to: y });
  return out;
}

// ------------------------------------------------------------------------------------------ corrections

const correctionsFile = (root: string) => join(visualDir(root), "entry-corrections.jsonl");

/** Records a correction: who, why and when; refused without a file, a key and a reason. */
export function addCorrection(root: string, c: Omit<Correction, "at"> & { at?: string }): Correction {
  if (!c.file || !c.from || !c.why?.trim() || !c.who) throw new Error("a correction needs the file, the earlier key, who makes it and why");
  const rec: Correction = { at: c.at ?? new Date().toISOString(), file: c.file.replace(/\\/g, "/"), from: c.from, to: c.to, why: c.why.trim(), who: c.who };
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(correctionsFile(root), `${JSON.stringify(rec)}\n`);
  return rec;
}

export function readCorrections(root: string): { corrections: Correction[]; bad: string[] } {
  const file = correctionsFile(root);
  if (!existsSync(file)) return { corrections: [], bad: [] };
  const corrections: Correction[] = [];
  const bad: string[] = [];
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .forEach((l, i) => {
      try {
        const c = JSON.parse(l) as Correction;
        if (typeof c.file === "string" && typeof c.from === "string" && (c.to === null || typeof c.to === "string") && typeof c.why === "string" && typeof c.who === "string") corrections.push(c);
        else bad.push(`line ${i + 1}: a field is missing`);
      } catch {
        bad.push(`line ${i + 1}: not JSON`);
      }
    });
  return { corrections, bad };
}

// ------------------------------------------------------------------------------------------ labelled cases

export const ENTRY_CASES_SCHEMA = "sieve-visual-entry-cases/1";
export const ENTRY_CASES_FILE = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..", "test", "fixtures", "visual-entry-cases.json");

export interface EntryCase {
  name: string;
  /** Where the two versions came from. */
  from: string;
  file: string;
  before: string;
  after: string;
  /** Each labelled earlier key: its key in the later version, or "gone". Labelled by hand before scoring. */
  labels: Record<string, string>;
}

export function loadEntryCases(file = ENTRY_CASES_FILE): EntryCase[] {
  if (!existsSync(file)) return [];
  const v = JSON.parse(readFileSync(file, "utf8")) as { schema?: string; cases?: EntryCase[] };
  if (v.schema !== ENTRY_CASES_SCHEMA || !Array.isArray(v.cases)) throw new Error(`${file} isn't ${ENTRY_CASES_SCHEMA}`);
  return v.cases;
}

export function scoreEntryCases(cases: EntryCase[], corrections: Correction[] = [], p = { same: SAME_PLACE_ALIKE, moved: MOVED_ALIKE }): { labels: number; right: number; wrong: number; misses: string[] } {
  let labels = 0;
  let right = 0;
  const misses: string[] = [];
  for (const c of cases) {
    const a = entriesOf(c.before, c.file);
    const b = entriesOf(c.after, c.file);
    if ("problem" in a || "problem" in b) {
      misses.push(`${c.name}: unreadable`);
      continue;
    }
    const d = matchEntries(c.file, a.entries, b.entries, corrections, p);
    for (const [k, want] of Object.entries(c.labels)) {
      labels++;
      const got = d.pairs[k] === undefined ? "missing" : (d.pairs[k] ?? "gone");
      if (got === want) right++;
      else misses.push(`${c.name}: ${k} labelled ${want}, the rule says ${got}`);
    }
  }
  return { labels, right, wrong: labels - right, misses };
}

// ------------------------------------------------------------------------------------------ each capture's declared data

export const DATA_SCHEMA = "sieve-visual-data/1";

export interface DataFile {
  /** Relative to the project, forward slashes (a source under .sieve/state as declared). */
  path: string;
  sha: string;
  bytes: number;
}

export interface DataSource {
  source: string;
  seen: "observed" | "declared, not observed";
  why?: string;
  files: DataFile[];
}

export interface DataRecord {
  schema: string;
  capture: string;
  sources: DataSource[];
}

export interface DataSnapshot {
  sources: DataSource[];
  blobs: Map<string, Buffer>;
}

const blobPath = (root: string, sha: string) => join(visualDir(root), "data", "blobs", sha.slice(0, 2), sha);
const dataFile = (root: string, capture: string) => join(visualDir(root), "data", `${capture}.json`);

/** Reads every file of each declared source, before the page loads (a source under .sieve/state from the state root). */
export function snapshotData(project: string, root: string, screen: Pick<Screen, "data">): DataSnapshot {
  const blobs = new Map<string, Buffer>();
  const sources = (screen.data ?? []).map((source): DataSource => {
    const at = dataPath(project, root, source);
    const files: DataFile[] = [];
    const add = (abs: string, rel: string) => {
      const bytes = readFileSync(abs);
      const sha = createHash("sha256").update(bytes).digest("hex");
      blobs.set(sha, bytes);
      files.push({ path: rel, sha, bytes: bytes.length });
    };
    try {
      if (!existsSync(at)) return { source, seen: "declared, not observed", why: "not found", files: [] };
      const base = source.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
      if (statSync(at).isFile()) add(at, base);
      else {
        const walkDir = (dir: string) => {
          for (const name of readdirSync(dir).sort()) {
            const p = join(dir, name);
            if (statSync(p).isDirectory()) walkDir(p);
            else add(p, `${base}/${relative(at, p).replace(/\\/g, "/")}`);
          }
        };
        walkDir(at);
      }
      return { source, seen: "observed", files };
    } catch (error) {
      return { source, seen: "declared, not observed", why: `not readable: ${(error as Error).message}`, files: [] };
    }
  });
  return { sources, blobs };
}

/** What is wrong with a data record, by its schema. */
export function dataProblems(v: unknown): string[] {
  const r = v as Partial<DataRecord> | null;
  if (!r || typeof r !== "object") return ["not an object"];
  const p: string[] = [];
  if (r.schema !== DATA_SCHEMA) p.push(`schema is ${String(r.schema)}, expected ${DATA_SCHEMA}`);
  if (typeof r.capture !== "string") p.push("capture missing");
  if (!Array.isArray(r.sources)) p.push("sources missing");
  else
    for (const s of r.sources) {
      if (typeof s?.source !== "string" || !["observed", "declared, not observed"].includes(s.seen)) p.push(`a source is malformed`);
      else if (!Array.isArray(s.files) || s.files.some((f) => typeof f?.path !== "string" || !/^[0-9a-f]{64}$/.test(String(f.sha)))) p.push(`${s.source}: a file is malformed`);
    }
  return p;
}

/** Keeps a capture's declared data: the bytes once by hash, and the record. */
export function putData(root: string, capture: string, snap: DataSnapshot): void {
  const rec: DataRecord = { schema: DATA_SCHEMA, capture, sources: snap.sources };
  const problems = dataProblems(rec);
  if (problems.length) throw new Error(`data record for ${capture} not written: ${problems.join("; ")}`);
  for (const [sha, bytes] of snap.blobs) {
    const file = blobPath(root, sha);
    if (existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  mkdirSync(dirname(dataFile(root, capture)), { recursive: true });
  writeFileSync(dataFile(root, capture), JSON.stringify(rec));
}

/** A capture's data record, or null when none is kept (captured before part 6, or removed) or it fails its schema. */
export function readData(root: string, capture: string): DataRecord | null {
  const file = dataFile(root, capture);
  if (!existsSync(file)) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as DataRecord;
    return dataProblems(v).length ? null : v;
  } catch {
    return null;
  }
}

/** A kept file's bytes, or null when they were removed. */
export function readBlob(root: string, sha: string): Buffer | null {
  const file = blobPath(root, sha);
  return existsSync(file) ? readFileSync(file) : null;
}

// ------------------------------------------------------------------------------------------ origins of a change

export interface Origin {
  kind: "entry" | "file" | "code";
  /** The data file or code file (relative to the project). */
  file: string;
  key?: string;
  /** For an entry: its id field's value. */
  id?: string;
  label: string;
  /** For an entry: its value in the earlier and the later version (absent when it wasn't there). */
  values?: unknown[];
  change?: EntryChange;
}

export interface Unobserved {
  source: string;
  why: string;
}

/** The declared data that changed between two captures, entry by entry where readable; and what wasn't observed in both. */
export function dataDiff(root: string, fromId: string, toId: string): { origins: Origin[]; unobserved: Unobserved[] } {
  const a = readData(root, fromId);
  const b = readData(root, toId);
  const origins: Origin[] = [];
  const unobserved: Unobserved[] = [];
  if (!a || !b) {
    const which = !a && !b ? "either capture" : !a ? "the earlier capture" : "the later capture";
    const names = [...new Set([...(a?.sources ?? []), ...(b?.sources ?? [])].map((s) => s.source))];
    for (const s of names.length ? names : ["declared data"]) unobserved.push({ source: s, why: `not observed entry by entry: no record of its declared data for ${which} (taken before part 6, or removed)` });
    return { origins, unobserved };
  }
  const { corrections } = readCorrections(root);
  const names = [...new Set([...a.sources, ...b.sources].map((s) => s.source))];
  for (const name of names) {
    const x = a.sources.find((s) => s.source === name);
    const y = b.sources.find((s) => s.source === name);
    if (!x || !y) {
      unobserved.push({ source: name, why: `not observed in the ${x ? "later" : "earlier"} capture (not declared there)` });
      continue;
    }
    if (x.seen !== "observed" || y.seen !== "observed") {
      unobserved.push({ source: name, why: `not observed in ${x.seen !== "observed" && y.seen !== "observed" ? "either capture" : x.seen !== "observed" ? "the earlier capture" : "the later capture"}` });
      continue;
    }
    const files = [...new Set([...x.files, ...y.files].map((f) => f.path))].sort();
    for (const path of files) {
      const fa = x.files.find((f) => f.path === path);
      const fb = y.files.find((f) => f.path === path);
      if (fa && fb && fa.sha === fb.sha) continue;
      const ta = fa ? readBlob(root, fa.sha) : Buffer.alloc(0);
      const tb = fb ? readBlob(root, fb.sha) : Buffer.alloc(0);
      if (ta === null || tb === null) {
        origins.push({ kind: "file", file: path, label: `${path} (whole file, changed; its bytes were removed, so not entry by entry)` });
        continue;
      }
      const ea = fa ? entriesOf(ta.toString("utf8"), path) : { entries: [] };
      const eb = fb ? entriesOf(tb.toString("utf8"), path) : { entries: [] };
      if ("problem" in ea || "problem" in eb) {
        origins.push({ kind: "file", file: path, label: `${path} (whole file, ${!fa ? "appeared" : !fb ? "gone" : "changed"})` });
        continue;
      }
      for (const ch of matchEntries(path, ea.entries, eb.entries, corrections).changes) {
        const e = ch.to ?? ch.from!;
        origins.push({
          kind: "entry",
          file: path,
          key: ch.key,
          ...(e.id ? { id: e.id } : {}),
          label: `${path} ${ch.key} (${ch.status})`,
          values: [ch.from?.value, ch.to?.value].filter((v) => v !== undefined),
          change: ch,
        });
      }
    }
  }
  return { origins, unobserved };
}

// ------------------------------------------------------------------------------------------ ties

export interface Tie {
  origin: Origin;
  tie: "traced" | "inferred";
  how: string;
}

/** The region and every region holding it (by place in the tree), innermost first. */
function chain(region: Region, regions: Region[]): Region[] {
  return regions.filter((x) => region.path === x.path || region.path.startsWith(`${x.path}/`)).sort((p, q) => q.path.length - p.path.length);
}

/** String leaf values of an entry's versions, of at least 4 characters. */
function strings(values: unknown[] | undefined): Set<string> {
  const out = new Set<string>();
  const walkV = (v: unknown) => {
    if (typeof v === "string" && v.trim().length >= 4) out.add(v.trim());
    else if (Array.isArray(v)) v.forEach(walkV);
    else if (isObject(v)) Object.values(v).forEach(walkV);
  };
  (values ?? []).forEach(walkV);
  return out;
}

/** What a mark (`data-sieve-entry`) names: an entry by its id field's value, or `file#key`. */
const marks = (mark: string, o: Origin) => o.kind === "entry" && (mark === o.id || mark === `${o.file}#${o.key}` || mark === o.key);

/** A region's ties to the origins given: traced (source location, entry mark) or inferred (its text). */
export function tiesOf(region: Region, regions: Region[], origins: Origin[]): Tie[] {
  const out: Tie[] = [];
  const holders = chain(region, regions);
  const marked = holders.find((x) => x.entry)?.entry;
  const sourced = holders.find((x) => x.source)?.source?.replace(/:\d+(?::\d+)?$/, "");
  for (const o of origins) {
    if (marked && marks(marked, o)) {
      out.push({ origin: o, tie: "traced", how: `marked by its element or one holding it (data-sieve-entry ${marked})` });
      continue;
    }
    if (o.kind === "code" && sourced && sourced === o.file) {
      out.push({ origin: o, tie: "traced", how: `drawn there (its source location, or one holding it: ${sourced})` });
      continue;
    }
    if (o.kind !== "entry" || region.masked) continue;
    const text = [region.text, region.name].filter(Boolean).join(" ");
    if (!text) continue;
    const hit = [...strings(o.values)].find((s) => text === s || (s.length >= 8 && text.includes(s))) ?? (o.id && text.includes(o.id) ? o.id : undefined);
    if (hit) out.push({ origin: o, tie: "inferred", how: `its text matches the entry's ("${hit.length > 40 ? `${hit.slice(0, 40)}…` : hit}"): a guess` });
  }
  return out;
}

// ------------------------------------------------------------------------------------------ attribution

export type Level = "causally demonstrated" | "dependency traced" | "co-changed" | "unexplained";

export interface Attribution {
  level: Level;
  ties: Tie[];
  say: string;
}

/**
 * The highest level a region's change reaches: causally demonstrated (a reproduction on record for this pair showed
 * the origin does it), dependency traced (a co-changed origin it is traced to), co-changed (origins changed between the
 * captures, none traced), unexplained (nothing recorded changed). Sources not observed in both are named; they can't
 * be credited.
 */
export function attributeRegion(region: Region, regions: Region[], origins: Origin[], unobserved: Unobserved[], demonstrated: { origin: string; run: string } | null, notReproduced: string | null = null): Attribution {
  const ties = tiesOf(region, regions, origins);
  const missed = notReproduced ? `; the reproduction ${notReproduced} didn't reproduce it from the declared data: its cause is something undeclared or held fixed` : "";
  const gaps = (unobserved.length ? `; ${unobserved.map((u) => `${u.source} ${u.why}`).join("; ")}: can't be credited` : "") + missed;
  if (demonstrated) {
    const rest = origins.length - 1;
    return { level: "causally demonstrated", ties, say: `causally demonstrated: ${demonstrated.origin} (a reproduction, ${demonstrated.run}: applying only it to the earlier state gave this change, reverting only it from the later state took it away)${rest > 0 ? `; ${rest} other co-changed ${rest === 1 ? "origin" : "origins"} not shown to cause it` : ""}${gaps}` };
  }
  if (!origins.length) return { level: "unexplained", ties, say: `unexplained: no code and no declared data changed between the captures${gaps}` };
  const traced = ties.filter((t) => t.tie === "traced");
  const inferred = ties.filter((t) => t.tie === "inferred");
  const tieNote = inferred.length ? `; tie inferred (a guess) to ${inferred.map((t) => `${t.origin.label.replace(/ \((?:changed|appeared|gone)\)$/, "")}, ${t.how}`).join("; ")}` : "";
  if (traced.length) {
    const others = origins.length - traced.length;
    return {
      level: "dependency traced",
      ties,
      say: `dependency traced: ${traced.map((t) => `${t.origin.label.replace(/ \((?:changed|appeared|gone)\)$/, "")} (${t.how})`).join("; ")}${others > 0 ? `; co-changed with ${others} other ${others === 1 ? "origin" : "origins"}` : ""}${tieNote}; cause not shown (\`sieve visual attribute\` runs a reproduction)${gaps}`,
    };
  }
  return { level: "co-changed", ties, say: `co-changed only, with ${origins.length} ${origins.length === 1 ? "origin" : "origins"} (no traced tie)${tieNote}${missed ? "" : "; cause not shown"}${gaps}` };
}

/** The newest reproduction on record for a pair of captures that didn't reproduce a region's change (its id), or null. */
export function notReproducedIn(runs: AttributionRun[], from: string, to: string, key: string): string | null {
  const run = runs.filter((r) => r.from === from && r.to === to).at(-1);
  return run && run.not_reproduced.some((n) => n.endsWith(` at ${key}`)) ? run.id : null;
}

/** An absolute path for a project-relative origin file (used by the reproduction). */
export const originPath = (project: string, file: string) => resolve(project, file);

const git = (project: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", project, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 30 });
  } catch {
    return null;
  }
};

/**
 * The code (any file the repo tracks) that changed between two captures: files the change record shows changed between
 * them, and files that differ between their commits; uncommitted changes that differ with no file on record are one
 * origin whose files aren't known.
 */
export function codeOrigins(project: string, root: string, from: Capture, to: Capture): Origin[] {
  const files = new Set<string>();
  // Only changes made in the capture's own checkout (a worktree's change records its checkout; the main checkout's
  // don't). Found on real use, 2026-11-26: a worktree's edits were listed as origins for captures of the main
  // checkout's app.
  const main = homeProject(project);
  const here = (c: { checkout?: string }) => samePath(c.checkout ?? main, to.context.checkout);
  for (const c of readChanges(root)) if (c.at > from.at && c.at <= to.at && c.ok !== false && here(c)) for (const f of c.files ?? []) files.add(f.path.replace(/\\/g, "/"));
  const [a, b] = [from.context.commit, to.context.commit];
  if (a && b && a !== b) for (const f of (git(project, ["diff", "--name-only", "--relative", a, b]) ?? "").split(/\r?\n/).filter(Boolean)) files.add(f);
  const out: Origin[] = [...files].sort().map((file) => ({ kind: "code" as const, file, label: `${file} (code changed)` }));
  if (!out.length && from.context.uncommitted !== to.context.uncommitted) out.push({ kind: "code", file: "", label: "uncommitted changes (which files isn't on record)" });
  if (!out.length && a !== b) out.push({ kind: "code", file: "", label: `the commit (${a?.slice(0, 8) ?? "none"} to ${b?.slice(0, 8) ?? "none"}; which files isn't known here)` });
  return out;
}

// ------------------------------------------------------------------------------------------ reproductions on record

export interface RegionResult {
  /** The region's key in the capture named by `side` (the later one; the earlier one for a region gone). */
  key: string;
  side: "to" | "from";
  id?: string;
  result: "demonstrated" | "apply only" | "revert only" | "not shown";
}

export interface AttributionRun {
  v: 1;
  id: string;
  at: string;
  screen: string;
  from: string;
  to: string;
  origins: { label: string; regions: RegionResult[] }[];
  /** Region changes between the two captures that the reproduction's own before and after didn't show. */
  not_reproduced: string[];
  /** What the reproduction held fixed that differed between the captures (the code, at the checkout now). */
  held: string[];
}

const runsFile = (root: string) => join(visualDir(root), "attributions.jsonl");

export function putAttribution(root: string, run: AttributionRun): void {
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(runsFile(root), `${JSON.stringify(run)}\n`);
}

export function readAttributions(root: string): AttributionRun[] {
  const file = runsFile(root);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const r = JSON.parse(l) as AttributionRun;
        return r.v === 1 && typeof r.from === "string" && Array.isArray(r.origins) ? [r] : [];
      } catch {
        return [];
      }
    });
}

/** The origins a reproduction on record demonstrated for one region of a pair of captures (the newest run). */
export function demonstratedFor(runs: AttributionRun[], from: string, to: string, key: string, side: "to" | "from"): { origin: string; run: string } | null {
  const run = runs.filter((r) => r.from === from && r.to === to).at(-1);
  if (!run) return null;
  const hits = run.origins.filter((o) => o.regions.some((r) => r.key === key && r.side === side && r.result === "demonstrated")).map((o) => o.label);
  return hits.length ? { origin: hits.join(" and "), run: run.id } : null;
}

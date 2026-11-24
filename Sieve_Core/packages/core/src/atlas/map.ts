/**
 * SemAtlas's map (docs/design/core-config.md, "SemAtlas"). Reached by the rest of the core only through atlas/index.ts.
 *
 * Every unit (units.ts) and every file has a lasting id. The map, in the state folder (atlas/map.json, schema.ts), says
 * where each id is at the tree it was last moved to: a unit (its place), ambiguous (the ids of the units that may be it,
 * and why) or lost (its last place, and why). It is built once at HEAD, then moved forward one step per recorded change
 * (the change memory's before and after trees) and after each commit, reading only the files that step changed. Per
 * change, not per commit, because the reference's link work showed the contract alone loses an edit followed by a move
 * (M4's EM case). Changes made outside any call (the owner's own edits) are folded into the next step. Commits brought
 * in by one recorded call (a pull, a fast-forward merge) are stepped through one by one, along the first parents, for
 * the same reason (the audit's L5); a merge commit's side branch is one step.
 *
 * Ids are 12 hex digits of sha1(tree, path, kind, name, place among same-named units), as the reference minted them
 * (sha1 of revision, path and name), so a map rebuilt at the same tree gives the same ids. Nothing is written into
 * any source file.
 *
 * Each change gets the ids of the units its changed lines are in (the innermost unit; the file's id for a line outside
 * any unit that holds more than spaces, and for a file added, deleted or renamed), with how many lines it wrote in each.
 * The map keeps where each line came from (lines.ts): which recorded change last wrote it, or none. A link (an item tied
 * to a code id through a change) covers that change's lines in the unit; when they are all replaced, the link is
 * history (linkState).
 *
 * The map is changed by one process at a time (atlas/lock, holding the pid; a lock whose process is gone is taken
 * over). A hook waits for it within its own time limit (hooks.json, claude_code); past that the step is left to the
 * next one, which catches the map up, and the change says so.
 *
 * Other checkouts of the repository (git worktrees, checkout.ts) each have their own map, under atlas/checkouts/,
 * started as a copy of the main checkout's (so code already there keeps its ids) and moved by that checkout's changes.
 * When a checkout's map meets code that is new to it, and another checkout's map already gave that code an id (same
 * path, kind and name, and its body there exactly or more than half of it; an id this map lost only when the other
 * checkout changed that unit), the id is kept: work done in a worktree and brought back by a merge or pull keeps its
 * ids, also when the main checkout changed the same code meanwhile, and so the links made while it was done; work the
 * main checkout merged into a worktree keeps the main checkout's ids there. Links are shared by all checkouts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../config.js";
import { run, snapshotEnv, type Repo } from "../repo.js";
import { save } from "../state.js";
import { loadCorrections, respectLinks } from "./corrections.js";
import { key, MIN_BODY, MOST, resolve, share, type Answer } from "./identity.js";
import { changedLines, compress, expand, fillWordless, originsByText, originsIn, trackLines, type Elsewhere, type PatchFile } from "./lines.js";
import {
  LINKS_SCHEMA,
  linksProblems,
  MAP_SCHEMA,
  mapProblems,
  readLinks as parseLinks,
  readMap,
  SchemaError,
  type AtlasMap,
  type Correction,
  type Entry,
  type Link,
  type Move,
  type Place,
} from "./schema.js";
import { languageOf, unitsOf, type Parsed, type Unit } from "./units.js";

export type { AtlasMap, Entry, Link, Move, Place } from "./schema.js";
export { changedLines, type PatchFile } from "./lines.js";

/** git's empty tree (the id of a tree with nothing in it): the map of a repository with no commit yet starts from it. */
export const EMPTY_TREE = createHash("sha1").update("tree 0\0").digest("hex");

export interface ChangeUnit {
  id: string;
  kind: string;
  /** Its name and path now (its last ones when gone). */
  name: string;
  path: string;
  /** No longer a unit after the change: lost (or ambiguous). */
  gone?: true;
  ambiguous?: true;
  /** How many lines the change wrote in it (lines holding more than spaces); 0 when it only took lines out. */
  added?: number;
}

/** A link to make: an item tied to code ids through a recorded change (with the lines it wrote in each, when known). */
export interface NewLink {
  ids: string[];
  item: string;
  change: string;
  at: string;
  wrote?: Record<string, number>;
}

export const atlasOn = (config: Config) => config.settings.atlas?.enabled === true;

/** Marks the units and files of test code (pattern atlas.test_path): the reference's C10 Q14 named a test as the work. */
export function markTests(config: Config, map: AtlasMap): void {
  const test = pattern(config, "atlas.test_path");
  for (const entry of Object.values(map.ids)) {
    if (test.test(entry.path)) entry.test = true;
    else delete entry.test;
  }
}
export const atlasDir = (root: string) => join(root, "atlas");
/** The main checkout's map, or another checkout's (a git worktree: checkout.ts), kept apart under checkouts/. */
const checkoutsDir = (root: string) => join(atlasDir(root), "checkouts");
const mapFile = (root: string, checkout: string | null = null) => (checkout ? join(checkoutsDir(root), checkout, "map.json") : join(atlasDir(root), "map.json"));
const linksFile = (root: string) => join(atlasDir(root), "links.json");

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new SchemaError(file, [`it isn't JSON: ${(error as Error).message}`]);
  }
}

/** The map on disk, checked (and migrated from an earlier schema): null when there is none; throws when it doesn't fit. */
export function readMapFile(root: string, checkout: string | null = null, now = new Date().toISOString()): AtlasMap | null {
  const file = mapFile(root, checkout);
  if (!existsSync(file)) return null;
  return readMap(file, readJson(file), now);
}

/**
 * The map, with the corrections on record applied (in memory): null when there is none or it doesn't fit its schema (the
 * next writer rebuilds it and says why: ensureMap).
 */
export function loadMap(root: string, checkout: string | null = null): AtlasMap | null {
  let map: AtlasMap | null;
  try {
    map = readMapFile(root, checkout);
  } catch {
    return null;
  }
  if (map) applyCorrections(map, safeCorrections(root), new Date().toISOString());
  return map;
}

function safeCorrections(root: string): Correction[] {
  try {
    return loadCorrections(root);
  } catch {
    return []; // a corrections file that doesn't fit is reported by the commands that read it (sieve atlas corrections)
  }
}

/** The other checkouts' maps, by checkout key. */
export function checkoutMaps(root: string): Map<string, AtlasMap> {
  const out = new Map<string, AtlasMap>();
  if (!existsSync(checkoutsDir(root))) return out;
  for (const key of readdirSync(checkoutsDir(root))) {
    const map = loadMap(root, key);
    if (map) out.set(key, map);
  }
  return out;
}

/**
 * The links, by code id, as the corrections have them ({} when there are none). Throws SchemaError when the file doesn't
 * fit its schema: links are never dropped or rewritten unread.
 */
export function loadLinks(root: string): Record<string, Link[]> {
  const file = linksFile(root);
  if (!existsSync(file)) return {};
  return respectLinks(parseLinks(file, readJson(file)).ids, safeCorrections(root));
}

/** The links on disk as stored (migrated, not corrected): for writing them back. */
function storedLinks(root: string): Record<string, Link[]> {
  const file = linksFile(root);
  if (!existsSync(file)) return {};
  return parseLinks(file, readJson(file)).ids;
}

function saveLinks(root: string, ids: Record<string, Link[]>): void {
  const value = { schema: LINKS_SCHEMA, ids };
  const problems = linksProblems(value);
  if (problems.length) throw new SchemaError(linksFile(root), problems);
  save(linksFile(root), value);
}

/** The code tied to items (by their lasting ids): the exact join from an item to code ids, and the links that tie it. */
export function codeFor(root: string, itemIds: string[], links: Record<string, Link[]> = loadLinks(root), map: AtlasMap | null = loadMap(root)): { id: string; entry: Entry; refs: Link[] }[] {
  const wanted = new Set(itemIds);
  if (!map || !wanted.size) return [];
  const out: { id: string; entry: Entry; refs: Link[] }[] = [];
  for (const [id, refs] of Object.entries(links)) {
    const hits = refs.filter((r) => wanted.has(r.item));
    const entry = map.ids[id];
    if (hits.length && entry) out.push({ id, entry, refs: hits });
  }
  return out;
}

function log(root: string, line: object): void {
  try {
    mkdirSync(atlasDir(root), { recursive: true });
    appendFileSync(join(atlasDir(root), "log.jsonl"), `${JSON.stringify(line)}\n`);
  } catch {
    // the log is for measuring; the map itself is saved separately
  }
}

// ---------------------------------------------------------------------------------------------------- git

export interface Raw {
  status: string;
  path: string;
  from?: string;
  oldBlob: string;
  newBlob: string;
}

/** What a step of the map reads from git (and, when stepping through many trees, the units it parsed already). */
export interface Reads {
  diff(from: string, to: string): Raw[];
  texts(blobs: string[]): Map<string, string | null>;
  parse?(path: string, blob: string, text: string): Parsed;
}

const ZERO = /^0+$/;

function parseRaw(words: string[], at: { i: number }, until: (word: string) => boolean): Raw[] {
  const out: Raw[] = [];
  while (at.i < words.length && !until(words[at.i] as string)) {
    const head = words[at.i++] ?? "";
    if (!head.startsWith(":")) continue;
    const [, , oldBlob = "", newBlob = "", status = ""] = head.slice(1).split(" ");
    const letter = status[0] ?? "M";
    if (letter === "R" || letter === "C") {
      const fromPath = words[at.i++] ?? "";
      out.push({ status: letter, from: fromPath, path: words[at.i++] ?? "", oldBlob, newBlob });
    } else {
      out.push({ status: letter, path: words[at.i++] ?? "", oldBlob, newBlob });
    }
  }
  return out;
}

/** git reads for the map, with Sieve's own object folder (snapshots live there) and the repository's as alternates. */
export class AtlasGit implements Reads {
  private env: NodeJS.ProcessEnv;
  constructor(
    readonly project: string,
    readonly root: string,
    readonly repo: Repo,
  ) {
    mkdirSync(join(root, "snapshots", "objects"), { recursive: true });
    this.env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  }

  private git(args: string[], input?: string): string {
    return run(this.project, args, this.env, input);
  }

  head(): { commit: string; tree: string } | null {
    let commit: string;
    try {
      commit = this.git(["rev-parse", "-q", "--verify", "HEAD^{commit}"]).trim();
    } catch {
      return null;
    }
    return { commit, tree: this.treeOf(commit) ?? EMPTY_TREE };
  }

  /** The project's folder's tree in a commit; null when the commit isn't there, EMPTY_TREE when the folder isn't in it. */
  treeOf(commit: string): string | null {
    return this.treesOf([commit])[0] ?? null;
  }

  /** The project folder's tree in each commit, read in one git call. */
  treesOf(commits: string[]): (string | null)[] {
    if (!commits.length) return [];
    const prefix = this.repo.prefix.replace(/\/$/, "");
    const asked = commits.map((c) => (prefix ? `${c}:${prefix}` : `${c}^{tree}`));
    const out = this.git(["cat-file", "--batch-check"], `${asked.join("\n")}\n`).split(/\r?\n/);
    return commits.map((c, i) => {
      const line = out[i] ?? "";
      const m = /^([0-9a-f]{40,64}) tree /.exec(line);
      if (m) return m[1] as string;
      // The commit is there but the folder isn't in it yet.
      return prefix && line.endsWith("missing") && this.hasCommit(c) ? EMPTY_TREE : null;
    });
  }

  private hasCommit(commit: string): boolean {
    try {
      this.git(["cat-file", "-e", `${commit}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The commits from `from` (not included) to `to` along first parents, oldest first; null when `from` isn't on that
   * line (a reset, a rebase, another branch checked out).
   */
  chain(from: string, to: string): string[] | null {
    if (from === to) return [];
    let out: string;
    try {
      out = this.git(["rev-list", "--first-parent", "--reverse", "--parents", `${from}..${to}`]);
    } catch {
      return null;
    }
    const rows = out.split(/\r?\n/).filter(Boolean).map((l) => l.split(" "));
    if (!rows.length || rows[0]?.[1] !== from) return null;
    for (let i = 1; i < rows.length; i++) if (rows[i]?.[1] !== rows[i - 1]?.[0]) return null;
    return rows.map((r) => r[0] as string);
  }

  private excluded(path: string): boolean {
    const ex = this.repo.exclude;
    return !!ex && (path === ex || path.startsWith(`${ex}/`));
  }

  files(tree: string): Record<string, string> {
    const out: Record<string, string> = {};
    // --full-tree: run inside the project's folder, ls-tree would list only the paths under that folder's name.
    for (const entry of this.git(["ls-tree", "-r", "-z", "--full-tree", tree]).split("\0")) {
      const match = /^\d+ blob ([0-9a-f]+)\t(.*)$/s.exec(entry);
      if (match && !this.excluded(match[2] as string)) out[match[2] as string] = match[1] as string;
    }
    return out;
  }

  /** The texts of blobs, read in one git call; a binary blob (it holds a NUL) has none. */
  texts(blobs: string[]): Map<string, string | null> {
    const out = new Map<string, string | null>();
    const wanted = [...new Set(blobs)].filter((b) => b && !ZERO.test(b));
    if (!wanted.length) return out;
    const data = execFileSync("git", ["cat-file", "--batch"], {
      cwd: this.project,
      env: this.env,
      input: `${wanted.join("\n")}\n`,
      maxBuffer: Infinity,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let at = 0;
    while (at < data.length) {
      const end = data.indexOf(10, at);
      if (end < 0) break;
      const [sha, type, size] = data.subarray(at, end).toString("utf8").split(" ");
      if (type === "missing" || size === undefined) {
        at = end + 1;
        continue;
      }
      const length = Number(size);
      const content = data.subarray(end + 1, end + 1 + length);
      out.set(sha as string, content.includes(0) ? null : content.toString("utf8").replace(/^﻿/, ""));
      at = end + 1 + length + 1;
    }
    return out;
  }

  diff(from: string, to: string): Raw[] {
    const words = this.git(["diff-tree", "-r", "-z", "-M", "--raw", from, to]).split("\0");
    return this.keep(parseRaw(words, { i: 0 }, () => false));
  }

  /** The raw diffs of many pairs of trees, in one git call (diff-tree --stdin). */
  diffs(pairs: [string, string][]): Map<string, Raw[]> {
    const out = new Map<string, Raw[]>();
    const todo = pairs.filter(([a, b]) => a !== b);
    for (const [a, b] of pairs) if (a === b) out.set(`${a} ${b}`, []);
    if (!todo.length) return out;
    const text = this.git(["diff-tree", "--stdin", "-r", "-z", "-M", "--raw"], `${todo.map(([a, b]) => `${a} ${b}`).join("\n")}\n`);
    // Each pair's output starts with "<tree> <tree>\n", then its entries, NUL-separated.
    const header = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64})\n/;
    const words = text.split("\0");
    const at = { i: 0 };
    while (at.i < words.length) {
      const word = words[at.i] as string;
      const m = header.exec(word);
      if (!m) {
        at.i++;
        continue;
      }
      words[at.i] = word.slice(m[0].length);
      out.set(`${m[1]} ${m[2]}`, this.keep(parseRaw(words, at, (w) => header.test(w))));
    }
    for (const [a, b] of todo) if (!out.has(`${a} ${b}`)) out.set(`${a} ${b}`, []);
    return out;
  }

  /** The patch between two trees (no context lines): for moving line origins through a step outside recorded calls. */
  patch(from: string, to: string): string {
    return this.git(["-c", "core.quotepath=false", "diff-tree", "-r", "-p", "-U0", "-M", "--no-color", "--no-ext-diff", "--no-textconv", from, to]);
  }

  private keep(raw: Raw[]): Raw[] {
    return raw.filter((r) => !this.excluded(r.path) && !(r.from && this.excluded(r.from)));
  }
}

/**
 * Reads for stepping through many trees: their diffs fetched in one git call up front; each step's code texts read when
 * it runs (one git call per step that changed code), so only one step's texts are held at a time. Measured on django's
 * last 1,000 commits: reading every step's texts up front peaked at 1 GB.
 */
class Prefetched implements Reads {
  /** Units parsed in this step and the one before: a step's after-version is the next step's before-version. */
  private now = new Map<string, Parsed>();
  private last = new Map<string, Parsed>();
  constructor(
    private git: AtlasGit,
    private diffsByPair: Map<string, Raw[]>,
  ) {}
  diff(from: string, to: string): Raw[] {
    this.last = this.now;
    this.now = new Map();
    return this.diffsByPair.get(`${from} ${to}`) ?? this.git.diff(from, to);
  }
  texts(blobs: string[]): Map<string, string | null> {
    return this.git.texts(blobs);
  }
  parse(path: string, blob: string, text: string): Parsed {
    const k = `${path}\0${blob}`;
    const got = this.now.get(k) ?? this.last.get(k) ?? unitsOf(path, text);
    this.now.set(k, got);
    return got;
  }
}

/** git's blob id of a text, as git hashes it, to tell whether a file on disk is the version the map knows. */
export function blobId(text: string): string {
  const bytes = Buffer.from(text, "utf8");
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

// ---------------------------------------------------------------------------------------------- building

function mint(map: AtlasMap, tree: string, path: string, kind: string, name: string, nth: number): string {
  for (let salt = 0; ; salt++) {
    const id = createHash("sha1").update(`${tree}\0${path}\0${kind}\0${name}\0${nth}${salt ? `\0${salt}` : ""}`).digest("hex").slice(0, 12);
    if (!map.ids[id]) return id;
  }
}

/**
 * What other checkouts' maps say about code new to this map: each id one of them has at the same path, kind and name,
 * with its entry, its body in that map's version of the file (null for a file, or when it can't be read), and which
 * checkout said it.
 */
export interface Offer {
  id: string;
  entry: Entry;
  body: string[] | null;
  where: string;
}
export type Adopt = (path: string, kind: string, name: string, unit: Unit | null) => Offer[];

const sameBody = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The id another checkout's map gave this code, when one did and it can be kept here (p-02e22fa2, 2026-11-24):
 * - a unit holding that checkout's body exactly, or more than half of it (MOST, the identity rule's "keeps most of its
 *   body"; at least MIN_BODY lines), since code changed in both checkouts before a merge comes back with both sides'
 *   edits; the best such offer, and none when two ids are equally good (no rule says which);
 * - an id this map hasn't got, or has lost (a rename or rewrite in the worktree met the main checkout's own edits in
 *   one step, and the rule couldn't follow it), the latter only when that checkout changed the unit from what this map
 *   last had (`prior`): its word adds nothing about code it never touched (L12: unrelated code that took the name);
 * - for a file, only an id this map hasn't got.
 * Null otherwise; a unit or ambiguous id here is never taken.
 */
function adopted(map: AtlasMap, adopt: Adopt | undefined, path: string, kind: string, name: string, unit: Unit | null, prior?: Map<string, string[]>): Offer | null {
  if (!adopt) return null;
  let best: { offer: Offer; score: number } | null = null;
  let tie = false;
  for (const offer of adopt(path, kind, name, unit)) {
    const mine = map.ids[offer.id];
    if (mine && (!unit || mine.status !== "lost")) continue;
    let score = 1;
    if (unit) {
      if (!offer.body) continue;
      const before = prior?.get(offer.id);
      if (mine && before && sameBody(before, offer.body)) continue;
      if (sameBody(offer.body, unit.body)) score = 2;
      else if (offer.body.length >= MIN_BODY && share(offer.body, unit) > MOST) score = share(offer.body, unit);
      else continue;
    }
    if (best && best.offer.id === offer.id) continue;
    if (!best || score > best.score) {
      best = { offer, score };
      tie = false;
    } else if (score === best.score) tie = true;
  }
  return best && !tie ? best.offer : null;
}

function addUnit(map: AtlasMap, tree: string, path: string, unit: Unit, now: string, from?: string, adopt?: Adopt, prior?: Map<string, string[]>): string {
  const kept = adopted(map, adopt, path, unit.kind, unit.name, unit, prior);
  const lost = kept ? map.ids[kept.id] : undefined;
  if (kept && lost) {
    // An id this map had lost, which the other checkout followed to this code: it carries on, with where it went.
    moveTo(lost, path, unit.name, unit.kind, unit.span, tree, now, `${kept.where} followed it here`);
    if (from) lost.from = from;
    return kept.id;
  }
  const id = kept?.id ?? mint(map, tree, path, unit.kind, unit.name, unit.nth?.i ?? 0);
  const since = kept ? { since: kept.entry.since, since_at: kept.entry.since_at, ...(kept.entry.history ? { history: kept.entry.history } : {}) } : { since: tree, since_at: now };
  map.ids[id] = { status: "unit", path, name: unit.name, kind: unit.kind, span: [...unit.span], ...since, ...(from ? { from } : {}) };
  return id;
}

function addFile(map: AtlasMap, tree: string, path: string, now: string, adopt?: Adopt): string {
  const kept = adopted(map, adopt, path, "file", path, null);
  const id = kept?.id ?? mint(map, tree, path, "file", path, 0);
  const since = kept ? { since: kept.entry.since, since_at: kept.entry.since_at } : { since: tree, since_at: now };
  map.ids[id] = { status: "unit", path, name: path, kind: "file", span: [1, 1], ...since };
  return id;
}

/**
 * The adoption for a checkout's map: every other checkout's map (the main checkout's among them, for a worktree's), read
 * only when new code is met, so ids follow code whichever way it travels: a worktree's work merged into the main
 * checkout, or the main checkout's work merged into a worktree. A unit's body is read from the other map's version of
 * the file.
 */
export function adoptFromCheckouts(git: AtlasGit, root: string, self: string | null = null): Adopt {
  let others: { map: AtlasMap; where: string; at: Map<string, [string, Entry][]> }[] | null = null;
  const parsed = new Map<string, Unit[]>();
  const byPath = (map: AtlasMap) => {
    const at = new Map<string, [string, Entry][]>();
    for (const [id, entry] of Object.entries(map.ids)) if (entry.status === "unit") at.set(entry.path, [...(at.get(entry.path) ?? []), [id, entry]]);
    return at;
  };
  return (path, kind, name, unit) => {
    if (!others) {
      const main = self ? loadMap(root) : null;
      const maps = [...(main ? [{ map: main, where: "the main checkout" }] : [])];
      for (const [key, map] of checkoutMaps(root)) if (key !== self) maps.push({ map, where: `the checkout ${map.checkout ?? key}` });
      others = maps.map((o) => ({ ...o, at: byPath(o.map) }));
    }
    const out: Offer[] = [];
    for (const other of others) {
      for (const [id, entry] of other.at.get(path) ?? []) {
        if (entry.kind !== kind || entry.name !== name) continue;
        if (!unit) {
          out.push({ id, entry, body: null, where: other.where });
          continue;
        }
        const blob = other.map.files[path];
        if (!blob) continue;
        if (!parsed.has(blob)) {
          const text = git.texts([blob]).get(blob);
          parsed.set(blob, typeof text === "string" ? unitsOf(path, text).units : []);
        }
        const units = parsed.get(blob)!.filter((u) => u.name === name && u.kind === kind);
        const theirs = units.find((u) => u.span[0] === entry.span[0]) ?? units[0];
        if (theirs) out.push({ id, entry, body: theirs.body, where: other.where });
      }
    }
    return out;
  };
}

/**
 * The line origins other checkouts keep for a file (lines.ts, Elsewhere): every other checkout's map (the main
 * checkout's among them, for a worktree's), read only when a step outside recorded calls meets a file, each file's text
 * read once. A fresh copy each time, since a step takes each origin once.
 */
export function originsFromCheckouts(git: AtlasGit, root: string, self: string | null = null): Elsewhere {
  let others: AtlasMap[] | null = null;
  const byFile = new Map<string, Map<string, string[]>>();
  return (path) => {
    if (!others) {
      const main = self ? loadMap(root) : null;
      others = [...(main ? [main] : []), ...[...checkoutMaps(root)].filter(([key]) => key !== self).map(([, map]) => map)];
    }
    const out = new Map<string, string[]>();
    for (const other of others) {
      const blob = other.files[path];
      if (!blob || !other.lines[path]?.length) continue;
      const key = `${blob}\n${JSON.stringify(other.lines[path])}`;
      if (!byFile.has(key)) {
        const text = git.texts([blob]).get(blob);
        byFile.set(key, typeof text === "string" ? originsByText(text, other.lines[path]) : new Map());
      }
      for (const [line, tags] of byFile.get(key)!) out.set(line, [...(out.get(line) ?? []), ...tags]);
    }
    return out.size ? out : undefined;
  };
}

/**
 * The other checkouts' origins for a fold, only when commits came in since the map last moved (HEAD isn't the commit it
 * knows: a merge or pull outside a recorded call), the one way another checkout's work arrives in a fold. Reading every
 * checkout's map took 200-222 ms here (windows-host, 2026-11-24, 70 checkout maps, 40 MB; scratch time-maps.mjs), so a
 * fold of plain edits made outside recorded calls doesn't pay it.
 */
function originsIfCommitsCame(git: AtlasGit, map: AtlasMap, root: string, checkout: string | null): Elsewhere | undefined {
  const head = git.head()?.commit;
  return head && head !== map.commit ? originsFromCheckouts(git, root, checkout) : undefined;
}

/** The map at a tree: every file and every unit in the code files gets an id. */
export function buildMap(git: AtlasGit, tree: string, commit: string | null, now: string): AtlasMap {
  const started = performance.now();
  const map: AtlasMap = { schema: MAP_SCHEMA, tree, commit, files: tree === EMPTY_TREE ? {} : git.files(tree), ids: {}, lines: {}, lines_since: now };
  const code = Object.entries(map.files).filter(([path]) => languageOf(path));
  const texts = git.texts(code.map(([, blob]) => blob));
  let units = 0;
  for (const path of Object.keys(map.files).sort()) addFile(map, tree, path, now);
  for (const [path, blob] of code.sort(([a], [b]) => (a < b ? -1 : 1))) {
    const text = texts.get(blob);
    if (typeof text !== "string") continue;
    for (const unit of unitsOf(path, text).units) {
      addUnit(map, tree, path, unit, now);
      units++;
    }
  }
  map.built = { at: now, tree, commit, ms: Math.round(performance.now() - started), units, files: Object.keys(map.files).length };
  return map;
}

// --------------------------------------------------------------------------------------------- the index

export interface Located {
  id: string;
  entry: Entry;
}

/** The ids at each place, for the units and files the map holds as units now. */
function index(map: AtlasMap): Map<string, Located[]> {
  const out = new Map<string, Located[]>();
  for (const [id, entry] of Object.entries(map.ids)) {
    if (entry.status !== "unit") continue;
    const here = out.get(entry.path);
    if (here) here.push({ id, entry });
    else out.set(entry.path, [{ id, entry }]);
  }
  return out;
}

/** The file's own id at a path. */
export function fileId(map: AtlasMap, path: string): string | null {
  for (const [id, entry] of Object.entries(map.ids)) if (entry.kind === "file" && entry.status === "unit" && entry.path === path) return id;
  return null;
}

/** The ids of each unit parsed from a file, matched to the map's entries at its path: by name and span, else by name and order. */
export function idsFor(map: AtlasMap, path: string, units: Unit[], at = index(map)): { unit: Unit; ids: string[] }[] {
  // By name, so a file of thousands of units isn't scanned once per unit (measured on django: its test modules).
  const byName = new Map<string, Located[]>();
  for (const l of at.get(path) ?? []) {
    if (l.entry.kind === "file") continue;
    const same = byName.get(l.entry.name);
    if (same) same.push(l);
    else byName.set(l.entry.name, [l]);
  }
  const used = new Set<string>();
  const out = units.map((unit) => {
    const exact = (byName.get(unit.name) ?? []).filter((l) => l.entry.span[0] === unit.span[0] && l.entry.span[1] === unit.span[1]);
    for (const l of exact) used.add(l.id);
    return { unit, ids: exact.map((l) => l.id) };
  });
  for (const item of out) {
    if (item.ids.length) continue;
    const next = (byName.get(item.unit.name) ?? []).filter((l) => !used.has(l.id)).sort((a, b) => a.entry.span[0] - b.entry.span[0])[0];
    if (next) {
      used.add(next.id);
      item.ids = [next.id];
    }
  }
  return out;
}

// --------------------------------------------------------------------------------------------- advancing

export interface Step {
  from: string;
  to: string;
  /** The units of each changed file before and after the step, with their ids. */
  before: Map<string, { unit: Unit; ids: string[] }[]>;
  after: Map<string, { unit: Unit; ids: string[] }[]>;
  /** The file ids at each changed path before the step. */
  fileBefore: Map<string, string>;
  /** Files that didn't parse after the step: their units' ids wait. */
  broken: Set<string>;
  raw: Raw[];
}

function moveTo(entry: Entry, path: string, name: string, kind: string, span: [number, number], tree: string, now: string, why: string): void {
  if (entry.path !== path || entry.name !== name) {
    entry.history = [...(entry.history ?? []), { at: now, tree, from: { path: entry.path, name: entry.name }, to: { path, name }, why }];
  }
  Object.assign(entry, { status: "unit", path, name, kind, span: [...span] });
  delete entry.candidates;
  delete entry.why;
}

/** Moves the map forward from its tree to `to`, reading only the files that changed (and those still waiting to parse). */
export function advance(git: Reads, map: AtlasMap, to: string, now: string, adopt?: Adopt): Step {
  const step: Step = { from: map.tree, to, before: new Map(), after: new Map(), fileBefore: new Map(), broken: new Set(), raw: [] };
  const waiting = map.waiting ?? {};
  if (map.tree === to && !Object.keys(waiting).length) return step;
  const raw = map.tree === to ? [] : git.diff(map.tree, to);
  step.raw = raw;
  const beforeBlobs = new Map<string, string>();
  const afterBlobs = new Map<string, string>();
  const gone = new Set<string>();
  for (const r of raw) {
    if (r.status === "A" || r.status === "C") afterBlobs.set(r.path, r.newBlob);
    else if (r.status === "D") {
      beforeBlobs.set(r.path, r.oldBlob);
      gone.add(r.path);
    } else if (r.status === "R") {
      beforeBlobs.set(r.from as string, r.oldBlob);
      afterBlobs.set(r.path, r.newBlob);
      gone.add(r.from as string);
    } else {
      beforeBlobs.set(r.path, r.oldBlob);
      afterBlobs.set(r.path, r.newBlob);
    }
  }
  for (const [path, blob] of Object.entries(waiting)) {
    if (blob) beforeBlobs.set(path, blob);
    else beforeBlobs.delete(path);
    if (!afterBlobs.has(path) && !gone.has(path) && map.files[path]) afterBlobs.set(path, map.files[path] as string);
  }
  const at = index(map);
  for (const path of new Set([...beforeBlobs.keys(), ...afterBlobs.keys(), ...gone])) {
    const id = at.get(path)?.find((l) => l.entry.kind === "file")?.id;
    if (id) step.fileBefore.set(path, id);
  }
  const code = (m: Map<string, string>) => [...m].filter(([path]) => languageOf(path));
  const texts = git.texts([...code(beforeBlobs), ...code(afterBlobs)].map(([, blob]) => blob));
  const parse = (path: string, blob: string) => {
    const text = texts.get(blob);
    if (typeof text !== "string") return null;
    return git.parse ? git.parse(path, blob, text) : unitsOf(path, text);
  };

  // After: the units of each changed code file; a file that doesn't parse waits, its ids untouched.
  const afterUnits = new Map<string, Unit[]>();
  for (const [path, blob] of code(afterBlobs)) {
    const parsed = parse(path, blob);
    if (!parsed) continue;
    if (parsed.broken) step.broken.add(path);
    else afterUnits.set(path, parsed.units);
  }
  const known = new Set<string>();
  const stored: { path: string; unit: Unit; ids: string[] }[] = [];
  for (const [path, blob] of code(beforeBlobs)) {
    if (step.broken.has(path)) continue;
    const parsed = parse(path, blob);
    if (!parsed) continue;
    const matched = idsFor(map, path, parsed.units, at);
    step.before.set(path, matched);
    for (const { unit, ids } of matched) {
      known.add(key(path, unit.name));
      if (ids.length) stored.push({ path, unit, ids });
    }
  }
  const replaced = (path: string) => {
    const old = beforeBlobs.get(path);
    return !!old && afterBlobs.has(path) && raw.some((r) => r.path !== path && ["A", "C", "R"].includes(r.status) && r.newBlob === old);
  };

  // Each id's body before the step: an id lost in it is kept from another checkout only when that one changed it.
  const prior = new Map<string, string[]>();
  for (const { unit, ids } of stored) for (const id of ids) prior.set(id, unit.body);

  // The rule for each unit before, parents first so a method can be found under its class's new place.
  stored.sort((a, b) => a.unit.name.split(".").length - b.unit.name.split(".").length);
  const answers = new Map<string, Answer>();
  const parentAt = new Map<string, { path: string; name: string } | null>();
  for (const { path, unit, ids } of stored) {
    const parent = unit.parent ? parentAt.get(key(path, unit.parent)) : undefined;
    const answer = resolve(
      { path, name: unit.name, short: unit.short, kind: unit.kind, ...(unit.head !== undefined ? { head: unit.head } : {}), body: unit.body, ...(unit.nth ? { nth: unit.nth } : {}), ...(parent ? { parentAt: parent } : {}) },
      known,
      afterUnits,
      replaced,
    );
    for (const id of ids) answers.set(id, answer);
    parentAt.set(key(path, unit.name), answer.status === "unit" ? { path: answer.found.path, name: answer.found.unit.name } : null);
  }
  const claims = new Map<Unit, string[]>();
  const claim = (unit: Unit, id: string) => claims.set(unit, [...(claims.get(unit) ?? []), id]);
  for (const [id, answer] of answers) {
    if (answer.status !== "unit") continue;
    const { path, unit } = answer.found;
    const entry = map.ids[id] as Entry;
    moveTo(entry, path, unit.name, unit.kind, unit.span, to, now, answer.why);
    // A continuation the rule doesn't confirm (a rewrite) says so where the id is asked about.
    if (/rewritten|not confirmed/.test(answer.why)) entry.why = answer.why;
    claim(unit, id);
  }
  for (const [id, answer] of answers) {
    if (answer.status === "unit") continue;
    const entry = map.ids[id] as Entry;
    if (answer.status === "lost") {
      Object.assign(entry, { status: "lost", why: answer.why });
      continue;
    }
    const candidates = answer.found.map(({ path, unit }) => {
      const owner = claims.get(unit)?.[0];
      if (owner) return owner;
      const minted = addUnit(map, to, path, unit, now, id, adopt, prior);
      claim(unit, minted);
      return minted;
    });
    Object.assign(entry, { status: "ambiguous", candidates, why: answer.why });
  }
  for (const [path, units] of afterUnits) {
    for (const unit of units) if (!claims.has(unit)) claim(unit, addUnit(map, to, path, unit, now, undefined, adopt, prior));
    step.after.set(path, units.map((unit) => ({ unit, ids: claims.get(unit) ?? [] })));
  }

  // Files: a rename moves the file's id; a delete loses it; a file whose old content moved whole elsewhere (D1)
  // gives its id to the new path and gets a new one.
  const fileMoves = new Map<string, string>();
  for (const r of raw) {
    if (r.status === "R" && r.from) fileMoves.set(r.from, r.path);
    if ((r.status === "M" || r.status === "T") && replaced(r.path)) {
      const target = raw.find((o) => o.path !== r.path && ["A", "C", "R"].includes(o.status) && o.newBlob === r.oldBlob);
      if (target) fileMoves.set(r.path, target.path);
    }
  }
  const fileIds = new Map<string, string>();
  for (const [from, path] of fileMoves) {
    const id = step.fileBefore.get(from);
    if (!id) continue;
    moveTo(map.ids[id] as Entry, path, path, "file", [1, 1], to, now, `git: ${from} became ${path}`);
    fileIds.set(path, id);
  }
  for (const r of raw) {
    const id = step.fileBefore.get(r.path);
    if (r.status === "D" && id && !fileMoves.has(r.path)) Object.assign(map.ids[id] as Entry, { status: "lost", why: "the file was deleted" });
  }
  for (const r of raw) {
    if (r.status === "D") delete map.files[r.path];
    else {
      if (r.status === "R" && r.from && !afterBlobs.has(r.from)) delete map.files[r.from];
      map.files[r.path] = r.newBlob;
    }
  }
  for (const r of raw) {
    if (r.status === "D" || fileIds.has(r.path)) continue;
    const stays = (r.status === "M" || r.status === "T") && !fileMoves.has(r.path) && step.fileBefore.has(r.path);
    if (!stays) addFile(map, to, r.path, now, adopt);
  }

  // The wait: a file that doesn't parse keeps the blob of its last version that did.
  const nextWaiting: Record<string, string> = {};
  for (const path of step.broken) nextWaiting[path] = waiting[path] ?? beforeBlobs.get(path) ?? "";
  if (Object.keys(nextWaiting).length) map.waiting = nextWaiting;
  else delete map.waiting;
  map.tree = to;
  return step;
}

/**
 * Moves the map through several trees in turn (the commits a pull brought in), their diffs and code texts read up front
 * in one git call each. The step returned spans them all: each file's units before its first change and after its last.
 */
export function stepThrough(git: AtlasGit, map: AtlasMap, trees: string[], now: string, adopt?: Adopt): Step {
  const path = [map.tree, ...trees].filter((t, i, all) => i === 0 || t !== all[i - 1]);
  const pairs: [string, string][] = path.slice(1).map((t, i) => [path[i] as string, t]);
  const reads = new Prefetched(git, git.diffs(pairs));
  const whole: Step = { from: map.tree, to: map.tree, before: new Map(), after: new Map(), fileBefore: new Map(), broken: new Set(), raw: [] };
  for (const [, to] of pairs) {
    const step = advance(reads, map, to, now, adopt);
    for (const [p, units] of step.before) if (!whole.before.has(p)) whole.before.set(p, units);
    for (const [p, units] of step.after) whole.after.set(p, units);
    for (const [p, id] of step.fileBefore) if (!whole.fileBefore.has(p)) whole.fileBefore.set(p, id);
    whole.broken = step.broken;
    whole.raw.push(...step.raw);
    whole.to = to;
  }
  return whole;
}

/**
 * A step made outside any recorded call (folded in before the next change, after a commit, before an edit or a
 * command): ids move as in any step, and the lines it wrote are "" (written outside recorded sessions), unless another
 * checkout's map says which recorded change wrote them (`elsewhere`: a worktree's work merged here outside a recorded
 * call).
 */
export function fold(git: AtlasGit, map: AtlasMap, to: string, now: string, adopt?: Adopt, elsewhere?: Elsewhere): Step {
  const from = map.tree;
  const step = advance(git, map, to, now, adopt);
  const kept = (path: string | null | undefined) => !!path && (!!map.lines[path] || !!elsewhere?.(path));
  if (from !== to && step.raw.some((r) => kept(r.path) || kept(r.from))) trackLines(map, git.patch(from, to), "", elsewhere);
  return step;
}

// ------------------------------------------------------------------------------------------- where is it

export type Where =
  | { status: "unit"; id: string; place: Place; why?: string; history?: Move[] }
  | { status: "ambiguous"; id: string; place: Place; candidates: (Place & { id: string })[]; why: string }
  | { status: "lost"; id: string; place: Place; why: string }
  | { status: "unknown"; id: string; why: string };

const placeOf = (e: Entry): Place => ({ path: e.path, name: e.name, kind: e.kind, span: e.span });

/** Where an id is now: its place, the places it may be (ambiguous), or lost; said with the reason. */
export function locate(map: AtlasMap, id: string): Where {
  const entry = map.ids[id];
  if (!entry) return { status: "unknown", id, why: "the map has no such id" };
  if (entry.status === "unit") {
    const waits = map.waiting?.[entry.path] !== undefined;
    const why = waits ? "its file doesn't parse yet (mid-edit): this is its last known place" : entry.why;
    return {
      status: "unit",
      id,
      place: placeOf(entry),
      ...(why ? { why } : {}),
      ...(entry.history ? { history: entry.history } : {}),
    };
  }
  if (entry.status === "lost") return { status: "lost", id, place: placeOf(entry), why: entry.why ?? "" };
  const candidates: (Place & { id: string })[] = [];
  const seen = new Set<string>([id]);
  const walk = (ids: string[]) => {
    for (const c of ids) {
      if (seen.has(c)) continue;
      seen.add(c);
      const e = map.ids[c];
      if (e?.status === "unit") candidates.push({ id: c, ...placeOf(e) });
      else if (e?.status === "ambiguous") walk(e.candidates ?? []);
    }
  };
  walk(entry.candidates ?? []);
  if (!candidates.length) return { status: "lost", id, place: placeOf(entry), why: `${entry.why ?? "ambiguous"}; and every unit it may have been is gone since` };
  return { status: "ambiguous", id, place: placeOf(entry), candidates, why: entry.why ?? "" };
}

// ------------------------------------------------------------------------------------------- line origins

/** The spans of the units (not files) the map holds as units in a file now. */
function unitSpans(map: AtlasMap, path: string): [number, number][] {
  return Object.values(map.ids)
    .filter((e) => e.status === "unit" && e.kind !== "file" && e.path === path)
    .map((e) => e.span);
}

/**
 * Where the lines of a code id came from: for a unit its span, for a file's own id its lines outside any unit. Counts by
 * origin (a recorded change's id, or "" for written outside recorded sessions); null when the id isn't a unit now.
 */
export function origins(map: AtlasMap, id: string): { origins: Map<string, number>; lines: number } | null {
  const entry = map.ids[id];
  if (!entry || entry.status !== "unit") return null;
  if (entry.kind === "file") {
    const spans = unitSpans(map, entry.path);
    const blob = map.files[entry.path];
    const total = blob ? lineCount(map, entry.path) : 0;
    const got = originsIn(map, entry.path, 1, total, (line) => spans.some(([a, b]) => line >= a && line <= b));
    return { origins: got, lines: [...got.values()].reduce((a, b) => a + b, 0) };
  }
  const got = originsIn(map, entry.path, entry.span[0], entry.span[1]);
  return { origins: got, lines: entry.span[1] - entry.span[0] + 1 };
}

/** How many lines of a file the line origins know of (the file's length is past the last kept run otherwise). */
function lineCount(map: AtlasMap, path: string): number {
  return (map.lines[path] ?? []).reduce((a, [, n]) => a + n, 0);
}

/** The lines of a code id (its span, or for a file its lines outside units) that a change wrote. */
export function coveredLines(map: AtlasMap, id: string, change: string): number[] {
  const entry = map.ids[id];
  if (!entry || entry.status !== "unit") return [];
  const runs = map.lines[entry.path] ?? [];
  const out: number[] = [];
  let line = 1;
  const spans = entry.kind === "file" ? unitSpans(map, entry.path) : [];
  for (const [tag, n] of runs) {
    for (let i = 0; i < n; i++, line++) {
      if (tag !== change) continue;
      if (entry.kind === "file" ? spans.some(([a, b]) => line >= a && line <= b) : line < entry.span[0] || line > entry.span[1]) continue;
      out.push(line);
    }
  }
  return out;
}

/**
 * What a link covers now: "live" (some of the lines its change wrote are still in the unit), "history" (all replaced
 * since: by later recorded changes, named, or outside recorded sessions), "removal" (its change only took lines out:
 * it stays while the unit does), "untracked" (made before lines were kept: what it covers isn't on record), or "gone"
 * (the id isn't a unit now: where it is, is locate's answer).
 */
export type LinkState =
  | { state: "live"; covered: number[]; wrote: number }
  | { state: "history"; wrote: number; by: string[] }
  | { state: "removal" }
  | { state: "untracked" }
  | { state: "gone" };

export function linkState(map: AtlasMap, id: string, link: Link, changedAt: (change: string) => string | undefined = () => undefined): LinkState {
  const entry = map.ids[id];
  if (!entry || entry.status !== "unit") return { state: "gone" };
  if (link.wrote === undefined) return { state: "untracked" };
  if (link.wrote === 0) return { state: "removal" };
  const covered = coveredLines(map, id, link.change);
  if (covered.length) return { state: "live", covered, wrote: link.wrote };
  // Who replaced them: recorded changes made after it that have lines there now; none means outside recorded sessions.
  const now = origins(map, id)?.origins ?? new Map<string, number>();
  const by = [...now.keys()].filter((tag) => tag && tag !== link.change && (changedAt(tag) ?? link.at) >= link.at);
  return { state: "history", wrote: link.wrote, by };
}

// ------------------------------------------------------------------------------------------- per change

function innermost(units: { unit: Unit; ids: string[] }[], line: number): { unit: Unit; ids: string[] } | null {
  let best: { unit: Unit; ids: string[] } | null = null;
  for (const u of units) {
    if (line < u.unit.span[0] || line > u.unit.span[1]) continue;
    if (!best || u.unit.span[1] - u.unit.span[0] < best.unit.span[1] - best.unit.span[0]) best = u;
  }
  return best;
}

function changeUnits(map: AtlasMap, step: Step, patch: string): { units: ChangeUnit[]; note?: string } {
  const ids: string[] = [];
  const added = new Map<string, number>();
  const add = (id: string | null | undefined, wrote = 0) => {
    if (!id) return;
    if (!ids.includes(id)) ids.push(id);
    added.set(id, (added.get(id) ?? 0) + wrote);
  };
  const waiting: string[] = [];
  for (const f of changedLines(patch)) {
    if (f.to && step.broken.has(f.to)) waiting.push(f.to);
    const after = f.to ? (step.after.get(f.to) ?? []) : [];
    const before = f.from ? (step.before.get(f.from) ?? []) : [];
    for (const line of f.added) {
      // A line of spaces carries no code: outside a unit it puts nothing on the file's id (the audit's L51: the blank
      // line before a new function tied the whole file to its item).
      const text = f.addedText.get(line) ?? "";
      const u = f.to && !step.broken.has(f.to) ? innermost(after, line) : null;
      if (u?.ids.length) u.ids.forEach((id) => add(id, text.trim() ? 1 : 0));
      else if (f.to && text.trim()) add(fileId(map, f.to), 1);
    }
    for (const line of f.old) {
      const u = f.from ? innermost(before, line) : null;
      if (u?.ids.length) u.ids.forEach((id) => add(id));
      else if (f.from) add(step.fileBefore.get(f.from));
    }
    if (f.status !== "M" || (!f.added.length && !f.old.length)) {
      if (f.from) add(step.fileBefore.get(f.from));
      if (f.to) add(fileId(map, f.to));
    }
  }
  const units = ids.map((id): ChangeUnit => {
    const e = map.ids[id] as Entry;
    return {
      id,
      kind: e.kind,
      name: e.name,
      path: e.path,
      ...(e.status !== "unit" ? { gone: true as const } : {}),
      ...(e.status === "ambiguous" ? { ambiguous: true as const } : {}),
      added: added.get(id) ?? 0,
    };
  });
  const note = waiting.length ? `${waiting.join(", ")} ${waiting.length === 1 ? "doesn't" : "don't"} parse yet (mid-edit): the ids of the units in it wait until it does` : undefined;
  return { units, ...(note ? { note } : {}) };
}

// -------------------------------------------------------------------------------------------------- lock

const sleeper = new Int32Array(new SharedArrayBuffer(4));
/** How often a waiting hook looks at the lock again: a poll interval, not a limit. */
const POLL_MS = 25;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes the map's lock, waiting while another live process holds it, until `until` (ms since the epoch). */
export function lock(root: string, until: number, name = "lock"): (() => void) | null {
  const dir = atlasDir(root);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  const mine = join(dir, `lock.${process.pid}.${Date.now()}`);
  writeFileSync(mine, String(process.pid));
  try {
    for (;;) {
      try {
        linkSync(mine, file); // atomic: fails when the lock is held, and the lock always holds a pid
        return () => rmSync(file, { force: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      let holder = 0;
      try {
        holder = Number(readFileSync(file, "utf8"));
      } catch {
        continue; // released meanwhile
      }
      if (!holder || !alive(holder)) {
        rmSync(file, { force: true });
        continue;
      }
      if (Date.now() >= until) return null;
      Atomics.wait(sleeper, 0, 0, POLL_MS);
    }
  } finally {
    rmSync(mine, { force: true });
  }
}

// ------------------------------------------------------------------------------------------- corrections

/**
 * Applies the corrections on record that this map hasn't applied yet (corrections.ts says what each kind does). One
 * that can't apply now (an id the map doesn't have) waits, and is tried again at the next load.
 */
export function applyCorrections(map: AtlasMap, corrections: Correction[], now: string): string[] {
  const done = new Set(map.corrected ?? []);
  const applied: string[] = [];
  for (const c of corrections) {
    if (done.has(c.id)) continue;
    const said = `corrected by ${c.who} (${c.id}, ${c.at}): ${c.why}`;
    const entry = map.ids[c.code];
    if (c.kind === "unlink") {
      applied.push(c.id);
      continue;
    }
    if (!entry) continue;
    if (c.kind === "is") {
      const target = map.ids[c.unit];
      if (!target || target.status !== "unit" || c.unit === c.code) continue;
      moveTo(entry, target.path, target.name, target.kind, target.span, map.tree, now, said);
      entry.why = said;
      Object.assign(target, { status: "lost", why: `${said}; this code is ${c.code}` });
      delete target.candidates;
    } else if (c.kind === "lost") {
      if (entry.status === "unit") {
        const place = { ...entry, span: [...entry.span] as [number, number] };
        const id = mint(map, map.tree, place.path, place.kind, place.name, 0);
        map.ids[id] = { status: "unit", path: place.path, name: place.name, kind: place.kind, span: place.span, since: map.tree, since_at: now, why: `given its own id when ${c.code} was ${said}` };
      }
      Object.assign(entry, { status: "lost", why: said });
      delete entry.candidates;
    }
    applied.push(c.id);
  }
  if (applied.length) map.corrected = [...done, ...applied];
  return applied;
}

// ----------------------------------------------------------------------------------------------- entry points

/** The lock of a checkout's map (the main checkout's is "lock"). */
export const mapLock = (checkout: string | null) => (checkout ? `lock-${checkout}` : "lock");

/**
 * The map, built at HEAD when there is none (or it doesn't fit its schema: the file is kept beside it, and the note says
 * what was wrong). Another checkout's first map is a copy of the main checkout's, when there is one, so the code already
 * there keeps its ids; the next step moves it to that checkout's tree. Corrections are applied.
 */
export function ensureMap(git: AtlasGit, root: string, now: string, checkout: string | null = null): { map: AtlasMap; note?: string; built?: boolean } {
  let problem: string | null = null;
  try {
    const map = readMapFile(root, checkout, now);
    if (map) {
      applyCorrections(map, safeCorrections(root), now);
      return { map };
    }
  } catch (error) {
    problem = (error as Error).message;
    const file = mapFile(root, checkout);
    try {
      renameSync(file, `${file}.invalid-${now.replace(/[:.]/g, "-")}`);
    } catch {
      // it stays; the rebuilt map is saved over it
    }
  }
  if (checkout && !problem) {
    const main = loadMap(root);
    if (main) return { map: { ...main, built: undefined, checkout: git.project.replace(/\\/g, "/") } as AtlasMap };
  }
  const head = git.head();
  const built = buildMap(git, head?.tree ?? EMPTY_TREE, head?.commit ?? null, now);
  applyCorrections(built, safeCorrections(root), now);
  log(root, { at: now, event: "build", tree: built.tree, ms: built.built?.ms, units: built.built?.units, files: built.built?.files });
  return { map: built, built: true, ...(problem ? { note: `the map was refused (${problem}), so it was rebuilt at HEAD and the refused file kept beside it` } : {}) };
}

export function saveMap(root: string, map: AtlasMap, checkout: string | null = null): void {
  const problems = mapProblems(map);
  if (problems.length) throw new SchemaError(mapFile(root, checkout), problems);
  save(mapFile(root, checkout), map);
}

/**
 * Takes the changes the records hold as pulls off the line origins of every checkout's map: a pull writes no one's
 * lines. `pulls` maps a change id to the files it pulled, or null for all of them (a whole pull). Found live 2026-11-24:
 * a call during which main was pulled, recorded before pulls were marked, kept every pulled line tagged as its own after
 * `sieve tie-old` marked it a pull, so Sieve credited it with code it never touched, and carrying origins between
 * checkouts spread the tags. Raw map files are read and written (corrections stay out of them), each under its lock.
 * Returns how many lines were taken off.
 */
export function untagPulls(root: string, pulls: Map<string, Set<string> | null>, until = Infinity): number {
  if (!pulls.size) return 0;
  let taken = 0;
  const keys: (string | null)[] = [null, ...(existsSync(checkoutsDir(root)) ? readdirSync(checkoutsDir(root)) : [])];
  for (const key of keys) {
    const release = lock(root, until, mapLock(key));
    if (!release) continue;
    try {
      let map: AtlasMap | null;
      try {
        map = readMapFile(root, key);
      } catch {
        continue; // a map that doesn't fit is rebuilt by its next writer
      }
      if (!map) continue;
      let changed = false;
      for (const [path, runs] of Object.entries(map.lines)) {
        if (!runs.some(([tag]) => pulls.has(tag) && (pulls.get(tag) === null || pulls.get(tag)!.has(path)))) continue;
        const tags = expand(runs).map((tag) => {
          const files = pulls.get(tag);
          if (!pulls.has(tag) || (files !== null && !files!.has(path))) return tag;
          taken++;
          return "";
        });
        const kept = compress(tags);
        if (kept.length) map.lines[path] = kept;
        else delete map.lines[path];
        changed = true;
      }
      if (changed) saveMap(root, map, key);
    } finally {
      release();
    }
  }
  return taken;
}

/**
 * Gives back origins lost when work came in from another checkout before origins were carried across (found live
 * 2026-11-24: lines a worktree's recorded change wrote, merged and pulled into the main checkout that morning, still in
 * the file, credited to no one, so Sieve said the change's lines were "replaced since, outside recorded sessions").
 * In the main checkout's map, each line credited to no one takes, by the same rule as a pull does now (trackLines), the
 * origin another checkout's map keeps for the same text in the same file, one origin carried once, but only the origin
 * of a change whose work reached the main checkout: one carried by a commit in its history (`merged`). Work tried in a
 * worktree and thrown away never did, and a run on this repo's maps without that test credited 634,891 lines across 78
 * maps (2026-11-24). Then the lines given back are joined by the wordless lines around them (fillWordless). A pull's own
 * tags are never carried. The raw map file, under its lock. Safe to run again. Returns how many lines got an origin.
 */
export function restoreOrigins(project: string, root: string, repo: Repo, merged: Set<string>, pulls: Map<string, Set<string> | null> = new Map(), until = Infinity): number {
  if (!merged.size) return 0;
  const git = new AtlasGit(project, root, repo);
  const keys: (string | null)[] = [null, ...(existsSync(checkoutsDir(root)) ? readdirSync(checkoutsDir(root)) : [])];
  const all = new Map<string | null, AtlasMap>();
  for (const key of keys) {
    try {
      const m = readMapFile(root, key);
      if (m) all.set(key, m);
    } catch {
      // a map that doesn't fit is rebuilt by its next writer
    }
  }
  const isPull = (tag: string, path: string) => pulls.has(tag) && (pulls.get(tag) === null || pulls.get(tag)!.has(path));
  const texts = new Map<string, string | null>();
  const textOf = (blob: string) => {
    if (!texts.has(blob)) texts.set(blob, git.texts([blob]).get(blob) ?? null);
    return texts.get(blob)!;
  };
  let restored = 0;
  for (const key of [null]) {
    const self = all.get(key);
    if (!self) continue;
    const release = lock(root, until, mapLock(key));
    if (!release) continue;
    try {
      const map = readMapFile(root, key);
      if (!map) continue;
      let changed = false;
      for (const [path, blob] of Object.entries(map.files)) {
        const sources = [...all].filter(([k, m]) => k !== key && m.lines[path]?.length && m.files[path]);
        if (!sources.length) continue;
        const text = textOf(blob);
        if (typeof text !== "string") continue;
        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        const tags = expand(map.lines[path]);
        while (tags.length < lines.length) tags.push("");
        const open = lines.map((_, i) => i + 1).filter((n) => !tags[n - 1]);
        if (!open.length) continue;
        const there = new Map<string, string[]>();
        for (const [, m] of sources) {
          const t = textOf(m.files[path]!);
          if (typeof t !== "string") continue;
          for (const [line, origins] of originsByText(t, m.lines[path])) {
            const kept = origins.filter((o) => merged.has(o) && !isPull(o, path));
            if (kept.length) there.set(line, [...(there.get(line) ?? []), ...kept]);
          }
        }
        if (!there.size) continue;
        let got = 0;
        for (const n of open) {
          const origin = there.get(lines[n - 1]!.trim())?.shift();
          if (origin && /[A-Za-z]/.test(lines[n - 1]!)) {
            tags[n - 1] = origin;
            got++;
          }
        }
        if (!got) continue;
        const before = tags.filter(Boolean).length;
        fillWordless(tags, { added: open, addedText: new Map(open.map((n) => [n, lines[n - 1]!])) });
        restored += got + tags.filter(Boolean).length - before;
        map.lines[path] = compress(tags);
        changed = true;
      }
      if (changed) saveMap(root, map, key);
    } finally {
      release();
    }
  }
  return restored;
}

/** SessionStart, in the background: the map at HEAD, once per repository. */
export function buildOnce(config: Config, project: string, root: string, repo: Repo, now: string): AtlasMap | null {
  if (!atlasOn(config) || loadMap(root)) return null;
  const release = lock(root, Infinity);
  if (!release) return null;
  try {
    if (loadMap(root)) return null;
    const { map } = ensureMap(new AtlasGit(project, root, repo), root, now);
    markTests(config, map);
    saveMap(root, map);
    return map;
  } finally {
    release();
  }
}

/**
 * The commits a change brought in, as trees to step through: when the map's commit was HEAD's before the change (its tree
 * the change's before-tree) and HEAD moved forward along first parents by more than one commit. Null otherwise.
 */
function broughtIn(git: AtlasGit, map: AtlasMap, before: string): string[] | null {
  if (!map.commit || map.tree !== before) return null;
  const head = git.head();
  if (!head || head.commit === map.commit) return null;
  if (git.treeOf(map.commit) !== before) return null;
  const chain = git.chain(map.commit, head.commit);
  if (!chain || chain.length < 2) return null;
  const trees = git.treesOf(chain);
  return trees.every((t): t is string => !!t) ? trees : null;
}

/**
 * A recorded change: the map moves forward to the change's after-tree (first to its before-tree, when changes were made
 * outside any call; through each commit, when the change brought several in), the change's lines get its id, and the
 * change gets the ids of the units it changed. Links for items it was tied to are added. Waits for the map's lock until
 * `until`.
 */
export function recordChange(
  config: Config,
  project: string,
  root: string,
  repo: Repo,
  change: { id: string; at: string; before: string; after: string; patch: string; pull?: boolean; pulledPatch?: string },
  until: number,
  now: string,
  items: string[] = [],
  checkout: string | null = null,
): { units?: ChangeUnit[]; note?: string } {
  if (!atlasOn(config)) return {};
  const release = lock(root, until, mapLock(checkout));
  if (!release) return { note: "the map was busy for the hook's whole time limit, so this change has no ids; the next change catches the map up" };
  try {
    const started = performance.now();
    const git = new AtlasGit(project, root, repo);
    const { map, note } = ensureMap(git, root, now, checkout);
    const adopt = adoptFromCheckouts(git, root, checkout);
    const elsewhere = originsFromCheckouts(git, root, checkout);
    if (map.tree !== change.before) fold(git, map, change.before, now, adopt, originsIfCommitsCame(git, map, root, checkout));
    const commits = broughtIn(git, map, change.before);
    const step = commits ? stepThrough(git, map, [...commits, change.after], now, adopt) : advance(git, map, change.after, now, adopt);
    // A pull's lines (changes.pullOf) were written elsewhere, by the commits it brought in: not the call's; where another
    // checkout's recorded changes wrote them (a worktree's branch merged here), theirs.
    // Part of a call that was a pull (changes.ts `pulled`): those files' lines are no one's, as a pull's are.
    if (change.pulledPatch) trackLines(map, change.pulledPatch, "", elsewhere);
    trackLines(map, change.patch, change.pull ? "" : change.id, change.pull ? elsewhere : undefined);
    const got = changeUnits(map, step, change.patch);
    // A change that brings the tree to HEAD's (a pull or merge, with no git commit command) names HEAD's commit.
    const head = git.head();
    if (head && head.tree === map.tree) map.commit = head.commit;
    markTests(config, map);
    saveMap(root, map, checkout);
    if (items.length && got.units.length) {
      const ids = [...new Set(got.units.map((u) => u.id))];
      const wrote = Object.fromEntries(got.units.map((u) => [u.id, u.added ?? 0]));
      const busy = addLinks(root, items.map((item) => ({ ids, item, change: change.id, at: change.at, wrote })), until);
      if (busy) got.note = [got.note, busy].filter(Boolean).join("; ");
    }
    log(root, { at: now, event: "change", ...(checkout ? { checkout } : {}), from: step.from, to: step.to, ...(commits ? { commits: commits.length } : {}), files: step.raw.length, ms: Math.round(performance.now() - started) });
    const notes = [note, got.note].filter(Boolean).join("; ");
    return { units: got.units, ...(notes ? { note: notes } : {}) };
  } finally {
    release();
  }
}

/**
 * Links added under the code ids given (a change tied to its items as it is made, or later by the commit that carried
 * it). Links are shared by every checkout's map, so they have a lock of their own; a note when it stayed busy. A link
 * already there (same item and change on the id) is kept as it is.
 */
export function addLinks(root: string, links: NewLink[], until: number): string | undefined {
  const done = lock(root, until, "lock-links");
  if (!done) return "the links were busy for the hook's whole time limit, so this change's link to its item wasn't kept";
  try {
    const all = storedLinks(root);
    for (const l of links) {
      for (const id of l.ids) {
        const list = (all[id] ??= []);
        if (list.some((x) => x.item === l.item && x.change === l.change)) continue;
        const wrote = l.wrote?.[id];
        list.push({ item: l.item, change: l.change, at: l.at, ...(wrote !== undefined ? { wrote } : {}) });
      }
    }
    saveLinks(root, all);
    return undefined;
  } finally {
    done();
  }
}

/** Takes out the links made through the given changes (for the given items only, when named); a note when busy. */
export function removeLinks(root: string, changes: Set<string>, items: Set<string> | null, until: number): string | undefined {
  const done = lock(root, until, "lock-links");
  if (!done) return "the links were busy for the hook's whole time limit, so these links weren't taken out";
  try {
    const all = storedLinks(root);
    for (const [id, refs] of Object.entries(all)) {
      const kept = refs.filter((r) => !(changes.has(r.change) && (!items || items.has(r.item))));
      if (kept.length) all[id] = kept;
      else delete all[id];
    }
    saveLinks(root, all);
    return undefined;
  } finally {
    done();
  }
}

/** After a git commit: the map moves forward to the working tree after it, and notes the commit. */
export function afterCommit(config: Config, project: string, root: string, repo: Repo, tree: string, until: number, now: string, checkout: string | null = null): void {
  if (!atlasOn(config)) return;
  const release = lock(root, until, mapLock(checkout));
  if (!release) return; // the next change or commit catches up
  try {
    const started = performance.now();
    const git = new AtlasGit(project, root, repo);
    const { map } = ensureMap(git, root, now, checkout);
    const step = fold(git, map, tree, now, adoptFromCheckouts(git, root, checkout), originsIfCommitsCame(git, map, root, checkout));
    map.commit = git.head()?.commit ?? map.commit;
    markTests(config, map);
    saveMap(root, map, checkout);
    log(root, { at: now, event: "commit", ...(checkout ? { checkout } : {}), commit: map.commit, from: step.from, to: step.to, files: step.raw.length, ms: Math.round(performance.now() - started) });
  } finally {
    release();
  }
}

/**
 * The map caught up to a tree (the working tree's snapshot) outside any recorded call: built at HEAD first when there
 * is none. For the commands, and before an edit of a file the map last saw in another version. Null when the map was
 * busy until `until`.
 */
export function catchUp(
  config: Config | null,
  project: string,
  root: string,
  repo: Repo,
  tree: () => string,
  now: string,
  until = Infinity,
  checkout: string | null = null,
): { map: AtlasMap; built?: AtlasMap["built"]; note?: string } | null {
  const release = lock(root, until, mapLock(checkout));
  if (!release) return null;
  try {
    const git = new AtlasGit(project, root, repo);
    const got = ensureMap(git, root, now, checkout);
    fold(git, got.map, tree(), now, adoptFromCheckouts(git, root, checkout), originsIfCommitsCame(git, got.map, root, checkout));
    if (config) markTests(config, got.map);
    saveMap(root, got.map, checkout);
    return { map: got.map, ...(got.built ? { built: got.map.built } : {}), ...(got.note ? { note: got.note } : {}) };
  } finally {
    release();
  }
}

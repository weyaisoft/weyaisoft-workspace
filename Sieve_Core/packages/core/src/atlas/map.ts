/**
 * SemAtlas's map (docs/design/core-config.md, "SemAtlas as an extension"; "Making decision-to-code robust", step 4).
 *
 * Every unit (units.ts) and every file has a lasting id. The map, in the state folder (atlas/map.json), says where each
 * id is at the tree it was last moved to: a unit (its place), ambiguous (the ids of the units that may be it, and why)
 * or lost (its last place, and why). It is built once at HEAD, then moved forward one step per recorded change (the
 * change memory's before and after trees) and after each commit, reading only the files that step changed. Per change,
 * not per commit, because the reference's link work showed the contract alone loses an edit followed by a move (M4's
 * EM case). Changes made outside any call (the owner's own edits) are folded into the next step.
 *
 * Ids are 12 hex digits of sha1(tree, path, kind, name, place among same-named units), as the reference minted them
 * (sha1 of revision, path and name), so a map rebuilt at the same tree gives the same ids. Nothing is written into
 * any source file.
 *
 * Each change gets the ids of the units its changed lines are in (the innermost unit; the file's id for a line outside
 * any unit, and for a file added, deleted or renamed). A change tied to an approved item adds the link to
 * atlas/links.json, so the items tied to a unit can be found before it is edited (parts/atlas.ts).
 *
 * The map is changed by one process at a time (atlas/lock, holding the pid; a lock whose process is gone is taken
 * over). A hook waits for it within its own time limit (hooks.json, claude_code); past that the step is left to the
 * next one, which catches the map up, and the change says so.
 *
 * Other checkouts of the repository (git worktrees, checkout.ts) each have their own map, under atlas/checkouts/,
 * started as a copy of the main checkout's (so code already there keeps its ids) and moved by that checkout's changes.
 * When the main checkout's map meets code that is new to it, and another checkout's map already gave that code an id
 * (same path, kind and name, and the same body), the id is kept: work done in a worktree and brought back by a merge
 * or pull keeps its ids, and so the links made while it was done. Links are shared by all checkouts.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../config.js";
import { itemId } from "../parts/readback.js";
import { run, snapshotEnv, type Repo } from "../repo.js";
import { load, save } from "../state.js";
import { key, resolve, type Answer } from "./identity.js";
import { languageOf, unitsOf, type Unit } from "./units.js";

export const SCHEMA = "sieve-atlas/1";
/** git's empty tree (the id of a tree with nothing in it): the map of a repository with no commit yet starts from it. */
export const EMPTY_TREE = createHash("sha1").update("tree 0\0").digest("hex");

export interface Place {
  path: string;
  name: string;
  kind: string;
  span: [number, number];
}

export interface Move {
  at: string;
  tree: string;
  from: { path: string; name: string };
  to: { path: string; name: string };
  why: string;
}

export interface Entry extends Place {
  status: "unit" | "ambiguous" | "lost";
  /** The tree it was first given an id at, and when. */
  since: string;
  since_at: string;
  /** The ids of the units that may be it, when ambiguous. */
  candidates?: string[];
  why?: string;
  /** The ambiguous id this unit was given an id for, as one of its candidates. */
  from?: string;
  /** Test code (pattern atlas.test_path). */
  test?: true;
  history?: Move[];
}

export interface AtlasMap {
  schema: string;
  tree: string;
  commit: string | null;
  built?: { at: string; tree: string; commit: string | null; ms: number; units: number; files: number };
  /** Every file at the tree, with its blob. */
  files: Record<string, string>;
  /** For another checkout's map (a git worktree): the project's folder in it. */
  checkout?: string;
  /** Files that didn't parse at the last step: the blob of their last version that did ("" for none). */
  waiting?: Record<string, string>;
  ids: Record<string, Entry>;
}

export interface ChangeUnit {
  id: string;
  kind: string;
  /** Its name and path now (its last ones when gone). */
  name: string;
  path: string;
  /** No longer a unit after the change: lost (or ambiguous). */
  gone?: true;
  ambiguous?: true;
}

export interface LinkRef {
  session: string;
  /** The tool call id of the change. */
  change: string;
  tool: string;
  at: string;
  readback_at: string;
  how: string;
  /** Approved items, and open commitments (kind "commitment", number 0, id c-...) a commit tied the change to. */
  items: { id?: string; number: number; text: string; kind?: "commitment" }[];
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

export function loadMap(root: string, checkout: string | null = null): AtlasMap | null {
  const map = load<AtlasMap | null>(mapFile(root, checkout), null);
  return map && map.schema === SCHEMA && map.ids ? map : null;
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

export function loadLinks(root: string): Record<string, LinkRef[]> {
  return load<{ ids?: Record<string, LinkRef[]> }>(linksFile(root), {}).ids ?? {};
}

/**
 * The code tied to read-back items (by their lasting ids, readback.itemId), with the links that tie it: the exact join
 * from an approved item (or a bucket item that carries one out) to code ids, and through the map to where that code is
 * now. Links kept before items had ids are matched by the same id, worked out from their session, time and number.
 */
export function codeFor(root: string, itemIds: string[], links: Record<string, LinkRef[]> = loadLinks(root)): { id: string; entry: Entry; refs: LinkRef[] }[] {
  const wanted = new Set(itemIds);
  const map = loadMap(root);
  if (!map || !wanted.size) return [];
  const out: { id: string; entry: Entry; refs: LinkRef[] }[] = [];
  for (const [id, refs] of Object.entries(links)) {
    const hits = refs.filter((r) => r.items.some((i) => wanted.has(i.id ?? itemId(r.session, r.readback_at, i.number))));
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

interface Raw {
  status: string;
  path: string;
  from?: string;
  oldBlob: string;
  newBlob: string;
}

const ZERO = /^0+$/;

/** git reads for the map, with Sieve's own object folder (snapshots live there) and the repository's as alternates. */
export class AtlasGit {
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
    const prefix = this.repo.prefix.replace(/\/$/, "");
    try {
      return { commit, tree: this.git(["rev-parse", prefix ? `${commit}:${prefix}` : `${commit}^{tree}`]).trim() };
    } catch {
      return { commit, tree: EMPTY_TREE }; // the project's folder isn't in that commit yet
    }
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
    const out: Raw[] = [];
    for (let i = 0; i < words.length; ) {
      const head = words[i++] ?? "";
      if (!head.startsWith(":")) continue;
      const [, , oldBlob = "", newBlob = "", status = ""] = head.slice(1).split(" ");
      const letter = status[0] ?? "M";
      if (letter === "R" || letter === "C") {
        const fromPath = words[i++] ?? "";
        out.push({ status: letter, from: fromPath, path: words[i++] ?? "", oldBlob, newBlob });
      } else {
        out.push({ status: letter, path: words[i++] ?? "", oldBlob, newBlob });
      }
    }
    return out.filter((r) => !this.excluded(r.path) && !(r.from && this.excluded(r.from)));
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
 * An id another checkout's map already gave this code (new to this map), with that entry: same path, kind and name,
 * and for a unit the same body; null when there is none.
 */
export type Adopt = (path: string, kind: string, name: string, unit: Unit | null) => { id: string; entry: Entry } | null;

function adopted(map: AtlasMap, adopt: Adopt | undefined, path: string, kind: string, name: string, unit: Unit | null): { id: string; entry: Entry } | null {
  const got = adopt?.(path, kind, name, unit);
  return got && !map.ids[got.id] ? got : null;
}

function addUnit(map: AtlasMap, tree: string, path: string, unit: Unit, now: string, from?: string, adopt?: Adopt): string {
  const kept = from ? null : adopted(map, adopt, path, unit.kind, unit.name, unit);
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
 * The adoption for the main checkout's map: the other checkouts' maps, read only when new code is met. A unit's body is
 * compared with the unit of that name in the other map's version of the file.
 */
export function adoptFromCheckouts(git: AtlasGit, root: string): Adopt {
  let others: AtlasMap[] | null = null;
  const parsed = new Map<string, Unit[]>();
  return (path, kind, name, unit) => {
    others ??= [...checkoutMaps(root).values()];
    for (const other of others) {
      for (const [id, entry] of Object.entries(other.ids)) {
        if (entry.status !== "unit" || entry.path !== path || entry.kind !== kind || entry.name !== name) continue;
        if (!unit) return { id, entry };
        const blob = other.files[path];
        if (!blob) continue;
        if (!parsed.has(blob)) {
          const text = git.texts([blob]).get(blob);
          parsed.set(blob, typeof text === "string" ? unitsOf(path, text).units : []);
        }
        const theirs = parsed.get(blob)!.find((u) => u.name === name && u.kind === kind);
        if (theirs && theirs.body.join("\n") === unit.body.join("\n")) return { id, entry };
      }
    }
    return null;
  };
}

/** The map at a tree: every file and every unit in the code files gets an id. */
export function buildMap(git: AtlasGit, tree: string, commit: string | null, now: string): AtlasMap {
  const started = performance.now();
  const map: AtlasMap = { schema: SCHEMA, tree, commit, files: tree === EMPTY_TREE ? {} : git.files(tree), ids: {} };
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
    out.set(entry.path, [...(out.get(entry.path) ?? []), { id, entry }]);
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
  const here = (at.get(path) ?? []).filter((l) => l.entry.kind !== "file");
  const used = new Set<string>();
  const out = units.map((unit) => {
    const exact = here.filter((l) => l.entry.name === unit.name && l.entry.span[0] === unit.span[0] && l.entry.span[1] === unit.span[1]);
    for (const l of exact) used.add(l.id);
    return { unit, ids: exact.map((l) => l.id) };
  });
  for (const item of out) {
    if (item.ids.length) continue;
    const next = here.filter((l) => l.entry.name === item.unit.name && !used.has(l.id)).sort((a, b) => a.entry.span[0] - b.entry.span[0])[0];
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
export function advance(git: AtlasGit, map: AtlasMap, to: string, now: string, adopt?: Adopt): Step {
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
    const id = fileId(map, path);
    if (id) step.fileBefore.set(path, id);
  }
  const code = (m: Map<string, string>) => [...m].filter(([path]) => languageOf(path));
  const texts = git.texts([...code(beforeBlobs), ...code(afterBlobs)].map(([, blob]) => blob));
  const parse = (path: string, blob: string) => {
    const text = texts.get(blob);
    return typeof text === "string" ? unitsOf(path, text) : null;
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

  // The rule for each unit before, parents first so a method can be found under its class's new place.
  stored.sort((a, b) => a.unit.name.split(".").length - b.unit.name.split(".").length);
  const answers = new Map<string, Answer>();
  const parentAt = new Map<string, { path: string; name: string } | null>();
  for (const { path, unit, ids } of stored) {
    const parent = unit.parent ? parentAt.get(key(path, unit.parent)) : undefined;
    const answer = resolve({ path, name: unit.name, short: unit.short, body: unit.body, ...(unit.nth ? { nth: unit.nth } : {}), ...(parent ? { parentAt: parent } : {}) }, known, afterUnits, replaced);
    for (const id of ids) answers.set(id, answer);
    parentAt.set(key(path, unit.name), answer.status === "unit" ? { path: answer.found.path, name: answer.found.unit.name } : null);
  }
  const claims = new Map<Unit, string[]>();
  const claim = (unit: Unit, id: string) => claims.set(unit, [...(claims.get(unit) ?? []), id]);
  for (const [id, answer] of answers) {
    if (answer.status !== "unit") continue;
    const { path, unit } = answer.found;
    moveTo(map.ids[id] as Entry, path, unit.name, unit.kind, unit.span, to, now, answer.why);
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
      const minted = addUnit(map, to, path, unit, now, id);
      claim(unit, minted);
      return minted;
    });
    Object.assign(entry, { status: "ambiguous", candidates, why: answer.why });
  }
  for (const [path, units] of afterUnits) {
    for (const unit of units) if (!claims.has(unit)) claim(unit, addUnit(map, to, path, unit, now, undefined, adopt));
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
    return {
      status: "unit",
      id,
      place: placeOf(entry),
      ...(waits ? { why: "its file doesn't parse yet (mid-edit): this is its last known place" } : {}),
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

// ------------------------------------------------------------------------------------------- per change

export interface PatchFile {
  from: string | null;
  to: string | null;
  status: string;
  /** Line numbers removed (old side) and added (new side). */
  old: number[];
  added: number[];
}

/** The changed line numbers of each file in a git patch. */
export function changedLines(patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  let file: PatchFile | null = null;
  let o = 0;
  let n = 0;
  const path = (text: string) => {
    const t = text.replace(/\t$/, "");
    const unquoted = t.startsWith('"') ? (JSON.parse(t) as string) : t;
    return unquoted === "/dev/null" ? null : unquoted.replace(/^[ab]\//, "");
  };
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { from: null, to: null, status: "M", old: [], added: [] };
      files.push(file);
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line);
      if (m) {
        file.from = m[1] ?? null;
        file.to = m[2] ?? null;
      }
      continue;
    }
    if (!file) continue;
    if (line.startsWith("new file mode")) file.status = "A";
    else if (line.startsWith("deleted file mode")) file.status = "D";
    else if (line.startsWith("rename from ")) {
      file.status = "R";
      file.from = line.slice(12);
    } else if (line.startsWith("rename to ")) file.to = line.slice(10);
    else if (line.startsWith("--- ")) file.from = path(line.slice(4));
    else if (line.startsWith("+++ ")) file.to = path(line.slice(4));
    else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        o = Number(m[1]);
        n = Number(m[2]);
      }
    } else if (line.startsWith("-")) file.old.push(o++);
    else if (line.startsWith("+")) file.added.push(n++);
    else if (line.startsWith(" ")) {
      o++;
      n++;
    }
  }
  for (const f of files) {
    if (f.status === "A") f.from = null;
    if (f.status === "D") f.to = null;
  }
  return files;
}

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
  const add = (id: string | null | undefined) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  const waiting: string[] = [];
  for (const f of changedLines(patch)) {
    if (f.to && step.broken.has(f.to)) waiting.push(f.to);
    const after = f.to ? (step.after.get(f.to) ?? []) : [];
    const before = f.from ? (step.before.get(f.from) ?? []) : [];
    for (const line of f.added) {
      const u = f.to && !step.broken.has(f.to) ? innermost(after, line) : null;
      if (u?.ids.length) u.ids.forEach(add);
      else if (f.to) add(fileId(map, f.to));
    }
    for (const line of f.old) {
      const u = f.from ? innermost(before, line) : null;
      if (u?.ids.length) u.ids.forEach(add);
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

// ----------------------------------------------------------------------------------------------- entry points

/** The lock of a checkout's map (the main checkout's is "lock"). */
export const mapLock = (checkout: string | null) => (checkout ? `lock-${checkout}` : "lock");

/**
 * The map, built at HEAD when there is none (or it can't be read); the note says when it was rebuilt. Another
 * checkout's first map is a copy of the main checkout's, when there is one, so the code already there keeps its ids;
 * the next step moves it to that checkout's tree.
 */
export function ensureMap(git: AtlasGit, root: string, now: string, checkout: string | null = null): { map: AtlasMap; note?: string; built?: boolean } {
  const map = loadMap(root, checkout);
  if (map) return { map };
  if (checkout) {
    const main = loadMap(root);
    if (main) return { map: { ...main, built: undefined, checkout: git.project.replace(/\\/g, "/") } as AtlasMap };
  }
  const unreadable = existsSync(mapFile(root, checkout));
  const head = git.head();
  const built = buildMap(git, head?.tree ?? EMPTY_TREE, head?.commit ?? null, now);
  log(root, { at: now, event: "build", tree: built.tree, ms: built.built?.ms, units: built.built?.units, files: built.built?.files });
  return { map: built, built: true, ...(unreadable ? { note: "the map couldn't be read, so it was rebuilt at HEAD (ids minted at the same tree come out the same)" } : {}) };
}

export function saveMap(root: string, map: AtlasMap, checkout: string | null = null): void {
  save(mapFile(root, checkout), map);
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
 * A recorded change: the map moves forward to the change's after-tree (first to its before-tree, when changes were made
 * outside any call), and the change gets the ids of the units it changed. A change tied to approved items adds the
 * links. Waits for the map's lock until `until`.
 */
export function recordChange(
  config: Config,
  project: string,
  root: string,
  repo: Repo,
  change: { before: string; after: string; patch: string },
  until: number,
  now: string,
  link?: LinkRef,
  checkout: string | null = null,
): { units?: ChangeUnit[]; note?: string } {
  if (!atlasOn(config)) return {};
  const release = lock(root, until, mapLock(checkout));
  if (!release) return { note: "the map was busy for the hook's whole time limit, so this change has no ids; the next change catches the map up" };
  try {
    const started = performance.now();
    const git = new AtlasGit(project, root, repo);
    const { map, note } = ensureMap(git, root, now, checkout);
    const adopt = checkout ? undefined : adoptFromCheckouts(git, root);
    if (map.tree !== change.before) advance(git, map, change.before, now, adopt);
    const step = advance(git, map, change.after, now, adopt);
    const got = changeUnits(map, step, change.patch);
    // A change that brings the tree to HEAD's (a pull or merge, with no git commit command) names HEAD's commit.
    const head = git.head();
    if (head && head.tree === map.tree) map.commit = head.commit;
    markTests(config, map);
    saveMap(root, map, checkout);
    if (link && got.units.length) {
      const busy = addLinks(root, [{ ids: [...new Set(got.units.map((u) => u.id))], link }], until);
      if (busy) got.note = [got.note, busy].filter(Boolean).join("; ");
    }
    log(root, { at: now, event: "change", ...(checkout ? { checkout } : {}), from: step.from, to: step.to, files: step.raw.length, ms: Math.round(performance.now() - started) });
    const notes = [note, got.note].filter(Boolean).join("; ");
    return { units: got.units, ...(notes ? { note: notes } : {}) };
  } finally {
    release();
  }
}

/**
 * Links added under the code ids given (a change tied to its items as it is made, or later by the commit that carried
 * it). Links are shared by every checkout's map, so they have a lock of their own; a note when it stayed busy.
 */
export function addLinks(root: string, refs: { ids: string[]; link: LinkRef }[], until: number): string | undefined {
  const done = lock(root, until, "lock-links");
  if (!done) return "the links were busy for the hook's whole time limit, so this change's link to its item wasn't kept";
  try {
    const all = loadLinks(root);
    for (const { ids, link } of refs) for (const id of ids) all[id] = [...(all[id] ?? []), link];
    save(linksFile(root), { schema: SCHEMA, ids: all });
    return undefined;
  } finally {
    done();
  }
}

/** Takes out the links made by the given changes in the given way (how); a note when the links stayed busy. */
export function removeLinks(root: string, changes: Set<string>, how: string, until: number): string | undefined {
  const done = lock(root, until, "lock-links");
  if (!done) return "the links were busy for the hook's whole time limit, so these links weren't taken out";
  try {
    const all = loadLinks(root);
    for (const [id, refs] of Object.entries(all)) all[id] = refs.filter((r) => !(changes.has(r.change) && r.how === how));
    save(linksFile(root), { schema: SCHEMA, ids: all });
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
    const step = advance(git, map, tree, now, checkout ? undefined : adoptFromCheckouts(git, root));
    map.commit = git.head()?.commit ?? map.commit;
    markTests(config, map);
    saveMap(root, map, checkout);
    log(root, { at: now, event: "commit", ...(checkout ? { checkout } : {}), commit: map.commit, from: step.from, to: step.to, files: step.raw.length, ms: Math.round(performance.now() - started) });
  } finally {
    release();
  }
}

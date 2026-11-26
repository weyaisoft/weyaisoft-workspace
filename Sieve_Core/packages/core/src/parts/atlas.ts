/**
 * SemAtlas as a part (docs/design/core-config.md, "SemAtlas"), switched by settings atlas.enabled and named in
 * hooks.json. It reaches SemAtlas only through its interface (atlas/index.ts), and brings what SemAtlas knows (code ids,
 * links, the lines a link covers, where lines came from) together with what the rest of the core knows (the change
 * record: what each change was and how it was tied; the read-backs and buckets: each item's words and later status).
 * - SessionStart, in the background (hooks.json "background"; Claude Code doesn't time out async hooks): the map at
 *   HEAD, once per repository.
 * - PreToolUse: before an Edit, MultiEdit, Write or NotebookEdit of a file in the project, what governs the units in
 *   the part being edited (their parents, and ids a unit there may be): the items linked to them whose work the code
 *   still carries, then history (items whose lines there are all replaced, or that the owner has since dropped or
 *   replaced), and for a touched unit with no link, whether its code was written in recorded sessions at all. A link on
 *   the file's own id (lines outside any unit, such as a module constant) comes only for an edit of the lines it covers
 *   or of the whole file. Each once per session. Quiet when the project has no links yet.
 * - `sieve governs <unit | id | file[:line[:col]]>`: the same, asked (governs below).
 * The per-change ids and the map's steps after changes and commits are taken by the change memory, which has the
 * trees (parts/changes.ts calls recordChange and afterCommit).
 *
 * Search by meaning is not here: it is the meaning extension's (extensions/meaning), which uses `touchedBy` below to
 * offer its guesses only where these exact links give nothing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Config } from "../config.js";
import { itemId } from "../ids.js";
import { load, save } from "../state.js";
import { findRepo } from "../repo.js";
import { loadBucket, READ_BUCKETS } from "../reading.js";
import { approvedList, itemLabel, readChanges, snapshot, undoes, workIsHere, type Change } from "./changes.js";
import { itemStatuses, type ReadbackState } from "./readback.js";
import { checkoutFor, homeProject, projectHeads, type Checkout } from "../checkout.js";
import {
  atlasOn,
  buildOnce,
  catchUp,
  codeFor,
  fileId,
  knowsVersion,
  linkState,
  loadLinks,
  loadMap,
  origins,
  unitsHere,
  where as whereIn,
  type AtlasMap,
  type Entry,
  type Here,
  type Link,
  type WhereLine,
} from "../atlas/index.js";

export { unitsHere, type Here, type WhereLine } from "../atlas/index.js";

const EDITS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/**
 * The map for the commands, as of the working tree now: the map of the checkout `project` is in (the main checkout's,
 * or a git worktree's: checkout.ts), built at HEAD and kept when there is none, caught up to a snapshot of that
 * checkout's working tree, so edits made since it last moved are folded in (as the next recorded change would fold
 * them: written outside recorded sessions). Run in a worktree it never moves the main checkout's map (p-4eddc6fa: it
 * had folded the worktree's files into it).
 */
export function mapFor(project: string, root: string, now: string, config?: Config): { map: AtlasMap | null; built?: AtlasMap["built"]; problem?: string; checkout: Checkout } {
  const checkout = checkoutFor(homeProject(project), project);
  const loaded = () => (checkout.key ? loadMap(root, checkout.key) : null) ?? loadMap(root);
  const repo = findRepo(checkout.project, root);
  if (!repo) return { map: loaded(), problem: `${project} is not in a git repository, so SemAtlas can't map it or follow its code`, checkout };
  const got = catchUp(config ?? null, checkout.project, root, repo, () => snapshot(checkout.project, root, repo, "atlas", checkout.key), now, Infinity, checkout.key);
  if (!got) return { map: loaded(), problem: "the map is busy", checkout };
  return { map: got.map, ...(got.built ? { built: got.built } : {}), ...(got.note ? { problem: got.note } : {}), checkout };
}

/** `sieve where`: an id (or the start of one), or a unit's name (full, or its last part). */
export function where(map: AtlasMap, query: string): WhereLine[] {
  return whereIn(map, query);
}

/**
 * The maps of the project's other checkouts that are still git worktrees of its repository (the main checkout's among
 * them when `project` is a worktree), as their recorded changes last moved them: code that so far exists only in one
 * of them is found there (p-4eddc6fa). A removed worktree's map is kept (the main checkout adopts ids from it), but
 * its code is nowhere now, so it isn't read.
 */
export function otherCheckouts(project: string, root: string): { project: string; key: string | null; map: AtlasMap }[] {
  const here = checkoutFor(homeProject(project), project).key;
  const out: { project: string; key: string | null; map: AtlasMap }[] = [];
  for (const co of projectHeads(project)) {
    if (co.key === here) continue;
    const map = co.key ? loadMap(root, co.key) : loadMap(root);
    if (map) out.push({ project: co.project, key: co.key, map });
  }
  return out;
}

/** Whether `map` has the id as another map has it: the same status, path and name (lines may differ). */
const sameHere = (map: AtlasMap, id: string, entry: Entry) => {
  const mine = map.ids[id];
  return !!mine && mine.status === entry.status && mine.path === entry.path && mine.name === entry.name;
};

/**
 * `sieve where` in the other checkouts: what each answers for the query that this checkout's map doesn't have as it is
 * there (code only in a worktree, or that a worktree moved or renamed), by checkout.
 */
export function whereElsewhere(project: string, root: string, map: AtlasMap, query: string): { project: string; lines: WhereLine[] }[] {
  return otherCheckouts(project, root)
    .map((o) => ({ project: o.project, lines: whereIn(o.map, query).filter((l) => !sameHere(map, l.where.id, l.entry)) }))
    .filter((o) => o.lines.length);
}

/**
 * The code tied to items (codeFor) in the other checkouts, where this checkout's map hasn't got it as it is there: so
 * an item whose code so far exists only in a worktree is found, not called unrecorded.
 */
export function codeElsewhere(project: string, root: string, map: AtlasMap, itemIds: string[]): { project: string; map: AtlasMap; found: ReturnType<typeof codeFor> }[] {
  const links = loadLinks(root);
  return otherCheckouts(project, root)
    .map((o) => ({ project: o.project, map: o.map, found: codeFor(root, itemIds, links, o.map).filter((f) => !sameHere(map, f.id, f.entry)) }))
    .filter((o) => o.found.length);
}

/** SessionStart in the background: build the map at HEAD if this repository has none. Says nothing. */
export function onStart(config: Config, project: string, root: string, now: string): string {
  if (!atlasOn(config) || loadMap(root)) return "";
  const repo = findRepo(project, root);
  if (repo) buildOnce(config, project, root, repo, now);
  return "";
}

/** The project-relative path of a file, or null when it is outside the project. */
export function projectPath(project: string, file: string): string | null {
  const rel = relative(resolve(project), resolve(project, file));
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.replace(/\\/g, "/");
}

/** The lines an edit touches: each occurrence of each old_string; null for the whole file. */
function region(tool: string, args: Record<string, unknown>, text: string): [number, number][] | null {
  const olds: string[] = [];
  if (tool === "Edit" && typeof args.old_string === "string") olds.push(args.old_string);
  if (tool === "MultiEdit" && Array.isArray(args.edits)) for (const e of args.edits as { old_string?: unknown }[]) if (typeof e.old_string === "string") olds.push(e.old_string);
  if (!olds.length) return null;
  const ranges: [number, number][] = [];
  const lineAt = (pos: number) => text.slice(0, pos).split("\n").length;
  for (const old of olds) {
    if (!old) continue;
    for (let at = text.indexOf(old); at >= 0; at = text.indexOf(old, at + old.length)) ranges.push([lineAt(at), lineAt(at + old.length)]);
    // Claude Code may match with other line ends than the file has
    if (!ranges.length && text.includes("\r\n")) {
      const crlf = old.replace(/\r?\n/g, "\r\n");
      for (let at = text.indexOf(crlf); at >= 0; at = text.indexOf(crlf, at + crlf.length)) ranges.push([lineAt(at), lineAt(at + crlf.length)]);
    }
  }
  return ranges.length ? ranges : null;
}

const HOW: Record<string, string> = {
  "only item": "the read-back's only approved item",
  description: "named in the call's description",
  reply: "named in the agent's words before the call",
  commit: "named by the commit that carried it",
  "commit message, tied later": "named by its commit's message, tied later (the commit was recorded before commits tied)",
};

const label = (e: { kind: string; name: string }) => (e.kind === "file" ? `the file ${e.name}` : `${e.kind} ${e.name}`);

/** Whether a tool edits a file (the before-edit context runs for these). */
export const isEdit = (tool: string) => EDITS.has(tool);

/** What an edit is about to touch: the file's units now, those it touches, and the ids whose links apply to them. */
export interface Touched {
  path: string;
  /** The project's folder in the checkout the edit is in (the project itself, or a git worktree). */
  project: string;
  map: AtlasMap;
  matched: "map" | "name";
  units: Here[];
  touched: Here[];
  /** The lines the edit touches (null: the whole file). */
  ranges: [number, number][] | null;
  /** The touched units' ids, their parents' (an item tied to a class covers its methods), the file's, and an ambiguous id one of them may be. */
  chosen: Map<string, { kind: string; name: string; maybe?: Entry & { id: string } }>;
}

/**
 * The code an Edit, MultiEdit, Write or NotebookEdit of a project file is about to touch, by SemAtlas's map; null when
 * the file is outside the project, missing, or unmapped. A file in another checkout (a git worktree) is read against
 * that checkout's map, or the main checkout's until it has one (it starts as a copy of it). With `catchUpUntil`, a file
 * the map last saw in another version is folded in first (changed outside recorded calls), waiting for the map until
 * then.
 */
export function touchedBy(project: string, root: string, tool: string, args: Record<string, unknown>, catchUpUntil?: number, config?: Config): Touched | null {
  if (!EDITS.has(tool)) return null;
  const target = String(args.file_path ?? args.notebook_path ?? "");
  if (!target) return null;
  const checkout = checkoutFor(project, target);
  const path = projectPath(checkout.project, target);
  if (!path) return null;
  let map = (checkout.key ? loadMap(root, checkout.key) : null) ?? loadMap(root);
  if (!map) return null;
  const file = resolve(checkout.project, path);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  if (catchUpUntil !== undefined && !knowsVersion(map, path, text)) {
    const repo = findRepo(checkout.project, root);
    const got = repo ? catchUp(config ?? null, checkout.project, root, repo, () => snapshot(checkout.project, root, repo, "atlas-edit", checkout.key), new Date().toISOString(), catchUpUntil, checkout.key) : null;
    if (got) map = got.map;
  }
  const { units, matched } = unitsHere(map, path, text);
  const ranges = region(tool, args, text);
  const touched = ranges ? units.filter((u) => ranges.some(([a, b]) => u.span[0] <= b && u.span[1] >= a)) : units;
  const chosen: Touched["chosen"] = new Map();
  const take = (u: Here) => u.ids.forEach((id) => chosen.set(id, { kind: u.kind, name: u.name }));
  for (const u of touched) {
    take(u);
    for (let p = u.parent; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : undefined) {
      const parent = units.find((x) => x.name === p);
      if (parent) take(parent);
    }
  }
  const own = fileId(map, path);
  if (own) chosen.set(own, { kind: "file", name: path });
  // An ambiguous id one of these units may be: its links come too, said as "may be".
  for (const [id, entry] of Object.entries(map.ids)) {
    if (entry.status !== "ambiguous" || chosen.has(id)) continue;
    const via = (entry.candidates ?? []).find((c) => chosen.has(c));
    if (via) chosen.set(id, { kind: entry.kind, name: entry.name, maybe: { id: via, ...entry } });
  }
  return { path, project: checkout.project, map, matched, units, touched, ranges, chosen };
}

/**
 * The links whose change's work is in the code the checkout at `here` has (changes.ts, workIsHere): every checkout's map
 * shares the ids links are kept by, so a worktree's link reaches the others at once, though its work may never land.
 */
export function liveLinks(root: string, here: string, all: Change[] = readChanges(root), read: (file: string) => string = (file) => readFileSync(file, "utf8")): Record<string, Link[]> {
  const links = loadLinks(root);
  if (!Object.keys(links).length) return links;
  const changes = new Map(all.map((c) => [c.id, c]));
  const undo = undoes(all);
  // Each change checked once, each file read once, in this call: a change holds many links (one per unit it touched),
  // and checking it again for each read its files again (measured 2026-11-24: 6.4 of a `sieve find`'s 7.5 s).
  const files = new Map<string, string>();
  const cached = (file: string) => {
    if (!files.has(file)) {
      try {
        files.set(file, read(file));
      } catch {
        files.set(file, "");
      }
    }
    return files.get(file)!;
  };
  const here_ = new Map<string, boolean>();
  const isHere = (change: string) => {
    if (!here_.has(change)) here_.set(change, workIsHere(changes.get(change), here, undo.has(change), cached));
    return here_.get(change)!;
  };
  const live: Record<string, Link[]> = {};
  for (const [id, refs] of Object.entries(links)) {
    const kept = refs.filter((r) => isHere(r.change));
    if (kept.length) live[id] = kept;
  }
  return live;
}

// ------------------------------------------------------------------------------------------- what an item is

interface ItemInfo {
  label: string;
  text: string;
  /** When its read-back was confirmed ("" for a bucket item). */
  readback: string;
}

/** Each item's words, by its lasting id: the confirmed read-backs' items in every session, and the bucket items. */
function itemsById(config: Config, root: string, changes: Change[]): Map<string, ItemInfo> {
  const out = new Map<string, ItemInfo>();
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    // no state yet
  }
  for (const session of sessions) {
    const state = load<ReadbackState>(join(root, session, "readback.json"), { pending: null, confirmed: [] });
    for (const c of state.confirmed ?? []) {
      for (const i of approvedList(config, c.readback)) out.set(itemId(session, c.at, i.number), { label: `item ${i.number}`, text: i.text, readback: c.at });
    }
  }
  // An item the read-backs no longer show (a state folder copied without them): its words as the change record has them.
  for (const c of changes) {
    for (const i of c.for?.items ?? []) {
      const id = i.id ?? itemId(c.session, c.for?.readback_at ?? "", i.number);
      if (!out.has(id)) out.set(id, { label: itemLabel(i), text: i.text, readback: i.kind === "commitment" ? "" : (c.for?.readback_at ?? "") });
    }
  }
  const labels: Record<string, string> = { commitments_tasks: "commitment", decisions: "decision" };
  for (const bucket of READ_BUCKETS) {
    for (const i of loadBucket(root, bucket)) if (!out.has(i.id)) out.set(i.id, { label: `${labels[bucket] ?? bucket.split("_")[0]} ${i.id}`, text: i.text, readback: "" });
  }
  return out;
}

/** Statuses that mean the owner took an item back: it no longer governs, whatever the code still holds. */
const REVERSED = new Set(["dropped", "superseded", "rejected", "replaced", "retracted", "outdated"]);

/**
 * What is on record of an item now: the read-back record's own status for an approved item (approved, dropped by the
 * owner, or replaced by a later item: readback.itemStatuses), and the bucket items that are it (a commitment's own id)
 * or carry it out (a decision or task tied to that read-back item), with their statuses. Empty when nothing is on
 * record for it (an item whose read-back isn't in this state folder).
 */
function statusesById(config: Config, root: string): Map<string, { id: string; status: string; by?: string }[]> {
  const out = new Map<string, { id: string; status: string; by?: string }[]>();
  const add = (key: string, id: string, status: string, by?: string) => out.set(key, [...(out.get(key) ?? []), { id, status, ...(by ? { by } : {}) }]);
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    // no state yet
  }
  for (const session of sessions) for (const s of itemStatuses(config, join(root, session))) add(s.id, s.id, s.status, s.by);
  for (const bucket of READ_BUCKETS) {
    for (const i of loadBucket(root, bucket)) {
      add(i.id, i.id, i.status);
      // A reversal counts against a read-back item only when the owner said it after the item was confirmed: one said by
      // the confirmation itself, or before it, is what the item replaced (2026-11-26, d-fbae41f8: the yes to "run the
      // experiments" superseded "no experiments next", which the reading pass had tied to that item).
      const last = REVERSED.has(i.status) ? (i.history ?? []).filter((h) => h.status === i.status).at(-1) : undefined;
      const saidAt = (last as { said_at?: string } | undefined)?.said_at ?? last?.at;
      for (const r of i.readback_items ?? []) {
        if (saidAt && r.readback_at && saidAt <= r.readback_at) continue;
        add(r.id, i.id, i.status);
      }
    }
  }
  return out;
}

// --------------------------------------------------------------------------------------- what governs code

interface Context {
  config: Config;
  map: AtlasMap;
  links: Record<string, Link[]>;
  changes: Map<string, Change>;
  /** The recorded changes that touched each code id (the change record's units). */
  touched: Map<string, string[]>;
  items: Map<string, ItemInfo>;
  statuses: Map<string, { id: string; status: string; by?: string }[]>;
}

function context(config: Config, root: string, map: AtlasMap, here: string): Context {
  const all = readChanges(root);
  const touched = new Map<string, string[]>();
  for (const c of all) for (const u of c.units ?? []) touched.set(u.id, [...(touched.get(u.id) ?? []), c.id]);
  return { config, map, links: liveLinks(root, here, all), changes: new Map(all.map((c) => [c.id, c])), touched, items: itemsById(config, root, all), statuses: statusesById(config, root) };
}

interface Said {
  current: string[];
  history: string[];
  /** Items shown as work the code carries, and those of them with no status on record. */
  currentItems: Set<string>;
  unknownStatus: Set<string>;
  /** Keys of what was said, for "once per session". */
  keys: string[];
}

function source(ctx: Context, link: Link): string {
  const c = ctx.changes.get(link.change);
  if (!c) return `change ${link.change} (${link.at})`;
  return `change ${c.id} (${c.tool}, ${c.at}, session ${c.session}; ${HOW[c.for?.how ?? ""] ?? c.for?.how ?? "linked"}${c.for?.note ? `: ${c.for.note}` : ""})`;
}

/**
 * What is on record for one code id: its links, sorted into work the code carries now and history, each with the item's
 * words and status. `region` limits a file's own id to links whose lines it touches (null: the whole file).
 */
function describe(ctx: Context, id: string, what: { kind: string; name: string; maybe?: Entry & { id: string } }, region: [number, number][] | null, shown: Set<string>, out: Said): void {
  const refs = ctx.links[id];
  if (!refs?.length) return;
  const who = what.maybe ? `${label(what)} [id ${id}] (ambiguous: ${what.maybe.why ?? ""}; the unit [id ${what.maybe.id}] here may be it)` : `${label(what)} [id ${id}]`;
  const byItem = new Map<string, { link: Link; states: ReturnType<typeof linkState>[]; refs: Link[] }>();
  const changedAt = (change: string) => ctx.changes.get(change)?.at;
  for (const link of refs) {
    const state = linkState(ctx.map, id, link, changedAt);
    // The file's own id: only links on lines this edit touches (a module constant isn't every unit's work).
    if (what.kind === "file" && region) {
      if (state.state !== "live" || !state.covered.some((line) => region.some(([a, b]) => line >= a && line <= b))) continue;
    }
    const seen = byItem.get(link.item) ?? { link, states: [], refs: [] };
    seen.states.push(state);
    if (!seen.refs.some((r) => r.change === link.change)) seen.refs.push(link);
    byItem.set(link.item, seen);
  }
  for (const [item, { states, refs: rs }] of byItem) {
    const info = ctx.items.get(item) ?? { label: item, text: "(its words aren't on record here)", readback: "" };
    const from = info.readback ? `, from the read-back confirmed ${info.readback}` : item.startsWith("c-") ? ", an open commitment" : item.startsWith("d-") ? ", a decision" : "";
    const statuses = ctx.statuses.get(item) ?? [];
    const reversed = statuses.find((s) => REVERSED.has(s.status));
    const live = states.some((s) => s.state !== "history");
    // Once per session for each thing said: a link shown as work the code carries comes again when it turns to history.
    const key = `${id}\0${item}\0${reversed ? "reversed" : live ? "current" : "history"}`;
    if (shown.has(key)) continue;
    out.keys.push(key);
    const line = `- ${who}: ${info.label}: "${info.text}"${from}; linked by ${rs.map((r) => source(ctx, r)).join("; ")}`;
    if (reversed) {
      const how: Record<string, string> = { dropped: "dropped", rejected: "rejected", superseded: "replaced (superseded)", replaced: "replaced", retracted: "retracted", outdated: "marked outdated" };
      const by = reversed.by && reversed.by !== "owner" ? (reversed.by === "reading" ? ", in the owner's words the reading pass filed" : /^r-/.test(reversed.by) ? ` by ${reversed.by}${ctx.items.get(reversed.by) ? ` ("${ctx.items.get(reversed.by)!.text}")` : ""}` : "") : "";
      const what = reversed.id !== item ? `${reversed.id} is ${reversed.status}` : item.startsWith("d-") ? "its record in the decisions bucket says so" : `the read-back record says so${by}`;
      out.history.push(`${line} (the owner has since ${how[reversed.status] ?? reversed.status} it: ${what})`);
      continue;
    }
    if (!live) {
      const by = [...new Set(states.flatMap((s) => (s.state === "history" ? s.by : [])))];
      out.history.push(`${line} (history: the lines it wrote here are all replaced since, ${by.length ? `by recorded change${by.length === 1 ? "" : "s"} ${by.join(", ")}` : "outside recorded sessions (by someone else, or another tool)"})`);
      continue;
    }
    const done = statuses.find((s) => s.status === "completed");
    out.current.push(`${line}${done ? ` (done: ${done.id} is completed)` : ""}`);
    out.currentItems.add(item);
    if (!statuses.length) out.unknownStatus.add(`${info.label} ("${info.text}")`);
  }
}

/**
 * Lines no recorded change wrote since the map began keeping lines (its `lines_since`), in words: written outside
 * recorded sessions, or, when recorded changes touched the unit before lines were kept, possibly by those.
 */
function outsideWords(ctx: Context, id: string): string {
  const before = (ctx.touched.get(id) ?? []).filter((c) => (ctx.changes.get(c)?.at ?? "") < ctx.map.lines_since);
  if (!before.length) return "written outside recorded sessions (before Sieve's records, or by someone else)";
  const tied = before.filter((c) => ctx.changes.get(c)?.for?.items.length);
  const untied = before.filter((c) => !tied.includes(c));
  const said = [
    ...(tied.length ? [`${tied.join(", ")} (tied to ${tied.length === 1 ? "an item" : "items"})`] : []),
    ...(untied.length ? [`${untied.join(", ")} (tied to no item)`] : []),
  ];
  return `not written by a recorded change since Sieve began keeping lines (${ctx.map.lines_since}); before that, recorded change${before.length === 1 ? "" : "s"} ${said.join(" and ")} touched it`;
}

/** For a unit with no link: whether its code was written in recorded sessions, in words; null when nothing is unknown. */
function provenance(ctx: Context, id: string, what: { kind: string; name: string }): string | null {
  const got = origins(ctx.map, id);
  if (!got || !got.lines) return null;
  const outside = got.origins.get("") ?? 0;
  const recorded = [...got.origins.keys()].filter(Boolean);
  if (outside === got.lines) return `- ${label(what)} [id ${id}]: no recorded item governs it, and what does is unknown: its code was ${outsideWords(ctx, id)}.`;
  const parts = [`${recorded.length === 1 ? "recorded change" : "recorded changes"} ${recorded.join(", ")} wrote ${got.lines - outside} of its ${got.lines} lines, tied to no item`];
  if (outside) parts.push(`the other ${outside} were ${outsideWords(ctx, id)}, so what governs them is unknown`);
  return `- ${label(what)} [id ${id}]: no recorded item governs it: ${parts.join("; ")}.`;
}

/** PreToolUse: what governs the code an edit is about to touch, as context for the agent; "" when nothing is on record. */
export function beforeTool(config: Config, project: string, root: string, tool: string, args: Record<string, unknown>, folder?: string, deadlineMs = Infinity): string {
  if (!atlasOn(config) || !EDITS.has(tool)) return "";
  // A project with no links yet has nothing to set apart: every unit is as unknown as the next (L45: silence).
  if (!Object.keys(loadLinks(root)).length) return "";
  const started = Date.now();
  const found = touchedBy(project, root, tool, args, started + deadlineMs, config);
  if (!found) return "";
  const ctx = context(config, root, found.map, found.project);
  const { path, matched, chosen } = found;
  // Each link is brought in once per session (found live, 2026-11-23: the same links came again at every edit of a
  // file, burying the work in reminders).
  const shownFile = folder ? join(folder, "atlas-shown.json") : null;
  const shown = new Set(shownFile ? load<string[]>(shownFile, []) : []);
  const said: Said = { current: [], history: [], currentItems: new Set(), unknownStatus: new Set(), keys: [] };
  for (const [id, what] of chosen) describe(ctx, id, what, found.ranges, shown, said);
  // A touched unit with no link at all (on itself, its parents, or an id it may be): is it known what governs it?
  const unknown: string[] = [];
  for (const u of found.touched) {
    const ids = new Set(u.ids);
    for (const [id, what] of chosen) if (what.maybe && ids.has(what.maybe.id)) ids.add(id);
    for (let p = u.parent; p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : undefined) found.units.find((x) => x.name === p)?.ids.forEach((id) => ids.add(id));
    if ([...ids].some((id) => ctx.links[id]?.length)) continue;
    for (const id of u.ids) {
      const key = `${id}\0unknown`;
      if (shown.has(key)) continue;
      const text = provenance(ctx, id, u);
      if (!text) continue;
      unknown.push(text);
      said.keys.push(key);
    }
  }
  if (!said.current.length && !said.history.length && !unknown.length) return "";
  if (shownFile) save(shownFile, [...shown, ...said.keys]);
  const note = matched === "name" ? " (the file has changed since Sieve's map last saw it, so its units were matched to ids by name)" : "";
  const out: string[] = [];
  if (said.current.length) {
    out.push(`Sieve (SemAtlas): the code this edit touches in ${path} carries approved work${note}. Keep to it, or tell the owner what changes:`, ...said.current);
  } else out.push(`Sieve (SemAtlas): what is on record for the code this edit touches in ${path}${note}:`);
  if (said.history.length) out.push("History (not work the code carries now: its lines are gone, or the owner took it back):", ...said.history);
  if (unknown.length) out.push(...unknown);
  if (said.unknownStatus.size) {
    const one = said.unknownStatus.size === 1;
    const which = said.unknownStatus.size === said.currentItems.size ? (one ? "this item" : "these items") : [...said.unknownStatus].join(", ");
    out.push(`No status is on record for ${which} (${one ? "its" : "their"} read-back isn't in this project's records, and no bucket item carries ${one ? "it" : "them"}), so Sieve can't tell whether the owner has since dropped or replaced ${one ? "it" : "them"}: check before keeping to ${one ? "it" : "them"}.`);
  }
  out.push("Each link was recorded when the change was made, and the unit's id has followed the code since (`sieve where <id>`; `sieve governs <unit>` for all that is on record).");
  return out.join("\n");
}

/**
 * `sieve governs <unit | id | file[:line[:col]]>`: what governs code, asked: for each unit found, the items linked to it
 * whose work it carries, history, and where its lines came from. A column (as a source location gives it, React's or
 * the visual extension's) is dropped. With `text`, the file's lines are read in that text (the file at a capture's own
 * commit: visual-atlas.md §1, "Region -> code"), not on disk.
 */
export function governs(config: Config, project: string, root: string, map: AtlasMap, query: string, opts: { text?: string } = {}): string[] {
  const q = query.trim();
  const at = /^(.*?):(\d+)(?::\d+)?$/.exec(q);
  const path = projectPath(project, resolve(project, at ? (at[1] as string) : q));
  const targets: { id: string; kind: string; name: string; region: [number, number][] | null }[] = [];
  if (path && (opts.text !== undefined || existsSync(resolve(project, path)))) {
    const text = opts.text ?? readFileSync(resolve(project, path), "utf8");
    const line = at ? Number(at[2]) : null;
    const { units } = unitsHere(map, path, text);
    const hit = line === null ? units : units.filter((u) => u.span[0] <= line && u.span[1] >= line);
    for (const u of hit) for (const id of u.ids) targets.push({ id, kind: u.kind, name: u.name, region: null });
    const own = fileId(map, path);
    if (own) targets.push({ id: own, kind: "file", name: path, region: line === null ? null : [[line, line]] });
  } else {
    for (const { entry, where: w } of whereIn(map, q)) targets.push({ id: w.id, kind: entry.kind, name: entry.name, region: null });
  }
  if (!targets.length) return [`No unit, code id or file matches "${q}" in SemAtlas's map.`];
  const ctx = context(config, root, map, project);
  const lines: string[] = [];
  for (const t of targets) {
    const entry = map.ids[t.id] as Entry;
    const said: Said = { current: [], history: [], currentItems: new Set(), unknownStatus: new Set(), keys: [] };
    describe(ctx, t.id, t, t.region, new Set(), said);
    const place = entry.status !== "unit" ? ` (${entry.status})` : entry.kind === "file" ? "" : ` in ${entry.path}, lines ${entry.span[0]}-${entry.span[1]}`;
    lines.push(`${label(t)} [id ${t.id}]${place}:`);
    if (said.current.length) lines.push("  Carries approved work:", ...said.current.map((l) => `  ${l}`));
    if (said.history.length) lines.push("  History:", ...said.history.map((l) => `  ${l}`));
    if (!said.current.length && !said.history.length) lines.push(`  No recorded item is linked to it${t.kind === "file" ? " (the file's own lines outside its units)" : ""}.`);
    const got = origins(map, t.id);
    if (got && got.lines) {
      const outside = got.origins.get("") ?? 0;
      const recorded = [...got.origins.entries()].filter(([k]) => k);
      lines.push(
        `  Its lines: ${recorded.map(([k, n]) => `${n} by recorded change ${k}`).join(", ") || "none by a recorded change"}${outside ? `; ${outside} ${outsideWords(ctx, t.id)} (unknown what governs them)` : ""}.`,
      );
    }
    if (said.unknownStatus.size) lines.push(`  No status is on record for ${[...said.unknownStatus].join(", ")}: whether the owner has since dropped or replaced it is unknown.`);
  }
  return lines;
}

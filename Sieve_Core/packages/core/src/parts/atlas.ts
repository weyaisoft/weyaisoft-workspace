/**
 * SemAtlas as a part (docs/design/core-config.md, "SemAtlas as an extension"), switched by settings atlas.enabled and
 * named in hooks.json:
 * - SessionStart, in the background (hooks.json "background"; Claude Code doesn't time out async hooks): the map at
 *   HEAD, once per repository.
 * - PreToolUse: before an Edit, MultiEdit, Write or NotebookEdit of a file in the project, the approved items tied to
 *   the units in the part being edited (their parents, the file itself, and ids a unit there may be) are brought in as
 *   context for the agent, each saying where its link came from. Quiet when there are none.
 * The per-change ids and the map's steps after changes and commits are taken by the change memory, which has the
 * trees (parts/changes.ts calls atlas/map.ts).
 *
 * Search by meaning is not here: it is the meaning extension's (extensions/meaning), which uses `touchedBy` below to
 * offer its guesses only where these exact links give nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Config } from "../config.js";
import { load, save } from "../state.js";
import { findRepo } from "../repo.js";
import { itemLabel, readChanges, snapshot, undoes, workIsHere } from "./changes.js";
import { checkoutFor } from "../checkout.js";
import {
  adoptFromCheckouts,
  advance,
  AtlasGit,
  atlasOn,
  blobId,
  buildOnce,
  ensureMap,
  fileId,
  idsFor,
  loadLinks,
  loadMap,
  locate,
  lock,
  markTests,
  saveMap,
  type AtlasMap,
  type Entry,
  type LinkRef,
  type Where,
} from "../atlas/map.js";
import { unitsOf } from "../atlas/units.js";

const EDITS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/**
 * The map for the commands, as of the working tree now: the one in the state folder (or one built at HEAD, and kept,
 * when there is none), moved forward to a snapshot of the working tree, so edits made since it last moved are folded
 * in (as the next recorded change would fold them).
 */
export function mapFor(project: string, root: string, now: string, config?: Config): { map: AtlasMap | null; built?: AtlasMap["built"]; problem?: string } {
  const repo = findRepo(project, root);
  if (!repo) return { map: loadMap(root), problem: `${project} is not in a git repository, so SemAtlas can't map it or follow its code` };
  const release = lock(root, Infinity);
  if (!release) return { map: loadMap(root), problem: "the map is busy" };
  try {
    const git = new AtlasGit(project, root, repo);
    const got = ensureMap(git, root, now);
    advance(git, got.map, snapshot(project, root, repo, "atlas"), now, adoptFromCheckouts(git, root));
    if (config) markTests(config, got.map);
    saveMap(root, got.map);
    return { map: got.map, ...(got.built ? { built: got.map.built } : {}) };
  } finally {
    release();
  }
}

export interface WhereLine {
  where: Where;
  entry: Entry;
}

/** `sieve where`: an id (or the start of one), or a unit's name (full, or its last part). */
export function where(map: AtlasMap, query: string): WhereLine[] {
  const q = query.trim();
  const byId = /^[0-9a-f]{4,12}$/.test(q) ? Object.keys(map.ids).filter((id) => id.startsWith(q)) : [];
  const ids = byId.length
    ? byId
    : Object.entries(map.ids)
        .filter(([, e]) => e.name === q || e.name.split(".").pop() === q || (e.kind === "file" && (e.path === q || e.path.endsWith(`/${q}`))))
        .map(([id]) => id);
  return ids.map((id) => ({ where: locate(map, id), entry: map.ids[id] as Entry }));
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

export interface Here {
  ids: string[];
  name: string;
  kind: string;
  span: [number, number];
  parent?: string;
}

/**
 * The units of a file now, with their ids: from the map when the file on disk is the version it knows, else parsed
 * from disk and matched to the map's ids at that path by name (said in `matched`).
 */
export function unitsHere(map: AtlasMap, path: string, text: string): { units: Here[]; matched: "map" | "name" } {
  const blob = blobId(text);
  const known = map.files[path];
  const same = known !== undefined && !map.waiting?.[path] && (known === blob || (text.includes("\r\n") && known === blobId(text.replace(/\r\n/g, "\n"))));
  if (same) {
    const units = Object.entries(map.ids)
      .filter(([, e]) => e.status === "unit" && e.path === path && e.kind !== "file")
      .map(([id, e]) => ({ ids: [id], name: e.name, kind: e.kind, span: e.span, ...(e.name.includes(".") ? { parent: e.name.slice(0, e.name.lastIndexOf(".")) } : {}) }));
    // Several ids at one unit (two ids that both continue into it) are listed together.
    const merged = new Map<string, Here>();
    for (const u of units) {
      const k = `${u.name}\0${u.span.join(",")}`;
      const seen = merged.get(k);
      if (seen) seen.ids.push(...u.ids);
      else merged.set(k, u);
    }
    return { units: [...merged.values()].sort((a, b) => a.span[0] - b.span[0]), matched: "map" };
  }
  const parsed = unitsOf(path, text).units;
  return {
    units: idsFor(map, path, parsed).map(({ unit, ids }) => ({ ids, name: unit.name, kind: unit.kind, span: unit.span, ...(unit.parent ? { parent: unit.parent } : {}) })),
    matched: "name",
  };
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
  /** The touched units' ids, their parents' (an item tied to a class covers its methods), the file's, and an ambiguous id one of them may be. */
  chosen: Map<string, { kind: string; name: string; maybe?: Entry & { id: string } }>;
}

/**
 * The code an Edit, MultiEdit, Write or NotebookEdit of a project file is about to touch, by SemAtlas's map; null when
 * the file is outside the project, missing, or unmapped. A file in another checkout (a git worktree) is read against
 * that checkout's map, or the main checkout's until it has one (it starts as a copy of it).
 */
export function touchedBy(project: string, root: string, tool: string, args: Record<string, unknown>): Touched | null {
  if (!EDITS.has(tool)) return null;
  const target = String(args.file_path ?? args.notebook_path ?? "");
  if (!target) return null;
  const checkout = checkoutFor(project, target);
  const path = projectPath(checkout.project, target);
  if (!path) return null;
  const map = (checkout.key ? loadMap(root, checkout.key) : null) ?? loadMap(root);
  if (!map) return null;
  const file = resolve(checkout.project, path);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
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
  return { path, project: checkout.project, map, matched, units, touched, chosen };
}

/** PreToolUse: the approved items tied to the code an edit is about to touch, as context for the agent; "" when none. */
/**
 * The links whose change's work is in the code the checkout at `here` has (changes.ts, workIsHere): every checkout's map
 * shares the ids links are kept by, so a worktree's link reaches the others at once, though its work may never land.
 */
export function liveLinks(root: string, here: string): Record<string, LinkRef[]> {
  const links = loadLinks(root);
  if (!Object.keys(links).length) return links;
  const all = readChanges(root);
  const changes = new Map(all.map((c) => [c.id, c]));
  const undo = undoes(all);
  const live: Record<string, LinkRef[]> = {};
  for (const [id, refs] of Object.entries(links)) {
    const kept = refs.filter((r) => workIsHere(changes.get(r.change), here, undo.has(r.change)));
    if (kept.length) live[id] = kept;
  }
  return live;
}

export function beforeTool(config: Config, project: string, root: string, tool: string, args: Record<string, unknown>, folder?: string): string {
  if (!atlasOn(config) || !EDITS.has(tool)) return "";
  if (!Object.keys(loadLinks(root)).length) return "";
  const found = touchedBy(project, root, tool, args);
  if (!found) return "";
  const links = liveLinks(root, found.project);
  const { path, matched, chosen } = found;
  // Each link is brought in once per session (found live, 2026-11-23: the same links came again at every edit of a
  // file, burying the work in reminders).
  const shownFile = folder ? join(folder, "atlas-shown.json") : null;
  const shown = new Set(shownFile ? load<string[]>(shownFile, []) : []);
  const fresh: string[] = [];
  const lines: string[] = [];
  for (const [id, what] of chosen) {
    const refs = links[id];
    if (!refs?.length) continue;
    const byItem = new Map<string, { item: string; readback: string; refs: LinkRef[] }>();
    for (const ref of refs) {
      for (const item of ref.items) {
        const k = item.kind === "commitment" ? `${item.id}` : `${ref.readback_at}\0${item.number}`;
        const seenKey = `${id}\0${k}`;
        if (shown.has(seenKey)) continue;
        if (!fresh.includes(seenKey)) fresh.push(seenKey);
        const seen = byItem.get(k) ?? { item: `${itemLabel(item)}: "${item.text}"`, readback: ref.readback_at, refs: [] };
        if (!seen.refs.some((r) => r.change === ref.change && r.session === ref.session)) seen.refs.push(ref);
        byItem.set(k, seen);
      }
    }
    const who = what.maybe
      ? `${label(what)} [id ${id}] (ambiguous: ${what.maybe.why ?? ""}; the ${label(chosen.get(what.maybe.id) ?? { kind: "unit", name: what.maybe.id })} here may be it)`
      : `${label(what)} [id ${id}]`;
    for (const { item, readback, refs: rs } of byItem.values()) {
      const sources = rs.map((r) => `change ${r.change} (${r.tool}, ${r.at}, session ${r.session}; ${HOW[r.how] ?? r.how})`).join("; ");
      const from = readback ? `, from the read-back confirmed ${readback}` : ", an open commitment";
      lines.push(`- ${who}: ${item}${from}; linked by ${sources}`);
    }
  }
  if (!lines.length) return "";
  if (shownFile) save(shownFile, [...shown, ...fresh]);
  const note = matched === "name" ? " (the file has changed since Sieve's map last saw it, so its units were matched to ids by name)" : "";
  return [
    `Sieve (SemAtlas): the code this edit touches in ${path} carries approved work${note}. Keep to it, or tell the owner what changes:`,
    ...lines,
    "Each link was recorded when the change was made, and the unit's id has followed the code since (`sieve where <id>`).",
  ].join("\n");
}

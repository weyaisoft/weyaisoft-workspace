/**
 * The visual event log (docs/design/visual-atlas.md §14): what the visual system saw, in order, append-only, each
 * line checked against its schema when written and when read, in the store as `events.jsonl`. Any other mechanism can
 * read it (`readEvents`), and the record query (record.ts) is built on it. Nothing here is about subscriptions.
 *
 * Kinds, each with the capture, the commit and the region ids it is about:
 * - `capture`: a capture was taken;
 * - `region_changed`: a region changed from the previous comparable capture (structure and pixels), with the origins
 *   that changed between the two captures and each one's attribution level (§12: co-changed or dependency traced;
 *   causally demonstrated only by a reproduction, which this never runs);
 * - `region_unexplained`: a region changed and no origin feeding it is known to have changed (no code it is traced to,
 *   no stylesheet of the screen, no declared data);
 * - `reference_differs`, `reference_stale`, `reference_replaced`: for references (§13), written by whatever holds them;
 * - `origin_changed`: a recorded change touched code a captured region is traced to, or a declared data file of a
 *   screen, before any capture shows the result.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../../config.js";
import { readChanges, type Change } from "../../parts/changes.js";
import { settings } from "./capture.js";
import { changedRegions, drawsScreen } from "./checks.js";
import { latestCaptures } from "./code.js";
import { compareContexts } from "./compare.js";
import { keysOf } from "./identity.js";
import { dataDiff, tiesOf } from "./origins.js";
import type { Region } from "./regions.js";
import { describe, idsFor, viewportOf } from "./report.js";
import { readCaptures, readRegions, visualDir, type Capture } from "./store.js";

export const EVENT_SCHEMA = 1;
export const EVENT_KINDS = ["capture", "region_changed", "region_unexplained", "reference_differs", "reference_stale", "reference_replaced", "origin_changed"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** An origin that changed, and how far a region's change is put down to it (§12). */
export interface Attribution {
  /** For data: the source as a whole, or the data file and the entry's key (origins.ts). */
  origin: { kind: "code" | "file" | "data"; file?: string; source?: string; key?: string };
  level: "co-changed" | "dependency traced";
}

export interface VisualEvent {
  v: number;
  at: string;
  kind: EventKind;
  screen: string | null;
  viewport: string | null;
  /** The capture it was seen in (for origin_changed: the latest capture holding the regions). */
  capture: string | null;
  /** The earlier capture a change is measured from. */
  from?: string | null;
  commit: string | null;
  regions: string[];
  /** The recorded change (origin_changed). */
  change?: string | null;
  detail: Record<string, unknown>;
}

const eventsFile = (root: string) => join(visualDir(root), "events.jsonl");

/** What is wrong with an event, by its schema; none when it is well formed. */
export function checkEvent(e: unknown): string[] {
  const p: string[] = [];
  const r = e as Partial<VisualEvent> | null;
  if (!r || typeof r !== "object") return ["not an object"];
  if (r.v !== EVENT_SCHEMA) p.push(`schema version ${String(r.v)}, expected ${EVENT_SCHEMA}`);
  if (typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) p.push("at is not a time");
  if (!EVENT_KINDS.includes(r.kind as EventKind)) p.push(`kind ${String(r.kind)} is not one of ${EVENT_KINDS.join(", ")}`);
  for (const k of ["screen", "viewport", "capture", "commit"] as const) if (r[k] !== null && typeof r[k] !== "string") p.push(`${k} is neither text nor null`);
  if (!Array.isArray(r.regions) || r.regions.some((x) => typeof x !== "string" || !/^vr-[0-9a-f]{8}$/.test(x))) p.push("regions must be a list of region ids (vr-<8 hex>)");
  if (!r.detail || typeof r.detail !== "object" || Array.isArray(r.detail)) p.push("detail missing");
  if (r.kind === "capture" && !r.capture) p.push("a capture event names its capture");
  if ((r.kind === "region_changed" || r.kind === "region_unexplained") && (!r.capture || !r.regions?.length)) p.push(`a ${r.kind} event names its capture and region`);
  if (r.kind === "origin_changed" && !r.change) p.push("an origin_changed event names its change");
  return p;
}

/** Appends events; a malformed one is refused (none of the batch is written). */
export function logEvents(root: string, events: VisualEvent[]): void {
  for (const e of events) {
    const problems = checkEvent(e);
    if (problems.length) throw new Error(`visual event not written: ${problems.join("; ")}`);
  }
  if (!events.length) return;
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(eventsFile(root), events.map((e) => `${JSON.stringify(e)}\n`).join(""));
}

/** Every event on record, oldest first; a line that fails its schema is reported in `bad`, never used. */
export function readEvents(root: string): { events: VisualEvent[]; bad: string[] } {
  const file = eventsFile(root);
  if (!existsSync(file)) return { events: [], bad: [] };
  const events: VisualEvent[] = [];
  const bad: string[] = [];
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .forEach((line, i) => {
      try {
        const e = JSON.parse(line) as VisualEvent;
        const p = checkEvent(e);
        if (p.length) bad.push(`line ${i + 1}: ${p.join("; ")}`);
        else events.push(e);
      } catch {
        bad.push(`line ${i + 1}: not JSON`);
      }
    });
  return { events, bad };
}

const git = (project: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", project, ...args], { windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};

const JS = /\.(?:[cm]?[jt]sx?)$/i;
const fileOf = (source: string | undefined) => source?.replace(/:\d+(?::\d+)?$/, "");

/** Project files changed between two captures: recorded changes in between, and the commits' difference. */
function changedBetween(project: string, root: string, from: Capture, to: Capture): Set<string> {
  const files = new Set(readChanges(root).filter((c) => c.at > from.at && c.at <= to.at).flatMap((c) => (c.files ?? []).map((f) => f.path.replace(/\\/g, "/"))));
  if (from.context.commit && to.context.commit && from.context.commit !== to.context.commit) {
    for (const f of (git(project, ["diff", "--name-only", "--relative", from.context.commit, to.context.commit]) ?? "").split(/\r?\n/).filter(Boolean)) files.add(f);
  }
  return files;
}

export interface AfterCapture {
  from: Capture | null;
  verdict: string | null;
  changed: { id: string; what: string[]; region: Region; origins: Attribution[]; explained: boolean | null }[];
  unexplained: string[];
}

/**
 * After a capture: lasting region ids given, then the events: the capture taken, each region that changed from the
 * previous comparable capture with the origins that changed in between and their levels, and the changes no origin
 * explains (as the done check counts them: a region whose own code or the code holding it is known and didn't change,
 * with no stylesheet of the screen and no declared data changed).
 */
export function afterCapture(config: Config, project: string, root: string, capture: Capture, now = new Date().toISOString()): AfterCapture {
  const all = readCaptures(root).captures;
  const vp = viewportOf(capture);
  // Lasting region ids given now, so a hook later only reads them.
  idsFor(root, capture.screen, vp, all);
  const base = { v: EVENT_SCHEMA, at: now, screen: capture.screen, viewport: vp, commit: capture.context.commit };
  const events: VisualEvent[] = [
    { ...base, kind: "capture", capture: capture.id, regions: [], detail: { regions: capture.regions, image: capture.image, masks: capture.masks.applied, uncommitted: capture.context.uncommitted } },
  ];
  const out: AfterCapture = { from: null, verdict: null, changed: [], unexplained: [] };
  const got = changedRegions(root, capture, all);
  if (got) {
    const { from } = got;
    out.from = from;
    out.verdict = compareContexts(from.context, capture.context).verdict;
    const screen = settings(config).screens.find((s) => s.name === capture.screen);
    const draws = screen ? drawsScreen(config, root, screen, all) : () => false;
    const files = [...changedBetween(project, root, from, capture)].filter(draws);
    const sheets = files.filter((f) => !JS.test(f));
    const data = got.dataChanged.map((d) => d.replace(/^data /, ""));
    // Entry by entry where both captures kept their declared data (origins.ts, part 6); else the source as a whole.
    const entries = dataDiff(root, from.id, capture.id).origins;
    const lists = { to: readRegions(root, capture.id) ?? [], from: readRegions(root, from.id) ?? [] };
    for (const ch of got.changes) {
      const list = lists[ch.side];
      const chain = list.filter((x) => ch.region.path === x.path || ch.region.path.startsWith(`${x.path}/`));
      const traced = new Set(chain.map((x) => fileOf(x.source)).filter((f): f is string => !!f));
      const origins: Attribution[] = [
        ...files.map((f): Attribution => ({ origin: { kind: JS.test(f) ? "code" : "file", file: f }, level: traced.has(f) ? "dependency traced" : "co-changed" })),
        ...(entries.length
          ? entries.map((o): Attribution => ({ origin: { kind: "data", file: o.file, ...(o.key ? { key: o.key } : {}) }, level: tiesOf(ch.region, list, [o]).some((t) => t.tie === "traced") ? "dependency traced" : "co-changed" }))
          : data.map((source): Attribution => ({ origin: { kind: "data", source }, level: "co-changed" }))),
      ];
      // Unknown, not unexplained, when no region holding it has a source location.
      const explained = traced.size ? origins.some((o) => o.level === "dependency traced") || sheets.length > 0 || data.length > 0 : null;
      out.changed.push({ id: ch.id, what: ch.what, region: ch.region, origins, explained });
      events.push({ ...base, kind: "region_changed", capture: capture.id, from: from.id, regions: [ch.id], detail: { what: ch.what, region: describe(ch.region), origins, explained } });
      if (explained === false) {
        out.unexplained.push(ch.id);
        events.push({ ...base, kind: "region_unexplained", capture: capture.id, from: from.id, regions: [ch.id], detail: { what: ch.what, region: describe(ch.region), drawn: [...traced] } });
      }
    }
  }
  logEvents(root, events);
  return out;
}

/**
 * Origins changed by recorded changes, before any capture (§14 "an origin feeding a region changed"): for each change
 * not logged yet, the regions of each declared screen's latest capture traced to a file it touched, and each screen
 * whose declared data file it touched. Returns the events written.
 */
export function originsChanged(config: Config, project: string, root: string, changes: Change[], now = new Date().toISOString()): VisualEvent[] {
  const s = settings(config);
  if (!s.screens.length || !changes.length) return [];
  const seen = new Set(readEvents(root).events.filter((e) => e.kind === "origin_changed").map((e) => e.change));
  const todo = changes.filter((c) => !seen.has(c.id) && (c.files ?? []).length);
  if (!todo.length) return [];
  const latest = latestCaptures(config, root);
  const head = git(project, ["rev-parse", "HEAD"])?.trim() || null;
  const events: VisualEvent[] = [];
  for (const c of todo) {
    const files = new Set(c.files.map((f) => f.path.replace(/\\/g, "/")));
    for (const { capture, regions, ids } of latest) {
      const keys = keysOf(regions);
      const byFile = new Map<string, string[]>();
      regions.forEach((r, i) => {
        const f = fileOf(r.source);
        const id = ids[keys[i]!];
        if (f && id && files.has(f)) byFile.set(f, [...(byFile.get(f) ?? []), id]);
      });
      for (const [file, list] of byFile) {
        events.push({ v: EVENT_SCHEMA, at: now, kind: "origin_changed", screen: capture.screen, viewport: viewportOf(capture), capture: capture.id, commit: head, regions: [...new Set(list)], change: c.id, detail: { origin: { kind: JS.test(file) ? "code" : "file", file }, link: "traced", changed_at: c.at } });
      }
    }
    for (const screen of s.screens) {
      // A file of the screen's declared code (its `code` globs, every screen's) that no captured region is traced to: the
      // screen's code changed, said for the screen.
      const traced = new Set(events.filter((e) => e.change === c.id && e.screen === screen.name).map((e) => (e.detail.origin as { file?: string }).file));
      const declared = drawsScreen(config, root, screen, []);
      for (const file of files) {
        if (traced.has(file) || !declared(file)) continue;
        events.push({ v: EVENT_SCHEMA, at: now, kind: "origin_changed", screen: screen.name, viewport: null, capture: null, commit: head, regions: [], change: c.id, detail: { origin: { kind: JS.test(file) ? "code" : "file", file }, link: "declared", changed_at: c.at } });
      }
      for (const source of screen.data ?? []) {
        const norm = source.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
        const hit = [...files].find((f) => f === norm || f.startsWith(`${norm}/`));
        if (hit) events.push({ v: EVENT_SCHEMA, at: now, kind: "origin_changed", screen: screen.name, viewport: null, capture: null, commit: head, regions: [], change: c.id, detail: { origin: { kind: "data", source, file: hit }, link: "declared", changed_at: c.at } });
      }
    }
  }
  logEvents(root, events);
  return events;
}

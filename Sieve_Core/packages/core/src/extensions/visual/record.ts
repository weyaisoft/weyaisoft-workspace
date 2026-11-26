/**
 * The record query (docs/design/visual-atlas.md §14 "Payloads"): everything on record for one region, by its lasting
 * id: its approved appearance (an open reference, else "none on record", said so), the decisions governing it, its
 * change history from the event log with earlier regressions flagged (a change no origin explains, or a difference from
 * its reference), and its origins: ties (traced by a source location, or inferred by text and class name) and, for each
 * change, the origins that changed with their attribution level (§12). Labelled with assurance throughout; never a
 * claim that the region looks right.
 *
 * `sieve visual record <region id>` prints it; the extension's answer `visual.record` gives it to other mechanisms as
 * data (`{ region, project? }` in; RegionRecord out).
 */
import { loadLinks } from "../../atlas/index.js";
import type { Config } from "../../config.js";
import { mapFor } from "../../parts/atlas.js";
import { settings } from "./capture.js";
import { codeLinks, decisionsOn, findRegion, guessSources, type CodeLink } from "./code.js";
import { readEvents, type Attribution, type VisualEvent } from "./events.js";
import { parseSource } from "./paths.js";
import { referenceStates, type RefState } from "./references.js";
import { describe, viewportOf } from "./report.js";

export interface HistoryEntry {
  at: string;
  from: string | null;
  to: string | null;
  commit: string | null;
  what: string[];
  origins: Attribution[];
  /** null: no region holding it has a source location, so whether an origin explains it isn't known. */
  explained: boolean | null;
  regression: boolean;
  why?: string;
}

export interface Tie {
  strength: "traced" | "inferred";
  file: string;
  line: number;
  /** traced: who wrote the source location ("build" or "react"); inferred: what matched. */
  by: string;
  units: { id: string; kind: string; name: string }[];
}

export interface RegionRecord {
  region: { id: string; what: string; screen: string; viewport: string; capture: string; at: string; box: number[] } | null;
  /** From the references covering the region (references.ts, read only): approved and open, stale, or none. */
  approved: { status: "none on record" | "approved" | "stale"; why: string; references?: string[] };
  decisions: { id: string; text: string; status: string; via: "region" | "code"; at?: string }[];
  history: HistoryEntry[];
  origins: { ties: Tie[]; changed: { at: string; change: string | null; origin: unknown; link: unknown }[] };
  /** What the attribution levels can and can't say, for the reader. */
  levels: string;
}

const LEVELS =
  "co-changed: the origin changed between the two captures and the region changed (not shown to be the cause); dependency traced: co-changed, and the region's source location points into it (still not the cause); causally demonstrated: never shown here (that needs a controlled reproduction, which isn't run)";

/** Everything on record for a region; `region` null when no capture has it. */
export function recordOf(config: Config, root: string, id: string, project?: string, now = new Date().toISOString()): RegionRecord {
  const empty: RegionRecord = { region: null, approved: { status: "none on record", why: "no capture on record has this region" }, decisions: [], history: [], origins: { ties: [], changed: [] }, levels: LEVELS };
  const at = findRegion(root, id);
  if (!at) return empty;
  const { capture: c, region: r } = at;
  const map = project ? mapFor(project, root, now, config).map : null;
  // Without the project, the source location alone (no units: they are read at the capture's commit in the project).
  let link: CodeLink | undefined;
  if (project) {
    try {
      link = codeLinks(project, root, c, at.regions, map)[at.key];
    } catch {
      link = undefined;
    }
  }
  const ties: Tie[] = [];
  if (link) ties.push({ strength: "traced", file: link.file, line: link.line, by: link.by, units: link.units.map((u) => ({ id: u.id, kind: u.kind, name: u.name })) });
  else if (r.source) {
    const s = parseSource(r.source);
    if (s) ties.push({ strength: "traced", file: s.path, line: s.line, by: r.source_by ?? "build", units: [] });
  } else if (project) {
    const screen = settings(config).screens.find((s) => s.name === c.screen);
    for (const g of guessSources(config, project, r, screen)) ties.push({ strength: "inferred", file: g.file, line: g.line, by: g.by.join("; "), units: [] });
  }
  const decisions = decisionsOn(root, id, map ? loadLinks(root) : null, link?.units.slice(0, 1).map((u) => u.id) ?? []);
  const { events } = readEvents(root);
  const mine = events.filter((e) => e.regions.includes(id));
  const flagged = (e: VisualEvent, kind: VisualEvent["kind"]) => mine.some((x) => x.kind === kind && x.capture === e.capture);
  const history: HistoryEntry[] = mine
    .filter((e) => e.kind === "region_changed")
    .map((e) => {
      const unexplained = flagged(e, "region_unexplained");
      const differs = flagged(e, "reference_differs");
      const why = [unexplained ? "no origin feeding it changed" : "", differs ? "it differs from its reference" : ""].filter(Boolean).join("; ");
      return {
        at: e.at,
        from: e.from ?? null,
        to: e.capture,
        commit: e.commit,
        what: (e.detail.what as string[] | undefined) ?? [],
        origins: (e.detail.origins as Attribution[] | undefined) ?? [],
        explained: (e.detail.explained as boolean | null | undefined) ?? null,
        regression: unexplained || differs,
        ...(why ? { why } : {}),
      };
    });
  const changed = mine.filter((e) => e.kind === "origin_changed").map((e) => ({ at: e.at, change: e.change ?? null, origin: e.detail.origin, link: e.detail.link }));
  return {
    region: { id, what: describe(r), screen: c.screen, viewport: viewportOf(c), capture: c.id, at: c.at, box: r.box.map(Math.round) },
    approved: approvedOf(config, root, id),
    decisions: decisions.map((d) => ({ id: d.id, text: d.text, status: d.status, via: d.via, ...(d.at ? { at: d.at } : {}) })),
    history,
    origins: { ties, changed },
    levels: LEVELS,
  };
}

/** A region's approved appearance: the approved references covering it, open first, then stale ones (never counted). */
function approvedOf(config: Config, root: string, id: string): RegionRecord["approved"] {
  const { states } = referenceStates(config, root, settings(config).screens, false);
  const mine = states.filter((s) => s.status === "approved" && s.ref.regions.some((g) => g.id === id));
  const say = (s: RefState) => `${s.ref.id} (${s.ref.kind}), approved by ${s.item ?? "?"}`;
  const open = mine.filter((s) => !s.stale.length);
  if (open.length) return { status: "approved", why: open.map(say).join("; "), references: open.map((s) => s.ref.id) };
  if (mine.length) return { status: "stale", why: `${mine.map((s) => `${say(s)}, stale: ${s.stale.join("; ")}`).join("; ")}; it counts for nothing until the owner's word replaces it`, references: mine.map((s) => s.ref.id) };
  return { status: "none on record", why: "no reference covers this region" };
}

const sayOrigin =(a: Attribution) => `${a.origin.file ?? a.origin.source} (${a.origin.kind}): ${a.level}`;

/** `sieve visual record <region id>`: the lines to print. */
export function recordReport(config: Config, project: string, root: string, id: string): { lines: string[]; code: number } {
  const rec = recordOf(config, root, id, project);
  if (!rec.region) return { lines: [`sieve visual record: no capture on record has region ${id} (\`sieve visual regions <capture>\` lists a capture's regions).`], code: 1 };
  const g = rec.region;
  const lines = [`${id}: ${g.what} on ${g.screen} ${g.viewport}, last seen in capture ${g.capture} (${g.at}), box ${g.box.join(",")}`];
  lines.push(`Approved appearance: ${rec.approved.status} (${rec.approved.why}). A diff from an earlier capture says what changed, never that it looks as intended.`);
  if (rec.decisions.length) lines.push("Decisions governing it:", ...rec.decisions.map((d) => `  - decision ${d.id} "${d.text}" (${d.status})${d.via === "region" ? `, linked ${d.at ?? ""} by \`sieve visual govern\`` : ", linked to the code drawing it"}`));
  else lines.push("Decisions governing it: none linked (`sieve visual govern <decision> <region>` links one).");
  const regressions = rec.history.filter((h) => h.regression).length;
  if (rec.history.length) {
    lines.push(`Change history (observed), ${rec.history.length} change${rec.history.length === 1 ? "" : "s"}, ${regressions} earlier regression${regressions === 1 ? "" : "s"}:`);
    for (const h of rec.history) {
      const origins = h.origins.length ? `origins changed: ${h.origins.map(sayOrigin).join(", ")}` : "no origin changed";
      lines.push(`  - ${h.at} ${h.from ?? "?"} to ${h.to ?? "?"} (commit ${h.commit?.slice(0, 8) ?? "none"}): ${h.what.join("; ")}; ${origins}${h.explained === null ? "; whether an origin explains it isn't known (no source location above it)" : ""}${h.regression ? `; REGRESSION: ${h.why}` : ""}`);
    }
  } else lines.push("Change history: no change of it on record (the event log starts with the first capture after it was built).");
  lines.push("Origins:");
  if (!rec.origins.ties.length) lines.push("  - none known: no source location recorded, and no guess by text or class name");
  for (const t of rec.origins.ties) {
    const units = t.units.length ? `; ${t.units.map((u) => `${u.kind} ${u.name} [id ${u.id}]`).join(", ")}` : "";
    lines.push(t.strength === "traced" ? `  - traced: ${t.file}:${t.line} (${t.by === "react" ? "recorded by React's development build" : "written by the build step"})${units}` : `  - inferred (a guess): ${t.file}:${t.line} (${t.by})`);
  }
  for (const o of rec.origins.changed) {
    const origin = o.origin as { kind?: string; file?: string; source?: string };
    lines.push(`  - changed (from the change record): ${origin.file ?? origin.source} (${origin.kind}, ${String(o.link)}) by change ${o.change ?? "?"} at ${o.at}`);
  }
  lines.push(`Attribution levels: ${rec.levels}.`);
  return { lines, code: 0 };
}

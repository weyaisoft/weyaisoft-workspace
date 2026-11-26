/**
 * `sieve visual diff` and `sieve visual regions` (docs/design/visual-atlas.md §§2, 3, 15): lasting region ids given
 * to a screen's captures, the comparability verdict for two captures, then what changed per region, structural and
 * pixel kept apart.
 */
import { existsSync, readFileSync } from "node:fs";
import { compareContexts, sayComparison, type Comparison } from "./compare.js";
import { pixelDiff, regionPixels, structuralDiff, type RegionChange } from "./diff.js";
import { assignIds, keysOf, readIdentity } from "./identity.js";
import { attributeRegion, codeOrigins, dataDiff, demonstratedFor, notReproducedIn, readAttributions } from "./origins.js";
import { decodePng, type Rgba } from "./png.js";
import type { Region } from "./regions.js";
import { imagePath, readCaptures, readRegions, type Capture } from "./store.js";

export const viewportOf = (c: Capture) => `${c.context.viewport.width}x${c.context.viewport.height}@${c.context.viewport.scale}`;

/** A capture's picture, or null when its bytes are gone or can't be read. */
export function imageOf(root: string, c: Capture): Rgba | null {
  if (!c.image) return null;
  const file = imagePath(root, c.image);
  if (!existsSync(file)) return null;
  try {
    return decodePng(readFileSync(file));
  } catch {
    return null;
  }
}

/** Gives ids to every capture of the screen at the capture's viewport, oldest first; returns each one's ids by key. */
export function idsFor(root: string, screen: string, viewport: string, all: Capture[]): { ids: Record<string, Record<string, string>>; skipped: string[] } {
  const caps = all.filter((c) => c.screen === screen && viewportOf(c) === viewport);
  const skipped: string[] = [];
  const listed = [];
  for (const c of caps) {
    const regions = readRegions(root, c.id);
    if (!regions) {
      skipped.push(c.id);
      continue;
    }
    listed.push({ id: c.id, regions, image: () => imageOf(root, c) });
  }
  return { ids: assignIds(root, screen, viewport, listed), skipped };
}

/** A region in a few words: its tag, its role when it differs, its name or text. */
export const describe = (r: Region) => {
  const bits = [r.tag, r.role && r.role !== r.tag ? r.role : "", r.name ? `"${r.name.slice(0, 50)}"` : r.text ? `"${r.text.slice(0, 50)}"` : ""].filter(Boolean);
  return bits.join(" ");
};

/** A region's structural change in words. */
export function sayChange(c: RegionChange): string[] {
  const out: string[] = [];
  if (c.moved) out.push(`moved ${c.moved[0]}, ${c.moved[1]} px`);
  if (c.resized) out.push(`resized ${c.resized[0] >= 0 ? "+" : ""}${c.resized[0]} x ${c.resized[1] >= 0 ? "+" : ""}${c.resized[1]} px`);
  const q = (v: string | undefined) => (v === undefined ? "none" : `"${v.length > 60 ? `${v.slice(0, 60)}…` : v}"`);
  if (c.text) out.push(`text ${q(c.text[0])} to ${q(c.text[1])}`);
  if (c.role) out.push(`role ${q(c.role[0])} to ${q(c.role[1])}`);
  if (c.name) out.push(`name ${q(c.name[0])} to ${q(c.name[1])}`);
  if (c.styles) out.push(...Object.entries(c.styles).map(([k, [a, b]]) => `${k} ${a ?? "none"} to ${b ?? "none"}`));
  return out;
}

export interface Pair {
  from: Capture;
  to: Capture;
  comparison: Comparison;
}

/** The two captures to diff: those named, else the last two comparable captures of the screen (newest pair first). */
export function choosePair(all: Capture[], screen: string, fromId?: string, toId?: string): { pair: Pair | null; problem?: string; latest?: [Capture, Capture] } {
  const caps = all.filter((c) => c.screen === screen);
  if (fromId || toId) {
    const find = (id: string) => all.find((c) => c.id === id);
    const to = toId ? find(toId) : caps[caps.length - 1];
    const from = fromId ? find(fromId) : undefined;
    if (!from || !to) return { pair: null, problem: `no capture ${!from ? fromId : toId} on record` };
    if (from.screen !== screen || to.screen !== screen) return { pair: null, problem: `${from.screen !== screen ? from.id : to.id} is a capture of ${from.screen !== screen ? from.screen : to.screen}, not ${screen}` };
    return { pair: { from, to, comparison: compareContexts(from.context, to.context) } };
  }
  if (caps.length < 2) return { pair: null, problem: `${caps.length ? "only one capture" : "no captures"} of ${screen} on record; take another with \`sieve visual capture ${screen}\`` };
  for (let j = caps.length - 1; j > 0; j--) {
    for (let i = j - 1; i >= 0; i--) {
      const comparison = compareContexts(caps[i]!.context, caps[j]!.context);
      if (comparison.verdict !== "not comparable") return { pair: { from: caps[i]!, to: caps[j]!, comparison } };
    }
  }
  return { pair: null, problem: `no two captures of ${screen} are comparable`, latest: [caps[caps.length - 2]!, caps[caps.length - 1]!] };
}

const sideBySide = (root: string, caps: Capture[]): string[] =>
  caps.map((c) => `  ${c.id} ${c.at} commit ${c.context.commit?.slice(0, 8) ?? "none"}${c.context.uncommitted ? " + uncommitted" : ""}, ${viewportOf(c)}, scheme ${c.context.color_scheme ?? "not recorded"}, ${c.regions} regions${c.image ? `\n    ${imagePath(root, c.image)}` : ""}`);

/** The region changes a diff found, for what is built on it (the described diff). */
export interface DiffResult {
  from: Capture;
  to: Capture;
  /** Changed regions in the later capture (the earlier one for a region gone), with what changed in words. */
  changed: { id: string; key: string; side: "to" | "from"; region: Region; what: string[] }[];
}

/**
 * `sieve visual diff`: the lines to print, and whether a diff was offered. Given the project, each changed region's
 * origins (§12, origins.ts): the code and declared data that changed between the captures, ties and attribution levels.
 */
export function diffReport(root: string, screen: string, fromId?: string, toId?: string, project?: string): { lines: string[]; code: number; result?: DiffResult } {
  const { captures, bad } = readCaptures(root);
  const lines: string[] = [];
  if (bad.length) lines.push(`Capture records that fail their schema (not used): ${bad.join("; ")}`);
  const chosen = choosePair(captures, screen, fromId, toId);
  if (!chosen.pair) {
    lines.push(`sieve visual diff: ${chosen.problem}.`);
    if (chosen.latest) {
      const c = compareContexts(chosen.latest[0].context, chosen.latest[1].context);
      lines.push(...sayComparison(c), "The last two, side by side:", ...sideBySide(root, chosen.latest));
    }
    return { lines, code: 1 };
  }
  const { from, to, comparison } = chosen.pair;
  lines.push(`${screen}: ${from.id} (${from.at}) to ${to.id} (${to.at})`);
  lines.push(...sayComparison(comparison));
  if (comparison.verdict === "not comparable") {
    lines.push("Side by side:", ...sideBySide(root, [from, to]));
    return { lines, code: 0 };
  }
  const vp = viewportOf(to);
  const { ids, skipped } = idsFor(root, screen, vp, captures);
  const regionsFrom = readRegions(root, from.id);
  const regionsTo = readRegions(root, to.id);
  if (!regionsFrom || !regionsTo || !ids[from.id] || !ids[to.id]) {
    lines.push(`The regions of ${!regionsFrom || !ids[from.id] ? from.id : to.id} aren't kept, so no region diff.${skipped.length ? ` (Captures without regions: ${skipped.join(", ")}.)` : ""}`);
    return { lines, code: 1 };
  }
  const s = structuralDiff(regionsFrom, regionsTo, { from: ids[from.id]!, to: ids[to.id]! });
  const imgA = imageOf(root, from);
  const imgB = imageOf(root, to);
  const keysTo = keysOf(regionsTo);
  let pixels: ReturnType<typeof regionPixels> | null = null;
  let total = 0;
  let pixelNote = "";
  if (!imgA || !imgB) pixelNote = `Pixel diff: not made, the picture of ${!imgA ? from.id : to.id} isn't kept.`;
  else {
    try {
      const d = pixelDiff(imgA, imgB);
      total = d.changed;
      pixels = regionPixels(d, regionsTo.map((r, i) => ({ key: keysTo[i]!, box: r.box })));
      pixelNote = `Pixel diff (measured, tolerance from V3's noise): ${d.changed} of ${d.width * d.height} pixels changed (${((d.changed / (d.width * d.height)) * 100).toFixed(2)}%).`;
    } catch (error) {
      pixelNote = `Pixel diff: not made: ${(error as Error).message}.`;
    }
  }
  const map = readIdentity(root, screen, vp);
  const howTo = map.captures.find((c) => c.id === to.id)?.how ?? {};
  // Per region, in the later capture's order: structural changes, then its changed pixels when it is the innermost
  // region holding them.
  const byTo = new Map(s.changed.map((c) => [c.to, c]));
  // A new region that an earlier id may have become (copies, splits): said so, not just "appeared".
  const mayBe = new Map<string, string[]>();
  for (const g of s.gone) {
    const e = map.ids[g.id];
    if (e?.status === "ambiguous" && e.ambiguous_at === to.id) for (const c of e.candidates ?? []) mayBe.set(c, [...(mayBe.get(c) ?? []), g.id]);
  }
  // Origins (§12): what changed between the two captures besides the pictures, and each region's tie and level.
  const origins = project ? [...codeOrigins(project, root, from, to), ...dataDiff(root, from.id, to.id).origins] : [];
  const unobserved = project ? dataDiff(root, from.id, to.id).unobserved : [];
  const runs = project ? readAttributions(root) : [];
  const originLine = (r: Region, all: Region[], key: string, side: "to" | "from") => (project ? [`    origin: ${attributeRegion(r, all, origins, unobserved, demonstratedFor(runs, from.id, to.id, key, side), notReproducedIn(runs, from.id, to.id, key)).say}`] : []);
  const changed: DiffResult["changed"] = [];
  const regionLines: string[] = [];
  regionsTo.forEach((r, i) => {
    const key = keysTo[i]!;
    const id = ids[to.id]![key]!;
    const change = byTo.get(key);
    const px = pixels?.get(key);
    const showPx = px && px.changed > 0 && px.innermost;
    const appeared = s.appeared.some((a) => a.key === key);
    if (!change && !showPx && !appeared) return;
    const what: string[] = [];
    if (appeared) what.push(mayBe.has(id) ? `new id; may continue ${mayBe.get(id)!.join(" or ")} (ambiguous: copies)` : "appeared");
    if (change) what.push(...sayChange(change));
    if (px && px.changed > 0 && (showPx || change)) what.push(`${px.changed} pixels changed (${(px.share * 100).toFixed(1)}% of it)`);
    const followed = change && change.from !== change.to ? ` (was ${change.from}; followed by ${howTo[id] ?? "its id"})` : "";
    regionLines.push(`  ${id} ${describe(r)} at ${key}${followed}: ${what.join("; ")}`, ...originLine(r, regionsTo, key, "to"));
    changed.push({ id, key, side: "to", region: r, what });
  });
  const goneLines = s.gone.flatMap((g) => {
    const e = map.ids[g.id];
    const state = e?.status === "ambiguous" ? `ambiguous between ${e.candidates?.join(", ")}` : "gone";
    changed.push({ id: g.id, key: g.key, side: "from", region: g.region, what: [state] });
    return [`  ${g.id} ${describe(g.region)} at ${g.key}: ${state}`, ...originLine(g.region, regionsFrom, g.key, "from")];
  });
  lines.push(pixelNote);
  if (project) {
    const said = origins.length ? `co-changed between the captures: ${origins.map((o) => o.label).join("; ")}` : "nothing recorded changed between the captures (no code, no declared data)";
    lines.push(`Origins (§12; co-changed is not cause, only a reproduction shows cause): ${said}.${unobserved.length ? ` Not observed in both, so never credited: ${unobserved.map((u) => `${u.source} (${u.why})`).join("; ")}.` : ""}`);
  }
  lines.push(`Structural diff (observed), by region id: ${s.changed.length} changed, ${s.appeared.length} appeared, ${s.gone.length} gone.`);
  if (regionLines.length) lines.push("Per region (structural, then pixels where this is the innermost region holding them):", ...regionLines);
  if (goneLines.length) lines.push("Not in the later capture:", ...goneLines);
  if (!regionLines.length && !goneLines.length) lines.push(total ? "No region changed in its structure; the changed pixels are listed above." : "Nothing changed: no region's structure and no pixel.");
  return { lines, code: 0, result: { from, to, changed } };
}

/** `sieve visual regions <capture>`: each region with its lasting id and how it continued. */
export function regionsReport(root: string, captureId: string): { lines: string[]; code: number } {
  const { captures } = readCaptures(root);
  const c = captures.find((x) => x.id === captureId);
  if (!c) return { lines: [`sieve visual regions: no capture ${captureId} on record (\`sieve visual captures\` lists them).`], code: 1 };
  const regions = readRegions(root, c.id);
  if (!regions) return { lines: [`sieve visual regions: the regions of ${c.id} aren't kept.`], code: 1 };
  const vp = viewportOf(c);
  const { ids } = idsFor(root, c.screen, vp, captures);
  const map = readIdentity(root, c.screen, vp);
  const record = map.captures.find((x) => x.id === c.id);
  const keys = keysOf(regions);
  const lines = [`${c.id} ${c.screen} ${vp} at ${c.at}, commit ${c.context.commit?.slice(0, 8) ?? "none"}: ${regions.length} regions in the shot (${c.regions_outside} outside it)`];
  regions.forEach((r, i) => {
    const id = ids[c.id]?.[keys[i]!] ?? "no id";
    const e = map.ids[id];
    const how = record?.how[id];
    const origin = e && e.first === c.id ? "new here" : how ? `continued (${how})` : "continued";
    lines.push(`  ${id} ${keys[i]} | ${describe(r)} | ${r.box.map(Math.round).join(",")} | ${origin}`);
  });
  return { lines, code: 0 };
}

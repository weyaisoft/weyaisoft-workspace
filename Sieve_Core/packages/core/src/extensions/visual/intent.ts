/**
 * `sieve visual compare <screen>`: the latest capture against the screen's open references (docs/design/visual-atlas.md
 * §13). The evidence rule:
 * - a diff against the previous capture answers "what changed"; only a comparison against an approved, open, not stale
 *   reference answers "how it differs from what was approved";
 * - "looks as intended" needs that comparison to match for every region a reference covers, and is said only of those
 *   regions; a region no approved reference covers has "no approved appearance on record";
 * - a clean diff from the previous capture is never evidence that the screen is right: it is named and not counted.
 *
 * Per kind: a capture reference is compared by structure (observed) and by its region's pixels (measured, the same
 * tolerance as the diff); a picture by its pixels at the same scale, and only by look (not evidence) at another; an HTML
 * mockup by structure only (never pixels: a mockup isn't a render); a picture mockup and an annotation by description
 * (judged), which isn't built, so they are shown and never counted as matching.
 */
import type { Config } from "../../config.js";
import { settings } from "./capture.js";
import { compareContexts } from "./compare.js";
import { TOLERANCE } from "./diff.js";
import { logEvents, readEvents, type VisualEvent } from "./events.js";
import { keysOf as keysOfRegions, lookLikeness, lookOf, matchRegions, signatures } from "./identity.js";
import { decodePng, type Rgba } from "./png.js";
import type { Region } from "./regions.js";
import { mockupFile, referenceStates, sayState, type RefState, type Reference } from "./references.js";
import { idsFor, imageOf, viewportOf } from "./report.js";
import { imagePath, readCaptures, readRegions, type Capture } from "./store.js";
import { existsSync, readFileSync } from "node:fs";

export type RegionVerdict = "as approved" | "differs" | "not comparable" | "not measured";

export interface RegionResult {
  id: string;
  /** Its key in the capture compared, when it is there. */
  key?: string;
  ref: string;
  kind: Reference["kind"];
  verdict: RegionVerdict;
  /** What differs, or why it isn't compared, in words; each labelled with its assurance. */
  says: string[];
}

export interface IntentResult {
  screen: string;
  capture: Capture | null;
  /** "as intended" only when every covered region matched an approved, open reference. */
  verdict: "as intended" | "differs" | "not shown";
  results: RegionResult[];
  /** Regions of the latest capture no approved reference covers. */
  uncovered: string[];
  states: RefState[];
  lines: string[];
}

const SAME_SCALE = 0.01;

/**
 * A region's crop: the part of its box inside the picture (found by V9 on Sieve's app: regions reaching below the shot
 * had no crop at all, and were judged on structure alone though pixels inside them had changed). `clipped` says it was
 * only a part.
 */
function crop(img: Rgba, box: [number, number, number, number], scale = 1): { w: number; h: number; data: Uint8Array; clipped: boolean } | null {
  const bx = Math.round(box[0] * scale);
  const by = Math.round(box[1] * scale);
  const bw = Math.round(box[2] * scale);
  const bh = Math.round(box[3] * scale);
  const x0 = Math.max(0, bx);
  const y0 = Math.max(0, by);
  const w = Math.min(img.width, bx + bw) - x0;
  const h = Math.min(img.height, by + bh) - y0;
  if (w <= 0 || h <= 0) return null;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + w) * 4), y * w * 4);
  return { w, h, data, clipped: w !== bw || h !== bh };
}

/** Pixels that differ between two crops of the same size, by more than the diff's tolerance. */
function cropDiff(a: { data: Uint8Array }, b: { data: Uint8Array }): number {
  let n = 0;
  for (let k = 0; k < a.data.length; k += 4) {
    if (Math.abs(a.data[k]! - b.data[k]!) > TOLERANCE || Math.abs(a.data[k + 1]! - b.data[k + 1]!) > TOLERANCE || Math.abs(a.data[k + 2]! - b.data[k + 2]!) > TOLERANCE || Math.abs(a.data[k + 3]! - b.data[k + 3]!) > TOLERANCE) n++;
  }
  return n;
}

const STRUCT = ["text", "role", "name"] as const;

/** Structural differences of one region against how it was approved (observed). */
function structure(a: Region, b: Region, withPlace: boolean): string[] {
  const out: string[] = [];
  const q = (v: string | undefined) => (v === undefined ? "none" : `"${v.length > 50 ? `${v.slice(0, 50)}…` : v}"`);
  for (const k of STRUCT) if (a[k] !== b[k]) out.push(`${k} ${q(b[k])} approved, now ${q(a[k])}`);
  for (const s of new Set([...Object.keys(a.styles), ...Object.keys(b.styles)])) if (a.styles[s] !== b.styles[s]) out.push(`${s} ${b.styles[s] ?? "none"} approved, now ${a.styles[s] ?? "none"}`);
  const dw = Math.round(a.box[2] - b.box[2]);
  const dh = Math.round(a.box[3] - b.box[3]);
  if (dw || dh) out.push(`size ${Math.round(b.box[2])}x${Math.round(b.box[3])} approved, now ${Math.round(a.box[2])}x${Math.round(a.box[3])}`);
  if (withPlace) {
    const dx = Math.round(a.box[0] - b.box[0]);
    const dy = Math.round(a.box[1] - b.box[1]);
    if (dx || dy) out.push(`moved ${dx}, ${dy} px from where it was approved`);
  }
  return out;
}

/**
 * The latest capture of a screen (or the one named) against its references. `write` false (a hook asking): an approval
 * or a picture to keep is left for a command to record.
 */
export function intentReport(config: Config, root: string, screen: string, captureId?: string, write = true): IntentResult {
  const s = settings(config);
  const { captures, bad } = readCaptures(root);
  const lines: string[] = [];
  if (bad.length) lines.push(`Capture records that fail their schema (not used): ${bad.join("; ")}`);
  const ofScreen = captures.filter((c) => c.screen === screen);
  const named = captureId ? ofScreen.findIndex((c) => c.id === captureId) : ofScreen.length - 1;
  if (captureId && named < 0) {
    lines.push(`sieve visual compare: no capture ${captureId} of ${screen} on record (\`sieve visual captures ${screen}\` lists them).`);
    return { screen, capture: null, verdict: "not shown", results: [], uncovered: [], states: [], lines };
  }
  // Captures after the one compared don't move its region ids; staleness is judged against the latest.
  const caps = ofScreen.slice(0, named + 1);
  const latest = caps[caps.length - 1] ?? null;
  // Ids first, so every reference's regions are followed to the latest capture before staleness is judged.
  const vps = [...new Set(caps.map(viewportOf))];
  const idsByVp = new Map(vps.map((vp) => [vp, idsFor(root, screen, vp, captures).ids]));
  const { states: all, bad: badRefs } = referenceStates(config, root, s.screens, write);
  if (badRefs.length) lines.push(`Reference records that fail their schema (not used): ${badRefs.join("; ")}`);
  const states = all.filter((x) => x.ref.screen === screen);
  const out: IntentResult = { screen, capture: latest, verdict: "not shown", results: [], uncovered: [], states, lines };
  if (!latest) {
    lines.push(`${screen}: no captures on record; take one with \`sieve visual capture ${screen}\`. Nothing here says how it looks.`);
    for (const st of states) lines.push(`  ${sayState(st)}`);
    return out;
  }
  const vp = viewportOf(latest);
  const regionsNow = readRegions(root, latest.id);
  const ids = idsByVp.get(vp)?.[latest.id] ?? {};
  const keyOf = new Map(Object.entries(ids).map(([k, id]) => [id, k]));
  const imgNow = imageOf(root, latest);
  lines.push(`${screen}: ${captureId ? "the capture" : "the latest capture"} ${latest.id} (${latest.at}), commit ${latest.context.commit?.slice(0, 8) ?? "none"}${latest.context.uncommitted ? " + uncommitted" : ""}, ${vp}, against the screen's references.`);
  lines.push("Only an approved, open reference says how it should look; a diff against an earlier capture says only what changed, and is never counted here.");

  // The previous comparable capture: named when it is identical, so a clean diff is seen not to count.
  const prev = [...caps.slice(0, -1)].reverse().find((c) => viewportOf(c) === vp && compareContexts(c.context, latest.context).verdict !== "not comparable");
  if (prev && prev.image && prev.image === latest.image) lines.push(`The previous capture ${prev.id} is identical to this one (the same picture): that says nothing changed since it, not that the screen looks as intended. Not counted.`);

  const open = states.filter((x) => x.status === "approved" && !x.stale.length);
  const shown = states.filter((x) => !open.includes(x));
  if (shown.length) {
    lines.push("References that don't count here:");
    for (const st of shown) lines.push(`  ${sayState(st)}`);
  }
  const covered = new Set<string>();
  for (const st of open) {
    const ref = st.ref;
    if (ref.viewport !== vp) {
      lines.push(`  ${ref.id} (${ref.kind}) is for ${ref.viewport}; the latest capture is ${vp}: not comparable, not compared.`);
      for (const g of ref.regions) out.results.push({ id: g.id, ref: ref.id, kind: ref.kind, verdict: "not comparable", says: [`the reference is for ${ref.viewport}, the capture is ${vp}`] });
      continue;
    }
    lines.push(`Against ${ref.id} (${ref.kind}${ref.note ? `, "${ref.note}"` : ""}), approved by ${st.item}:`);
    if (ref.kind === "capture" && ref.capture === latest.id) lines.push(`  The capture compared is the reference's own (${latest.id}): it matches by being the same capture.`);
    const results = compareOne(root, st, latest, regionsNow, keyOf, imgNow, captures);
    for (const r of results) {
      covered.add(r.id);
      const key = keyOf.get(r.id);
      if (key) r.key = key;
      out.results.push(r);
      lines.push(`  ${r.id}${key ? ` ${key}` : ""}: ${r.verdict}${r.says.length ? `: ${r.says.join("; ")}` : ""}`);
    }
  }
  if (write) logDiffers(root, latest, out.results);
  out.uncovered = Object.values(ids).filter((id) => !covered.has(id));
  const total = Object.keys(ids).length;
  if (!open.length) lines.push(`No approved appearance on record for any of the ${total} regions of ${screen}: nothing here says it looks as intended.`);
  else if (out.uncovered.length) lines.push(`No approved appearance on record for ${out.uncovered.length} of the ${total} regions (every region not named above; \`sieve visual regions ${latest.id}\` lists them).`);
  const counted = out.results;
  const differs = counted.filter((r) => r.verdict === "differs");
  const unsure = counted.filter((r) => r.verdict !== "as approved" && r.verdict !== "differs");
  if (!counted.length) out.verdict = "not shown";
  else if (differs.length) out.verdict = "differs";
  else if (unsure.length) out.verdict = "not shown";
  else out.verdict = "as intended";
  const regionsWord = (n: number) => `${n} region${n === 1 ? "" : "s"}`;
  if (out.verdict === "as intended") lines.push(`Looks as intended, for the ${regionsWord(counted.length)} an approved reference covers: each matches it (measured and observed). This says it matches what was approved, not that it is good${out.uncovered.length ? "; the other regions have no approved appearance on record" : ""}.`);
  else if (out.verdict === "differs") lines.push(`Differs from what was approved in ${regionsWord(new Set(differs.map((r) => r.id)).size)}${unsure.length ? `; ${regionsWord(new Set(unsure.map((r) => r.id)).size)} not compared or not measured` : ""}. Not as intended.`);
  else lines.push(`Not shown to look as intended${unsure.length ? `: ${regionsWord(new Set(unsure.map((r) => r.id)).size)} covered by a reference weren't compared or measured` : ""}.`);
  return out;
}

/** A capture's differences from each reference, in the event log (events.ts, read by the record query): once each. */
function logDiffers(root: string, capture: Capture, results: RegionResult[]): void {
  const byRef = new Map<string, string[]>();
  for (const r of results) if (r.verdict === "differs") byRef.set(r.ref, [...new Set([...(byRef.get(r.ref) ?? []), r.id])]);
  if (!byRef.size) return;
  const { events } = readEvents(root);
  const out: VisualEvent[] = [];
  for (const [ref, regions] of byRef) {
    if (events.some((e) => e.kind === "reference_differs" && e.capture === capture.id && e.detail.ref === ref)) continue;
    const says = Object.fromEntries(results.filter((r) => r.ref === ref && r.verdict === "differs").map((r) => [r.id, r.says]));
    out.push({ v: 1, at: new Date().toISOString(), kind: "reference_differs", screen: capture.screen, viewport: viewportOf(capture), capture: capture.id, commit: capture.context.commit ?? null, regions, detail: { ref, says } });
  }
  logEvents(root, out);
}

function compareOne(root: string, st: RefState, latest: Capture, regionsNow: Region[] | null, keyOf: Map<string, string>, imgNow: Rgba | null, captures: Capture[]): RegionResult[] {
  const ref = st.ref;
  const base = (id: string) => ({ id, ref: ref.id, kind: ref.kind });
  const now = (id: string) => {
    const key = keyOf.get(id);
    if (!key || !regionsNow) return null;
    const keys = keysOfRegions(regionsNow);
    const i = keys.indexOf(key);
    return i >= 0 ? regionsNow[i]! : null;
  };
  if (ref.kind === "annotation" || (ref.kind === "mockup" && !ref.mockup_html)) {
    return ref.regions.map((g) => {
      const r = now(g.id);
      const current = r ? `now: ${[r.text ? `text "${r.text.slice(0, 40)}"` : "", `color ${r.styles.color ?? "?"}`, `background ${r.styles["background-color"] ?? "?"}`].filter(Boolean).join(", ")} (observed)` : "not in the latest capture";
      const what = ref.kind === "annotation" ? `the owner's words "${ref.note}"` : "a picture mockup";
      return { ...base(g.id), verdict: "not measured" as const, says: [`${what} can only be compared by description (judged), which isn't built (it needs settings models.images and V6 to show its words are reliable)`, current] };
    });
  }
  if (ref.kind === "mockup") {
    let mock: Region[] = [];
    try {
      mock = JSON.parse(readFileSync(mockupFile(root, ref.id), "utf8")) as Region[];
    } catch {
      return ref.regions.map((g) => ({ ...base(g.id), verdict: "not measured" as const, says: ["the mockup's structure isn't kept"] }));
    }
    if (!regionsNow) return ref.regions.map((g) => ({ ...base(g.id), verdict: "not measured" as const, says: ["the latest capture's regions aren't kept"] }));
    const sNow = signatures(regionsNow, null);
    const sMock = signatures(mock, null);
    const { matches } = matchRegions(sMock, sNow);
    const toMock = new Map(matches.filter((m) => m.status === "region").map((m) => [m.to, m.from]));
    const mockByKey = new Map(keysOfRegions(mock).map((k, i) => [k, mock[i]!]));
    return ref.regions.map((g) => {
      const key = keyOf.get(g.id);
      const r = now(g.id);
      if (!key || !r) return { ...base(g.id), verdict: "differs" as const, says: ["not in the latest capture"] };
      const mk = toMock.get(key);
      const m = mk ? mockByKey.get(mk) : undefined;
      if (!m) return { ...base(g.id), verdict: "differs" as const, says: ["the mockup has no region this one continues (structure, observed)"] };
      const d = structure(r, m, false).filter((x) => !x.startsWith("size"));
      return { ...base(g.id), verdict: d.length ? ("differs" as const) : ("as approved" as const), says: d.length ? d.map((x) => `${x} (structure, observed; mockups are never compared by pixels)`) : ["the same text, role, name and styles as the mockup (structure, observed; never by pixels)"] };
    });
  }
  if (ref.kind === "capture") {
    const from = captures.find((c) => c.id === ref.capture);
    if (!from) return ref.regions.map((g) => ({ ...base(g.id), verdict: "not measured" as const, says: [`its capture ${ref.capture} isn't on record`] }));
    const cmp = compareContexts(from.context, latest.context);
    if (cmp.verdict === "not comparable") return ref.regions.map((g) => ({ ...base(g.id), verdict: "not comparable" as const, says: cmp.differs }));
    const regionsThen = readRegions(root, from.id);
    const keysThen = regionsThen ? keysOfRegions(regionsThen) : [];
    const imgThen = imageOf(root, from);
    const gaps = cmp.gaps.length ? [`comparable with gaps: ${cmp.gaps.join("; ")}`] : [];
    return ref.regions.map((g) => {
      const r = now(g.id);
      if (!r) return { ...base(g.id), verdict: "differs" as const, says: ["not in the latest capture"] };
      const i = keysThen.indexOf(g.key);
      const then = i >= 0 ? regionsThen![i]! : null;
      const says: string[] = [];
      let differs = false;
      if (then) {
        const d = structure(r, then, true);
        if (d.length) differs = true;
        says.push(...d.map((x) => `${x} (structure, observed)`));
      } else says.push("its approved structure isn't kept (structure not compared)");
      // Pixels are needed for "as approved": the structure alone doesn't show what a region looks like.
      let pixelsCompared = false;
      if (imgThen && imgNow) {
        const a = crop(imgThen, g.box, from.context.viewport.scale);
        const b = crop(imgNow, r.box, latest.context.viewport.scale);
        const part = a?.clipped || b?.clipped ? "; the part inside the shot" : "";
        if (!a || !b) says.push("it isn't inside both pictures (pixels not compared)");
        else if (a.w !== b.w || a.h !== b.h) {
          differs = true;
          pixelsCompared = true;
          says.push(`its picture is ${b.w}x${b.h}, approved ${a.w}x${a.h} (pixels, measured${part})`);
        } else {
          pixelsCompared = true;
          const n = cropDiff(a, b);
          if (n) {
            differs = true;
            says.push(`${n} of ${a.w * a.h} pixels differ from the approved capture (pixels, measured${part})`);
          } else says.push(`every pixel as approved (pixels, measured${part})`);
        }
      } else says.push("a picture isn't kept (pixels not compared)");
      return { ...base(g.id), verdict: differs ? ("differs" as const) : pixelsCompared ? ("as approved" as const) : ("not measured" as const), says: [...says, ...gaps] };
    });
  }
  // A picture the owner pasted and approved.
  const pic = st.kept && existsSync(imagePath(root, st.kept)) ? safeDecode(readFileSync(imagePath(root, st.kept))) : null;
  return ref.regions.map((g) => {
    const r = now(g.id);
    if (!r) return { ...base(g.id), verdict: "differs" as const, says: ["not in the latest capture"] };
    if (!pic) return { ...base(g.id), verdict: "not measured" as const, says: [st.not_kept ? `the picture isn't kept: ${st.not_kept}` : "the picture isn't kept"] };
    if (!imgNow || !g.in_picture) return { ...base(g.id), verdict: "not measured" as const, says: ["no picture to compare it with"] };
    const scale = ref.picture?.scale ?? 1;
    const capScale = latest.context.viewport.scale;
    const a = crop(pic, g.in_picture);
    const b = crop(imgNow, r.box, capScale);
    if (!a || !b || a.clipped || b.clipped) return { ...base(g.id), verdict: "not measured" as const, says: ["the region isn't all inside both pictures"] };
    if (Math.abs(scale - capScale) <= SAME_SCALE && a.w === b.w && a.h === b.h) {
      const n = cropDiff(a, b);
      return { ...base(g.id), verdict: n ? ("differs" as const) : ("as approved" as const), says: [n ? `${n} of ${a.w * a.h} pixels differ from the approved picture (pixels, measured)` : "every pixel as in the approved picture (pixels, measured)"] };
    }
    const la = lookOf(pic, g.in_picture);
    const lb = lookOf(imgNow, [r.box[0] * capScale, r.box[1] * capScale, r.box[2] * capScale, r.box[3] * capScale]);
    const like = la && lb ? lookLikeness(la, lb) : 0;
    return { ...base(g.id), verdict: "not measured" as const, says: [`the picture is at scale ${scale}, the capture at ${capScale}: compared by look only (likeness ${like.toFixed(2)}), which isn't evidence either way`] };
  });
}

function safeDecode(bytes: Buffer): Rgba | null {
  try {
    return decodePng(bytes);
  } catch {
    return null;
  }
}

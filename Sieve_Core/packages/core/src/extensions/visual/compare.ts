/**
 * What makes two captures comparable (docs/design/visual-atlas.md §15). Before two captures are diffed, their
 * comparison contexts are put side by side:
 * - comparable: every required field was observed in both and is equal; what changed is the change under study (the
 *   code: commit and uncommitted changes; the declared data sources), named;
 * - comparable with gaps: a required field or a declared data source wasn't observed in one or both: the diff is
 *   shown with the unobserved inputs named, since the change may come from them;
 * - not comparable: a required field differs (named): no diff is offered as evidence, only the two side by side.
 *
 * Which fields are required was measured, not chosen (V3b, §9, "Result (2026-11-26)"): Sieve's app at one commit,
 * one input changed at a time, 8 screens. The viewport changed the picture's size and the colour scheme changed every
 * pixel; the clock (live, or held at either of two instants), animations left running, and Edge instead of Chrome
 * changed none; the data changed only the screen that draws it. So only the viewport (with its scale) and the colour
 * scheme are required. The other recorded fields are noted when they differ, not held against the diff; the state's
 * steps, the user, the fonts and the platform weren't varied, so nothing is known yet about them.
 */
import { samePath } from "./paths.js";
import type { Context } from "./store.js";

export const REQUIRED = ["viewport", "color_scheme"] as const;

export type Verdict = "comparable" | "comparable with gaps" | "not comparable";

export interface Comparison {
  verdict: Verdict;
  /** Required fields that differ: why it isn't comparable. */
  differs: string[];
  /** Inputs not observed in one or both captures. */
  gaps: string[];
  /** The change under study: code and declared data that differ. */
  changed: string[];
  /** Other recorded fields that differ, not shown to move pixels. */
  notes: string[];
}

const vp = (c: Context) => `${c.viewport.width}x${c.viewport.height}@${c.viewport.scale}`;
const short = (s: string | null) => (s ? s.slice(0, 8) : "none");

export function compareContexts(a: Context, b: Context): Comparison {
  const out: Comparison = { verdict: "comparable", differs: [], gaps: [], changed: [], notes: [] };
  if (vp(a) !== vp(b)) out.differs.push(`viewport ${vp(a)} vs ${vp(b)}`);
  // A capture made before the scheme was recorded (null) didn't observe it.
  if (a.color_scheme === null || b.color_scheme === null) out.gaps.push(`color_scheme not recorded in ${a.color_scheme === null ? (b.color_scheme === null ? "either capture" : "the earlier capture") : "the later capture"}`);
  else if (a.color_scheme !== b.color_scheme) out.differs.push(`color_scheme ${a.color_scheme} vs ${b.color_scheme}`);
  if (a.commit !== b.commit) out.changed.push(`commit ${short(a.commit)} to ${short(b.commit)}`);
  if (a.uncommitted !== b.uncommitted) out.changed.push(a.uncommitted && b.uncommitted ? "the uncommitted changes differ" : `uncommitted changes ${a.uncommitted ? "present" : "none"} to ${b.uncommitted ? "present" : "none"}`);
  // One place however it is written (found on real use, 2026-11-26: "D:/..." in one capture and "D:\..." in another).
  if (!samePath(a.checkout, b.checkout)) out.notes.push(`checkout ${a.checkout} vs ${b.checkout}`);
  const sources = new Set([...a.data.map((d) => d.source), ...b.data.map((d) => d.source)]);
  for (const s of sources) {
    const x = a.data.find((d) => d.source === s);
    const y = b.data.find((d) => d.source === s);
    if (!x || !y) out.gaps.push(`data ${s} declared in only the ${x ? "earlier" : "later"} capture`);
    else if (x.seen !== "observed" || y.seen !== "observed") out.gaps.push(`data ${s} not observed in ${x.seen !== "observed" && y.seen !== "observed" ? "either capture" : x.seen !== "observed" ? "the earlier capture" : "the later capture"}`);
    else if (x.fingerprint !== y.fingerprint) out.changed.push(`data ${s}`);
  }
  const note = (name: string, p: unknown, q: unknown) => p !== q && out.notes.push(`${name} ${String(p)} vs ${String(q)}`);
  note("state steps", a.state.steps, b.state.steps);
  note("user", a.state.user, b.state.user);
  note("browser", a.renderer.browser, b.renderer.browser);
  note("platform", a.renderer.platform, b.renderer.platform);
  note("fonts", a.renderer.fonts, b.renderer.fonts);
  note("clock", a.clock_at ?? a.steadiers.clock, b.clock_at ?? b.steadiers.clock);
  note("animations", a.steadiers.animations, b.steadiers.animations);
  out.verdict = out.differs.length ? "not comparable" : out.gaps.length ? "comparable with gaps" : "comparable";
  return out;
}

/** The verdict in words, first line first. */
export function sayComparison(c: Comparison): string[] {
  const lines = [
    c.verdict === "not comparable"
      ? `Not comparable: ${c.differs.join("; ")}. No diff is offered as evidence; the two captures are listed side by side.`
      : c.verdict === "comparable with gaps"
        ? `Comparable with gaps: ${c.gaps.join("; ")}. A change below may come from what wasn't observed.`
        : "Comparable: every required field was observed in both and is equal.",
  ];
  if (c.changed.length) lines.push(`Changed between them (the change under study): ${c.changed.join("; ")}.`);
  else if (c.verdict !== "not comparable") lines.push("Nothing recorded changed between them (code and declared data the same).");
  if (c.notes.length) lines.push(`Also differs (not shown to move pixels): ${c.notes.join("; ")}.`);
  return lines;
}

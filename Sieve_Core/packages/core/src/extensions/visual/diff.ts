/**
 * The three diff kinds, kept apart (docs/design/visual-atlas.md §3):
 * - pixel (measured): per region, the pixels that differ by more than the tolerance, and their share of its box;
 * - structural (observed): by lasting region id, what appeared, went, moved, resized, and whose text, role, accessible
 *   name or computed style changed;
 * - described (judged): a model's words for what changed. Not built in this part: pictures in model calls (core change
 *   1 in §1) landed alongside it, behind settings `models.images`; the described diff on top of them, with V6 to
 *   show whether its words are reliable enough, is later. `describeDiff` is the seam, and says so.
 */
import type { Rgba } from "./png.js";
import type { Region } from "./regions.js";

/**
 * A pixel counts as changed when one of its channels differs by more than this. Measured (V3, §9, "Result
 * (2026-11-26)"): Sieve's app captured again and again at one commit, 8 screens × 5 captures, gave byte-identical
 * pictures (no channel ever differed), so any difference is real; 0 keeps a one-pixel change visible.
 */
export const TOLERANCE = 0;

export interface PixelDiff {
  width: number;
  height: number;
  changed: number;
  /** One byte per pixel: 1 where it changed. */
  mask: Uint8Array;
}

export function pixelDiff(a: Rgba, b: Rgba, tolerance = TOLERANCE): PixelDiff {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`the pictures' sizes differ (${a.width}x${a.height} and ${b.width}x${b.height}): not compared pixel by pixel`);
  const n = a.width * a.height;
  const mask = new Uint8Array(n);
  let changed = 0;
  for (let i = 0, k = 0; i < n; i++, k += 4) {
    if (Math.abs(a.data[k]! - b.data[k]!) > tolerance || Math.abs(a.data[k + 1]! - b.data[k + 1]!) > tolerance || Math.abs(a.data[k + 2]! - b.data[k + 2]!) > tolerance || Math.abs(a.data[k + 3]! - b.data[k + 3]!) > tolerance) {
      mask[i] = 1;
      changed++;
    }
  }
  return { width: a.width, height: a.height, changed, mask };
}

export interface RegionPixels {
  changed: number;
  /** Of the region's box inside the picture. */
  share: number;
  /** No region inside it holds all of its changed pixels: the place to look. */
  innermost: boolean;
}

/** Each region's changed pixels (its box in the later capture), keyed as given. */
export function regionPixels(d: PixelDiff, regions: { key: string; box: [number, number, number, number] }[]): Map<string, RegionPixels> {
  // A summed-area table makes each box's count constant time (a page has hundreds of regions).
  const W = d.width + 1;
  const sat = new Uint32Array(W * (d.height + 1));
  for (let y = 1; y <= d.height; y++) {
    let row = 0;
    for (let x = 1; x <= d.width; x++) {
      row += d.mask[(y - 1) * d.width + (x - 1)]!;
      sat[y * W + x] = sat[(y - 1) * W + x]! + row;
    }
  }
  const out = new Map<string, RegionPixels>();
  const counted: { key: string; changed: number }[] = [];
  for (const r of regions) {
    const x0 = Math.max(0, Math.floor(r.box[0]));
    const y0 = Math.max(0, Math.floor(r.box[1]));
    const x1 = Math.min(d.width, Math.ceil(r.box[0] + r.box[2]));
    const y1 = Math.min(d.height, Math.ceil(r.box[1] + r.box[3]));
    const area = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    const changed = area ? sat[y1 * W + x1]! - sat[y0 * W + x1]! - sat[y1 * W + x0]! + sat[y0 * W + x0]! : 0;
    out.set(r.key, { changed, share: area ? Math.round((changed / area) * 10000) / 10000 : 0, innermost: changed > 0 });
    counted.push({ key: r.key, changed });
  }
  // A region isn't the place to look when one inside it (by path) holds all its changed pixels.
  const path = (k: string) => k.replace(/#\d+$/, "");
  for (const r of counted) {
    if (!r.changed) continue;
    const inner = counted.some((o) => o !== r && o.changed === r.changed && path(o.key).startsWith(`${path(r.key)}/`));
    if (inner) out.get(r.key)!.innermost = false;
  }
  return out;
}

export interface RegionChange {
  id: string;
  /** Its key in the earlier and the later capture. */
  from: string;
  to: string;
  moved?: [number, number];
  resized?: [number, number];
  text?: [string | undefined, string | undefined];
  role?: [string | undefined, string | undefined];
  name?: [string | undefined, string | undefined];
  styles?: Record<string, [string | undefined, string | undefined]>;
}

export interface Structural {
  changed: RegionChange[];
  appeared: { id: string; key: string; region: Region }[];
  gone: { id: string; key: string; region: Region }[];
}

const keyed = (regions: Region[]) => {
  const seen = new Map<string, number>();
  return regions.map((r) => {
    const n = (seen.get(r.path) ?? 0) + 1;
    seen.set(r.path, n);
    return [n === 1 ? r.path : `${r.path}#${n}`, r] as const;
  });
};

/** What changed in the structure, by region id (`ids`: each capture's region ids by key). */
export function structuralDiff(from: Region[], to: Region[], ids: { from: Record<string, string>; to: Record<string, string> }): Structural {
  const before = new Map<string, [string, Region]>();
  for (const [k, r] of keyed(from)) if (ids.from[k]) before.set(ids.from[k]!, [k, r]);
  const after = new Map<string, [string, Region]>();
  for (const [k, r] of keyed(to)) if (ids.to[k]) after.set(ids.to[k]!, [k, r]);
  const out: Structural = { changed: [], appeared: [], gone: [] };
  for (const [id, [k, a]] of before) {
    const hit = after.get(id);
    if (!hit) {
      out.gone.push({ id, key: k, region: a });
      continue;
    }
    const [k2, b] = hit;
    const c: RegionChange = { id, from: k, to: k2 };
    const dx = Math.round(b.box[0] - a.box[0]);
    const dy = Math.round(b.box[1] - a.box[1]);
    if (dx || dy) c.moved = [dx, dy];
    const dw = Math.round(b.box[2] - a.box[2]);
    const dh = Math.round(b.box[3] - a.box[3]);
    if (dw || dh) c.resized = [dw, dh];
    if (a.text !== b.text) c.text = [a.text, b.text];
    if (a.role !== b.role) c.role = [a.role, b.role];
    if (a.name !== b.name) c.name = [a.name, b.name];
    const styles: Record<string, [string | undefined, string | undefined]> = {};
    for (const s of new Set([...Object.keys(a.styles), ...Object.keys(b.styles)])) if (a.styles[s] !== b.styles[s]) styles[s] = [a.styles[s], b.styles[s]];
    if (Object.keys(styles).length) c.styles = styles;
    if (Object.keys(c).length > 3) out.changed.push(c);
  }
  for (const [id, [k, b]] of after) if (!before.has(id)) out.appeared.push({ id, key: k, region: b });
  return out;
}

/**
 * The described diff: a model's words for what changed, labelled judged and never evidence on its own. Not built yet:
 * it goes on pictures in model calls (core change 1, settings `models.images`) and waits for V6.
 */
export function describeDiff(): { kind: "described"; available: false; why: string } {
  return { kind: "described", available: false, why: "not built yet: it needs images in model calls (core change 1, settings models.images) and V6 to show its words are reliable; the pixel and structural diffs stand without it" };
}

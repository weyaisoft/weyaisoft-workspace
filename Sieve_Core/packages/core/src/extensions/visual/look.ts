/**
 * A picture the owner pastes (docs/design/visual-atlas.md §6): which declared screen it shows and which region, matched
 * against the latest captures, answered with the region's record; a match that isn't sure says so with the candidates.
 *
 * The picture is read where it already is (a file, T3's saved attachment, or the `image` part of the owner's message in
 * the transcript, decoded in memory) and never copied into the store unless it is promoted to a reference (§§13, 16).
 *
 * How it matches, by look and by the text the structure carries, without reading text out of the picture:
 * - landmarks: regions of each latest capture with one line of their own text, cut to the ink inside their box (the
 *   template). Text that appears on one screen only is what tells screens apart; text every screen shows (the
 *   navigation) counts for little: each landmark weighs 1 / the screens showing its text;
 * - the picture can be at another scale (the owner's display, a pasted picture shrunk) and another window size (the
 *   layout reflows, so no single placement holds): each landmark is looked for on its own, by normalised correlation
 *   of blurred grey levels, its size taken (not its sign) so a light picture of a dark capture matches;
 * - the scale first: the text several screens show is looked for at each step of a range and between the best steps;
 *   two or more found settle it. Then each screen's most telling landmarks are looked for at that scale only (at every
 *   step when it isn't settled, and then more must be found to be sure);
 * - a screen's score is the weight of its landmarks found; it is "sure" only when it has enough and no other screen
 *   comes close; otherwise the answer is unsure and lists the candidates. V5 (§9) measured it on real screenshots;
 * - the region: the point asked about (`--at x,y`, in the picture), carried to the capture through the nearest found
 *   landmark (local, because the layout may have reflowed), and the innermost region there; with no point, the region
 *   that best fills the picture (a pasted crop of one card is that card).
 *
 * Pictures in model calls (settings models.images) aren't used: V5 measured the matching without them (§9).
 */
import { existsSync } from "node:fs";
import { decodePng, type Rgba } from "./png.js";
import type { Region } from "./regions.js";
import { keysOf } from "./identity.js";
import { pictureBytes } from "./references.js";
import { imageOf, viewportOf } from "./report.js";
import { readRegions, type Capture } from "./store.js";

/** A grey picture: one value per pixel, 0-255. */
export interface Grey {
  w: number;
  h: number;
  v: Float32Array;
}

export function grey(img: Rgba): Grey {
  const v = new Float32Array(img.width * img.height);
  for (let i = 0, k = 0; i < v.length; i++, k += 4) {
    const a = img.data[k + 3]! / 255;
    // Transparent pixels as white, as a pasted picture shows them.
    v[i] = (0.299 * img.data[k]! + 0.587 * img.data[k + 1]! + 0.114 * img.data[k + 2]!) * a + 255 * (1 - a);
  }
  return { w: img.width, h: img.height, v };
}

/** Resized by `f` (area average when shrinking, bilinear when growing). */
export function resize(g: Grey, f: number): Grey {
  const w = Math.max(1, Math.round(g.w * f));
  const h = Math.max(1, Math.round(g.h * f));
  const v = new Float32Array(w * h);
  if (f >= 1) {
    for (let y = 0; y < h; y++) {
      const sy = Math.min(g.h - 1, (y + 0.5) / f - 0.5);
      const y0 = Math.max(0, Math.floor(sy));
      const y1 = Math.min(g.h - 1, y0 + 1);
      const ty = Math.max(0, sy - y0);
      for (let x = 0; x < w; x++) {
        const sx = Math.min(g.w - 1, (x + 0.5) / f - 0.5);
        const x0 = Math.max(0, Math.floor(sx));
        const x1 = Math.min(g.w - 1, x0 + 1);
        const tx = Math.max(0, sx - x0);
        const a = g.v[y0 * g.w + x0]! * (1 - tx) + g.v[y0 * g.w + x1]! * tx;
        const b = g.v[y1 * g.w + x0]! * (1 - tx) + g.v[y1 * g.w + x1]! * tx;
        v[y * w + x] = a * (1 - ty) + b * ty;
      }
    }
    return { w, h, v };
  }
  // Area average: each target pixel is the mean of the source pixels its box covers (weighted at the edges).
  const sx = g.w / w;
  const sy = g.h / h;
  for (let y = 0; y < h; y++) {
    const ya = y * sy;
    const yb = ya + sy;
    for (let x = 0; x < w; x++) {
      const xa = x * sx;
      const xb = xa + sx;
      let sum = 0;
      let area = 0;
      for (let yy = Math.floor(ya); yy < Math.min(g.h, Math.ceil(yb)); yy++) {
        const wy = Math.min(yb, yy + 1) - Math.max(ya, yy);
        for (let xx = Math.floor(xa); xx < Math.min(g.w, Math.ceil(xb)); xx++) {
          const wx = Math.min(xb, xx + 1) - Math.max(xa, xx);
          sum += g.v[yy * g.w + xx]! * wx * wy;
          area += wx * wy;
        }
      }
      v[y * w + x] = area ? sum / area : 255;
    }
  }
  return { w, h, v };
}

/**
 * A 3x3 box blur. Both the picture and each template are blurred before they are compared, so the way a picture was
 * shrunk or grown (sampling, smoothing) matters less than what it shows (found on the first test: a crop shrunk to 0.8
 * by plain bilinear sampling lost half its landmarks against area-averaged templates).
 */
export function blur(g: Grey): Grey {
  const v = new Float32Array(g.v.length);
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      let s = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= g.h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= g.w) continue;
          s += g.v[yy * g.w + xx]!;
          k++;
        }
      }
      v[y * g.w + x] = s / k;
    }
  }
  return { w: g.w, h: g.h, v };
}

function cropGrey(g: Grey, x0: number, y0: number, w: number, h: number): Grey {
  const v = new Float32Array(w * h);
  for (let y = 0; y < h; y++) v.set(g.v.subarray((y0 + y) * g.w + x0, (y0 + y) * g.w + x0 + w), y * w);
  return { w, h, v };
}

/** Summed tables of values and squares, for any box's mean and spread in constant time. */
export interface Tables {
  w: number;
  s: Float64Array;
  q: Float64Array;
}
export function tables(g: Grey): Tables {
  const W = g.w + 1;
  const s = new Float64Array(W * (g.h + 1));
  const q = new Float64Array(W * (g.h + 1));
  for (let y = 1; y <= g.h; y++) {
    let rs = 0;
    let rq = 0;
    for (let x = 1; x <= g.w; x++) {
      const v = g.v[(y - 1) * g.w + (x - 1)]!;
      rs += v;
      rq += v * v;
      s[y * W + x] = s[(y - 1) * W + x]! + rs;
      q[y * W + x] = q[(y - 1) * W + x]! + rq;
    }
  }
  return { w: W, s, q };
}
const boxSum = (t: Float64Array, W: number, x: number, y: number, w: number, h: number) => t[(y + h) * W + x + w]! - t[y * W + x + w]! - t[(y + h) * W + x]! + t[y * W + x]!;

/** Normalised correlation of a template with the picture at one place, over every template pixel. */
function nccAt(p: Grey, t: Grey, tMean: number, tNorm: number, x: number, y: number, pt: Tables): number {
  const n = t.w * t.h;
  const ps = boxSum(pt.s, pt.w, x, y, t.w, t.h);
  const pq = boxSum(pt.q, pt.w, x, y, t.w, t.h);
  const pMean = ps / n;
  const pVar = pq - ps * pMean;
  if (pVar <= 1e-6) return 0;
  let cross = 0;
  for (let yy = 0; yy < t.h; yy++) {
    const pr = (y + yy) * p.w + x;
    const tr = yy * t.w;
    for (let xx = 0; xx < t.w; xx++) cross += (p.v[pr + xx]! - pMean) * (t.v[tr + xx]! - tMean);
  }
  return cross / (Math.sqrt(pVar) * tNorm);
}

/**
 * The best place for a template in the picture: every place whose mean and spread are near the template's (a cheap
 * test from the summed tables) is scored on sampled pixels; the best few are scored on every pixel.
 */
export function findTemplate(p: Grey, pt: Tables, t: Grey, invert = false): { x: number; y: number; ncc: number } | null {
  if (t.w > p.w || t.h > p.h || t.w < 4 || t.h < 4) return null;
  const n = t.w * t.h;
  let tMean = 0;
  for (const v of t.v) tMean += v;
  tMean /= n;
  let tVar = 0;
  for (const v of t.v) tVar += (v - tMean) ** 2;
  const tSd = Math.sqrt(tVar / n);
  if (tSd < 6) return null;
  const tNorm = Math.sqrt(tVar);
  // Samples: the template's most contrasting pixels, and a grid.
  const grad: { i: number; g: number }[] = [];
  for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) grad.push({ i: y * t.w + x, g: Math.abs(t.v[y * t.w + x]! - tMean) });
  grad.sort((a, b) => b.g - a.g);
  const picked = new Set(grad.slice(0, 48).map((g) => g.i));
  const step = Math.max(1, Math.floor(Math.sqrt(n / 48)));
  for (let y = 0; y < t.h; y += step) for (let x = 0; x < t.w; x += step) picked.add(y * t.w + x);
  const samples = [...picked];
  const sx = Int32Array.from(samples.map((i) => i % t.w));
  const sy = Int32Array.from(samples.map((i) => Math.floor(i / t.w)));
  const tv = Float64Array.from(samples.map((i) => t.v[i]! - tMean));
  let tvn = 0;
  for (const v of tv) tvn += v * v;
  tvn = Math.sqrt(tvn);
  const best: { x: number; y: number; s: number }[] = [];
  const keep = 4;
  // Every other place first (the picture and template are blurred, so a match one pixel off still scores high), then
  // the best few and their neighbours on every pixel.
  for (let y = 0; y + t.h <= p.h; y += 2) {
    for (let x = 0; x + t.w <= p.w; x += 2) {
      const ps = boxSum(pt.s, pt.w, x, y, t.w, t.h);
      const pMean = ps / n;
      if (Math.abs(pMean - tMean) > 40 && (!invert || Math.abs(pMean - (255 - tMean)) > 40)) continue;
      const pVar = boxSum(pt.q, pt.w, x, y, t.w, t.h) / n - pMean * pMean;
      const pSd = Math.sqrt(Math.max(0, pVar));
      if (pSd < tSd * 0.5 || pSd > tSd * 2) continue;
      let cross = 0;
      let pv2 = 0;
      for (let k = 0; k < tv.length; k++) {
        const d = p.v[(y + sy[k]!) * p.w + x + sx[k]!]! - pMean;
        cross += d * tv[k]!;
        pv2 += d * d;
      }
      if (pv2 <= 1e-6) continue;
      const raw = cross / (Math.sqrt(pv2) * tvn);
      const s = invert ? Math.abs(raw) : raw;
      if (best.length < keep || s > best[best.length - 1]!.s) {
        best.push({ x, y, s });
        best.sort((a, b) => b.s - a.s);
        if (best.length > keep) best.pop();
      }
    }
  }
  let out: { x: number; y: number; ncc: number } | null = null;
  for (const b of best) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = b.x + dx;
        const y = b.y + dy;
        if (x < 0 || y < 0 || x + t.w > p.w || y + t.h > p.h) continue;
        const raw = nccAt(p, t, tMean, tNorm, x, y, pt);
        const ncc = invert ? Math.abs(raw) : raw;
        if (!out || ncc > out.ncc) out = { x, y, ncc };
      }
    }
  }
  return out;
}

export interface Landmark {
  key: string;
  text: string;
  /** In the capture's picture (device pixels). */
  box: [number, number, number, number];
  weight: number;
}

export interface Hit {
  landmark: Landmark;
  /** Where it was found in the picture (picture pixels) and how well. */
  at: [number, number, number, number];
  ncc: number;
}

export interface Candidate {
  capture: Capture;
  screen: string;
  /** Picture pixels per capture device pixel. */
  scale: number;
  score: number;
  hits: Hit[];
  landmarks: number;
  /** Whether text several screens show settled the scale (else every scale was searched). */
  pinned: boolean;
}

export interface LookParams {
  /** Scales tried: picture pixels per capture pixel. */
  scales: number[];
  /** A landmark counts as found at this normalised correlation or above. */
  found: number;
  /** Factors the best scale step is refined by. */
  refine: number[];
  /** Shared landmarks that must be found at a scale for it to be settled. */
  pin_min: number;
  /** A screen is sure with at least this landmark weight found (when the scale was pinned; else sure_unpinned) ... */
  sure_weight: number;
  sure_unpinned: number;
  /** ... and at least this many times the next screen's. */
  sure_ratio: number;
  /** The picture is searched at most this many pixels on its longer side (larger pictures are shrunk first). */
  work_side: number;
  /**
   * Whether a landmark found with its light and dark swapped counts (a light-scheme picture of a screen captured
   * dark): the correlation's size is taken, not its sign.
   */
  invert: boolean;
  /** How many shared landmarks (text several screens show) are looked for at every scale to settle the scale. */
  shared: number;
  /** How many of each screen's most telling landmarks are looked for at that scale. */
  per_screen: number;
}

/**
 * Settled by V5 on real screenshots of Sieve's app (docs/design/visual-atlas.md §9, "V5 Result"), not chosen in advance.
 */
export const LOOK: LookParams = {
  scales: [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5, 1.75, 2],
  found: 0.9,
  refine: [0.92, 0.96, 1.04, 1.08],
  pin_min: 2,
  sure_weight: 2,
  sure_unpinned: 3,
  sure_ratio: 2,
  work_side: 1000,
  invert: true,
  shared: Infinity,
  per_screen: 16,
};

const textOf = (r: Region) => (r.masked ? "" : (r.text ?? "").trim());

/**
 * The part of a box that holds ink: the pixels that differ from the box's background (its most common grey) by more
 * than INK, with a pixel of margin; null when there is too little. Found by V5 (2026-11-26): an element's box is often
 * far wider than its text (a table cell, a row), and a template of mostly empty background matched almost anything.
 */
export function inkBox(g: Grey, box: [number, number, number, number]): [number, number, number, number] | null {
  const [x0, y0, w, h] = box;
  const hist = new Uint32Array(64);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) hist[Math.min(63, Math.floor(g.v[y * g.w + x]! / 4))]!++;
  let mode = 0;
  for (let k = 1; k < 64; k++) if (hist[k]! > hist[mode]!) mode = k;
  const bg = mode * 4 + 2;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++) {
      if (Math.abs(g.v[y * g.w + x]! - bg) <= INK) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  if (maxX < 0) return null;
  const bx = Math.max(x0, minX - 1);
  const by = Math.max(y0, minY - 1);
  const bw = Math.min(x0 + w, maxX + 2) - bx;
  const bh = Math.min(y0 + h, maxY + 2) - by;
  return bw >= 8 && bh >= 6 ? [bx, by, bw, bh] : null;
}

/** How far from the background a grey level must be to count as ink (anti-aliased text edges are lighter). */
const INK = 40;
/** A line's height for its font size (CSS's normal line height is about 1.2; the margin keeps descenders in). */
const LINE = 1.35;

/**
 * The landmarks of one capture (device pixels), each weighed by how few screens show its text; with the capture's grey
 * picture, each cut to the ink inside its box (inkBox).
 */
export function landmarksOf(regions: Region[], scale: number, img: { width: number; height: number }, screensWith: (text: string) => number, g?: Grey): Landmark[] {
  const keys = keysOf(regions);
  const seen = new Set<string>();
  const out: Landmark[] = [];
  regions.forEach((r, i) => {
    const t = textOf(r);
    if (!t || seen.has(t)) return;
    const [x, y, w, h] = r.box;
    if (w < 10 || h < 8 || w > 600 || h > 120) return;
    let box: [number, number, number, number] | null = [Math.round(x * scale), Math.round(y * scale), Math.round(w * scale), Math.round(h * scale)];
    if (box[0] < 0 || box[1] < 0 || box[0] + box[2] > img.width || box[1] + box[3] > img.height) return;
    if (g) box = inkBox(g, box);
    if (!box) return;
    // One line of text only (found by V5: wrapped text, a path or a list of files, reflows at another window width
    // and is found nowhere, or somewhere wrong): its ink no taller than one and a half lines of its font.
    const font = parseFloat(r.styles["font-size"] ?? "");
    if (font > 0 && box[3] > 1.5 * font * LINE * scale) return;
    seen.add(t);
    out.push({ key: keys[i]!, text: t, box, weight: 1 / Math.max(1, screensWith(t)) });
  });
  return out;
}

export interface Target {
  capture: Capture;
  regions: Region[];
  image: Rgba;
}

/** The latest capture of each declared screen at each viewport, with its regions and picture kept. */
export function latestTargets(root: string, captures: Capture[], screen?: string): Target[] {
  const latest = new Map<string, Capture>();
  for (const c of captures) if (!screen || c.screen === screen) latest.set(`${c.screen}\0${viewportOf(c)}`, c);
  const out: Target[] = [];
  for (const c of latest.values()) {
    const regions = readRegions(root, c.id);
    const image = regions ? imageOf(root, c) : null;
    if (regions && image) out.push({ capture: c, regions, image });
  }
  return out;
}

/** Each target scored against the picture, best first. */
export function matchPicture(picture: Rgba, targets: Target[], p: LookParams = LOOK): Candidate[] {
  const textScreens = new Map<string, Set<string>>();
  for (const t of targets) for (const r of t.regions) {
    const x = textOf(r);
    if (x) textScreens.set(x, (textScreens.get(x) ?? new Set()).add(t.capture.screen));
  }
  const pg = grey(picture);
  const work = Math.min(1, p.work_side / Math.max(pg.w, pg.h));
  const pw = blur(work < 1 ? resize(pg, work) : pg);
  const pt = tables(pw);
  const prepared = targets.map((t) => {
    const g = grey(t.image);
    const lms = landmarksOf(t.regions, t.capture.context.viewport.scale, t.image, (x) => textScreens.get(x)?.size ?? 1, g);
    // The most telling first: text fewer screens show, then larger.
    lms.sort((a, b) => b.weight - a.weight || b.box[2] * b.box[3] - a.box[2] * a.box[3]);
    return { t, lms, g };
  });
  const search = (g: Grey, lm: Landmark, s: number): Hit | null => {
    const f = s * work;
    const tw = Math.round(lm.box[2] * f);
    const th = Math.round(lm.box[3] * f);
    if (tw < 6 || th < 4 || tw > pw.w || th > pw.h) return null;
    const tmpl = blur(resize(cropGrey(g, lm.box[0], lm.box[1], lm.box[2], lm.box[3]), f));
    const hit = findTemplate(pw, pt, tmpl, p.invert);
    return hit && hit.ncc >= p.found ? { landmark: lm, at: [hit.x / work, hit.y / work, tmpl.w / work, tmpl.h / work], ncc: hit.ncc } : null;
  };
  // The scale first, from text several screens show (the app's frame, its navigation): looked for at every scale, it
  // says at which the picture was taken without searching every screen's landmarks at all of them.
  const shared: { g: Grey; lm: Landmark }[] = [];
  const seen = new Set<string>();
  for (const { lms, g } of prepared) for (const lm of lms) if (lm.weight < 1 && !seen.has(lm.text)) {
    seen.add(lm.text);
    shared.push({ g, lm });
  }
  shared.sort((a, b) => b.lm.box[2] * b.lm.box[3] - a.lm.box[2] * a.lm.box[3]);
  const estimate = (s: number) => {
    const hits = shared.slice(0, p.shared).map(({ g, lm }) => search(g, lm, s)).filter((h): h is Hit => !!h);
    return { s, n: hits.length, ncc: hits.reduce((a, h) => a + h.ncc, 0) / Math.max(1, hits.length) };
  };
  const better = (a: { n: number; ncc: number }, b: { n: number; ncc: number }) => a.n > b.n || (a.n === b.n && a.ncc > b.ncc);
  let pick = { s: 1, n: 0, ncc: 0 };
  for (const s of p.scales) {
    const e = estimate(s);
    if (better(e, pick)) pick = e;
  }
  // Refined between the steps (found by V5: a window of 800 saved at 1278 pixels is scale 1.6, between 1.5 and 1.75,
  // and no landmark was found at either).
  if (pick.n >= p.pin_min) for (const f of p.refine) {
    const e = estimate(Math.round(pick.s * f * 1000) / 1000);
    if (better(e, pick)) pick = e;
  }
  // With too little shared text found (a crop of one card), every scale is searched, and more must be found to be
  // sure. One found isn't enough to settle it (found by V5: a crop of one card was pinned by a single chance hit).
  const pinned = pick.n >= p.pin_min;
  const scales = pinned ? [pick.s] : p.scales;
  const out: Candidate[] = [];
  for (const { t, lms, g } of prepared) {
    const looked = lms.slice(0, p.per_screen);
    let best: Candidate | null = null;
    for (const s of scales) {
      const hits = looked.map((lm) => search(g, lm, s)).filter((h): h is Hit => !!h);
      const score = hits.reduce((a, h) => a + h.landmark.weight, 0);
      if (!best || score > best.score) best = { capture: t.capture, screen: t.capture.screen, scale: s, score, hits, landmarks: looked.length, pinned };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score);
}

export interface LookAnswer {
  sure: boolean;
  why: string;
  best: Candidate | null;
  candidates: Candidate[];
  region?: { id?: string; key: string; region: Region; how: string; in_picture: [number, number, number, number] };
}

/** Carries a box in the capture's picture into the picture, through the nearest found landmark. */
export function toPicture(c: Candidate, box: [number, number, number, number]): [number, number, number, number] {
  const cx = box[0] + box[2] / 2;
  const cy = box[1] + box[3] / 2;
  let near = c.hits[0]!;
  let d = Infinity;
  for (const h of c.hits) {
    const dd = (h.landmark.box[0] + h.landmark.box[2] / 2 - cx) ** 2 + (h.landmark.box[1] + h.landmark.box[3] / 2 - cy) ** 2;
    if (dd < d) {
      d = dd;
      near = h;
    }
  }
  return [near.at[0] + (box[0] - near.landmark.box[0]) * c.scale, near.at[1] + (box[1] - near.landmark.box[1]) * c.scale, box[2] * c.scale, box[3] * c.scale];
}

/** Decides screen and region from the scored candidates. */
export function decide(picture: Rgba, candidates: Candidate[], regionsOf: (c: Capture) => Region[], at?: [number, number], p: LookParams = LOOK): LookAnswer {
  const best = candidates[0] ?? null;
  if (!best || best.score <= 0) return { sure: false, why: "no landmark of any latest capture was found in the picture: it doesn't look like a declared screen as last captured", best: null, candidates };
  // The next candidate of another screen (another viewport of the same screen isn't a rival).
  const rival = candidates.find((c) => c.screen !== best.screen);
  const bar = best.pinned ? p.sure_weight : p.sure_unpinned;
  const enough = best.score >= bar;
  const apart = !rival || best.score >= p.sure_ratio * rival.score;
  const sure = enough && apart;
  const why = sure
    ? `${best.hits.length} of its ${best.landmarks} landmarks found at scale ${best.scale} (weight ${best.score.toFixed(2)}${rival ? `; next, ${rival.screen}, ${rival.score.toFixed(2)}` : ""})`
    : !enough
      ? `too little found to be sure: weight ${best.score.toFixed(2)} on ${best.screen}, below ${bar}${best.pinned ? "" : " (no text every screen shows was found, so the scale isn't settled and more is needed)"}`
      : `${rival!.screen} comes close: weight ${best.score.toFixed(2)} on ${best.screen} against ${rival!.score.toFixed(2)}`;
  const answer: LookAnswer = { sure, why, best, candidates };
  const regions = regionsOf(best.capture);
  const keys = keysOf(regions);
  const scale = best.capture.context.viewport.scale;
  const dev = (r: Region): [number, number, number, number] => [r.box[0] * scale, r.box[1] * scale, r.box[2] * scale, r.box[3] * scale];
  if (at) {
    // The point, carried into the capture through the nearest found landmark.
    let near = best.hits[0]!;
    let d = Infinity;
    for (const h of best.hits) {
      // Distance to the found box's edge (0 inside it): the landmark nearest the point carries it, since the layout
      // may have reflowed between the capture and the picture.
      const ex = Math.max(h.at[0] - at[0], 0, at[0] - (h.at[0] + h.at[2]));
      const ey = Math.max(h.at[1] - at[1], 0, at[1] - (h.at[1] + h.at[3]));
      const dd = ex * ex + ey * ey;
      if (dd < d) {
        d = dd;
        near = h;
      }
    }
    const cx = near.landmark.box[0] + (at[0] - near.at[0]) / best.scale;
    const cy = near.landmark.box[1] + (at[1] - near.at[1]) / best.scale;
    let pick = -1;
    regions.forEach((r, i) => {
      const b = dev(r);
      if (cx < b[0] || cy < b[1] || cx >= b[0] + b[2] || cy >= b[1] + b[3]) return;
      if (pick < 0 || b[2] * b[3] <= regions[pick]!.box[2] * regions[pick]!.box[3] * scale * scale) pick = i;
    });
    if (pick >= 0) answer.region = { key: keys[pick]!, region: regions[pick]!, how: `the innermost region at the point, carried through the landmark "${near.landmark.text.slice(0, 30)}"`, in_picture: toPicture(best, dev(regions[pick]!)) };
    return answer;
  }
  // No point: the region that best fills the picture.
  let pick = -1;
  let bestIou = 0;
  regions.forEach((r, i) => {
    const b = toPicture(best, dev(r));
    const ix = Math.max(0, Math.min(b[0] + b[2], picture.width) - Math.max(b[0], 0));
    const iy = Math.max(0, Math.min(b[1] + b[3], picture.height) - Math.max(b[1], 0));
    const inter = ix * iy;
    const iou = inter / (b[2] * b[3] + picture.width * picture.height - inter);
    if (iou > bestIou) {
      bestIou = iou;
      pick = i;
    }
  });
  if (pick >= 0) answer.region = { key: keys[pick]!, region: regions[pick]!, how: `the region that best fills the picture (overlap ${(bestIou * 100).toFixed(0)}%)`, in_picture: toPicture(best, dev(regions[pick]!)) };
  return answer;
}

/** A picture read where it is (a file, or `transcript:<file>#<n>`); throws saying why it can't be read. */
export function readPicture(path: string): { image: Rgba; bytes: Buffer } {
  if (!path.startsWith("transcript:") && !existsSync(path)) throw new Error(`no file at ${path}`);
  const bytes = pictureBytes(path);
  return { image: decodePng(bytes), bytes };
}

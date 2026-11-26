/**
 * The described diff (docs/design/visual-atlas.md §§3, 16; V6 in §9): a model's words for what changed between two
 * comparable captures. Judged, always labelled so, and never the only evidence for a claim: the pixel and structural
 * diffs stand without it.
 *
 * Bounded by §16: no picture goes to a model unless the repo switches pictures on (settings `models.images`, the core's
 * gate in callRole) and the described diff on (`visual.described`); both are off by default. Only the captures' own
 * pictures, which were masked before the shot, cropped to the changed regions, with every region the repo masked
 * blanked again in the crop. The model sees the crops and what each region is (tag, role, name), never the structural
 * diff's words, so its answer can be held against them (V6).
 */
import type { Config } from "../../config.js";
import { callRole, type ImageInput, type Post } from "../../models.js";
import { cropRgba, encodePng } from "./crop.js";
import type { Rgba } from "./png.js";
import type { Region } from "./regions.js";
import { describe as sayRegion, imageOf, type DiffResult } from "./report.js";
import { readRegions } from "./store.js";

/**
 * When more boxes than this changed, the model is shown one box around all of them instead of each: a choice of form
 * (fewer, larger pictures), not a limit on what is shown, since the one box holds every change.
 */
export const MAX_BOXES = 8;
const PAD = 8;

type Box = [number, number, number, number];
const area = (b: Box) => b[2] * b[3];
const inside = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[0] + a[2] <= b[0] + b[2] && a[1] + a[3] <= b[1] + b[3];
const clip = (b: Box, vp: { width: number; height: number }): Box => {
  const x0 = Math.max(0, b[0]);
  const y0 = Math.max(0, b[1]);
  return [x0, y0, Math.min(vp.width, b[0] + b[2]) - x0, Math.min(vp.height, b[1] + b[3]) - y0];
};
const pad = (b: Box): Box => [b[0] - PAD, b[1] - PAD, b[2] + 2 * PAD, b[3] + 2 * PAD];

/**
 * The boxes shown: changed regions smaller than half the screen (page-wide containers say nothing a smaller region
 * doesn't), the outermost of those that nest, padded and clipped; one box around every change when there are none such
 * or more than MAX_BOXES.
 */
export function clusters(changed: { region: Pick<Region, "box"> }[], vp: { width: number; height: number }): Box[] {
  const boxes = changed.map((c) => c.region.box as Box).filter((b) => b[2] > 0 && b[3] > 0);
  const small = boxes.filter((b) => area(b) < (vp.width * vp.height) / 2);
  const outer = small.filter((b, i) => !small.some((o, j) => j !== i && inside(b, o) && (!inside(o, b) || j < i)));
  if (outer.length && outer.length <= MAX_BOXES) return outer.map((b) => clip(pad(b), vp));
  if (!boxes.length) return [];
  // Around the smaller boxes when there are any (found on real use, 2026-11-26: with the page's containers in it, the
  // one box was the whole screen).
  const around = small.length ? small : boxes;
  const x0 = Math.min(...around.map((b) => b[0]));
  const y0 = Math.min(...around.map((b) => b[1]));
  const x1 = Math.max(...around.map((b) => b[0] + b[2]));
  const y1 = Math.max(...around.map((b) => b[1] + b[3]));
  return [clip(pad([x0, y0, x1 - x0, y1 - y0]), vp)];
}

/** The model's claims: a JSON list of strings (a code fence around it is allowed), or null. */
export function parseClaims(text: string): string[] | null {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const v = JSON.parse(body) as unknown;
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;
  } catch {
    return null;
  }
}

/** A crop of a capture's picture (boxes in CSS pixels, at the capture's scale) with every masked region blanked again. */
function maskedCrop(img: Rgba, box: Box, regions: Region[], scale: number): Buffer | null {
  const copy = { ...img, data: new Uint8Array(img.data) };
  for (const r of regions) {
    if (!r.masked) continue;
    const [x0, y0] = [Math.max(0, Math.floor(r.box[0] * scale)), Math.max(0, Math.floor(r.box[1] * scale))];
    const [x1, y1] = [Math.min(img.width, Math.ceil((r.box[0] + r.box[2]) * scale)), Math.min(img.height, Math.ceil((r.box[1] + r.box[3]) * scale))];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) copy.data.set([0, 0, 0, 255], (y * img.width + x) * 4);
  }
  const c = cropRgba(copy, box, scale);
  return c.width && c.height ? encodePng(c) : null;
}

interface Options {
  home: string;
  host?: string;
  post?: Post;
  deadlineMs: number;
}

function own(c: Config): { described: boolean; describe_role: string } {
  const v = (c.settings as unknown as { visual?: { described?: boolean; describe_role?: string } }).visual ?? {};
  return { described: v.described === true, describe_role: v.describe_role || "default" };
}

/** The described diff's lines for a diff's changed regions, and the claims when a model answered. */
export async function describedDiff(config: Config, root: string, diff: DiffResult, o: Options): Promise<{ lines: string[]; claims?: string[]; model?: string }> {
  const s = own(config);
  if (!s.described) return { lines: ["Described diff (judged): off: settings visual.described is off (V6 decides whether it is switched on; docs/design/visual-atlas.md §9)."] };
  if (config.settings.models?.images !== true) return { lines: ["Described diff (judged): off: settings models.images is off, so no picture may go to a model here (§16)."] };
  if (!diff.changed.length) return { lines: ["Described diff (judged): nothing changed, so nothing was sent."] };
  const vp = diff.to.context.viewport;
  const boxes = clusters(diff.changed, vp);
  const imgA = imageOf(root, diff.from);
  const imgB = imageOf(root, diff.to);
  if (!imgA || !imgB) return { lines: [`Described diff (judged): not made: the picture of ${!imgA ? diff.from.id : diff.to.id} isn't kept.`] };
  const regionsA = readRegions(root, diff.from.id) ?? [];
  const regionsB = readRegions(root, diff.to.id) ?? [];
  const images: ImageInput[] = [];
  const named: string[] = [];
  boxes.forEach((b, i) => {
    const a = maskedCrop(imgA, b, regionsA, diff.from.context.viewport.scale ?? 1);
    const z = maskedCrop(imgB, b, regionsB, diff.to.context.viewport.scale ?? 1);
    if (!a || !z) return;
    const held = diff.changed.filter((c) => inside(c.region.box as Box, b)).sort((p, q) => area(q.region.box as Box) - area(p.region.box as Box));
    named.push(`Box ${i + 1} (${b.map(Math.round).join(", ")}): ${held.length ? held.slice(0, 1).map((c) => sayRegion(c.region)).join("") : "part of the page"}`);
    images.push({ label: `${i + 1} before`, png: a }, { label: `${i + 1} after`, png: z });
  });
  if (!images.length) return { lines: ["Described diff (judged): not made: the changed boxes fall outside the pictures."] };
  const user = `Two captures of the screen "${diff.to.screen}" (${vp.width}x${vp.height}), each box shown before and after.\n${named.join("\n")}`;
  let call;
  try {
    call = await callRole(config, s.describe_role, { system: config.instructions("visual-describe").trim(), user, images, deadlineMs: o.deadlineMs, home: o.home, host: o.host, post: o.post, accept: (t) => parseClaims(t) !== null });
  } catch (error) {
    return { lines: [`Described diff (judged): not made: ${(error as Error).message}`] };
  }
  const claims = call.text !== null ? parseClaims(call.text) : null;
  if (!claims) return { lines: [`Described diff (judged): no usable answer${call.announcements.length ? ` (${call.announcements.join(" ")})` : ""}.`] };
  const model = call.used?.model ?? "a model";
  return {
    lines: [`Described diff (judged by ${model}; a model's words, never evidence on their own):`, ...(claims.length ? claims.map((c) => `  - ${c}`) : ["  - (it saw no difference)"]), ...call.announcements.map((a) => `  ${a}`)],
    claims,
    model,
  };
}

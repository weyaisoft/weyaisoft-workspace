/**
 * Retention (docs/design/visual-atlas.md §16, "An audit record apart from the bytes"): image bytes are kept apart from
 * the records, for as long as the repo sets (`visual.keep_images`: how many captures' images to keep per screen and
 * viewport, newest first), and those an open reference or a claim cites stay until that ends. `sieve visual clean`
 * deletes the other images' bytes; the records stay, and each capture whose image went says "image removed <date>".
 * Records are never deleted.
 *
 * The default keeps every image: no cap without proof one is needed (owner, 2026-11-21). A repo sets one when its
 * store grows too big for it.
 *
 * Citations, in `cited.jsonl` (append-only; the last line for a capture and a citer decides):
 * - a reference (§13) cites the capture it was made from or compared with while it is open; whatever holds references
 *   calls `cite` and, when it is replaced or withdrawn, `uncite`;
 * - a claim: a visual or done claim the done check let through cites the capture it rested on, one per screen and
 *   viewport: a later claim's capture of the same screen and viewport ends the earlier claim's citation.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../../config.js";
import { imagePath, readCaptures, removedFile, visualDir, type Capture, type Removal } from "./store.js";

const viewportOf = (c: Capture) => `${c.context.viewport.width}x${c.context.viewport.height}@${c.context.viewport.scale}`;

export interface Citation {
  at: string;
  capture: string;
  /** Who cites it: "reference", "claim", or another mechanism's name. */
  by: string;
  why: string;
  open: boolean;
  /** For a claim: the screen and viewport its capture shows (a later claim's for the same ends it). */
  screen?: string;
  viewport?: string;
}

const citedFile = (root: string) => join(visualDir(root), "cited.jsonl");

function readLines<T>(file: string, ok: (x: T) => boolean): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const x = JSON.parse(l) as T;
        return ok(x) ? [x] : [];
      } catch {
        return [];
      }
    });
}

const isCitation = (c: Citation) => typeof c?.capture === "string" && typeof c.by === "string" && typeof c.open === "boolean";

/** Records that `by` cites a capture (its image is kept while the citation is open). */
export function cite(root: string, capture: string, by: string, why: string, where: { screen?: string; viewport?: string } = {}, at = new Date().toISOString()): void {
  mkdirSync(visualDir(root), { recursive: true });
  const line: Citation = { at, capture, by, why, open: true, ...where };
  appendFileSync(citedFile(root), `${JSON.stringify(line)}\n`);
}

/** Ends `by`'s citation of a capture. */
export function uncite(root: string, capture: string, by: string, why: string, at = new Date().toISOString()): void {
  mkdirSync(visualDir(root), { recursive: true });
  appendFileSync(citedFile(root), `${JSON.stringify({ at, capture, by, why, open: false } satisfies Citation)}\n`);
}

/** The captures cited now, each with its open citations. */
export function citedNow(root: string): Map<string, Citation[]> {
  const last = new Map<string, Citation>();
  for (const c of readLines<Citation>(citedFile(root), isCitation)) last.set(`${c.capture}\0${c.by}`, c);
  // A claim's citation ends when a later claim cites a capture of the same screen and viewport.
  const newestClaim = new Map<string, Citation>();
  for (const c of last.values()) {
    if (c.by !== "claim" || !c.open || !c.screen) continue;
    const k = `${c.screen}\0${c.viewport ?? ""}`;
    const seen = newestClaim.get(k);
    if (!seen || c.at > seen.at) newestClaim.set(k, c);
  }
  const out = new Map<string, Citation[]>();
  for (const c of last.values()) {
    if (!c.open) continue;
    if (c.by === "claim" && c.screen && newestClaim.get(`${c.screen}\0${c.viewport ?? ""}`) !== c) continue;
    out.set(c.capture, [...(out.get(c.capture) ?? []), c]);
  }
  return out;
}

/** How many captures' images to keep per screen and viewport; null keeps every one. */
export function keepImages(c: Config): number | null {
  const v = (c.settings as unknown as { visual?: { keep_images?: unknown } }).visual?.keep_images;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

/** `sieve visual clean`: the lines to print. Deletes image bytes only, never a record. */
export function clean(config: Config, root: string, now = new Date().toISOString()): { lines: string[]; code: number } {
  const { captures } = readCaptures(root);
  const withImage = captures.filter((c) => c.image && !c.image_removed && existsSync(imagePath(root, c.image)));
  const images = new Set(withImage.map((c) => c.image!));
  const keep = keepImages(config);
  if (keep === null) return { lines: [`visual.keep_images isn't set: every image is kept (${images.size} image${images.size === 1 ? "" : "s"}). Nothing removed.`], code: 0 };
  const cited = citedNow(root);
  const groups = new Map<string, Capture[]>();
  for (const c of withImage) groups.set(`${c.screen}\0${viewportOf(c)}`, [...(groups.get(`${c.screen}\0${viewportOf(c)}`) ?? []), c]);
  const kept = new Set<string>();
  const past: Capture[] = [];
  for (const caps of groups.values()) {
    const newest = [...caps].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    newest.forEach((c, i) => (i < keep ? kept.add(c.id) : past.push(c)));
  }
  const keptCited = past.filter((c) => cited.has(c.id));
  for (const c of keptCited) kept.add(c.id);
  const keptImages = new Set(withImage.filter((c) => kept.has(c.id)).map((c) => c.image!));
  const shared = past.filter((c) => !kept.has(c.id) && keptImages.has(c.image!));
  const drop = past.filter((c) => !kept.has(c.id) && !keptImages.has(c.image!)).sort((a, b) => (a.at < b.at ? -1 : 1));
  const byImage = new Map<string, string[]>();
  for (const c of drop) byImage.set(c.image!, [...(byImage.get(c.image!) ?? []), c.id]);
  let bytes = 0;
  const failed: string[] = [];
  for (const [image, ids] of byImage) {
    const file = imagePath(root, image);
    try {
      const size = statSync(file).size;
      rmSync(file);
      bytes += size;
      mkdirSync(visualDir(root), { recursive: true });
      appendFileSync(removedFile(root), `${JSON.stringify({ at: now, image, captures: ids, bytes: size } satisfies Removal)}\n`);
    } catch (error) {
      failed.push(`${ids.join(", ")}: ${(error as Error).message}`);
    }
  }
  const removed = drop.filter((c) => !failed.some((f) => f.includes(c.id)));
  const lines = [
    removed.length
      ? `Removed the images of ${removed.length} capture${removed.length === 1 ? "" : "s"} (${byImage.size - failed.length} image${byImage.size - failed.length === 1 ? "" : "s"}, ${bytes} bytes): ${removed.map((c) => c.id).join(", ")}. Their records stay and say "image removed ${now.slice(0, 10)}".`
      : `Nothing removed: visual.keep_images keeps ${keep} per screen and viewport, and no older image is left to remove.`,
  ];
  if (keptCited.length) lines.push(`Kept, cited: ${keptCited.map((c) => `${c.id} (${cited.get(c.id)!.map((x) => `${x.by}: ${x.why}`).join("; ")})`).join(", ")}`);
  if (shared.length) lines.push(`Kept, the same bytes as a kept capture: ${shared.map((c) => c.id).join(", ")}`);
  if (failed.length) lines.push(`Not removed (an error): ${failed.join("; ")}`);
  return { lines, code: failed.length ? 1 : 0 };
}

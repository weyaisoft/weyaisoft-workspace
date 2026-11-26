/**
 * The visual store, under the state root's `visual/` (docs/design/visual-atlas.md §§1, 16): images kept by the
 * SHA-256 of their bytes, apart from the audit record of each capture, so an image can be deleted without breaking the
 * record (as the change record's snapshot store can be cleaned while its records keep their blob ids).
 *
 * - images/<2>/<sha>.png: the bytes;
 * - captures.jsonl: one line per capture (what, when, the comparison context, the image's hash and size);
 * - captures/<id>.json: the capture's regions;
 * - removed.jsonl: images whose bytes were deleted later (retention.ts), applied to the records as they are read;
 * - events.jsonl (events.ts) and cited.jsonl (retention.ts).
 *
 * Every record is checked against its schema when written and when read (`checkCapture`).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Region } from "./regions.js";

export const SCHEMA = 1;

/** Where an input of the comparison context stands (§15). */
export type Seen = "observed" | "declared, not observed" | "not controlled";

export interface Context {
  checkout: string;
  commit: string | null;
  /** Uncommitted changes in the checkout when captured: a hash of them, or null for a clean tree. */
  uncommitted: string | null;
  data: { source: string; seen: Seen; fingerprint?: string; why?: string }[];
  state: { steps: string; user: string | null };
  viewport: { width: number; height: number; scale: number };
  color_scheme: string | null;
  renderer: { browser: string; headless: true; platform: string; fonts: string };
  steadiers: { animations: Seen; transitions: Seen; clock: Seen; remote: Seen };
  /** The instant the page's clock was held at, when it was (setting visual.clock). */
  clock_at?: string;
}

export interface Capture {
  v: number;
  id: string;
  at: string;
  screen: string;
  url: string;
  image: string | null;
  image_bytes: number;
  /** Regions the shot shows, and boxes on the page it doesn't (below the fold, off to the side). */
  regions: number;
  regions_outside: number;
  masks: { applied: number; unmatched: string[] };
  /**
   * Regions in the shot whose source location was written by Sieve's build step or recorded by React's development
   * build, and those whose source named a file outside the project (dropped). Absent on captures before 2026-11-26.
   */
  sources?: { build: number; react: number; outside: number };
  context: Context;
  /** Set when the image's bytes were deleted later: the record stands. */
  image_removed?: string;
}

export const visualDir = (root: string) => join(root, "visual");
export const imagePath = (root: string, sha: string) => join(visualDir(root), "images", sha.slice(0, 2), `${sha}.png`);
const capturesFile = (root: string) => join(visualDir(root), "captures.jsonl");
const regionsFile = (root: string, id: string) => join(visualDir(root), "captures", `${id}.json`);
/** Images whose bytes `sieve visual clean` deleted (retention.ts), one line each: the records stay as they were written. */
export const removedFile = (root: string) => join(visualDir(root), "removed.jsonl");

export interface Removal {
  at: string;
  image: string;
  captures: string[];
  bytes: number;
}

/** Each capture whose image was removed, with when. */
function removedImages(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const file = removedFile(root);
  if (!existsSync(file)) return out;
  for (const l of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      const r = JSON.parse(l) as Removal;
      if (typeof r.at === "string" && Array.isArray(r.captures)) for (const c of r.captures) if (!out.has(c)) out.set(c, r.at);
    } catch {
      // a broken line names no capture
    }
  }
  return out;
}

/** Keeps image bytes by their hash; the same bytes are stored once. */
export function putImage(root: string, bytes: Buffer): string {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const file = imagePath(root, sha);
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  return sha;
}

/** What is wrong with a capture record, by its schema; none when it is well formed. */
export function checkCapture(c: unknown): string[] {
  const p: string[] = [];
  const r = c as Partial<Capture> | null;
  if (!r || typeof r !== "object") return ["not an object"];
  if (r.v !== SCHEMA) p.push(`schema version ${String(r.v)}, expected ${SCHEMA}`);
  for (const k of ["id", "at", "screen", "url"] as const) if (typeof r[k] !== "string" || !r[k]) p.push(`${k} missing`);
  if (r.image !== null && !(typeof r.image === "string" && /^[0-9a-f]{64}$/.test(r.image))) p.push("image is neither a SHA-256 nor null");
  if (typeof r.image_bytes !== "number") p.push("image_bytes missing");
  if (typeof r.regions !== "number" || typeof r.regions_outside !== "number") p.push("regions counts missing");
  if (!r.masks || typeof r.masks.applied !== "number" || !Array.isArray(r.masks.unmatched)) p.push("masks missing");
  const x = r.context;
  if (!x) p.push("context missing");
  else {
    if (typeof x.checkout !== "string") p.push("context.checkout missing");
    if (!x.viewport || typeof x.viewport.width !== "number" || typeof x.viewport.height !== "number") p.push("context.viewport missing");
    if (!Array.isArray(x.data)) p.push("context.data missing");
    else for (const d of x.data) if (!["observed", "declared, not observed", "not controlled"].includes(d.seen)) p.push(`context.data ${d.source}: seen is ${String(d.seen)}`);
    if (!x.renderer || typeof x.renderer.browser !== "string") p.push("context.renderer missing");
    if (!x.steadiers) p.push("context.steadiers missing");
  }
  return p;
}

/** Writes a capture's record and its regions; a malformed record is refused, not written. */
export function putCapture(root: string, capture: Capture, regions: Region[]): void {
  const problems = checkCapture(capture);
  if (problems.length) throw new Error(`capture ${capture.id} not written: ${problems.join("; ")}`);
  mkdirSync(join(visualDir(root), "captures"), { recursive: true });
  writeFileSync(regionsFile(root, capture.id), JSON.stringify(regions));
  appendFileSync(capturesFile(root), `${JSON.stringify(capture)}\n`);
}

/** Every capture on record, oldest first; a line that fails its schema is reported in `bad`, never used. */
export function readCaptures(root: string): { captures: Capture[]; bad: string[] } {
  const file = capturesFile(root);
  if (!existsSync(file)) return { captures: [], bad: [] };
  const captures: Capture[] = [];
  const bad: string[] = [];
  const removed = removedImages(root);
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .forEach((line, i) => {
      try {
        const c = JSON.parse(line) as Capture;
        const p = checkCapture(c);
        if (p.length) bad.push(`line ${i + 1}: ${p.join("; ")}`);
        else captures.push(removed.has(c.id) && !c.image_removed ? { ...c, image_removed: removed.get(c.id)! } : c);
      } catch {
        bad.push(`line ${i + 1}: not JSON`);
      }
    });
  return { captures, bad };
}

/** A capture's regions, or null when they aren't kept. */
export function readRegions(root: string, id: string): Region[] | null {
  const file = regionsFile(root, id);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Region[]) : null;
}

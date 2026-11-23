/**
 * Corrections (docs/design/core-config.md, "SemAtlas"): a wrong id or link is put right by a recorded correction, who
 * made it, why and when, kept in atlas/corrections.json (schema.ts) and made with `sieve atlas correct`. Later answers
 * respect them: the map applies each one once (map.ts, applyCorrections; a map rebuilt or started for another checkout
 * applies them again), and links are read through them. Nothing is put right by editing SemAtlas's files by hand: a
 * file that doesn't fit its schema is refused.
 *
 * - `is <code id> <unit id>`: the code id is the unit that now has the other id (a rename SemAtlas lost, a wrong
 *   AMBIGUOUS): the code id moves there; the other id is lost, saying which id it is; its links are read as the code id's.
 * - `lost <code id>`: the code id isn't the unit it was given to (unrelated code that took its place): it is lost, and
 *   the unit there gets an id of its own.
 * - `unlink <code id> <item or change>`: a link is wrong: it is no longer read.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { save } from "../state.js";
import { CORRECTIONS_SCHEMA, correctionsProblems, readCorrections, SchemaError, type Correction, type Link } from "./schema.js";

export const correctionsFile = (root: string) => join(root, "atlas", "corrections.json");

/** The corrections on record ([] when none); throws SchemaError when the file doesn't fit its schema. */
export function loadCorrections(root: string): Correction[] {
  const file = correctionsFile(root);
  if (!existsSync(file)) return [];
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new SchemaError(file, [`it isn't JSON: ${(error as Error).message}`]);
  }
  return readCorrections(file, value).items;
}

export type CorrectionInput =
  | { who: string; why: string; kind: "is"; code: string; unit: string }
  | { who: string; why: string; kind: "lost"; code: string }
  | { who: string; why: string; kind: "unlink"; code: string; item?: string; change?: string };

/** Records a correction (checked against the schema before it is written) and returns it with its id. */
export function addCorrection(root: string, input: CorrectionInput, now: string): Correction {
  const items = loadCorrections(root);
  const id = `x-${createHash("sha1").update(`${now}\0${JSON.stringify(input)}\0${items.length}`).digest("hex").slice(0, 8)}`;
  const correction = { id, at: now, ...input } as Correction;
  const next = { schema: CORRECTIONS_SCHEMA, items: [...items, correction] };
  const problems = correctionsProblems(next);
  if (problems.length) throw new SchemaError(correctionsFile(root), problems);
  save(correctionsFile(root), next);
  return correction;
}

/** Links as the corrections have them: an unlinked one isn't read; a corrected id's links are read under the id it is. */
export function respectLinks(ids: Record<string, Link[]>, corrections: Correction[]): Record<string, Link[]> {
  if (!corrections.length) return ids;
  const out: Record<string, Link[]> = {};
  for (const [id, links] of Object.entries(ids)) out[id] = [...links];
  for (const c of corrections) {
    if (c.kind === "is" && out[c.unit]) {
      const moved = out[c.unit] as Link[];
      delete out[c.unit];
      const target = (out[c.code] ??= []);
      for (const l of moved) if (!target.some((t) => t.item === l.item && t.change === l.change)) target.push(l);
    }
  }
  for (const c of corrections) {
    if (c.kind !== "unlink" || !out[c.code]) continue;
    out[c.code] = (out[c.code] as Link[]).filter((l) => !((c.item === undefined || l.item === c.item) && (c.change === undefined || l.change === c.change)));
    if (!out[c.code]?.length) delete out[c.code];
  }
  return out;
}

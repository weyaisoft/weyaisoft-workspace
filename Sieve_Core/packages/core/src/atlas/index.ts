/**
 * SemAtlas's one interface (docs/design/core-config.md, "SemAtlas"). SemAtlas has one job: code identity. It keeps the
 * units of the code and their lasting ids, says where each id is now (or that it is ambiguous or lost, and why), which
 * items link to an id, and what part of the unit each link covers (the lines its change wrote). Reasons, approvals,
 * item status and who wrote what are the change record's and the buckets' (parts/changes.ts, reading.ts): SemAtlas
 * keeps item ids and change ids, never their words.
 *
 * The rest of the core reaches SemAtlas only through this module: nothing outside src/atlas imports a file in it but
 * this one (test/atlas-boundary.test.ts checks it).
 */
import { addCorrection, loadCorrections, type CorrectionInput } from "./corrections.js";
import { applyCorrections, AtlasGit, ensureMap, loadMap, lock, saveMap } from "./map.js";
import type { Correction } from "./schema.js";
import type { Repo } from "../repo.js";

export {
  addLinks,
  afterCommit,
  atlasOn,
  blobId,
  buildOnce,
  catchUp,
  checkoutMaps,
  codeFor,
  coveredLines,
  fileId,
  linkState,
  loadLinks,
  loadMap,
  locate,
  lock,
  origins,
  recordChange,
  removeLinks,
  restoreOrigins,
  untagPulls,
  type AtlasMap,
  type ChangeUnit,
  type Entry,
  type Link,
  type LinkState,
  type Move,
  type NewLink,
  type Place,
  type Where,
} from "./map.js";
export { knowsVersion, unitsHere, where, type Here, type WhereLine } from "./query.js";
export { languageOf, unitsOf, type Unit } from "./units.js";
export { SchemaError, type Correction } from "./schema.js";
export { loadCorrections } from "./corrections.js";
export { runEval, type EvalResult } from "./eval.js";

/**
 * Makes a correction (corrections.ts): checked against the map (the ids must be there, and an `is` must name a unit),
 * recorded with who, why and when, and applied to the main checkout's map at once; other checkouts' maps apply it when
 * next read. Throws with the reason when it can't be made.
 */
export function correct(project: string, root: string, repo: Repo, input: CorrectionInput, now = new Date().toISOString()): Correction {
  if (!input.who.trim() || !input.why.trim()) throw new Error("a correction needs who makes it and why");
  const release = lock(root, Infinity);
  if (!release) throw new Error("the map is busy");
  try {
    const { map } = ensureMap(new AtlasGit(project, root, repo), root, now);
    if (!map.ids[input.code]) throw new Error(`the map has no id ${input.code}`);
    if (input.kind === "is") {
      const target = map.ids[input.unit];
      if (!target) throw new Error(`the map has no id ${input.unit}`);
      if (target.status !== "unit") throw new Error(`${input.unit} isn't a unit now (it is ${target.status}), so ${input.code} can't be said to be it`);
    }
    const made = addCorrection(root, input, now);
    applyCorrections(map, loadCorrections(root), now);
    saveMap(root, map);
    return made;
  } finally {
    release();
  }
}

/** The corrections on record, newest last. */
export function corrections(root: string): Correction[] {
  return loadCorrections(root);
}

/** Whether the main checkout has a map yet. */
export const hasMap = (root: string) => loadMap(root) !== null;

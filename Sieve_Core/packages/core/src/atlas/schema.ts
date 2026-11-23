/**
 * The versioned schemas of everything SemAtlas stores (docs/design/core-config.md, "SemAtlas"): the map, the links and
 * the corrections. Each file names its schema; every read and every write is checked against it, and a file that
 * doesn't fit is refused with what is wrong, never half-read or silently replaced. Files written by an earlier version
 * are migrated when read (the map and links of "sieve-atlas/1", before 2026-11-23).
 */
import { itemId } from "../ids.js";

export const MAP_SCHEMA = "sieve-atlas-map/2";
export const LINKS_SCHEMA = "sieve-atlas-links/2";
export const CORRECTIONS_SCHEMA = "sieve-atlas-corrections/1";
/** The map's and the links' schema until 2026-11-23: read and migrated, never written. */
export const OLD_SCHEMA = "sieve-atlas/1";

/** A stored file that doesn't fit its schema: what is wrong, by path inside the file. */
export class SchemaError extends Error {
  constructor(
    readonly file: string,
    readonly problems: string[],
  ) {
    super(`${file} doesn't fit its schema: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? `; and ${problems.length - 5} more` : ""}`);
  }
}

// ------------------------------------------------------------------------------------------------- the types

export interface Place {
  path: string;
  name: string;
  kind: string;
  span: [number, number];
}

export interface Move {
  at: string;
  tree: string;
  from: { path: string; name: string };
  to: { path: string; name: string };
  why: string;
}

export interface Entry extends Place {
  status: "unit" | "ambiguous" | "lost";
  /** The tree it was first given an id at, and when. */
  since: string;
  since_at: string;
  /** The ids of the units that may be it, when ambiguous. */
  candidates?: string[];
  why?: string;
  /** The ambiguous id this unit was given an id for, as one of its candidates. */
  from?: string;
  /** Test code (pattern atlas.test_path). */
  test?: true;
  history?: Move[];
}

/**
 * Where each line of a file came from, as runs of [origin, count] from line 1: the id of the recorded change that last
 * wrote it, or "" when no recorded change did (it was there before the map started keeping lines, or was written
 * outside any recorded call). Lines past the last run are "".
 */
export type Run = [string, number];

export interface AtlasMap {
  schema: string;
  tree: string;
  commit: string | null;
  built?: { at: string; tree: string; commit: string | null; ms: number; units: number; files: number };
  /** Every file at the tree, with its blob. */
  files: Record<string, string>;
  /** For another checkout's map (a git worktree): the project's folder in it. */
  checkout?: string;
  /** Files that didn't parse at the last step: the blob of their last version that did ("" for none). */
  waiting?: Record<string, string>;
  ids: Record<string, Entry>;
  /** Line origins of the files a recorded change has written (absent: every line ""). */
  lines: Record<string, Run[]>;
  /** When the map began keeping line origins: links from changes before it have no lines on record. */
  lines_since: string;
  /** The corrections (corrections.json) already applied to this map, by id. */
  corrected?: string[];
}

/**
 * A link: an item (by its lasting id: a read-back item r-..., a commitment c-..., any bucket item) tied to a code id
 * through the recorded change whose lines it covers. Who approved what and why is the change record's and the
 * buckets'; SemAtlas keeps only which item, which change, and how many lines of the unit that change wrote.
 */
export interface Link {
  item: string;
  /** The tool call id of the recorded change. */
  change: string;
  /** When the change was made. */
  at: string;
  /**
   * How many lines of the unit (or, for a file's own id, of the file outside its units) the change wrote: 0 for a
   * change that only took lines out. Absent for links made before lines were kept: what they cover isn't on record.
   */
  wrote?: number;
}

export interface Links {
  schema: string;
  ids: Record<string, Link[]>;
}

export type Correction =
  | { id: string; at: string; who: string; why: string; kind: "is"; code: string; unit: string }
  | { id: string; at: string; who: string; why: string; kind: "lost"; code: string }
  | { id: string; at: string; who: string; why: string; kind: "unlink"; code: string; item?: string; change?: string };

export interface Corrections {
  schema: string;
  items: Correction[];
}

// ------------------------------------------------------------------------------------------------ checking

type Problems = string[];
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => typeof v === "string";
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const strs = (v: unknown) => Array.isArray(v) && v.every(str);

function checkEntry(id: string, e: unknown, out: Problems): void {
  const at = `ids.${id}`;
  if (!isObject(e)) return void out.push(`${at} isn't an object`);
  if (!["unit", "ambiguous", "lost"].includes(e.status as string)) out.push(`${at}.status is ${JSON.stringify(e.status)}`);
  for (const k of ["path", "name", "kind", "since", "since_at"]) if (!str(e[k])) out.push(`${at}.${k} isn't text`);
  if (!Array.isArray(e.span) || e.span.length !== 2 || !e.span.every(num)) out.push(`${at}.span isn't two line numbers`);
  if (e.candidates !== undefined && !strs(e.candidates)) out.push(`${at}.candidates isn't a list of ids`);
  if (e.why !== undefined && !str(e.why)) out.push(`${at}.why isn't text`);
  if (e.from !== undefined && !str(e.from)) out.push(`${at}.from isn't text`);
  if (e.test !== undefined && e.test !== true) out.push(`${at}.test isn't true`);
  if (e.history !== undefined && !(Array.isArray(e.history) && e.history.every((m) => isObject(m) && str(m.at) && str(m.why) && isObject(m.from) && isObject(m.to)))) {
    out.push(`${at}.history isn't a list of moves`);
  }
}

/** What is wrong with a map, as the current schema has it ([] when nothing). */
export function mapProblems(value: unknown): Problems {
  const out: Problems = [];
  if (!isObject(value)) return ["it isn't an object"];
  if (value.schema !== MAP_SCHEMA) out.push(`schema is ${JSON.stringify(value.schema)}, not ${MAP_SCHEMA}`);
  if (!str(value.tree)) out.push("tree isn't text");
  if (value.commit !== null && !str(value.commit)) out.push("commit isn't text or null");
  if (!isObject(value.files) || !Object.values(value.files).every(str)) out.push("files isn't a map of paths to blobs");
  if (value.waiting !== undefined && !(isObject(value.waiting) && Object.values(value.waiting).every(str))) out.push("waiting isn't a map of paths to blobs");
  if (value.checkout !== undefined && !str(value.checkout)) out.push("checkout isn't text");
  if (!isObject(value.ids)) out.push("ids isn't an object");
  else for (const [id, e] of Object.entries(value.ids)) checkEntry(id, e, out);
  if (!isObject(value.lines)) out.push("lines isn't an object");
  else {
    for (const [path, runs] of Object.entries(value.lines)) {
      if (!Array.isArray(runs) || !runs.every((r) => Array.isArray(r) && r.length === 2 && str(r[0]) && num(r[1]) && (r[1] as number) > 0)) out.push(`lines.${path} isn't a list of [origin, count] runs`);
    }
  }
  if (!str(value.lines_since)) out.push("lines_since isn't text");
  if (value.corrected !== undefined && !strs(value.corrected)) out.push("corrected isn't a list of ids");
  return out;
}

export function linksProblems(value: unknown): Problems {
  const out: Problems = [];
  if (!isObject(value)) return ["it isn't an object"];
  if (value.schema !== LINKS_SCHEMA) out.push(`schema is ${JSON.stringify(value.schema)}, not ${LINKS_SCHEMA}`);
  if (!isObject(value.ids)) return [...out, "ids isn't an object"];
  for (const [id, links] of Object.entries(value.ids)) {
    if (!Array.isArray(links)) {
      out.push(`ids.${id} isn't a list`);
      continue;
    }
    links.forEach((l, i) => {
      if (!isObject(l) || !str(l.item) || !str(l.change) || !str(l.at)) out.push(`ids.${id}[${i}] needs item, change and at as text`);
      else if (l.wrote !== undefined && !(num(l.wrote) && (l.wrote as number) >= 0)) out.push(`ids.${id}[${i}].wrote isn't a count`);
    });
  }
  return out;
}

export function correctionsProblems(value: unknown): Problems {
  const out: Problems = [];
  if (!isObject(value)) return ["it isn't an object"];
  if (value.schema !== CORRECTIONS_SCHEMA) out.push(`schema is ${JSON.stringify(value.schema)}, not ${CORRECTIONS_SCHEMA}`);
  if (!Array.isArray(value.items)) return [...out, "items isn't a list"];
  value.items.forEach((c, i) => {
    if (!isObject(c)) return void out.push(`items[${i}] isn't an object`);
    for (const k of ["id", "at", "who", "why", "code"]) if (!str(c[k]) || !(c[k] as string).trim()) out.push(`items[${i}].${k} is missing`);
    if (c.kind === "is") {
      if (!str(c.unit)) out.push(`items[${i}].unit is missing`);
    } else if (c.kind === "unlink") {
      if (!str(c.item) && !str(c.change)) out.push(`items[${i}] names neither an item nor a change`);
    } else if (c.kind !== "lost") out.push(`items[${i}].kind is ${JSON.stringify(c.kind)}`);
  });
  return out;
}

// ----------------------------------------------------------------------------------------------- migrating

/** A map as read from disk, in the current schema: migrated from an earlier one, or checked; throws when it doesn't fit. */
export function readMap(file: string, value: unknown, now: string): AtlasMap {
  if (isObject(value) && value.schema === OLD_SCHEMA) {
    // sieve-atlas/1 had no line origins and no corrections: every line starts unknown from now.
    const migrated = { ...value, schema: MAP_SCHEMA, lines: {}, lines_since: now };
    const problems = mapProblems(migrated);
    if (problems.length) throw new SchemaError(file, problems);
    return migrated as unknown as AtlasMap;
  }
  const problems = mapProblems(value);
  if (problems.length) throw new SchemaError(file, problems);
  return value as unknown as AtlasMap;
}

interface OldLinkRef {
  session?: unknown;
  change?: unknown;
  at?: unknown;
  readback_at?: unknown;
  items?: { id?: unknown; number?: unknown; kind?: unknown }[];
}

/**
 * Links as read from disk, in the current schema. sieve-atlas/1 kept, per change, the items with their words and how
 * the change was tied; each item becomes one link by its lasting id (worked out from session, time and number for an
 * item recorded before ids were kept). Their words, and how they were tied, are in the change record already.
 */
export function readLinks(file: string, value: unknown): Links {
  if (isObject(value) && value.schema === OLD_SCHEMA) {
    const ids: Record<string, Link[]> = {};
    const old = isObject(value.ids) ? value.ids : {};
    for (const [id, refs] of Object.entries(old)) {
      if (!Array.isArray(refs)) throw new SchemaError(file, [`ids.${id} isn't a list`]);
      for (const ref of refs as OldLinkRef[]) {
        if (!str(ref.change) || !str(ref.at) || !Array.isArray(ref.items)) throw new SchemaError(file, [`ids.${id} holds a link without its change, time or items`]);
        for (const item of ref.items) {
          const lasting = str(item.id) ? (item.id as string) : str(ref.session) && str(ref.readback_at) && num(item.number) ? itemId(ref.session as string, ref.readback_at as string, item.number as number) : null;
          if (!lasting) throw new SchemaError(file, [`ids.${id} holds an item with no id, and no session, time and number to work it out from`]);
          const links = (ids[id] ??= []);
          if (!links.some((l) => l.item === lasting && l.change === ref.change)) links.push({ item: lasting, change: ref.change as string, at: ref.at as string });
        }
      }
    }
    return { schema: LINKS_SCHEMA, ids };
  }
  const problems = linksProblems(value);
  if (problems.length) throw new SchemaError(file, problems);
  return value as unknown as Links;
}

export function readCorrections(file: string, value: unknown): Corrections {
  const problems = correctionsProblems(value);
  if (problems.length) throw new SchemaError(file, problems);
  return value as unknown as Corrections;
}

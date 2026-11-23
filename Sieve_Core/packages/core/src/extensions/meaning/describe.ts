/**
 * Descriptions of the units of code, by the batch model (SemAtlas's per-unit text, written by a model; the reference's
 * exp 04). For each unit SemAtlas's map gives an id (not the file entries), the model writes what it does, its inputs,
 * outputs and side effects, other names someone might call it, and questions it answers: words the code itself may not
 * hold, so a question in other words can still reach it.
 *
 * One call per file, holding all of that file's units that need a description; the answer is JSON keyed by the names
 * the prompt gives, and each entry is checked. A unit left out or garbled stays waiting. Each description keeps the
 * blob of the file it was written from (the file on disk at the time), so the units of a file that changed are
 * described again and the others aren't. A failed call leaves its file's units waiting and stops the build (the
 * cliproxy is likely down; nothing more is spent); next time that file comes after the others, so one file the model
 * can't answer never holds the rest back. One build at a time (meaning/lock, holding the pid; a lock whose process is
 * gone is taken over). Kept in meaning/descriptions.json under the state folder.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../../config.js";
import { blobId, loadMap, type AtlasMap } from "../../atlas/index.js";
import { callRole, type CallOptions, type RoleResult } from "../../models.js";
import { unitsHere } from "../../parts/atlas.js";
import { load, save } from "../../state.js";

export const SCHEMA = "sieve-meaning/1";
export const meaningDir = (root: string) => join(root, "meaning");
const storeFile = (root: string) => join(meaningDir(root), "descriptions.json");

export interface Description {
  path: string;
  name: string;
  kind: string;
  /** The blob of the file the description was written from. */
  blob: string;
  at: string;
  model?: string;
  does: string;
  inputs: string;
  outputs: string;
  effects: string;
  /** Other names someone might call it. */
  names: string[];
  questions: string[];
}

export interface Store {
  schema: string;
  /** The project the descriptions are of (for the numbers, which get only the state folder). */
  project?: string;
  ids: Record<string, Description>;
  /** Files whose last call failed or left units waiting: they come after the others next time. */
  failed: Record<string, { blob: string; at: string; reason: string }>;
}

export function loadStore(root: string): Store {
  const s = load<Partial<Store> | null>(storeFile(root), null);
  return { schema: SCHEMA, ...(s?.project ? { project: s.project } : {}), ids: s?.ids ?? {}, failed: s?.failed ?? {} };
}

export interface CurrentUnit {
  /** How the prompt names it: its name, or name@line when the file has others of that name. */
  key: string;
  ids: string[];
  name: string;
  kind: string;
  span: [number, number];
  test: boolean;
}

export interface FileUnits {
  path: string;
  text: string;
  blob: string;
  units: CurrentUnit[];
}

/**
 * The project's units now, file by file: every file SemAtlas's map has units in, read from disk and matched to the
 * map's ids (unitsHere: by the map when the file is the version it knows, else by name). A unit with no id yet (new
 * since the map last moved) is left out until the map gives it one; a file no longer on disk is left out.
 */
export function currentUnits(config: Config, project: string, root: string): { map: AtlasMap | null; files: FileUnits[] } {
  const map = loadMap(root);
  if (!map || !project) return { map, files: [] };
  const isTest = pattern(config, "atlas.test_path");
  const paths = [...new Set(Object.values(map.ids).filter((e) => e.status === "unit" && e.kind !== "file").map((e) => e.path))].sort();
  const files: FileUnits[] = [];
  for (const path of paths) {
    const file = join(project, path);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const here = unitsHere(map, path, text).units.filter((u) => u.ids.length);
    const count = new Map<string, number>();
    for (const u of here) count.set(u.name, (count.get(u.name) ?? 0) + 1);
    files.push({
      path,
      text,
      blob: blobId(text),
      units: here.map((u) => ({
        key: (count.get(u.name) ?? 0) > 1 ? `${u.name}@${u.span[0]}` : u.name,
        ids: u.ids,
        name: u.name,
        kind: u.kind,
        span: u.span,
        test: isTest.test(path) || u.ids.some((id) => map.ids[id]?.test === true),
      })),
    });
  }
  return { map, files };
}

/** A unit needs a description when one of its ids has none written from the file as it is now. */
export const needs = (store: Store, file: FileUnits, unit: CurrentUnit) => unit.ids.some((id) => store.ids[id]?.blob !== file.blob);

/** The ids described from the files as they are now, and those waiting for a description. */
export function tally(config: Config, project: string, root: string): { described: number; waiting: number } {
  const store = loadStore(root);
  let described = 0;
  let waiting = 0;
  for (const file of currentUnits(config, project, root).files) {
    for (const unit of file.units) {
      for (const id of unit.ids) {
        if (store.ids[id]?.blob === file.blob) described++;
        else waiting++;
      }
    }
  }
  return { described, waiting };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes the build's lock, or null while a live process holds it. A lock whose process is gone is taken over. */
function takeLock(root: string): (() => void) | null {
  mkdirSync(meaningDir(root), { recursive: true });
  const file = join(meaningDir(root), "lock");
  // Two rounds: the first may find a dead holder's lock and clear it; the second takes it (or finds another took it).
  for (let round = 0; round < 2; round++) {
    try {
      writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let holder = 0;
    try {
      holder = Number(readFileSync(file, "utf8"));
    } catch {
      continue; // released meanwhile
    }
    if (holder && alive(holder)) return null;
    rmSync(file, { force: true });
  }
  return null;
}

/** The model's answer as an object keyed by unit, or null when it isn't one. */
export function parseAnswer(text: string): Record<string, unknown> | null {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    const value = JSON.parse(body) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isText = (v: unknown) => v === undefined || typeof v === "string";
const isList = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === "string"));

/** One unit's entry, checked: what it does is required; the rest are text or lists of text when given. */
function entryOf(raw: unknown): Pick<Description, "does" | "inputs" | "outputs" | "effects" | "names" | "questions"> | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.does !== "string" || !e.does.trim()) return null;
  if (![e.inputs, e.outputs, e.effects].every(isText) || ![e.names, e.questions].every(isList)) return null;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const list = (v: unknown) => (Array.isArray(v) ? (v as string[]).map((s) => s.trim()).filter(Boolean) : []);
  return { does: e.does.trim(), inputs: text(e.inputs), outputs: text(e.outputs), effects: text(e.effects), names: list(e.names), questions: list(e.questions) };
}

/** The prompt for one file: the units to describe, by the names the answer must use, and the file with line numbers. */
export function describePrompt(config: Config, file: FileUnits, units: CurrentUnit[]): { system: string; user: string } {
  const numbered = file.text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, i) => `${i + 1}: ${line}`)
    .join("\n");
  const user = [
    `File: ${file.path}`,
    "",
    "Describe these units. Answer with one JSON object whose keys are exactly these names:",
    ...units.map((u) => `- ${u.key} (${u.kind}, lines ${u.span[0]}-${u.span[1]})`),
    "",
    "The file, with line numbers:",
    numbered,
  ].join("\n");
  return { system: config.instructions("meaning-describe").trim(), user };
}

export interface BuildResult {
  /** Another process holds the lock: nothing was done. */
  busy?: true;
  calls: RoleResult[];
  described: number;
  waiting: number;
}

/**
 * Describes every unit that needs it, file by file, within the time given (a background hook has no limit unless a
 * layer sets one). Saves after each file, so a build cut short keeps what it did.
 */
export async function describeAll(
  config: Config,
  project: string,
  root: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
  now: () => string = () => new Date().toISOString(),
): Promise<BuildResult> {
  const result: BuildResult = { calls: [], described: 0, waiting: 0 };
  const release = takeLock(root);
  if (!release) return { ...result, busy: true };
  try {
    const store = loadStore(root);
    const { map, files } = currentUnits(config, project, root);
    if (!map) return result;
    // Descriptions of ids the map no longer has at all are dropped (an id lost or ambiguous is still in the map).
    const gone = Object.keys(store.ids).filter((id) => !map.ids[id]);
    for (const id of gone) delete store.ids[id];
    if (gone.length || store.project !== project) {
      store.project = project;
      save(storeFile(root), store);
    }
    const todo = files
      .map((file) => ({ file, units: file.units.filter((u) => needs(store, file, u)) }))
      .filter((t) => t.units.length)
      .sort((a, b) => Number(a.file.path in store.failed) - Number(b.file.path in store.failed) || a.file.path.localeCompare(b.file.path));
    result.waiting = todo.reduce((n, t) => n + t.units.length, 0);
    const started = Date.now();
    for (const { file, units } of todo) {
      const left = options.deadlineMs - (Date.now() - started);
      if (left <= 0) break;
      const call = await callRole(config, "batch", { ...options, ...describePrompt(config, file, units), deadlineMs: left, accept: (t) => parseAnswer(t) !== null });
      result.calls.push(call);
      const at = now();
      if (!call.text) {
        const reason = call.attempts.at(-1)?.reason ?? call.announcements.at(-1) ?? "no model answered";
        store.failed[file.path] = { blob: file.blob, at, reason };
        save(storeFile(root), store);
        break;
      }
      const answer = parseAnswer(call.text)!;
      const missing: string[] = [];
      for (const unit of units) {
        const entry = entryOf(answer[unit.key]);
        if (!entry) {
          missing.push(unit.key);
          continue;
        }
        const description: Description = { path: file.path, name: unit.name, kind: unit.kind, blob: file.blob, at, ...(call.used?.model ? { model: call.used.model } : {}), ...entry };
        for (const id of unit.ids) store.ids[id] = description;
        result.described++;
        result.waiting--;
      }
      if (missing.length) store.failed[file.path] = { blob: file.blob, at, reason: `the answer gave no usable description for: ${missing.join(", ")}` };
      else delete store.failed[file.path];
      save(storeFile(root), store);
    }
    return result;
  } finally {
    release();
  }
}

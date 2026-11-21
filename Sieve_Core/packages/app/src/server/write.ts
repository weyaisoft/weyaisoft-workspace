/**
 * The app's write side. Every change goes to the repository's layer only (<project>/.sieve/config), never the core's
 * files or the user's. Before anything is saved, the repo layer as it would be is checked with the core's own
 * checkConfig, in a copy made in the temp folder: a change that would leave any problem is refused, the problems are
 * returned, and the real file stays as it was.
 *
 * What can change: a value in settings.json or hooks.json (or its removal, so the earlier layer's applies again), and
 * whether a rule is on, by its id (the core merges rules by id; `"enabled": false` switches one off). After a
 * hooks.json change, `sieve install` must run before Claude Code uses it.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkConfig, layers, loadConfig } from "sieve-core";
import type { WriteResult } from "./types.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = { [key: string]: Json };

/** The files whose values the app may set. Rules change only through setRuleEnabled; systems.json through sieve setup. */
export const EDITABLE = ["settings.json", "hooks.json"] as const;
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const repoDir = (project: string, env: NodeJS.ProcessEnv) => layers(project, env).find((l) => l.name === "repo")!.dir;

function readRepoFile(dir: string, file: string): Obj {
  const path = join(dir, file);
  if (!existsSync(path)) return {};
  const value = JSON.parse(readFileSync(path, "utf8")) as Json; // a broken file is the owner's to fix by hand
  if (!isObject(value)) throw new Error(`${path} is not a JSON object`);
  return value;
}

function pathParts(path: string): string[] {
  const parts = path.split(".");
  if (!path || parts.some((p) => !p || FORBIDDEN.has(p))) throw new Error(`"${path}" is not a path the app can set`);
  return parts;
}

/** The repo layer with one file replaced, checked in a copy: the problems checkConfig finds, and the config it loads. */
function trial(project: string, env: NodeJS.ProcessEnv, file: string, content: Obj): { problems: string[]; warnings: string[]; config: ReturnType<typeof loadConfig> | null } {
  const real = repoDir(project, env);
  const copy = mkdtempSync(join(tmpdir(), "sieve-app-check-"));
  const dir = join(copy, ".sieve", "config");
  try {
    if (existsSync(real)) cpSync(real, dir, { recursive: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), JSON.stringify(content));
    const result = checkConfig(copy, env);
    const named = (lines: string[]) => lines.map((line) => line.split(dir).join(real));
    let config: ReturnType<typeof loadConfig> | null = null;
    try {
      config = loadConfig(copy, env);
    } catch {
      config = null;
    }
    return { problems: named(result.problems), warnings: named(result.warnings), config };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

function save(project: string, env: NodeJS.ProcessEnv, file: string, content: Obj): WriteResult {
  const dir = repoDir(project, env);
  const path = join(dir, file);
  const { problems, warnings } = trial(project, env, file, content);
  if (problems.length) return { saved: false, problems, warnings, file: path, install: false };
  mkdirSync(dir, { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(content, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
  return { saved: true, problems: [], warnings, file: path, install: file === "hooks.json" };
}

/** Sets a value at `path` (dotted) in the repo layer's settings.json or hooks.json; undefined removes it. */
export function setValue(project: string, env: NodeJS.ProcessEnv, file: string, path: string, value: unknown): WriteResult {
  if (!(EDITABLE as readonly string[]).includes(file)) throw new Error(`the app changes only ${EDITABLE.join(" and ")}, not "${file}"`);
  const parts = pathParts(path);
  const content = readRepoFile(repoDir(project, env), file);
  const last = parts.pop()!;
  const trail: Obj[] = [content];
  let at = content;
  for (const part of parts) {
    if (value === undefined && !isObject(at[part])) return save(project, env, file, content); // nothing there to remove
    if (!isObject(at[part])) at[part] = {};
    at = at[part] as Obj;
    trail.push(at);
  }
  if (value === undefined) {
    delete at[last];
    // Empty objects left behind are taken out, so the file holds only what the layer changes.
    for (let i = parts.length - 1; i >= 0; i--) {
      const parent = trail[i]!;
      const key = parts[i]!;
      if (isObject(parent[key]) && !Object.keys(parent[key] as Obj).length) delete parent[key];
    }
  } else {
    at[last] = value as Json;
  }
  return save(project, env, file, content);
}

/** Switches a rule on or off by id in the repo layer's rules.json, keeping everything else the file holds. */
export function setRuleEnabled(project: string, env: NodeJS.ProcessEnv, id: string, enabled: boolean): WriteResult {
  const dir = repoDir(project, env);
  const content = readRepoFile(dir, "rules.json");
  const rules = (Array.isArray(content.rules) ? content.rules : []) as Json[];
  const at = rules.findIndex((r) => isObject(r) && r.id === id);
  const known = loadConfig(project, env).rules.rules.some((r) => r.id === id);
  if (!known && at < 0) {
    return { saved: false, problems: [`rule ${id}: no rule has this id in any layer`], warnings: [], file: join(dir, "rules.json"), install: false };
  }
  const entry = at >= 0 ? (rules[at] as Obj) : null;
  if (!enabled) {
    if (entry) entry.enabled = false;
    else rules.push({ id, enabled: false });
  } else if (entry) {
    // Back on: drop what the repo layer said about it, unless an earlier layer switched it off.
    if (Object.keys(entry).every((k) => k === "id" || k === "enabled")) rules.splice(at, 1);
    else delete entry.enabled;
    content.rules = rules;
    const after = trial(project, env, "rules.json", content).config?.rules.rules.find((r) => r.id === id);
    if (after?.enabled === false) {
      const again = rules.findIndex((r) => isObject(r) && r.id === id);
      if (again >= 0) (rules[again] as Obj).enabled = true;
      else rules.push({ id, enabled: true });
    }
  } else {
    rules.push({ id, enabled: true });
    content.rules = rules;
    const before = loadConfig(project, env).rules.rules.find((r) => r.id === id);
    if (before?.enabled !== false) rules.pop(); // already on: nothing to say
  }
  content.rules = rules;
  return save(project, env, "rules.json", content);
}

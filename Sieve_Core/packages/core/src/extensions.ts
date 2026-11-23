/**
 * Extensions (owner, 2026-11-22: optional checking goes into extensions, not the core, each switched on or off per repo;
 * docs/design/core-config.md, "Extensions"). An extension is a folder:
 *
 *   extension.json   { name, what, main, parts: { <event>: ["<name>.<part>", ...] }, background?: { ... }, metrics?: "<name>.<counts>" }
 *   <main>           a JavaScript module exporting `parts`: { "<name>.<part>": Part } (Part as in hook.ts), and, when
 *                    extension.json names one, `metrics`: { "<name>.<counts>": (config, stateRoot) => Metric[] }: the
 *                    numbers it counts from its own records, which the app shows (owner, 2026-11-22) with no app change
 *   config/          its own settings.json (its settings, under keys of its own), rules.json and instructions/
 *
 * Sieve ships some in packages/core/extensions/; another is named by its folder (`path`). Each is switched by
 * settings.json `extensions.<name>.enabled` in any layer; a new repo starts with every one off. While one is on, its
 * config/ loads as a layer between the core's and the user's (so the user and the repo can still change its settings)
 * and its parts run after the core's for the same event, except the core parts hooks.json keeps last. While it is off,
 * nothing of it is read.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Config } from "./config.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The extensions Sieve ships, beside its config folder in the package. */
export const SHIPPED_EXTENSIONS = resolve(HERE, "..", "extensions");
const CORE_SETTINGS = resolve(HERE, "..", "config", "settings.json");

export interface Manifest {
  name: string;
  what: string;
  /** The module with the parts, relative to the extension's folder. */
  main: string;
  /**
   * Its source, loaded only when `main` isn't built: the tests run against the source with no build first
   * (vitest.config.ts), so a shipped extension's built code isn't there yet.
   */
  source?: string;
  parts?: Record<string, string[]>;
  background?: Record<string, string[]>;
  /** The function in its code's `metrics` that counts its numbers. */
  metrics?: string;
}

/** One number an extension counts, with what it counts (shown on hover in the app). The first is its most telling. */
export interface Metric {
  name: string;
  value: number;
  what?: string;
}
export type MetricsPart = (config: Config, root: string) => Metric[];

export interface Extension {
  name: string;
  what: string;
  /** Its folder ("" when no folder was found). */
  dir: string;
  manifest: Manifest | null;
  enabled: boolean;
  source: "shipped" | "path" | "unknown";
  /** The layer whose settings switched it, or null when none mentions it (off). */
  switchedBy: "core" | "user" | "repo" | null;
  problems: string[];
}

export type ExtensionSetting = { enabled?: unknown; path?: unknown };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function readObject(path: string): Obj | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return isObject(value) ? value : null;
  } catch {
    return null; // missing or broken: `sieve check` reports a broken file
  }
}

/** The three base layers' settings files, without extensions (which can't switch extensions). */
function baseSettings(project: string, env: NodeJS.ProcessEnv): { layer: "core" | "user" | "repo"; dir: string; base: string; settings: Obj | null }[] {
  const home = env.SIEVE_HOME || join(homedir(), ".sieve");
  return [
    { layer: "core", dir: dirname(CORE_SETTINGS), base: dirname(CORE_SETTINGS), settings: readObject(CORE_SETTINGS) },
    { layer: "user", dir: join(home, "config"), base: home, settings: readObject(join(home, "config", "settings.json")) },
    { layer: "repo", dir: join(project, ".sieve", "config"), base: project, settings: readObject(join(project, ".sieve", "config", "settings.json")) },
  ];
}

function readManifest(dir: string, key: string, problems: string[]): Manifest | null {
  const file = join(dir, "extension.json");
  if (!existsSync(file)) {
    problems.push(`no extension.json in ${dir}`);
    return null;
  }
  const raw = readObject(file);
  if (!raw) {
    problems.push(`${file} is not a JSON object`);
    return null;
  }
  if (raw.name !== key) problems.push(`its extension.json names itself ${JSON.stringify(raw.name)}, not "${key}"`);
  if (typeof raw.what !== "string" || !raw.what) problems.push("its extension.json says nothing about what it is (what)");
  if (raw.source !== undefined && (typeof raw.source !== "string" || !raw.source)) problems.push("its extension.json source must be a file");
  if (typeof raw.main !== "string" || !raw.main) problems.push("its extension.json names no code (main)");
  else if (!existsSync(join(dir, raw.main)) && !(typeof raw.source === "string" && raw.source && existsSync(join(dir, raw.source)))) {
    problems.push(`its code ${raw.main} is not found in ${dir}${typeof raw.source === "string" && raw.source ? `, nor its source ${raw.source}` : ""}`);
  }
  for (const field of ["parts", "background"] as const) {
    const lists = raw[field];
    if (lists === undefined) continue;
    if (!isObject(lists)) {
      problems.push(`its extension.json ${field} must map events to lists of parts`);
      continue;
    }
    for (const [event, names] of Object.entries(lists)) {
      if (!Array.isArray(names) || names.some((n) => typeof n !== "string")) {
        problems.push(`its ${field} for ${event} must be a list of part names`);
        continue;
      }
      for (const n of names as string[]) if (!n.startsWith(`${key}.`)) problems.push(`part "${n}" must start with "${key}." (its parts are named after it)`);
    }
  }
  const metrics = raw.metrics;
  if (metrics !== undefined) {
    if (typeof metrics !== "string" || !metrics) problems.push("its extension.json metrics must name the function in its code that counts its numbers");
    else if (!metrics.startsWith(`${key}.`)) problems.push(`its metrics "${metrics}" must start with "${key}." (its parts are named after it)`);
  }
  return {
    name: key,
    what: typeof raw.what === "string" ? raw.what : "",
    main: String(raw.main ?? ""),
    ...(typeof raw.source === "string" && raw.source ? { source: raw.source } : {}),
    parts: raw.parts as Manifest["parts"],
    background: raw.background as Manifest["background"],
    ...(typeof metrics === "string" && metrics.startsWith(`${key}.`) ? { metrics } : {}),
  };
}

/** Every extension Sieve knows here: those it ships and those a layer names, each on or off, with its problems. */
export function findExtensions(project: string, env: NodeJS.ProcessEnv = process.env): Extension[] {
  const settings: Record<string, { enabled: boolean; path?: string; switchedBy: Extension["switchedBy"] }> = {};
  for (const { layer, base, settings: s } of baseSettings(project, env)) {
    const named = s?.extensions;
    if (!isObject(named)) continue;
    for (const [name, value] of Object.entries(named)) {
      if (!isObject(value)) continue;
      const entry = (settings[name] ??= { enabled: false, switchedBy: null });
      if (typeof value.enabled === "boolean") {
        entry.enabled = value.enabled;
        entry.switchedBy = layer;
      }
      if (typeof value.path === "string" && value.path) entry.path = isAbsolute(value.path) ? value.path : resolve(base, value.path);
    }
  }
  const shipped = existsSync(SHIPPED_EXTENSIONS)
    ? readdirSync(SHIPPED_EXTENSIONS).filter((n) => statSync(join(SHIPPED_EXTENSIONS, n)).isDirectory() && existsSync(join(SHIPPED_EXTENSIONS, n, "extension.json")))
    : [];
  const names = [...new Set([...shipped, ...Object.keys(settings)])].sort();
  return names.map((name) => {
    const s = settings[name];
    const problems: string[] = [];
    let dir = "";
    let source: Extension["source"] = "unknown";
    if (s?.path) {
      dir = s.path;
      source = "path";
    } else if (shipped.includes(name)) {
      dir = join(SHIPPED_EXTENSIONS, name);
      source = "shipped";
    } else {
      problems.push("no extension of that name is shipped with Sieve, and its setting gives no path to one");
    }
    const manifest = dir ? readManifest(dir, name, problems) : null;
    return { name, what: manifest?.what ?? "", dir, manifest, enabled: s?.enabled ?? false, source, switchedBy: s?.switchedBy ?? null, problems };
  });
}

/** The layers of the extensions switched on (their config/ folders), in name order, for config.ts. */
export function extensionLayers(project: string, env: NodeJS.ProcessEnv = process.env): { name: `extension:${string}`; dir: string }[] {
  return findExtensions(project, env)
    .filter((e) => e.enabled && e.manifest)
    .map((e) => ({ name: `extension:${e.name}` as const, dir: join(e.dir, "config") }));
}

const on = (config: Config) => (config.extensions ?? []).filter((e) => e.enabled && e.manifest);

/** The parts an event runs: the core's, then the switched-on extensions', then the core parts hooks.json keeps last. */
export function eventParts(config: Config, event: string, background = false): string[] {
  const core = (background ? config.hooks.background?.[event] : config.hooks.parts?.[event]) ?? [];
  const last = background ? [] : (config.hooks.last?.[event] ?? []);
  const added = on(config).flatMap((e) => (background ? e.manifest!.background?.[event] : e.manifest!.parts?.[event]) ?? []);
  return [...core.filter((p) => !last.includes(p)), ...added, ...core.filter((p) => last.includes(p))];
}

/** Every event with parts, the extensions' included. */
export function partEvents(config: Config, background = false): string[] {
  const core = Object.keys((background ? config.hooks.background : config.hooks.parts) ?? {});
  const added = on(config).flatMap((e) => Object.keys((background ? e.manifest!.background : e.manifest!.parts) ?? {}));
  return [...new Set([...core, ...added])];
}

/** Whether a part name belongs to a switched-on extension's extension.json. */
export function extensionDeclares(config: Config, name: string): boolean {
  return on(config).some((e) => Object.values(e.manifest!.parts ?? {}).some((l) => l.includes(name)) || Object.values(e.manifest!.background ?? {}).some((l) => l.includes(name)));
}

type Module = { parts?: Record<string, unknown>; metrics?: Record<string, unknown> };
const modules = new Map<string, Promise<Module>>();

/** An extension's code, loaded once per file. */
function codeOf(ext: Extension): Promise<Module> {
  const built = join(ext.dir, ext.manifest!.main);
  const source = ext.manifest!.source ? join(ext.dir, ext.manifest!.source) : "";
  // The source when there is no build, or when it is newer than the build (a stale build would hide an edit: found
  // 2026-11-22); a published package ships no source, so it always runs its build.
  const newer = (a: string, b: string) => statSync(a).mtimeMs > statSync(b).mtimeMs;
  const file = source && existsSync(source) && (!existsSync(built) || newer(source, built)) ? source : built;
  if (!modules.has(file)) modules.set(file, import(pathToFileURL(file).href) as Promise<Module>);
  return modules.get(file)!;
}

/** A switched-on extension's part, from its code; null when no extension declares it. Throws when its code lacks it. */
export async function extensionPart<T>(config: Config, name: string): Promise<T | null> {
  const ext = on(config).find((e) => name.startsWith(`${e.name}.`));
  if (!ext || !extensionDeclares(config, name)) return null;
  const part = (await codeOf(ext)).parts?.[name];
  if (!isObject(part)) throw new Error(`the part "${name}" is named in extension ${ext.name}'s extension.json, but its code doesn't have it`);
  return part as T;
}

/**
 * The numbers each switched-on extension counts (its extension.json `metrics`), by extension name, counted from the
 * state folder `root`. One that fails, or a number that isn't one, is a problem shown beside the others; it never
 * stops the rest.
 */
export async function extensionMetrics(config: Config, root: string): Promise<Record<string, { metrics: Metric[]; problem?: string }>> {
  const out: Record<string, { metrics: Metric[]; problem?: string }> = {};
  for (const ext of on(config)) {
    const name = ext.manifest!.metrics;
    if (!name) continue;
    try {
      const count = (await codeOf(ext)).metrics?.[name];
      if (typeof count !== "function") throw new Error(`"${name}" is named as its metrics in extension.json, but its code's metrics doesn't have it`);
      const list = (count as MetricsPart)(config, root);
      if (!Array.isArray(list)) throw new Error(`"${name}" returned no list`);
      const good = list.filter((m): m is Metric => isObject(m) && typeof m.name === "string" && typeof m.value === "number" && Number.isFinite(m.value));
      const bad = list.filter((m) => !good.includes(m as Metric));
      out[ext.name] = {
        metrics: good.map((m) => ({ name: m.name, value: m.value, ...(typeof m.what === "string" && m.what ? { what: m.what } : {}) })),
        ...(bad.length ? { problem: `"${name}" gave ${bad.length} that ${bad.length === 1 ? "isn't a number" : "aren't numbers"}: ${bad.map((m) => JSON.stringify(m)).join(", ")}` } : {}),
      };
    } catch (error) {
      out[ext.name] = { metrics: [], problem: `its numbers failed: ${(error as Error).message}` };
    }
  }
  return out;
}

/**
 * Switches an extension on or off in the repo's layer (settings.json, extensions.<name>.enabled), then checks every
 * layer with `check`; a result with any problem is put back as it was, and the problems are returned. (The check is
 * passed in, as for skills: check.ts reaches the hook, and the hook reaches this file.)
 */
export function writeExtensionSwitch(
  project: string,
  env: NodeJS.ProcessEnv,
  name: string,
  enabled: boolean,
  check: (project: string, env: NodeJS.ProcessEnv) => { problems: string[] },
): { problems: string[]; file: string } {
  const dir = join(project, ".sieve", "config");
  const file = join(dir, "settings.json");
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  let current: Obj = {};
  if (before !== null) {
    try {
      const parsed = JSON.parse(before) as unknown;
      if (!isObject(parsed)) throw new Error("not a JSON object");
      current = parsed;
    } catch (error) {
      return { problems: [`${file}: ${(error as Error).message}`], file };
    }
  }
  const named = isObject(current.extensions) ? current.extensions : {};
  const content = { ...current, extensions: { ...named, [name]: { ...(isObject(named[name]) ? named[name] : {}), enabled } } };
  mkdirSync(dir, { recursive: true });
  writeAtomic(file, `${JSON.stringify(content, null, 2)}\n`);
  const { problems } = check(project, env);
  if (problems.length) {
    if (before === null) rmSync(file, { force: true });
    else writeAtomic(file, before);
  }
  return { problems, file };
}

function writeAtomic(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, "utf8");
  renameSync(temporary, file);
}

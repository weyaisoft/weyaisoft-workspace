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
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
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
  /** CLI words it adds (`sieve <word> ...`), each naming the function in its code's `commands`. */
  commands?: Record<string, string>;
  /** The questions it answers, each a function in its code's `answers`: its own (named after it) or the core's. */
  answers?: string[];
  /**
   * Claim kinds it adds to the core's claim reader (claims.ts), by kind: a word of letters that starts with its name
   * (the judge answers in words). `what` is what the claim says, told to the judge; `pattern` names a pattern in its
   * rules.json, for when no model answers; `evidence` names the kinds of evidence that back it (the evidence extension
   * checks a claim of the kind against them). Visual design core change 3 (docs/design/visual-atlas.md §1).
   */
  claims?: Record<string, ClaimKindSpec>;
  /**
   * Kinds of evidence it adds to the evidence extension's runs, by kind (`<name>.<word>`): `pattern` names a pattern in
   * its rules.json that a shell command producing it matches.
   */
  evidence?: Record<string, EvidenceKindSpec>;
}

export interface ClaimKindSpec {
  what: string;
  pattern?: string;
  evidence?: string[];
}
export interface EvidenceKindSpec {
  what: string;
  pattern: string;
}

const CORE_CLAIM_KINDS = ["tests", "build", "done", "whole"];

/**
 * The questions the core asks extensions. "reading.filed": after the reading pass files new items, with
 * `{ session, items }`; an answer is a list of `{ id, related: [{ id, why }] }`, kept on each item as `related`, labelled
 * with the extension that said so (a guess, never a replacement).
 * "stopcheck.delegated": at the on-stop check, with `{ session, folder, transcript_path }`; an answer is a list of
 * `{ id, what, brief, files? }`: the sub-agents and delegates still running, with their descriptions, briefs and the
 * text of files their briefs name. Work the agent said it would do whose id or words are in a running one's brief is
 * reported as with that agent, not as left undone (found live, 2026-11-24). The guards extension answers it; with none
 * answering, the check is as before.
 * "done.claims": at the done check (the records part, in the foreground Stop hook), with `{ session, folder, project,
 * transcript_path, claims }`, `claims` the reply's claims as the claim reader read them (`[{ sentence, kinds }]`); an
 * answer is a list of `{ sentence, why }`: claims that lack the evidence the extension holds them to (visual-atlas.md
 * §1, core change 4). Any finding sends the turn back as the core's own records rules do. Asked only while an
 * extension answers it, and only then is the reply read for claims; with none answering, nothing changes.
 */
export const CORE_QUESTIONS = ["reading.filed", "stopcheck.delegated", "done.claims"];

/** A claim an extension found lacking, as an answer to "done.claims" gives it. */
export interface DoneFinding {
  /** The claim's sentence (one of the claims it was asked with). */
  sentence?: string;
  /** What the claim lacks, said to the agent and the owner. */
  why: string;
}

/** One sub-agent or delegate still running, as an answer to "stopcheck.delegated" gives it. */
export interface RunningAgent {
  id: string;
  /** Its description or title. */
  what: string;
  /** The brief it was given (Agent's prompt, delegate_task's task; a resumed agent's adds the messages that resumed it). */
  brief: string;
  /** The text of the files its brief names to read (a brief kept in a file). */
  files?: string;
}

/** What a command gets: the project, the state folder, the config and a printer. */
export interface CommandContext {
  project: string;
  root: string;
  config: Config;
  print: (line: string) => void;
}
export type CommandPart = (args: string[], ctx: CommandContext) => number | Promise<number>;
export type AnswerPart = (config: Config, root: string, input: unknown) => unknown;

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
  const commands: Record<string, string> = {};
  if (raw.commands !== undefined) {
    if (!isObject(raw.commands)) problems.push("its extension.json commands must map CLI words to functions in its code");
    else
      for (const [word, fn] of Object.entries(raw.commands)) {
        if (typeof fn !== "string" || !fn.startsWith(`${key}.`)) problems.push(`its command "${word}" -> ${JSON.stringify(fn)} must start with "${key}." (its parts are named after it)`);
        else commands[word] = fn;
      }
  }
  const answers: string[] = [];
  if (raw.answers !== undefined) {
    if (!Array.isArray(raw.answers)) problems.push("its extension.json answers must be a list of question names");
    else
      for (const q of raw.answers) {
        if (typeof q === "string" && (q.startsWith(`${key}.`) || CORE_QUESTIONS.includes(q))) answers.push(q);
        else problems.push(`its answer ${JSON.stringify(q)} must start with "${key}." or be one of the core's questions (${CORE_QUESTIONS.join(", ")})`);
      }
  }
  const claims: Record<string, ClaimKindSpec> = {};
  if (raw.claims !== undefined) {
    if (!isObject(raw.claims)) problems.push("its extension.json claims must map claim kinds to what each means");
    else
      for (const [kind, spec] of Object.entries(raw.claims)) {
        const at = `its claim kind "${kind}"`;
        if (CORE_CLAIM_KINDS.includes(kind)) problems.push(`${at} is one of the core's (${CORE_CLAIM_KINDS.join(", ")})`);
        else if (!/^[a-z]+$/.test(kind) || !kind.startsWith(key)) problems.push(`${at} must start with "${key}" and be letters only (the judge answers in words)`);
        else if (!isObject(spec)) problems.push(`${at} must be an object with what, and pattern and evidence if it has them`);
        else if (typeof spec.what !== "string" || !spec.what.trim()) problems.push(`${at} says nothing about what it means (what)`);
        else if (spec.pattern !== undefined && (typeof spec.pattern !== "string" || !spec.pattern)) problems.push(`${at}: pattern must name a pattern in its rules.json`);
        else if (spec.evidence !== undefined && !(Array.isArray(spec.evidence) && spec.evidence.every((e) => typeof e === "string" && e))) problems.push(`${at}: evidence must be a list of kinds of evidence`);
        else claims[kind] = { what: spec.what, ...(typeof spec.pattern === "string" ? { pattern: spec.pattern } : {}), ...(Array.isArray(spec.evidence) ? { evidence: spec.evidence as string[] } : {}) };
      }
  }
  const evidence: Record<string, EvidenceKindSpec> = {};
  if (raw.evidence !== undefined) {
    if (!isObject(raw.evidence)) problems.push("its extension.json evidence must map kinds of evidence to the pattern of the command that gives each");
    else
      for (const [kind, spec] of Object.entries(raw.evidence)) {
        const at = `its kind of evidence "${kind}"`;
        if (!/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/.test(kind) || !kind.startsWith(`${key}.`)) problems.push(`${at} must start with "${key}." (its parts are named after it)`);
        else if (!isObject(spec)) problems.push(`${at} must be an object with what and pattern`);
        else if (typeof spec.pattern !== "string" || !spec.pattern) problems.push(`${at} names no pattern (the shell command that gives it)`);
        else if (typeof spec.what !== "string" || !spec.what.trim()) problems.push(`${at} says nothing about what it is (what)`);
        else evidence[kind] = { what: spec.what, pattern: spec.pattern };
      }
  }
  return {
    name: key,
    what: typeof raw.what === "string" ? raw.what : "",
    main: String(raw.main ?? ""),
    ...(typeof raw.source === "string" && raw.source ? { source: raw.source } : {}),
    parts: raw.parts as Manifest["parts"],
    background: raw.background as Manifest["background"],
    ...(typeof metrics === "string" && metrics.startsWith(`${key}.`) ? { metrics } : {}),
    ...(Object.keys(commands).length ? { commands } : {}),
    ...(answers.length ? { answers } : {}),
    ...(Object.keys(claims).length ? { claims } : {}),
    ...(Object.keys(evidence).length ? { evidence } : {}),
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

/** The claim kinds the switched-on extensions add (extension.json `claims`), by kind, in extension name order. */
export function extensionClaimKinds(config: Config): Record<string, ClaimKindSpec & { extension: string }> {
  const out: Record<string, ClaimKindSpec & { extension: string }> = {};
  for (const e of on(config)) for (const [kind, spec] of Object.entries(e.manifest!.claims ?? {})) out[kind] = { ...spec, extension: e.name };
  return out;
}

/** The kinds of evidence the switched-on extensions add (extension.json `evidence`), by kind. */
export function extensionEvidenceKinds(config: Config): Record<string, EvidenceKindSpec & { extension: string }> {
  const out: Record<string, EvidenceKindSpec & { extension: string }> = {};
  for (const e of on(config)) for (const [kind, spec] of Object.entries(e.manifest!.evidence ?? {})) out[kind] = { ...spec, extension: e.name };
  return out;
}

/** Whether a part name belongs to a switched-on extension's extension.json. */
export function extensionDeclares(config: Config, name: string): boolean {
  return on(config).some((e) => Object.values(e.manifest!.parts ?? {}).some((l) => l.includes(name)) || Object.values(e.manifest!.background ?? {}).some((l) => l.includes(name)));
}

type Module = { parts?: Record<string, unknown>; metrics?: Record<string, unknown>; commands?: Record<string, unknown>; answers?: Record<string, unknown> };
const modules = new Map<string, Promise<Module>>();

/** Whether Sieve itself is running from its TypeScript source (the tests), not its build. */
const FROM_SOURCE = import.meta.url.endsWith(".ts");

/**
 * Which file of an extension's code to load: the source when there is no build; when Sieve runs from its own source
 * (the tests), also when the source is newer than the build (a stale build would hide an edit: found 2026-11-22). A
 * built Sieve runs the build: under plain Node the source's imports don't resolve beside it (found by the audit of
 * 2026-11-24: the evidence part failed between a pull and the rebuild). A published package ships no source.
 */
export function codeFile(source: string, built: string, fromSource: boolean = FROM_SOURCE): string {
  const newer = (a: string, b: string) => statSync(a).mtimeMs > statSync(b).mtimeMs;
  if (!source || !existsSync(source)) return built;
  if (!existsSync(built)) return source;
  return fromSource && newer(source, built) ? source : built;
}

/**
 * A built file of the core's own dist, taken from the build that is running instead: a hook runs a sealed copy of
 * dist (../launch.js), and a shipped extension's extension.json names its code in dist, which a build in progress may
 * be rewriting (problem p-c2a3dea2). Files outside the core's dist, and the core running from dist itself, are kept.
 */
export function builtFile(file: string, here: string = HERE): string {
  const dist = resolve(here, "..", "dist");
  const inside = relative(dist, resolve(file));
  if (resolve(here) === dist || inside.startsWith("..") || isAbsolute(inside)) return file;
  return join(here, inside);
}

/** An extension's code, loaded once per file. */
function codeOf(ext: Extension): Promise<Module> {
  const built = builtFile(join(ext.dir, ext.manifest!.main));
  const source = ext.manifest!.source ? join(ext.dir, ext.manifest!.source) : "";
  const file = codeFile(source, built);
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

/** A switched-on extension's CLI command for `word`, or null when none adds it. */
export async function extensionCommand(config: Config, word: string): Promise<{ extension: string; run: CommandPart } | null> {
  for (const ext of on(config)) {
    const name = ext.manifest!.commands?.[word];
    if (!name) continue;
    const fn = (await codeOf(ext)).commands?.[name];
    if (typeof fn !== "function") throw new Error(`the command "${word}" is named in extension ${ext.name}'s extension.json as "${name}", but its code's commands doesn't have it`);
    return { extension: ext.name, run: fn as CommandPart };
  }
  return null;
}

/** The CLI words the switched-on extensions add, with the extension adding each. */
export function extensionCommands(config: Config): { word: string; extension: string }[] {
  return on(config).flatMap((e) => Object.keys(e.manifest!.commands ?? {}).map((word) => ({ word, extension: e.name })));
}

/** Whether any switched-on extension answers `question` (its extension.json `answers`). */
export function answered(config: Config, question: string): boolean {
  return on(config).some((e) => e.manifest!.answers?.includes(question));
}

/**
 * Asks every switched-on extension that answers `question` (its extension.json `answers`), with `input`. One that
 * fails is a problem beside the others' answers; it never stops them.
 */
export async function askExtensions(config: Config, root: string, question: string, input: unknown): Promise<{ extension: string; answer?: unknown; problem?: string }[]> {
  const out: { extension: string; answer?: unknown; problem?: string }[] = [];
  for (const ext of on(config)) {
    if (!ext.manifest!.answers?.includes(question)) continue;
    try {
      const fn = (await codeOf(ext)).answers?.[question];
      if (typeof fn !== "function") throw new Error(`"${question}" is named in its extension.json answers, but its code's answers doesn't have it`);
      out.push({ extension: ext.name, answer: await (fn as AnswerPart)(config, root, input) });
    } catch (error) {
      out.push({ extension: ext.name, problem: (error as Error).message });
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

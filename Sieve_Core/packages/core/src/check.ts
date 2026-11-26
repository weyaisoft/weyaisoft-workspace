/**
 * `sieve check` and `sieve explain` (docs/design/core-config.md, "Three layers" and "Testing it"). check validates every
 * file in every layer before anything runs, so a broken setting fails loudly rather than silently; explain shows the
 * final values and which layer set each, and what a layer took out of a list.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { EXTENSION_FILES, FILES, layers, loadConfig, readJson, type Config } from "./config.js";
import { eventParts, extensionClaimKinds, extensionEvidenceKinds, findExtensions } from "./extensions.js";
import { faultPaths, knownFaults, type KnownFaults } from "./faults.js";
import { enforcement, parseRules, ruleFiles } from "./rules.js";
import { layersOf } from "./examples.js";
import { plannedHooks } from "./install.js";
import { stateRoot } from "./state.js";
import { checkSystems } from "./systems.js";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface CheckResult {
  problems: string[];
  warnings: string[];
  layers: string[];
  /**
   * The rule files' rules no part of Sieve enforces (the reference's S35): Claude Code loads them, and nothing checks
   * them. Listed, not a problem: most rules are the agent's to keep.
   */
  unenforced?: { file: string; line: number; text: string }[];
  /** Events a hook moment names that no part (core or switched-on extension) handles (the reference's S139). */
  unhandled?: string[];
  /** The tests still marked as known failures, where the repo names paths (settings known_faults.paths; faults.ts). */
  faults?: KnownFaults;
  /** How the reading pass's readings agreed, from the reading log (S59); absent when no pass was read more than once. */
  reading?: ReadingAgreement;
}

/** The reading log's passes read more than once: items and updates filed, and how many not every reading agreed on. */
export interface ReadingAgreement {
  passes: number;
  items: number;
  unsure: number;
  updates: number;
  updatesUnsure: number;
  /**
   * The tie-break readings (reading.ts, settings reading.tiebreak): passes that asked one, the model calls they made,
   * the disputed items and status changes they were asked about, how many they settled, and how many stayed split.
   */
  tiebreaks: number;
  tiebreakCalls: number;
  disputed: number;
  settled: number;
  stillSplit: number;
  /** When the first and last such pass ran. */
  since: string;
  last: string;
}

/**
 * The disagreements between the reading pass's readings (reading.ts, settings reading.runs), from the reading log:
 * every pass two or more readings answered, what they filed between them, and what not all of them agreed on.
 */
export function readingAgreement(root: string): ReadingAgreement | undefined {
  let text: string;
  try {
    text = readFileSync(join(root, "reading.jsonl"), "utf8");
  } catch {
    return undefined;
  }
  const out: ReadingAgreement = { passes: 0, items: 0, unsure: 0, updates: 0, updatesUnsure: 0, tiebreaks: 0, tiebreakCalls: 0, disputed: 0, settled: 0, stillSplit: 0, since: "", last: "" };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry: {
      at?: string;
      readings?: { answered?: number; items?: number; agreed?: number; updates?: number; updates_agreed?: number; tiebreak?: { asked?: number; calls?: number; settled?: number; still_split?: number } };
    };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    const r = entry.readings;
    if (!r || typeof r.answered !== "number" || r.answered < 2) continue;
    out.passes++;
    out.items += r.items ?? 0;
    out.unsure += (r.items ?? 0) - (r.agreed ?? 0);
    out.updates += r.updates ?? 0;
    out.updatesUnsure += (r.updates ?? 0) - (r.updates_agreed ?? 0);
    if (r.tiebreak) {
      out.tiebreaks++;
      out.tiebreakCalls += r.tiebreak.calls ?? 0;
      out.disputed += r.tiebreak.asked ?? 0;
      out.settled += r.tiebreak.settled ?? 0;
      out.stillSplit += r.tiebreak.still_split ?? 0;
    }
    if (entry.at && (!out.since || entry.at < out.since)) out.since = entry.at;
    if (entry.at && entry.at > out.last) out.last = entry.at;
  }
  return out.passes ? out : undefined;
}

/** The agreement as one line for a report. */
export function readingLine(r: ReadingAgreement): string {
  const pct = (a: number, b: number) => (b ? ` (${Math.round((a / b) * 100)}%)` : "");
  const tie = r.tiebreaks
    ? `; a tie-break reading settled ${r.settled} of ${r.disputed} disputed items and status changes${pct(r.settled, r.disputed)}; ${r.stillSplit} still split, kept unsure and out of the brief (${r.tiebreakCalls} extra ${r.tiebreakCalls === 1 ? "call" : "calls"} in ${r.tiebreaks} ${r.tiebreaks === 1 ? "pass" : "passes"})`
    : ", filed and marked unsure";
  return `${r.passes} reading ${r.passes === 1 ? "pass was" : "passes were"} read more than once (${r.since.slice(0, 10)} to ${r.last.slice(0, 10)}); the readings disagreed on ${r.unsure} of ${r.items} items${pct(r.unsure, r.items)} and ${r.updatesUnsure} of ${r.updates} status changes${pct(r.updatesUnsure, r.updates)}${tie} (each is in reading.jsonl).`;
}

/** The rule files' rules that no core or switched-on extension rule enforces (rules.ts, `enforces`). */
export function unenforcedRules(config: Config, project: string, home: string): { file: string; line: number; text: string }[] {
  return ruleFiles(project, home)
    .flatMap((file) => parseRules(readFileSync(file, "utf8"), file, config.rules.patterns))
    .filter((r) => r.kind === "rule" && !enforcement(config, r.text).enforced.length)
    .map(({ file, line, text }) => ({ file, line, text }));
}

/** The events a moment names that no part handles. */
export function unhandledEvents(config: Config): string[] {
  const events = Object.values(config.hooks.moments ?? {}).flatMap((m) => m.events ?? []);
  return events.filter((e) => !eventParts(config, e).length && !eventParts(config, e, true).length && !(config.hooks.foreground?.[e] ?? []).length);
}

const isObject = (v: unknown): v is Record<string, Json> => typeof v === "object" && v !== null && !Array.isArray(v);
const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v);
const article = (k: string) => (/^[aeiou]/.test(k) ? `an ${k}` : `a ${k}`);

/**
 * A layer's value against the core's at the same place: same kind, and (where `closed`) no keys the core lacks. A core
 * value of null takes text, unless the object holding it names its kind in `kinds` (found 2026-11-26, c-43d24a43:
 * visual.reproduce, an object, and visual.keep_images, a number, were refused as "should be text or null").
 */
function compareTypes(over: Json, core: Json, path: string, layer: string, closed: (path: string) => boolean, out: string[], declared?: string): void {
  if (core === null) {
    const want = declared ?? "string";
    if (over !== null && kind(over) !== want) out.push(`${path} (${layer}): should be ${want === "string" ? "text" : article(want)} or null, not ${article(kind(over))}`);
    return;
  }
  if (kind(over) !== kind(core)) {
    out.push(`${path} (${layer}): should be ${article(kind(core))}, not ${article(kind(over))}`);
    return;
  }
  if (!isObject(over) || !isObject(core)) return;
  for (const [key, value] of Object.entries(over)) {
    const at = `${path}.${key}`;
    const kinds = isObject(core.kinds) ? core.kinds : {};
    if (key in core) compareTypes(value, core[key] as Json, at, layer, closed, out, typeof kinds[key] === "string" ? (kinds[key] as string) : undefined);
    else if (closed(path)) out.push(`${at} (${layer}): not a ${path.startsWith("settings") ? "setting" : "field"} Sieve knows`);
  }
}

const label = (config: Config, prefix: string) => layersOf(config, prefix).filter((l) => l !== "core").pop() ?? "core";

export function checkConfig(project: string, env: NodeJS.ProcessEnv = process.env): CheckResult {
  const problems: string[] = [];
  const found: string[] = [];
  const raw: Record<string, Record<string, Json>> = {};
  for (const layer of layers(project, env)) {
    for (const file of FILES) {
      const path = join(layer.dir, file);
      if (!existsSync(path)) continue;
      if (!found.includes(layer.name)) found.push(layer.name);
      try {
        (raw[layer.name] ??= {})[file] = readJson(path);
      } catch (error) {
        problems.push((error as Error).message);
      }
    }
  }
  if (problems.length) return { problems, warnings: [], layers: found };

  // Extensions (extensions.ts): each one known here, on or off, is checked; its layer holds only its own settings (keys
  // the core doesn't have) and rules, and its parts are in its extension.json.
  const extensions = findExtensions(project, env);
  const coreSettings = { ...(raw.core!["settings.json"] as Record<string, Json>) };
  for (const ext of extensions) {
    for (const p of ext.problems) problems.push(`extension ${ext.name}${ext.switchedBy ? ` (switched ${ext.enabled ? "on" : "off"} in ${ext.switchedBy})` : ""}: ${p}`);
    if (!ext.manifest) continue;
    const dir = join(ext.dir, "config");
    for (const file of FILES) {
      if ((EXTENSION_FILES as readonly string[]).includes(file) || !existsSync(join(dir, file))) continue;
      problems.push(`extension ${ext.name}: config/${file} isn't read; an extension holds only settings.json and rules.json, and names its parts in its extension.json`);
    }
    const own = existsSync(join(dir, "settings.json")) ? readJson(join(dir, "settings.json")) : {};
    for (const [key, value] of Object.entries(isObject(own) ? own : {})) {
      if (key in (raw.core!["settings.json"] as Record<string, Json>)) {
        problems.push(`extension ${ext.name}: settings.${key} is one of the core's settings; an extension adds settings of its own and doesn't change the core's`);
      } else coreSettings[key] = value;
    }
    const known = new Set(Object.values((raw.core!["hooks.json"] as { moments?: Record<string, { events?: string[] }> }).moments ?? {}).flatMap((m) => m.events ?? []));
    for (const field of ["parts", "background"] as const) {
      for (const event of Object.keys(ext.manifest[field] ?? {})) {
        if (!known.has(event)) problems.push(`extension ${ext.name}: gives ${field} to "${event}", which isn't an event of any moment`);
      }
    }
  }

  // Settings are closed at every level but extensions (any name; checked below); hooks.json only at its top (new
  // events and parts are checked below).
  for (const layer of ["user", "repo"]) {
    for (const file of ["settings.json", "hooks.json", "systems.json"]) {
      const over = raw[layer]?.[file];
      if (over === undefined) continue;
      const name = file.replace(".json", "");
      const closed = (path: string) => (name === "settings" && path !== "settings.extensions") || path === "hooks" || path === "systems";
      compareTypes(over, (file === "settings.json" ? coreSettings : raw.core![file]) as Json, name, layer, closed, problems);
    }
    const named = (raw[layer]?.["settings.json"] as Record<string, Json> | undefined)?.extensions;
    for (const [ext, value] of Object.entries(isObject(named) ? named : {})) {
      const at = `settings.extensions.${ext}`;
      if (!isObject(value)) {
        problems.push(`${at} (${layer}): should be an object with enabled and path, not ${article(kind(value))}`);
        continue;
      }
      for (const [key, v] of Object.entries(value)) {
        if (key === "enabled" && typeof v !== "boolean") problems.push(`${at}.enabled (${layer}): should be true or false`);
        else if (key === "path" && (typeof v !== "string" || !v)) problems.push(`${at}.path (${layer}): should be the extension's folder`);
        else if (key !== "enabled" && key !== "path") problems.push(`${at}.${key} (${layer}): not a setting Sieve knows (an extension's setting is enabled or path)`);
      }
    }
  }

  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch (error) {
    return { problems: [...problems, (error as Error).message], warnings: [], layers: found };
  }
  const moments = Object.keys(config.hooks.moments ?? {});

  // Claim kinds and kinds of evidence the switched-on extensions add (visual-atlas.md §1, core change 3): each pattern
  // they name is in the merged rules.json, and each kind of evidence a claim kind rests on is one an extension gives.
  const evidenceKinds = extensionEvidenceKinds(config);
  for (const [kind, spec] of Object.entries(extensionClaimKinds(config))) {
    const at = `extension ${spec.extension}: claim kind "${kind}"`;
    if (spec.pattern && !config.rules.patterns?.[spec.pattern]) problems.push(`${at} names a pattern "${spec.pattern}" that isn't in rules.json`);
    for (const e of spec.evidence ?? []) if (!evidenceKinds[e]) problems.push(`${at} is backed by "${e}", which no switched-on extension gives as a kind of evidence`);
  }
  for (const [kind, spec] of Object.entries(evidenceKinds)) {
    if (!config.rules.patterns?.[spec.pattern]) problems.push(`extension ${spec.extension}: kind of evidence "${kind}" names a pattern "${spec.pattern}" that isn't in rules.json`);
  }

  for (const rule of config.rules.rules ?? []) {
    const r = rule as typeof rule & { patterns?: string[]; lists?: string[] };
    for (const name of r.patterns ?? []) {
      if (!config.rules.patterns?.[name]) problems.push(`rule ${r.id}: names a pattern "${name}" that isn't in rules.json`);
    }
    if (r.enforces !== undefined && !config.rules.patterns?.[r.enforces]) problems.push(`rule ${r.id}: enforces names a pattern "${r.enforces}" that isn't in rules.json`);
    for (const name of r.lists ?? []) {
      if (!(name in (config.rules.lists ?? {}))) problems.push(`rule ${r.id}: names a list "${name}" that isn't in rules.json`);
    }
    for (const c of r.checks ?? []) {
      for (const name of [c.pattern, c.allow, c.except_paths, c.paths, c.changed, c.unless_changed].filter((n): n is string => n !== undefined)) {
        if (!config.rules.patterns?.[name]) problems.push(`rule ${r.id}: a check names a pattern "${name}" that isn't in rules.json`);
      }
      if (c.pattern === undefined && c.paths === undefined) problems.push(`rule ${r.id}: a check names neither a pattern nor paths, so it can't match anything`);
      if (c.requires_skill !== undefined && (typeof c.requires_skill !== "string" || !c.requires_skill)) {
        problems.push(`rule ${r.id}: requires_skill must be a skill's name`);
      }
      if (c.at_stop !== undefined && typeof c.at_stop !== "boolean") problems.push(`rule ${r.id}: a check's at_stop must be true or false`);
      if (c.at_stop && !c.changed) problems.push(`rule ${r.id}: a check with at_stop names no changed files to look at (changed), so it could never remind`);
      if (c.unless_changed !== undefined && c.changed === undefined) problems.push(`rule ${r.id}: a check names unless_changed without changed`);
      if (c.action !== "stop" && c.action !== "warn") problems.push(`rule ${r.id}: a check's action is "${String(c.action)}"; it must be stop or warn`);
      if (!Array.isArray(c.tools) || !c.tools.length) problems.push(`rule ${r.id}: a check names no tools`);
    }
    for (const moment of r.moments ?? []) {
      if (!moments.includes(moment)) problems.push(`rule ${r.id}: names a moment "${moment}" that isn't one of ${moments.join(", ")}`);
    }
  }
  for (const [name, pattern] of Object.entries(config.rules.patterns ?? {})) {
    const where = label(config, `rules.patterns.${name}`);
    try {
      if (typeof pattern.regex !== "string") throw new Error("it has no regex");
      new RegExp(pattern.regex, pattern.flags ?? "");
    } catch (error) {
      problems.push(`pattern ${name} (${where}): not a valid regular expression: ${(error as Error).message}`);
    }
  }
  try {
    plannedHooks(config);
  } catch (error) {
    problems.push(`hooks.json: ${(error as Error).message}`);
  }
  // Skills (owner, 2026-11-21): all except the listed ones, or only the listed ones.
  const skills = config.settings.skills;
  if (skills) {
    const at = (key: string) => `settings.skills.${key} (${config.origin[`settings.skills.${key}`] ?? "core"})`;
    if (skills.mode !== "all_except" && skills.mode !== "only") problems.push(`${at("mode")}: must be "all_except" or "only", not ${JSON.stringify(skills.mode)}`);
    if (!Array.isArray(skills.list) || skills.list.some((n) => typeof n !== "string" || !n)) problems.push(`${at("list")}: must be a list of skill names`);
  }
  // The reading pass's readings per piece (reading.ts): a whole number, 1 or more.
  const runs = config.settings.reading?.runs;
  if (runs !== undefined && (!Number.isInteger(runs) || runs < 1)) {
    problems.push(`settings.reading.runs (${config.origin["settings.reading.runs"] ?? "core"}): must be a whole number, 1 or more, not ${JSON.stringify(runs)}`);
  }
  // The tie-break reading on disputed items (reading.ts): on or off.
  const tiebreak = config.settings.reading?.tiebreak;
  if (tiebreak !== undefined && typeof tiebreak !== "boolean") {
    problems.push(`settings.reading.tiebreak (${config.origin["settings.reading.tiebreak"] ?? "core"}): must be true or false, not ${JSON.stringify(tiebreak)}`);
  }
  // Pictures in model calls (models.ts): on or off.
  const images = config.settings.models?.images;
  if (images !== undefined && typeof images !== "boolean") {
    problems.push(`settings.models.images (${config.origin["settings.models.images"] ?? "core"}): must be true or false, not ${JSON.stringify(images)}`);
  }
  const sources = Object.keys(config.buckets.sources ?? {});
  for (const [key, bucket] of Object.entries(config.buckets.buckets ?? {})) {
    const where = `bucket ${key} (${label(config, `buckets.buckets.${key}`)})`;
    for (const field of ["name", "contains", "brief", "instructions"] as const) {
      if (typeof bucket[field] !== "string" || !bucket[field]) problems.push(`${where}: needs ${field} as text`);
    }
    if (typeof bucket.number !== "number") problems.push(`${where}: needs a number`);
    if (typeof bucket.instructions === "string") {
      try {
        config.instructions(bucket.instructions);
      } catch {
        problems.push(`${where}: instructions "${bucket.instructions}" not found in any layer`);
      }
    }
    for (const moment of bucket.moments ?? []) {
      if (!moments.includes(moment)) problems.push(`${where}: names a moment "${moment}" that isn't one of ${moments.join(", ")}`);
    }
    for (const source of bucket.sources ?? []) {
      if (!sources.includes(source)) problems.push(`${where}: names a source "${source}" that isn't one of ${sources.join(", ")}`);
    }
  }
  const warnings = config.removed.map((r) => `${r.path} (${r.layer}): removes ${r.items.join(", ")}`);
  // Core rules apply by default (owner, 2026-11-21): a rule that waits for a repo's own rules to state it is flagged.
  for (const rule of config.rules.rules ?? []) {
    // A rule the core ships off (one the owner switches on, like skill_for_pptx) is as designed; a layer switching one
    // off is reported.
    const offBy = config.origin[`rules.rules.${rule.id}.enabled`] ?? "core";
    if (rule.enabled === false && offBy !== "core") warnings.push(`rule ${rule.id} is switched off (${offBy})`);
    if (typeof rule.what !== "string" || !rule.what) {
      problems.push(`rule ${rule.id}: says nothing about what it is (a layer that switches a rule off or changes it must use an id that exists)`);
    }
    if (rule.needs_user_rule) {
      warnings.push(`rule ${rule.id} (${label(config, "rules.rules")}): needs_user_rule is true, but core rules apply by default; it applies whatever the repo's own rules say`);
    }
  }
  const layered: Record<string, unknown> = {};
  for (const layer of ["user", "repo"]) if (raw[layer]?.["systems.json"] !== undefined) layered[layer] = raw[layer]!["systems.json"];
  const systems = checkSystems(config, layered);
  problems.push(...systems.problems);
  warnings.push(...systems.warnings);
  warnings.push(...unrecognisedEntries(stateRoot(project, config.settings.state_dir, env)));
  let unenforced: CheckResult["unenforced"] = [];
  try {
    unenforced = unenforcedRules(config, project, env.HOME || env.USERPROFILE || homedir());
  } catch (error) {
    warnings.push(`the rule files couldn't be read for what enforces them: ${(error as Error).message}`);
  }
  const faults = faultPaths(config).length ? knownFaults(config, project) : undefined;
  const reading = readingAgreement(stateRoot(project, config.settings.state_dir, env));
  return { problems, warnings, layers: found, unenforced, unhandled: unhandledEvents(config), ...(faults ? { faults } : {}), ...(reading ? { reading } : {}) };
}

/**
 * Transcript entries the reader didn't know (author.ts, transcript.kinds), from the reading log: each kind, how many,
 * and when last seen. They were counted and not read; a new kind of Claude Code's may hold the owner's words.
 */
export function unrecognisedEntries(root: string): string[] {
  let text: string;
  try {
    text = readFileSync(join(root, "reading.jsonl"), "utf8");
  } catch {
    return [];
  }
  const kinds = new Map<string, { n: number; last: string }>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry: { at?: string; unrecognised?: Record<string, number> };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    for (const [kind, n] of Object.entries(entry.unrecognised ?? {})) {
      const seen = kinds.get(kind) ?? { n: 0, last: "" };
      kinds.set(kind, { n: seen.n + (typeof n === "number" ? n : 0), last: entry.at && entry.at > seen.last ? entry.at : seen.last });
    }
  }
  if (!kinds.size) return [];
  const list = [...kinds.entries()].map(([kind, s]) => `${kind} (${s.n}, last ${s.last || "unknown"})`).join(", ");
  return [`transcript entries of kinds the reader doesn't know were counted and not read: ${list}. If one holds the owner's words, add its kind to transcript.kinds in rules.json and teach the reader its shape (author.ts).`];
}

export interface ExplainLine {
  path: string;
  value: string;
  layer: string;
}

/** Every final value under `prefix` (all of them when it is empty), with the layer that set it. */
export function explainConfig(config: Config, prefix = ""): ExplainLine[] {
  const lines: ExplainLine[] = [];
  const layerAt = (path: string): string => {
    for (let at = path; at; at = at.includes(".") ? at.slice(0, at.lastIndexOf(".")) : "") {
      if (config.origin[at]) return config.origin[at] as string;
    }
    return "core";
  };
  const walk = (value: unknown, path: string) => {
    if (isObject(value)) {
      for (const [key, inner] of Object.entries(value)) walk(inner, `${path}.${key}`);
      return;
    }
    if (prefix && path !== prefix && !path.startsWith(`${prefix}.`)) return;
    const text = JSON.stringify(value) ?? "null";
    lines.push({ path, value: text, layer: layerAt(path) });
  };
  for (const file of FILES) {
    const key = file.replace(".json", "") as keyof Config;
    walk(config[key], key);
  }
  return lines;
}

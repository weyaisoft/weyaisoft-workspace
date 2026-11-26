/**
 * The core's configuration, read from files in three layers (docs/design/core-config.md): the core's own files
 * (shipped, never edited in place), then the user's (~/.sieve/config, or SIEVE_HOME/config), then the repository's
 * (<project>/.sieve/config). A later layer changes a value or adds one; objects merge key by key, anything else is
 * replaced. Every value remembers which layer set it, so `sieve explain` can show where it came from.
 * A switched-on extension (extensions.ts) adds its own layer after the core's: its settings.json and rules.json only.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionLayers, findExtensions, type Extension } from "./extensions.js";
import type { Systems } from "./systems.js";

export const CORE_CONFIG = resolve(dirname(fileURLToPath(import.meta.url)), "..", "config");
export const FILES = ["settings.json", "rules.json", "hooks.json", "buckets.json", "systems.json"] as const;
/** The files an extension's layer may hold (its parts are in its extension.json). */
export const EXTENSION_FILES = ["settings.json", "rules.json"] as const;
export type Layer = { name: "core" | "user" | "repo" | `extension:${string}`; dir: string };
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Pattern {
  what: string;
  regex: string;
  flags: string;
  must_match: string[];
  must_not_match: string[];
}

export interface ReadOnlyList {
  what: string;
  programs: string[];
  git: string[];
  git_listing: string[];
  git_listing_forbidden: string[];
  find_forbidden: string[];
  /** gh commands that only look ("pr view"), as the subcommand and its action. */
  gh?: string[];
  must_pass: string[];
  must_hold: string[];
  /**
   * Test runs ("npm test"): the hold lets them through while a read-back waits, unless one since it began changed files
   * (readback.onTool); they still count as changes for the change record. Each is the command's opening words.
   */
  test_runs?: string[];
  /** Commands the hold lets through as test runs, and commands it still holds. */
  tests_pass?: string[];
  tests_hold?: string[];
}

/** PowerShell commands that only look: cmdlets with these verbs, and these commands and keywords. */
export interface ReadOnlyPowerShellList {
  what: string;
  verbs: string[];
  commands: string[];
  must_pass: string[];
  must_hold: string[];
}

export interface Bucket {
  number: number;
  name: string;
  contains: string;
  /** The reader's instructions file, in instructions/ in any layer. */
  instructions: string;
  /** What the brief shows from it. */
  brief: string;
  moments: string[];
  statuses: string[];
  /**
   * The status an item has when none is given: what the reading pass files a new item with when the reader gives it
   * none, and what an item filed before the bucket had statuses counts as (`statusOf`). One of `statuses`.
   */
  default_status?: string;
  sources: string[];
}

/** An item's status, or its bucket's default when it has none (an item filed before the bucket had statuses). */
export function statusOf(config: Config, bucket: string, item: { status?: string }): string {
  return item.status || config.buckets.buckets[bucket]?.default_status || "";
}

/** A rule's check before a tool call (parts/rulecheck.ts): patterns are named from rules.json. */
export interface RuleCheck {
  what?: string;
  tools: string[];
  /** What the call writes or runs that breaks the rule (a pattern's name). A check names this, paths, or both. */
  pattern?: string;
  /** The file the call writes, by a pattern's name: the check applies only to files it matches. */
  paths?: string;
  /** The rule is kept when this skill has been used in the session (a plugin's skill of that name counts). */
  requires_skill?: string;
  /** A match this pattern also matches is allowed (a fake value, say). */
  allow?: string;
  /** Files this check doesn't apply to. */
  except_paths?: string;
  /**
   * The work a skill covers (skills mechanisms, owner 2026-11-22), by a pattern's name: the check applies only when a
   * file changed in the work matches it. Before a command, the work is what its git repo's branch has changed from the
   * default branch (committed, changed and new files); at the end of a turn, the files the turn's tools changed.
   */
  changed?: string;
  /** Changed files this pattern matches satisfy the check (the documents were updated, say). */
  unless_changed?: string;
  /** Also remind at the end of a turn whose changes the check covers (needs `changed`). */
  at_stop?: boolean;
  /**
   * The owner asked for it, by a pattern's name: the check doesn't apply in a turn whose owner message (the owner's own
   * words) matches it (scoped_tests: the whole suite when the owner asks for a full run; owner, 2026-11-25).
   */
  unless_asked?: string;
  action: "stop" | "warn";
}

export interface Config {
  settings: {
    state_dir: string;
    record: { enabled: boolean };
    /** Change memory: the exact change of each call (parts/changes.ts). */
    changes?: { enabled: boolean };
    /** SemAtlas: lasting code ids (atlas/, parts/atlas.ts). Search by meaning is the meaning extension's work. */
    atlas?: { enabled: boolean };
    /**
     * The reading pass: how many times each piece is read; tiebreak: when the readings disagree, one more reading on just
     * the disputed items decides by majority; what stays split is marked unsure (reading.ts).
     */
    reading?: { what?: string; runs: number; tiebreak?: boolean };
    readback: { enabled: boolean; impact: boolean; /** A model reads the owner's messages (the judge role) instead of the patterns. */ judge: boolean };
    /** The records rules: check_reason has the judge check a commit's named reason against its changes (parts/records.ts). */
    records?: { what?: string; check_reason: boolean };
    /** The known-faults gate: the tests whose known-failure marks count (faults.ts); none named, it does nothing. */
    known_faults?: { what?: string; paths: string[] };
    /** Which skills may run in this repo (skills.ts): every one except those listed, or only those listed; suggest: the judge names fitting ones. */
    skills?: { enabled: boolean; mode: "all_except" | "only"; list: string[]; suggest: boolean };
    /** Model calls (models.ts): images lets callRole send pictures; off in the core (visual-atlas.md §16). */
    models?: { what?: string; images?: boolean };
    /** Extensions switched on or off by name; path names one Sieve doesn't ship (extensions.ts). */
    extensions?: Record<string, { enabled?: boolean; path?: string }>;
  };
  rules: {
    /** Merged across layers by id; a layer switches one off with enabled: false. */
    /**
     * `enforces` names a pattern matching the rule files' lines this rule enforces (the Rules bucket's `enforced`;
     * rules.ts): a line no rule's pattern matches is listed as unenforced.
     */
    rules: { id: string; what: string; source: string; moments: string[]; needs_user_rule: boolean; enabled?: boolean; enforces?: string; checks?: RuleCheck[] }[];
    patterns: Record<string, Pattern>;
    lists: { "readback.read_only": ReadOnlyList; "readback.read_only_powershell": ReadOnlyPowerShellList } & Record<string, unknown>;
  };
  hooks: {
    moments: Record<string, { events: string[] }>;
    parts: Record<string, string[]>;
    /** Parts that run in a second, async hook for the event (the session never waits for them). */
    background?: Record<string, string[]>;
    /** Core parts that run in a hook the session waits for, for an event whose main hook is async (Stop's done check). */
    foreground?: Record<string, string[]>;
    /** Core parts that stay after a switched-on extension's parts for the event. */
    last?: Record<string, string[]>;
    /** Extra hook entries per event that each give one more part of a text past Claude Code's limit (staged.ts). */
    part_hooks?: Record<string, number>;
    /** The parts whose record lines are given once per agent between compactions (repeats.ts). */
    repeat_once?: string[];
    command: string | null;
    /** A time limit a layer sets; Sieve sets none of its own. */
    timeout_seconds?: number;
    /** The limits Claude Code imposes on hooks, with where they are documented. */
    claude_code?: { timeout_seconds?: Record<string, number>; output_chars?: number; source?: string };
    /** Per-event settings: run in the background (Claude Code delivers its output on the next turn), its own time limit. */
    events: Record<string, { async?: boolean; timeout_seconds?: number }>;
  };
  buckets: { sources: Record<string, string>; buckets: Record<string, Bucket> };
  systems: Systems;
  instructions: (name: string) => string;
  origin: Record<string, string>; // "settings.readback.impact" -> "repo"
  removed: Removal[];
  /** Every extension Sieve knows here, on or off. */
  extensions: Extension[];
  /** The layers read, in order (core, any switched-on extensions, user, repo). */
  layerNames: string[];
}

/** The layers in order: the core's, each switched-on extension's, the user's, the repository's. */
export function layers(project: string, env: NodeJS.ProcessEnv = process.env): Layer[] {
  const home = env.SIEVE_HOME || join(homedir(), ".sieve");
  return [
    { name: "core", dir: CORE_CONFIG },
    ...extensionLayers(project, env),
    { name: "user", dir: join(home, "config") },
    { name: "repo", dir: join(project, ".sieve", "config") },
  ];
}

const isExtension = (layer: Layer) => layer.name.startsWith("extension:");

function isObject(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a layer took out: a list it replaced that no longer holds some of the earlier items. */
export interface Removal {
  path: string;
  layer: string;
  items: string[];
}

/** Lists whose items are merged by their id instead of replaced: core rules apply by default (owner, 2026-11-21). */
const BY_ID = new Set(["rules.rules"]);

function mergeById(base: Json[], over: Json[], path: string, origin: Record<string, string>, layer: string, removed: Removal[]): Json[] {
  const out = [...base];
  for (const item of over) {
    const id = isObject(item) ? item.id : undefined;
    const at = typeof id === "string" ? out.findIndex((b) => isObject(b) && b.id === id) : -1;
    if (at >= 0) out[at] = merge(out[at] as Json, item, `${path}.${id}`, origin, layer, removed);
    else {
      out.push(item);
      mark(item, `${path}.${typeof id === "string" ? id : out.length - 1}`, origin, layer);
    }
  }
  origin[path] = layer;
  return out;
}

function merge(base: Json, over: Json, path: string, origin: Record<string, string>, layer: string, removed: Removal[]): Json {
  if (BY_ID.has(path) && Array.isArray(base) && Array.isArray(over)) return mergeById(base, over, path, origin, layer, removed);
  if (!isObject(base) || !isObject(over)) {
    origin[path] = layer;
    if (Array.isArray(base) && Array.isArray(over)) {
      const kept = new Set(over.map((item) => JSON.stringify(item)));
      const items = base.filter((item) => !kept.has(JSON.stringify(item))).map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
      if (items.length) removed.push({ path, layer, items });
    }
    return over;
  }
  const out: { [key: string]: Json } = { ...base };
  for (const [key, value] of Object.entries(over)) {
    out[key] = key in base ? merge(base[key] as Json, value, `${path}.${key}`, origin, layer, removed) : value;
    if (!(key in base)) mark(value, `${path}.${key}`, origin, layer);
  }
  return out;
}

function mark(value: Json, path: string, origin: Record<string, string>, layer: string): void {
  origin[path] = layer;
  if (isObject(value)) for (const [key, inner] of Object.entries(value)) mark(inner, `${path}.${key}`, origin, layer);
}

export function readJson(path: string): Json {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Json;
  } catch (error) {
    throw new Error(`Sieve config ${path} is not valid JSON: ${(error as Error).message}`);
  }
}

export function loadConfig(project: string, env: NodeJS.ProcessEnv = process.env): Config {
  const origin: Record<string, string> = {};
  const removed: Removal[] = [];
  const merged: Record<string, Json> = {};
  const order = layers(project, env);
  for (const file of FILES) {
    const key = file.replace(".json", "");
    let value: Json = {};
    for (const layer of order) {
      if (isExtension(layer) && !(EXTENSION_FILES as readonly string[]).includes(file)) continue;
      const path = join(layer.dir, file);
      if (!existsSync(path)) {
        if (layer.name === "core") throw new Error(`Sieve's core file ${path} is missing`);
        continue;
      }
      const read = readJson(path);
      if (layer.name === "core") mark(read, key, origin, "core");
      value = layer.name === "core" ? read : merge(value, read, key, origin, layer.name, removed);
    }
    merged[key] = value;
  }
  const config = { ...(merged as unknown as Omit<Config, "instructions" | "origin" | "removed">), origin, removed } as Config;
  config.extensions = findExtensions(project, env);
  config.layerNames = order.map((l) => l.name);
  config.instructions = (name: string) => {
    for (const layer of [...order].reverse()) {
      const path = join(layer.dir, "instructions", `${name}.md`);
      if (existsSync(path)) return readFileSync(path, "utf8");
    }
    throw new Error(`Sieve instructions "${name}" not found in any layer`);
  };
  return config;
}

export function compile(pattern: Pattern): RegExp {
  return new RegExp(pattern.regex, pattern.flags);
}

export function pattern(config: Config, name: string): RegExp {
  const found = config.rules.patterns[name];
  if (!found) throw new Error(`Sieve pattern "${name}" is not in rules.json`);
  return compile(found);
}

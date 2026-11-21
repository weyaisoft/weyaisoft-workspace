/**
 * The core's configuration, read from files in three layers (docs/design/core-config.md): the core's own files
 * (shipped, never edited in place), then the user's (~/.sieve/config, or SIEVE_HOME/config), then the repository's
 * (<project>/.sieve/config). A later layer changes a value or adds one; objects merge key by key, anything else is
 * replaced. Every value remembers which layer set it, so `sieve explain` can show where it came from.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Systems } from "./systems.js";

export const CORE_CONFIG = resolve(dirname(fileURLToPath(import.meta.url)), "..", "config");
export const FILES = ["settings.json", "rules.json", "hooks.json", "buckets.json", "systems.json"] as const;
export type Layer = { name: "core" | "user" | "repo"; dir: string };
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
  sources: string[];
}

/** A rule's check before a tool call (parts/rulecheck.ts): patterns are named from rules.json. */
export interface RuleCheck {
  what?: string;
  tools: string[];
  pattern: string;
  /** A match this pattern also matches is allowed (a fake value, say). */
  allow?: string;
  /** Files this check doesn't apply to. */
  except_paths?: string;
  action: "stop" | "warn";
}

export interface Config {
  settings: { state_dir: string; record: { enabled: boolean }; readback: { enabled: boolean; impact: boolean; /** A model reads the owner's messages (the judge role) instead of the patterns. */ judge: boolean } };
  rules: {
    rules: { id: string; what: string; source: string; moments: string[]; needs_user_rule: boolean; checks?: RuleCheck[] }[];
    patterns: Record<string, Pattern>;
    lists: { "readback.read_only": ReadOnlyList } & Record<string, unknown>;
  };
  hooks: {
    moments: Record<string, { events: string[] }>;
    parts: Record<string, string[]>;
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
}

export function layers(project: string, env: NodeJS.ProcessEnv = process.env): Layer[] {
  const home = env.SIEVE_HOME || join(homedir(), ".sieve");
  return [
    { name: "core", dir: CORE_CONFIG },
    { name: "user", dir: join(home, "config") },
    { name: "repo", dir: join(project, ".sieve", "config") },
  ];
}

function isObject(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What a layer took out: a list it replaced that no longer holds some of the earlier items. */
export interface Removal {
  path: string;
  layer: string;
  items: string[];
}

function merge(base: Json, over: Json, path: string, origin: Record<string, string>, layer: string, removed: Removal[]): Json {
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
  for (const file of FILES) {
    const key = file.replace(".json", "");
    let value: Json = {};
    for (const layer of layers(project, env)) {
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
  config.instructions = (name: string) => {
    for (const layer of [...layers(project, env)].reverse()) {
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

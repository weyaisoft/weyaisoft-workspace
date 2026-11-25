/**
 * systems.json (owner, 2026-11-21): the machines Sieve runs on and how they reach each other, the providers, models
 * and effort levels the cliproxy offers (each on a subscription or API, available or not; never a plan or tier, which
 * the cliproxy handles), where keys are kept (never their values) and how Sieve
 * reads them, and which model does each of Sieve's jobs ("roles"), with fallbacks. Nothing here may hold a secret;
 * `sieve check` fails on anything that looks like one. A fallback is never silent: whatever runs a role announces
 * every switch (the model client, built with the judge).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";

export interface Gpu {
  name: string;
  vram_gb: number | null;
}

export interface Machine {
  hostname?: string;
  os?: string;
  cpu?: string;
  cores?: number;
  ram_gb?: number;
  gpus?: Gpu[];
  user?: string;
  shell?: string;
  purpose?: string;
}

export interface Connection {
  from: string;
  ssh: string;
  address?: string;
  user?: string;
  network?: "tailscale" | "lan" | "internet" | "name";
}

export interface Proxy {
  machine: string;
  url: string;
  /** The keys entry Sieve reads to use it, or null when no key has been found on its machine yet. */
  key: string | null;
  /** The keys entry for its management interface, which says which models are on a subscription or API. */
  management_key?: string | null;
  /** The machine whose cliproxy this one reaches through a tunnel; it has no cliproxy of its own. */
  tunnel_to?: string;
}

export interface KeyEntry {
  machine?: string;
  file: string;
  field: string;
  read_with: string;
  used_for?: string;
}

export interface ModelEntry {
  efforts?: string[];
  /** "cliproxy" when the cliproxy stated the effort levels itself. */
  efforts_from?: string;
  /** Why the cliproxy can't run it: every sign-in for it is unavailable, or a call failed at setup. */
  unavailable?: string;
  /** Served through a sign-in (subscription) or an API-key group (paid per use), from the management interface. */
  billing?: "subscription" | "api";
  /** The API-key group that serves it, for an API model. */
  api_group?: string;
  /** How many of the sign-ins that serve it are available. */
  sign_ins?: { available: number; total: number };
}

export interface Choice {
  model: string | null;
  effort: string | null;
}

export interface Role extends Choice {
  what: string;
  /** A time limit for each try, when one is wanted; without it a try may take the time the hook has left. */
  timeout_seconds?: number;
  fallbacks: Choice[];
  when_all_fail: string;
  suggest?: { models: string[]; effort: string; why: string };
}

export interface Systems {
  machines: Record<string, Machine>;
  connections: Record<string, Connection>;
  proxies: Record<string, Proxy>;
  providers: Record<string, { models: Record<string, ModelEntry> }>;
  keys: Record<string, KeyEntry>;
  read_with: Record<string, string>;
  known_efforts: Record<string, { match: string; levels: string[]; source: string; confirmed?: boolean }>;
  remotes: string[];
  roles: Record<string, Role>;
  skipped: string[];
}

export const WHEN_ALL_FAIL = ["patterns", "skip"];
const KEY_FIELDS = ["machine", "file", "field", "read_with", "used_for"];
export const NOT_TEXT = /image|embed|tts|whisper|dall-e|audio|moderation/i;

/** Every model the cliproxy offers, by id. */
export function availableModels(systems: Systems): string[] {
  return Object.values(systems.providers ?? {}).flatMap((p) => Object.keys(p?.models ?? {}));
}

/** The models that take and give text: the ones a role can use. */
export function textModels(systems: Systems): string[] {
  return availableModels(systems).filter((id) => !NOT_TEXT.test(id) && !modelEntry(systems, id)?.unavailable);
}

function modelEntry(systems: Systems, model: string): ModelEntry | undefined {
  for (const provider of Object.values(systems.providers ?? {})) {
    if (provider?.models && model in provider.models) return provider.models[model];
  }
  return undefined;
}

/** A model's effort levels: its own entry's, else those of the first known family it matches, else none. */
export function effortsFor(systems: Systems, model: string): string[] {
  const own = modelEntry(systems, model)?.efforts;
  if (Array.isArray(own)) return own;
  for (const family of Object.values(systems.known_efforts ?? {})) {
    try {
      if (new RegExp(family.match).test(model)) return family.levels;
    } catch {
      // a broken family pattern is reported by checkSystems
    }
  }
  return [];
}

/** Whether a path, or one above it, was skipped by the owner. */
export function isSkipped(systems: Systems, path: string): boolean {
  return (systems.skipped ?? []).some((s) => path === s || path.startsWith(`${s}.`));
}

function strings(value: unknown, path: string, out: { path: string; text: string }[]): void {
  if (typeof value === "string") out.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push({ path: `${path}.${k}`, text: k });
      strings(v, `${path}.${k}`, out);
    }
  }
}

function checkChoice(systems: Systems, choice: Choice, path: string, problems: string[]): void {
  if (choice.model === null || choice.model === undefined) {
    if (choice.effort) problems.push(`${path}: has an effort but no model`);
    return;
  }
  if (!availableModels(systems).includes(choice.model)) {
    problems.push(`${path}: model "${choice.model}" is not one the cliproxy offers (systems.providers)`);
    return;
  }
  const unavailable = modelEntry(systems, choice.model)?.unavailable;
  if (unavailable) {
    problems.push(`${path}: model "${choice.model}" is listed, but the cliproxy can't run it (${unavailable}); run sieve setup again once it can`);
    return;
  }
  const levels = effortsFor(systems, choice.model);
  if (choice.effort !== null && choice.effort !== undefined && !levels.includes(choice.effort)) {
    problems.push(`${path}: effort "${choice.effort}" is not one ${choice.model} offers (${levels.join(", ") || "none"})`);
  }
}

/**
 * systems.json's own checks. `raw` holds each later layer's file as written, so a secret is reported in the layer
 * that holds it. Problems name where a secret is, never what it is.
 */
export function checkSystems(config: Config, raw: Record<string, unknown>): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const secret = config.rules.patterns["systems.secret_value"];
  const looksSecret = secret ? new RegExp(secret.regex, secret.flags) : null;
  for (const [layer, file] of Object.entries(raw)) {
    const found: { path: string; text: string }[] = [];
    strings(file, "systems", found);
    for (const { path, text } of found) {
      if (looksSecret?.test(text)) problems.push(`${path} (${layer}): looks like a secret; systems.json says where a key is kept, never the key`);
    }
    const keys = (file as { keys?: Record<string, Record<string, unknown>> })?.keys ?? {};
    for (const [name, entry] of Object.entries(keys)) {
      for (const field of Object.keys(entry ?? {})) {
        if (!KEY_FIELDS.includes(field)) {
          problems.push(`systems.keys.${name}.${field} (${layer}): a key entry says where a key is kept (${KEY_FIELDS.join(", ")}), nothing else`);
        }
      }
    }
  }

  const systems = config.systems;
  const ways = Object.keys(systems.read_with ?? {});
  for (const [name, entry] of Object.entries(systems.keys ?? {})) {
    if (typeof entry?.file !== "string" || !entry.file) problems.push(`systems.keys.${name}: needs file`);
    if (typeof entry?.field !== "string" || !entry.field) problems.push(`systems.keys.${name}: needs field`);
    if (!ways.includes(entry?.read_with)) problems.push(`systems.keys.${name}: read_with "${entry?.read_with}" is not one of ${ways.join(", ")}`);
  }
  for (const [name, proxy] of Object.entries(systems.proxies ?? {})) {
    if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(String(proxy?.url))) {
      problems.push(`systems.proxies.${name}.url: must be a local address (model calls go only through the cliproxy on the machine itself)`);
    }
    if (proxy?.key && !(proxy.key in (systems.keys ?? {}))) problems.push(`systems.proxies.${name}.key: names a key "${proxy.key}" that isn't in systems.keys`);
    if (proxy?.management_key && !(proxy.management_key in (systems.keys ?? {}))) {
      problems.push(`systems.proxies.${name}.management_key: names a key "${proxy.management_key}" that isn't in systems.keys`);
    }
    if (proxy?.tunnel_to && !(proxy.tunnel_to in (systems.machines ?? {}))) {
      problems.push(`systems.proxies.${name}.tunnel_to: names a machine "${proxy.tunnel_to}" that isn't in systems.machines`);
    }
  }
  for (const [name, family] of Object.entries(systems.known_efforts ?? {})) {
    try {
      new RegExp(family.match);
    } catch (error) {
      problems.push(`systems.known_efforts.${name}.match: not a valid regular expression: ${(error as Error).message}`);
    }
  }
  for (const [name, role] of Object.entries(systems.roles ?? {})) {
    const path = `systems.roles.${name}`;
    if (!WHEN_ALL_FAIL.includes(role.when_all_fail)) {
      problems.push(`${path}: when_all_fail "${role.when_all_fail}" is not one of ${WHEN_ALL_FAIL.join(", ")}`);
    }
    if (role.timeout_seconds !== undefined && (typeof role.timeout_seconds !== "number" || role.timeout_seconds <= 0)) {
      problems.push(`${path}: timeout_seconds must be above 0`);
    }
    checkChoice(systems, role, path, problems);
    (role.fallbacks ?? []).forEach((f, i) => checkChoice(systems, f, `${path}.fallbacks[${i}]`, problems));
    // The owner's model calls run on their subscriptions (2026-11-21); a paid-per-use model is allowed but flagged.
    for (const model of [role.model, ...(role.fallbacks ?? []).map((f) => f.model)]) {
      if (model && modelEntry(systems, model)?.billing === "api") {
        warnings.push(`roles.${name}: "${model}" is paid per use (API), not a subscription`);
      }
    }
    if (!role.model && !isSkipped(systems, `roles.${name}`)) {
      warnings.push(`roles.${name}: no model chosen yet; \`sieve setup\` asks the owner (or skip it there)`);
    }
  }
  if (config.settings.readback?.judge && !systems.roles?.judge?.model) {
    warnings.push("settings.readback.judge is on, but roles.judge has no model: the patterns decide until one is chosen (sieve setup)");
  }
  return { problems, warnings };
}

function expand(file: string, home: string): string {
  return file === "~" || file.startsWith("~/") || file.startsWith("~\\") ? join(home, file.slice(2)) : file;
}

function dig(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((at, key) => (at && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined), value);
}

/**
 * A key's value, read in memory the way its entry says, or null when it isn't there. It is never printed, logged or
 * put in an error; callers pass it straight to the request that needs it.
 */
export function readKey(systems: Systems, name: string, home: string): string | null {
  const entry = systems.keys?.[name];
  if (!entry) return null;
  const file = expand(entry.file, home);
  if (!existsSync(file)) return null;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  if (entry.read_with === "dotenv") {
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (m && m[1] === entry.field) {
        const raw = (m[2] ?? "").trim();
        const quoted = /^(['"])(.*)\1$/.exec(raw);
        return (quoted ? quoted[2] : raw.replace(/\s+#.*$/, "")) || null;
      }
    }
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (entry.read_with === "json") {
    const value = dig(json, entry.field);
    return typeof value === "string" && value ? value : null;
  }
  if (entry.read_with === "json-header") {
    const [path, header] = entry.field.split("#");
    const value = dig(json, path ?? "");
    if (typeof value !== "string" || !header) return null;
    for (const line of value.split(/\r?\n|,(?=\s*[\w-]+\s*:)/)) {
      const at = line.indexOf(":");
      if (at > 0 && line.slice(0, at).trim().toLowerCase() === header.toLowerCase()) return line.slice(at + 1).trim() || null;
    }
  }
  return null;
}

/**
 * The installer (docs/design/core-config.md, step 4): writes Claude Code's hooks into <project>/.claude/settings.json
 * from hooks.json, so which part runs at which event is said in one place. One hook per event that has parts, each
 * running Sieve's single entry point, and a second, async one for an event's background parts. The project's other settings and other hooks are kept; Sieve's own earlier
 * entries are replaced, and removed from events that no longer have parts. Nothing is written if anything is wrong.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CORE_CONFIG, type Config } from "./config.js";
import { eventParts, extensionDeclares, partEvents } from "./extensions.js";
import { PART_NAMES } from "./hook.js";
import { skillAllowed } from "./skills.js";

/** Marks a hook command as Sieve's, so a later install finds and replaces it. */
export const SIEVE_MARK = "# sieve-core";
/**
 * The hook runs the core's launcher, never dist/hook.js itself: it runs the last sealed, complete build, so a hook that
 * starts while a build is rewriting dist never loads half of it (problem p-c2a3dea2; launch.js says how).
 */
const LAUNCHER = resolve(CORE_CONFIG, "..", "launch.js").replace(/\\/g, "/");
const DEFAULT_HOOK_BASE = `node "${LAUNCHER}"`;
export const DEFAULT_HOOK_COMMAND = `${DEFAULT_HOOK_BASE} ${SIEVE_MARK}`;
/** Sieve's entries from before the mark: hand-written commands that ran the core's hook entry point. */
const OLD_SIEVE = /packages\/core\/dist\/hook\.js|packages\/core\/launch\.js|\bsieve-hook\b/;

type HookEntry = { type?: string; command?: string; timeout?: number } & Record<string, unknown>;
type HookGroup = { matcher?: string; hooks?: HookEntry[] } & Record<string, unknown>;
type Settings = { hooks?: Record<string, HookGroup[]> } & Record<string, unknown>;

export interface InstallResult {
  file: string;
  changed: boolean;
  events: string[];
}

function isSieve(entry: HookEntry): boolean {
  const command = String(entry.command ?? "");
  return command.includes(SIEVE_MARK) || OLD_SIEVE.test(command);
}

/**
 * The hooks Sieve should have: event -> its hook entries (one for its parts, and an async one for its background
 * parts, which runs the same entry point with --background). Throws on a part or event Sieve doesn't know.
 */
export function plannedHooks(config: Config): Record<string, HookEntry[]> {
  const known = new Set(Object.values(config.hooks.moments ?? {}).flatMap((m) => m.events ?? []));
  const base = config.hooks.command ?? DEFAULT_HOOK_BASE;
  const timeout = config.hooks.timeout_seconds; // Sieve sets none of its own; Claude Code's applies
  const planned: Record<string, HookEntry[]> = {};
  const check = (event: string, parts: string[], what: string) => {
    if (!known.has(event)) throw new Error(`hooks.json or an extension gives ${what} to "${event}", which isn't an event of any moment`);
    for (const part of parts) {
      if (!PART_NAMES.includes(part) && !extensionDeclares(config, part)) throw new Error(`hooks.json names a part "${part}" that Sieve doesn't have`);
    }
  };
  // The core's parts and those of the extensions switched on: an event only an extension uses gets a hook too.
  for (const event of partEvents(config)) {
    const parts = eventParts(config, event);
    check(event, parts, "parts");
    const options = config.hooks.events?.[event] ?? {};
    if (parts.length) {
      const seconds = options.timeout_seconds ?? timeout;
      planned[event] = [{ type: "command", command: `${base} ${SIEVE_MARK}`, ...(seconds ? { timeout: seconds } : {}), ...(options.async ? { async: true } : {}) }];
    }
  }
  for (const event of partEvents(config, true)) {
    const parts = eventParts(config, event, true);
    check(event, parts, "background parts");
    if (parts.length) {
      planned[event] = [...(planned[event] ?? []), { type: "command", command: `${base} --background ${SIEVE_MARK}`, ...(timeout ? { timeout } : {}), async: true }];
    }
  }
  // Part hooks (staged.ts): each gives one more standalone part of a text past Claude Code's limit, as the main hook.
  // Only where the event has a main hook: it is the one that stages the parts (not a background one).
  for (const [event, count] of Object.entries(config.hooks.part_hooks ?? {})) {
    if (!count || !eventParts(config, event).length || !planned[event]?.length) continue;
    const seconds = config.hooks.events?.[event]?.timeout_seconds ?? timeout;
    for (let k = 2; k <= count + 1; k++) planned[event] = [...planned[event]!, { type: "command", command: `${base} --part ${k} ${SIEVE_MARK}`, ...(seconds ? { timeout: seconds } : {}) }];
  }
  // Core parts the session waits for at an event whose main hook is async: the done check at Stop can send a turn back.
  for (const [event, parts] of Object.entries(config.hooks.foreground ?? {})) {
    check(event, parts, "foreground parts");
    if (parts.length) {
      const seconds = config.hooks.events?.[event]?.timeout_seconds ?? timeout;
      planned[event] = [...(planned[event] ?? []), { type: "command", command: `${base} --foreground ${SIEVE_MARK}`, ...(seconds ? { timeout: seconds } : {}) }];
    }
  }
  return planned;
}

/** Marks a skill file as Sieve's copy; without it, the file is the owner's and Sieve leaves it alone. */
export const SKILL_MARK = "<!-- sieve-core:";
const CORE_SKILLS = join(CORE_CONFIG, "skills");

/**
 * The skills Sieve ships (config/skills/<name>/SKILL.md; the first is keep-docs-current, owner 2026-11-22), copied
 * into the project's .claude/skills, where Claude Code finds them. A copy still carrying Sieve's mark is kept up to
 * date; one without it is the owner's own. A skill the repo doesn't allow isn't installed.
 */
export function installCoreSkills(project: string, config: Config): { written: string[] } {
  const written: string[] = [];
  const names = existsSync(CORE_SKILLS) ? readdirSync(CORE_SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : [];
  const on = config.settings.skills?.enabled !== false;
  for (const name of names.sort()) {
    if (on && !skillAllowed(config, name)) continue;
    const source = join(CORE_SKILLS, name, "SKILL.md");
    if (!existsSync(source)) continue;
    const text = readFileSync(source, "utf8").replace(/\r\n/g, "\n");
    const file = join(project, ".claude", "skills", name, "SKILL.md");
    if (existsSync(file)) {
      const there = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      if (!there.includes(SKILL_MARK) || there === text) continue;
    }
    mkdirSync(join(project, ".claude", "skills", name), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, file);
    written.push(name);
  }
  return { written };
}

export function installHooks(project: string, config: Config): InstallResult {
  const planned = plannedHooks(config);
  const file = join(project, ".claude", "settings.json");
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  let settings: Settings = {};
  if (before !== null) {
    try {
      settings = JSON.parse(before) as Settings;
    } catch (error) {
      throw new Error(`${file} is not valid JSON, so Sieve left it alone: ${(error as Error).message}`);
    }
  }
  const hooks: Record<string, HookGroup[]> = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const kept = (groups ?? [])
      .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((entry) => !isSieve(entry)) }))
      .filter((group) => group.hooks.length);
    if (kept.length) hooks[event] = kept;
  }
  for (const [event, entries] of Object.entries(planned)) hooks[event] = [...(hooks[event] ?? []), { hooks: entries }];
  const after = { ...settings, hooks } as Settings;
  if (!Object.keys(hooks).length) delete after.hooks;
  const text = `${JSON.stringify(after, null, 2)}\n`;
  // Compared as data, not text: line ends (git on Windows checks out CRLF) and indentation are left as they are.
  const changed = before === null || JSON.stringify(settings) !== JSON.stringify(after);
  if (changed) {
    mkdirSync(join(project, ".claude"), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, file);
  }
  return { file, changed, events: Object.keys(planned) };
}

/**
 * Skills (owner approved, 2026-11-21). The Skills bucket lists every skill Claude Code can load for the project, the
 * way its docs say it finds them (https://code.claude.com/docs/en/skills.md, "Choose where skills load", "How a skill
 * gets its command name"): the user's ~/.claude/skills/<name>/SKILL.md, the project's .claude/skills (and those of
 * its parent folders up to the repository's root), legacy .claude/commands/**.md files in both, and the skills and
 * commands of each enabled plugin, named plugin:skill. It is rebuilt only when one of those files changes, each change
 * kept in skills-history.jsonl, like the Rules bucket (rules.ts).
 *
 * Which skills may run is the owner's, per repo: settings `skills.mode` ("all_except" or "only") and `skills.list`,
 * the user layer setting the default and a repo's layer changing it. What happened is measured per skill in the state
 * folder's skills.jsonl: suggested, used, ignored (suggested and not used in that turn) and stopped, and one line per
 * turn, so the owner's corrections and Sieve's problems can be set beside turns with and without a skill (a link, not
 * proof).
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { layers, loadConfig, type Config } from "./config.js";
import { loadBucket } from "./reading.js";
import { load, save, stateRoot } from "./state.js";

export interface Skill {
  /** The name the Skill tool and a typed /name use. */
  name: string;
  /** Other names it may be called by (its folder's name when the frontmatter names it differently). */
  aliases: string[];
  description: string;
  source: "user" | "project" | "command" | "plugin";
  plugin: string | null;
  file: string;
  /** Claude may run it itself (not `disable-model-invocation: true`). */
  model_invocable: boolean;
  /** The owner may type it (not `user-invocable: false`). */
  user_invocable: boolean;
}

export interface SkillsBucket {
  fingerprint: string;
  skills: Skill[];
}

export interface SkillsSettings {
  enabled: boolean;
  mode: "all_except" | "only";
  list: string[];
  suggest: boolean;
}

const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 12);

export function skillSettings(config: Config): SkillsSettings {
  const s = (config.settings as { skills?: Partial<SkillsSettings> }).skills ?? {};
  return { enabled: s.enabled !== false, mode: s.mode === "only" ? "only" : "all_except", list: Array.isArray(s.list) ? s.list : [], suggest: s.suggest !== false };
}

// ------------------------------------------------------------------------------------------------ reading skills

/** A SKILL.md's frontmatter as text values: key: value, quoted values, and folded (>) or literal (|) blocks. */
export function parseFrontmatter(text: string): Record<string, string> {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return {};
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return {};
  const out: Record<string, string> = {};
  let key: string | null = null;
  let block: ">" | "|" | "plain" | null = null;
  let parts: string[] = [];
  const flush = () => {
    if (key !== null && block) out[key] = (block === "|" ? parts.join("\n") : parts.join(" ")).trim();
    key = null;
    block = null;
    parts = [];
  };
  for (const line of lines.slice(1, end)) {
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (field && !/^\s/.test(line)) {
      flush();
      key = field[1]!;
      const value = field[2]!.trim();
      if (/^[>|][-+]?$/.test(value)) {
        block = value[0] as ">" | "|";
      } else {
        out[key] = value.replace(/^(["'])([\s\S]*)\1$/, "$2");
        block = "plain";
        parts = [out[key]!];
      }
      continue;
    }
    if (key !== null && /^\s+\S/.test(line)) parts.push(line.trim());
  }
  flush();
  return out;
}

/** The text after the frontmatter: its first paragraph describes a skill that has no description. */
function firstParagraph(text: string): string {
  const body = text.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "");
  for (const para of body.split(/\n\s*\n/)) {
    const plain = para.trim();
    if (plain && !plain.startsWith("#")) return plain.replace(/\s+/g, " ");
  }
  return "";
}

function skillFrom(file: string, text: string, folderName: string, source: Skill["source"], plugin: string | null): Skill {
  const fm = parseFrontmatter(text);
  const own = fm.name || folderName;
  const prefix = plugin ? `${plugin}:` : "";
  const name = `${prefix}${own}`;
  const aliases = own !== folderName ? [`${prefix}${folderName}`] : [];
  const description = [fm.description || firstParagraph(text), fm.when_to_use].filter(Boolean).join(" ");
  return {
    name,
    aliases,
    description,
    source,
    plugin,
    file,
    model_invocable: fm["disable-model-invocation"] !== "true",
    user_invocable: fm["user-invocable"] !== "false",
  };
}

function dirs(path: string): string[] {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** <skills>/<name>/SKILL.md, each skill's file and text. */
function skillsIn(folder: string): { file: string; text: string; name: string }[] {
  const out: { file: string; text: string; name: string }[] = [];
  for (const name of dirs(folder)) {
    const file = join(folder, name, "SKILL.md");
    const text = read(file);
    if (text !== null) out.push({ file, text, name });
  }
  return out;
}

/** <commands>/**.md, named by path with ":" between folders (skills.md, "How a skill gets its command name"). */
function commandsIn(folder: string): { file: string; text: string; name: string }[] {
  const out: { file: string; text: string; name: string }[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile() && e.name.endsWith(".md")) {
        const text = read(path);
        if (text !== null) out.push({ file: path, text, name: relative(folder, path).replace(/\.md$/, "").split(sep).join(":") });
      }
    }
  };
  walk(folder);
  return out;
}

/** The project and its parent folders up to the repository's root (the first with .git), nearest last. */
function repoFolders(project: string): string[] {
  const out: string[] = [];
  for (let dir = resolve(project); ; dir = dirname(dir)) {
    out.unshift(dir);
    if (existsSync(join(dir, ".git")) || dir === dirname(dir)) break;
  }
  // No repository above: only the project's own folder.
  return existsSync(join(out[0]!, ".git")) ? out : [resolve(project)];
}

type JsonObject = Record<string, unknown>;
const object = (v: unknown): JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : {});
const parse = (text: string | null): JsonObject => {
  try {
    return object(text === null ? {} : JSON.parse(text));
  } catch {
    return {};
  }
};

/** The plugins enabled for the project, each with where it is installed and its name. */
function enabledPlugins(project: string, home: string): { key: string; name: string; path: string }[] {
  const enabled: Record<string, boolean> = {};
  // Later settings win: the user's, then each project folder's shared and local settings.
  const files = [join(home, ".claude", "settings.json"), ...repoFolders(project).flatMap((d) => [join(d, ".claude", "settings.json"), join(d, ".claude", "settings.local.json")])];
  for (const file of files) {
    for (const [key, on] of Object.entries(object(parse(read(file)).enabledPlugins))) if (typeof on === "boolean") enabled[key] = on;
  }
  const installed = object(parse(read(join(home, ".claude", "plugins", "installed_plugins.json"))).plugins);
  const here = repoFolders(project).map((d) => resolve(d).toLowerCase());
  const out: { key: string; name: string; path: string }[] = [];
  for (const [key, entries] of Object.entries(installed)) {
    if (enabled[key] !== true) continue;
    const list = Array.isArray(entries) ? entries.map(object) : [];
    const entry =
      list.find((e) => e.scope !== "user" && typeof e.projectPath === "string" && here.includes(resolve(e.projectPath).toLowerCase())) ??
      list.find((e) => e.scope === "user");
    if (!entry || typeof entry.installPath !== "string") continue;
    const manifest = parse(read(join(entry.installPath, ".claude-plugin", "plugin.json")));
    out.push({ key, name: typeof manifest.name === "string" && manifest.name ? manifest.name : key.split("@")[0]!, path: entry.installPath });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

interface Found {
  file: string;
  text: string;
  skill: Skill;
}

function found(project: string, home: string): Found[] {
  const out: Found[] = [];
  const add = (list: { file: string; text: string; name: string }[], source: Skill["source"], plugin: string | null) => {
    for (const f of list) out.push({ file: f.file, text: f.text, skill: skillFrom(f.file, f.text, f.name, source, plugin) });
  };
  add(skillsIn(join(home, ".claude", "skills")), "user", null);
  add(commandsIn(join(home, ".claude", "commands")), "command", null);
  for (const dir of repoFolders(project)) {
    add(skillsIn(join(dir, ".claude", "skills")), "project", null);
    add(commandsIn(join(dir, ".claude", "commands")), "command", null);
  }
  for (const p of enabledPlugins(project, home)) {
    add(skillsIn(join(p.path, "skills")), "plugin", p.name);
    add(commandsIn(join(p.path, "commands")), "plugin", p.name);
  }
  // A name defined twice: personal over project, and a skill over a command (skills.md, "Resolve skills that share a name").
  const rank: Record<Skill["source"], number> = { user: 0, project: 1, plugin: 2, command: 3 };
  const byName = new Map<string, Found>();
  for (const f of out) {
    const before = byName.get(f.skill.name);
    if (!before || rank[f.skill.source] < rank[before.skill.source]) byName.set(f.skill.name, f);
  }
  return [...byName.values()].sort((a, b) => a.skill.name.localeCompare(b.skill.name));
}

/** Every skill Claude Code can load for the project. */
export function findSkills(project: string, home: string): Skill[] {
  return found(project, home).map((f) => f.skill);
}

const bucketFile = (stateDir: string) => join(stateDir, "buckets", "skills.json");

/** The Skills bucket as last saved. */
export function loadSkills(stateDir: string): Skill[] {
  return load<SkillsBucket>(bucketFile(stateDir), { fingerprint: "", skills: [] }).skills ?? [];
}

/** Rebuilds the Skills bucket when a skill's file (or which plugins are enabled) has changed. */
export function refreshSkills(project: string, home: string, stateDir: string, now: string): { changed: boolean; added: string[]; removed: string[]; skills: Skill[] } {
  const all = found(project, home);
  const fingerprint = hash(all.map((f) => `${f.skill.source}\n${f.skill.name}\n${f.file}\n${f.text}`).join("\n\u0000"));
  const old = load<SkillsBucket | null>(bucketFile(stateDir), null);
  if (old?.fingerprint === fingerprint) return { changed: false, added: [], removed: [], skills: old.skills };
  const skills = all.map((f) => f.skill);
  const before = new Set((old?.skills ?? []).map((s) => s.name));
  const names = new Set(skills.map((s) => s.name));
  const added = skills.filter((s) => !before.has(s.name)).map((s) => s.name);
  const removed = [...before].filter((n) => !names.has(n));
  save(bucketFile(stateDir), { fingerprint, skills } satisfies SkillsBucket);
  appendFileSync(join(stateDir, "buckets", "skills-history.jsonl"), `${JSON.stringify({ at: now, added, removed, skills: skills.map((s) => ({ name: s.name, file: s.file })) })}\n`);
  return { changed: true, added, removed, skills };
}

// ------------------------------------------------------------------------------------------------ which may run

/** The names a skill goes by, for matching the setting's list: its own, its aliases. */
function names(name: string, skills: Skill[]): string[] {
  const known = skills.find((s) => s.name === name || s.aliases.includes(name));
  return known ? [known.name, ...known.aliases] : [name];
}

/** Whether the skill may run in this repo (settings skills.mode and skills.list, merged over the layers). */
export function skillAllowed(config: Config, name: string, skills: Skill[] = []): boolean {
  const s = skillSettings(config);
  const listed = names(name, skills).some((n) => s.list.includes(n));
  return s.mode === "only" ? listed : !listed;
}

/** The repo's skills setting after switching one skill on or off, keeping the mode. */
export function skillSwitch(config: Config, name: string, allowed: boolean, skills: Skill[] = []): { mode: SkillsSettings["mode"]; list: string[] } {
  const s = skillSettings(config);
  const own = names(name, skills);
  const without = s.list.filter((n) => !own.includes(n));
  const listed = s.mode === "only" ? allowed : !allowed;
  return { mode: s.mode, list: listed ? [...without, name] : without };
}

/**
 * Writes the switch into the repo's layer (settings.json, skills), then checks every layer with `check`; a result
 * with any problem is put back as it was, and the problems are returned. (The check is passed in: check.ts reaches the
 * hook through the installer, and the hook reaches this file.)
 */
export function writeSkillSwitch(
  project: string,
  env: NodeJS.ProcessEnv,
  name: string,
  allowed: boolean,
  check: (project: string, env: NodeJS.ProcessEnv) => { problems: string[] },
): { problems: string[]; file: string } {
  const dir = layers(project, env).find((l) => l.name === "repo")!.dir;
  const file = join(dir, "settings.json");
  const before = read(file);
  const current = parse(before);
  let next: { mode: string; list: string[] };
  try {
    const config = loadConfig(project, env);
    next = skillSwitch(config, name, allowed, loadSkills(stateRoot(project, config.settings.state_dir, env)));
  } catch (error) {
    return { problems: [(error as Error).message], file };
  }
  const content = { ...current, skills: { ...object(current.skills), ...next } };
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

/** The skill a typed message runs: "/name args" at its very start. Claude Code's own commands are told apart by the caller. */
export function skillOfPrompt(prompt: string): { name: string; args: string } | null {
  const m = /^\s*\/([A-Za-z0-9][\w.:-]*)(?:\s+([\s\S]*))?$/.exec(prompt);
  return m ? { name: m[1]!, args: (m[2] ?? "").trim() } : null;
}

/**
 * The judge's answer's skills ("skills: a, b" or "skills: none"), on its own line or after the decision on the same
 * line (measured: Sonnet 5.5 answered "other skills: none"), keeping only the names it was offered.
 */
export function parseSkills(text: string, offered: string[]): string[] {
  const line = /\bskills?\s*:\s*(.*)$/im.exec(text);
  if (!line) return [];
  const out: string[] = [];
  for (const word of line[1]!.split(/[,\s]+/)) {
    const name = word.replace(/^[`'"*/]+|[`'"*.,;]+$/g, "");
    if (offered.includes(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ measuring

export type SkillEvent = "suggested" | "used" | "stopped" | "ignored" | "turn";

interface SessionSkills {
  /** When the current turn started (the owner's message), or null between turns. */
  turn: string | null;
  suggested: string[];
  used: string[];
  stopped: string[];
  /** Every skill used in the session so far (for rules that require one). */
  session_used: string[];
}

const EMPTY_SESSION: SessionSkills = { turn: null, suggested: [], used: [], stopped: [], session_used: [] };
const sessionFile = (folder: string) => join(folder, "skills.json");
const sessionOf = (folder: string) => folder.split(/[\\/]/).pop() ?? "";

function log(root: string, line: Record<string, unknown>): void {
  mkdirSync(root, { recursive: true });
  appendFileSync(join(root, "skills.jsonl"), `${JSON.stringify(line)}\n`);
}

/** The skills used so far in the session. */
export function usedSkills(folder: string): string[] {
  return load<SessionSkills>(sessionFile(folder), structuredClone(EMPTY_SESSION)).session_used ?? [];
}

/** The owner's message starts a turn (closing one Stop never closed, as when a turn is interrupted). */
export function startTurn(root: string, folder: string, now: string): void {
  const s = load<SessionSkills>(sessionFile(folder), structuredClone(EMPTY_SESSION));
  if (s.turn) endTurn(root, folder, now);
  const after = load<SessionSkills>(sessionFile(folder), structuredClone(EMPTY_SESSION));
  save(sessionFile(folder), { ...after, turn: now, suggested: [], used: [], stopped: [] });
}

/** One thing that happened to a skill, in the session's current turn. */
export function recordSkill(root: string, folder: string, event: Exclude<SkillEvent, "turn" | "ignored">, skill: string, now: string, by: "agent" | "owner" | "judge", agent?: string): void {
  const s = load<SessionSkills>(sessionFile(folder), structuredClone(EMPTY_SESSION));
  const list = s[event];
  if (!list.includes(skill)) list.push(skill);
  if (event === "used" && !s.session_used.includes(skill)) s.session_used.push(skill);
  save(sessionFile(folder), s);
  log(root, { at: now, session: sessionOf(folder), turn: s.turn, event, skill, by, ...(agent ? { agent } : {}) });
}

/** Stop ends the turn: a suggested skill that wasn't used was ignored; one line sums the turn up. */
export function endTurn(root: string, folder: string, now: string): void {
  const s = load<SessionSkills>(sessionFile(folder), structuredClone(EMPTY_SESSION));
  if (!s.turn) return;
  const session = sessionOf(folder);
  const usedNames = (skill: string) => s.used.some((u) => u === skill);
  for (const skill of s.suggested.filter((n) => !usedNames(n))) log(root, { at: now, session, turn: s.turn, event: "ignored", skill, by: "agent" });
  log(root, { at: now, session, turn: s.turn, event: "turn", suggested: s.suggested, used: s.used, stopped: s.stopped });
  save(sessionFile(folder), { ...s, turn: null, suggested: [], used: [], stopped: [] });
}

export interface SkillCounts {
  suggested: number;
  used: number;
  ignored: number;
  stopped: number;
  /** Turns the skill was used in, and the problems and corrections linked to them; the same for every other turn. */
  turns_used: number;
  problems_when_used: number;
  turns_not: number;
  problems_when_not: number;
}

export interface SkillStats {
  skills: Record<string, SkillCounts>;
  turns: { all: number; with_skill: number; problems_with_skill: number; without_skill: number; problems_without_skill: number; problems_unplaced: number };
  note: string;
}

const NOTE =
  "Problems and corrections are linked to the turn they belong to: an owner's correction to the turn before the message it came in (what it corrects), " +
  "anything else to the turn it was filed in. A link, not proof: a skill used in a turn with a problem didn't necessarily cause it.";

function events(root: string): Record<string, unknown>[] {
  const text = read(join(root, "skills.jsonl"));
  if (!text) return [];
  const out: Record<string, unknown>[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // a line still being written: left out
    }
  }
  return out;
}

/** Per skill and for the repo (its state folder): suggested, used, ignored, stopped, and problems beside turns. */
export function skillStats(root: string): SkillStats {
  const all = events(root);
  const skills: Record<string, SkillCounts> = {};
  const counts = (name: string) =>
    (skills[name] ??= { suggested: 0, used: 0, ignored: 0, stopped: 0, turns_used: 0, problems_when_used: 0, turns_not: 0, problems_when_not: 0 });
  for (const e of all) {
    if (e.event === "turn" || typeof e.skill !== "string") continue;
    const c = counts(e.skill);
    if (e.event === "suggested" || e.event === "used" || e.event === "ignored" || e.event === "stopped") c[e.event] += 1;
  }

  // Turns, by session in the order they started.
  const turns = all
    .filter((e) => e.event === "turn" && typeof e.turn === "string")
    .map((e) => ({ session: String(e.session ?? ""), start: String(e.turn), used: Array.isArray(e.used) ? (e.used as string[]) : [], problems: 0 }));
  const bySession = new Map<string, typeof turns>();
  for (const t of turns) (bySession.get(t.session) ?? bySession.set(t.session, []).get(t.session)!).push(t);
  for (const list of bySession.values()) list.sort((a, b) => a.start.localeCompare(b.start));

  let unplaced = 0;
  for (const item of loadBucket(root, "problems_corrections")) {
    const list = bySession.get(item.source?.session ?? "") ?? [];
    let at = -1;
    for (let i = 0; i < list.length; i++) if (list[i]!.start <= (item.source?.at ?? "")) at = i;
    if (item.source?.role === "owner") at -= 1; // the owner's message corrects what came before it
    if (at < 0) unplaced += 1;
    else list[at]!.problems += 1;
  }

  const withSkill = turns.filter((t) => t.used.length);
  const without = turns.filter((t) => !t.used.length);
  const sum = (list: typeof turns) => list.reduce((n, t) => n + t.problems, 0);
  for (const name of Object.keys(skills)) {
    const used = turns.filter((t) => t.used.includes(name));
    const not = turns.filter((t) => !t.used.includes(name));
    Object.assign(skills[name]!, { turns_used: used.length, problems_when_used: sum(used), turns_not: not.length, problems_when_not: sum(not) });
  }
  return {
    skills,
    turns: { all: turns.length, with_skill: withSkill.length, problems_with_skill: sum(withSkill), without_skill: without.length, problems_without_skill: sum(without), problems_unplaced: unplaced },
    note: NOTE,
  };
}

// ------------------------------------------------------------------------------------------------ Claude Code's own switch

/**
 * `sieve install`: a skill this repo doesn't allow is set to "off" in the project's .claude/settings.json
 * `skillOverrides`, which hides it from Claude and the / menu and refuses it by name
 * (https://code.claude.com/docs/en/skills.md, "Override skill visibility from settings"). Plugin skills are not
 * affected by skillOverrides (same section), so they are only reported: Sieve's hooks are what stops them. What Sieve
 * wrote, and the value it replaced, is kept in the state folder, so an entry is taken back out (and the old value
 * restored) when the skill is allowed again; the owner's own entries are left alone.
 */
export function installSkillOverrides(project: string, config: Config, home: string, root: string): { changed: boolean; off: string[]; plugin: string[]; file: string } {
  const file = join(project, ".claude", "settings.json");
  const record = join(root, "skill-overrides.json");
  const skills = refreshSkills(project, home, root, new Date().toISOString()).skills;
  const on = skillSettings(config).enabled;
  const denied = on ? skills.filter((s) => !skillAllowed(config, s.name, skills)) : [];
  const plugin = denied.filter((s) => s.source === "plugin").map((s) => s.name);
  const off = denied.filter((s) => s.source !== "plugin").map((s) => s.name);
  const before = read(file);
  let settings: JsonObject = {};
  if (before !== null) {
    try {
      settings = object(JSON.parse(before));
    } catch (error) {
      throw new Error(`${file} is not valid JSON, so Sieve left it alone: ${(error as Error).message}`);
    }
  }
  // name -> the value the entry had before Sieve set it to "off" (null: there was none).
  const wrote = load<{ written: Record<string, string | null> }>(record, { written: {} }).written;
  const overrides: JsonObject = { ...object(settings.skillOverrides) };
  for (const [name, previous] of Object.entries(wrote)) {
    if (off.includes(name)) continue;
    // Allowed again: Sieve's "off" comes out, and what was there before comes back. An entry the owner has since
    // changed is theirs.
    if (overrides[name] === "off") {
      if (previous === null) delete overrides[name];
      else overrides[name] = previous;
    }
    delete wrote[name];
  }
  for (const name of off) {
    if (overrides[name] === "off") continue; // already off: Sieve's from before, or the owner's own (left as theirs)
    wrote[name] = typeof overrides[name] === "string" ? (overrides[name] as string) : null;
    overrides[name] = "off";
  }
  const after: JsonObject = { ...settings, skillOverrides: overrides };
  if (!Object.keys(overrides).length) delete after.skillOverrides;
  const changed = JSON.stringify(settings) !== JSON.stringify(after);
  if (changed) {
    mkdirSync(dirname(file), { recursive: true });
    writeAtomic(file, `${JSON.stringify(after, null, 2)}\n`);
  }
  if (Object.keys(wrote).length || existsSync(record)) save(record, { written: wrote });
  return { changed, off, plugin, file };
}

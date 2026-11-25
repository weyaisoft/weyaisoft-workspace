/**
 * Rule checks before tools (part 7 of the buckets and hook moments; owner, 2026-11-20). A rule in rules.json may carry
 * checks: the tools each looks at, the pattern that breaks the rule, what is allowed anyway (a pattern each match is
 * tested against, and paths it doesn't apply to), and whether a match stops the call or warns. Core rules are checked
 * this way; the rules in CLAUDE.md files aren't enforced here (Claude Code loads them, and the Rules bucket lists them).
 * Neither a reason nor a warning ever repeats what matched, as it may be a secret.
 *
 * A check may instead (or as well) name `paths`, the files it applies to, and `requires_skill`: then the rule is kept
 * once that skill has been used in the session (skills, owner approved 2026-11-21; core rule skill_for_pptx, off).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pattern, type Config, type RuleCheck } from "../config.js";
import { loadSkills, skillAllowed, usedSkills, type Skill } from "../skills.js";

export interface Finding {
  rule: string;
  what: string;
  check: RuleCheck;
  /** The changed files that brought the check in, for a check on the work's changes. */
  files: string[];
}

/** What the call would write or run, by tool: the new text of a file, or the command. */
export function texts(tool: string, input: Record<string, unknown>): string[] {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (tool) {
    case "Write":
      return [str(input.content)];
    case "Edit":
      return [str(input.new_string)];
    case "MultiEdit":
      return Array.isArray(input.edits) ? input.edits.map((e) => str((e as Record<string, unknown>)?.new_string)) : [];
    case "NotebookEdit":
      return [str(input.new_source)];
    case "Bash":
    case "PowerShell":
      return [str(input.command)];
    // Not a tool: the agent's (or a sub-agent's) reply, checked at Stop and SubagentStop by the checks naming "Reply".
    case "Reply":
      return [str(input.text)];
    default:
      return [];
  }
}

const target = (input: Record<string, unknown>) => String(input.file_path ?? input.notebook_path ?? "");

/** Whether a skill used in the session is the one a check requires: the same name, or a plugin's skill of that name. */
export function isSkill(used: string, required: string): boolean {
  return used === required || used.endsWith(`:${required}`);
}

/**
 * The changed files a check covers, or null when it doesn't apply: none match `changed`, or one matches
 * `unless_changed`. A check with no `changed` covers nothing in particular ([]).
 */
export function covered(config: Config, check: RuleCheck, files: string[] | null): string[] | null {
  if (!check.changed) return [];
  if (!files) return null;
  const slash = files.map((f) => f.replace(/\\/g, "/"));
  if (check.unless_changed && slash.some((f) => pattern(config, check.unless_changed!).test(f))) return null;
  const hit = slash.filter((f) => pattern(config, check.changed!).test(f));
  return hit.length ? hit : null;
}

const askedFile = (folder: string) => join(folder, "asked.json");

/**
 * UserPromptSubmit: which `unless_asked` patterns of the enabled checks the owner's message (their own words) matches,
 * kept in the session's folder until the next message, so a check the owner asked to set aside stays aside for the
 * whole turn and only that turn. Only the names are kept, never the message.
 */
export function onPrompt(config: Config, folder: string, ownerText: string): void {
  const names = new Set((config.rules.rules ?? []).filter((r) => r.enabled !== false).flatMap((r) => (r.checks ?? []).map((c) => c.unless_asked ?? "")));
  names.delete("");
  const asked = ownerText ? [...names].filter((n) => pattern(config, n).test(ownerText)) : [];
  if (!names.size && !existsSync(askedFile(folder))) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(askedFile(folder), JSON.stringify({ asked }));
}

/** The `unless_asked` patterns the owner's latest message matched (none before any message). */
export function askedIn(folder: string): string[] {
  try {
    const asked = (JSON.parse(readFileSync(askedFile(folder), "utf8")) as { asked?: unknown }).asked;
    return Array.isArray(asked) ? asked.filter((a): a is string => typeof a === "string") : [];
  } catch {
    return [];
  }
}

function breaks(config: Config, check: RuleCheck, tool: string, input: Record<string, unknown>, used: string[], work: () => string[] | null, asked: string[]): string[] | null {
  if (!check.tools.includes(tool)) return null;
  if (check.unless_asked && asked.includes(check.unless_asked)) return null;
  if (check.except_paths && target(input) && pattern(config, check.except_paths).test(target(input))) return null;
  if (check.paths && !(target(input) && pattern(config, check.paths).test(target(input)))) return null;
  if (check.requires_skill && used.some((u) => isSkill(u, check.requires_skill!))) return null;
  if (!check.pattern) return check.paths ? covered(config, check, check.changed ? work() : null) : null;
  const found = pattern(config, check.pattern);
  const every = new RegExp(found.source, found.flags.includes("g") ? found.flags : `${found.flags}g`);
  const allowed = check.allow ? pattern(config, check.allow) : null;
  for (const text of texts(tool, input)) {
    for (const match of text.matchAll(every)) {
      // Only after the command matched is git asked what the work changed.
      if (!allowed || !allowed.test(match[0])) return covered(config, check, check.changed ? work() : null);
    }
  }
  return null;
}

/**
 * Every check this call breaks; `used` is the skills used so far in the session (for checks that require one), `cwd`
 * the session's folder (a command's own cd is followed to find its git repo, for checks on the changed files).
 */
export function findings(config: Config, tool: string, input: Record<string, unknown>, used: string[] = [], cwd = process.cwd(), asked: string[] = []): Finding[] {
  const out: Finding[] = [];
  let work: string[] | null | undefined;
  const changes = () => (work === undefined ? (work = branchChanges(commandDir(texts(tool, input)[0] ?? "", cwd))) : work);
  for (const rule of (config.rules.rules ?? []).filter((r) => r.enabled !== false)) {
    for (const check of rule.checks ?? []) {
      const files = breaks(config, check, tool, input, used, changes, asked);
      if (files) out.push({ rule: rule.id, what: rule.what, check, files });
    }
  }
  return out;
}

/**
 * The folder a command runs in: the last cd, Set-Location, pushd or Push-Location in it, or its git -C, taken from
 * `cwd`. Git Bash's /d/... paths are read as drive paths on Windows.
 */
export function commandDir(command: string, cwd: string): string {
  const arg = String.raw`("[^"]*"|'[^']*'|[^\s;&|()]+)`;
  const moves = new RegExp(String.raw`(?:^|[;&|(\n]\s*)(?:cd|Set-Location|sl|pushd|Push-Location)\s+(?:-(?:Literal)?Path\s+)?${arg}|\bgit\s+-C\s+${arg}`, "gi");
  let dir = cwd;
  for (const m of command.matchAll(moves)) {
    let to = (m[1] ?? m[2] ?? "").replace(/^["']|["']$/g, "");
    if (process.platform === "win32") to = to.replace(/^\/([a-z])(?=\/|$)/i, (_, d: string) => `${d.toUpperCase()}:`);
    if (to && to !== "-") dir = resolve(dir, to);
  }
  return dir;
}

/**
 * The command with what it only quotes blanked out: heredoc and here-string bodies and quoted strings become spaces
 * of the same length, so a match found in it is in the command's own words, at the same place as in the command.
 * Found live, 2026-11-23: a commitment's quoted text naming "gh pr merge" was stopped as a merge. A quoted string may
 * span lines, as in the shell (found live, 2026-11-24: a multi-line `node -e "..."` was read inside); new lines in it
 * stay, so a match's line is the same.
 */
export function maskQuoted(command: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return command
    .replace(/(<<-?\s*(['"]?)(\w+)\2[^\n]*\n)([\s\S]*?)(\n[ \t]*\3[ \t]*(?:\n|$))/g, (_m, head: string, _q, _tag, body: string, end: string) => head + blank(body) + end)
    .replace(/(@(['"])\r?\n)([\s\S]*?)(\r?\n\2@)/g, (_m, head: string, _q, body: string, end: string) => head + blank(body) + end)
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (m) => `${m[0]}${blank(m.slice(1, -1))}${m[m.length - 1]}`);
}

/**
 * Where a pattern matches in a command's own words (not in quotes or a heredoc), and the folder the command is in at
 * that point (its cds before it, not after: found live, 2026-11-23, a commit in a worktree followed by a cd back went
 * unrecorded). Null when it doesn't match.
 */
export function commandMatch(command: string, re: RegExp, cwd: string): { index: number; dir: string } | null {
  const m = new RegExp(re.source, re.flags.replace("g", "")).exec(maskQuoted(command));
  return m ? { index: m.index, dir: commandDir(command.slice(0, m.index), cwd) } : null;
}

/**
 * What a git repo's work has changed: every file that differs from its default branch (origin's HEAD, main or master,
 * else the branch's upstream), committed or not, and new files git doesn't ignore; paths from the repo's top. Null
 * outside a git repo.
 */
export function branchChanges(dir: string): string[] | null {
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  try {
    git("rev-parse", "--show-toplevel");
  } catch {
    return null;
  }
  let base = "HEAD";
  for (const ref of ["origin/HEAD", "origin/main", "origin/master", "@{upstream}"]) {
    try {
      base = git("merge-base", "HEAD", ref).trim();
      break;
    } catch {
      // not there: the next one
    }
  }
  const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);
  try {
    const top = git("rev-parse", "--show-toplevel").trim();
    const tracked = lines(execFileSync("git", ["-C", top, "diff", "--name-only", base], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
    const fresh = lines(execFileSync("git", ["-C", top, "ls-files", "--others", "--exclude-standard"], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
    return [...new Set([...tracked, ...fresh])];
  } catch {
    return null;
  }
}

/** The changed files a finding is about, said whole. */
export function changedFiles(files: string[]): string {
  return files.length ? ` Changed: ${files.join(", ")}.` : "";
}

/** What a check's required skill still needs: to be used, or first to be allowed in this repo. */
export function needsSkill(config: Config, check: RuleCheck, skills: Skill[]): string {
  const name = check.requires_skill;
  if (!name) return "";
  const allowed = skillAllowed(config, name, skills) || skills.some((s) => isSkill(s.name, name) && skillAllowed(config, s.name, skills));
  return allowed
    ? ` It needs the ${name} skill, which hasn't been used in this session yet.`
    : ` It needs the ${name} skill, which isn't allowed in this repo: ask the owner to allow it or to switch this rule off.`;
}

/**
 * PreToolUse: the reason to stop this call, and the warnings to give. `state` is the session's folder (the skills it
 * used) and the state root (the Skills bucket), for checks that require a skill.
 */
export function onTool(
  config: Config,
  tool: string,
  input: Record<string, unknown>,
  state?: { folder: string; root: string; cwd?: string },
): { stop: string | null; warn: string | null } {
  const found = findings(config, tool, input, state ? usedSkills(state.folder) : [], state?.cwd, state ? askedIn(state.folder) : []);
  const skills = state && found.some((f) => f.check.requires_skill) ? loadSkills(state.root) : [];
  const say = (f: Finding) => `${f.rule}: ${f.check.what ?? "the call matches what this rule forbids"}${changedFiles(f.files)}${needsSkill(config, f.check, skills)} (the rule: ${f.what})`;
  const stops = found.filter((f) => f.check.action === "stop");
  const warns = found.filter((f) => f.check.action !== "stop");
  return {
    stop: stops.length
      ? `Sieve stopped this call: it breaks a core rule.\n${stops.map(say).join("\n")}\nDo it another way that keeps to the rule; if the rule is wrong here, ask the owner.`
      : null,
    warn: warns.length ? `Sieve: this call may break a rule.\n${warns.map(say).join("\n")}` : null,
  };
}

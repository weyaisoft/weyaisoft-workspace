/**
 * Skills in the hook (owner approved, 2026-11-21). Before the owner's message is read: the Skills bucket is refreshed
 * when a skill's file changed, a typed /name for a skill this repo doesn't allow is blocked (Claude Code: "If the hook
 * blocks the prompt, the command doesn't run", https://code.claude.com/docs/en/hooks.md, "UserPromptSubmit"), and a
 * turn starts. The judge, in its one call, names allowed skills that fit (judge.ts); skill_suggest tells the agent to
 * use them. Before a tool: a Skill call for a skill that isn't allowed is stopped (its input is {"skill": name,
 * "args"?: text}, checked in real transcripts). After it ran: its use is recorded. At Stop: the turn is summed up.
 */
import type { Config } from "../config.js";
import { endTurn, loadSkills, recordSkill, refreshSkills, skillAllowed, skillOfPrompt, skillSettings, startTurn, type Skill } from "../skills.js";

/** What the judge is offered: the allowed skills Claude may run itself, with what each is for. */
export function offer(config: Config, skills: Skill[]): { name: string; description: string }[] {
  const s = skillSettings(config);
  if (!s.enabled || !s.suggest) return [];
  return skills.filter((k) => k.model_invocable && skillAllowed(config, k.name, skills)).map((k) => ({ name: k.name, description: k.description }));
}

const notAllowed = (name: string) =>
  `The skill "${name}" is not allowed in this repo (the owner's skills setting: sieve skills, or the app's Skills page). ` +
  "Do the work without it, or ask the owner to allow it.";

/** UserPromptSubmit, first of the parts that read the message: the reason to block it, or null. Starts the turn. */
export function onPrompt(
  config: Config,
  project: string,
  home: string,
  root: string,
  folder: string,
  prompt: string,
  now: string,
): { block: string | null; skills: Skill[] } {
  if (!skillSettings(config).enabled) return { block: null, skills: [] };
  const skills = refreshSkills(project, home, root, now).skills;
  const typed = skillOfPrompt(prompt);
  // Blocked by name: a skill Sieve found that isn't allowed, or a name the owner listed as off (a skill Sieve has no
  // file for, as account-synced and built-in ones). Claude Code's own commands (/compact, /model...) are left alone
  // unless the owner listed one.
  const known = typed ? skills.find((s) => s.name === typed.name || s.aliases.includes(typed.name)) : undefined;
  const settings = skillSettings(config);
  const listedOff = typed !== null && settings.mode === "all_except" && settings.list.includes(typed.name);
  if (typed && ((known && !skillAllowed(config, typed.name, skills)) || listedOff)) {
    const name = known?.name ?? typed.name;
    recordSkill(root, folder, "stopped", name, now, "owner");
    return {
      block: `Sieve: the skill /${name} is not allowed in this repo, so it didn't run. Allow it with: sieve skills on ${name} (or the app's Skills page).`,
      skills,
    };
  }
  startTurn(root, folder, now);
  // The owner typing an allowed skill runs it: a use in this turn.
  if (typed && known) recordSkill(root, folder, "used", known.name, now, "owner");
  return { block: null, skills };
}

/** After the judge: the skills it named, recorded, and what the agent is told. */
export function onSuggested(config: Config, root: string, folder: string, suggested: string[], now: string): string {
  if (!skillSettings(config).enabled || !suggested.length) return "";
  const skills = loadSkills(root);
  const allowed = suggested.filter((n) => skillAllowed(config, n, skills));
  for (const name of allowed) recordSkill(root, folder, "suggested", name, now, "judge");
  if (!allowed.length) return "";
  const list = allowed.map((n) => `"${n}"`).join(", ");
  return `Sieve: the skill${allowed.length > 1 ? "s" : ""} ${list} fit${allowed.length > 1 ? "" : "s"} the owner's message. Use ${allowed.length > 1 ? "them" : "it"} (the Skill tool) for this work unless you have a reason not to; if you don't, say why.`;
}

/** PreToolUse: the reason to stop a Skill call for a skill this repo doesn't allow, or null. */
export function onTool(config: Config, root: string, folder: string, tool: string, input: Record<string, unknown>, now: string, agent?: string): string | null {
  if (tool !== "Skill" || !skillSettings(config).enabled) return null;
  const name = typeof input.skill === "string" ? input.skill.replace(/^\//, "") : "";
  if (!name || skillAllowed(config, name, loadSkills(root))) return null;
  recordSkill(root, folder, "stopped", name, now, "agent", agent);
  return `Sieve stopped this call. ${notAllowed(name)}`;
}

/** PostToolUse: a Skill call that ran is a use. */
export function onAfterTool(config: Config, root: string, folder: string, tool: string, input: Record<string, unknown>, ok: boolean, now: string, agent?: string): void {
  if (tool !== "Skill" || !ok || !skillSettings(config).enabled) return;
  const name = typeof input.skill === "string" ? input.skill.replace(/^\//, "") : "";
  if (name) recordSkill(root, folder, "used", name, now, "agent", agent);
}

/** Stop: the turn ends; a suggested skill left unused was ignored. */
export function onStop(config: Config, root: string, folder: string, now: string): void {
  if (skillSettings(config).enabled) endTurn(root, folder, now);
}

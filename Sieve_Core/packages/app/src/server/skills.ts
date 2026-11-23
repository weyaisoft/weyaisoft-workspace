/**
 * The app's Skills page (owner approved, 2026-11-21): every skill Claude Code can load for the project (read as the
 * hook reads them, without writing Sieve's state), whether this repo allows each, and what happened with each. A
 * switch writes the repo layer's settings.json `skills` through setValue, so it is checked first like every change.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { explainConfig, findSkills, layers, loadConfig, skillAllowed, skillSettings, skillStats, skillSwitch, stateRoot } from "sieve-core";
import type { SkillsResponse, WriteResult } from "./types.js";
import { setValue } from "./write.js";

export function getSkills(project: string, env: NodeJS.ProcessEnv): SkillsResponse {
  const config = loadConfig(project, env);
  const home = env.HOME || env.USERPROFILE || homedir();
  const found = findSkills(project, home);
  const stats = skillStats(stateRoot(project, config.settings.state_dir, env));
  const settings = skillSettings(config);
  const lines = explainConfig(config, "settings");
  const layerOf = (path: string) => lines.find((l) => l.path === path)?.layer ?? "core";
  return {
    ...settings,
    skills: found.map((s) => ({
      name: s.name,
      description: s.description,
      source: s.source,
      plugin: s.plugin,
      model_invocable: s.model_invocable,
      allowed: skillAllowed(config, s.name, found),
      decidedBy: layerOf(settings.list.includes(s.name) ? "settings.skills.list" : "settings.skills.mode"),
      counts: stats.skills[s.name] ?? null,
    })),
    turns: stats.turns,
    note: stats.note,
  };
}

/** Switches one skill on or off for this repo, keeping the rest of the repo layer's skills setting. */
export function setSkillAllowed(project: string, env: NodeJS.ProcessEnv, name: string, allowed: boolean): WriteResult {
  const config = loadConfig(project, env);
  const next = skillSwitch(config, name, allowed, findSkills(project, env.HOME || env.USERPROFILE || homedir()));
  const file = join(layers(project, env).find((l) => l.name === "repo")!.dir, "settings.json");
  let current: Record<string, unknown> = {};
  if (existsSync(file)) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>; // a broken file is the owner's to fix by hand
    if (parsed.skills && typeof parsed.skills === "object" && !Array.isArray(parsed.skills)) current = parsed.skills as Record<string, unknown>;
  }
  return setValue(project, env, "settings.json", "skills", { ...current, ...next });
}

/**
 * The read-back's judge (owner, 2026-11-21): a model reads whether the owner's message confirms a read-back, answers
 * or approves something, only asks, or neither. It runs on the `judge` role in systems.json, through the cliproxy, with
 * its fallbacks; when they all fail, the patterns decide, and every switch is announced (models.ts).
 */
import type { Config } from "./config.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
import { parseSkills } from "./skills.js";

/**
 * "aside" (2026-11-23): the owner sets the proposal aside and asks only for work that changes nothing. "order" (owner,
 * 2026-11-26, #551): a clear, complete order to do work, acted on with no read-back.
 */
export type Decision = "confirm" | "answer" | "question" | "other" | "aside" | "order";
export const DECISIONS: Decision[] = ["confirm", "answer", "question", "other", "aside", "order"];

/**
 * The decision the judge gave: its first word when that is one of the four, else the only one of the four its answer
 * names. An answer naming none, or several, is unusable.
 */
export function parseDecision(text: string): Decision | null {
  // The skills line (judge-skills.md) is read apart; its names are no part of the decision.
  const lower = text.replace(/\bskills?\s*:.*$/gim, " ").toLowerCase();
  const first = lower.replace(/^[^a-z]+/, "").split(/[^a-z]/)[0] ?? "";
  if ((DECISIONS as string[]).includes(first)) return first as Decision;
  const named = DECISIONS.filter((d) => new RegExp(`\\b${d}\\b`).test(lower));
  return named.length === 1 ? named[0]! : null;
}

/** A skill the judge may name (skills, owner approved 2026-11-21): an allowed one, with what it is for. */
export interface Offered {
  name: string;
  description: string;
}

export function judgeInput(before: string, prompt: string, pending: boolean, skills: Offered[] = [], confirmedBefore = false, earlier = ""): string {
  const lines = [
    `A read-back is waiting for the owner's confirmation: ${pending ? "yes" : "no"}.`,
    `The owner already confirmed a read-back earlier in this session: ${confirmedBefore ? "yes" : "no"}.`,
    ...(earlier
      ? ["An earlier reply of the agent's held this read-back, which the owner hasn't answered: since it, they have only asked questions or said things that answer nothing in it:", "<<<", earlier, ">>>"]
      : []),
    "The end of the agent's last reply:",
    "<<<",
    before || "(none)",
    ">>>",
    "The owner's message:",
    "<<<",
    prompt,
    ">>>",
  ];
  if (skills.length) lines.push("The skills the agent may use:", ...skills.map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, " ").trim()}`));
  return lines.join("\n");
}

export interface Judged {
  decision: Decision | null;
  /** The offered skills the judge named as fitting the owner's message. */
  skills: string[];
  result: RoleResult;
}

/**
 * The judge's one call. With skills offered, the same call also names the ones that fit (judge-skills.md): no extra
 * model call; without, its prompt is exactly as before.
 */
export async function judge(
  config: Config,
  before: string,
  prompt: string,
  pending: boolean,
  options: Omit<CallOptions, "system" | "user" | "maxTokens" | "accept">,
  skills: Offered[] = [],
  confirmedBefore = false,
  earlier = "",
): Promise<Judged> {
  const system = skills.length ? `${config.instructions("judge-readback").trimEnd()}\n\n${config.instructions("judge-skills")}` : config.instructions("judge-readback");
  const result = await callRole(config, "judge", {
    ...options,
    system,
    user: judgeInput(before, prompt, pending, skills, confirmedBefore, earlier),
    // Room for models that think before answering; the answer itself is one word (and a skills line when offered).
    accept: (text) => parseDecision(text) !== null,
  });
  const names = skills.map((s) => s.name);
  return { decision: result.text ? parseDecision(result.text) : null, skills: result.text ? parseSkills(result.text, names) : [], result };
}

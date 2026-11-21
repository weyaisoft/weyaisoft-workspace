/**
 * The read-back's judge (owner, 2026-11-21): a model reads whether the owner's message confirms a read-back, answers
 * or approves something, only asks, or neither. It runs on the `judge` role in systems.json, through the cliproxy, with
 * its fallbacks; when they all fail, the patterns decide, and every switch is announced (models.ts).
 */
import type { Config } from "./config.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";

export type Decision = "confirm" | "answer" | "question" | "other";
export const DECISIONS: Decision[] = ["confirm", "answer", "question", "other"];

/**
 * The decision the judge gave: its first word when that is one of the four, else the only one of the four its answer
 * names. An answer naming none, or several, is unusable.
 */
export function parseDecision(text: string): Decision | null {
  const lower = text.toLowerCase();
  const first = lower.replace(/^[^a-z]+/, "").split(/[^a-z]/)[0] ?? "";
  if ((DECISIONS as string[]).includes(first)) return first as Decision;
  const named = DECISIONS.filter((d) => new RegExp(`\\b${d}\\b`).test(lower));
  return named.length === 1 ? named[0]! : null;
}

export function judgeInput(before: string, prompt: string, pending: boolean): string {
  const reply = before.length > 3000 ? `…${before.slice(-3000)}` : before;
  return [
    `A read-back is waiting for the owner's confirmation: ${pending ? "yes" : "no"}.`,
    "The end of the agent's last reply:",
    "<<<",
    reply || "(none)",
    ">>>",
    "The owner's message:",
    "<<<",
    prompt.slice(0, 4000),
    ">>>",
  ].join("\n");
}

export interface Judged {
  decision: Decision | null;
  result: RoleResult;
}

export async function judge(
  config: Config,
  before: string,
  prompt: string,
  pending: boolean,
  options: Omit<CallOptions, "system" | "user" | "maxTokens" | "accept">,
): Promise<Judged> {
  const result = await callRole(config, "judge", {
    ...options,
    system: config.instructions("judge-readback"),
    user: judgeInput(before, prompt, pending),
    // Room for models that think before answering; the answer itself is one word.
    maxTokens: 1024,
    accept: (text) => parseDecision(text) !== null,
  });
  return { decision: result.text ? parseDecision(result.text) : null, result };
}

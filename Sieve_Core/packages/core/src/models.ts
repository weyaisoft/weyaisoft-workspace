/**
 * Calling a model for one of Sieve's jobs (a role in systems.json), through the cliproxy on this machine only, with
 * the key read in memory. The role's model is tried first, then each fallback in order; each try has the role's time
 * limit and none runs past the overall deadline (a hook's own limit). No fallback is silent (owner, 2026-11-21): every
 * switch, and the last resort (the patterns, or skipping the step), comes back as an announcement for the owner and
 * the agent, and the caller records it.
 */
import { hostname } from "node:os";
import type { Config } from "./config.js";
import { readKey, type Choice, type Systems } from "./systems.js";

export type Post = (url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) => Promise<{ status: number; body: unknown } | null>;

export const realPost: Post = async (url, headers, body, timeoutMs) => {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      ...(Number.isFinite(timeoutMs) ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch (error) {
    return (error as Error).name === "TimeoutError" ? { status: 0, body: "timeout" } : null;
  }
};

/**
 * The answer a caller can use: the whole text, or, when it can't use that, what follows the model's own last "final
 * answer" (found live, 2026-11-24: the judge wrote stray lines, then "Correction: ... Final answer:" and a usable
 * answer, and the whole was refused and a slower fallback asked). Null when neither can be used.
 */
export function usableAnswer(text: string, accept?: (text: string) => boolean): string | null {
  if (accept?.(text) ?? true) return text;
  const marks = [...text.matchAll(/(?:^|\n|[.!?][ \t]+)[ \t*_#>-]*final answer[ \t*_]*:?[ \t*_]*/gi)];
  const last = marks.at(-1);
  if (!last) return null;
  const after = text.slice(last.index! + last[0].length).trim();
  return after && accept!(after) ? after : null;
}

export interface CallOptions {
  system: string;
  user: string;
  /** Milliseconds from now after which no further model is tried. */
  deadlineMs: number;
  home: string;
  host?: string;
  post?: Post;
  now?: () => number;
  /** Whether an answer can be used; one that can't counts as a failure and the next fallback is tried. */
  accept?: (text: string) => boolean;
}

export interface Attempt {
  model: string;
  effort: string | null;
  ok: boolean;
  ms: number;
  reason?: string;
}

export interface RoleResult {
  role: string;
  text: string | null;
  used: Choice | null;
  /** "model" when a model answered; otherwise the role's last resort. */
  outcome: "model" | "patterns" | "skip";
  attempts: Attempt[];
  /** Every switch, for the owner and the agent. Empty only when the role's own model answered. */
  announcements: string[];
  /** True when the role has no model chosen: a standing state, announced once per session by the caller. */
  unchosen: boolean;
}

const label = (c: Choice) => `${c.model}${c.effort ? ` at ${c.effort} effort` : ""}`;

/** The cliproxy on this machine and how to open it, or a reason there isn't one. */
export function localProxy(systems: Systems, home: string, host = hostname()): { url: string; headers: Record<string, string> } | string {
  const machine = Object.entries(systems.machines ?? {}).find(([, m]) => m?.hostname?.toLowerCase() === host.toLowerCase())?.[0];
  if (!machine) return `this machine (${host}) is not in systems.json; run sieve setup`;
  const proxy = Object.values(systems.proxies ?? {}).find((p) => p.machine === machine);
  if (!proxy) return `no cliproxy is recorded for ${machine} in systems.json`;
  const key = proxy.key ? readKey(systems, proxy.key, home) : null;
  if (proxy.key && key === null) return `the key for the cliproxy on ${machine} (${proxy.key}) could not be read`;
  return { url: proxy.url.replace(/\/$/, ""), headers: key ? { "x-api-key": key, authorization: `Bearer ${key}` } : {} };
}

function reasonOf(response: { status: number; body: unknown } | null): string {
  if (!response) return "the cliproxy did not answer";
  if (response.status === 0) return "it ran out of time";
  const body = response.body as { error?: { message?: string } | string; message?: string } | null;
  const message = typeof body?.error === "string" ? body.error : (body?.error?.message ?? body?.message);
  return `the cliproxy said ${response.status}${message ? `: ${String(message)}` : ""}`;
}

export async function callRole(config: Config, role: string, options: CallOptions): Promise<RoleResult> {
  const systems = config.systems;
  const spec = systems.roles?.[role];
  const now = options.now ?? Date.now;
  const start = now();
  const post = options.post ?? realPost;
  const result: RoleResult = { role, text: null, used: null, outcome: "skip", attempts: [], announcements: [], unchosen: false };
  const lastResort = spec?.when_all_fail === "patterns" ? "patterns" : "skip";
  const resortText = lastResort === "patterns" ? "using the patterns instead" : "skipping this step";
  result.outcome = lastResort;
  if (!spec) {
    result.announcements.push(`Sieve (${role}): there is no ${role} role in systems.json; ${resortText}.`);
    return result;
  }
  const chain = [spec as Choice, ...(spec.fallbacks ?? [])].filter((c) => c?.model);
  if (!spec.model) {
    result.unchosen = true;
    result.announcements.push(`Sieve (${role}): no model has been chosen for this job yet (sieve setup asks); ${resortText}.`);
    return result;
  }
  const proxy = localProxy(systems, options.home, options.host);
  if (typeof proxy === "string") {
    result.announcements.push(`Sieve (${role}): ${proxy}; ${resortText}.`);
    return result;
  }
  for (let i = 0; i < chain.length; i++) {
    const choice = chain[i]!;
    const left = options.deadlineMs - (now() - start);
    const next = chain[i + 1];
    if (left <= 0) {
      result.announcements.push(`Sieve (${role}): no time left to try ${label(choice)} within the hook's limit; ${resortText}.`);
      return result;
    }
    const limit = spec.timeout_seconds ? Math.min(spec.timeout_seconds * 1000, left) : left;
    const body: Record<string, unknown> = {
      model: choice.model,
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
    };
    if (choice.effort) body.reasoning_effort = choice.effort;
    const began = now();
    const response = await post(`${proxy.url}/v1/chat/completions`, proxy.headers, body, limit);
    const text = (response?.body as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
    const ms = now() - began;
    const answer = response?.status === 200 && typeof text === "string" && text.trim() !== "" ? usableAnswer(text.trim(), options.accept) : null;
    if (answer !== null) {
      result.attempts.push({ model: choice.model!, effort: choice.effort, ok: true, ms });
      result.text = answer;
      result.used = { model: choice.model, effort: choice.effort };
      result.outcome = "model";
      return result;
    }
    const reason =
      response?.status !== 200 ? reasonOf(response) : typeof text === "string" && text.trim() ? `its answer could not be used ("${text.trim()}")` : "it gave an empty answer";
    result.attempts.push({ model: choice.model!, effort: choice.effort, ok: false, ms, reason });
    result.announcements.push(
      next
        ? `Sieve (${role}): ${label(choice)} failed (${reason}); switching to ${label(next)}.`
        : `Sieve (${role}): ${label(choice)} failed (${reason}) and no fallback is left; ${resortText}.`,
    );
  }
  return result;
}

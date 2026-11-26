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
  /**
   * Pictures for the model, after the text (visual-atlas.md §1, core change 1). Refused unless settings models.images
   * is on (§16: no picture goes to a model unless the repo switches it on). None, or an empty list: a text-only call,
   * byte-for-byte as before.
   */
  images?: ImageInput[];
}

/** A PNG for a model call: its bytes, or the bytes in base64, and a label naming it to the model. */
export interface ImageInput {
  label: string;
  png: Uint8Array | string;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The user message for a call: the text as before, or, with pictures, OpenAI-style content parts: the text, naming the
 * pictures in order, then each picture as an image_url part with a PNG data URL (what the cliproxy took when checked,
 * visual-atlas.md §1). Throws on a picture that isn't a PNG.
 */
function userContent(user: string, images: ImageInput[]): { content: unknown; bytes: number } {
  if (!images.length) return { content: user, bytes: 0 };
  let bytes = 0;
  const parts = images.map((image) => {
    const data = typeof image.png === "string" ? Buffer.from(image.png, "base64") : Buffer.from(image.png);
    if (data.length <= PNG_SIGNATURE.length || !data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      throw new Error(`Sieve: the picture "${image.label}" is not a PNG; only PNG pictures are sent to a model.`);
    }
    bytes += data.length;
    return { type: "image_url", image_url: { url: `data:image/png;base64,${data.toString("base64")}` } };
  });
  const named = images.map((image, i) => `${i + 1}. ${image.label}`).join("\n");
  return { content: [{ type: "text", text: `${user}\n\nPictures, in order:\n${named}` }, ...parts], bytes };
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
  /** For a call with pictures: how many and their total bytes (never the bytes themselves). */
  images?: { count: number; bytes: number };
}

/** A call's line for the models record (models.jsonl): what was asked of whom and what happened, never a picture's bytes. */
export function modelsRecord(call: RoleResult): Pick<RoleResult, "role" | "outcome" | "used" | "attempts" | "announcements" | "images"> {
  const { role, outcome, used, attempts, announcements, images } = call;
  return { role, outcome, used, attempts, announcements, ...(images ? { images } : {}) };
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
  const images = options.images ?? [];
  if (images.length && config.settings.models?.images !== true) {
    throw new Error(
      `Sieve (${role}): pictures may not be sent to a model here: settings models.images is off (no picture goes to a model unless the repo switches it on; docs/design/visual-atlas.md §16). No call was made.`,
    );
  }
  const user = userContent(options.user, images);
  const systems = config.systems;
  const spec = systems.roles?.[role];
  const now = options.now ?? Date.now;
  const start = now();
  const post = options.post ?? realPost;
  const result: RoleResult = { role, text: null, used: null, outcome: "skip", attempts: [], announcements: [], unchosen: false };
  if (images.length) result.images = { count: images.length, bytes: user.bytes };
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
        { role: "user", content: user.content },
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

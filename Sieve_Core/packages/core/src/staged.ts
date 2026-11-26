/**
 * Staged delivery (owner, 2026-11-26, r-81f03c01; fault c-e2801ffd; research on #564, E0a-E0b). Claude Code passes on
 * 10,000 characters per hook output field (hooks.json claude_code.output_chars); past it, only a preview and a file
 * path, and Claude Code "doesn't ask Claude to read the file" (hooks.md). Sieve's session-start brief had grown to
 * ~86,000 characters, so most of what it must deliver reached the agent only if the agent chose to read a file, which
 * relies on the agent remembering (owner, 2026-11-23).
 *
 * Instead, a text past the limit is split into standalone parts of whole items (`splitParts`): each says which part
 * it is and repeats its section heading, because parts arrive in no fixed order (E0a: three SessionStart hooks, three
 * runs, three orders). The main hook gives part 1. At SessionStart, extra hook entries (`--part k`, hooks.json
 * part_hooks) each give one more: each hook's output is capped on its own and all of them reach the agent (hooks.md;
 * E0a). The main hook writes the parts for them (`staged-<event>.json`), keyed by the event's own input, and a part
 * hook waits until they are there (`partText`), so the parts are computed once, by the hook that also writes Sieve's
 * state. Parts beyond the part hooks, and at events with none, are queued (`staged-queue.json`) and given with the next
 * prompt and tool calls; a call that would change files while parts are queued is refused, its reason carrying the
 * next part, so nothing is changed before everything Sieve must deliver has been given. Nothing is compressed or cut.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load, save } from "./state.js";

const QUEUE = "staged-queue.json";
const partsFile = (event: string) => `staged-${event}.json`;

/** The key of one firing of an event: every hook entry Claude Code starts for it gets the same input. */
export const firingKey = (input: unknown): string => createHash("sha1").update(JSON.stringify(input)).digest("hex").slice(0, 16);

const header = (k: number, n: number) => `Sieve (part ${k} of ${n}: each part stands alone, and parts may arrive in any order):\n`;
/** A heading line: text ending in ":" that isn't an item. Items start with "- "; their continuation lines are indented. */
const isHeading = (line: string) => /^\S.*:\s*$/.test(line) && !line.startsWith("- ");

/**
 * The text as standalone parts of at most `max` characters, header included: whole items (a "- " line and the lines
 * after it up to the next item or heading), each part repeating the heading its first item is under. A text within
 * the limit is returned as it is. A single item longer than a part is split by characters, marked as continued.
 */
export function splitParts(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  // Blocks: a heading, an item with its continuation lines, or a run of other lines.
  const blocks: { text: string; heading: string }[] = [];
  let heading = "";
  for (const line of text.split("\n")) {
    const last = blocks.at(-1);
    if (isHeading(line)) {
      heading = line;
      blocks.push({ text: line, heading: "" });
    } else if (line.startsWith("- ") || !last || isHeading(last.text)) blocks.push({ text: line, heading });
    else last.text += `\n${line}`;
  }
  // The header's room: the longest it can be (two numbers of up to 4 digits each).
  const room = max - header(9999, 9999).length;
  const bodies: string[] = [];
  let body = "";
  let under = "";
  const flush = () => {
    if (body.trim()) bodies.push(body.replace(/\n+$/, ""));
    body = "";
  };
  for (const b of blocks) {
    if (!b.heading && isHeading(b.text)) {
      // A heading starts a new section; it opens the next part if there's no room for it and an item after it.
      if (body && body.length + b.text.length + 200 > room) flush();
      body += `${b.text}\n`;
      under = b.text;
      continue;
    }
    if (body.length + b.text.length + 1 > room) {
      flush();
      if (b.heading) body = `${b.heading}\n`;
      under = b.heading;
    }
    if (body.length + b.text.length + 1 <= room) {
      body += `${b.text}\n`;
      continue;
    }
    // One block longer than a part: split it by characters, each piece marked.
    let rest = b.text;
    while (rest) {
      const prefix = body ? "" : `${under ? `${under}\n` : ""}(continued) `;
      const take = Math.max(1, room - body.length - prefix.length - 1);
      body += `${prefix}${rest.slice(0, take)}\n`;
      rest = rest.slice(take);
      if (rest) flush();
    }
  }
  flush();
  return bodies.map((b, k) => header(k + 1, bodies.length) + b);
}

interface Staged {
  key: string;
  at: string;
  parts: string[];
}

/**
 * The main hook's output for a text that may be past the limit: the text itself, or part 1. At an event with part
 * hooks, it writes parts 2.. for them (always, an empty list when everything fit, so a part hook never waits for
 * nothing); what is left over is queued.
 */
export function stage(folder: string, event: string, text: string, max: number, key: string, partHooks: number, now = new Date().toISOString()): string {
  const parts = splitParts(text, max);
  const forHooks = parts.slice(1, 1 + partHooks);
  if (partHooks > 0) save(join(folder, partsFile(event)), { key, at: now, parts: forHooks } satisfies Staged);
  const rest = parts.slice(1 + forHooks.length);
  if (rest.length) {
    const queue = load<{ parts: string[] }>(join(folder, QUEUE), { parts: [] });
    save(join(folder, QUEUE), { parts: [...queue.parts, ...rest] });
  }
  return parts[0] ?? "";
}

/** Whether parts are queued, still to be given. */
export function queued(folder: string): boolean {
  return load<{ parts: string[] }>(join(folder, QUEUE), { parts: [] }).parts.length > 0;
}

/** Takes queued parts, in order, that fit in `room` characters (at least the first, when `atLeastOne`). */
export function takeQueued(folder: string, room: number, atLeastOne = false): string[] {
  const queue = load<{ parts: string[] }>(join(folder, QUEUE), { parts: [] });
  const taken: string[] = [];
  let used = 0;
  while (queue.parts.length) {
    const next = queue.parts[0]!;
    if (!(atLeastOne && !taken.length) && used + next.length + 2 > room) break;
    taken.push(queue.parts.shift()!);
    used += next.length + 2;
  }
  if (taken.length) save(join(folder, QUEUE), queue);
  return taken;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A part hook's text: part k of the firing whose key it shares, once the main hook has written the parts ("" when
 * there is no part k). It waits for them (the hooks run at once), until `deadlineMs`; a parts file from an earlier
 * firing of the same input (`at` before this hook started, less `slackMs` for clocks) isn't taken.
 */
export async function partText(folder: string, event: string, k: number, key: string, startedMs: number, deadlineMs: number, slackMs = 5000): Promise<string> {
  const file = join(folder, partsFile(event));
  const until = startedMs + deadlineMs;
  for (;;) {
    if (existsSync(file)) {
      try {
        const s = JSON.parse(readFileSync(file, "utf8")) as Staged;
        if (s.key === key && Date.parse(s.at) >= startedMs - slackMs) return s.parts[k - 2] ?? "";
      } catch {
        // being replaced: read it again
      }
    }
    if (Date.now() >= until) return "";
    await sleep(25);
  }
}

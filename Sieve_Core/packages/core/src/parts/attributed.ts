/**
 * The agent can't put words in the owner's mouth (rule no_false_attribution; owner, 2026-11-25, r-b1eb37b6). Found
 * live that day: the agent told the owner a pull request stayed unmerged "which you asked to stay unmerged until you've
 * read it". The owner never said it. "Unmerged until you say" was the agent's own wording, in a read-back the owner
 * answered with "confirm"; "until you've read it" was said by no one. The brief had listed the read-back's line as the
 * owner's decision, so the agent's words came back to it as the owner's, and nothing checked the reply.
 *
 * This part runs in the foreground Stop hook (hooks.json "foreground"), where a block sends the turn back. The reply's
 * sentences that say what the owner said, asked, wanted, decided or approved (the pattern attributed.claim finds them;
 * without one, no model is asked) go to the judge (judge-attribution.md) with the owner's own messages of the session
 * (transcript.ts ownerMessages: their words only, never a relayed message, a paste or Claude Code's text) and, apart,
 * the read-backs the owner confirmed: the owner's yes approved their items, so "you decided X" or "you approved X" is
 * supported by an item that says X (found 2026-11-26, c-6f20161f: with 41 read-backs in the input, "you decided" was
 * judged on the owner's own words alone in 1 run of 3), but their wording is the agent's. A sentence
 * the owner's words don't support sends the turn back, once per sentence; the judge's sentence must be in the reply.
 * With no model to judge, nothing is sent back: whether words support a claim can't be told by patterns.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { authorPatterns } from "../author.js";
import { noModelHere } from "../claims.js";
import { pattern, type Config } from "../config.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { load, save } from "../state.js";
import { ownerMessages } from "../transcript.js";
import { prose, type ReadbackState } from "./readback.js";
import { ruleOn } from "./records.js";

const FILE = "attributed.json";
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const hash = (s: string) => createHash("sha1").update(flat(s).toLowerCase()).digest("hex").slice(0, 12);

/** The reply's sentences that say what the owner said, asked, wanted, decided or approved (the pattern's candidates). */
export function attributions(config: Config, reply: string): string[] {
  const claim = pattern(config, "attributed.claim");
  return reply
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim().replace(/^[-*>\d.)\s]+|\*+$/g, "").trim())
    .filter((s) => s && claim.test(prose(s)));
}

/** What the judge is shown: the sentences, the owner's own messages, and the read-backs they confirmed, kept apart. */
export function attributionInput(sentences: string[], owner: { text: string; at: string }[], confirmed: { readback: string; owner: string; at: string }[]): string {
  return [
    "The agent's reply sentences that may say what the owner said, asked, wanted, decided or approved:",
    ...sentences.map((s) => `- ${s}`),
    "",
    "The owner's own messages in this session (their words, oldest first):",
    ...(owner.length ? owner.map((m, i) => `${i + 1}. ${JSON.stringify(m.text)}${m.at ? ` (${m.at})` : ""}`) : ["(none on record)"]),
    "",
    "Read-backs the owner confirmed (the agent's wording: the owner's yes approved their items, but these are not the owner's words):",
    ...(confirmed.length ? confirmed.map((c) => `- confirmed ${c.at} with ${JSON.stringify(c.owner)}:\n${c.readback}`) : ["(none)"]),
  ].join("\n");
}

/** The judge's lines: "UNSUPPORTED: <sentence> | <why>", each sentence found in the reply. */
export function parseAttribution(text: string, reply: string): { sentence: string; why: string }[] {
  const whole = flat(reply);
  return text
    .split(/\r?\n/)
    .map((l) => /^\s*[-*]?\s*UNSUPPORTED:\s*(.+?)\s*(?:\|\s*(.*))?$/i.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ sentence: m[1]!.replace(/^"(.*)"$/, "$1").trim(), why: (m[2] ?? "").trim() }))
    .filter((u) => u.sentence && whole.includes(flat(u.sentence)));
}

/** Stop (foreground): { block } when the reply says the owner said or asked something their own messages don't. */
export async function onStop(
  config: Config,
  folder: string,
  transcript: string,
  reply: string,
  call: Omit<CallOptions, "system" | "user" | "accept"> | null = null,
  calls: RoleResult[] = [],
): Promise<{ block: string } | undefined> {
  if (!ruleOn(config, "no_false_attribution") || !reply.trim()) return undefined;
  const file = join(folder, FILE);
  const state = load<{ sent: string[] }>(file, { sent: [] });
  const sent = new Set(state.sent);
  const sentences = attributions(config, reply).filter((s) => !sent.has(hash(s)));
  if (!sentences.length || !call || noModelHere(config, call.home, call.host)) return undefined;
  const owner = ownerMessages(transcript, authorPatterns(config));
  const confirmed = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] }).confirmed ?? [];
  const result = await callRole(config, "judge", {
    ...call,
    system: config.instructions("judge-attribution"),
    user: attributionInput(sentences, owner, confirmed),
    accept: (t) => t.trim().length > 0,
  });
  calls.push(result);
  if (!result.text) return undefined;
  const wrong = parseAttribution(result.text, reply).filter((u) => !sent.has(hash(u.sentence)));
  if (!wrong.length) return undefined;
  save(file, { sent: [...state.sent, ...wrong.map((u) => hash(u.sentence))] });
  return {
    block: [
      "Sieve (no_false_attribution: the agent can't put words in the owner's mouth): your reply says the owner said or asked something their own messages don't say:",
      ...wrong.map((u) => `- "${u.sentence}"${u.why ? `: ${u.why}` : ""}`),
      "Correct it: quote what the owner actually wrote, or say it was your own wording (a read-back the owner confirmed is their approval of its items, not their words).",
    ].join("\n"),
  };
}

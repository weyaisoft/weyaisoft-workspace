/**
 * Who wrote what in a transcript (owner, 2026-11-23; docs/reference-faults.md, group 1 "Who said it"). Claude Code
 * writes many things as "user" entries besides the owner's words: its continuation summary, its notices, a background
 * task's notice, another session's or agent's message relayed in (Claude Code's own relays, and T3's "From <name>: ..."),
 * and text the owner pasted from elsewhere. Only the owner's own words count as the owner's: for the read-back, for the
 * readers (decisions, goals, refusals) and for the brief.
 *
 * The transcript's structure is used first (isMeta, isCompactSummary, isSidechain, origin.kind, attachment types); the
 * text only where the structure says nothing, by the patterns in rules.json (author.*, readback.not_owner), each with
 * the examples it must keep to. Every entry kind the reader knows is listed in rules.json (transcript.kinds); one it
 * doesn't know is counted as unrecognised and reported, never read as anyone's words and never dropped silently.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, loadConfig, type Config, type Pattern } from "./config.js";

/** Who wrote a piece of the conversation. "pasted": text the owner pasted from elsewhere (not their own words). */
export type Author = "owner" | "agent" | "relayed" | "pasted";
export const AUTHORS: Author[] = ["owner", "agent", "relayed", "pasted"];

export interface Piece {
  author: Author;
  text: string;
}

export interface KindsList {
  what?: string;
  entries: string[];
  attachments: string[];
  parts: string[];
  must_pass?: string[];
  must_hold?: string[];
}

/** Whether the list knows a kind: "user", "attachment:<type>" or "part:<type>". */
export function knownKind(list: KindsList, kind: string): boolean {
  if (kind.startsWith("attachment:")) return (list.attachments ?? []).includes(kind.slice("attachment:".length));
  if (kind.startsWith("part:")) return (list.parts ?? []).includes(kind.slice("part:".length));
  return (list.entries ?? []).includes(kind);
}

export interface AuthorPatterns {
  notOwner: RegExp;
  relayed: RegExp;
  claudeCode: RegExp;
  contextBlock: Pattern;
  pastedBlock: Pattern;
  pastedIntro: RegExp;
  quotedLine: RegExp;
  delegates: RegExp;
  kinds: KindsList;
}

let core: AuthorPatterns | null = null;

/**
 * The patterns from the config, or the core's own when none is given (a caller with no project, such as a test or a
 * tool reading a transcript on its own).
 */
export function authorPatterns(config?: Config): AuthorPatterns {
  if (!config) {
    if (!core) core = authorPatterns(loadConfig(join(tmpdir(), "sieve-no-project"), { SIEVE_HOME: join(tmpdir(), "sieve-no-home") }));
    return core;
  }
  const p = config.rules.patterns;
  const need = (name: string): Pattern => {
    if (!p[name]) throw new Error(`Sieve pattern "${name}" is not in rules.json`);
    return p[name];
  };
  return {
    notOwner: compile(need("readback.not_owner")),
    relayed: compile(need("author.relayed")),
    claudeCode: compile(need("author.claude_code")),
    contextBlock: need("author.context_block"),
    pastedBlock: need("author.pasted_block"),
    pastedIntro: compile(need("author.pasted_intro")),
    quotedLine: compile(need("author.quoted_line")),
    delegates: compile(need("reading.delegates")),
    kinds: (config.rules.lists["transcript.kinds"] as KindsList | undefined) ?? { entries: [], attachments: [], parts: [] },
  };
}

const global = (p: Pattern) => new RegExp(p.regex, p.flags.includes("g") ? p.flags : `${p.flags}g`);

/**
 * Text in the owner's channel, split by who wrote each piece: the Claude app's context blocks are taken out; a message
 * Claude Code wrote itself is set aside whole ("claude_code"); a relayed one is relayed whole; pasted blocks, quoted
 * lines and what follows a line introducing someone else's words are pasted; the rest is the owner's.
 */
export function splitOwnerText(p: AuthorPatterns, raw: string): { pieces: Piece[]; aside?: "claude_code" } {
  const text = raw.replace(global(p.contextBlock), "\n").trim();
  if (!text) return { pieces: [] };
  if (p.relayed.test(text)) return { pieces: [{ author: "relayed", text }] };
  // Pasted blocks first: a message can start with one (the app writes it first) and carry the owner's words after it.
  const pieces: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(global(p.pastedBlock))) {
    own(text.slice(at, m.index));
    const inside = (m[1] ?? "").trim();
    if (inside) pieces.push({ author: "pasted", text: inside });
    at = (m.index ?? 0) + m[0].length;
  }
  own(text.slice(at));
  if (!pieces.length && p.claudeCode.test(text)) return { pieces: [], aside: "claude_code" };
  return { pieces: merge(pieces) };

  function own(part: string): void {
    const lines = part.split("\n");
    // A line introducing someone else's words is the owner's; everything after it is pasted.
    const intro = lines.findIndex((l, i) => p.pastedIntro.test(l) && lines.slice(i + 1).some((r) => r.trim()));
    const tagged = lines.map((line, i): { author: Author; line: string } => {
      const pasted = (intro >= 0 && i > intro) || p.quotedLine.test(line);
      return { author: pasted ? "pasted" : "owner", line: p.quotedLine.test(line) ? line.replace(/^\s{0,3}>\s?/, "") : line };
    });
    // Runs of lines by one author; a blank line belongs to the run it is in.
    const runs: { author: Author; lines: string[] }[] = [];
    for (const { author, line } of tagged) {
      const last = runs.at(-1);
      if (last && (last.author === author || !line.trim())) last.lines.push(line);
      else runs.push({ author, lines: [line] });
    }
    for (const run of runs) {
      const t = run.lines.join("\n").trim();
      if (t && !(run.author === "owner" && p.claudeCode.test(t))) pieces.push({ author: run.author, text: t });
    }
  }
}

function merge(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last && last.author === piece.author) last.text += `\n\n${piece.text}`;
    else out.push({ ...piece });
  }
  return out;
}

/** The owner's own words in a message they sent (a prompt): "" when none of it is theirs (relayed, notices, pasted only). */
export function ownerWords(p: AuthorPatterns, prompt: string): string {
  if (p.notOwner.test(prompt)) return "";
  return splitOwnerText(p, prompt)
    .pieces.filter((x) => x.author === "owner")
    .map((x) => x.text)
    .join("\n\n");
}

type Content = string | { type?: string; text?: string }[];
export type Entry = {
  uuid?: string;
  timestamp?: string;
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  origin?: { kind?: string };
  message?: { content?: Content };
  attachment?: { type?: string; prompt?: Content; origin?: { kind?: string } };
};

const textOf = (content: Content | undefined): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter((x) => x?.type === "text" && x.text).map((x) => x.text).join("\n") : "";

/** Origins (Claude Code's origin.kind) of a message another agent or session sent in. */
const RELAY_ORIGINS = new Set(["peer", "coordinator", "plugin"]);
/** Origins of Claude Code's own messages. */
const CLAUDE_ORIGINS = new Set(["task-notification"]);

/**
 * What one transcript entry holds: the pieces read, with who wrote each; and its kinds, each read, set aside (counted by
 * name: Claude Code's own messages, tool results, records of other kinds) or unrecognised.
 */
export function readEntry(p: AuthorPatterns, e: Entry): { pieces: Piece[]; aside: string[]; unrecognised: string[] } {
  const aside: string[] = [];
  const unrecognised: string[] = [];
  const kind = String(e.type ?? "(no type)");
  if (!knownKind(p.kinds, kind)) return { pieces: [], aside, unrecognised: [kind] };
  const parts = (content: Content | undefined) => {
    if (!Array.isArray(content)) return;
    for (const part of content) {
      const k = `part:${String(part?.type ?? "(no type)")}`;
      if (!knownKind(p.kinds, k)) unrecognised.push(k);
    }
  };
  if (kind === "attachment") {
    const type = `attachment:${String(e.attachment?.type ?? "(no type)")}`;
    if (!knownKind(p.kinds, type)) return { pieces: [], aside, unrecognised: [type] };
    if (e.attachment?.type !== "queued_command") return { pieces: [], aside: [type], unrecognised };
    // What the owner typed while the agent was busy is a queued_command marked as typed by a human; task notices, a
    // lead's relayed messages (peer, coordinator, or no origin), CI events and delegate results are queued too (found
    // over this PC's transcripts).
    const origin = e.attachment.origin?.kind;
    const words = textOf(e.attachment.prompt);
    if (!words.trim()) return { pieces: [], aside: [type], unrecognised };
    if (origin === "human") return split(splitOwnerText(p, words), `${type}:human`);
    if (origin && RELAY_ORIGINS.has(origin)) return { pieces: [{ author: "relayed", text: words.trim() }], aside, unrecognised };
    if (!origin && p.relayed.test(words)) return { pieces: [{ author: "relayed", text: words.trim() }], aside, unrecognised };
    if (origin && !CLAUDE_ORIGINS.has(origin)) return { pieces: [], aside, unrecognised: [`${type}:origin:${origin}`] };
    return { pieces: [], aside: [`${type}:${origin ?? "no origin"}`], unrecognised };
  }
  if (kind === "user") {
    if (e.isSidechain) return { pieces: [], aside: ["user:sub-agent"], unrecognised };
    if (e.isCompactSummary) return { pieces: [], aside: ["user:compact summary"], unrecognised };
    if (e.isMeta) return { pieces: [], aside: ["user:meta"], unrecognised };
    const content = e.message?.content;
    parts(content);
    if (Array.isArray(content) && content.some((x) => x?.type === "tool_result")) return { pieces: [], aside: ["user:tool result"], unrecognised };
    const words = textOf(content);
    if (!words.trim()) return { pieces: [], aside, unrecognised };
    const origin = e.origin?.kind;
    if (origin && CLAUDE_ORIGINS.has(origin)) return { pieces: [], aside: [`user:${origin}`], unrecognised };
    if (origin && RELAY_ORIGINS.has(origin)) return { pieces: [{ author: "relayed", text: words.trim() }], aside, unrecognised };
    if (origin && origin !== "human") return { pieces: [], aside, unrecognised: [...unrecognised, `user:origin:${origin}`] };
    // Claude Code's own notices by their text, where older entries carry no mark.
    if (p.notOwner.test(words) && !p.relayed.test(words)) return { pieces: [], aside: ["user:claude code"], unrecognised };
    return split(splitOwnerText(p, words), "user");
  }
  if (kind === "assistant") {
    if (e.isSidechain) return { pieces: [], aside: ["assistant:sub-agent"], unrecognised };
    const content = e.message?.content;
    parts(content);
    const words = textOf(content);
    return { pieces: words.trim() ? [{ author: "agent", text: words.trim() }] : [], aside, unrecognised };
  }
  return { pieces: [], aside: [kind], unrecognised };

  function split(got: { pieces: Piece[]; aside?: string }, where: string) {
    return { pieces: got.pieces, aside: got.aside ? [`${where}:claude code`] : aside, unrecognised };
  }
}

/**
 * Whether a transcript entry is the owner sending a message (where the agent's reply starts and ends): a user entry with
 * text, not a tool result, a meta entry, a sub-agent's, Claude Code's summary, a message of another origin than the
 * owner's (a task notice, another session's or agent's message), nor one whose opening says it isn't theirs. What the
 * owner sends with pasted text in it, or a command they typed, still ends the reply before it.
 */
export function ownerSpoke(notOwner: RegExp, e: Entry): boolean {
  if (e.type !== "user" || e.isMeta || e.isSidechain || e.isCompactSummary) return false;
  const kind = e.origin?.kind;
  if (kind && kind !== "human") return false;
  const content = e.message?.content;
  if (typeof content !== "string" && !(Array.isArray(content) && content.some((x) => x?.type === "text"))) return false;
  return kind === "human" || !notOwner.test(textOf(content));
}

/** The words a bucket item's author is shown with: who wrote the words it was filed from. */
export function authorOf(item: { author?: string; source?: { role?: string } }): Author | "unknown" {
  if (item.author && (AUTHORS as string[]).includes(item.author)) return item.author as Author;
  // Filed before Sieve kept who wrote each piece (2026-11-23): an agent's words were always the agent's, but what was
  // filed as the owner's may have been a relayed message, Claude Code's summary or a paste, so its author isn't known.
  return item.source?.role === "agent" ? "agent" : "unknown";
}

export const AUTHOR_LABEL: Record<Author | "unknown", string> = {
  owner: "the owner's",
  agent: "the agent's own, not the owner's",
  relayed: "relayed from another agent or session, not the owner's",
  pasted: "pasted by the owner from elsewhere, not the owner's own words",
  unknown: "author not recorded",
};

/**
 * What the owner approved in a read-back, in the agent's words (BucketItem.wording "agent"; owner, 2026-11-25,
 * r-b1eb37b6): listed apart from the owner's own words, so the agent's wording is never taken for what the owner said.
 */
export const APPROVED_LABEL = "approved by the owner in a read-back; the wording is the agent's, not the owner's own words";

/** Who an item is listed under: who wrote it, or, for the owner's approval of the agent's read-back wording, "approved". */
export function groupOf(item: { author?: string; wording?: string; source?: { role?: string } }): Author | "unknown" | "approved" {
  const who = authorOf(item);
  return who === "owner" && item.wording === "agent" ? "approved" : who;
}

/** The label of an item's group (brief.ts, the app). */
export const groupLabel = (item: { author?: string; wording?: string; source?: { role?: string } }) => {
  const g = groupOf(item);
  return g === "approved" ? APPROVED_LABEL : AUTHOR_LABEL[g];
};

/** Reading Claude Code's session transcript (one JSON entry per line). */
import { readFileSync } from "node:fs";
import { authorPatterns, ownerSpoke as sent, readEntry, type AuthorPatterns, type Entry as AuthorEntry } from "./author.js";

type Part = { type?: string; text?: string };
type Entry = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  timestamp?: string;
  origin?: { kind?: string };
  message?: { content?: string | Part[] };
};

/** The whole transcript (it used to read only the last 2 MB, so a long tool output after the reply hid it). */
function tail(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch {
    return [];
  }
}

/**
 * The owner's own message (author.ts): a user entry with text, not a tool result, a meta entry, Claude Code's summary,
 * or a message of another origin (a background task's or sub-agent's notice has origin.kind "task-notification", checked
 * in this project's transcripts, 2026-11-22; another session's, a coordinator's or a plugin's message "peer",
 * "coordinator" or "plugin", 2026-11-23); `notOwner` (the readback.not_owner pattern; the core's when not given) catches
 * Claude Code's notices and relayed messages by their text. Found live, 2026-11-21: a sub-agent's notice ended the
 * agent's reply, so the owner's next answer was judged against only what the agent wrote after the notice.
 */
function ownerSpoke(entry: Entry, notOwner?: RegExp): boolean {
  return sent(notOwner ?? authorPatterns().notOwner, entry);
}

/** The agent's latest words: the last text it wrote, as it stands when a tool call it made after them is running. */
export function lastAgentText(path: string): string {
  return lastAgentTextAt(path).text;
}

/** The agent's last words in the transcript, with when they were written ("" when the entry carries no time). */
export function lastAgentTextAt(path: string): { text: string; at: string } {
  const lines = tail(path);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] as string;
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (entry.type !== "assistant" || !Array.isArray(entry.message?.content)) continue;
    const texts = entry.message.content.filter((p) => p?.type === "text" && p.text).map((p) => p.text as string);
    if (texts.length) return { text: texts.join("\n"), at: entry.timestamp ?? "" };
  }
  return { text: "", at: "" };
}

/** The agent's latest reply (all its text between two owner messages) that the pattern matches, or "". */
export function lastReplyMatching(path: string, pattern: RegExp, notOwner?: RegExp): string {
  return lastReplyMatchingSince(path, pattern, notOwner).reply;
}

/**
 * The agent's latest reply the pattern matches (or ""), and how many owner messages came after it (the message being
 * sent now isn't in the transcript yet).
 */
export function lastReplyMatchingSince(path: string, pattern: RegExp, notOwner?: RegExp): { reply: string; ownerAfter: number } {
  let found = "";
  let ownerAfter = 0;
  let texts: string[] = [];
  const close = (owner: boolean) => {
    const reply = texts.join("\n");
    if (reply && pattern.test(reply)) {
      found = reply;
      ownerAfter = 0;
    }
    if (owner && found) ownerAfter++;
    texts = [];
  };
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (ownerSpoke(entry, notOwner)) close(true);
    else if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) texts.push(part.text);
    }
  }
  close(false);
  return { reply: found, ownerAfter };
}

/** The agent's last reply to the owner: the text of the assistant entries after the owner's last message. */
/**
 * The agent's latest reply as its pieces, each with when it was written (the entry's timestamp; "" when the transcript
 * has none). A sub-agent's own transcript lines (isSidechain) are not the agent's reply.
 */
export function replyPieces(path: string, notOwner?: RegExp): { text: string; at: string }[] {
  let pieces: { text: string; at: string }[] = [];
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (ownerSpoke(entry, notOwner)) pieces = [];
    else if (entry.type === "assistant" && !entry.isSidechain && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) pieces.push({ text: part.text, at: entry.timestamp ?? "" });
    }
  }
  return pieces;
}

/**
 * Whether an entry starts a new turn of the agent's other than by the owner's message (ownerSpoke): Claude Code's summary
 * of the Stop hooks (a system entry, subtype "stop_hook_summary", written once they have run, also when one sent the turn
 * back), or a message of another origin that began a turn while the agent was idle (a user entry with origin.kind, such
 * as "task-notification" for a background agent's or task's notice; one that comes while the agent works is an
 * attachment absorbed into its turn instead). Both checked in this project's transcripts, 2026-11-24 (Claude Code
 * 2.1.330). A sub-agent's own lines (isSidechain) mark nothing.
 */
function turnMark(entry: Entry & { subtype?: string }): boolean {
  if (entry.isSidechain) return false;
  if (entry.type === "system") return entry.subtype === "stop_hook_summary";
  if (entry.type !== "user" || entry.isMeta || entry.isCompactSummary) return false;
  const kind = entry.origin?.kind;
  if (!kind || kind === "human") return false;
  const content = entry.message?.content;
  return typeof content === "string" ? !!content.trim() : Array.isArray(content) && content.some((p) => p?.type === "text" && !!p.text);
}

/**
 * The agent's text of the current turn, piece by piece with when each was written: since the owner's last message, the
 * end of the last Stop, or another origin's message that began the turn (turnMark). The reply since the owner's last
 * message (replyPieces) reaches back over turns a background agent's notice began; their words were judged at their own
 * Stop (found live, 2026-11-24: three Stops sent back over a sentence written the day before).
 */
export function turnReplyPieces(path: string, notOwner?: RegExp): { text: string; at: string }[] {
  let pieces: { text: string; at: string }[] = [];
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: Entry & { subtype?: string };
    try {
      entry = JSON.parse(line) as Entry & { subtype?: string };
    } catch {
      continue;
    }
    if (ownerSpoke(entry, notOwner) || turnMark(entry)) pieces = [];
    else if (entry.type === "assistant" && !entry.isSidechain && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) pieces.push({ text: part.text, at: entry.timestamp ?? "" });
    }
  }
  return pieces;
}

/**
 * When the current turn began (as turnReplyPieces reads it: the owner's last message, the end of the last Stop, or
 * another origin's message), or "" when the transcript can't tell.
 */
export function turnStart(path: string, notOwner?: RegExp): string {
  let at = "";
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as Entry & { subtype?: string };
      if (ownerSpoke(entry, notOwner) || turnMark(entry)) at = entry.timestamp ?? "";
    } catch {
      continue;
    }
  }
  return at;
}

/** The agent's latest words in the current turn (turnReplyPieces), or "" when it has written none since the turn began. */
export function turnText(path: string, notOwner?: RegExp): string {
  return turnTextAt(path, notOwner).text;
}

/** turnText, with when those words were written ("" when the entry carries no time). */
export function turnTextAt(path: string, notOwner?: RegExp): { text: string; at: string } {
  return turnReplyPieces(path, notOwner).at(-1) ?? { text: "", at: "" };
}

/** One entry of the agent's latest reply, in file order: a piece of its text, or a tool call it made. */
export type TurnEntry =
  | { kind: "text"; text: string; at: string; line: number }
  | { kind: "tool"; id: string; name: string; command: string; file: string; at: string; line: number };

/**
 * The agent's latest reply (since the owner's last message) as its texts and tool calls, each with its line in the
 * transcript: the order the agent wrote them in, which timestamps don't always keep (recorded: they run backwards by up
 * to 86 s). A sub-agent's own lines (isSidechain) are not the agent's.
 */
export function turnEntries(path: string, notOwner?: RegExp): TurnEntry[] {
  let out: TurnEntry[] = [];
  const lines = tail(path);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (ownerSpoke(entry, notOwner)) out = [];
    else if (entry.type === "assistant" && !entry.isSidechain && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content as (Part & { id?: string; name?: string; input?: Record<string, unknown> })[]) {
        if (part?.type === "text" && part.text) out.push({ kind: "text", text: part.text, at: entry.timestamp ?? "", line: i });
        else if (part?.type === "tool_use") {
          const input = part.input ?? {};
          out.push({ kind: "tool", id: String(part.id ?? ""), name: String(part.name ?? ""), command: String(input.command ?? ""), file: String(input.file_path ?? input.notebook_path ?? ""), at: entry.timestamp ?? "", line: i });
        }
      }
    }
  }
  return out;
}

/** A background task's notice when it ended: its id, the file its output went to, its status, and when it came. */
export interface TaskNotice {
  task: string;
  file: string;
  status: string;
  summary: string;
  at: string;
}

/**
 * Every background task's ending notice in the transcript. Claude Code writes it as a user entry whose text holds a
 * <task-notification> with <task-id>, <output-file>, <status> and <summary> (checked in this project's transcripts,
 * 2026-11-23); the command's own tool answer carries only the task id. A notice that comes while the agent is working
 * is written only as a queued command absorbed into the turn: an "attachment" entry (queued_command, its text in
 * prompt) and "queue-operation" entries (its text in content), never a user entry (found live, 2026-11-24).
 */
export function taskNotices(path: string): TaskNotice[] {
  const out: TaskNotice[] = [];
  const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim() ?? "";
  for (const line of tail(path)) {
    if (!line.includes("task-notification")) continue;
    let entry: Entry & { attachment?: { type?: string; prompt?: unknown }; operation?: string; content?: unknown };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    let text = "";
    if (entry.type === "user") {
      const content = entry.message?.content;
      text = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text ?? "").join("\n") : "";
    } else if (entry.type === "attachment" && entry.attachment?.type === "queued_command") {
      text = typeof entry.attachment.prompt === "string" ? entry.attachment.prompt : "";
    } else if (entry.type === "queue-operation" && entry.operation === "enqueue") {
      text = typeof entry.content === "string" ? entry.content : "";
    }
    for (const block of text.match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? []) {
      const task = tag(block, "task-id");
      if (task) out.push({ task, file: tag(block, "output-file"), status: tag(block, "status"), summary: tag(block, "summary"), at: entry.timestamp ?? "" });
    }
  }
  return out;
}

/**
 * Every message the owner wrote in the session, in their own words only (author.ts: a relayed message, a paste, Claude
 * Code's notices and summaries, tool results and the agent's words are left out), oldest first. What the owner typed
 * while the agent was busy (a queued command marked as a human's) counts too.
 */
export function ownerMessages(path: string, p: AuthorPatterns = authorPatterns()): { text: string; at: string }[] {
  const out: { text: string; at: string }[] = [];
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: AuthorEntry;
    try {
      entry = JSON.parse(line) as AuthorEntry;
    } catch {
      continue;
    }
    const own = readEntry(p, entry).pieces.filter((x) => x.author === "owner").map((x) => x.text.trim()).filter(Boolean);
    if (own.length) out.push({ text: own.join("\n\n"), at: String(entry.timestamp ?? "") });
  }
  return out;
}

export function lastReply(path: string, notOwner?: RegExp): string {
  let texts: string[] = [];
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (ownerSpoke(entry, notOwner)) texts = [];
    else if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) texts.push(part.text);
    }
  }
  return texts.join("\n");
}

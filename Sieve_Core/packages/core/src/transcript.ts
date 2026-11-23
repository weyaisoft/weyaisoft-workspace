/** Reading Claude Code's session transcript (one JSON entry per line). */
import { readFileSync } from "node:fs";

type Part = { type?: string; text?: string };
type Entry = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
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
 * The owner's own message: a user entry with text, not a tool result, a meta entry, or a prompt Claude Code sent on its
 * own. A background task's or sub-agent's notice is written as a user entry with origin.kind "task-notification"
 * (checked in this project's transcripts, 2026-11-22); `notOwner` (the readback.not_owner pattern) catches it and
 * another session's message by their text. Found live, 2026-11-21: a sub-agent's notice ended the agent's reply, so the
 * owner's next answer was judged against only what the agent wrote after the notice.
 */
function ownerSpoke(entry: Entry, notOwner?: RegExp): boolean {
  if (entry.type !== "user" || entry.isMeta || entry.origin?.kind === "task-notification") return false;
  const content = entry.message?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p?.type === "text").map((p) => p.text ?? "").join("\n") : "";
  if (typeof content !== "string" && !(Array.isArray(content) && content.some((p) => p?.type === "text"))) return false;
  return !notOwner?.test(text);
}

/** The agent's latest words: the last text it wrote, as it stands when a tool call it made after them is running. */
export function lastAgentText(path: string): string {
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
    if (texts.length) return texts.join("\n");
  }
  return "";
}

/** The agent's latest reply (all its text between two owner messages) that the pattern matches, or "". */
export function lastReplyMatching(path: string, pattern: RegExp, notOwner?: RegExp): string {
  let found = "";
  let texts: string[] = [];
  const close = () => {
    const reply = texts.join("\n");
    if (reply && pattern.test(reply)) found = reply;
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
    if (ownerSpoke(entry, notOwner)) close();
    else if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) texts.push(part.text);
    }
  }
  close();
  return found;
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
 * 2026-11-23); the command's own tool answer carries only the task id.
 */
export function taskNotices(path: string): TaskNotice[] {
  const out: TaskNotice[] = [];
  const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim() ?? "";
  for (const line of tail(path)) {
    if (!line.includes("task-notification")) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (entry.type !== "user") continue;
    const content = entry.message?.content;
    const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => p?.text ?? "").join("\n") : "";
    for (const block of text.match(/<task-notification>[\s\S]*?<\/task-notification>/g) ?? []) {
      const task = tag(block, "task-id");
      if (task) out.push({ task, file: tag(block, "output-file"), status: tag(block, "status"), summary: tag(block, "summary"), at: entry.timestamp ?? "" });
    }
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

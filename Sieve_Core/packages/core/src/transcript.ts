/** Reading Claude Code's session transcript (one JSON entry per line). */
import { closeSync, openSync, readSync, statSync } from "node:fs";

const TAIL_BYTES = 2_000_000;

type Part = { type?: string; text?: string };
type Entry = { type?: string; isMeta?: boolean; message?: { content?: string | Part[] } };

function tail(path: string): string[] {
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    const fd = openSync(path, "r");
    try {
      readSync(fd, buffer, 0, buffer.length, start);
    } finally {
      closeSync(fd);
    }
    const lines = buffer.toString("utf8").split("\n");
    return start > 0 ? lines.slice(1) : lines; // the first line may be cut
  } catch {
    return [];
  }
}

/** The owner's own message: a user entry with text, not a tool result or a meta entry. */
function ownerSpoke(entry: Entry): boolean {
  if (entry.type !== "user" || entry.isMeta) return false;
  const content = entry.message?.content;
  return typeof content === "string" || (Array.isArray(content) && content.some((p) => p?.type === "text"));
}

/** The agent's last reply to the owner: the text of the assistant entries after the owner's last message. */
export function lastReply(path: string): string {
  let texts: string[] = [];
  for (const line of tail(path)) {
    if (!line.trim()) continue;
    let entry: Entry;
    try {
      entry = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (ownerSpoke(entry)) texts = [];
    else if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) texts.push(part.text);
    }
  }
  return texts.join("\n");
}

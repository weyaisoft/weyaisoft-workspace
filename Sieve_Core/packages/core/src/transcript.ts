/** Reading Claude Code's session transcript (one JSON entry per line). */
import { readFileSync } from "node:fs";

type Part = { type?: string; text?: string };
type Entry = { type?: string; isMeta?: boolean; message?: { content?: string | Part[] } };

/** The whole transcript (it used to read only the last 2 MB, so a long tool output after the reply hid it). */
function tail(path: string): string[] {
  try {
    return readFileSync(path, "utf8").split("\n");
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
export function lastReplyMatching(path: string, pattern: RegExp): string {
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
    if (ownerSpoke(entry)) close();
    else if (entry.type === "assistant" && Array.isArray(entry.message?.content)) {
      for (const part of entry.message.content) if (part?.type === "text" && part.text) texts.push(part.text);
    }
  }
  close();
  return found;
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

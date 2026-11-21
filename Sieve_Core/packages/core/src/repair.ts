/**
 * Compaction repair (part 5 of the buckets and hook moments; owner, 2026-11-20). Before a compaction, Sieve tells the
 * summary which live items must survive, by id (PreCompact's output becomes instructions for the summary). After it,
 * Sieve compares the summary with the buckets and notes what it dropped (PostCompact can't speak to the agent). When
 * the session starts again after the compaction, the brief comes back whole, followed by what the summary dropped and
 * a reminder of a read-back still waiting.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { live } from "./brief.js";
import { isPending } from "./parts/readback.js";
import { load, save } from "./state.js";

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "which", "should", "would", "could", "will", "are", "was", "has", "have", "its", "not", "but", "all", "any", "our", "their", "they", "them"]);
const words = (text: string) => (text.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * Whether the summary kept an item: its id appears, or most of its words do, whatever punctuation surrounds them
 * (old fault: "cache_key(user_id, page)" was reported lost because it sat inside punctuation).
 */
export function inSummary(item: { id: string; text: string }, summary: string): boolean {
  // Ids are a letter, a dash and hex digits, so they need no escaping.
  if (/^[a-z]-[0-9a-z]+$/i.test(item.id) && new RegExp(`(^|[^a-z0-9-])${item.id}([^a-z0-9-]|$)`, "i").test(summary)) return true;
  const want = words(item.text);
  if (!want.length) return false;
  const have = new Set(words(summary));
  return want.filter((w) => have.has(w)).length / want.length >= 0.6;
}

function liveItems(root: string): { id: string; text: string }[] {
  const { sections } = live(root);
  return sections.flatMap(({ items }) => items.map((i) => ({ id: i.id, text: i.text })));
}

/** PreCompact: instructions for the summary. */
export function beforeCompaction(root: string): string {
  const items = liveItems(root);
  if (!items.length) return "";
  return [
    "Sieve: Keep these, with their ids, in the summary. They are still live (open questions, current decisions, outstanding work, goals):",
    ...items.map((i) => `- [${i.id}] ${i.text}`),
  ].join("\n");
}

const file = (folder: string) => join(folder, "compaction.json");

/** PostCompact: what the summary dropped, kept for the session's next start. */
export function afterCompaction(root: string, folder: string, summary: string, now: string): void {
  const dropped = liveItems(root).filter((i) => !inSummary(i, summary));
  save(file(folder), { at: now, dropped });
}

/** SessionStart after a compaction: what the summary dropped, and a read-back still waiting. */
export function onStart(folder: string, source: string): string {
  if (source !== "compact") return "";
  const record = load<{ dropped: { id: string; text: string }[] } | null>(file(folder), null);
  if (existsSync(file(folder))) rmSync(file(folder), { force: true });
  const parts: string[] = [];
  if (record?.dropped.length) {
    parts.push(["The compaction summary dropped these; they still stand:", ...record.dropped.map((d) => `- ${d.text} [${d.id}]`)].join("\n"));
  }
  if (isPending(folder)) parts.push("A read-back is still waiting for the owner's yes: changes stay held until they give it.");
  return parts.join("\n\n");
}

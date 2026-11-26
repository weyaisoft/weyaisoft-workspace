/**
 * What the owner has approved, in one place for every gate to read (#554, found by the confirmations audit,
 * 2026-11-26: the read-back hold, the content check and the decisions check each kept their own record of the owner's
 * yes, so one piece of work cost five or more confirmations). Two kinds:
 * - a read-back the owner confirmed (readback.json, in any session of the project);
 * - a clear order the owner gave (readback.fileOrder files it in Commitments & Tasks with author "owner", the owner's
 *   words as its quote, and the end of the agent's reply it answered in its text).
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { loadBucket } from "../reading.js";
import { load } from "../state.js";
import type { ReadbackState } from "./readback.js";

export type Approval = { kind: "readback"; at: string; text: string } | { kind: "order"; at: string; text: string; id: string; quote: string };

/** Every read-back confirmed and every clear order given, in any session of the project, newest first. */
export function approvals(root: string): Approval[] {
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    sessions = [];
  }
  const readbacks: Approval[] = sessions.flatMap((s) =>
    (load<ReadbackState>(join(root, s, "readback.json"), { pending: null, confirmed: [] }).confirmed ?? []).map((c) => ({ kind: "readback" as const, at: c.at, text: c.readback })),
  );
  const orders: Approval[] = loadBucket(root, "commitments_tasks")
    .filter((i) => (i as { author?: string }).author === "owner" && /^The owner's order:/.test(i.text) && i.source?.at)
    .map((i) => ({ kind: "order" as const, at: i.source.at, text: i.text, id: i.id, quote: (i as { quote?: string }).quote ?? "" }));
  return [...readbacks, ...orders].sort((a, b) => (a.at < b.at ? 1 : -1));
}

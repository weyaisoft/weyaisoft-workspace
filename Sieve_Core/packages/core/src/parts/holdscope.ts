/**
 * The hold scoped to the waiting answer's work (#556, found by the confirmations audit, 2026-11-26). While any read-back
 * waited, the hold (readback.onTool) stopped every change, including work the owner had already confirmed; the only
 * way through (confirmedWork) needed the agent to write a confirmed item's r- id in the call's description, which
 * relies on the agent remembering. Here a call the hold would stop goes to the judge (judge-hold.md) with the waiting
 * answer and the reply it answers, and the earlier work the owner approved: the items of confirmed read-backs still
 * open and the open commitments, each with its id. The judge answers EARLIER <id> when the call does that work and the
 * waiting answer doesn't touch it, else WAITING. Only an id on the list releases the call; each release is recorded
 * (hold-scope.jsonl) for measuring. With the read-back's judge off or no model to call, the hold stands.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { noModelHere } from "../claims.js";
import type { Config } from "../config.js";
import { itemId } from "../ids.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { loadBucket } from "../reading.js";
import { load } from "../state.js";
import { isOpen, openItems, type ReadbackState } from "./readback.js";

/** The earlier work the owner approved: open items of confirmed read-backs, and open commitments, by id. */
export function earlierWork(config: Config, root: string, folder: string, state: ReadbackState): { id: string; text: string }[] {
  const session = basename(folder);
  const items = state.confirmed.filter((r) => isOpen(r)).flatMap((r) => openItems(config, r).map((i) => ({ id: itemId(session, r.at, i.number), text: i.text })));
  const commitments = loadBucket(root, "commitments_tasks")
    .filter((c) => c.status === "outstanding")
    .map((c) => ({ id: c.id, text: c.text }));
  return [...items, ...commitments];
}

/** The judge's answer: the id of the earlier work the call does, when it is on the list, else null. */
export function parseHold(text: string, ids: Set<string>): string | null {
  const m = /^\s*EARLIER\s+([rc]-[0-9a-f]{8})\b/im.exec(text);
  return m && ids.has(m[1]!) ? m[1]! : null;
}

/** PreToolUse, after the hold stopped a call: the earlier work's id when the call may go on as that work, else null. */
export async function release(
  config: Config,
  root: string,
  folder: string,
  tool: string,
  input: Record<string, unknown>,
  call: Omit<CallOptions, "system" | "user" | "accept"> | null,
  calls: RoleResult[] = [],
  now = new Date().toISOString(),
): Promise<string | null> {
  const rb = config.settings.readback;
  if (!rb.enabled || !rb.judge || !call || noModelHere(config, call.home, call.host)) return null;
  const state = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  if (!state.pending) return null;
  const work = earlierWork(config, root, folder, state);
  if (!work.length) return null;
  const pending = state.pending;
  const user = [
    `The owner's waiting answer, not yet confirmed: ${JSON.stringify(pending.owner)}`,
    pending.before ? `The end of the agent's reply it answers:\n${pending.before}` : "",
    `Earlier work the owner approved:\n${work.map((w) => `- ${w.id}: ${w.text}`).join("\n")}`,
    `The call the hold stopped: ${tool} ${JSON.stringify(input)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const result = await callRole(config, "judge", { ...call, system: config.instructions("judge-hold"), user, accept: (t) => t.trim().length > 0 });
  calls.push(result);
  const id = result.text ? parseHold(result.text, new Set(work.map((w) => w.id))) : null;
  if (id) {
    try {
      mkdirSync(folder, { recursive: true });
      appendFileSync(join(folder, "hold-scope.jsonl"), `${JSON.stringify({ at: now, tool, released: id, waiting: pending.owner })}\n`);
    } catch {
      // the release still stands; only its record is missing
    }
  }
  return id;
}

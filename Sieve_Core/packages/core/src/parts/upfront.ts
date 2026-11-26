/**
 * The read-back in the same reply (rule readback_same_reply; #553, found by the confirmations audit, 2026-11-26).
 * "Write the read-back in the same reply" was only an instruction (readback-upfront.md): when the agent asked the
 * owner to approve something that still needs a read-back without writing one, the owner's yes was read back again,
 * a second round each time. Under the owner's rule of 2026-11-26 (r-92ba77ca) a yes to a specific offer is a clear
 * order, so what still needs a read-back is narrower: deleting, publishing, rewriting history, overruling a decision,
 * or a choice left open.
 *
 * This part runs in the foreground Stop hook, where a block sends the turn back. A reply that waits for the owner
 * (stopcheck.waitsForOwner) and holds no read-back (readback.mark) goes to the judge (judge-upfront.md), which names
 * the sentence that asks for such an approval, or none. The sentence must be in the reply. It is sent back once per
 * sentence, to write the read-back now, so the owner's first yes confirms it. With no model to judge, the read-back
 * off or the judge switched off, nothing is sent back: the patterns can't tell a publish from a plain offer.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { noModelHere } from "../claims.js";
import { pattern, type Config } from "../config.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { load, save } from "../state.js";
import { ruleOn } from "./records.js";
import { waitsForOwner } from "./stopcheck.js";

const FILE = "upfront.json";
const hash = (s: string) => createHash("sha1").update(s.replace(/\s+/g, " ").trim().toLowerCase()).digest("hex").slice(0, 12);

/** The judge's answer: the sentence of the reply that asks for an approval needing a read-back, or null. */
export function parseUpfront(text: string, reply: string): string | null {
  const m = /^\s*NEEDS\s*\|\s*(.+?)\s*$/im.exec(text);
  if (!m) return null;
  const sentence = m[1]!.replace(/^"(.*)"$/, "$1").trim();
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  return sentence && flat(reply).includes(flat(sentence)) ? sentence : null;
}

/** Stop (foreground): { block } when the reply asks the owner to approve what needs a read-back, and holds none. */
export async function onStop(
  config: Config,
  folder: string,
  reply: string,
  call: Omit<CallOptions, "system" | "user" | "accept"> | null = null,
  calls: RoleResult[] = [],
): Promise<{ block: string } | undefined> {
  const rb = config.settings.readback;
  if (!ruleOn(config, "readback_same_reply") || !rb.enabled || !rb.judge || !reply.trim()) return undefined;
  if (pattern(config, "readback.mark").test(reply) || !waitsForOwner(config, reply)) return undefined;
  if (!call || noModelHere(config, call.home, call.host)) return undefined;
  const file = join(folder, FILE);
  const state = load<{ sent: string[] }>(file, { sent: [] });
  const result = await callRole(config, "judge", {
    ...call,
    system: config.instructions("judge-upfront"),
    user: `The agent's final reply:\n\n${reply}`,
    accept: (t) => t.trim().length > 0,
  });
  calls.push(result);
  const sentence = result.text ? parseUpfront(result.text, reply) : null;
  if (!sentence || state.sent.includes(hash(sentence))) return undefined;
  save(file, { sent: [...state.sent, hash(sentence)] });
  return {
    block: `Sieve (readback_same_reply, #553): your reply asks the owner "${sentence}", which by their rule needs a read-back (it deletes, publishes, rewrites history, overrules a decision, or leaves a choice open). Write it now as a finished read-back in this reply: "Read-back:", each numbered item with what you will do, "Approving this will:" what it changes and what on record it replaces, and ask them to confirm, so their first yes confirms it. If it needs none after all (a plain offer a yes would order clearly), end the turn as it was.`,
  };
}

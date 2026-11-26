/**
 * No stopping on a promise (rule no_stop_on_promise; owner, 2026-11-24: "the stop hook is supposed to stop you exiting
 * when you have already said what is next"). Found live that day: the agent ended a turn with "Next: ... I'll check it
 * next." and went idle. The on-stop check that lists outstanding work (stopcheck.ts) runs in the background, after the
 * turn has ended, so it could only report; and the commitment that sentence makes is filed by the reading pass, also in
 * the background, so nothing that could send the turn back knew of it.
 *
 * This part runs in the foreground Stop hook (hooks.json "foreground"), where Claude Code waits and a block sends the
 * turn back ("prevents Claude from stopping", hooks.md "Stop"). It sends the turn back when:
 * - the final reply says what the agent will do next by itself ("I'll check it next."), read by the judge (the
 *   instructions judge-next.md; the sentence it names must be in the reply), the patterns (promised.next) only when no
 *   model may be called; or
 * - work the agent said it would do in this session is still outstanding in Commitments & Tasks (whose task: the
 *   agent's), filed by an earlier reading pass.
 * Never while the reply waits for the owner (a question or a read-back for them). Once per promise and once per item:
 * the agent then does the work, or says why it can't be done now, and that reply goes through.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { noModelHere } from "../claims.js";
import { pattern, type Config } from "../config.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { loadBucket } from "../reading.js";
import { load, save } from "../state.js";
import { isPending, prose } from "./readback.js";
import { ruleOn } from "./records.js";
import { waitsForOwner } from "./stopcheck.js";

const FILE = "promised.json";
const hash = (s: string) => createHash("sha1").update(s.replace(/\s+/g, " ").trim().toLowerCase()).digest("hex").slice(0, 12);

/** The reply's sentences that say what the agent will do next by itself: the judge's, else the patterns'. */
async function promises(config: Config, reply: string, call: Omit<CallOptions, "system" | "user" | "accept"> | null, calls: RoleResult[]): Promise<string[]> {
  const why = !call ? "no model may be called here" : noModelHere(config, call.home, call.host);
  if (!why && call) {
    const result = await callRole(config, "judge", {
      ...call,
      system: config.instructions("judge-next"),
      user: `The agent's final reply:\n\n${reply}`,
      accept: (t) => t.trim().length > 0,
    });
    calls.push(result);
    if (result.text) {
      const flat = reply.replace(/\s+/g, " ");
      return result.text
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/^[-*]\s*/, "").replace(/^"(.*)"$/, "$1"))
        .filter((l) => l && l.toLowerCase() !== "none" && flat.includes(l.replace(/\s+/g, " ")));
    }
  }
  const next = pattern(config, "promised.next");
  return prose(reply)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim().replace(/^\*+|\*+$/g, ""))
    .filter((s) => s && next.test(s));
}

/** Stop (foreground): { block } when the reply ends on a promise, or the agent's own work in this session is outstanding. */
export async function onStop(
  config: Config,
  root: string,
  folder: string,
  session: string,
  reply: string,
  call: Omit<CallOptions, "system" | "user" | "accept"> | null = null,
  calls: RoleResult[] = [],
): Promise<{ block: string } | undefined> {
  // While a read-back waits, the hold keeps back the work a send-back would demand (#556: the two locked against each
  // other); the turn ends on the read-back instead.
  if (!ruleOn(config, "no_stop_on_promise") || !reply.trim() || waitsForOwner(config, reply) || isPending(folder)) return undefined;
  const file = join(folder, FILE);
  const state = load<{ sent: string[]; faults_since?: string }>(file, { sent: [] });
  const sent = new Set(state.sent);
  const said = (await promises(config, reply, call, calls)).filter((s) => !sent.has(`said ${hash(s)}`));
  const left = loadBucket(root, "commitments_tasks").filter(
    (i) => i.status === "outstanding" && (i.who ?? i.source.role) === "agent" && i.source.session === session && !sent.has(`item ${i.id}`),
  );
  // A fault the agent found in this session and recorded as a problem, still open: fixing faults found is its standing
  // job, without asking (CLAUDE.md; found 2026-11-26: two such faults were listed as "still open" and the turn ended).
  // Only faults recorded since this check first ran here (faults_since): the 35 left open before it, most fixed and never
  // marked so, are a backlog for the agent to go through, not one send-back.
  const since = state.faults_since ?? new Date().toISOString();
  const faults = loadBucket(root, "problems_corrections").filter(
    // A lesson about how to work stays open and is nothing to fix (reading.ts BucketItem.lesson).
    (i) => i.status === "open" && !i.lesson && ((i as { author?: string }).author ?? i.source.role) === "agent" && i.source.session === session && i.source.at >= since && !sent.has(`item ${i.id}`),
  );
  if (!state.faults_since) save(file, { ...state, faults_since: since });
  if (!said.length && !left.length && !faults.length) return undefined;
  const lines: string[] = [];
  if (faults.length) lines.push(`Sieve (no_stop_on_promise): a fault you found in this session is still open:\n${faults.map((i) => `- ${i.text} [${i.id}]`).join("\n")}\nFixing faults found is the standing job, without asking: fix it now, test first, or say why it can't be done now. If its fix is merged already, saying so settles nothing: settle it with \`sieve problem fixed <id> --by <#PR or commit>\` (it checks the work is merged and is this fault's).`);
  if (said.length) lines.push(`Sieve (no_stop_on_promise): your reply says what you'll do next: ${said.map((s) => `"${s}"`).join(" ")} Do it now: a turn doesn't end on a promise. If it truly can't go on without the owner, say why in one line; a question to them is only about a goal or a permission, and never again about something they put off.`);
  if (left.length) lines.push(`Sieve (no_stop_on_promise): work you said you'd do in this session is still outstanding:\n${left.map((i) => `- ${i.text} [${i.id}]`).join("\n")}\nDo it, or say why it can't be done now (handed to someone, or waiting for the owner). If it is done already, saying so settles nothing: settle it with \`sieve commitment done <id> --by <#PR or commit>\` (it checks the work is merged).`);
  save(file, { faults_since: since, sent: [...state.sent, ...said.map((s) => `said ${hash(s)}`), ...left.map((i) => `item ${i.id}`), ...faults.map((i) => `item ${i.id}`)] });
  return { block: lines.join("\n\n") };
}

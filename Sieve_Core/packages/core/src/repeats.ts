/**
 * The repeat rule (owner, 2026-11-26, r-85697f92; research #564, E0c). Measured over one long session's real hook
 * injections, a quarter were lines the conversation already held: the brief again after a resume (a T3 restart re-runs
 * SessionStart while the conversation keeps the last brief), the same approved-work lines for each file an edit
 * touched, compaction repair's list. A record line ("- " item) Sieve has already given this agent since the last
 * compaction isn't given again (replayed on that session: 17.2% less context, no record id lost from any segment).
 *
 * Only record lines: an instruction matters where it is said (the read-back steps at each owner message), so prose is
 * always given. A heading, or a whole paragraph, left with none of the items it had goes too. Each agent has its own
 * record (a sub-agent's context isn't the main conversation's), and a compaction or /clear starts it afresh, since the
 * conversation no longer holds what was given. Deny and block reasons never pass through here.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { load, save } from "./state.js";

const FILE = "given-lines.json";
const isItem = (line: string) => line.startsWith("- ");
const isHeading = (line: string) => !isItem(line) && /:\s*$/.test(line);
const RECORD_ID = /\[([gqdckp]-[0-9a-f]{8})\]/g;
const idsKey = (agent: string) => `ids:${agent}`;
const hash = (line: string) => createHash("sha1").update(line.trim()).digest("hex").slice(0, 16);

/** The text without the record lines already given to this agent since the last compaction; records the rest as given. */
export function dropRepeats(folder: string, agent: string, text: string): string {
  if (!text) return text;
  const file = join(folder, FILE);
  const state = load<Record<string, string[]>>(file, {});
  const seen = new Set(state[agent] ?? []);
  const added: string[] = [];
  const ids = new Set(state[idsKey(agent)] ?? []);
  const out: string[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    // The heading a line is under is part of what it says: a task moved from outstanding to deferred is news (c-7f5ccd64).
    let heading = "";
    const keep = lines.map((line) => {
      if (isHeading(line)) heading = line.trim();
      if (!isItem(line)) return true;
      const h = hash(`${heading}\n${line}`);
      if (seen.has(h)) return false;
      seen.add(h);
      added.push(h);
      for (const m of line.matchAll(RECORD_ID)) ids.add(m[1]!);
      return true;
    });
    const hadItems = lines.some(isItem);
    if (hadItems && !lines.some((line, i) => isItem(line) && keep[i])) continue;
    // A heading whose items were all given before goes with them.
    lines.forEach((line, i) => {
      if (!isHeading(line)) return;
      let had = false;
      let kept = false;
      for (let j = i + 1; j < lines.length && !isHeading(lines[j]!); j++) {
        if (!isItem(lines[j]!)) continue;
        had = true;
        if (keep[j]) kept = true;
      }
      if (had && !kept) keep[i] = false;
    });
    out.push(lines.filter((_, i) => keep[i]).join("\n"));
  }
  if (added.length) save(file, { ...state, [agent]: [...(state[agent] ?? []), ...added], [idsKey(agent)]: [...ids] });
  return out.join("\n\n");
}

/** The record ids ("[d-1a2b3c4d]") in the lines given to this agent since the last compaction (subscriptions.ts, G6). */
export function givenIds(folder: string, agent: string): Set<string> {
  return new Set(load<Record<string, string[]>>(join(folder, FILE), {})[idsKey(agent)] ?? []);
}

/** After a compaction or /clear the conversation no longer holds what was given: this agent's record starts afresh. */
export function resetRepeats(folder: string, agent: string): void {
  const file = join(folder, FILE);
  const state = load<Record<string, string[]>>(file, {});
  if (!(agent in state) && !(idsKey(agent) in state)) return;
  delete state[agent];
  delete state[idsKey(agent)];
  save(file, state);
}

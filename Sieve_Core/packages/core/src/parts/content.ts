/**
 * Approving the work isn't approving what it says (rule content_readback; owner, 2026-11-25, r-f4d1eec9). Found live
 * that day: the owner confirmed a read-back item "Write the design first, nothing built. I'll write
 * docs/design/visual-atlas.md ... It will cover: <topics>". The agent wrote the design, deciding its placement, the core
 * changes it needs and its experiments itself, then only summarised it; the owner never had a read-back of what it
 * proposed. The hold let every write through (they fell under a confirmed item), and the commit check passed (the
 * commit did match the item's words): nothing looked at whether the content itself had been approved.
 *
 * A change made for an approved item that approves writing a design, plan, proposal, spec, research or the like (the
 * pattern content.writes_proposal) is unreviewed until a read-back naming what it wrote (the file, or its pull request)
 * is confirmed after its last change. Then:
 * - at the end of a turn (a foreground Stop part), a turn that leaves such work unreviewed is sent back to put its
 *   content to the owner as its own read-back, once per version of the work; a reply that is that read-back (it has
 *   the read-back mark and names the file) goes through;
 * - before a merge (records.ts, with merge_when_clean), a pull request carrying such work is stopped until it is
 *   reviewed.
 */
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { noModelHere } from "../claims.js";
import { pattern, type Config } from "../config.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { load, save } from "../state.js";
import { readChanges, type Change } from "./changes.js";
import { approvals } from "./approvals.js";
import { lastReadback } from "./readback.js";
import { ruleOn } from "./records.js";

const FILE = "content.json";

/** Whether an approved item's words approve writing something whose content is a choice (a design, plan, proposal...). */
export function writesProposal(config: Config, text: string): boolean {
  return pattern(config, "content.writes_proposal").test(text.replace(/\*\*|__|`/g, ""));
}

/** What names a piece of work in a read-back: its files (path or name) and its pull requests. */
function refsOf(files: string[], prs: string[]): string[] {
  return [...new Set([...files, ...files.map((f) => basename(f)), ...prs.flatMap((n) => [`#${n}`, `PR ${n}`, `pull request ${n}`])])].map((r) => r.toLowerCase());
}
const names = (text: string, refs: string[]) => {
  const t = text.toLowerCase();
  return refs.some((r) => t.includes(r));
};

export interface Unreviewed {
  item: string;
  itemId: string;
  files: string[];
  /** When its last change was made, and that change's id. */
  last: string;
  lastChange: string;
}

type Call = Omit<CallOptions, "system" | "user" | "accept">;

/**
 * Whether a confirmed read-back that names the work put its content to the owner, or only approved writing or editing
 * it (found live 2026-11-25, on the first run of this rule: a later read-back about two references named "PR #524" and
 * was counted as the owner reviewing the whole research). The judge decides (judge-content.md), once per read-back and
 * version of the work (kept in content-verdicts.json); with no model to ask, it isn't counted: whether the owner
 * approved the content can't be told by patterns.
 */
async function approvesContent(config: Config, root: string, g: Unreviewed, c: { at: string; readback: string }, call: Call | null, calls: RoleResult[]): Promise<boolean> {
  const file = join(root, "content-verdicts.json");
  const key = `${c.at}|${g.itemId}|${g.lastChange}`;
  const known = load<Record<string, boolean>>(file, {});
  if (key in known) return known[key]!;
  if (!call || noModelHere(config, call.home, call.host)) return false;
  const result = await callRole(config, "judge", {
    ...call,
    system: config.instructions("judge-content"),
    user: `The work: ${g.files.join(", ")}, written for the approved item "${g.item}".\n\nThe read-back the owner confirmed (${c.at}):\n${lastReadback(config, c.readback)}`,
    accept: (t) => /^\s*(?:CONTENT|WORK)\b/i.test(t),
  });
  calls.push(result);
  if (!result.text) return false;
  const verdict = /^\s*CONTENT\b/i.test(result.text);
  save(file, { ...load<Record<string, boolean>>(file, {}), [key]: verdict });
  return verdict;
}

/**
 * Whether the owner's clear order, given after the work's last change and naming it, accepts its content as it stands
 * (#554: "merge it" on the design's pull request was stopped here, and its content read back again). The judge decides
 * (judge-content-order.md), once per order and version of the work; with no model to ask, it isn't counted.
 */
async function orderAccepts(config: Config, root: string, g: Unreviewed, o: { id: string; text: string }, call: Call | null, calls: RoleResult[]): Promise<boolean> {
  const file = join(root, "content-verdicts.json");
  const key = `order|${o.id}|${g.itemId}|${g.lastChange}`;
  const known = load<Record<string, boolean>>(file, {});
  if (key in known) return known[key]!;
  if (!call || noModelHere(config, call.home, call.host)) return false;
  const result = await callRole(config, "judge", {
    ...call,
    system: config.instructions("judge-content-order"),
    user: `The work: ${g.files.join(", ")}, written for the approved item "${g.item}".\n\n${o.text}`,
    accept: (t) => /^\s*(?:ACCEPTS|OTHER)\b/i.test(t),
  });
  calls.push(result);
  if (!result.text) return false;
  const verdict = /^\s*ACCEPTS\b/i.test(result.text);
  save(file, { ...load<Record<string, boolean>>(file, {}), [key]: verdict });
  return verdict;
}

/**
 * Whether an item the pattern picked really asks for a document of the agent's own choices (found live at the first
 * Stop after #528: the item that built this rule, "When a read-back item approves writing a design, plan or proposal
 * ...", matched, and its code was sent back as if it were a design). The judge decides (judge-proposal-item.md), once
 * per item's words (kept in content-verdicts.json); with no model, the pattern stands.
 */
async function asksForProposal(config: Config, root: string, text: string, call: Call | null, calls: RoleResult[]): Promise<boolean> {
  if (!writesProposal(config, text)) return false;
  const file = join(root, "content-verdicts.json");
  const key = `item|${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
  const known = load<Record<string, boolean>>(file, {});
  if (key in known) return known[key]!;
  if (!call || noModelHere(config, call.home, call.host)) return true;
  const result = await callRole(config, "judge", {
    ...call,
    system: config.instructions("judge-proposal-item"),
    user: `The approved item: "${text}"`,
    accept: (t) => /^\s*(?:PROPOSAL|OTHER)\b/i.test(t),
  });
  calls.push(result);
  if (!result.text) return true;
  const verdict = /^\s*PROPOSAL\b/i.test(result.text);
  save(file, { ...load<Record<string, boolean>>(file, {}), [key]: verdict });
  return verdict;
}

/**
 * The work among `changes` made for items that approve writing a design, plan or proposal that no read-back, confirmed
 * after its last change and naming it (a file it wrote, or one of `prs`), put to the owner as content (approvesContent).
 */
export async function unreviewed(config: Config, root: string, changes: Change[], prs: string[] = [], call: Call | null = null, calls: RoleResult[] = []): Promise<Unreviewed[]> {
  const groups = new Map<string, Unreviewed>();
  const asks = new Map<string, boolean>();
  for (const c of changes) {
    for (const i of c.for?.items ?? []) {
      // A commitment counts too (found live on #524: the research revision was committed naming a commitment,
      // "Revisit the research and proposal ...", and nothing checked it).
      if (!asks.has(i.text)) asks.set(i.text, await asksForProposal(config, root, i.text, call, calls));
      if (!asks.get(i.text)) continue;
      const key = i.id ?? `${c.for!.readback_at}#${i.number}`;
      const g = groups.get(key) ?? { item: i.text, itemId: key, files: [], last: "", lastChange: "" };
      for (const f of c.files ?? []) if (!g.files.includes(f.path)) g.files.push(f.path);
      if (c.at > g.last) (g.last = c.at), (g.lastChange = c.id);
      groups.set(key, g);
    }
  }
  if (!groups.size) return [];
  // The owner's approvals, one record for every gate (approvals.ts): confirmed read-backs and clear orders (#554).
  const given = approvals(root);
  const open: Unreviewed[] = [];
  for (const g of groups.values()) {
    if (!g.files.length) continue;
    const refs = refsOf(g.files, prs);
    let reviewed = false;
    for (const a of given.filter((x) => x.at > g.last)) {
      if (a.kind === "readback") {
        if (!names(lastReadback(config, a.text), refs)) continue;
        reviewed = await approvesContent(config, root, g, { at: a.at, readback: a.text }, call, calls);
      } else {
        if (!names(a.text, refs)) continue;
        reviewed = await orderAccepts(config, root, g, a, call, calls);
      }
      if (reviewed) break;
    }
    if (!reviewed) open.push(g);
  }
  return open;
}

/** What a merge or a turn is told about unreviewed work. */
export const unreviewedLines = (open: Unreviewed[]) => open.map((g) => `- ${g.files.join(", ")}, written for the approved item "${g.item}"`);

/**
 * Stop (foreground): { block } when work this turn wrote for a write-a-design item hasn't had its own read-back. Only
 * this turn's changes (since `since`, when the turn began; all the session's when it isn't known): work from earlier
 * turns waits for the merge check (found live at the first Stop after #528, which sent back two days of work, some of
 * it parked by the owner).
 */
export async function onStop(config: Config, root: string, folder: string, session: string, reply: string, call: Call | null = null, calls: RoleResult[] = [], since = ""): Promise<{ block: string } | undefined> {
  if (!ruleOn(config, "content_readback")) return undefined;
  const mine = readChanges(root).filter((c) => c.session === session && !c.agent && (!since || c.at >= since));
  const file = join(folder, FILE);
  const state = load<{ sent: string[] }>(file, { sent: [] });
  const mark = pattern(config, "readback.mark");
  const isReadback = reply.split(/\r?\n/).some((l) => mark.test(l.replace(/[*_]/g, "")));
  const open = (await unreviewed(config, root, mine, [], call, calls)).filter((g) => !state.sent.includes(`${g.itemId}:${g.lastChange}`) && !(isReadback && names(lastReadback(config, reply), refsOf(g.files, []))));
  if (!open.length) return undefined;
  save(file, { sent: [...state.sent, ...open.map((g) => `${g.itemId}:${g.lastChange}`)] });
  return {
    block: [
      "Sieve (content_readback: approving the writing isn't approving what it says): this session wrote",
      ...unreviewedLines(open),
      `The owner's yes approved writing it, not its choices, and they haven't had a read-back of what it proposes. Put its content to them now as its own read-back ("Read-back:", numbered, naming ${open.map((g) => basename(g.files[0]!)).join(", ")}), each choice with what approving it will do and what it replaces; nothing it proposes is approved, merged or acted on until they confirm it.`,
    ].join("\n"),
  };
}

/**
 * The approval read-back (owner, 2026-11-20; docs/design/approval-readback.md). When the owner's message answers or
 * approves something the agent asked or proposed, the agent reads back each question with the answer it will act on,
 * what approving it does and what it replaces, and changes nothing until the owner says a plain yes to that read-back.
 * Anything other than a plain yes asks for it again. The patterns and the read-only list are in rules.json, each with
 * the examples it must keep to.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pattern, type Config, type ReadOnlyList, type ReadOnlyPowerShellList } from "../config.js";
import { itemId } from "../ids.js";
import type { Decision } from "../judge.js";
import { load, save } from "../state.js";

/**
 * A read-back the owner confirmed. Its items stay approved until they are replaced by a later confirmed read-back, or
 * the owner withdraws them (owner, 2026-11-23: a question after a confirmed plan had ended it, and every commit naming
 * "item 5" was refused though the work was item 5). An owner's question, thanks or other message doesn't end them, and
 * several confirmed read-backs can be open at once.
 */
export interface Confirmed {
  readback: string;
  owner: string;
  at: string;
  /**
   * When it stopped approving anything, with `ended_why`. Records made until 2026-11-23 carry an `ended` with no
   * `ended_why`: stamped when the owner sent any other message, the rule the owner overruled; such a read-back is open.
   */
  ended?: string;
  ended_why?: "replaced" | "withdrawn";
  /** The confirmed read-back (its `at`) that replaced it. */
  replaced_by?: string;
  /** Items the owner withdrew from it, and when (`by`: "reading" when the reading pass filed the owner's words doing it). */
  withdrawn?: { number: number; at: string; by?: string; quote?: string }[];
  /**
   * Items a later confirmed item took back (readback.item_reverses), or that the reading pass found the owner replaced:
   * no longer approved, and shown as history where their code is. `by`: the item that replaced it (its lasting id), or
   * "reading" with the owner's words.
   */
  replaced_items?: { number: number; at: string; by: string; quote?: string }[];
}

export interface ReadbackState {
  /** The owner's answer waiting for its read-back, and the end of the reply it answers (`before`, for the hold's scope: holdscope.ts). */
  pending: { owner: string; at: string; before?: string } | null;
  confirmed: Confirmed[];
  /**
   * The owner's latest new request (a message that asks for something new: not a yes, a question, thanks or a
   * carry-on). A change made after it is tied to an item of an earlier read-back only by a commit naming the item,
   * not by the agent's words before the change (the reference's L38: edits for a new request were given to the
   * older open item the agent named).
   */
  request?: { owner: string; at: string };
}

/** A confirmed read-back item's lasting id (ids.ts). */
export { itemId } from "../ids.js";

/** An approved item: its number and words, and the item it is a step of (readback.item_parent), when it says so. */
export interface Approved {
  number: number;
  text: string;
  parent?: number;
}

/** The items a read-back approves: its numbered lines, less those it marks still open, with number and text. */
export function approvedList(config: Config, readback: string): Approved[] {
  const item = pattern(config, "readback.item");
  const open = pattern(config, "readback.item_open");
  const parent = pattern(config, "readback.item_parent");
  // Only the reply's last read-back: a reply may hold an earlier one, or numbered lists, above the one confirmed.
  // A numbered line indented deeper than the read-back's items is part of the item above it (found live, 2026-11-26: an
  // item's five alternatives, numbered 1-5, were taken as items, so numbers 1-5 came twice with the same ids).
  const list: Approved[] = [];
  let under: Approved | null = null;
  const lines = itemLines(config, readback);
  for (const { line, top } of lines) {
    if (!top) {
      if (under) under.text += ` ${line.trim().replace(/\*\*|__/g, "")}`;
      continue;
    }
    under = null;
    if (open.test(line)) continue;
    const text = line
      .replace(/^[ \t>*_]*\d+[.)]\s+/, "")
      .replace(/\*\*|__/g, "")
      .trim();
    const of = Number(parent.exec(text)?.slice(1).find(Boolean));
    under = { number: Number(/\d+/.exec(line)?.[0]), text, ...(of ? { parent: of } : {}) };
    list.push(under);
  }
  // A parent is another item of the same read-back; anything else names none.
  for (const i of list) if (i.parent !== undefined && (i.parent === i.number || !list.some((p) => p.number === i.parent))) delete i.parent;
  return list;
}

/** Whether a confirmed read-back still approves its items at `asOf` (now when absent). */
export function isOpen(r: Confirmed, asOf?: string): boolean {
  if (asOf && r.at > asOf) return false;
  return !(r.ended && r.ended_why && (!asOf || r.ended <= asOf));
}

/** A confirmed read-back's items still approved at `asOf`: its items less those the owner withdrew or replaced by then. */
/** The numbers of every item a read-back lists, approved or still open. */
function listedNumbers(config: Config, readback: string): Set<number> {
  return new Set(itemLines(config, readback).filter((l) => l.top).flatMap(({ line }) => {
    const m = /^[ \t>*_]*(\d+)[.)]/.exec(line);
    return m ? [Number(m[1])] : [];
  }));
}

/**
 * The numbered lines of a reply's last read-back, each marked top when it is one of the read-back's items: indented no
 * deeper than the least indented numbered line. Deeper ones are a list inside an item.
 */
function itemLines(config: Config, readback: string): { line: string; top: boolean }[] {
  const item = pattern(config, "readback.item");
  const numbered = lastReadback(config, readback).split("\n").filter((line) => item.test(line));
  const depth = (line: string) => (/^[ \t]*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;
  const least = Math.min(...numbered.map(depth));
  return numbered.map((line) => ({ line, top: depth(line) <= least }));
}

export function openItems(config: Config, r: Confirmed, asOf?: string): Approved[] {
  const gone = new Set([...(r.withdrawn ?? []), ...(r.replaced_items ?? [])].filter((w) => !asOf || w.at <= asOf).map((w) => w.number));
  return approvedList(config, r.readback).filter((i) => !gone.has(i.number));
}

/** What became of a confirmed read-back item: still approved, dropped by the owner, or replaced by a later item. */
export interface ItemStatus {
  id: string;
  number: number;
  text: string;
  readback_at: string;
  status: "approved" | "dropped" | "replaced";
  /** The item or read-back that replaced it (a lasting id, or when that read-back was confirmed), or who filed it. */
  by?: string;
  at?: string;
}

/**
 * Every confirmed read-back item of a session, with what became of it (owner, 2026-11-23, the fix plan's item 5: an
 * approval the owner reversed was still shown as work to keep to). A whole read-back withdrawn drops its items; one
 * replaced by a later read-back that carries its items again leaves them approved there (the later one's own ids), and
 * one it replaced without carrying them is replaced.
 */
export function itemStatuses(config: Config, folder: string): ItemStatus[] {
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  const session = basename(folder);
  const words = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const out: ItemStatus[] = [];
  for (const r of state.confirmed ?? []) {
    const later = r.replaced_by ? state.confirmed.find((c) => c.at === r.replaced_by) : undefined;
    const carried = new Set(later ? approvedList(config, later.readback).map((i) => words(i.text)) : []);
    for (const i of approvedList(config, r.readback)) {
      const base = { id: itemId(session, r.at, i.number), number: i.number, text: i.text, readback_at: r.at };
      const replaced = (r.replaced_items ?? []).find((w) => w.number === i.number);
      const withdrawn = (r.withdrawn ?? []).find((w) => w.number === i.number);
      if (replaced) out.push({ ...base, status: "replaced", by: replaced.by, at: replaced.at });
      else if (withdrawn) out.push({ ...base, status: "dropped", by: withdrawn.by ?? "owner", at: withdrawn.at });
      else if (r.ended && r.ended_why === "withdrawn") out.push({ ...base, status: "dropped", by: "owner", at: r.ended });
      else if (r.ended && r.ended_why === "replaced" && !carried.has(words(i.text))) out.push({ ...base, status: "replaced", by: r.replaced_by, at: r.ended });
      else out.push({ ...base, status: "approved" });
    }
  }
  return out;
}

/** Content words of an item (four letters or more; a possessive's "'s" taken off), for matching one item to another. */
export const itemWords = (text: string) => new Set((text.toLowerCase().replace(/['’]s\b/g, "").match(/[\p{L}\p{N}_]{4,}/gu) ?? []).filter((w) => !COMMON.has(w)));
/** Words too common in items to say two are about the same thing. */
const COMMON = new Set(["with", "that", "this", "from", "into", "then", "when", "only", "also", "each", "every", "make", "take", "back", "dropped", "after", "still", "keep", "decided", "agreed", "your", "earlier", "decision", "instead", "longer", "item", "items", "step", "part"]);

/**
 * Whether item `a` names item `b` (the earlier one): they share at least two content words, and at least half of `b`'s.
 * Two, so a single shared word ("cache", "alpha") never joins two items; half, so a long item doesn't name every short
 * one it happens to share words with.
 */
export function namesItem(a: string, b: string): boolean {
  const mine = itemWords(a);
  const theirs = [...itemWords(b)];
  const shared = theirs.filter((w) => mine.has(w)).length;
  return shared >= 2 && shared * 2 >= theirs.length;
}

/**
 * At a confirmation: earlier approved items the new read-back's items take back (readback.item_reverses, naming them),
 * marked replaced by the item that does; and current decisions its items say they carry out (readback.refers_back),
 * tied to those items. The second writes the Decisions bucket (the session folder's parent holds the buckets).
 */
function settleEarlier(config: Config, folder: string, state: ReadbackState, entry: Confirmed, now: string): string[] {
  const told: string[] = [];
  const session = basename(folder);
  const fresh = approvedList(config, entry.readback);
  const reverses = pattern(config, "readback.item_reverses");
  for (const item of fresh.filter((i) => reverses.test(i.text))) {
    // What an item takes back is what its taking-back sentences name, not every word of the item: the rest of a long item
    // shares a repo's routine words ("merged when its records are clean") with unrelated earlier items (c-35b8f986).
    const takesBack = item.text
      .split(/(?<=[.;!?])\s+|\n+/)
      .filter((s) => reverses.test(s))
      .join(" ");
    for (const r of state.confirmed.filter((c) => c !== entry && isOpen(c))) {
      for (const old of openItems(config, r)) {
        if (!namesItem(takesBack, old.text)) continue;
        (r.replaced_items ??= []).push({ number: old.number, at: now, by: itemId(session, entry.at, item.number) });
        told.push(`item ${old.number} of the read-back confirmed ${r.at} ("${old.text}") is replaced by new item ${item.number} ("${item.text}"): no longer approved`);
      }
    }
  }
  const refers = pattern(config, "readback.refers_back");
  const back = fresh.filter((i) => refers.test(i.text));
  if (back.length) {
    const path = join(dirname(folder), "buckets", "decisions.json");
    const bucket = load<{ items: { id: string; text: string; status: string; readback_items?: { id: string; readback_at: string; number: number; how?: string }[] }[] }>(path, { items: [] });
    let tied = false;
    for (const item of back) {
      const id = itemId(session, entry.at, item.number);
      const words = itemWords(item.text.replace(refers, " "));
      const scored = bucket.items.filter((d) => d.status === "current").map((d) => ({ d, shared: [...itemWords(d.text)].filter((w) => words.has(w)).length }));
      const best = Math.max(0, ...scored.map((s) => s.shared));
      if (best < 2) continue;
      for (const { d } of scored.filter((s) => s.shared === best)) {
        if (d.readback_items?.some((t) => t.id === id)) continue;
        (d.readback_items ??= []).push({ id, readback_at: entry.at, number: item.number, how: "refers back" });
        tied = true;
        told.push(`new item ${item.number} carries out decision ${d.id} ("${d.text}"), which it refers back to`);
      }
    }
    if (tied) save(path, bucket);
  }
  return told;
}

/**
 * The reading pass found the owner's words dropping or replacing an approved item of this session: it is marked so.
 * False when the item isn't one of this session's approved items.
 */
export function settleItem(config: Config, folder: string, id: string, status: "dropped" | "replaced", now: string, quote: string): boolean {
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  const session = basename(folder);
  for (const r of state.confirmed ?? []) {
    const item = openItems(config, r).find((i) => itemId(session, r.at, i.number) === id.toLowerCase());
    if (!item) continue;
    if (status === "dropped") (r.withdrawn ??= []).push({ number: item.number, at: now, by: "reading", quote });
    else (r.replaced_items ??= []).push({ number: item.number, at: now, by: "reading", quote });
    save(file(folder), state);
    return true;
  }
  return false;
}

/** An item a text names, resolved to the confirmed read-back it is in. */
export interface NamedItem extends Approved {
  id: string;
  readback_at: string;
}

export interface Resolved {
  items: NamedItem[];
  /** Numbers no open read-back approves. */
  stray: number[];
  /** Numbers only read-backs confirmed before `since` approve (the owner made a new request after them). */
  older: { number: number; readback_at: string }[];
  /** How an ambiguous number was settled, for the record. */
  notes: string[];
}

/**
 * The approved items a text names by number ("item 5") or by lasting id (r-...), among the session's open confirmed
 * read-backs at `asOf`. A number in several of them is the latest one's, and the record says so (owner, 2026-11-23);
 * an item's lasting id names exactly one. With `since`, read-backs confirmed before it don't take numbers (they go to
 * `older`). Each item brings the items it is a step of (readback.item_parent).
 */
export function resolveItems(config: Config, folder: string, numbers: number[], ids: string[], options: { asOf?: string; since?: string; bare?: Set<number> } = {}): Resolved {
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  const session = basename(folder);
  const open = (state.confirmed ?? []).filter((r) => isOpen(r, options.asOf)).map((r) => ({ r, items: openItems(config, r, options.asOf) }));
  const out: Resolved = { items: [], stray: [], older: [], notes: [] };
  const add = (r: Confirmed, i: Approved, list: Approved[], seen = new Set<number>()) => {
    const id = itemId(session, r.at, i.number);
    if (!out.items.some((x) => x.id === id)) out.items.push({ ...i, id, readback_at: r.at });
    const parent = i.parent !== undefined && !seen.has(i.parent) ? list.find((p) => p.number === i.parent) : undefined;
    if (parent) add(r, parent, list, seen.add(i.number));
  };
  const wanted = new Set(ids.map((x) => x.toLowerCase()));
  for (const { r, items } of open) for (const i of items) if (wanted.has(itemId(session, r.at, i.number))) add(r, i, items);
  for (const n of numbers) {
    // A number the latest open read-back lists is that read-back's, approved or not (p-06bab83d: "item 2" listed there
    // as still open fell through to the day before's approved item 2, and the commit was judged against other work).
    const lister = open.filter((o) => listedNumbers(config, o.r.readback).has(n)).at(-1);
    if (lister && !lister.items.some((i) => i.number === n) && !(options.since && lister.r.at < options.since)) {
      out.notes.push(`item ${n} of the latest read-back that lists it (confirmed ${lister.r.at}) is still open there, not approved, so it names nothing approved`);
      continue;
    }
    const having = open.filter((o) => o.items.some((i) => i.number === n));
    const recent = options.since ? having.filter((o) => o.r.at >= options.since!) : having;
    const latest = recent.at(-1);
    if (!latest) {
      if (having.length) out.older.push({ number: n, readback_at: having.at(-1)!.r.at });
      // A bare "#N" that no open read-back lists at all, approved or not: a pull request or issue number (bareNumbers),
      // not a stray item.
      else if (!options.bare?.has(n) || open.some((o) => listedNumbers(config, o.r.readback).has(n))) out.stray.push(n);
      continue;
    }
    if (recent.length > 1) out.notes.push(`item ${n} is in ${recent.length} open read-backs; taken from the latest, confirmed ${latest.r.at}`);
    add(latest.r, latest.items.find((i) => i.number === n)!, latest.items);
  }
  return out;
}

/** Whether a later confirmed read-back replaces an earlier one: it carries every item the earlier still approves, or says it replaces it. */
function replaces(config: Config, later: Confirmed, earlier: Confirmed): boolean {
  const words = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const now = new Set(approvedList(config, later.readback).map((i) => words(i.text)));
  const before = openItems(config, earlier);
  if (before.length && before.every((i) => now.has(words(i.text)))) return true;
  return pattern(config, "readback.replaces").test(prose(lastReadback(config, later.readback)));
}

/** The reply's last read-back, from its "Read-back:" mark on (the whole reply when it has none). */
export function lastReadback(config: Config, reply: string): string {
  const lines = reply.split("\n");
  const mark = pattern(config, "readback.mark");
  for (let i = lines.length - 1; i >= 0; i--) if (mark.test(lines[i] as string)) return lines.slice(i).join("\n");
  return reply;
}

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const EMPTY: ReadbackState = { pending: null, confirmed: [] };

export const HOLD =
  "The owner's answer hasn't been confirmed yet (their read-back rule): change nothing until it is. " +
  'Reply with the read-back (start it with a line "Read-back:") and wait for the owner\'s yes.';

/** The hold as a sub-agent started after the read-back began is told it: it can't get the owner's yes itself. */
export const SUBAGENT_HOLD =
  "This change waits for the owner to confirm a read-back in the main conversation, which a sub-agent can't do. " +
  "Make no change that depends on it: finish what you can by reading, and say in your report which change waits for that confirmation.";

const file = (folder: string) => join(folder, "readback.json");

/** The reply's prose: code blocks, inline code and quotations taken out, so a "?" in them asks nothing. */
export function prose(text: string): string {
  return text.replace(/```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, " ");
}

/**
 * The read-back instructions, with the impact lines only when the settings keep them: "readback" after the owner's
 * answer, "readback-upfront" at the start of a session (the read-back written into the agent's first reply, so a yes
 * confirms it in one round; owner, 2026-11-22).
 */
export function instructions(config: Config, name: "readback" | "readback-upfront" = "readback"): string {
  const impact = config.settings.readback.impact;
  return config
    .instructions(name)
    .split("\n")
    .filter((line) => impact || !line.startsWith("[impact] "))
    .map((line) => line.replace(/^\[impact\] /, ""))
    .join("\n")
    .trim();
}

/** After a read-back, a message the judge reads as about something else: the read-back still waits, changes stay held. */
export const NOT_AN_ANSWER =
  "The owner's message doesn't answer your read-back (the judge read it as about something else): don't read it back as " +
  "their answer. Your read-back still waits for the owner, and changes stay held until they confirm a read-back. Reply " +
  "to what the message says; if it asks for work that changes files, put that work into a read-back.";

export const STILL_WAITS =
  "The owner asked a question; answer it. The earlier answer still waits for the owner to confirm your read-back, " +
  "so changes stay held until they do.";

/**
 * The owner's message only asks: a question of their own, with nothing in it that answers or chooses. An opening
 * acknowledgement ("ok what's next?") is no answer (the reference's S124).
 */
function ownerOnlyAsks(config: Config, prompt: string): boolean {
  const text = prompt.trim().replace(pattern(config, "readback.owner_ack"), "");
  return pattern(config, "readback.owner_asks").test(text) && !pattern(config, "readback.owner_answers").test(text);
}

/** Content words of a text (four letters or more), for telling whether a yes's words are about the read-back. */
const content = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}_]{4,}/gu) ?? []);

/**
 * The owner's whole message is a plain yes to the read-back: a yes, with nothing after it, or only words that carry it
 * on (readback.yes_continues: "go ahead and do it", "wire it in") or that are about the read-back's own items. A yes
 * followed by a new request ("ok, add retries to fetch()") is not a yes to a read-back about something else (the
 * reference's S131).
 */
function plainYes(config: Config, text: string, readback = ""): boolean {
  const said = text.replace(/\s+/g, " ").trim();
  const yes = pattern(config, "readback.plain_yes").exec(said);
  if (!yes || pattern(config, "readback.not_plain_yes").test(said)) return false;
  const rest = said.slice(yes.index + yes[0].length).replace(/^[\s,.;:!-]+/, "").trim();
  if (!/[\p{L}\p{N}]/u.test(rest) || pattern(config, "readback.yes_continues").test(rest)) return true;
  const about = content(lastReadback(config, readback));
  return [...content(rest)].some((w) => about.has(w));
}

/** How many numbered items a read-back approves: its numbered lines, less those it marks still open. */
export function approvedItems(config: Config, readback: string): number {
  const item = pattern(config, "readback.item");
  const open = pattern(config, "readback.item_open");
  return lastReadback(config, readback).split("\n").filter((line) => item.test(line) && !open.test(line)).length;
}

/** Whether the owner has confirmed a read-back earlier in this session. */
export function confirmedBefore(folder: string): boolean {
  return load<ReadbackState>(file(folder), structuredClone(EMPTY)).confirmed.length > 0;
}

/** Whether a read-back is waiting for the owner's yes in this session. */
export function isPending(folder: string): boolean {
  return load<ReadbackState>(file(folder), structuredClone(EMPTY)).pending !== null;
}

/** Whether this read-back (a reply's text) is in one the owner already confirmed in this session. */
export function wasConfirmed(folder: string, readback: string): boolean {
  const text = readback.trim();
  return load<ReadbackState>(file(folder), structuredClone(EMPTY)).confirmed.some((c) => c.readback.includes(text) || text.includes(c.readback.trim()));
}

/**
 * Whether the owner's last `count` messages (judged.jsonl) answered nothing: they only asked (question), set something
 * aside (aside), or were about something else (other), so a read-back given before them is still unanswered (found
 * live, 2026-11-25: "wwud" before a yes; and later a message meant for another chat, "ignore that wrong chat" and "fix
 * them" before "accept all", which was then taken as a go-ahead on older work). An answer or a confirmation in between
 * ends it. None logged: no.
 */
export function onlyAskedSince(folder: string, count: number): boolean {
  if (count < 1) return false;
  let lines: string[];
  try {
    lines = readFileSync(join(folder, "judged.jsonl"), "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return false;
  }
  const last = lines.slice(-count);
  if (last.length < count) return false;
  return last.every((l) => {
    try {
      return ["question", "aside", "other"].includes(String((JSON.parse(l) as { category?: unknown }).category));
    } catch {
      return false;
    }
  });
}

/**
 * What the owner's message does, by the patterns: confirms the read-back, answers or approves something, only asks,
 * or none of these. The judge (judge.ts) gives the same four when a model reads it instead.
 */
export function patternDecision(config: Config, before: string, prompt: string): Decision {
  if (pattern(config, "readback.mark").test(before) && plainYes(config, prompt, before)) return "confirm";
  // The owner asking a question of their own is not an answer, whatever the agent's last reply asked (old fault,
  // 2026-11-20: "whats in claude.md so far?" was read back as an approval).
  if (ownerOnlyAsks(config, prompt)) return "question";
  const said = prompt.replace(/\s+/g, " ").trim();
  // An owner reporting what they did on their side ("the keys are now in my .env") prompts work, so it is read back
  // like an answer (the reference's L41, S132: such a statement was "other", and the edits it led to had no reason).
  const answering =
    pattern(config, "readback.mark").test(before) ||
    pattern(config, "readback.asks").test(prose(before)) ||
    pattern(config, "readback.awaits").test(prose(before)) ||
    pattern(config, "readback.approves").test(said) ||
    pattern(config, "readback.owner_reports").test(said);
  return answering ? "answer" : "other";
}

/** The item numbers a text names, by each mention in order (changes.item_ref: "item 2", "for 1 and 3", "#4"). */
export function itemNumbers(config: Config, text: string): number[][] {
  const ref = pattern(config, "changes.item_ref");
  const all = new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`);
  return [...text.matchAll(all)].map((m) => (m[0].match(/\d+/g) ?? []).map(Number));
}

/**
 * The numbers a text names only as a bare "#N" (never as "item N", "for N" or "re N"). Such a number that no open
 * read-back has as an item names a pull request or an issue, GitHub's way of naming them, not a stray item (found live
 * 2026-11-24: "the #491 pull call", "Review of #498:" and "#491 moved the bin" were each said to name an item).
 */
export function bareNumbers(config: Config, text: string): Set<number> {
  const ref = pattern(config, "changes.item_ref");
  const all = new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`);
  const bare = new Set<number>();
  const named = new Set<number>();
  for (const m of text.matchAll(all)) for (const n of (m[0].match(/\d+/g) ?? []).map(Number)) (m[0].startsWith("#") ? bare : named).add(n);
  return new Set([...bare].filter((n) => !named.has(n)));
}

/** The lasting item ids (r-...) a text names. */
export function itemIds(text: string): string[] {
  return [...new Set((text.match(/\br-[0-9a-f]{8}\b/gi) ?? []).map((s) => s.toLowerCase()))];
}

/** The items of the latest open read-back that a withdrawal names, or all of them ("cancel that"). */
function withdraw(config: Config, state: ReadbackState, prompt: string, now: string): string {
  const open = state.confirmed.filter((r) => isOpen(r));
  const numbers = itemNumbers(config, prompt).flat();
  if (!open.length) return "";
  if (!numbers.length) {
    const last = open.at(-1)!;
    last.ended = now;
    last.ended_why = "withdrawn";
    return `The owner withdrew the read-back they confirmed ${last.at}: its items are no longer approved, and nothing may be tied to them from now on.`;
  }
  const done: number[] = [];
  for (const n of numbers) {
    const r = open.filter((o) => openItems(config, o).some((i) => i.number === n)).at(-1);
    if (!r) continue;
    (r.withdrawn ??= []).push({ number: n, at: now });
    done.push(n);
  }
  return done.length ? `The owner withdrew item${done.length > 1 ? "s" : ""} ${done.join(", ")}: no longer approved, and nothing may be tied to ${done.length > 1 ? "them" : "it"} from now on.` : "";
}

/** The items' lasting ids, when an item number is in more than one open read-back, so the agent can name the one meant. */
function idsWhenAmbiguous(config: Config, folder: string, state: ReadbackState, latest: Confirmed): string {
  const others = state.confirmed.filter((r) => r !== latest && isOpen(r));
  const mine = openItems(config, latest);
  const shared = mine.filter((i) => others.some((r) => openItems(config, r).some((o) => o.number === i.number)));
  if (!shared.length) return "";
  const session = basename(folder);
  const list = mine.map((i) => `item ${i.number} = ${itemId(session, latest.at, i.number)}`).join(", ");
  return ` Another confirmed read-back is still open with the same item numbers: "item N" now means this read-back's item N; to name an item of the other one, use its id. This one's ids: ${list}.`;
}

/**
 * UserPromptSubmit: the read-back's step for this owner message, given what it does (from the judge, or the patterns
 * when none is given). Returns the text for the agent, or "".
 */
export function onPrompt(config: Config, folder: string, before: string, prompt: string, now: string, decision?: Decision): string {
  const told = decidePrompt(config, folder, before, prompt, now, decision);
  // Each decision is logged (found by the audit of 2026-11-24: only the latest request was kept, so whether each owner
  // message was judged right could only be guessed): what decided it, its category, and whether a read-back then waits.
  if (config.settings.readback.enabled) {
    try {
      mkdirSync(folder, { recursive: true });
      appendFileSync(join(folder, "judged.jsonl"), `${JSON.stringify({ at: now, owner: prompt, by: decision ? "judge" : "patterns", category: decision ?? patternDecision(config, before, prompt), waits: isPending(folder), told: told.slice(0, 200) })}\n`);
    } catch {
      // The log is for audits; a failed write changes nothing the owner sees.
    }
  }
  return told;
}

function decidePrompt(config: Config, folder: string, before: string, prompt: string, now: string, decision?: Decision): string {
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  if (!config.settings.readback.enabled) {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return "";
  }
  const shown = pattern(config, "readback.mark").test(before);
  let does = decision ?? patternDecision(config, before, prompt);
  // A yes with no read-back to confirm answers whatever was asked; after a read-back, anything but a yes or a
  // question of the owner's own asks for the read-back again. The exception is a go-ahead on work already confirmed,
  // with a confirmed read-back still open (d-956c63e3): from the judge, when the agent reports the work confirmed and
  // waiting for the word (found live, 2026-11-22: a fourth read-back was asked for); and, whatever the judge or the
  // patterns said, a message that only says to resume or carry on (readback.resume; found live, 2026-11-23: after the
  // owner interrupted running work, "continue" was read as an answer and changes were held until a second confirm).
  const open = state.confirmed.filter((r) => isOpen(r));
  const resume = !shown && open.length > 0 && pattern(config, "readback.resume").test(prompt.trim());
  const goAhead = !shown && open.length > 0 && ((does === "confirm" && decision === "confirm") || resume);
  if (goAhead) {
    // It carries on the confirmed read-backs as they stand: nothing is added to them, and the agent's words name
    // their items again, as before any new request the owner made since.
    const { request: _passed, ...rest } = state;
    save(file(folder), { ...rest, pending: null });
    return "The owner gave the go-ahead on work they already confirmed. Do that work now, exactly as it was confirmed; ask for no further read-back. It approves nothing new: anything you proposed since that read-back still needs its own.";
  }
  // The judge's yes with no read-back in the reply to confirm (it pointed back to one, or said one still waits) is a clear
  // order to go ahead (#552: "accept all", "confirm" were read back again); the patterns' yes, as before, an answer.
  if (does === "confirm" && !shown) does = decision === "confirm" ? "order" : "answer";
  // After a read-back, a message the judge reads as about something else holds changes as an answer would, so nothing
  // it asks for changes files without a confirmed read-back; but the agent is told what the judge found, not that the
  // owner answered (found live, 2026-11-25: a message meant for another chat, then "ignore that wrong chat", were each
  // passed on as answering the read-back, with the instruction to read their answers back).
  const unrelated = does === "other" && shown && decision === "other";
  if (does === "other" && shown) does = "answer";
  if (does === "confirm") {
    const readback = before;
    const entry: Confirmed = { readback, owner: prompt, at: now };
    // A read-back whose items this one carries again, or that it says it replaces, is replaced; any other stays open.
    for (const r of open) {
      if (!replaces(config, entry, r)) continue;
      r.ended = now;
      r.ended_why = "replaced";
      r.replaced_by = now;
    }
    state.confirmed.push(entry);
    // Earlier items it takes back are replaced; decisions it says it carries out are tied to it.
    const settled = settleEarlier(config, folder, state, entry, now);
    save(file(folder), { ...state, pending: null });
    const several = approvedItems(config, before) > 1 ? " Several items are approved: when you report, say which item (by its number) each change is for." : "";
    const record = settled.length ? ` Sieve recorded: ${settled.join("; ")}.` : "";
    return `The owner confirmed your read-back. Act on exactly the answers listed in it; anything it marked still open stays open.${several}${idsWhenAmbiguous(config, folder, state, entry)}${record} If their message also asks something, answer that as well.`;
  }
  // Nothing else ends a confirmed read-back, except the owner withdrawing it (owner, 2026-11-23). A withdrawal is read
  // only when no read-back is shown or waiting: then "cancel that" is about the answer being read back.
  const said: string[] = [];
  if (!shown && !state.pending && pattern(config, "readback.owner_withdraws").test(prompt.trim())) {
    const told = withdraw(config, state, prompt, now);
    if (told) said.push(told);
  }
  // A new request from the owner: changes after it are tied to an earlier read-back's items only by a commit.
  const request = (does === "other" || does === "answer") && !said.length && !pattern(config, "readback.owner_no_request").test(prompt.trim());
  if (request) state.request = { owner: prompt, at: now };
  if (request || said.length) save(file(folder), state);
  const tell = (text: string) => [...said, text].filter(Boolean).join("\n\n");
  // A clear order (the judge only; owner, 2026-11-26, #551): acted on now, with no read-back. It is filed as the owner's
  // commitment, so the work's commits have a reason to name. A read-back already waiting stays held: the order doesn't
  // answer it.
  if (does === "order" && (decision === "order" || decision === "confirm")) {
    const id = fileOrder(config, folder, before, prompt, now);
    const waits = state.pending ? " A read-back that waited before it still waits: changes stay held until the owner answers it." : "";
    return tell(`The owner gave a clear order: do it now, with no read-back. Sieve filed it as ${id}: name it in the commits for this work.${waits} If doing it turns out to need something they didn't say (a choice between ways, deleting, publishing, rewriting history or overruling a decision), ask then, as a finished read-back.`);
  }
  // Set aside for work that changes nothing (the judge only): nothing to read back yet, and nothing held.
  if (does === "aside") {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return tell("The owner set your proposal (or part of it) aside for now, or put it off: nothing is held, and nothing in it is approved. Do whatever else they asked, if anything; when you propose it again, write the read-back again.");
  }
  // A read-back already waiting stays held while the owner asks.
  if (does === "question") return tell(state.pending ? STILL_WAITS : "");
  if (does === "other" || said.length) {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return tell("");
  }
  save(file(folder), { ...state, pending: { owner: prompt, at: now, before: before.trim() } });
  return unrelated ? NOT_AN_ANSWER : instructions(config);
}

/**
 * Files the owner's clear order as an open commitment in the commitments bucket (the state root's buckets folder), with
 * the end of the agent's reply it answers when it is a yes to something there, and returns its id.
 */
function fileOrder(config: Config, folder: string, before: string, prompt: string, now: string): string {
  const root = dirname(folder);
  const path = join(root, "buckets", "commitments_tasks.json");
  const items = load<{ items?: unknown[] }>(path, {}).items ?? [];
  const id = `c-${createHash("sha1").update(`${prompt}\n${now}`).digest("hex").slice(0, 8)}`;
  const reply = prose(before).replace(/\s+/g, " ").trim();
  const asked = reply.length > 400 ? `…${reply.slice(-400)}` : reply;
  const text = `The owner's order: "${prompt.trim()}"${asked ? `, answering the agent's "${asked}"` : ""}`;
  const session = basename(folder);
  const item = { id, text, status: "outstanding", quote: prompt.trim(), who: "agent", author: "owner", source: { session, role: "owner", at: now }, history: [{ at: now, status: "outstanding", session, quote: prompt.trim() }] };
  save(path, { items: [...items, item] });
  return id;
}

/** How often the read-back asked the owner again in a session, from its judged.jsonl (#559). */
export interface ReadbackStats {
  session: string;
  /** The owner's messages judged. */
  owner: number;
  /** Of them, the ones after which Sieve asked for a read-back and held changes. */
  asked: number;
  /** Of them, the clear orders acted on with no read-back. */
  orders: number;
}

/** The read-back's figures for the session whose judged.jsonl changed last under the state root, or null with none. */
export function readbackStats(root: string): ReadbackStats | null {
  let latest: { session: string; at: number } | null = null;
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return null;
  }
  for (const name of names) {
    try {
      const at = statSync(join(root, name, "judged.jsonl")).mtimeMs;
      if (!latest || at > latest.at) latest = { session: name, at };
    } catch {
      // no judged.jsonl in this folder
    }
  }
  if (!latest) return null;
  const stats: ReadbackStats = { session: latest.session, owner: 0, asked: 0, orders: 0 };
  let waited = false;
  for (const line of readFileSync(join(root, latest.session, "judged.jsonl"), "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line) as { told?: string; waits?: boolean };
      stats.owner++;
      // A read-back asked for: one waits after this message and none waited before it.
      if (j.waits && !waited) stats.asked++;
      waited = j.waits === true;
      if (/clear order/.test(j.told ?? "")) stats.orders++;
    } catch {
      // a damaged line is left out
    }
  }
  return stats;
}

/** SessionStart: ask the agent to write the read-back into its first reply (owner, 2026-11-22). */
export function onStart(config: Config): string {
  return config.settings.readback.enabled ? instructions(config, "readback-upfront") : "";
}

/**
 * Whether a call is work the owner already confirmed, so the hold on a later answer doesn't cover it (owner, 2026-11-26,
 * read-back r-43b46971: while "524 confirmed parked" waited for its read-back, merging the visual build's confirmed
 * pull requests was held too). The call's description names the lasting id of an item of a confirmed read-back that
 * still stands (an id only the owner's yes creates; an item number alone is ambiguous with the waiting answer's), and
 * the waiting answer doesn't name that item: an answer about it may change it, so then it waits.
 */
function confirmedWork(config: Config, folder: string, state: ReadbackState, description: string): boolean {
  const named = itemIds(description);
  if (!named.length || !state.pending) return false;
  const session = basename(folder);
  const waiting = state.pending.owner ?? "";
  const waitingIds = new Set(itemIds(waiting));
  const waitingNumbers = new Set(itemNumbers(config, waiting).flat());
  return state.confirmed
    .filter((r) => isOpen(r))
    .some((r) =>
      openItems(config, r).some((i) => {
        const id = itemId(session, r.at, i.number);
        return named.includes(id) && !waitingIds.has(id) && !(r === state.confirmed.filter((x) => isOpen(x)).at(-1) && waitingNumbers.has(i.number));
      }),
    );
}

/** PreToolUse: the reason to hold this call while a read-back waits, or null. */
export function onTool(config: Config, folder: string, tool: string, input: Record<string, unknown>, project?: string, agent?: string, now = new Date().toISOString(), id = ""): string | null {
  if (!config.settings.readback.enabled) return null;
  // When each sub-agent was first seen at work (found live, 2026-11-24: a sub-agent building confirmed work was held by
  // a read-back the main conversation began waiting on later). One already at work before the read-back began carries
  // earlier work and isn't held; one first seen after it is (it may carry the unconfirmed answer). A sub-agent first
  // seen late is held, the cautious way round.
  let since: string | undefined;
  if (agent) {
    const seenFile = join(folder, "agents-seen.json");
    const seen = load<Record<string, string>>(seenFile, {});
    if (!seen[agent]) {
      seen[agent] = now;
      save(seenFile, seen);
    }
    since = seen[agent];
  }
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  if (!state.pending) return null;
  if (since && since < state.pending.at) return null;
  const hold = agent ? SUBAGENT_HOLD : HOLD;
  if (confirmedWork(config, folder, state, String(input.description ?? ""))) return null;
  // Notes written into the temp folder, outside the project, change nothing the read-back is about (found live,
  // 2026-11-23: a researcher's scratch notes were held).
  if (project && EDIT_TOOLS.has(tool) && scratchFile(String(input.file_path ?? input.notebook_path ?? ""), project)) return null;
  const list = config.rules.lists["readback.read_only"];
  const ps = config.rules.lists["readback.read_only_powershell"];
  if (!changesFiles(tool, input, list, ps)) return null;
  // A test run passes too (owner, 2026-11-23: the hold is on changes; running tests in a way that writes nothing that
  // is tracked passes), until one run since the read-back began is on record as having changed files: then the runs
  // here do write, and wait like any change. The change record (changes.ts) still snapshots each run.
  if (!changesFiles(tool, input, list, ps, true)) {
    const wrote = sessionLines(folder).find((c) => c.at >= state.pending!.at && (c.files ?? []).length && (c.tool === "Bash" || c.tool === "PowerShell") && testRun(c.tool, c.input ?? "", list, ps));
    if (!wrote) return null;
    return `${hold}\nTest runs wait too: one since the read-back began changed files (${(wrote.files ?? []).map((f) => f.path).join(", ")}).`;
  }
  // A command Sieve can't tell (a script, a program not on the list) that isn't known to write, publish or push is let
  // through, and the change record measures it: what it changed in the project is put back after it (changes.ts,
  // putBack), and the agent is told (#555: of 23 holds, 19 stopped commands that only read). Only with the change
  // record on, which snapshots the call; without it, held as before.
  if (id && config.settings.changes?.enabled && (tool === "Bash" || tool === "PowerShell") && !changesFiles(tool, input, list, ps, true, true)) {
    const path = join(folder, UNSURE);
    save(path, { ...load<Record<string, string>>(path, {}), [id]: now });
    return null;
  }
  return hold;
}

/** The calls the hold let through unsure while a read-back waited (tool_use_id -> when), for the change record to measure. */
export const UNSURE = "readback-unsure.json";

/** Whether a shell command only reads and runs tests (readback.read_only's test_runs), with at least one test run. */
function testRun(tool: string, command: string, list: ReadOnlyList, ps: ReadOnlyPowerShellList): boolean {
  const input = { command };
  return changesFiles(tool, input, list, ps) && !changesFiles(tool, input, list, ps, true);
}

/** The session's change records (changes.jsonl), as far as the hold needs them. */
export function sessionLines(folder: string): { at: string; id?: string; tool?: string; input?: string; files?: { path: string }[]; note?: string; pull?: unknown; put_back?: string[] }[] {
  let text = "";
  try {
    text = readFileSync(join(folder, "changes.jsonl"), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}

/** A file in the system's temp folder that isn't inside the project. */
function scratchFile(path: string, project: string): boolean {
  if (!path || !isAbsolute(path)) return false;
  const inside = (dir: string) => {
    const rel = relative(resolve(dir), resolve(path));
    return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
  };
  return inside(tmpdir()) && !inside(project);
}

/**
 * Whether a call can change files. A PowerShell command counts as a change unless `ps` is given and it only reads.
 * With `tests`, a test run (readback.read_only's test_runs) counts as reading, for the hold only.
 */
export function changesFiles(tool: string, input: Record<string, unknown>, list: ReadOnlyList, ps?: ReadOnlyPowerShellList, tests = false, unknown = false): boolean {
  if (EDIT_TOOLS.has(tool)) return true;
  if (tool === "Bash") return !readOnly(String(input.command ?? ""), list, tests, unknown);
  if (tool === "PowerShell") return !ps || !readOnlyPowerShell(String(input.command ?? ""), ps, list, tests, unknown);
  return false;
}

/**
 * Programs that write, delete, install, publish or stop things by what they are: held while a read-back waits even when
 * an unknown command is let through to be measured (#555). Everything else not on the read-only list is unknown.
 */
const WRITERS = new Set([
  "rm", "rmdir", "mv", "cp", "mkdir", "touch", "tee", "ln", "chmod", "chown", "chgrp", "truncate", "dd", "install", "rsync", "scp",
  "npm", "npx", "pnpm", "yarn", "pip", "pip3", "cargo", "make", "docker", "kubectl", "kill", "pkill", "killall", "taskkill",
  "shutdown", "reboot", "patch", "unzip", "tar", "wget", "del", "erase", "copy", "move", "ren", "rename", "xcopy", "robocopy",
]);

/** curl that sends data, uploads, changes the method or writes a file (curl only reading a URL to its output is unknown, and measured). */
function curlWrites(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (/^(?:-d|--data.*|-F|--form.*|-T|--upload-file|-O|--remote-name.*|--json)$/.test(a)) return true;
    if (/^-[a-zA-Z]*[dFTO]/.test(a) && !a.startsWith("--")) return true;
    if (a === "-o" || a === "--output") {
      if (!SAFE_TARGET.test(args[i + 1] ?? "") && args[i + 1] !== "-") return true;
      i++;
    } else if (a === "-X" || a === "--request") {
      if (!/^(?:GET|HEAD)$/i.test(args[i + 1] ?? "")) return true;
      i++;
    }
  }
  return false;
}

/** PowerShell verbs that write, delete, start or stop things: held even when unknown commands are measured. */
const PS_WRITE_VERBS = new Set(["set", "add", "new", "remove", "move", "copy", "rename", "clear", "out", "export", "start", "stop", "restart", "install", "uninstall", "update", "expand", "compress", "invoke", "push", "publish", "register", "unregister", "enable", "disable", "suspend", "resume", "write"]);
const PS_WRITE_OK = new Set(["write-output", "write-host", "write-verbose", "write-warning", "write-error", "write-information", "write-debug", "write-progress", "out-null", "out-string", "out-host", "out-default"]);

// ---------------------------------------------------------------------------------------------- shell commands

/** Split a command line into segments (on ; && || | & and new lines) and words, keeping quoted text whole. Returns
 * null for anything not understood (an unclosed quote), which is then held. Substitutions are lifted out before
 * (liftSubstitutions); what is left of them is quoted text. */
function parse(command: string): string[][] | null {
  const segments: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] !== ">" && command[i - 1] !== ">")) {
      endSegment();
    } else if (c === " " || c === "\t") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (quote) return null;
  endSegment();
  return segments;
}

/**
 * The command with each substitution replaced by a plain word, and the commands they run (outermost first; those
 * inside them are lifted when each is checked in turn). Arithmetic (`$((...))`) runs nothing. Nothing is substituted
 * inside single quotes. Null when a substitution isn't closed.
 */
function liftSubstitutions(command: string): { outer: string; inner: string[] } | null {
  const inner: string[] = [];
  let outer = "";
  let single = false;
  let double = false;
  /** The index just past the ")" closing the group opened before `from`, or -1. */
  const closing = (from: number): number => {
    let depth = 1;
    let q: string | null = null;
    for (let j = from; j < command.length; j++) {
      const c = command[j] as string;
      if (q) {
        if (c === q) q = null;
        else if (c === "\\" && q === '"') j++;
        continue;
      }
      if (c === "\\") j++;
      else if (c === "'" || c === '"') q = c;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return j + 1;
    }
    return -1;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (single) {
      if (c === "'") single = false;
      outer += c;
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      outer += c + command[++i];
      continue;
    }
    if (c === "'" && !double) single = true;
    else if (c === '"') double = !double;
    else if (c === "$" && command.startsWith("((", i + 1)) {
      const end = command.indexOf("))", i + 3);
      if (end < 0) return null;
      outer += "0";
      i = end + 1;
      continue;
    } else if ((c === "$" || ((c === "<" || c === ">") && !double)) && command[i + 1] === "(") {
      const end = closing(i + 2);
      if (end < 0) return null;
      inner.push(command.slice(i + 2, end - 1));
      outer += "SUBSTITUTED";
      i = end - 1;
      continue;
    } else if (c === "`") {
      let end = i + 1;
      while (end < command.length && command[end] !== "`") end += command[end] === "\\" ? 2 : 1;
      if (end >= command.length) return null;
      inner.push(command.slice(i + 1, end));
      outer += "SUBSTITUTED";
      i = end;
      continue;
    }
    outer += c;
  }
  return single || double ? null : { outer, inner };
}

const SAFE_TARGET = /^(?:\/dev\/(?:null|stdout|stderr)|&\d)$/;

/** Words of the shell's own that only shape what runs: the command after them is what is checked. */
const SHELL_OPENERS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "time"]);
const SHELL_CLOSERS = new Set(["fi", "done", "esac", "}"]);

/**
 * Whether a shell command only reads. With `tests`, a test run (list.test_runs) counts as reading too: the hold lets
 * it through (onTool), while the change record still treats it as a change.
 */
export function readOnly(command: string, list: ReadOnlyList, tests = false, unknown = false): boolean {
  // A command substitution (`$(...)`, backticks) or process substitution (`<(...)`, `>(...)`) runs a command of its
  // own: each is checked by the same rules, and the outer command with each in its place as a plain word (found live,
  // 2026-11-24: `f=$(ls -t ... | head -1); wc -l $f` was held while a read-back waited).
  // With `unknown`, a program neither on the read-only list nor known to write counts as reading: the hold lets it
  // through to be measured by the change record (#555).
  const lifted = liftSubstitutions(command);
  if (lifted === null || lifted.inner.some((c) => !readOnly(c, list, tests, unknown))) return false;
  const segments = parse(lifted.outer);
  if (segments === null) return false;
  for (let words of segments) {
    // A loop or a condition (found live, 2026-11-23: `for f in */x.json; do grep -c ... "$f"; done` was held): its
    // keywords run nothing, `for x in ...` only names the words, and the commands inside are checked as any other.
    while (words.length && SHELL_OPENERS.has(words[0] as string)) words = words.slice(1);
    if (words[0] === "for" && words[2] === "in") continue;
    // redirections: only into /dev/null or another stream
    for (let i = 0; i < words.length; i++) {
      const redirect = /^(\d*|&)>>?(.*)$/.exec(words[i] as string);
      if (!redirect) continue;
      const target = redirect[2] || words[i + 1] || "";
      if (!SAFE_TARGET.test(target)) return false;
    }
    words = words.filter((w, i) => !/^(\d*|&)>>?/.test(w) && !(i > 0 && /^(\d*|&)>>?$/.test(words[i - 1] as string)));
    // input redirections, with the file a lone "<" reads from (`done < list.txt`)
    words = words.filter((w, i) => !/^</.test(w) && !(i > 0 && /^<+$/.test(words[i - 1] as string)));
    if (words.length === 1 && SHELL_CLOSERS.has(words[0] as string)) continue;
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] as string)) words = words.slice(1);
    const [program, ...args] = words;
    if (!program) continue;
    if (tests && (list.test_runs ?? []).some((t) => startsWith(words, t))) continue;
    if (program === "git") {
      if (!gitReadOnly(args, list)) return false;
    } else if (program === "ssh") {
      // The command run on the other machine is checked by the same rules (found live, 2026-11-23: reading the
      // reference repository over ssh was held). No command (a login), background, forwarding or control: held.
      const remote = sshCommand(args);
      if (remote === null || !readOnly(remote, list, tests, unknown)) return false;
    } else if (AWK.has(program)) {
      // awk only prints unless its program writes or runs something (found live, 2026-11-23: a grep over a scratch
      // file piped into awk was held while a read-back waited).
      if (!awkReadOnly(args)) return false;
    } else if (program === "sed") {
      // sed only prints unless it edits in place or its script writes (w, W) or runs (e) something.
      if (args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a))) return false;
      if (args.some((a) => !a.startsWith("-") && /(?:^|[;{}\n]|\/[a-zA-Z0-9]*)\s*[wWe](?:\s|$)/.test(a))) return false;
    } else if (program === "gh") {
      if (!ghReadOnly(args, list)) return false;
    } else if (program === "find") {
      if (args.some((a) => list.find_forbidden.includes(a))) return false;
    } else if (program === "curl") {
      if (!unknown || curlWrites(args)) return false;
    } else if (!list.programs.includes(program)) {
      if (!unknown || WRITERS.has(program.replace(/\.exe$/i, "").toLowerCase())) return false;
    } else if (program === "env" && args.some((a) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(a) && !a.startsWith("-"))) {
      return false; // env runs another program
    } else if (program === "sort" && args.some((a) => a === "-o" || a.startsWith("--output"))) {
      return false;
    } else if (program === "uniq" && args.filter((a) => !a.startsWith("-")).length > 1) {
      return false; // uniq IN OUT writes OUT
    } else if (program === "date" && args.some((a) => a === "-s" || a.startsWith("--set"))) {
      return false;
    }
  }
  return true;
}

/** Whether a command's words open with these words (a test run's opening, as test_runs lists it). */
function startsWith(words: string[], opening: string): boolean {
  const want = opening.split(/\s+/).filter(Boolean);
  return want.length > 0 && want.every((w, i) => words[i] === w);
}

const AWK = new Set(["awk", "gawk", "mawk", "nawk"]);
/** awk's options that take a value. */
const AWK_VALUE = new Set(["-F", "-v", "--field-separator", "--assign"]);

/**
 * Whether an awk call only reads: no program from a file (-f, unseen), no in-place edit, and a program that neither
 * prints into a file or a command (print > f, print | "cmd"), reads from a command ("cmd" | getline), nor calls
 * system(). Its strings are taken out first, so a "|" or ">" printed as text is no write.
 */
function awkReadOnly(args: string[]): boolean {
  let i = 0;
  for (; i < args.length && (args[i] as string).startsWith("-"); i++) {
    const a = args[i] as string;
    if (a === "--") {
      i++;
      break;
    }
    if (/^-(?:f|i|E)|^--(?:file|include|exec|in-?place)/.test(a)) return false;
    if (AWK_VALUE.has(a)) i++;
  }
  const program = args[i];
  if (program === undefined) return false;
  const code = program.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\|\|/g, " ");
  return !/\||\bsystem\s*\(|\bprintf?\b[^;}\n]*>/.test(code);
}

/** ssh's options that take a value, and those that make it more than one command run and done. */
const SSH_VALUE = new Set(["-b", "-c", "-E", "-e", "-F", "-I", "-i", "-J", "-l", "-m", "-o", "-p", "-Q", "-S", "-B"]);
const SSH_NOT_ONE_COMMAND = /^-[a-zA-Z]*[fNLRDOWwMs]/;

/** The command an ssh call runs on the other machine, or null when it runs none, or does more (see above). */
function sshCommand(args: string[]): string | null {
  let i = 0;
  for (; i < args.length && (args[i] as string).startsWith("-"); i++) {
    const a = args[i] as string;
    if (SSH_NOT_ONE_COMMAND.test(a)) return null;
    if (SSH_VALUE.has(a)) i++;
  }
  const command = args.slice(i + 1).join(" ").trim();
  return i < args.length && command ? command : null;
}

/**
 * gh: the subcommand-and-action pairs the list names ("pr view"), and `gh api` when it is a GET: no method and no field
 * or body (a field alone makes it a POST, per gh's own help), or the method given as GET (its fields become the query).
 * Anything else is held. Found live, 2026-11-26 (p-5d416edc): reading a PR's comments with `gh api` was held.
 */
function ghReadOnly(args: string[], list: ReadOnlyList): boolean {
  const [sub, action] = args;
  if (sub === "api") return ghApiReads(args.slice(1));
  return Boolean(sub && action && (list.gh ?? []).includes(`${sub} ${action}`));
}

function ghApiReads(args: string[]): boolean {
  let method: string | null = null;
  let body = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    const m = /^(?:-X|--method)(?:=|$)(.*)$/.exec(a) ?? /^-X(.+)$/.exec(a);
    if (m) method = (m[1] || args[++i] || "").toUpperCase();
    else if (/^(?:-f|-F|--field|--raw-field|--input)(?:=|$)/.test(a) || /^-[fF]./.test(a)) body = true;
  }
  return method === null ? !body : method === "GET";
}

// ---------------------------------------------------------------------------------------------- PowerShell

type PsWord = { text: string; quoted: boolean };

/**
 * Split a PowerShell command into segments: on ; | && || and new lines, and at every ( ) { } $( @( @{, so what runs
 * inside a block, a group or a subexpression (also one inside a "..." string) is a segment of its own and is checked.
 * Returns null for anything not understood, which is then held: a backtick (escape or line continuation), an unclosed
 * quote or bracket, or a method call (a name right before "(", as in $x.Delete() or [IO.File]::WriteAllText(...)).
 */
function parsePowerShell(command: string): PsWord[][] | null {
  if (command.includes("`")) return null;
  const segments: PsWord[][] = [];
  let words: PsWord[] = [];
  let word = "";
  let quoted = false;
  let inWord = false;
  const modes: string[] = ["code"]; // "code", "'" or '"'; a "$(" inside a "..." string pushes "code" until its ")"
  const endWord = () => {
    if (inWord) words.push({ text: word, quoted });
    word = "";
    quoted = false;
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    const mode = modes.at(-1);
    if (mode === "'") {
      if (c === "'" && command[i + 1] === "'") word += command[++i];
      else if (c === "'") modes.pop();
      else word += c;
      continue;
    }
    if (mode === '"') {
      if (c === '"' && command[i + 1] === '"') word += command[++i];
      else if (c === '"') modes.pop();
      else if (c === "$" && command[i + 1] === "(") {
        // the string so far ends its segment; the subexpression is a segment of its own, checked as code
        endSegment();
        modes.push("sub", "code");
        i++;
      } else word += c;
      continue;
    }
    // code
    if (c === "'" || c === '"') {
      if (!inWord) quoted = true;
      inWord = true;
      modes.push(c);
    } else if (c === "(" || c === "{" || ((c === "$" || c === "@") && (command[i + 1] === "(" || command[i + 1] === "{"))) {
      // a name right before "(" is a method call, unless it is a keyword written without a space ("if(")
      if (c === "(" && inWord && !/^(?:if|elseif|foreach|for|while|switch)$/i.test(word)) return null;
      if (c !== "(" && c !== "{") i++;
      endSegment();
      modes.push("code");
    } else if (c === ")" || c === "}") {
      endSegment();
      if (modes.length < 2) return null;
      modes.pop();
      if (modes.at(-1) === "sub") {
        modes.pop(); // back inside the "..." string: its rest is a string word starting a segment of its own
        quoted = true;
        inWord = true;
      }
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      if (c === "&" || (c === "|" && command[i + 1] === "|")) i++;
      endSegment();
    } else if (c === " " || c === "\t" || c === "\r" || c === ",") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (modes.length !== 1) return null;
  endSegment();
  return segments;
}

const PS_SAFE_TARGET = /^(?:\$null|&\d)$/i;

export function readOnlyPowerShell(command: string, ps: ReadOnlyPowerShellList, list: ReadOnlyList, tests = false, unknown = false): boolean {
  const segments = parsePowerShell(command);
  if (segments === null) return false;
  const verbs = new Set(ps.verbs.map((v) => v.toLowerCase()));
  const commands = new Set(ps.commands.map((v) => v.toLowerCase()));
  for (let words of segments) {
    // redirections: only into $null or another stream
    for (let i = 0; i < words.length; i++) {
      const w = words[i] as PsWord;
      if (w.quoted) continue;
      const redirect = /^(\d|\*)?>>?(.*)$/.exec(w.text);
      if (!redirect) continue;
      const target = redirect[2] || words[i + 1]?.text || "";
      if (!PS_SAFE_TARGET.test(target)) return false;
    }
    words = words.filter((w, i) => w.quoted || !(/^(\d|\*)?>>?/.test(w.text) || (i > 0 && /^(\d|\*)?>>?$/.test((words[i - 1] as PsWord).text))));
    // an assignment to a variable changes no file; what is assigned is checked
    if (words.length >= 2 && /^\$[\w:]+$/.test((words[0] as PsWord).text) && (words[1] as PsWord).text === "=") words = words.slice(2);
    const first = words[0];
    if (!first) continue;
    const name = first.text;
    if (first.quoted || /^\d/.test(name)) continue; // a string or number on its own is only output
    if (name.startsWith("$")) continue; // an expression (methods were refused when parsing)
    if (/^\.\w/.test(name) || /^-\w+$/.test(name)) continue; // a property of a group's result; an operator
    if (name === "." || name.startsWith("[")) return false; // dot-sourcing, .NET type
    if (name === "&") {
      // the call operator runs what follows: unknown at best
      if (!unknown) return false;
      words = words.slice(1);
      if (!words.length) continue;
    }
    const lower = (words[0] as PsWord).text.toLowerCase();
    if (commands.has(lower)) continue;
    const verb = /^([a-z]+)-[a-z0-9]+$/i.exec(lower)?.[1];
    if (verb && verbs.has(verb)) continue;
    if (verb && unknown) {
      if (PS_WRITE_VERBS.has(verb) && !PS_WRITE_OK.has(lower)) return false;
      continue;
    }
    // a program (or an alias such as ls or cat) that readback.read_only allows, checked the same way
    const text = words.map((w) => (w.quoted ? `'${w.text.replace(/'/g, "")}'` : w.text.replace(/[\\]/g, "/"))).join(" ");
    if (!readOnly(text, list, tests, unknown)) return false;
  }
  return true;
}

function gitReadOnly(args: string[], list: ReadOnlyList): boolean {
  let i = 0;
  while (i < args.length && (args[i] as string).startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (!sub || !list.git.includes(sub)) return false;
  if (rest.some((a) => a.startsWith("--output"))) return false;
  if (list.git_listing.includes(sub)) {
    if (rest.some((a) => list.git_listing_forbidden.includes(a))) return false;
    if (rest.some((a) => !a.startsWith("-")) && !(sub === "remote" && rest.every((a) => a === "-v" || a === "show" || !a))) {
      return false;
    }
  }
  return true;
}

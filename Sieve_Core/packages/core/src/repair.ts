/**
 * Compaction repair (part 5 of the buckets and hook moments; owner, 2026-11-20). Before a compaction, Sieve tells the
 * summary which live items must survive, by id, and what the owner said in the turn being cut that no reading pass has
 * filed yet (PreCompact's output becomes instructions for the summary). After it, Sieve compares the summary with the
 * record: an item the summary dropped, changed (another path, name, number or version) or reversed comes back to the
 * agent, said as the record has it; so does a replaced decision the summary brings back.
 *
 * The order Claude Code runs the hooks in (measured, not taken from documentation: this repo's session c81deee5,
 * 2026-11-23): PreCompact, then SessionStart with source "compact", then PostCompact, about 100 ms later (SessionStart's
 * output saved at 20:07:32.233Z and, for a sub-agent's compaction, 23:10:12.005Z; PostCompact's record written at
 * 20:07:32.343Z and 23:10:12.110Z). So the restart can't wait for PostCompact's record. Each comparison is made from one summary and belongs to one compaction:
 * - at the restart, from the summary entry in the transcript when it is there and newer than PreCompact;
 * - else at PostCompact, from the summary it is given, and delivered before the agent's next tool call or with the
 *   owner's next message, whichever comes first (an automatic compaction mid-turn has no owner message);
 * - a comparison never reaches a later compaction: one PostCompact wrote after a restart belongs to that restart, and
 *   the next restart (or PreCompact) discards it; at delivery, only items still standing are said;
 * - nor another agent: a sub-agent's compactions (its hooks run in the parent's session) have their own record.
 * Whether the summary entry is already on disk when SessionStart runs isn't known: in the transcript it comes before
 * SessionStart's output, but the compact boundary written beside it carries a later time than both, so the file's order
 * isn't the order of writing. Both cases are handled.
 *
 * Whether the summary kept an item is judged by a model (the `summarise` role) with exact values (paths, file names,
 * versions, numbers, identifiers) checked character by character on top; when no model answers, word patterns judge
 * (stemmed words, exact values, and the polarity of the sentence that carries the item), and that is announced.
 *
 * After a correction, a write that uses a value the summary put in place of the record's (a misspelt path, a changed
 * version), or a value only a replaced decision the summary brought back holds, is stopped until the owner says that
 * value themselves.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { authorPatterns, ownerWords } from "./author.js";
import { live } from "./brief.js";
import type { Config } from "./config.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
import { isPending } from "./parts/readback.js";
import { texts as callTexts } from "./parts/rulecheck.js";
import { loadBucket, readSegments } from "./reading.js";
import { load, save } from "./state.js";

// ---------------------------------------------------------------------------------------------- exact values

type Kind = "code" | "url" | "path" | "file" | "version" | "ident" | "number";

/**
 * The exact values in a text: code in backticks, URLs, paths, file names, versions and decimals, identifiers with an
 * underscore, and numbers of two digits or more. Each is taken once, the earlier kinds first, so a version's digits
 * aren't also numbers.
 */
export function exactValues(text: string): { value: string; kind: Kind }[] {
  let rest = text;
  const out: { value: string; kind: Kind }[] = [];
  const take = (kind: Kind, re: RegExp, keep: (v: string) => boolean = () => true, group = 0) => {
    rest = rest.replace(re, (...m: string[]) => {
      const raw = m[group] ?? m[0]!;
      const value = kind === "code" ? raw.trim() : raw.replace(/[.,;:]+$/, "");
      if (value && keep(value)) {
        if (!out.some((o) => o.value === value)) out.push({ value, kind });
        return " ".repeat(m[0]!.length);
      }
      return m[0]!;
    });
  };
  take("code", /`([^`\n]+)`/g, () => true, 1);
  take("url", /\bhttps?:\/\/[^\s)\]>"'`]+/g);
  // A path: a separator, and a file name, a root (/, ./, ../, ~/, a drive) or two separators ("and/or" is no path).
  take("path", /(?:[A-Za-z]:)?[\w.~-]*(?:[\\/][\w.-]+)+[\\/]?/g, (v) => /\.[A-Za-z][A-Za-z0-9]*$/.test(v) || /^(?:[\\/]|\.{1,2}[\\/]|~[\\/]|[A-Za-z]:)/.test(v) || (v.match(/[\\/]/g) ?? []).length >= 2);
  // A file name: a name and an extension that starts with a letter ("e.g" and "i.e" are not).
  take("file", /\b[\w-]+\.[A-Za-z][A-Za-z0-9]{0,7}\b/g, (v) => !/^[A-Za-z]\.[A-Za-z]$/.test(v));
  take("version", /\b\d+(?:\.\d+)+\b/g);
  take("ident", /\b[A-Za-z]\w*_\w+\b/g);
  take("number", /\b\d{2,}\b/g);
  return out;
}

/** Whether a value stands in a text whole: not inside a longer name, number or path part. */
export function appears(value: string, text: string): boolean {
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    const before = text[at - 1] ?? "";
    const after = text.slice(at + value.length, at + value.length + 2);
    if (/[\w-]/.test(before)) continue;
    if (/^[\w-]/.test(after) || /^\.\w/.test(after)) continue;
    return true;
  }
  return false;
}

/** The same, with either path separator: `notes\failed.txt` and `notes/failed.txt` are one path. */
const stands = (value: string, text: string) => appears(value, text) || appears(value.replace(/\\/g, "/"), text.replace(/\\/g, "/"));

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length]!;
}

/**
 * The value of the same kind in a text that stands in place of one the text lacks, or null: a number of as many digits,
 * a version of as many parts, at least half alike (`8443` and `8434`, `1.26.4` and `1.24.6`); any other value at least
 * 60% alike (`failed.txt` and `failled.txt`, `MAX_RETRIES` and `MAX_RETRY`). The text is the summary's sentences that
 * carry the item, never the whole summary: a long summary holds some number half like any other (found replaying this
 * repo's real summary of 2026-11-23 20:07, where whole-summary matching made `04` the summary's version of `42`).
 */
function closest(value: { value: string; kind: Kind }, text: string): string | null {
  let best: string | null = null;
  let score = value.kind === "number" || value.kind === "version" ? 0.5 : 0.6;
  for (const other of exactValues(text)) {
    if (other.kind !== value.kind || other.value === value.value) continue;
    if (value.kind === "number" && other.value.length !== value.value.length) continue;
    if (value.kind === "version" && other.value.split(".").length !== value.value.split(".").length) continue;
    const s = 1 - distance(value.value, other.value) / Math.max(value.value.length, other.value.length);
    if (s >= score) [best, score] = [other.value, s];
  }
  return best;
}

// ---------------------------------------------------------------------------------------------- the word patterns

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "which", "should", "would", "could", "will", "are", "was",
  "has", "have", "its", "but", "all", "any", "our", "their", "they", "them", "because", "each", "every", "also", "then",
  "than", "when", "where", "what", "who", "how", "why", "there", "here", "been", "being", "were", "is",
]);
/** Words too general to carry an item's meaning: one that flips alone doesn't reverse it. */
const GENERIC = new Set(["us", "keep", "mak", "add", "set", "run", "need", "want", "put", "get", "tak", "go", "do", "chos", "choos", "pick", "prefer", "stay", "switch", "decid", "agre"]);
const NEGATION = /\b(?:not|no|never|none|don['’]?t|do not|doesn['’]?t|does not|didn['’]?t|won['’]?t|shouldn['’]?t|mustn['’]?t|can['’]?t|cannot|isn['’]?t|aren['’]?t|avoid|without|nor|instead of|rather than|ruled out|rejected|refused|declined)\b/i;

/** A word's stem, so "flushed", "flushes" and "flush", or "uses" and "use", count as one. */
function stem(word: string): string {
  let w = word.toLowerCase();
  for (const suffix of ["ing", "ed", "es", "s"]) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  if (/([b-df-hj-np-tv-z])\1$/.test(w)) w = w.slice(0, -1);
  return w.length > 2 ? w.replace(/e$/, "") : w;
}

/** A text's content words, stemmed, with its exact values taken out (they are checked whole). */
export function words(text: string): string[] {
  let rest = text;
  for (const { value } of exactValues(text)) rest = rest.split(value).join(" ");
  return (rest.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)).map(stem);
}

/** The words a text says positively and those it negates, clause by clause. */
function polarity(text: string): { pos: Set<string>; neg: Set<string> } {
  const pos = new Set<string>();
  const neg = new Set<string>();
  for (const clause of text.split(/[,;:()[\]!?\n]|\.(?=\s|$)|\s(?:but|instead|whereas)\s/i)) {
    const into = NEGATION.test(clause) ? neg : pos;
    for (const w of words(clause)) into.add(w);
  }
  return { pos, neg };
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim());

/** Whether the item's id stands in the summary. Ids are a letter, a dash and hex digits, so they need no escaping. */
const idIn = (id: string, text: string) => /^[a-z]-[0-9a-z]+$/i.test(id) && new RegExp(`(^|[^a-z0-9-])${id}([^a-z0-9-]|$)`, "i").test(text);

export interface Item {
  id: string;
  text: string;
  /** live: still stands; said: the owner's words from the cut turn, not yet filed; replaced: superseded or rejected. */
  kind?: "live" | "said" | "replaced";
}
export type How = "dropped" | "changed" | "reversed" | "back";
export interface Lost {
  id: string;
  text: string;
  how: How;
  /** The summary's own values in place of the record's (a misspelt path, another version). */
  summary_has?: string[];
}

/** The words that carry an item: its general verbs ("use", "set", "keep") only when it has nothing else. */
export function keyWords(text: string): string[] {
  const all = words(text);
  return all.some((w) => !GENERIC.has(w)) ? all.filter((w) => !GENERIC.has(w)) : all;
}

/** The summary's sentences that carry the item: those with its id, or with at least half of its key words. */
function carriers(item: Item, summary: string): string {
  const keys = new Set(keyWords(item.text));
  const need = Math.max(1, Math.ceil(keys.size / 2));
  return sentences(summary)
    .filter((s) => idIn(item.id, s) || (keys.size > 0 && new Set(words(s).filter((w) => keys.has(w))).size >= need))
    .join("\n");
}

/**
 * The exact values the item has and the summary lacks, and the values the sentences carrying it have in their place
 * (a misspelt path, another version or port).
 */
function valueCheck(item: Item, summary: string): { missing: string[]; has: string[] } {
  const missing = exactValues(item.text).filter((v) => !stands(v.value, summary));
  if (!missing.length) return { missing: [], has: [] };
  const carrying = carriers(item, summary);
  return { missing: missing.map((v) => v.value), has: [...new Set(missing.map((v) => closest(v, carrying)).filter((v): v is string => !!v))] };
}

/** The word patterns' verdict on one live item: kept, or how the summary lost it. */
function patternVerdict(item: Item, summary: string): How | "kept" {
  const want = keyWords(item.text);
  const byId = idIn(item.id, summary);
  if (!byId && want.length) {
    const have = new Set(words(summary));
    if (want.filter((w) => have.has(w)).length / want.length < 0.6) return "dropped";
  }
  if (!want.length && !byId && !exactValues(item.text).length) return "dropped";
  // The polarity of the sentence that carries the item: the one with its id, else the one sharing most of its words.
  const keys = new Set(want);
  const carrier = byId
    ? sentences(summary).find((s) => idIn(item.id, s))
    : sentences(summary)
        .map((s) => ({ s, n: words(s).filter((w) => keys.has(w)).length }))
        .reduce<{ s: string; n: number } | null>((best, c) => (!best || c.n > best.n ? c : best), null)?.s;
  if (carrier) {
    const mine = polarity(item.text);
    const theirs = polarity(carrier);
    const flips = (w: string) => !GENERIC.has(w) && ((mine.pos.has(w) && theirs.neg.has(w) && !theirs.pos.has(w)) || (mine.neg.has(w) && theirs.pos.has(w) && !theirs.neg.has(w)));
    if ([...keys].some(flips)) return "reversed";
  }
  return "kept";
}

// ---------------------------------------------------------------------------------------------- the comparison

export const VERDICTS = ["kept", "dropped", "changed", "reversed", "back", "ok"] as const;
type Verdict = (typeof VERDICTS)[number];

/** The model's verdicts by id, from lines "<id>: <verdict>"; null unless every item has one. */
export function parseVerdicts(text: string, items: Item[]): Map<string, Verdict> | null {
  const found = new Map<string, Verdict>();
  for (const line of text.split("\n")) {
    const m = /^\s*[-*]?\s*\[?([a-z]-[0-9a-z]+)\]?\s*[:=–-]\s*\**\s*([a-z]+)/i.exec(line);
    const verdict = m?.[2]?.toLowerCase() as Verdict | undefined;
    if (m && verdict && (VERDICTS as readonly string[]).includes(verdict)) found.set(m[1]!.toLowerCase(), verdict);
  }
  return items.every((i) => found.has(i.id.toLowerCase())) ? found : null;
}

export function judgeInput(summary: string, items: Item[]): string {
  return ["The summary:", "<<<", summary, ">>>", "The items:", ...items.map((i) => `[${i.id}] (${i.kind ?? "live"}) ${i.text}`)].join("\n");
}

const PATTERNS_NOTE =
  "Sieve (compaction repair): no model compared the summary with the record, so word patterns did: they catch a changed path, name, number or version, missing words and a plain reversal, but can miss a paraphrase or a subtler change, and they don't check replaced decisions.";

/**
 * How the summary lost each item: the model's verdicts (the `summarise` role), each live or said item's exact values
 * checked whole on top of a "kept"; the word patterns when no model answers (announced). Said items, on the patterns,
 * are judged by their exact values only: most of an owner's message is not a decision.
 */
export async function compare(
  config: Config,
  items: Item[],
  summary: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
): Promise<{ lost: Lost[]; call: RoleResult | null }> {
  if (!items.length) return { lost: [], call: null };
  const call = await callRole(config, "summarise", {
    ...options,
    system: config.instructions("judge-summary"),
    user: judgeInput(summary, items),
    accept: (t) => parseVerdicts(t, items) !== null,
  });
  const verdicts = call.text ? parseVerdicts(call.text, items) : null;
  if (!verdicts) call.announcements.push(PATTERNS_NOTE);
  const lost: Lost[] = [];
  for (const item of items) {
    const kind = item.kind ?? "live";
    if (kind === "replaced") {
      if (verdicts?.get(item.id.toLowerCase()) === "back") lost.push({ id: item.id, text: item.text, how: "back" });
      continue;
    }
    const { missing, has } = valueCheck(item, summary);
    let how: How | "kept";
    const said = verdicts?.get(item.id.toLowerCase());
    const judged = !!said && said !== "back" && said !== "ok";
    if (judged) how = said as How | "kept";
    else how = kind === "said" ? "kept" : patternVerdict(item, summary);
    // Exact values are checked whole on top of a "kept": where the sentences carrying the item have another value in
    // place of the record's, the summary changed it, whatever the model said. A value simply left out is the model's
    // to weigh (an incidental number); the patterns, which can't weigh it, call the item dropped. A "dropped" stays
    // dropped: the summary doesn't carry the item, so no value of the summary's stands in for the record's.
    if (missing.length && how === "kept") how = has.length ? "changed" : judged ? "kept" : "dropped";
    // A live item the summary names by its id is not dropped, however bare the mention: the whole brief, every item
    // with its id, comes back after each compaction. Found replaying this repo's real summary of 2026-11-23 20:07,
    // which listed "Decisions: [d-d917bf61], [d-bf2ac632], ..." and which the model called dropped one by one (138 of
    // 172 items), a list that duplicated the brief.
    if (how === "dropped" && kind === "live" && idIn(item.id, summary)) how = "kept";
    const summaryHas = how === "changed" ? has : [];
    if (how !== "kept") lost.push({ id: item.id, text: item.text, how, ...(summaryHas.length ? { summary_has: summaryHas } : {}) });
  }
  return { lost, call };
}

// ---------------------------------------------------------------------------------------------- the record

/** What one compaction's comparison left, and which restart it belongs to. */
interface State {
  /** When PreCompact last ran. */
  pre?: string;
  /** The owner's words since the last reading pass, as PreCompact found them. */
  said?: Item[];
  /** How many compact restarts this session has had, and whether one came since the last PreCompact. */
  restarts?: number;
  restarted?: boolean;
  /** The comparison: when, from which summary, for which restart ("next": the restart still to come). */
  at?: string;
  summary?: string;
  of?: number | "next";
  dropped: Lost[];
  /** Values a write may not use, each with the item that says otherwise; dropped when the owner says the value. */
  wrong?: { value: string; id: string }[];
  /** What the comparison announced (a model switch, the patterns), for the agent with the list. */
  announced?: string[];
  delivered?: boolean;
}

/**
 * Each agent's compactions have their own record. Claude Code runs a sub-agent's hooks in its parent's session, with
 * agent_id set (hooks reference, common input fields), and a sub-agent's conversation is compacted on its own: in this
 * repo's session c81deee5, sub-agent 1486c49a1ac3dd8e's compaction at 23:10:11Z wrote the session's one record,
 * replacing the main agent's. The main agent keeps compaction.json.
 */
const file = (folder: string, agent?: string) => join(folder, agent ? `compaction-${agent.replace(/[^\w-]/g, "_")}.json` : "compaction.json");
const read = (folder: string, agent?: string) => load<State>(file(folder, agent), { dropped: [] });
const hash = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 16);

/**
 * What still stands, from the brief's live items: not work the owner put off (deferred), which the summary needn't keep
 * and repair mustn't hand back as standing; nor, as in the brief, fixed or retracted problems (2026-11-24: repair handed
 * back problems fixed in merged pull requests as "dropped; they still stand").
 */
function liveItems(root: string): (Item & { at: string })[] {
  return live(root)
    .sections.filter(({ section }) => section.standing)
    .flatMap(({ items }) => items.map((i) => ({ id: i.id, text: i.text, kind: "live" as const, at: i.source?.said_at || i.source?.at || "" })));
}
function replacedItems(root: string): Item[] {
  return loadBucket(root, "decisions")
    .filter((i) => i.status === "superseded" || i.status === "rejected")
    .map((i) => ({ id: i.id, text: i.text, kind: "replaced" as const }));
}

/** The owner's own words since the last reading pass: what the buckets don't hold yet. */
function saidSince(config: Config, folder: string, transcript: string): Item[] {
  if (!transcript) return [];
  const { offset } = load<{ offset: number }>(join(folder, "reading.json"), { offset: 0 });
  return readSegments(transcript, offset, config)
    .segments.filter((s) => s.role === "owner" && s.text.trim())
    .map((s) => ({ id: `o-${hash(s.text).slice(0, 8)}`, text: s.text.trim(), kind: "said" as const }));
}

/**
 * PreCompact: instructions for the summary, and a fresh start for this compaction's record. A sub-agent's conversation
 * holds no owner's words (its prompt is the main agent's), so only the main agent's compaction carries them.
 */
export function beforeCompaction(config: Config, root: string, folder: string, transcript: string, now: string, agent?: string): string {
  const items = liveItems(root);
  const said = agent ? [] : saidSince(config, folder, transcript);
  const prior = read(folder, agent);
  // Whatever an earlier compaction left is now behind this one: only its restart count is kept.
  save(file(folder, agent), { pre: now, said, restarts: prior.restarts ?? 0, restarted: false, dropped: [] } satisfies State);
  const parts: string[] = [];
  if (items.length) {
    parts.push(
      [
        "Sieve: Keep these, with their ids, in the summary. They are still live (open questions, current decisions, outstanding work, goals, open problems):",
        ...items.map((i) => `- [${i.id}] ${i.text}`),
      ].join("\n"),
    );
  }
  if (said.length) {
    parts.push(
      [
        "Sieve: The owner said these since Sieve last filed the conversation. Keep what they decide or ask in the summary, with their exact words for paths, names, numbers and versions:",
        ...said.map((s) => `- "${s.text}"`),
      ].join("\n"),
    );
  }
  return parts.join("\n\n");
}

/** Values a write may not use: the summary's own in place of the record's, and those only a decision it brought back holds. */
function wrongValues(root: string, lost: Lost[]): { value: string; id: string }[] {
  const standing = liveItems(root).map((i) => i.text).join("\n");
  const out: { value: string; id: string }[] = [];
  for (const l of lost) {
    const values = l.how === "back" ? exactValues(l.text).map((v) => v.value) : (l.summary_has ?? []);
    for (const value of values) if (!appears(value, standing) && !out.some((o) => o.value === value)) out.push({ value, id: l.id });
  }
  return out;
}

async function comparison(
  config: Config,
  root: string,
  state: State,
  summary: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
  before?: string,
): Promise<{ lost: Lost[]; call: RoleResult | null }> {
  // On a resume the summary is older than items filed since: only what stood when it was written can be lost from it.
  const standing = liveItems(root).filter((i) => !before || !i.at || i.at <= before);
  const items: Item[] = [...standing.map(({ id, text, kind }) => ({ id, text, kind })), ...(state.said ?? []), ...replacedItems(root)];
  return compare(config, items, summary, options);
}

/** PostCompact: the comparison, unless the restart already made it from the same summary. */
export async function afterCompaction(
  config: Config,
  root: string,
  folder: string,
  summary: string,
  now: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
  agent?: string,
): Promise<RoleResult | null> {
  const state = read(folder, agent);
  // The restart already compared this compaction's summary from the transcript (whose text may differ in its framing).
  if (state.summary === hash(summary) || (state.summary && state.restarted && state.of === state.restarts)) return null;
  const { lost, call } = await comparison(config, root, state, summary, options);
  // After a restart since PreCompact, this belongs to that restart (Claude Code's order); before one, to the next.
  const of: State["of"] = state.restarted ? (state.restarts ?? 0) : "next";
  save(file(folder, agent), { ...state, at: now, summary: hash(summary), of, dropped: lost, wrong: wrongValues(root, lost), announced: call?.announcements ?? [], delivered: false } satisfies State);
  return call;
}

const HEADS: Record<How, string> = {
  dropped: "The compaction summary dropped these; they still stand:",
  changed: "The compaction summary changed these; they stand as written here, not as the summary has them:",
  reversed: "The compaction summary reverses these; they still stand as written here:",
  back: "The compaction summary brings back these, which the owner replaced; they no longer stand:",
};

/** The correction for the agent, from the items still standing (or still replaced) now. */
function correction(root: string, state: State): string {
  const standing = new Set([...liveItems(root).map((i) => i.id), ...(state.said ?? []).map((s) => s.id)]);
  const replaced = new Set(replacedItems(root).map((i) => i.id));
  const now = state.dropped.filter((l) => (l.how === "back" ? replaced.has(l.id) : standing.has(l.id)));
  const said = new Set((state.said ?? []).map((s) => s.id));
  const out: string[] = [];
  for (const how of Object.keys(HEADS) as How[]) {
    const mine = now.filter((l) => l.how === how);
    if (!mine.length) continue;
    out.push(
      [
        HEADS[how],
        ...mine.map((l) => {
          const text = said.has(l.id) ? `"${l.text}" (the owner's words, not yet filed)` : l.text;
          return `- ${text} [${l.id}]${l.summary_has?.length ? ` (the summary has: ${l.summary_has.join(", ")})` : ""}`;
        }),
      ].join("\n"),
    );
  }
  return out.join("\n\n");
}

/** The newest compaction summary in the transcript (Claude Code's isCompactSummary entry), or null. */
export function lastSummary(transcript: string): { text: string; at: string } | null {
  let lines: string[];
  try {
    lines = readFileSync(transcript, "utf8").split("\n");
  } catch {
    return null;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"isCompactSummary":true')) continue;
    try {
      const e = JSON.parse(line) as { isCompactSummary?: boolean; timestamp?: string; message?: { content?: string | { type?: string; text?: string }[] } };
      if (!e.isCompactSummary) continue;
      const c = e.message?.content;
      const text = typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => p?.text ?? "").join("\n") : "";
      if (text.trim()) return { text, at: e.timestamp ?? "" };
    } catch {
      // a line still being written: an older one may do
    }
  }
  return null;
}

/**
 * SessionStart. After a compaction: this compaction's correction, if its comparison can be made or was made for it,
 * and a read-back still waiting. On a resume: the reloaded summary checked against what stood when it was written.
 */
export async function onStart(
  config: Config,
  root: string,
  folder: string,
  source: string,
  transcript: string,
  now: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
  agent?: string,
): Promise<{ text: string; call: RoleResult | null }> {
  if (source !== "compact" && source !== "resume") return { text: "", call: null };
  let state = read(folder, agent);
  let call: RoleResult | null = null;
  let text = "";
  if (source === "compact") {
    const restarts = (state.restarts ?? 0) + 1;
    // A comparison made for an earlier restart is behind this compaction: never delivered, never checked against.
    if (state.summary && state.of !== "next") state = { ...state, summary: undefined, of: undefined, dropped: [], wrong: [], announced: [], delivered: undefined };
    if (state.summary && !state.delivered) {
      text = correction(root, state);
      if (state.announced?.length) text = [text, ...state.announced].filter(Boolean).join("\n");
      state = { ...state, of: restarts, delivered: true };
    } else if (!state.summary && state.pre && !agent) {
      // This compaction's summary, when the transcript already holds it: newer than PreCompact, so never an older one.
      // Not for a sub-agent: transcript_path may be its parent's, whose summary isn't this compaction's.
      const found = lastSummary(transcript);
      if (found && found.at > state.pre) {
        const result = await comparison(config, root, state, found.text, options);
        call = result.call;
        state = { ...state, at: now, summary: hash(found.text), of: restarts, dropped: result.lost, wrong: wrongValues(root, result.lost), delivered: true };
        text = correction(root, state);
      }
    }
    save(file(folder, agent), { ...state, restarts, restarted: true } satisfies State);
  } else {
    const found = lastSummary(transcript);
    // The comparison made at this summary's compaction: PostCompact hashes the summary it is given, while the
    // transcript's copy carries Claude Code's framing, so the hashes differ (found by the audit of 2026-11-24: each
    // resume compared again, 27 s and 33 s). It is that compaction's when the transcript's summary came after the last
    // PreCompact and the comparison after it too.
    const ofThisCompaction = !!found && !!state.summary && !!state.pre && !!state.at && found.at > state.pre && state.at >= state.pre;
    if (found && (state.summary === hash(found.text) || ofThisCompaction)) {
      // This summary was compared already (at its compaction or an earlier resume): said again, from what stands now,
      // with no second model call (one took 25 s on this repo's real summary of 172 items).
      text = correction(root, state);
    } else if (found) {
      const result = await comparison(config, root, { ...state, said: [] }, found.text, options, found.at || undefined);
      call = result.call;
      state = { ...state, at: now, summary: hash(found.text), of: state.restarts ?? 0, dropped: result.lost, wrong: wrongValues(root, result.lost), said: [], delivered: true };
      save(file(folder, agent), state);
      text = correction(root, state);
    }
  }
  const parts = text ? [text] : [];
  if (source === "compact" && isPending(folder)) parts.push("A read-back is still waiting for the owner's yes: changes stay held until they give it.");
  return { text: parts.join("\n\n"), call };
}

/** Delivers a comparison not yet delivered, once. */
function deliver(root: string, folder: string, agent?: string): string {
  const state = read(folder, agent);
  if (!state.summary || state.delivered) return "";
  save(file(folder, agent), { ...state, delivered: true });
  return [correction(root, state), ...(state.announced ?? [])].filter(Boolean).join("\n");
}

/**
 * UserPromptSubmit: a correction not yet delivered; a value the owner now says themselves is theirs to use, in every
 * agent's record (a sub-agent may have been stopped on it too).
 */
export function onPrompt(config: Config, root: string, folder: string, prompt: string): string {
  const owner = ownerWords(authorPatterns(config), prompt);
  if (owner) {
    let names: string[] = [];
    try {
      names = readdirSync(folder).filter((n) => /^compaction(?:-[\w-]+)?\.json$/.test(n));
    } catch {
      // no folder yet: nothing recorded
    }
    for (const name of names) {
      const path = join(folder, name);
      const state = load<State>(path, { dropped: [] });
      const wrong = (state.wrong ?? []).filter((w) => !stands(w.value, owner));
      if (wrong.length !== (state.wrong ?? []).length) save(path, { ...state, wrong });
    }
  }
  return deliver(root, folder);
}

/**
 * The values a write may not use after a compaction (this agent's and the main agent's records): the decisions and
 * commitments check (standing.ts) leaves these to onTool, whose reason names the compaction that brought them back.
 */
export function stoppedValues(folder: string, agent?: string): string[] {
  const records = agent ? [read(folder, agent), read(folder)] : [read(folder)];
  return records.flatMap((r) => (r.wrong ?? []).map((w) => w.value));
}

const WRITES = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "PowerShell"]);

/**
 * PreToolUse: a write that uses a value the summary got wrong is stopped, with the record's version; otherwise a
 * correction not yet delivered goes to the agent with this call. A sub-agent's write is checked against its own
 * compactions and the main agent's: the main agent may have passed it the summary's value.
 */
export function onTool(root: string, folder: string, tool: string, input: Record<string, unknown>, agent?: string): string | null | { context: string } {
  const records = agent ? [read(folder, agent), read(folder)] : [read(folder)];
  if (WRITES.has(tool) && records.some((r) => r.wrong?.length)) {
    const target = String(input.file_path ?? input.notebook_path ?? "");
    const said = [target, ...callTexts(tool, input)].join("\n");
    const state = records.find((r) => r.wrong?.some((w) => stands(w.value, said)));
    const hit = state?.wrong?.find((w) => stands(w.value, said));
    if (state && hit) {
      const item = state.dropped.find((l) => l.id === hit.id);
      const why =
        item?.how === "back"
          ? `it uses ${hit.value}, from a decision the owner replaced, which the compaction summary brought back: "${item.text}" [${hit.id}] no longer stands.`
          : `it uses ${hit.value}, which the compaction summary wrote in place of the record: the owner's item says "${item?.text ?? ""}" [${hit.id}].`;
      return `Sieve stopped this call: ${why} Use the record's version. If the owner wants ${hit.value}, ask them; once they say it, it goes through.`;
    }
  }
  const text = deliver(root, folder, agent);
  return text ? { context: text } : null;
}

/** Kept for the tests of how an item is found in a summary: the word patterns' verdict, true when kept. */
export function inSummary(item: { id: string; text: string }, summary: string): boolean {
  return patternVerdict({ ...item, kind: "live" }, summary) === "kept" && !valueCheck(item, summary).missing.length;
}

/**
 * The reading pass (part 3 of the buckets and hook moments; owner, 2026-11-20). At Stop, in the background, a model
 * (the `batch` role, through the cliproxy) reads what the owner and the agent said since the last pass and files it
 * into the buckets the conversation fills: Goals & Requirements, Questions, Decisions, Commitments & Tasks, Knowledge &
 * Facts, Problems & Corrections, and Current State. Rules come from the rule files (rules.ts); Actions and Results from
 * the after-tool record (parts/record.ts).
 *
 * Every item must carry the exact words it came from, in the segment it names; one whose words aren't there is
 * dropped, so the model can't file what wasn't said. A pass that fails is announced (models.ts) and the same text is
 * read next time.
 */
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { authorOf, authorPatterns, readEntry, type Author, type Entry } from "./author.js";
import type { Config } from "./config.js";
import { askExtensions } from "./extensions.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
import { approvedList } from "./parts/changes.js";
import { itemId, type ReadbackState } from "./parts/readback.js";
import { load, save } from "./state.js";

/** The buckets the reading pass fills, in the order its instructions list them. */
export const READ_BUCKETS = ["goals_requirements", "questions", "decisions", "commitments_tasks", "knowledge_facts", "problems_corrections"];
const PREFIX: Record<string, string> = {
  goals_requirements: "g",
  questions: "q",
  decisions: "d",
  commitments_tasks: "c",
  knowledge_facts: "k",
  problems_corrections: "p",
  current_state: "s",
};

/** Whose task a commitment is (found live, 2026-11-21: taking it from who said it filed the owner's choices as the agent's). */
const WHO = ["owner", "agent", "other"];

export interface Segment {
  key: string;
  /**
   * Who wrote it (author.ts): the owner (O1, O2 …), the agent (A1 …), another agent or session relayed into the owner's
   * channel (R1 …), or text the owner pasted from elsewhere (P1 …). Only the owner's are the owner's words.
   */
  role: Author;
  text: string;
  /** The transcript entry it starts with (an agent's segment may run over several), and when it was written. */
  uuid?: string;
  at?: string;
}

/** What a reading of the transcript found: the segments, where to read from next, and the entries it didn't read. */
export interface Segments {
  segments: Segment[];
  next: number;
  /** How many entries (or message parts) were of a kind the reader doesn't know: counted and reported, never read. */
  unrecognised: number;
  /** Those kinds, by name, with how many of each. */
  unrecognisedKinds: Record<string, number>;
  /** The known kinds set aside (Claude Code's own messages, tool results, records of other kinds), by name. */
  setAside: Record<string, number>;
}

export interface BucketItem {
  id: string;
  text: string;
  status: string;
  reason?: string;
  quote?: string;
  /** Whose task it is, apart from who said it (source.role): "owner", "agent" or "other". Commitments only. */
  who?: string;
  /**
   * Who wrote the words it was filed from (author.ts; 2026-11-23): "owner", "agent", "relayed" or "pasted". Items filed
   * before then have none: the brief shows them as "author not recorded" (an agent's words, source.role "agent", were
   * always the agent's).
   */
  author?: Author;
  /**
   * A choice the agent made because the owner left it to them: the owner's words that handed it over, and where they
   * were said. Decisions in the agent's words only.
   */
  delegation?: { quote: string; session: string; message?: string; said_at?: string };
  /**
   * `at` is when the pass filed it; `message` and `said_at` (2026-11-23) are the transcript entry its words came from
   * and when they were said.
   */
  source: { session: string; role: string; at: string; message?: string; said_at?: string };
  /** Each status it had; `by`: who wrote the words that changed it (2026-11-23). */
  history: { at: string; status: string; session: string; quote?: string; by?: Author }[];
  /** The confirmed read-back items it carries out (its words are that item's), by their lasting ids (readback.itemId). */
  readback_items?: { id: string; readback_at: string; number: number }[];
  /** Earlier items an extension says it may be the same as ("reading.filed"): a guess, labelled with who said it. */
  related?: { id: string; why: string; by: string }[];
}

const KEY: Record<Author, string> = { owner: "O", agent: "A", relayed: "R", pasted: "P" };

/**
 * What was said in the transcript after `offset`, each segment with who wrote it (author.ts), and the offset to read
 * from next time. Entries of a kind the reader doesn't know are counted, never read; known kinds that hold nobody's
 * words here are set aside and counted by name. The config's patterns are used, or the core's when none is given.
 */
export function readSegments(path: string, offset: number, config?: Config): Segments {
  const none = (next: number): Segments => ({ segments: [], next, unrecognised: 0, unrecognisedKinds: {}, setAside: {} });
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return none(offset);
  }
  if (size <= offset) return none(size < offset ? 0 : offset);
  const start = offset;
  const buffer = Buffer.alloc(size - start);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buffer, 0, buffer.length, start);
  } finally {
    closeSync(fd);
  }
  const text = buffer.toString("utf8");
  const end = text.lastIndexOf("\n") + 1; // a line still being written is read next time
  const p = authorPatterns(config);
  const out = none(start + Buffer.byteLength(text.slice(0, end), "utf8"));
  const counts: Record<Author, number> = { owner: 0, agent: 0, relayed: 0, pasted: 0 };
  const tally = (into: Record<string, number>, kind: string) => (into[kind] = (into[kind] ?? 0) + 1);
  for (const line of text.slice(0, end).split("\n")) {
    if (!line.trim()) continue;
    let e: Entry;
    try {
      e = JSON.parse(line) as Entry;
    } catch {
      tally(out.unrecognisedKinds, "(not JSON)");
      out.unrecognised++;
      continue;
    }
    const read = readEntry(p, e);
    for (const kind of read.aside) tally(out.setAside, kind);
    for (const kind of read.unrecognised) {
      tally(out.unrecognisedKinds, kind);
      out.unrecognised++;
    }
    const stamp = { ...(e.uuid ? { uuid: e.uuid } : {}), ...(e.timestamp ? { at: e.timestamp } : {}) };
    for (const piece of read.pieces) {
      const last = out.segments.at(-1);
      // The agent's words between two messages are one segment; every message in the owner's channel is its own.
      if (piece.author === "agent" && last?.role === "agent") last.text += `\n${piece.text}`;
      else out.segments.push({ key: `${KEY[piece.author]}${++counts[piece.author]}`, role: piece.author, text: piece.text, ...stamp });
    }
  }
  return out;
}

const bucketFile = (root: string, key: string) => join(root, "buckets", `${key}.json`);
export const loadBucket = (root: string, key: string) => load<{ items: BucketItem[] }>(bucketFile(root, key), { items: [] }).items;

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const found = (quote: unknown, segment: Segment | undefined) =>
  typeof quote === "string" && norm(quote).replace(/^["']|["']$/g, "").length > 2 && !!segment && norm(segment.text).includes(norm(quote).replace(/^["']|["']$/g, ""));

/** The open items the model may settle: open questions, outstanding commitments, current decisions, recent goals. */
function openItems(root: string): { id: string; bucket: string; status: string; text: string }[] {
  const open: { id: string; bucket: string; status: string; text: string }[] = [];
  const keep: Record<string, (i: BucketItem) => boolean> = {
    questions: (i) => i.status === "open" || i.status === "needs_revisiting",
    commitments_tasks: (i) => i.status === "outstanding",
    decisions: (i) => i.status === "current",
    goals_requirements: (i) => i.status !== "dropped",
  };
  for (const [bucket, test] of Object.entries(keep)) {
    for (const item of loadBucket(root, bucket).filter(test)) open.push({ id: item.id, bucket, status: item.status, text: item.text });
  }
  return open;
}

export function readingPrompt(config: Config, root: string, segments: Segment[]): { system: string; user: string } {
  const parts = [config.instructions("reading-pass").trim()];
  for (const key of READ_BUCKETS) {
    const b = config.buckets.buckets[key];
    if (!b) continue;
    parts.push(`\n## ${key} (statuses: ${b.statuses.length ? b.statuses.join(", ") : "none"})\n${config.instructions(b.instructions).trim()}`);
  }
  const open = openItems(root);
  const label: Record<Author, string> = {
    owner: "",
    agent: "",
    relayed: "(relayed: another agent or session wrote this into the owner's channel; not the owner's words) ",
    pasted: "(pasted: text the owner pasted from elsewhere; not the owner's own words) ",
  };
  const body = segments.map((s) => `[${s.key}] ${label[s.role] ?? ""}${s.text}`).join("\n\n");
  const user = [
    "Open items (settle them with updates):",
    open.length ? open.map((o) => `${o.id} (${o.bucket}, ${o.status}): ${o.text}`).join("\n") : "(none)",
    "",
    "The conversation to read:",
    body,
  ].join("\n");
  return { system: parts.join("\n"), user };
}

function parseJson(text: string): { items?: unknown[]; updates?: unknown[]; current_state?: unknown } | null {
  const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    const value = JSON.parse(body) as { items?: unknown[] };
    return value && typeof value === "object" && Array.isArray(value.items) ? value : null;
  } catch {
    return null;
  }
}

export interface ReadResult {
  call: RoleResult | null;
  filed: number;
  updated: number;
  dropped: number;
}

/** Stop: one reading pass over what is new in the transcript. */
export async function readingPass(
  config: Config,
  root: string,
  folder: string,
  session: string,
  transcript: string,
  now: string,
  options: Omit<CallOptions, "system" | "user" | "maxTokens" | "accept">,
): Promise<ReadResult> {
  const position = load<{ offset: number }>(join(folder, "reading.json"), { offset: 0 });
  const read = readSegments(transcript, position.offset, config);
  const { segments, next } = read;
  // What wasn't read is reported in the reading log, by kind: entries of kinds the reader doesn't know (also shown by
  // `sieve check`), and the known kinds set aside.
  const kinds = {
    ...(read.unrecognised ? { unrecognised: read.unrecognisedKinds } : {}),
    ...(Object.keys(read.setAside).length ? { set_aside: read.setAside } : {}),
  };
  const log = (entry: Record<string, unknown>) => {
    mkdirSync(root, { recursive: true });
    appendFileSync(join(root, "reading.jsonl"), `${JSON.stringify({ at: now, session, segments: segments.length, ...entry, ...kinds })}\n`);
  };
  if (!segments.length) {
    save(join(folder, "reading.json"), { offset: next });
    if (read.unrecognised) log({ filed: 0, updated: 0, dropped: 0, model: null });
    return { call: null, filed: 0, updated: 0, dropped: 0 };
  }
  const prompt = readingPrompt(config, root, segments);
  const call = await callRole(config, "batch", { ...options, ...prompt, accept: (t) => parseJson(t) !== null });
  if (!call.text) return { call, filed: 0, updated: 0, dropped: 0 };
  const answer = parseJson(call.text)!;
  const bySegment = new Map(segments.map((s) => [s.key, s]));
  const changed = new Map<string, BucketItem[]>();
  const items = (key: string) => {
    if (!changed.has(key)) changed.set(key, loadBucket(root, key));
    return changed.get(key)!;
  };
  let filed = 0;
  let updated = 0;
  let dropped = 0;
  // The session's confirmed read-backs, each with its approved items: an item whose words are one of those items' words
  // (its quote lies in the item's line and covers most of it, or holds the whole line) carries it out.
  const confirmed = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] }).confirmed.map((c) => ({
    at: c.at,
    items: approvedList(config, c.readback),
  }));
  const readbackTies = (quote: string): { readback_items?: BucketItem["readback_items"] } => {
    const q = norm(quote).replace(/^["']|["']$/g, "");
    const ties: NonNullable<BucketItem["readback_items"]> = [];
    for (const c of confirmed) {
      for (const i of c.items) {
        const line = norm(i.text);
        if ((line.includes(q) && q.length * 2 >= line.length) || (line.length > 0 && q.includes(line))) {
          const id = itemId(session, c.at, i.number);
          if (!ties.some((t) => t.id === id)) ties.push({ id, readback_at: c.at, number: i.number });
        }
      }
    }
    return ties.length ? { readback_items: ties } : {};
  };
  // A choice in the agent's words that the owner had left to the agent cites the owner's words that handed it over: the
  // reader's own citation when its words are in an owner segment, else the nearest owner segment before the agent's
  // that hands a choice over (reading.delegates), so the citation doesn't rest on the model giving one (B7: 1 of 6 live
  // answers cited it).
  const delegates = authorPatterns(config).delegates;
  const delegation = (bucket: string, segment: Segment, given: unknown): Pick<BucketItem, "delegation"> => {
    if (bucket !== "decisions" || segment.role !== "agent") return {};
    const cite = (s: Segment, quote: string) => ({ delegation: { quote, session, ...(s.uuid ? { message: s.uuid } : {}), ...(s.at ? { said_at: s.at } : {}) } });
    const g = given as { source?: unknown; quote?: unknown } | undefined;
    const named = g && typeof g === "object" ? bySegment.get(String(g.source ?? "")) : undefined;
    if (named?.role === "owner" && found(g!.quote, named)) return cite(named, String(g!.quote).trim());
    for (let i = segments.indexOf(segment) - 1; i >= 0; i--) {
      const s = segments[i]!;
      if (s.role !== "owner") continue;
      const sentence = s.text.split(/(?<=[.!?])\s+|\n+/).find((t) => delegates.test(t));
      if (sentence) return cite(s, sentence.trim());
    }
    return {};
  };
  for (const raw of answer.items ?? []) {
    const it = raw as { bucket?: string; text?: string; status?: string; reason?: string; who?: string; source?: string; quote?: string; delegated_by?: unknown };
    const def = it.bucket && READ_BUCKETS.includes(it.bucket) ? config.buckets.buckets[it.bucket] : undefined;
    const segment = bySegment.get(String(it.source ?? ""));
    const status = it.status ?? "";
    const statusOk = def ? (def.statuses.length ? def.statuses.includes(status) : status === "") : false;
    if (!def || !statusOk || typeof it.text !== "string" || !it.text.trim() || !found(it.quote, segment)) {
      dropped++;
      continue;
    }
    const id = `${PREFIX[it.bucket!]}-${createHash("sha1").update(`${it.bucket}\n${it.text}\n${session}\n${position.offset}`).digest("hex").slice(0, 8)}`;
    items(it.bucket!).push({
      id,
      text: it.text.trim(),
      status,
      ...(it.reason ? { reason: String(it.reason) } : {}),
      quote: it.quote!,
      ...(it.bucket === "commitments_tasks" && WHO.includes(String(it.who)) ? { who: String(it.who) } : {}),
      author: segment!.role,
      ...delegation(it.bucket!, segment!, it.delegated_by),
      source: { session, role: segment!.role, at: now, ...(segment!.uuid ? { message: segment!.uuid } : {}), ...(segment!.at ? { said_at: segment!.at } : {}) },
      history: [{ at: now, status, session, quote: it.quote! }],
      ...readbackTies(it.quote!),
    });
    filed++;
  }
  for (const raw of answer.updates ?? []) {
    const up = raw as { id?: string; status?: string; source?: string; quote?: string };
    const bucket = READ_BUCKETS.find((b) => loadBucketCached(b).some((i) => i.id === up.id));
    const def = bucket ? config.buckets.buckets[bucket] : undefined;
    if (!bucket || !def || !def.statuses.includes(String(up.status)) || !found(up.quote, bySegment.get(String(up.source ?? "")))) {
      dropped++;
      continue;
    }
    const item = items(bucket).find((i) => i.id === up.id)!;
    // Another writer's words don't settle the owner's decisions or goals: a relayed or pasted message reversing one is
    // filed as what it is (a new item, labelled), and the owner's stands until the owner says otherwise.
    const by = bySegment.get(String(up.source ?? ""))!.role;
    if ((by === "relayed" || by === "pasted") && (bucket === "decisions" || bucket === "goals_requirements") && authorOf(item) !== by && authorOf(item) !== "agent") {
      dropped++;
      continue;
    }
    item.status = String(up.status);
    item.history.push({ at: now, status: item.status, session, quote: up.quote!, by });
    updated++;
  }
  function loadBucketCached(key: string): BucketItem[] {
    return items(key);
  }
  // The extensions answering "reading.filed" say which earlier items a new one may be the same as: kept as a labelled
  // guess on the item (never a replacement), and only between items that exist. One that fails changes nothing.
  const fresh = [...changed.values()].flat().filter((i) => i.history.length === 1 && i.history[0]!.at === now && i.source.at === now);
  if (fresh.length) {
    const all = new Map(READ_BUCKETS.flatMap((b) => items(b)).map((i) => [i.id, i]));
    const said = await askExtensions(config, root, "reading.filed", { session, items: fresh.map((i) => ({ id: i.id, text: i.text, quote: i.quote })) });
    for (const { extension, answer } of said) {
      if (!Array.isArray(answer)) continue;
      for (const a of answer as { id?: unknown; related?: unknown }[]) {
        const item = typeof a?.id === "string" ? fresh.find((i) => i.id === a.id) : undefined;
        if (!item || !Array.isArray(a.related)) continue;
        for (const r of a.related as { id?: unknown; why?: unknown }[]) {
          if (typeof r?.id !== "string" || r.id === item.id || !all.has(r.id)) continue;
          item.related = [...(item.related ?? []), { id: r.id, why: typeof r.why === "string" ? r.why : "", by: extension }];
        }
      }
    }
  }
  for (const [key, list] of changed) if (list.length || filed || updated) save(bucketFile(root, key), { items: list });
  const state = typeof answer.current_state === "string" ? answer.current_state.trim() : "";
  if (state) save(bucketFile(root, "current_state"), { items: [{ id: "s-current", text: state, status: "", source: { session, role: "reading", at: now }, history: [] }] });
  save(join(folder, "reading.json"), { offset: next });
  log({ filed, updated, dropped, model: call.used });
  return { call, filed, updated, dropped };
}

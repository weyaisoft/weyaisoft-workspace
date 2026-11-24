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
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorOf, authorPatterns, readEntry, type Author, type Entry } from "./author.js";
import { loadConfig, pattern, type Config } from "./config.js";
import { askExtensions } from "./extensions.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
import { itemStatuses, settleItem, type ItemStatus, type ReadbackState } from "./parts/readback.js";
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
   * channel (R1 …), or text the owner pasted from elsewhere (P1 …). Only the owner's are the owner's words. "tool" (T1 …)
   * is what a tool the agent called returned, summarised (toolSummary): evidence, nobody's words (S67).
   */
  role: Author | "tool";
  text: string;
  /** The transcript entry it starts with (an agent's segment may run over several), and when it was written. */
  uuid?: string;
  at?: string;
  /** An agent's segment's pieces, each with when it was written, so an item's words can be dated where they are. */
  parts?: { text: string; at?: string }[];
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
  /** Each status it had; `by`: who wrote the words that changed it (2026-11-23); `said_at`: when those words were written. */
  history: { at: string; status: string; session: string; quote?: string; by?: Author; said_at?: string }[];
  /**
   * The confirmed read-back items it carries out, by their lasting ids (readback.itemId). `how`: "words" (its words are
   * that item's), "reader" (the reading pass named the item, shown the session's approved items), "confirmation" (filed
   * from the owner's yes to a read-back of one item), "refers back" (the item says it carries out this decision).
   */
  readback_items?: { id: string; readback_at: string; number: number; how?: string }[];
  /** Earlier items an extension says it may be the same as ("reading.filed"): a guess, labelled with who said it. */
  related?: { id: string; why: string; by: string }[];
  /** A goal: the earlier goals it makes more specific (the reading pass named them). */
  refines?: string[];
  /** A question: the decisions or facts filed from the words that answered it (docs/design/buckets.md). */
  answered_by?: string[];
  /** A decision: the choice made instead of a rejected one, or a refusal filed again in the same words (joined). */
  joined?: { text: string; quote: string; at: string }[];
}

const KEY: Record<Author | "tool", string> = { owner: "O", agent: "A", relayed: "R", pasted: "P", tool: "T" };

/** The core's own config, for a caller that gives none (as authorPatterns does). */
let core: Config | null = null;
const coreConfig = () => (core ??= loadConfig(join(tmpdir(), "sieve-no-project"), { SIEVE_HOME: join(tmpdir(), "sieve-no-home") }));

type ToolPart = { type?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; is_error?: boolean; content?: unknown };

/**
 * A tool result, summarised for the reader (S67: it saw only the agent's words, so a task was marked done, or a fact
 * established, on those words alone): the tool, what it was called on, whether it failed, and the output lines that
 * report a result (reading.result_line: a runner's counts, a build's verdict, a commit, a merge). Summarised by what the
 * lines say, not cut to a length: a file a tool read is named, not repeated.
 */
export function toolSummary(config: Config | undefined, call: { name: string; target: string } | undefined, result: ToolPart): string {
  const content = result.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? (content as ToolPart[]).map((c) => (c?.type === "text" ? String((c as { text?: unknown }).text ?? "") : "")).join("\n") : "";
  const shell = !call || call.name === "Bash" || call.name === "PowerShell";
  const resultLine = pattern(config ?? coreConfig(), "reading.result_line");
  const lines = shell ? text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && resultLine.test(l)) : [];
  const what = call ? `${call.name}${call.target ? ` ${call.target}` : ""}` : "a tool";
  return `${what}: ${result.is_error ? "failed or was stopped" : "ran"}${lines.length ? `; its output says: ${lines.join(" | ")}` : ""}`;
}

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
  const counts: Record<Author | "tool", number> = { owner: 0, agent: 0, relayed: 0, pasted: 0, tool: 0 };
  const tally = (into: Record<string, number>, kind: string) => (into[kind] = (into[kind] ?? 0) + 1);
  // The agent's tool calls, by id, so each result is read with what it was called on.
  const calls = new Map<string, { name: string; target: string }>();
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
      if (piece.author === "agent" && last?.role === "agent") {
        last.text += `\n${piece.text}`;
        last.parts?.push({ text: piece.text, ...(e.timestamp ? { at: e.timestamp } : {}) });
      } else
        out.segments.push({
          key: `${KEY[piece.author]}${++counts[piece.author]}`,
          role: piece.author,
          text: piece.text,
          ...stamp,
          ...(piece.author === "agent" ? { parts: [{ text: piece.text, ...(e.timestamp ? { at: e.timestamp } : {}) }] } : {}),
        });
    }
    // The agent's own tool calls and what they returned (a sub-agent's are its own): a result is a segment of its own.
    const content = (e.message as { content?: unknown } | undefined)?.content;
    if (e.isSidechain || !Array.isArray(content)) continue;
    for (const part of content as ToolPart[]) {
      if (e.type === "assistant" && part?.type === "tool_use" && part.id) {
        const input = part.input ?? {};
        const target = String(input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.url ?? input.description ?? "");
        calls.set(part.id, { name: String(part.name ?? "a tool"), target: target.replace(/\s+/g, " ").trim() });
      } else if (e.type === "user" && part?.type === "tool_result") {
        out.segments.push({ key: `T${++counts.tool}`, role: "tool", text: toolSummary(config, calls.get(String(part.tool_use_id ?? "")), part), ...stamp });
      }
    }
  }
  return out;
}

const bucketFile = (root: string, key: string) => join(root, "buckets", `${key}.json`);
export const loadBucket = (root: string, key: string) => load<{ items: BucketItem[] }>(bucketFile(root, key), { items: [] }).items;

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const found = (quote: unknown, segment: Segment | undefined) =>
  typeof quote === "string" && norm(quote).replace(/^["']|["']$/g, "").length > 2 && !!segment && norm(segment.text).includes(norm(quote).replace(/^["']|["']$/g, ""));

/**
 * The items on record the model may settle or reopen (S64, S65, S68, S89: a done task, an answered question and a fact
 * were never shown, so none could be reopened, retracted or marked outdated): questions whatever their status, tasks
 * outstanding, current decisions, live goals, and facts. Every one, with no cap (owner's rule): what was settled long
 * ago can be reopened as well as what was settled today. A completed task is reopened only by the owner rejecting its
 * result, so completed tasks are offered only when the owner speaks in what is read (S94: a hook stopping a later call
 * mustn't reopen a task shown done), and an update reopening one counts only from the owner's words.
 */
function offeredItems(root: string, ownerSpeaks = true): { id: string; bucket: string; status: string; text: string }[] {
  const open: { id: string; bucket: string; status: string; text: string }[] = [];
  const keep: Record<string, (i: BucketItem) => boolean> = {
    questions: () => true,
    commitments_tasks: (i) => i.status === "outstanding" || (ownerSpeaks && i.status === "completed"),
    decisions: (i) => i.status === "current",
    goals_requirements: (i) => i.status !== "dropped",
    knowledge_facts: (i) => i.status === "established" || i.status === "assumption",
  };
  for (const [bucket, test] of Object.entries(keep)) {
    for (const item of loadBucket(root, bucket).filter(test)) open.push({ id: item.id, bucket, status: item.status, text: item.text });
  }
  return open;
}

/**
 * The approved items of the session's confirmed read-backs, still approved, with their lasting ids: the reader is shown
 * them, so an item it files can name the read-back item it carries out (on this repo's records, 0 of 54 decisions and 0
 * of 70 tasks were tied to one: the reader quoted the owner's yes or the agent's report, never the read-back's own
 * line, and was never shown the items or their ids), and the owner's words dropping or replacing one can settle it.
 */
function approvedOffered(config: Config, folder: string | undefined): ItemStatus[] {
  return folder ? itemStatuses(config, folder).filter((i) => i.status === "approved") : [];
}

export function readingPrompt(config: Config, root: string, segments: Segment[], folder?: string): { system: string; user: string } {
  const parts = [config.instructions("reading-pass").trim()];
  for (const key of READ_BUCKETS) {
    const b = config.buckets.buckets[key];
    if (!b) continue;
    parts.push(`\n## ${key} (statuses: ${b.statuses.length ? b.statuses.join(", ") : "none"})\n${config.instructions(b.instructions).trim()}`);
  }
  const open = offeredItems(root, segments.some((s) => s.role === "owner"));
  const approved = approvedOffered(config, folder);
  const label: Record<Author | "tool", string> = {
    owner: "",
    agent: "",
    relayed: "(relayed: another agent or session wrote this into the owner's channel; not the owner's words) ",
    pasted: "(pasted: text the owner pasted from elsewhere; not the owner's own words) ",
    tool: "(tool result: what a tool the agent called returned; evidence, nobody's words) ",
  };
  const body = segments.map((s) => `[${s.key}] ${label[s.role] ?? ""}${s.text}`).join("\n\n");
  const user = [
    "Items on record (settle, reopen, retract or link them with updates):",
    open.length ? open.map((o) => `${o.id} (${o.bucket}, ${o.status}): ${o.text}`).join("\n") : "(none)",
    "",
    "Approved read-back items (the owner confirmed these; name the ones an item carries out in its \"carries\"):",
    approved.length ? approved.map((a) => `${a.id} (item ${a.number} of the read-back confirmed ${a.readback_at}): ${a.text}`).join("\n") : "(none)",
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
  const prompt = readingPrompt(config, root, segments, folder);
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
  let joined = 0;
  // The session's approved read-back items (still approved), and its confirmed read-backs with the owner's yes.
  const approved = approvedOffered(config, folder);
  const confirmations = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] }).confirmed;
  const words = (s: string) => norm(s).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  /**
   * The approved items an item carries out: those the reader named in "carries" (shown the session's approved items
   * with their ids); those whose words are its words (its quote, punctuation aside, holds the item's whole line, or lies
   * in it and is four words or more, or covers half of it); and, for an item filed from the owner's yes to a read-back
   * that approved one item, that item. Only ids of this session's still-approved items count.
   */
  const readbackTies = (quote: string, segment: Segment, carries: unknown): { readback_items?: BucketItem["readback_items"] } => {
    const ties: NonNullable<BucketItem["readback_items"]> = [];
    const add = (a: ItemStatus, how: string) => {
      if (!ties.some((t) => t.id === a.id)) ties.push({ id: a.id, readback_at: a.readback_at, number: a.number, how });
    };
    for (const id of Array.isArray(carries) ? carries : typeof carries === "string" ? [carries] : []) {
      const a = approved.find((x) => x.id === String(id).toLowerCase().trim());
      if (a) add(a, "reader");
    }
    const q = words(quote);
    for (const a of approved) {
      const line = words(a.text);
      if (line && (q.includes(line) || (line.includes(q) && (q.split(" ").length >= 4 || q.length * 2 >= line.length)))) add(a, "words");
    }
    if (segment.role === "owner") {
      // The owner's yes: their words are the confirmation's, and the agent's segment just before holds that read-back.
      const at = segments.indexOf(segment);
      const before = segments.slice(0, at).reverse().find((s) => s.role !== "tool");
      const shown = (c: { readback: string }) => !!before && before.role === "agent" && (words(before.text).includes(words(c.readback)) || words(c.readback).includes(words(before.text)));
      const yes = confirmations.filter((c) => words(c.owner) === words(segment.text) && shown(c));
      for (const c of yes) {
        const of = approved.filter((a) => a.readback_at === c.at);
        if (of.length === 1) add(of[0]!, "confirmation");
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
  /** When an item's words were written: the agent's piece of its segment that holds them, else the segment's start. */
  const saidAt = (s: Segment, quote: string): string | undefined => {
    const q = norm(quote).replace(/^["']|["']$/g, "");
    return [...(s.parts ?? [])].reverse().find((p) => norm(p.text).includes(q))?.at ?? s.at;
  };
  /**
   * Whether the agent's segment's turn (from the owner's message before it to the next) holds a tool result: a fact the
   * agent states is established only when something it ran or read is on record in that turn (B68, S66).
   */
  const toolInTurn = (s: Segment): boolean => {
    const i = segments.indexOf(s);
    for (let k = i - 1; k >= 0 && segments[k]!.role !== "owner"; k--) if (segments[k]!.role === "tool") return true;
    for (let k = i + 1; k < segments.length && segments[k]!.role !== "owner"; k++) if (segments[k]!.role === "tool") return true;
    return false;
  };
  /**
   * An id as the reader wrote it, resolved to an item on record or an approved read-back item: exactly, or with its type
   * prefix left off ("1a2b3c4d" for q-1a2b3c4d: S52, such an update was dropped) when exactly one item has that hex.
   */
  const resolveId = (raw: unknown): { bucket?: string; id: string } | null => {
    const id = String(raw ?? "").trim().toLowerCase();
    if (!id) return null;
    const bucket = READ_BUCKETS.find((b) => items(b).some((i) => i.id === id));
    if (bucket) return { bucket, id };
    if (approved.some((a) => a.id === id)) return { id };
    if (!/^[0-9a-f]{8}$/.test(id)) return null;
    const hits = [
      ...READ_BUCKETS.flatMap((b) => items(b).filter((i) => i.id.endsWith(`-${id}`)).map((i) => ({ bucket: b, id: i.id }))),
      ...approved.filter((a) => a.id === `r-${id}`).map((a) => ({ id: a.id })),
    ];
    return hits.length === 1 ? hits[0]! : null;
  };
  /** Code names an item holds (CACHE_KEY_PREFIX, cacheKey, cache_key), for telling two refusals of one thing. */
  const codeNames = (s: string) => new Set((s.match(/\b(?:[A-Za-z]+_[A-Za-z0-9_]+|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]{3,})\b/g) ?? []).map((w) => w.toLowerCase()));
  const overlaps = (a: string, b: string) => {
    const x = words(a);
    const y = words(b);
    return x.length > 2 && y.length > 2 && (x.includes(y) || y.includes(x));
  };
  // The new items of this pass, each with the segment it was filed from.
  const filedFrom = new Map<string, string>();
  for (const raw of answer.items ?? []) {
    const it = raw as { bucket?: string; text?: string; status?: string; reason?: string; who?: string; source?: string; quote?: string; delegated_by?: unknown; carries?: unknown; refines?: unknown };
    const def = it.bucket && READ_BUCKETS.includes(it.bucket) ? config.buckets.buckets[it.bucket] : undefined;
    const named = bySegment.get(String(it.source ?? ""));
    // A tool's output is evidence, never anyone's words: nothing is filed as said by it.
    const segment = named?.role === "tool" ? undefined : (named as (Segment & { role: Author }) | undefined);
    let status = it.status ?? "";
    const statusOk = def ? (def.statuses.length ? def.statuses.includes(status) : status === "") : false;
    if (!def || !statusOk || typeof it.text !== "string" || !it.text.trim() || !found(it.quote, segment)) {
      dropped++;
      continue;
    }
    let reason = it.reason ? String(it.reason) : "";
    if (it.bucket === "knowledge_facts" && status === "established" && segment!.role !== "owner" && !toolInTurn(segment!)) {
      status = "assumption";
      reason = reason || "stated in words alone: nothing run or read in its turn shows it";
    }
    // One refusal is one item (B22, S101, S102): a second rejected decision filed from the same message, in words that
    // overlap the first's or naming the same code name, joins the first (kept on it), in whichever order they came.
    if (it.bucket === "decisions" && status === "rejected") {
      const names = codeNames(`${it.text} ${it.quote}`);
      const same = items("decisions").find(
        (d) =>
          d.status === "rejected" &&
          filedFrom.get(d.id) === it.source &&
          (overlaps(d.quote ?? "", it.quote!) || overlaps(d.text, it.text!) || [...codeNames(`${d.text} ${d.quote ?? ""}`)].some((n) => names.has(n))),
      );
      if (same) {
        (same.joined ??= []).push({ text: it.text.trim(), quote: it.quote!, at: now });
        joined++;
        continue;
      }
    }
    const id = `${PREFIX[it.bucket!]}-${createHash("sha1").update(`${it.bucket}\n${it.text}\n${session}\n${position.offset}`).digest("hex").slice(0, 8)}`;
    // A goal that makes an earlier live goal more specific links to it (S73), when the reader names it.
    const refines =
      it.bucket === "goals_requirements"
        ? [...new Set((Array.isArray(it.refines) ? it.refines : it.refines ? [it.refines] : []).map((r) => resolveId(r)).filter((r) => r?.bucket === "goals_requirements" && items(r.bucket).some((g) => g.id === r.id && g.status !== "dropped")).map((r) => r!.id))]
        : [];
    items(it.bucket!).push({
      id,
      text: it.text.trim(),
      status,
      ...(reason ? { reason } : {}),
      quote: it.quote!,
      ...(it.bucket === "commitments_tasks" && WHO.includes(String(it.who)) ? { who: String(it.who) } : {}),
      author: segment!.role,
      ...delegation(it.bucket!, segment!, it.delegated_by),
      source: { session, role: segment!.role, at: now, ...(segment!.uuid ? { message: segment!.uuid } : {}), ...(saidAt(segment!, it.quote!) ? { said_at: saidAt(segment!, it.quote!) } : {}) },
      history: [{ at: now, status, session, quote: it.quote! }],
      ...readbackTies(it.quote!, segment!, it.carries),
      ...(refines.length ? { refines } : {}),
    });
    filedFrom.set(id, String(it.source));
    filed++;
  }
  // Updates in the order their words were said, not the order the reader listed them (S89: an answer then the
  // reopening before it, listed in that order, left the question reopened).
  const order = (u: unknown) => {
    const at = segments.findIndex((s) => s.key === String((u as { source?: unknown })?.source ?? ""));
    return at < 0 ? segments.length : at;
  };
  const updates = (answer.updates ?? []).map((u, i) => ({ u, i })).sort((a, b) => order(a.u) - order(b.u) || a.i - b.i).map((x) => x.u);
  for (const raw of updates) {
    const up = raw as { id?: string; status?: string; source?: string; quote?: string; carries?: unknown };
    const target = resolveId(up.id);
    const from = bySegment.get(String(up.source ?? ""));
    if (!target || !from || from.role === "tool" || !found(up.quote, from)) {
      dropped++;
      continue;
    }
    const by = from.role;
    // An approved read-back item the owner's own words drop or replace (owner, 2026-11-23: a reversed approval was
    // still shown as work to keep to): marked so in the session's read-back record.
    if (!target.bucket) {
      if (by !== "owner" || (up.status !== "dropped" && up.status !== "replaced") || !settleItem(config, folder, target.id, up.status, now, up.quote!)) dropped++;
      else updated++;
      continue;
    }
    const bucket = target.bucket;
    const def = config.buckets.buckets[bucket];
    const item = items(bucket).find((i) => i.id === target.id)!;
    const ties = readbackTies("", from, up.carries).readback_items?.filter((t) => t.how === "reader") ?? [];
    const sameStatus = String(up.status ?? item.status) === item.status;
    if (!def || (!def.statuses.includes(String(up.status)) && !(sameStatus && ties.length))) {
      dropped++;
      continue;
    }
    // Another writer's words don't settle the owner's decisions or goals: a relayed or pasted message reversing one is
    // filed as what it is (a new item, labelled), and the owner's stands until the owner says otherwise.
    if ((by === "relayed" || by === "pasted") && (bucket === "decisions" || bucket === "goals_requirements") && authorOf(item) !== by && authorOf(item) !== "agent") {
      dropped++;
      continue;
    }
    // A completed task is reopened only by the owner's words (rejecting its result), never by the agent's or a tool's.
    if (bucket === "commitments_tasks" && item.status === "completed" && String(up.status) === "outstanding" && by !== "owner") {
      dropped++;
      continue;
    }
    // An item already on record that carries out an approved read-back item, named by the reader (L60: a decision made
    // before a read-back, carried out under it, never reached its code).
    for (const t of ties) if (!item.readback_items?.some((x) => x.id === t.id)) (item.readback_items ??= []).push(t);
    if (!sameStatus) {
      item.status = String(up.status);
      const said = saidAt(from, up.quote!);
      item.history.push({ at: now, status: item.status, session, quote: up.quote!, by, ...(said ? { said_at: said } : {}) });
    }
    // An answered question links to the decisions and facts this pass filed from the words that answered it (S95, S98).
    if (bucket === "questions" && item.status === "answered") {
      const answers = ["decisions", "knowledge_facts"].flatMap((b) => items(b).filter((i) => filedFrom.get(i.id) === up.source && overlaps(i.quote ?? "", up.quote!)));
      for (const a of answers) if (!item.answered_by?.includes(a.id)) (item.answered_by ??= []).push(a.id);
    }
    updated++;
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
  log({ filed, updated, dropped, ...(joined ? { joined } : {}), model: call.used });
  return { call, filed, updated, dropped };
}

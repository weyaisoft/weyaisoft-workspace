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
import type { Config } from "./config.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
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
  role: "owner" | "agent";
  text: string;
}

export interface BucketItem {
  id: string;
  text: string;
  status: string;
  reason?: string;
  quote?: string;
  /** Whose task it is, apart from who said it (source.role): "owner", "agent" or "other". Commitments only. */
  who?: string;
  source: { session: string; role: string; at: string };
  history: { at: string; status: string; session: string; quote?: string }[];
}

type Content = string | { type?: string; text?: string }[];
type Entry = {
  type?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  message?: { content?: Content };
  /** What the owner types while the agent is busy is stored as a queued_command attachment, not a user entry. */
  attachment?: { type?: string; prompt?: Content; origin?: { kind?: string } };
};

const textOf = (content: Content | undefined): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter((p) => p?.type === "text" && p.text).map((p) => p.text).join("\n") : "";

/** The owner's and the agent's words in the transcript after `offset`, and the offset to read from next time. */
export function readSegments(path: string, offset: number): { segments: Segment[]; next: number } {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return { segments: [], next: offset };
  }
  if (size <= offset) return { segments: [], next: size < offset ? 0 : offset };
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
  const segments: Segment[] = [];
  let owners = 0;
  let agents = 0;
  for (const line of text.slice(0, end).split("\n")) {
    if (!line.trim()) continue;
    let e: Entry;
    try {
      e = JSON.parse(line) as Entry;
    } catch {
      continue;
    }
    if (e.isSidechain || e.isMeta) continue;
    // A queued message is the owner's only when Claude Code marks it typed by a human: task notices, a lead's relayed
    // messages ("peer", or no origin), CI events and delegate results are queued too (found over this PC's transcripts).
    const queuedByOwner = e.type === "attachment" && e.attachment?.type === "queued_command" && e.attachment.origin?.kind === "human";
    const words = queuedByOwner ? textOf(e.attachment?.prompt) : textOf(e.message?.content);
    if (!words.trim()) continue;
    if (e.type === "user" || queuedByOwner) {
      if (/^\s*(<|Caveat:|\[Request interrupted)/.test(words)) continue;
      segments.push({ key: `O${++owners}`, role: "owner", text: words.trim() });
    } else if (e.type === "assistant") {
      const last = segments.at(-1);
      if (last?.role === "agent") last.text += `\n${words.trim()}`;
      else segments.push({ key: `A${++agents}`, role: "agent", text: words.trim() });
    }
  }
  return { segments, next: start + Buffer.byteLength(text.slice(0, end), "utf8") };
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
  const body = segments.map((s) => `[${s.key}] ${s.text}`).join("\n\n");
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
  const { segments, next } = readSegments(transcript, position.offset);
  if (!segments.length) {
    save(join(folder, "reading.json"), { offset: next });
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
  for (const raw of answer.items ?? []) {
    const it = raw as { bucket?: string; text?: string; status?: string; reason?: string; who?: string; source?: string; quote?: string };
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
      source: { session, role: segment!.role, at: now },
      history: [{ at: now, status, session, quote: it.quote! }],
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
    item.status = String(up.status);
    item.history.push({ at: now, status: item.status, session, quote: up.quote! });
    updated++;
  }
  function loadBucketCached(key: string): BucketItem[] {
    return items(key);
  }
  for (const [key, list] of changed) if (list.length || filed || updated) save(bucketFile(root, key), { items: list });
  const state = typeof answer.current_state === "string" ? answer.current_state.trim() : "";
  if (state) save(bucketFile(root, "current_state"), { items: [{ id: "s-current", text: state, status: "", source: { session, role: "reading", at: now }, history: [] }] });
  save(join(folder, "reading.json"), { offset: next });
  mkdirSync(root, { recursive: true });
  appendFileSync(join(root, "reading.jsonl"), `${JSON.stringify({ at: now, session, segments: segments.length, filed, updated, dropped, model: call.used })}\n`);
  return { call, filed, updated, dropped };
}

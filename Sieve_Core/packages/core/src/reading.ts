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
import { loadConfig, pattern, statusOf, type Config } from "./config.js";
import { experiment, parseWhen, type Condition } from "./conditions.js";
import { askExtensions } from "./extensions.js";
import { callRole, type CallOptions, type RoleResult } from "./models.js";
import { readLinks } from "./parts/changes.js";
import { itemStatuses, namesItem, settleItem, type ItemStatus, type ReadbackState } from "./parts/readback.js";
import { run } from "./repo.js";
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
   * is what a tool the agent called returned, summarised (toolSummary): evidence, nobody's words (S67). "record" (E1 …)
   * is what Sieve's change record shows about an open task (taskEvidence): commits on the main branch naming it.
   */
  role: Author | "tool" | "record";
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
   * "agent": the owner approved it, but its words are the agent's (owner, 2026-11-25, r-b1eb37b6): filed from the
   * owner's yes to a read-back, in the read-back's wording, not in words the owner wrote. The brief lists it apart from
   * the owner's own words, so the agent never takes its own read-back wording for the owner's.
   */
  wording?: "agent";
  /**
   * A choice the agent made because the owner left it to them: the owner's words that handed it over, and where they
   * were said. Decisions in the agent's words only.
   */
  delegation?: { quote: string; session: string; message?: string; said_at?: string };
  /**
   * Problems only: a lesson about how to work, not a fault to fix. It stays open (it is what was learned), and the
   * end-of-turn check doesn't send a turn back for it (2026-11-26, p-2373eaae: each lesson did, and restating it filed
   * another).
   */
  lesson?: boolean;
  /**
   * Commitments and decisions only: the condition its words name that Sieve observes (conditions.ts), so Sieve brings
   * it back when that happens (subscriptions.ts; owner, 2026-11-26, r-f5f9829f).
   */
  when?: Condition;
  /**
   * `at` is when the pass filed it; `message` and `said_at` (2026-11-23) are the transcript entry its words came from
   * and when they were said.
   */
  source: { session: string; role: string; at: string; message?: string; said_at?: string };
  /**
   * Each status it had; `by`: who wrote the words that changed it (2026-11-23); `said_at`: when those words were
   * written; `unsure`: not every reading of the pass made this change (S59).
   */
  history: {
    at: string;
    status: string;
    session: string;
    quote?: string;
    by?: Author;
    said_at?: string;
    unsure?: boolean;
    /** A task settled from Sieve's change record (a record segment), not anyone's words: what the record showed. */
    evidence?: string;
  }[];
  /**
   * Why it is unsure (S59): the reading pass reads each piece more than once (settings reading.runs), and not every
   * reading filed it ("filed by 1 of 2 readings"), the readings gave it different statuses, or its last status change
   * was made by only some of them. Shown so in the brief and the app.
   */
  unsure?: string;
  /**
   * The confirmed read-back items it carries out, by their lasting ids (readback.itemId). `how`: "words" (its words are
   * that item's), "reader" (the reading pass named the item, shown the session's approved items), "confirmation" (filed
   * from the owner's yes to a read-back of one item), "refers back" (the item says it carries out this decision).
   */
  readback_items?: { id: string; readback_at: string; number: number; how?: string }[];
  /**
   * A decision in the agent's words: the recorded changes of the turn it was said in (decision-work.ts), so it reaches
   * the diffs and code that carried it out. `changes` empty: that turn changed nothing; `brought`: the changes of the
   * commits a pull in the turn brought in; `prs` and `named`: the merged pull requests its words name, and the changes
   * their commits carry.
   */
  work?: { changes: string[]; how: "turn"; from: string | null; to: string; brought?: string[]; prs?: number[]; named?: string[] };
  /** Earlier items an extension says it may be the same as ("reading.filed"): a guess, labelled with who said it. */
  related?: { id: string; why: string; by: string }[];
  /**
   * A goal: the earlier goals it makes more specific, named by the reading pass, or, when the reader named none, by the
   * judge Sieve asks itself (refinesCheck; S73).
   */
  refines?: string[];
  /** A question: the decisions or facts filed from the words that answered it (docs/design/buckets.md). */
  answered_by?: string[];
  /** A decision: the choice made instead of a rejected one, or a refusal filed again in the same words (joined). */
  joined?: { text: string; quote: string; at: string }[];
}

const KEY: Record<Author | "tool" | "record", string> = { owner: "O", agent: "A", relayed: "R", pasted: "P", tool: "T", record: "E" };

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
  const counts: Record<Author | "tool" | "record", number> = { owner: 0, agent: 0, relayed: 0, pasted: 0, tool: 0, record: 0 };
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
export const saveBucket = (root: string, key: string, items: BucketItem[]) => save(bucketFile(root, key), { items });

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const found = (quote: unknown, segment: Segment | undefined) =>
  typeof quote === "string" && norm(quote).replace(/^["']|["']$/g, "").length > 2 && !!segment && norm(segment.text).includes(norm(quote).replace(/^["']|["']$/g, ""));
/** A text's words, punctuation aside, for telling whether two texts say the same. */
const wordsOf = (s: string) => norm(s).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();

/** The confirmations (by when they were recorded) a pass that answered found the owner's message for, per session. */
const CONFIRMATIONS_READ = "reading-confirmations.json";

/** An owner's message in what is read that confirmed a read-back, with the read-back's items still approved. */
interface ConfirmedHere {
  segment: Segment;
  readback_at: string;
  items: ItemStatus[];
}

/**
 * The read-backs the owner confirmed in what is read (2026-11-24: the owner's "yes to both" to a two-item read-back
 * filed neither item as a decision; the read-back had been read in the pass before, so the reader saw a bare "yes to
 * both", and was shown the approved items only as a list to name in "carries"). A confirmation is the owner's message
 * whose words are its own (readback.json keeps them) and that either follows the agent's message holding that
 * read-back, or is the owner's last message in what is read written at or before the confirmation was recorded (the
 * UserPromptSubmit hook records it after the message is written: measured on this repo's two real sessions,
 * 2026-11-24, 40 of 40 confirmations 0.1 to 4.1 s after their message): so the same words said again later ("yes")
 * are never taken for an earlier confirmation, nor a confirmation for words said after it. A confirmation found once
 * by a pass that answered is not looked for again (CONFIRMATIONS_READ).
 */
function confirmedHere(config: Config, folder: string | undefined, segments: Segment[]): ConfirmedHere[] {
  if (!folder) return [];
  const approved = approvedOffered(config, folder);
  if (!approved.length) return [];
  const confirmations = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] }).confirmed ?? [];
  const done = new Set(load<{ read: string[] }>(join(folder, CONFIRMATIONS_READ), { read: [] }).read ?? []);
  const owners = segments.filter((s) => s.role === "owner");
  const out: ConfirmedHere[] = [];
  for (const c of confirmations.filter((x) => !done.has(x.at))) {
    const items = approved.filter((a) => a.readback_at === c.at);
    if (!items.length) continue;
    const latest = owners.filter((s) => s.at && s.at <= c.at).at(-1);
    const shownBefore = (s: Segment) => {
      const before = segments.slice(0, segments.indexOf(s)).reverse().find((x) => x.role !== "tool" && x.role !== "record");
      return !!before && before.role === "agent" && (wordsOf(before.text).includes(wordsOf(c.readback)) || wordsOf(c.readback).includes(wordsOf(before.text)));
    };
    const segment = owners.find((s) => wordsOf(s.text) === wordsOf(c.owner) && (s === latest || shownBefore(s)));
    if (segment) out.push({ segment, readback_at: c.at, items });
  }
  return out;
}

/** What the readers are shown beside an owner's message that confirmed a read-back: the items it approved, with their ids. */
function confirmationNotes(here: ConfirmedHere[]): Map<string, string> {
  const notes = new Map<string, string>();
  for (const h of here) {
    const lines = h.items.map((a) => `${a.id} (item ${a.number}): ${a.text}`);
    const note = `(Sieve: with these words the owner confirmed a read-back; each item it approves is the owner's decision, or work the owner approved:\n${lines.join("\n")})`;
    notes.set(h.segment.key, notes.has(h.segment.key) ? `${notes.get(h.segment.key)}\n${note}` : note);
  }
  return notes;
}

/** Which commits naming an open task have been shown to a reading that answered (`${task} ${commit}` → when). */
const EVIDENCE_FILE = "task-evidence.json";

/** The branch work is merged into: the remote's default branch, else a local main or master. Null outside git. */
export function mainBranch(project: string): string | null {
  for (const ref of ["origin/HEAD", "origin/main", "origin/master", "main", "master"]) {
    try {
      run(project, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
      return ref;
    } catch {
      // not there: the next one
    }
  }
  return null;
}

/**
 * What Sieve's change record shows about the open tasks (2026-11-24: tasks finished in merged pull requests stayed
 * outstanding, as the reader settled a task only from words in the turn it read, and the change record, which knows
 * which commit names which task, never fed a task's status). Each open task that a recorded commit (links.jsonl) names
 * in its own message, with a commit on the main branch not shown to a reading before, gets one record segment, listing
 * every commit on the main branch whose message names it, so the reader can settle the task from
 * it. A commit naming a task doesn't prove the task is done (a task can take several commits; the standing job is
 * named by dozens): the reader decides, from what the commits say and the task's own words. Shown once per commit, so
 * a task left open isn't put again until more of its work reaches the main branch.
 */
export function taskEvidence(root: string, project: string | undefined): { segments: Segment[]; shown: string[] } {
  const none = { segments: [], shown: [] };
  if (!project) return none;
  const open = loadBucket(root, "commitments_tasks").filter((t) => t.status === "outstanding");
  if (!open.length) return none;
  const links = readLinks(root);
  const naming = (id: string) => {
    const commits = new Map<string, string>();
    for (const l of links) {
      const named = l.items.some((i) => i.id === id) || (l.tied ?? []).some((t) => t.items.some((i) => i.id === id)) || l.subject.includes(id);
      if (named && !commits.has(l.commit)) commits.set(l.commit, l.subject);
    }
    return commits;
  };
  const wanted = open.map((t) => ({ t, commits: naming(t.id) })).filter((x) => x.commits.size);
  if (!wanted.length) return none;
  const branch = mainBranch(project);
  if (!branch) return none;
  const shown = load<{ shown: Record<string, string> }>(join(root, EVIDENCE_FILE), { shown: {} }).shown ?? {};
  const onMain = new Map<string, boolean>();
  const merged = (sha: string) => {
    if (!onMain.has(sha)) {
      try {
        run(project, ["merge-base", "--is-ancestor", sha, branch]);
        onMain.set(sha, true);
      } catch {
        onMain.set(sha, false); // not on it yet, or a commit this clone doesn't have
      }
    }
    return onMain.get(sha)!;
  };
  // The commit's own message must name the task: the record ties a commit to the tasks the agent's words named before
  // it too, and replayed on this repo's records (2026-11-24) three of the four commits so tied to the foreground-guard
  // task were about other work (compaction repair, approvals), which a reader can't tell from a task's evidence.
  const messages = new Map<string, string>();
  const message = (sha: string) => {
    if (!messages.has(sha)) {
      try {
        messages.set(sha, run(project, ["show", "-s", "--format=%B", sha]));
      } catch {
        messages.set(sha, "");
      }
    }
    return messages.get(sha)!;
  };
  const out: { segments: Segment[]; shown: string[] } = { segments: [], shown: [] };
  for (const { t, commits } of wanted) {
    const on = [...commits].filter(([sha]) => merged(sha) && message(sha).includes(t.id));
    const fresh = on.filter(([sha]) => !shown[`${t.id} ${sha}`]);
    if (!fresh.length) continue;
    const list = on.map(([sha, subject]) => `${sha.slice(0, 8)} "${subject}"`).join("; ");
    const counted = `${on.length} ${on.length === 1 ? "commit" : "commits"}`;
    out.segments.push({ key: `E${out.segments.length + 1}`, role: "record", text: `Task ${t.id} ("${t.text}") is named by ${counted} now on the main branch (${branch}): ${list}.` });
    out.shown.push(...fresh.map(([sha]) => `${t.id} ${sha}`));
  }
  return out;
}

/** Whether a record segment can settle this update: an open task it names, set completed. */
const recordSettles = (bucket: string | undefined, id: string, status: unknown, from: Segment) =>
  from.role === "record" && bucket === "commitments_tasks" && status === "completed" && from.text.startsWith(`Task ${id} `);

/**
 * The items on record the model may settle or reopen (S64, S65, S68, S89: a done task, an answered question and a fact
 * were never shown, so none could be reopened, retracted or marked outdated): questions whatever their status, tasks
 * outstanding, current decisions, live goals, and facts. Every one, with no cap (owner's rule): what was settled long
 * ago can be reopened as well as what was settled today. A completed task is reopened only by the owner rejecting its
 * result, so completed tasks are offered only when the owner speaks in what is read (S94: a hook stopping a later call
 * mustn't reopen a task shown done), and an update reopening one counts only from the owner's words. Tasks the owner put
 * off (deferred), so the owner can take one up again, and open problems, so one can be settled as fixed or retracted
 * (2026-11-24: problems were never shown, so none was ever settled, and the brief carried every one); a problem filed
 * before problems had statuses is shown as open. Fixed problems aren't offered: one that comes back is filed again.
 */
function offeredItems(config: Config, root: string, ownerSpeaks = true): { id: string; bucket: string; status: string; text: string }[] {
  const open: { id: string; bucket: string; status: string; text: string }[] = [];
  const keep: Record<string, (status: string) => boolean> = {
    questions: () => true,
    commitments_tasks: (s) => s === "outstanding" || s === "deferred" || (ownerSpeaks && s === "completed"),
    decisions: (s) => s === "current",
    goals_requirements: (s) => s !== "dropped",
    knowledge_facts: (s) => s === "established" || s === "assumption",
    problems_corrections: (s) => s === "open",
  };
  for (const [bucket, test] of Object.entries(keep)) {
    for (const item of loadBucket(root, bucket)) {
      const status = statusOf(config, bucket, item);
      if (test(status)) open.push({ id: item.id, bucket, status, text: item.text });
    }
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

/** The segments as the readers are shown them, each with its key and, for words that aren't the owner's or the agent's, what they are. */
function conversationBody(segments: Segment[], notes = new Map<string, string>()): string {
  const label: Record<Author | "tool" | "record", string> = {
    owner: "",
    agent: "",
    relayed: "(relayed: another agent or session wrote this into the owner's channel; not the owner's words) ",
    pasted: "(pasted: text the owner pasted from elsewhere; not the owner's own words) ",
    tool: "(tool result: what a tool the agent called returned; evidence, nobody's words) ",
    record: "(record: what Sieve's change record shows now; evidence, nobody's words) ",
  };
  return segments.map((s) => `[${s.key}] ${label[s.role] ?? ""}${s.text}${notes.has(s.key) ? `\n${notes.get(s.key)}` : ""}`).join("\n\n");
}

export function readingPrompt(config: Config, root: string, segments: Segment[], folder?: string): { system: string; user: string } {
  const parts = [config.instructions("reading-pass").trim()];
  // The E3b experiment (settings subscriptions.experiment.facts_problems, off by default): conditions on facts and problems too.
  if (experiment(config).facts_problems) parts.push(config.instructions("reading-pass-when-more").trim());
  for (const key of READ_BUCKETS) {
    const b = config.buckets.buckets[key];
    if (!b) continue;
    parts.push(`\n## ${key} (statuses: ${b.statuses.length ? b.statuses.join(", ") : "none"})\n${config.instructions(b.instructions).trim()}`);
  }
  const open = offeredItems(config, root, segments.some((s) => s.role === "owner"));
  const approved = approvedOffered(config, folder);
  const body = conversationBody(segments, confirmationNotes(confirmedHere(config, folder, segments)));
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
  /** The first reading's call (the one that answered, else the first tried). */
  call: RoleResult | null;
  /** Every model call the pass made: each reading's, and the refines check's. */
  calls: RoleResult[];
  filed: number;
  updated: number;
  dropped: number;
}

/** How many times the reading pass reads each piece (settings reading.runs; 2 by default, 1 switches the second off). */
export function readingRuns(config: Config): number {
  const runs = config.settings.reading?.runs;
  return Number.isInteger(runs) && runs! >= 1 ? runs! : 2;
}

/** What a reading of the pass filed, as the reading log keeps a disagreement. */
type Told = { bucket?: string; text?: string; status?: string; source?: string; quote?: string; id?: string; why: string; /** Which readings made it, from 1. */ by?: number[] };

/**
 * The refines check (S73): for goals this pass filed with no "refines" from the reader, Sieve itself asks the judge, in
 * one call, whether each makes a goal on record (or one filed before it in this pass) more specific, and links what it
 * names. It doesn't rest on the reader remembering to name the link. When no model answers, the patterns
 * (reading.refines_specific, reading.plain_word) keep a possible link as a guess (related, by the patterns), never as a
 * link, and the call's announcements say so.
 */
async function refinesCheck(
  config: Config,
  fresh: BucketItem[],
  earlier: BucketItem[],
  options: Omit<CallOptions, "system" | "user" | "maxTokens" | "accept">,
): Promise<RoleResult | null> {
  // Each new goal's candidates: the live goals on record, and the new goals filed before it.
  const candidates = (i: number) => [...earlier, ...fresh.slice(0, i)];
  const asked = fresh.map((g, i) => ({ g, i })).filter(({ i }) => candidates(i).length);
  if (!asked.length) return null;
  const record = [...earlier, ...fresh.slice(0, -1)];
  const ids = new Set(record.map((g) => g.id));
  const user = [
    "Goals on record:",
    ...record.map((g) => `${g.id}: ${g.text}`),
    "",
    "New goals:",
    ...asked.map(({ g }, n) => `${n + 1}: ${g.text} (from the words: "${g.quote ?? g.text}")`),
  ].join("\n");
  const parse = (text: string): Map<number, string[]> | null => {
    const out = new Map<number, string[]>();
    const lines = text.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 1 && /^none\.?$/i.test(lines[0]!)) return out;
    for (const line of lines) {
      const m = /^(\d+)\s*[:.)-]\s*(.+)$/.exec(line);
      if (!m || Number(m[1]) < 1 || Number(m[1]) > asked.length) return null;
      const rest = m[2]!.trim();
      out.set(Number(m[1]), /^none\.?$/i.test(rest) ? [] : rest.split(/[\s,;]+/).map((x) => x.toLowerCase().replace(/[^a-z0-9-]/g, "")).filter((x) => ids.has(x)));
    }
    return out;
  };
  const call = await callRole(config, "judge", { ...options, system: config.instructions("judge-refines"), user, accept: (t) => parse(t) !== null });
  const named = call.text ? parse(call.text) : null;
  if (named) {
    asked.forEach(({ g, i }, n) => {
      const allowed = new Set(candidates(i).map((c) => c.id));
      const links = [...new Set(named.get(n + 1) ?? [])].filter((id) => allowed.has(id));
      if (links.length) g.refines = links;
    });
    return call;
  }
  // No model answered: a guess from the words, labelled, never a link.
  const specific = pattern(config, "reading.refines_specific");
  const plain = pattern(config, "reading.plain_word");
  const aim = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_/.-]*/gu) ?? []).map((w) => w.replace(/[./-]+$/, "")).filter((w) => w.length > 2 && !/^\d+$/.test(w) && !plain.test(w)));
  const stem = (w: string) => w.replace(/(?:es|s)$/, "");
  let guessed = 0;
  for (const { g, i } of asked) {
    if (!specific.test(g.text)) continue;
    const mine = new Set([...aim(g.text)].map(stem));
    for (const c of candidates(i)) {
      const shared = [...aim(c.text)].map(stem).filter((w) => mine.has(w));
      if (!shared.length || specific.test(c.text)) continue;
      g.related = [...(g.related ?? []), { id: c.id, why: `may make it more specific (no model answered; the word patterns' guess from the shared word "${shared[0]}" and the measure this goal states)`, by: "patterns" }];
      guessed++;
    }
  }
  call.announcements.push(
    `Sieve (refines check): no model answered whether the goals just filed make earlier goals more specific; the word patterns ${guessed ? `kept ${guessed} possible ${guessed === 1 ? "link" : "links"} as a guess (related, not a link)` : "found no possible link"}.`,
  );
  return call;
}

type TieItem = { bucket?: string; text?: string; status?: string; source?: string; quote?: string };

/**
 * The tie-break reading (owner, 2026-11-24, r-a655753a): one more reading, by the batch role, about just what the
 * readings disagreed on: each disputed item (its bucket, the words it was filed from, the statuses its bucket takes) to
 * file with a status or leave out, and each item whose status the readings disputed (its status now, the statuses it can
 * take) to set or leave unchanged; never what the readings answered for them. It reads the same conversation by the same instructions, under its own (reading-tiebreak.md) so it isn't
 * taken for a reading. Its votes, by candidate id (I1 …, U1 …): a status; "" for an item in a bucket without statuses;
 * null for "leave out" or "unchanged". An answer that misses a candidate or gives a status that can't be is refused,
 * so the role's fallback is asked; when no model answers, the votes are null.
 */
async function tiebreakReading(
  config: Config,
  segments: Segment[],
  readingSystem: string,
  disputedItems: TieItem[][],
  targets: string[],
  describe: (id: string) => { what: string; text: string; statuses: string[]; status: string },
  options: Omit<CallOptions, "system" | "user" | "maxTokens" | "accept">,
  notes: Map<string, string>,
): Promise<{ call: RoleResult; votes: Map<string, string | null> | null; same: Map<number, number> }> {
  const statusesOf = (bucket?: string) => (bucket ? config.buckets.buckets[bucket]?.statuses ?? [] : []);
  // The candidates, never what the readings answered for them (the statuses they gave, the changes they proposed): shown
  // that, the tie-break reading agreed with it (measured live, 2026-11-24: shown "the readers filed it as", it filed 21
  // of 22 disputed items; not shown, 12 of 21; three blind readings' majority filed 7 of 22).
  const lines: string[] = [];
  disputedItems.forEach((readings, i) => {
    const first = readings[0]!;
    const statuses = statusesOf(first.bucket);
    lines.push(`I${i + 1}. An item in ${first.bucket} (${statuses.length ? `statuses it takes: ${statuses.join(", ")}` : "a bucket without statuses"}), from [${first.source}], the words "${first.quote}": "${first.text}".`);
  });
  targets.forEach((id, j) => {
    const d = describe(id);
    lines.push(`U${j + 1}. ${id} (${d.what}): "${d.text}". Statuses it can take: ${d.statuses.join(", ")}.`);
  });
  const user = ["The conversation to read:", conversationBody(segments, notes), "", "Candidates:", ...lines].join("\n");
  const system = `${config.instructions("reading-tiebreak").trim()}\n\n${readingSystem}`;
  const parse = (text: string): Map<string, string | null> | null => {
    const body = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    let value: { answers?: Record<string, unknown> };
    try {
      value = JSON.parse(body) as typeof value;
    } catch {
      return null;
    }
    const answers = value && typeof value === "object" ? value.answers : undefined;
    if (!answers || typeof answers !== "object") return null;
    const out = new Map<string, string | null>();
    for (let i = 0; i < disputedItems.length; i++) {
      const raw = answers[`I${i + 1}`];
      if (typeof raw !== "string") return null;
      const a = raw.trim().toLowerCase();
      const bucket = disputedItems[i]![0]!.bucket;
      const statuses = statusesOf(bucket);
      // "file" in a bucket with statuses is its default, when it names one (problems: open).
      const byDefault = bucket ? config.buckets.buckets[bucket]?.default_status : undefined;
      if (a === "leave out") out.set(`I${i + 1}`, null);
      else if (!statuses.length && a === "file") out.set(`I${i + 1}`, "");
      else if (byDefault && a === "file") out.set(`I${i + 1}`, byDefault);
      else if (statuses.includes(a)) out.set(`I${i + 1}`, a);
      else return null;
    }
    for (let j = 0; j < targets.length; j++) {
      const raw = answers[`U${j + 1}`];
      if (typeof raw !== "string") return null;
      const a = raw.trim().toLowerCase();
      const d = describe(targets[j]!);
      if (a === "unchanged" || a === d.status) out.set(`U${j + 1}`, null);
      else if (d.statuses.includes(a)) out.set(`U${j + 1}`, a);
      else return null;
    }
    return out;
  };
  const call = await callRole(config, "batch", { ...options, system, user, accept: (t) => parse(t) !== null });
  const votes = call.text ? parse(call.text) : null;
  // Which disputed items it says are the same thing as an earlier one (by index, from 0): kept as given; which joins
  // can be made (same bucket, different readings) is decided by the caller. Anything else in "same" is ignored.
  const same = new Map<number, number>();
  if (votes) {
    const body = call.text!.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    const given = (JSON.parse(body) as { same?: unknown }).same;
    if (given && typeof given === "object") {
      for (const [later, earlier] of Object.entries(given as Record<string, unknown>)) {
        const l = /^I(\d+)$/i.exec(later.trim());
        const e = typeof earlier === "string" ? /^I(\d+)$/i.exec(earlier.trim()) : null;
        if (!l || !e) continue;
        const [li, ei] = [Number(l[1]) - 1, Number(e[1]) - 1];
        if (ei >= 0 && li > ei && li < disputedItems.length) same.set(li, ei);
      }
    }
  }
  return { call, votes, same };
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
  /** The project's folder: where the change record's commits are looked up on the main branch (taskEvidence). */
  project?: string,
): Promise<ReadResult> {
  const position = load<{ offset: number }>(join(folder, "reading.json"), { offset: 0 });
  const read = readSegments(transcript, position.offset, config);
  const { next } = read;
  // What Sieve's change record shows about the open tasks goes after what was said, as record segments (E1 …).
  const evidence = read.segments.length ? taskEvidence(root, project) : { segments: [], shown: [] };
  const segments = [...read.segments, ...evidence.segments];
  // What wasn't read is reported in the reading log, by kind: entries of kinds the reader doesn't know (also shown by
  // `sieve check`), and the known kinds set aside.
  const kinds = {
    ...(read.unrecognised ? { unrecognised: read.unrecognisedKinds } : {}),
    ...(Object.keys(read.setAside).length ? { set_aside: read.setAside } : {}),
  };
  const log = (entry: Record<string, unknown>) => {
    mkdirSync(root, { recursive: true });
    const records = evidence.segments.length ? { records: evidence.segments.length } : {};
    appendFileSync(join(root, "reading.jsonl"), `${JSON.stringify({ at: now, session, segments: read.segments.length, ...records, ...entry, ...kinds })}\n`);
  };
  if (!read.segments.length) {
    save(join(folder, "reading.json"), { offset: next });
    if (read.unrecognised) log({ filed: 0, updated: 0, dropped: 0, model: null });
    return { call: null, calls: [], filed: 0, updated: 0, dropped: 0 };
  }
  const prompt = readingPrompt(config, root, segments, folder);
  // Each piece is read `runs` times, in parallel (S59: a reader's answers vary across runs, and nothing reported it).
  const runs = readingRuns(config);
  const began = Date.now();
  const calls = await Promise.all(Array.from({ length: runs }, () => callRole(config, "batch", { ...options, ...prompt, accept: (t) => parseJson(t) !== null })));
  const wall = Date.now() - began;
  const answeredCalls = calls.filter((c) => c.text);
  const call = answeredCalls[0] ?? calls[0]!;
  if (!answeredCalls.length) {
    // Every reading failed: the same text is read next time. One announcement for the same failure, not one per reading.
    const said = new Set<string>();
    for (const c of calls) {
      c.announcements = c.announcements.filter((a) => !said.has(a));
      for (const a of c.announcements) said.add(a);
    }
    return { call, calls, filed: 0, updated: 0, dropped: 0 };
  }
  // Some readings failed: what is filed rests on those that answered, which the owner is told.
  for (const c of calls.filter((x) => !x.text)) {
    const why = c.attempts.at(-1)?.reason ?? "no model answered";
    const n = answeredCalls.length;
    c.announcements = [`Sieve (reading pass): ${runs - n} of ${runs} readings failed (${why}); what was said is filed from the ${n === 1 ? "one reading that answered, unchecked against another" : `${n} readings that answered`}.`];
  }
  const answers = answeredCalls.map((c) => parseJson(c.text!)!);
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
  // The session's approved read-back items (still approved), and the owner's messages in what is read confirming them.
  const approved = approvedOffered(config, folder);
  const here = confirmedHere(config, folder, segments);
  const notes = confirmationNotes(here);
  const words = wordsOf;
  /**
   * The approved items an item carries out: those the reader named in "carries" (shown the session's approved items
   * with their ids); those whose words are its words (its quote, punctuation aside, holds the item's whole line, or lies
   * in it and is four words or more, or covers half of it); and, for an item filed from the owner's yes to a read-back,
   * that read-back's item when it approved one, or else each of its items the item's own text names (namesItem). Only
   * ids of this session's still-approved items count.
   */
  const readbackTies = (quote: string, segment: Segment, carries: unknown, text = ""): { readback_items?: BucketItem["readback_items"] } => {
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
    // The owner's yes (confirmedHere): their words are the confirmation's.
    for (const h of here.filter((x) => x.segment === segment)) {
      if (h.items.length === 1) add(h.items[0]!, "confirmation");
      else if (text) for (const a of h.items) if (namesItem(text, a.text) || namesItem(a.text, text)) add(a, "confirmation");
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
   * The status a new item is filed with, from the status the reader gave and who wrote its words (2026-11-24): only the
   * owner puts work off, so a task given as deferred in anyone else's words is outstanding; and a problem is fixed on the
   * owner's word, or when something run or read in its turn shows it, so one given as fixed in words alone stays open. (An
   * agent's fact given as established with no tool result in its turn is an assumption: B68, S66, below.)
   */
  const ownStatus = (bucket: string | undefined, status: string, s: Segment): string => {
    if (bucket === "commitments_tasks" && status === "deferred" && s.role !== "owner") return "outstanding";
    if (bucket === "problems_corrections" && status === "fixed" && s.role !== "owner" && !toolInTurn(s)) return "open";
    return status;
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
  /**
   * The readings put together (S59). An item is the same in two readings when it is in the same bucket, filed from the
   * same segment, and its words there overlap the other's (or its line holds the other's): what every reading files is
   * filed once, as the first reading has it; what only some file is filed too, marked unsure; so is one the readings
   * give different statuses. Within one reading nothing is joined here (two items from one message stay two). An item
   * a reading files that couldn't be filed anyway (no such bucket, its words not in its segment) is that reading's
   * dropped, as before; only the first reading's count in the pass's dropped.
   */
  type RawItem = { bucket?: string; text?: string; status?: string; reason?: string; who?: string; source?: string; quote?: string; delegated_by?: unknown; carries?: unknown; refines?: unknown };
  type RawUpdate = { id?: string; status?: string; source?: string; quote?: string; carries?: unknown };
  const fileable = (it: RawItem): Segment | null => {
    const def = it.bucket && READ_BUCKETS.includes(it.bucket) ? config.buckets.buckets[it.bucket] : undefined;
    const named = bySegment.get(String(it.source ?? ""));
    // A tool's output and Sieve's record are evidence, never anyone's words: nothing is filed as said by them.
    const segment = named?.role === "tool" || named?.role === "record" ? undefined : named;
    const status = it.status ?? "";
    const statusOk = def ? (def.statuses.length ? def.statuses.includes(status) : status === "") : false;
    return def && statusOk && typeof it.text === "string" && it.text.trim() && found(it.quote, segment) ? segment! : null;
  };
  const span = (quote: string, s: Segment): [number, number] => {
    const q = norm(quote).replace(/^["']|["']$/g, "");
    const at = norm(s.text).indexOf(q);
    return [at, at + q.length];
  };
  // A new item the reader gave no status, in a bucket that names a default (problems: open), takes the default, so it
  // isn't dropped for a missing status (2026-11-24: problems had no statuses until then, and readers gave them "").
  for (const a of answers) {
    for (const it of (a.items ?? []) as RawItem[]) {
      const d = it && typeof it === "object" && !it.status && it.bucket ? config.buckets.buckets[it.bucket]?.default_status : undefined;
      if (d) it.status = d;
    }
  }
  const n = answers.length;
  interface Cluster { raw: RawItem; spans: [number, number][]; texts: string[]; readings: Set<number>; statuses: Set<string>; /** Each reading's own item, by reading. */ byReading: Map<number, RawItem> }
  const clusters: Cluster[] = [];
  const mergedItems: { raw: RawItem; cluster?: Cluster }[] = [];
  const readingDropped: number[] = [];
  answers.forEach((a, k) => {
    let bad = 0;
    for (const raw of (a.items ?? []) as RawItem[]) {
      const segment = raw && typeof raw === "object" ? fileable(raw) : null;
      if (!segment) {
        bad++;
        if (k === 0) mergedItems.push({ raw });
        continue;
      }
      const sp = span(raw.quote!, segment);
      const same = (c: Cluster) => c.raw.bucket === raw.bucket && c.raw.source === raw.source && !c.readings.has(k);
      const near = (c: Cluster) => c.spans.some(([s, e]) => s < sp[1] && sp[0] < e) || c.texts.some((t) => overlaps(t, raw.text!));
      // The same status first, so "keep REST" and "not GraphQL" from one message each find their own.
      const match = clusters.find((c) => same(c) && near(c) && c.statuses.has(String(raw.status ?? ""))) ?? clusters.find((c) => same(c) && near(c));
      if (match) {
        match.spans.push(sp);
        match.texts.push(raw.text!);
        match.readings.add(k);
        match.statuses.add(String(raw.status ?? ""));
        match.byReading.set(k, raw);
        continue;
      }
      const cluster: Cluster = { raw, spans: [sp], texts: [raw.text!], readings: new Set([k]), statuses: new Set([String(raw.status ?? "")]), byReading: new Map([[k, raw]]) };
      clusters.push(cluster);
      mergedItems.push({ raw, cluster });
    }
    readingDropped.push(bad);
  });
  const unsureItem = new Map<RawItem, string>();
  const disagreed: Told[] = [];
  for (const c of clusters) {
    const why =
      c.readings.size < n ? `filed by ${c.readings.size} of ${n} readings` : c.statuses.size > 1 ? `the ${n} readings gave it different statuses (${[...c.statuses].join(", ")})` : "";
    if (!why) continue;
    unsureItem.set(c.raw, why);
    disagreed.push({ bucket: c.raw.bucket, text: c.raw.text, status: c.raw.status, source: c.raw.source, quote: c.raw.quote, why, by: [...c.readings].map((k) => k + 1) });
  }
  // Updates: the same when they set the same item to the same status. One only some readings make is still applied,
  // marked unsure; one setting an item the first reading also sets, to another status, is left out and logged.
  const updateKey = (u: RawUpdate) => `${resolveId(u.id)?.id ?? String(u.id ?? "")}\n${String(u.status ?? "")}`;
  const updateOk = (u: RawUpdate) => {
    const from = bySegment.get(String(u.source ?? ""));
    const target = resolveId(u.id);
    // Sieve's record settles only an open task it names, completed (taskEvidence).
    return !!target && !!from && from.role !== "tool" && (from.role !== "record" || recordSettles(target.bucket, target.id, u.status, from)) && found(u.quote, from);
  };
  const updateClusters = new Map<string, { raw: RawUpdate; readings: Set<number> }>();
  let mergedUpdates: RawUpdate[] = [];
  const firstTargets = new Set<string>();
  const unsureUpdate = new Map<RawUpdate, string>();
  // Each item's status change in each reading (its first, by reading), for the tie-break: a change to the status the item
  // already has (an update naming only "carries") is no status change.
  const targetVotes = new Map<string, Map<number, RawUpdate>>();
  const statusNow = (id: string) => {
    const r = resolveId(id);
    const item = r?.bucket ? items(r.bucket).find((i) => i.id === r.id) : undefined;
    return item ? statusOf(config, r!.bucket!, item) : undefined;
  };
  answers.forEach((a, k) => {
    for (const raw of (a.updates ?? []) as RawUpdate[]) {
      if (!raw || typeof raw !== "object") {
        if (k === 0) mergedUpdates.push(raw);
        continue;
      }
      const key = updateKey(raw);
      if (!updateOk(raw)) {
        if (k === 0) mergedUpdates.push(raw);
        continue;
      }
      const voted = resolveId(raw.id)!.id;
      if (String(raw.status) !== statusNow(voted)) {
        const votes = targetVotes.get(voted) ?? new Map<number, RawUpdate>();
        targetVotes.set(voted, votes);
        if (!votes.has(k)) votes.set(k, raw);
      }
      const seen = updateClusters.get(key);
      if (seen) {
        seen.readings.add(k);
        continue;
      }
      const target = resolveId(raw.id)!.id;
      if (k > 0 && firstTargets.has(target)) {
        disagreed.push({ id: target, status: raw.status, source: raw.source, quote: raw.quote, why: `reading ${k + 1} set it to ${String(raw.status)}; the first reading set it otherwise, and its change was applied` });
        continue;
      }
      if (k === 0) firstTargets.add(target);
      updateClusters.set(key, { raw, readings: new Set([k]) });
      mergedUpdates.push(raw);
    }
  });
  const otherStatus = new Set(disagreed.map((d) => d.id));
  for (const u of updateClusters.values()) {
    if (u.readings.size >= n) continue;
    const why = `${u.readings.size} of ${n} readings changed its status to ${String(u.raw.status)}`;
    unsureUpdate.set(u.raw, why);
    // One disagreement is logged once: where another reading set the item otherwise, that line says it.
    if (!otherStatus.has(resolveId(u.raw.id)?.id)) disagreed.push({ id: resolveId(u.raw.id)?.id, status: u.raw.status, source: u.raw.source, quote: u.raw.quote, why, by: [...u.readings].map((k) => k + 1) });
  }
  // A first-reading update whose item another reading set to another status: unsure, saying so (in place of "1 of 2").
  for (const d of disagreed.filter((x) => x.why.startsWith("reading "))) {
    const first = mergedUpdates.find((u) => u && typeof u === "object" && resolveId(u.id)?.id === d.id);
    if (first) unsureUpdate.set(first, `the readings set it to different statuses (${String(first.status)} applied, ${String(d.status)} in another)`);
  }
  // The tie-break (owner, 2026-11-24, r-a655753a): when the readings disagree, one more reading is asked about just the
  // disputed items and status changes, and what more than half of all the readings agree on decides (with two readings,
  // two of three): filed or left out, the change made or not. What is still split stays filed, marked unsure, as before.
  const disputedItems = clusters.filter((c) => unsureItem.has(c.raw));
  const disputedTargets = [...targetVotes].filter(([, votes]) => votes.size < n || new Set([...votes.values()].map((u) => String(u.status))).size > 1);
  const tiebreak = n >= 2 && config.settings.reading?.tiebreak !== false && (disputedItems.length || disputedTargets.length)
    ? await tiebreakReading(config, segments, prompt.system, disputedItems.map((c) => [...c.byReading.values()]), disputedTargets.map(([id]) => id), (id) => {
        const r = resolveId(id);
        const item = r?.bucket ? items(r.bucket).find((i) => i.id === r.id) : undefined;
        const now = item ? statusOf(config, r!.bucket!, item) : "";
        if (item) return { what: `${r!.bucket}, now ${now || "no status"}`, text: item.text, statuses: config.buckets.buckets[r!.bucket!]?.statuses ?? [], status: now };
        const a = approved.find((x) => x.id === id);
        return { what: "an approved read-back item", text: a?.text ?? "", statuses: ["dropped", "replaced"], status: "approved" };
      }, options, notes)
    : null;
  // The readings' own agreement, before the tie-break: what the reading log and sieve check count as disagreements.
  const agreedBefore = clusters.length - disputedItems.length;
  const updatesAgreedBefore = [...updateClusters.values()].filter((u) => !unsureUpdate.has(u.raw)).length;
  const tiebreakLog = tiebreak ? { asked: disputedItems.length + disputedTargets.length, items: disputedItems.length, updates: disputedTargets.length, answered: !!tiebreak.votes, calls: tiebreak.call.attempts.length, ms: tiebreak.call.attempts.reduce((sum, a) => sum + a.ms, 0), ...(tiebreak.call.used ? { model: tiebreak.call.used } : {}), settled: 0, filed: 0, left_out: 0, joined: 0, changed: 0, unchanged: 0, still_split: 0, decided: [] as Record<string, unknown>[], split: [] as Record<string, unknown>[] } : null;
  if (tiebreak && tiebreakLog) {
    /** The value more than half of the votes give, if one does. */
    const majority = (votes: (string | null)[]): { value: string | null } | undefined => {
      const counts = new Map<string | null, number>();
      for (const v of votes) counts.set(v, (counts.get(v) ?? 0) + 1);
      for (const [value, count] of counts) if (count * 2 > votes.length) return { value };
      return undefined;
    };
    const saidItem = (v: string | null | undefined) => (v === undefined ? "nothing" : v === null ? "leave out" : v || "file");
    // A vote is the status the item would be filed with: an agent's fact given as established with no tool result in
    // its turn is filed as an assumption (below, B68 and S66), so that is the vote.
    const asFiled = (raw: RawItem, status: string): string => {
      const segment = bySegment.get(String(raw.source ?? ""));
      if (!segment) return status;
      return raw.bucket === "knowledge_facts" && status === "established" && segment.role !== "owner" && !toolInTurn(segment) ? "assumption" : ownStatus(raw.bucket, status, segment);
    };
    // Joins (found live, 2026-11-24: one fact each reading filed in its own words, from different lines of one message,
    // was filed twice; and things one reading filed as a fact and the other as a problem or a decision, filed in both):
    // an item the tie-break reading says is the same thing as an earlier one, from readings the earlier one (with what is
    // joined to it) doesn't have, becomes part of it, whatever its bucket, so each reading votes once on the one item.
    // Within one reading two items stay two, as when the readings are put together.
    const joinedTo = new Map<number, number>();
    const rootOf = (i: number): number => (joinedTo.has(i) ? rootOf(joinedTo.get(i)!) : i);
    for (const [later, earlier] of [...tiebreak.same].sort((a, b) => a[0] - b[0])) {
      const root = rootOf(earlier);
      const into = disputedItems[root]!;
      const from = disputedItems[later]!;
      if ([...from.readings].some((k) => into.readings.has(k))) continue;
      for (const [k, raw] of from.byReading) into.byReading.set(k, raw);
      for (const k of from.readings) into.readings.add(k);
      joinedTo.set(later, root);
    }
    disputedItems.forEach((c, i) => {
      const id = `I${i + 1}`;
      if (joinedTo.has(i)) {
        const entry = mergedItems.findIndex((m) => m.cluster === c);
        if (entry >= 0) mergedItems.splice(entry, 1);
        unsureItem.delete(c.raw);
        tiebreakLog.settled++;
        tiebreakLog.joined++;
        tiebreakLog.decided.push({ id, bucket: c.raw.bucket, text: c.raw.text, source: c.raw.source, quote: c.raw.quote, decision: `joined to I${rootOf(i) + 1}` });
        return;
      }
      const memberIds = [...joinedTo.keys()].filter((m) => rootOf(m) === i).sort((a, b) => a - b);
      const members = memberIds.map((m) => `I${m + 1}`);
      // A vote is a bucket and the status the item would be filed with there. The tie-break reading's is its answer for
      // this item, or, when it left this one out, for the first item joined to it that it files.
      const vote = (raw: RawItem, status: string) => `${raw.bucket}\n${asFiled(raw, status)}`;
      const said = tiebreak.votes?.get(id);
      const saidFor = said === undefined ? undefined : [i, ...memberIds].map((m) => ({ m, v: tiebreak.votes!.get(`I${m + 1}`) })).find(({ v }) => typeof v === "string");
      const tieVote = said === undefined ? undefined : saidFor ? vote(disputedItems[saidFor.m]!.raw, saidFor.v!) : null;
      const votes: (string | null)[] = [
        ...Array.from({ length: n }, (_, k) => (c.byReading.has(k) ? vote(c.byReading.get(k)!, String(c.byReading.get(k)!.status ?? "")) : null)),
        ...(tieVote === undefined ? [] : [tieVote]),
      ];
      const decided = said === undefined ? undefined : majority(votes);
      const entry = mergedItems.findIndex((m) => m.cluster === c);
      // Shown as the status alone in this item's own bucket; with the bucket's name in another.
      const show = (v: string | null) => {
        if (v === null) return "not filed";
        const [b, s] = v.split("\n") as [string, string];
        return b === c.raw.bucket ? s || "filed" : s ? `${b} ${s}` : b;
      };
      const record = { id, bucket: c.raw.bucket, text: c.raw.text, source: c.raw.source, quote: c.raw.quote, said: saidItem(said), votes: votes.map(show), ...(members.length ? { joined: members } : {}) };
      if (!decided) {
        if (said !== undefined) unsureItem.set(c.raw, `${unsureItem.get(c.raw)}; the tie-break reading said ${saidItem(said)}, so the readings are still split`);
        tiebreakLog.split.push(record);
        tiebreakLog.still_split++;
        return;
      }
      unsureItem.delete(c.raw);
      tiebreakLog.settled++;
      if (decided.value === null) {
        if (entry >= 0) mergedItems.splice(entry, 1);
        tiebreakLog.left_out++;
        tiebreakLog.decided.push({ ...record, decision: "left out" });
        return;
      }
      // Filed in the bucket and with the status the majority gave, in the words of the first reading that gave it.
      const k = [...c.byReading.keys()].sort((a, b) => a - b).find((x) => vote(c.byReading.get(x)!, String(c.byReading.get(x)!.status ?? "")) === decided.value)!;
      if (entry >= 0) mergedItems[entry]!.raw = c.byReading.get(k)!;
      tiebreakLog.filed++;
      const [inBucket, status] = decided.value.split("\n") as [string, string];
      const where = inBucket === c.raw.bucket ? "filed" : `filed in ${inBucket}`;
      tiebreakLog.decided.push({ ...record, decision: status ? `${where} as ${status}` : where });
    });
    const showUpdate = (v: string | null) => v ?? "unchanged";
    const isFor = (target: string) => (u: RawUpdate) => !!u && typeof u === "object" && updateOk(u) && resolveId(u.id)?.id === target;
    disputedTargets.forEach(([target, byReading], j) => {
      const id = `U${j + 1}`;
      const said = tiebreak.votes?.get(id);
      const votes = [...Array.from({ length: n }, (_, k) => (byReading.has(k) ? String(byReading.get(k)!.status) : null)), ...(said === undefined ? [] : [said])];
      const decided = said === undefined ? undefined : majority(votes);
      const record = { id, item: target, said: said === undefined ? "nothing" : showUpdate(said), votes: votes.map(showUpdate) };
      if (!decided) {
        if (said !== undefined) for (const u of mergedUpdates.filter(isFor(target))) if (unsureUpdate.has(u)) unsureUpdate.set(u, `${unsureUpdate.get(u)}; the tie-break reading said ${showUpdate(said)}, so the readings are still split`);
        tiebreakLog.split.push(record);
        tiebreakLog.still_split++;
        return;
      }
      tiebreakLog.settled++;
      for (const u of mergedUpdates.filter(isFor(target))) unsureUpdate.delete(u);
      mergedUpdates = mergedUpdates.filter((u) => !isFor(target)(u));
      if (decided.value === null) {
        tiebreakLog.unchanged++;
        tiebreakLog.decided.push({ ...record, decision: "left unchanged" });
        return;
      }
      const k = [...byReading.keys()].sort((a, b) => a - b).find((x) => String(byReading.get(x)!.status) === decided.value)!;
      mergedUpdates.push(byReading.get(k)!);
      tiebreakLog.changed++;
      tiebreakLog.decided.push({ ...record, decision: `changed to ${decided.value}` });
    });
    if (!tiebreak.votes) {
      const asked = tiebreakLog.asked;
      const why = tiebreak.call.attempts.at(-1)?.reason ?? "no model answered";
      tiebreak.call.announcements.push(`Sieve (reading pass): the tie-break reading on ${asked} disputed ${asked === 1 ? "item" : "items"} failed (${why}); ${asked === 1 ? "it stays" : "they stay"} marked unsure, out of the brief.`);
    }
  }
  // The new items of this pass, each with the segment it was filed from.
  const filedFrom = new Map<string, string>();
  // Conditions on facts and problems are kept only under the E3b experiment (settings subscriptions.experiment).
  const whenMore = experiment(config).facts_problems;
  for (const { raw } of mergedItems) {
    const it = (raw && typeof raw === "object" ? raw : {}) as RawItem;
    const def = it.bucket && READ_BUCKETS.includes(it.bucket) ? config.buckets.buckets[it.bucket] : undefined;
    const named = bySegment.get(String(it.source ?? ""));
    // A tool's output and Sieve's record are evidence, never anyone's words: nothing is filed as said by them.
    const segment = named?.role === "tool" || named?.role === "record" ? undefined : (named as (Segment & { role: Author }) | undefined);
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
    status = ownStatus(it.bucket, status, segment!);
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
    const tied = readbackTies(it.quote!, segment!, it.carries, it.text);
    // Filed from the owner's yes to a read-back, carrying its item, and not in the owner's own words (what they add in
    // their own words beside the yes is theirs): approved by the owner, worded by the agent.
    const approvedWording = segment!.role === "owner" && !!tied.readback_items?.some((t) => t.how === "confirmation") && !namesItem(it.quote!, it.text);
    items(it.bucket!).push({
      id,
      text: it.text.trim(),
      status,
      ...(reason ? { reason } : {}),
      quote: it.quote!,
      ...(it.bucket === "commitments_tasks" && WHO.includes(String(it.who)) ? { who: String(it.who) } : {}),
      author: segment!.role,
      ...(approvedWording ? { wording: "agent" as const } : {}),
      ...delegation(it.bucket!, segment!, it.delegated_by),
      ...(it.bucket === "problems_corrections" && (it as { lesson?: unknown }).lesson === true ? { lesson: true } : {}),
      ...((it.bucket === "commitments_tasks" || it.bucket === "decisions" || (whenMore && (it.bucket === "knowledge_facts" || it.bucket === "problems_corrections"))) && parseWhen((it as { when?: unknown }).when) ? { when: parseWhen((it as { when?: unknown }).when)! } : {}),
      source: { session, role: segment!.role, at: now, ...(segment!.uuid ? { message: segment!.uuid } : {}), ...(saidAt(segment!, it.quote!) ? { said_at: saidAt(segment!, it.quote!) } : {}) },
      history: [{ at: now, status, session, quote: it.quote! }],
      ...tied,
      ...(refines.length ? { refines } : {}),
      ...(unsureItem.has(raw) ? { unsure: unsureItem.get(raw)! } : {}),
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
  const updates = mergedUpdates.map((u, i) => ({ u, i })).sort((a, b) => order(a.u) - order(b.u) || a.i - b.i).map((x) => x.u);
  for (const raw of updates) {
    const up = raw as { id?: string; status?: string; source?: string; quote?: string; carries?: unknown };
    const target = resolveId(up.id);
    const from = bySegment.get(String(up.source ?? ""));
    if (!target || !from || from.role === "tool" || (from.role === "record" && !recordSettles(target.bucket, target.id, up.status, from)) || !found(up.quote, from)) {
      dropped++;
      continue;
    }
    // Who wrote the words that changed it: none for Sieve's record, which keeps what it showed instead.
    const by = from.role === "record" ? undefined : from.role;
    const evidence = from.role === "record" ? { evidence: from.text } : {};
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
    // An item filed before its bucket had statuses counts as the bucket's default (a problem with none is open).
    const current = statusOf(config, bucket, item);
    const sameStatus = String(up.status ?? current) === current;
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
    // Only the owner puts work off, or takes work they put off up again (2026-11-24): the agent saying it will leave a
    // task for later doesn't take it off the outstanding list, nor does it bring back what the owner deferred.
    if (bucket === "commitments_tasks" && by !== "owner" && (String(up.status) === "deferred" || (item.status === "deferred" && String(up.status) === "outstanding"))) {
      dropped++;
      continue;
    }
    // A problem is settled as fixed on the owner's word, or when something run or read in the turn shows it (a merge, a
    // test run), never on another writer's words alone (2026-11-24), as a fact is established (B68, S66).
    if (bucket === "problems_corrections" && String(up.status) === "fixed" && by !== "owner" && !toolInTurn(from)) {
      dropped++;
      continue;
    }
    // An item already on record that carries out an approved read-back item, named by the reader (L60: a decision made
    // before a read-back, carried out under it, never reached its code).
    for (const t of ties) if (!item.readback_items?.some((x) => x.id === t.id)) (item.readback_items ??= []).push(t);
    if (!sameStatus) {
      item.status = String(up.status);
      const said = saidAt(from, up.quote!);
      const doubt = unsureUpdate.get(raw as RawUpdate);
      item.history.push({ at: now, status: item.status, session, quote: up.quote!, ...(by ? { by } : {}), ...evidence, ...(said ? { said_at: said } : {}), ...(doubt ? { unsure: true } : {}) });
      // Its last change is what the brief shows: unsure when only some readings made it, and no longer so when all did.
      if (doubt) item.unsure = `its change to ${item.status}: ${doubt}`;
      else if (item.unsure?.startsWith("its change to ")) delete item.unsure;
    }
    // An answered question links to the decisions and facts this pass filed from the words that answered it (S95, S98).
    if (bucket === "questions" && item.status === "answered") {
      const answers = ["decisions", "knowledge_facts"].flatMap((b) => items(b).filter((i) => filedFrom.get(i.id) === up.source && overlaps(i.quote ?? "", up.quote!)));
      for (const a of answers) if (!item.answered_by?.includes(a.id)) (item.answered_by ??= []).push(a.id);
    }
    updated++;
  }
  // Each item of a read-back the owner confirmed in what was read, that no decision on record or filed now carries out,
  // is filed as the owner's decision, in the item's words, from the owner's yes (docs/design/approval-readback.md: each
  // confirmed question is linked to its decision, with who decided and the owner's exact words). The readers are shown
  // the items beside the yes; this doesn't rest on them filing each (2026-11-24: the owner's "yes to both" filed
  // neither item, and a later pass filed the approved design as an agent's fact). Work an item approves may be a task
  // as well: replayed on that turn, the readers filed the approved design only as a task, three runs of three.
  let confirmedFiled = 0;
  for (const h of here) {
    const carried = (id: string) => items("decisions").some((i) => i.readback_items?.some((t) => t.id === id));
    for (const a of h.items.filter((x) => !carried(x.id))) {
      const s = h.segment as Segment & { role: Author };
      const quote = s.text.trim();
      const id = `d-${createHash("sha1").update(`decisions\n${a.text}\n${session}\n${position.offset}`).digest("hex").slice(0, 8)}`;
      items("decisions").push({
        id,
        text: a.text,
        status: "current",
        reason: "the owner confirmed it in a read-back",
        quote,
        author: s.role,
        // The read-back's item, in the agent's words: approved by the owner, not written by them.
        wording: "agent",
        source: { session, role: s.role, at: now, ...(s.uuid ? { message: s.uuid } : {}), ...(s.at ? { said_at: s.at } : {}) },
        history: [{ at: now, status: "current", session, quote, by: s.role, ...(s.at ? { said_at: s.at } : {}) }],
        readback_items: [{ id: a.id, readback_at: a.readback_at, number: a.number, how: "confirmation" }],
      });
      filedFrom.set(id, s.key);
      filed++;
      confirmedFiled++;
    }
  }
  // Goals filed with no link named by the reader: Sieve asks the judge itself whether each refines a live goal (S73).
  const goals = items("goals_requirements");
  const freshGoals = goals.filter((g) => filedFrom.has(g.id) && g.status === "current" && !g.refines?.length);
  const refinesCall = freshGoals.length
    ? await refinesCheck(config, freshGoals, goals.filter((g) => !filedFrom.has(g.id) && g.status !== "dropped"), options)
    : null;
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
  // Where things stand: the first reading's, or the next one's when the first left it empty (the brief labels it a summary).
  const state = answers.map((a) => (typeof a.current_state === "string" ? a.current_state.trim() : "")).find(Boolean) ?? "";
  if (state) save(bucketFile(root, "current_state"), { items: [{ id: "s-current", text: state, status: "", source: { session, role: "reading", at: now }, history: [] }] });
  // The commits a reading that answered was shown, so they aren't shown again (a failed pass shows them next time).
  if (evidence.shown.length) {
    const path = join(root, EVIDENCE_FILE);
    const record = load<{ shown: Record<string, string> }>(path, { shown: {} });
    for (const key of evidence.shown) (record.shown ??= {})[key] = now;
    save(path, record);
  }
  if (here.length) {
    const path = join(folder, CONFIRMATIONS_READ);
    const record = load<{ read: string[] }>(path, { read: [] });
    record.read = [...new Set([...(record.read ?? []), ...here.map((h) => h.readback_at)])];
    save(path, record);
  }
  save(join(folder, "reading.json"), { offset: next });
  // How the readings went (S59): asked, answered, each one's time and the wall time, how many items and updates they
  // filed between them, how many all of them agreed on, and every disagreement.
  const readings = {
    asked: runs,
    answered: n,
    ms: calls.map((c) => c.attempts.reduce((sum, a) => sum + a.ms, 0)),
    wall_ms: wall,
    items: clusters.length,
    agreed: agreedBefore,
    updates: updateClusters.size,
    updates_agreed: updatesAgreedBefore,
    dropped: readingDropped,
    ...(disagreed.length ? { unsure: disagreed } : {}),
    // The tie-break on what they disagreed on: asked, answered, each decided and each still split, with every vote.
    ...(tiebreakLog ? { tiebreak: tiebreakLog } : {}),
  };
  log({ filed, updated, dropped, ...(joined ? { joined } : {}), ...(confirmedFiled ? { confirmed_filed: confirmedFiled } : {}), model: call.used, readings, ...(refinesCall ? { refines_check: refinesCall.outcome } : {}) });
  return { call, calls: [...calls, ...(tiebreak ? [tiebreak.call] : []), ...(refinesCall ? [refinesCall] : [])], filed, updated, dropped };
}

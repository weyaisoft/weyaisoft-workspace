/**
 * Decisions and commitments before a tool (the reference's S84, S92, B43; owner's rule: the brief alone is a
 * reminder, and no mechanism may rely on the agent remembering). Before each call, Sieve compares it with what stands:
 *
 * - decisions_hold: a call that puts back a value only a replaced decision holds (the owner moved the port from 8080 to
 *   9000, and an edit writes 8080 again), or that breaks a current decision, is stopped;
 * - commitments_gate: an open commitment that says something must happen "before X" (before anything runs, before
 *   merging) holds a call that does X until the commitment is met.
 *
 * Words matter here, so a model judges (the `judge` role, judge-standing.md), and only the decisions and commitments
 * the call touches are sent: those sharing an exact value with it (a path, a number, a version, a name), or most of
 * their key words; and the open commitments whose gate the call may be. When no model answers, the word patterns
 * decide, and that is announced: a replaced decision's value written again (a number or version only with the
 * decision's subject on the same line, or the current value beside it), a current decision's value replaced in an edit,
 * and a "before X" gate the call does (rules.json, standing.*).
 *
 * A stopped call goes through once when the owner confirms a read-back, later than the stop, that names its
 * `standing-` id; a confirmed read-back newer than the decision or commitment that names that item's id, or the value
 * being put back, is the owner's newer word, and the call passes.
 *
 * The owner's own messages newer than a decision are the owner's newer word too (found live, 2026-11-26: "write the
 * design first and build nothing" stayed current after the owner accepted the design and ordered the build, and every
 * Write of the build was stopped). The judge is shown them (the owner's own words only: author.ts leaves out the agent's,
 * relayed messages, notices and pasted text), and may answer that the owner has since ordered what a decision ruled out,
 * quoting the words. The quote must be in an owner message later than the decision; then the call passes and the
 * decision is marked superseded, with the owner's words and when they were said. With no model nothing changes.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { authorPatterns } from "../author.js";
import { pattern, type Config } from "../config.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { loadBucket, saveBucket, type BucketItem } from "../reading.js";
import { appears, exactValues, keyWords, stoppedValues, words } from "../repair.js";
import { load, save } from "../state.js";
import { ownerMessages } from "../transcript.js";
import { changesFiles, isOpen, type ReadbackState } from "./readback.js";
import { maskQuoted } from "./rulecheck.js";

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELLS = new Set(["Bash", "PowerShell"]);
/** Values that name something by themselves; a number or version needs its subject beside it. */
const DISTINCT = new Set(["url", "path", "file", "ident"]);

/** What a call adds, what it takes away, and what else names it (its file, its description). */
export interface CallText {
  added: string;
  removed: string;
  about: string;
}

/** A file's text now, or "" when there is none. */
function current(path: string): string {
  try {
    return path ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

export function callText(tool: string, input: Record<string, unknown>): CallText {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
  const about = [str(input.file_path), str(input.notebook_path), str(input.description)].filter(Boolean).join("\n");
  switch (tool) {
    // A Write over a file takes out what the file holds now.
    case "Write":
      return { added: str(input.content), removed: current(str(input.file_path)), about };
    case "Edit":
      return { added: str(input.new_string), removed: str(input.old_string), about };
    case "MultiEdit":
      return { added: edits.map((e) => str(e?.new_string)).join("\n"), removed: edits.map((e) => str(e?.old_string)).join("\n"), about };
    case "NotebookEdit":
      return { added: str(input.new_source), removed: "", about };
    default:
      return SHELLS.has(tool) ? { added: commandWords(str(input.command)), removed: "", about } : { added: "", removed: "", about: "" };
  }
}

/**
 * A command as compared with what stands: the prose it only carries taken out (heredoc bodies, and quoted text with a
 * space in it: a commit message, an echo), while a quoted value stays ('s/9000/8080/', "+main"). Measured on this
 * repo's real calls (2026-11-24): commit messages' trailers ("Claude Opus 5.5") touched the model decisions in 186
 * commands.
 */
export function commandWords(command: string): string {
  const masked = maskQuoted(command);
  let out = "";
  let at = 0;
  // maskQuoted blanks heredoc bodies and the inside of each quote, keeping its marks: put back a quote outside a heredoc
  // (its marks still there) whose text has no space in it.
  for (const m of command.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'/g)) {
    const i = m.index ?? 0;
    if (i < at) continue;
    const outside = masked[i] === m[0][0];
    if (!outside || /\s/.test(m[0].slice(1, -1))) continue;
    out += masked.slice(at, i) + m[0];
    at = i + m[0].length;
  }
  return out + masked.slice(at);
}

const stands = (value: string, text: string) => appears(value, text) || appears(value.replace(/\\/g, "/"), text.replace(/\\/g, "/"));

/** A decision's clauses: split where a decision says what it replaces ("9000 (replaces 8080)", "from 9000 to 8080"). */
const clauses = (text: string) => text.split(/[,;:()[\]]|\s(?:but|whereas|to|into)\s|(?=\s(?:instead\s+of|rather\s+than|replacing|not)\s)/i);

/** Whether a decision holds a value: it stands in a clause that doesn't say the value is replaced or not used. */
export function holds(config: Config, decision: string, value: string): boolean {
  const not = pattern(config, "standing.not_holding");
  return clauses(decision).some((c) => stands(value, c) && !not.test(c));
}

export interface Candidate {
  kind: "replaced" | "breaks" | "before";
  item: BucketItem;
  /** The value the call puts back (replaced), or the current value it takes out (breaks). */
  value?: string;
  /** The current decision that replaced it, when one says so. */
  current?: BucketItem;
  /** The word patterns' verdict: the call breaks it. */
  patterns: boolean;
  /** For a gate: the words of the commitment that say what waits. */
  gate?: string;
  /** What in the call touched a current decision: one of its values, or its key words. */
  touch?: string;
}

/** The lines of a text holding a value, for its subject check. */
const linesWith = (value: string, text: string) => text.split("\n").filter((l) => stands(value, l));
const sharesWord = (keys: Set<string>, text: string) => words(text).some((w) => keys.has(w));

type Value = ReturnType<typeof exactValues>[number];
/**
 * A value that names something by itself, wherever it stands: a URL, a path, a file name, an identifier, or code with
 * more than letters in it. A plain word in backticks (`sieve`) or a number is everywhere in a project's text: it counts
 * only with its subject beside it. Measured replaying this repo's 5,632 real tool calls (2026-11-24): with every value
 * counted, 28% of calls touched some decision.
 */
const distinct = (v: Value) => DISTINCT.has(v.kind) || (v.kind === "code" && !/^[A-Za-z]+$/.test(v.value));
/** A value worth comparing at all: a plain word in backticks is a word like any other. */
const comparable = (v: Value) => !(v.kind === "code" && /^[A-Za-z]+$/.test(v.value));

/** A line with its exact values taken out: two lines of the same shape differ only in their values. */
const shape = (line: string) => {
  let out = line;
  for (const { value } of exactValues(line)) out = out.split(value).join("#");
  return out.replace(/\s+/g, " ").trim();
};

/**
 * Whether an edit puts another value of the same kind in place of `v` on a line of the same shape ("PORT = 9000" made
 * "PORT = 8080"): a value replaced where it stood, not a document reworded around it.
 */
function replacedInPlace(v: Value, removed: string, added: string): boolean {
  const addedLines = added.split("\n");
  return linesWith(v.value, removed).some((line) =>
    addedLines.some((a) => !stands(v.value, a) && shape(a) === shape(line) && exactValues(a).some((o) => o.kind === v.kind && o.value !== v.value)),
  );
}

/** The decisions a call touches, each with the patterns' verdict. */
function decisionCandidates(config: Config, root: string, call: CallText): Candidate[] {
  const all = loadBucket(root, "decisions");
  const current = all.filter((d) => d.status === "current");
  const replaced = all.filter((d) => d.status === "superseded" || d.status === "rejected");
  const whole = [call.added, call.removed, call.about].join("\n");
  const out: Candidate[] = [];
  for (const r of replaced) {
    const keys = new Set(keyWords(r.text));
    for (const v of exactValues(r.text).filter(comparable)) {
      const { value } = v;
      if (current.some((c) => holds(config, c.text, value))) continue;
      if (!stands(value, call.added) || stands(value, call.removed)) continue;
      // The current decision on the same subject: one that names this value as replaced, or shares the key words.
      const now = current.find((c) => stands(value, c.text)) ?? current.find((c) => keyWords(c.text).filter((w) => keys.has(w)).length >= Math.max(1, Math.ceil(keys.size / 2)));
      const nowValues = now ? exactValues(now.text).filter((o) => holds(config, now.text, o.value)).map((o) => o.value) : [];
      // Its subject: the value names itself, or a line writing it shares the decision's words, or the current value is
      // in the call too (sed 's/9000/8080/').
      const subject = distinct(v) || linesWith(value, call.added).some((l) => sharesWord(keys, l)) || nowValues.some((o) => stands(o, whole));
      // A plain word or number with no subject beside it is only the same word: not touched.
      if (!subject) continue;
      out.push({ kind: "replaced", item: r, value, ...(now ? { current: now } : {}), patterns: true });
      break;
    }
  }
  for (const c of current) {
    if (out.some((o) => o.current?.id === c.id)) continue;
    const keys = new Set(keyWords(c.text));
    const held = exactValues(c.text).filter((v) => comparable(v) && holds(config, c.text, v.value));
    // A value's subject: another of the decision's key words on a line with it (the value's own words don't count).
    const withSubject = (v: Value, text: string) => {
      if (distinct(v)) return true;
      const own = new Set(words(v.value));
      const others = new Set([...keys].filter((k) => !own.has(k)));
      return linesWith(v.value, text).some((l) => sharesWord(others, l));
    };
    // The patterns: an edit puts another value of the same kind where a value the decision holds stood.
    const taken = held.find((v) => stands(v.value, call.removed) && !stands(v.value, call.added) && withSubject(v, call.removed) && replacedInPlace(v, call.removed, call.added));
    if (taken) {
      out.push({ kind: "breaks", item: c, value: taken.value, patterns: true });
      continue;
    }
    // Touched, for the model to judge: a value it holds is in the call with its subject, or one line of the call holds
    // most of its key words. Words are counted line by line: a whole file written holds most words of anything
    // (measured on this repo's real calls, 2026-11-24: counted over the whole call, a fifth of all calls touched some
    // decision).
    const need = Math.max(4, Math.ceil(keys.size * 0.75));
    const lineTouches = keys.size >= 4 && call.added.split("\n").some((l) => new Set(words(l).filter((w) => keys.has(w))).size >= need);
    // A value counts where the call changes it: an edit (or a Write over the file) takes it out, or a command names it.
    const byValue = held.find((v) => (call.removed ? stands(v.value, call.removed) && !stands(v.value, call.added) && withSubject(v, call.removed) : stands(v.value, call.added) && withSubject(v, call.added)));
    if (byValue || lineTouches) out.push({ kind: "breaks", item: c, patterns: false, touch: byValue ? byValue.value : "its key words" });
  }
  return out;
}

const GATES = ["run", "commit", "push", "merge", "publish", "change"] as const;
type Gate = (typeof GATES)[number];
const FILLER = new Set(["anyth", "everyth", "any", "els", "it", "thi", "that", "them", "one", "work", "start", "begin"]);

/** What a commitment's "before X" holds back: the kind of call and the words naming what, or null. */
export function gateOf(config: Config, text: string): { gate: Gate; words: string[]; phrase: string } | null {
  const m = pattern(config, "standing.before").exec(text);
  const phrase = m?.groups?.gate ?? m?.[1];
  if (!phrase) return null;
  const gate = GATES.find((g) => pattern(config, `standing.gate_${g}`).test(phrase));
  if (!gate) return null;
  const verb = pattern(config, `standing.gate_${gate}`);
  const rest = phrase.replace(new RegExp(verb.source, verb.flags.includes("g") ? verb.flags : `${verb.flags}g`), " ");
  return { gate, words: words(rest).filter((w) => !FILLER.has(w)), phrase: phrase.trim() };
}

/** Whether a call is the kind of thing a gate holds back. */
function doesGate(config: Config, gate: Gate, tool: string, input: Record<string, unknown>): boolean {
  const command = SHELLS.has(tool) ? String(input.command ?? "") : "";
  const list = config.rules.lists["readback.read_only"];
  const ps = config.rules.lists["readback.read_only_powershell"];
  switch (gate) {
    case "run":
      return SHELLS.has(tool) && changesFiles(tool, input, list, ps);
    case "commit":
      return pattern(config, "changes.git_commit").test(command);
    case "push":
      return pattern(config, "standing.call_push").test(command);
    case "merge":
      return pattern(config, "records.pr_merge").test(command) || pattern(config, "standing.call_merge").test(command);
    case "publish":
      return pattern(config, "standing.call_publish").test(command);
    case "change":
      return FILE_TOOLS.has(tool) || changesFiles(tool, input, list, ps, true);
  }
}

/** The open commitments whose "before X" the call does. */
function commitmentCandidates(config: Config, root: string, tool: string, input: Record<string, unknown>, call: CallText): Candidate[] {
  const out: Candidate[] = [];
  const said = new Set(words([call.added, call.about].join("\n")));
  for (const c of loadBucket(root, "commitments_tasks").filter((i) => i.status === "outstanding")) {
    const g = gateOf(config, c.text);
    if (!g || !doesGate(config, g.gate, tool, input)) continue;
    if (g.words.length && !g.words.some((w) => said.has(w))) continue;
    out.push({ kind: "before", item: c, gate: g.phrase, patterns: true });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- the judge

const label = (c: Candidate) =>
  c.kind === "replaced"
    ? `replaced decision (${c.item.status}): ${c.item.text}${c.current ? ` | the current decision [${c.current.id}]: ${c.current.text}` : ""}`
    : c.kind === "breaks"
      ? `current decision: ${c.item.text}`
      : `open commitment: ${c.item.text}`;

/** A message the owner wrote, in their own words only, and when. */
export interface OwnerMessage {
  text: string;
  at: string;
}

export function standingInput(tool: string, input: Record<string, unknown>, list: Candidate[], done: string[], approved: string[] = [], owner: OwnerMessage[] = []): string {
  const call = callText(tool, input);
  const lines = [`The call: ${tool}`];
  if (call.about) lines.push(`About it: ${call.about}`);
  if (call.removed) lines.push(tool === "Write" ? "The file now holds (the call writes it over):" : "It takes out:", "<<<", call.removed, ">>>");
  lines.push(SHELLS.has(tool) ? "The command:" : "It writes:", "<<<", call.added, ">>>");
  // With the owner's messages shown, each item says since when it stands: only a message later than that counts for it.
  const since = (c: Candidate) => (owner.length ? ` (on record since ${lastAt(c.item)})` : "");
  lines.push("What stands:", ...list.map((c) => `[${c.item.id}]${since(c)} ${label(c)}`));
  if (done.length) lines.push("What the session did since the oldest of those commitments was made (tool calls):", ...done);
  if (approved.length) {
    lines.push("What the owner confirmed since those items were filed (read-backs the owner said yes to, oldest first):");
    for (const r of approved) lines.push("<<<", r, ">>>");
  }
  if (owner.length) {
    lines.push("The owner's own messages since those items were filed (oldest first, each with its time; only those later than an item count for it):");
    for (const m of owner) lines.push(`${m.at}:`, "<<<", m.text, ">>>");
  }
  return lines.join("\n");
}

export interface Verdict {
  stop: boolean;
  why: string;
  /** The judge says the owner's own newer words overrule the item; `why` holds the words it quotes. */
  overruled?: true;
}

/**
 * The model's verdicts by id ("<id>: STOP <why>", "<id>: OK", or "<id>: OVERRULED "<the owner's words>""), or null
 * unless every item has one.
 */
export function parseStanding(text: string, ids: string[]): Map<string, Verdict> | null {
  const found = new Map<string, Verdict>();
  for (const line of text.split("\n")) {
    const m = /^\s*[-*]?\s*\[?([a-z]-[0-9a-z]+)\]?\s*[:=–-]\s*\**\s*(STOP|OK|OVERRULED)\b\**\s*[:—–-]?\s*(.*)$/i.exec(line);
    if (!m) continue;
    const word = m[2]!.toUpperCase();
    const why = (m[3] ?? "").trim();
    found.set(m[1]!.toLowerCase(), word === "OVERRULED" ? { stop: false, why, overruled: true } : { stop: word === "STOP", why });
  }
  return ids.every((id) => found.has(id.toLowerCase())) ? found : null;
}

const flat = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’“”"'`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The owner's message an overruling verdict quotes, or null: the quote (three letters at least) stands in one of the
 * owner's own messages later than the item. The judge's word alone never lifts a stop: what it quotes must be the
 * owner's, and newer than what it overrules.
 */
export function overrulingMessage(owner: OwnerMessage[], item: BucketItem, quote: string): OwnerMessage | null {
  const q = flat(quote);
  if (q.replace(/[^a-z0-9]/g, "").length < 3) return null;
  const since = lastAt(item);
  return [...owner].reverse().find((m) => !!m.at && m.at > since && flat(m.text).includes(q)) ?? null;
}

/**
 * Marks a decision the owner's own words overruled as superseded, with those words and when they were said (as the
 * reading pass records a status change: only the owner's words reverse the owner's decisions).
 */
function supersede(root: string, id: string, quote: string, said: string, session: string, now: string): void {
  const all = loadBucket(root, "decisions");
  const d = all.find((i) => i.id === id);
  if (!d || d.status !== "current") return;
  d.status = "superseded";
  (d.history ??= []).push({ at: now, status: "superseded", session, quote, by: "owner", said_at: said });
  saveBucket(root, "decisions", all);
}

const PATTERNS_NOTE =
  "Sieve (decisions and commitments): no model judged this call against the decisions and commitments it touches, so the word patterns did: they catch a replaced decision's value written again, a decision's value replaced in an edit, and a \"before X\" commitment's X, but can miss a paraphrase and can't tell whether a commitment is already met.";

/** The session's tool calls since a time (actions.jsonl, as record.ts writes them). */
function actionsSince(folder: string, since: string): string[] {
  let text = "";
  try {
    text = readFileSync(join(folder, "actions.jsonl"), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .filter(Boolean)
    .flatMap((l) => {
      try {
        const a = JSON.parse(l) as { at?: string; tool?: string; input?: string; ok?: boolean };
        return a.at && a.at >= since ? [`- ${a.at} ${a.tool ?? ""}${a.ok === false ? " (failed)" : ""}: ${a.input ?? ""}`] : [];
      } catch {
        return [];
      }
    });
}

// ------------------------------------------------------------------------------------------------- the release

interface Stop {
  id: string;
  at: string;
  items: string[];
  used?: string;
}

const stateFile = (folder: string) => join(folder, "standing.json");
const callId = (tool: string, input: unknown) => `standing-${createHash("sha256").update(`${tool}\n${JSON.stringify(input)}`).digest("hex").slice(0, 8)}`;
const lastAt = (i: BucketItem) => [i.source?.said_at, i.source?.at, ...(i.history ?? []).map((h) => h.said_at ?? h.at)].filter((t): t is string => !!t).sort().at(-1) ?? "";

/**
 * The owner's newer word on an item, by the patterns: a confirmed read-back, still open, newer than the item, naming its
 * id or the replaced value put back. A current decision's held value named in a read-back isn't enough ("0.2.0 stays
 * published", "keep it at 60" name it without approving its change): the model, shown those read-backs, decides.
 */
function ownerSaid(readback: ReadbackState, c: Candidate): boolean {
  const since = lastAt(c.item);
  return readback.confirmed.some((r) => isOpen(r) && r.at > since && (r.readback.includes(c.item.id) || (c.kind === "replaced" && !!c.value && stands(c.value, r.readback))));
}

const rulesOn = (config: Config, id: string) => config.rules.rules.find((r) => r.id === id)?.enabled !== false;

/**
 * The decisions and open commitments a call touches, each with the patterns' verdict, less those the owner has since
 * spoken to and the values compaction repair already stops (a summary brought their decision back: repair's reason
 * names the compaction).
 */
export function candidates(config: Config, root: string, folder: string, tool: string, input: Record<string, unknown>, agent?: string): Candidate[] {
  if (!FILE_TOOLS.has(tool) && !SHELLS.has(tool)) return [];
  // A command that only reads changes no decision and runs nothing a commitment holds back.
  if (SHELLS.has(tool) && !changesFiles(tool, input, config.rules.lists["readback.read_only"], config.rules.lists["readback.read_only_powershell"])) return [];
  const call = callText(tool, input);
  const repaired = new Set(stoppedValues(folder, agent));
  const decisions = rulesOn(config, "decisions_hold") ? decisionCandidates(config, root, call).filter((c) => !(c.kind === "replaced" && c.value && repaired.has(c.value))) : [];
  const gates = rulesOn(config, "commitments_gate") ? commitmentCandidates(config, root, tool, input, call) : [];
  const readback = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  return [...decisions, ...gates].filter((c) => !ownerSaid(readback, c));
}

/**
 * PreToolUse: the reason to stop this call, or null. Model calls go into `calls`, whose announcements the hook passes
 * on (a fallback is never silent).
 */
export async function onTool(
  config: Config,
  root: string,
  folder: string,
  tool: string,
  input: Record<string, unknown>,
  now: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
  calls: RoleResult[],
  agent?: string,
  transcript?: string,
): Promise<string | null> {
  const list = candidates(config, root, folder, tool, input, agent);
  if (!list.length) return null;
  const oldest = list.filter((c) => c.kind === "before").map((g) => lastAt(g.item)).sort()[0];
  const readback = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  // What the owner approved after the items were filed (found live, 2026-11-25: a version bump the owner had just
  // confirmed was stopped as going against the one-off "publish 0.2.0", since the judge saw only the decision).
  const firstItem = list.map((c) => lastAt(c.item)).sort()[0] ?? "";
  const approved = readback.confirmed.filter((r) => isOpen(r) && r.at > firstItem).map((r) => r.readback);
  // And what the owner wrote since, in their own words only (found live, 2026-11-26: the owner's order to build never
  // counted against "build nothing").
  const owner = transcript ? ownerMessages(transcript, authorPatterns(config)).filter((m) => !!m.at && m.at > firstItem) : [];
  const result = await callRole(config, "judge", {
    ...options,
    system: config.instructions("judge-standing"),
    user: standingInput(tool, input, list, oldest ? actionsSince(folder, oldest) : [], approved, owner),
    accept: (t) => parseStanding(t, list.map((c) => c.item.id)) !== null,
  });
  const verdicts = result.text ? parseStanding(result.text, list.map((c) => c.item.id)) : null;
  if (!verdicts) result.announcements.push(PATTERNS_NOTE);
  calls.push(result);
  const judged = list.map((c) => {
    const v: Verdict = verdicts?.get(c.item.id.toLowerCase()) ?? { stop: c.patterns, why: "" };
    if (!v.overruled) return { c, v };
    // Overruled by the owner's own newer words: a decision only, and only when what the judge quotes is theirs and
    // later than the decision. Otherwise the judge has said the call goes against it: it is stopped.
    const quote = v.why.replace(/^["“'\s]+|["”'\s.]+$/g, "");
    const said = c.kind === "before" ? null : overrulingMessage(owner, c.item, quote);
    if (!said) return { c, v: { stop: true, why: "it goes against the decision, and the owner's own newer messages don't say otherwise" } };
    const decision = c.kind === "replaced" ? c.current : c.item;
    if (decision) supersede(root, decision.id, quote, said.at, basename(folder), now);
    result.announcements.push(
      `Sieve (decisions): the owner's own words "${quote}" (${said.at}) overrule the decision "${c.item.text}" [${c.item.id}] for this call, so it goes ahead${decision ? `; [${decision.id}] is marked superseded` : ""}.`,
    );
    return { c, v: { stop: false, why: "" } };
  });
  const breaking = judged.filter((x) => x.v.stop);
  if (!breaking.length) return null;
  // The owner's yes to a read-back naming this exact call, later than its stop, lets it through once.
  const id = callId(tool, input);
  const state = load<{ stopped: Stop[] }>(stateFile(folder), { stopped: [] });
  const stop = state.stopped.find((s) => s.id === id && !s.used);
  if (stop && readback.confirmed.some((r) => isOpen(r) && r.at > stop.at && r.readback.includes(id))) {
    stop.used = now;
    save(stateFile(folder), state);
    return null;
  }
  if (!stop) state.stopped.push({ id, at: now, items: breaking.map((b) => b.c.item.id) });
  save(stateFile(folder), state);
  const say = ({ c, v }: { c: Candidate; v: { why: string } }) => {
    const why = v.why ? ` (${v.why})` : "";
    if (c.kind === "replaced") {
      return `- It puts back ${c.value}, from a decision the owner replaced: "${c.item.text}" [${c.item.id}, ${c.item.status}].${c.current ? ` What stands: "${c.current.text}" [${c.current.id}].` : ""}${why}`;
    }
    if (c.kind === "breaks") return `- It goes against a current decision${c.value ? ` (it takes out ${c.value})` : ""}: "${c.item.text}" [${c.item.id}].${why}`;
    return `- An open commitment says something must happen before ${c.gate}, and this call does that: "${c.item.text}" [${c.item.id}].${why}`;
  };
  return [
    "Sieve stopped this call: it goes against what the owner decided or what is still owed.",
    ...breaking.map(say),
    verdicts ? "" : "(Read by the word patterns: no model answered.)",
    `Keep to what stands. If the owner wants this anyway, or the commitment is met, write a read-back that names ${id} and says what the call does and what it replaces, and wait for their yes; then make exactly the same call again, and it goes through once.`,
  ]
    .filter(Boolean)
    .join("\n");
}

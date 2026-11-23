/**
 * The evidence extension (owner approved, 2026-11-22, item 2; docs/design/core-config.md, "4. Extending it"). It brings
 * the old system's EFFECT and RESULT (reference repository, stages 5 and 14) across, rewritten:
 *
 * - evidence.runs (after a tool): a shell command that runs tests, lints or builds is judged by the runner's own summary
 *   line, colours taken out, before the exit status, which a pipe, a `;` or a `||` fallback can hide (old faults: a
 *   `pytest || unittest` fallback that passed read as "did not run"; a trailing `ls` giving the exit status). With no
 *   summary line the exit status decides only when it belongs to the runner. Each run, and each file a file tool
 *   changed, is a line in the session's evidence.jsonl.
 * - evidence.claims (at Stop): the turn's whole reply (old fault 1: an answer given before the tool calls), sentence by
 *   sentence: a "tests pass", "builds" or "done" claim that the runs don't back is reported to the owner and the agent.
 *   It never blocks. Conditions, questions, refusals and partial counts aren't claims (old faults 3 and 5).
 * - evidence.brief (before execution): a task the reading pass marked completed after a change with no passing test or
 *   build after that change, and a fact about runs marked established with no passing run before it, are shown as
 *   claimed, each once. Only work done while the extension keeps evidence is judged.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pattern, type Config } from "../../config.js";
import type { Metric } from "../../extensions.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { loadBucket, type BucketItem } from "../../reading.js";
import { load, save, sessionFolder } from "../../state.js";
import { replyPieces, taskNotices, type TaskNotice } from "../../transcript.js";

export type Kind = "test" | "lint" | "build";
export interface Run {
  at: string;
  type: "run";
  kind: Kind;
  /** "running": started in the background, and its notice hadn't come when a claim was written. */
  outcome: "passed" | "failed" | "unknown" | "running";
  line: string;
  command: string;
  agent?: string;
  /** A run started in the background: its task id. It is judged when its notice names the file its output went to. */
  task?: string;
  /** When a background run's notice came: its result is known from then on. */
  done?: string;
}
export interface Changed {
  at: string;
  type: "change";
  file: string;
  agent?: string;
}
/** An owner's message the extension saw: the start of a turn. */
export interface TurnStart {
  at: string;
  type: "turn";
  agent?: undefined;
}
/** An end-of-turn check of the agent's claims, and how many it flagged (for the extension's numbers). */
export interface Judged {
  at: string;
  type: "judged";
  flagged: number;
  agent?: undefined;
}
/** A background run's result, judged when its notice came (`at`): from its output file. */
export interface Settled {
  at: string;
  type: "settled";
  task: string;
  outcome: Run["outcome"];
  line: string;
  agent?: undefined;
}
type Event = Run | Changed | TurnStart | Judged | Settled;

const SHELLS = new Set(["Bash", "PowerShell"]);
const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

interface Settings {
  claims: boolean;
  brief: boolean;
}
const settings = (c: Config): Settings => ({ claims: true, brief: true, ...((c.settings as unknown as { evidence?: Partial<Settings> }).evidence ?? {}) });

/**
 * What kind of run a command is, if any: tests first, then lint and type checks, then builds. Quoted text is an
 * argument (a search, a message), never a command, so it is taken out first (found on this repo's records: a grep for
 * 'vitest|pytest' read as a test run).
 */
export function kindOf(c: Config, raw: string): Kind | null {
  const command = raw.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
  if (pattern(c, "evidence.test_command").test(command)) return "test";
  if (pattern(c, "evidence.lint_command").test(command)) return "lint";
  if (pattern(c, "evidence.build_command").test(command)) return "build";
  return null;
}

/** A command whose exit status may belong to something other than the runner: a pipe, a `;`, or a `||` fallback. */
const exitMayMislead = (command: string) => /(?<!\|)\|(?!\|)|;|\|\|/.test(command);

/** A run's outcome from its own summary line (a failed line wins), else its exit status when that is the runner's. */
export function outcomeOf(c: Config, command: string, output: string, ok: boolean): { outcome: Run["outcome"]; line: string } {
  const lines = output.replace(ANSI, "").split(/\r?\n/).map((l) => l.trimEnd());
  const failed = pattern(c, "evidence.failed");
  const passed = pattern(c, "evidence.passed");
  const last = (re: RegExp) => [...lines].reverse().find((l) => re.test(l))?.trim();
  const bad = last(failed);
  if (bad !== undefined) return { outcome: "failed", line: bad };
  const good = last(passed);
  if (good !== undefined) return { outcome: "passed", line: good };
  if (exitMayMislead(command)) return { outcome: "unknown", line: "" };
  return { outcome: ok ? "passed" : "failed", line: ok ? "exit status 0" : "a non-zero exit status" };
}

const eventsFile = (folder: string) => join(folder, "evidence.jsonl");

/** The session's runs and changes, oldest first. */
function events(folder: string): Event[] {
  try {
    return readFileSync(eventsFile(folder), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as Event];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function append(folder: string, event: Event): void {
  mkdirSync(folder, { recursive: true });
  appendFileSync(eventsFile(folder), `${JSON.stringify(event)}\n`);
}

/** The project's evidence folder: when the extension began keeping evidence, and what the brief has shown. */
const own = (ctx: HookContext) => join(ctx.root, "evidence");
function begin(ctx: HookContext): string {
  const file = join(own(ctx), "since.json");
  const since = load<{ since?: string }>(file, {}).since;
  if (since) return since;
  const now = new Date().toISOString();
  save(file, { since: now });
  return now;
}

/** Whether a path is a file inside the project (a relative path is taken from the project). */
function inside(project: string, path: string): boolean {
  const rel = relative(resolve(project), resolve(project, path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function outputOf(input: HookInput, ok: boolean): string {
  if (!ok) return String(input.error ?? "").replace(/^Exit code \d+\s*\n?/, "");
  const r = input.tool_response as { stdout?: unknown; stderr?: unknown } | string | undefined;
  if (typeof r === "string") return r;
  return [r?.stdout, r?.stderr].filter((s): s is string => typeof s === "string").join("\n");
}

function onRun(c: Config, folder: string, input: HookInput, ok: boolean, ctx: HookContext): void {
  begin(ctx);
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const agent = typeof input.agent_id === "string" && input.agent_id ? input.agent_id : undefined;
  const at = new Date().toISOString();
  if (FILE_TOOLS.has(tool) && ok) {
    // Only the project's files: a note in scratch or temp changes no code a run tested (found live, 2026-11-23).
    const file = String(args.file_path ?? args.notebook_path ?? "");
    if (file && inside(ctx.project, file)) append(folder, { at, type: "change", file, ...(agent ? { agent } : {}) });
    return;
  }
  if (!SHELLS.has(tool)) return;
  const command = String(args.command ?? "");
  const kind = kindOf(c, command);
  if (!kind) return;
  const task = (input.tool_response as { backgroundTaskId?: unknown } | undefined)?.backgroundTaskId;
  if (typeof task === "string" && task) {
    append(folder, { at, type: "run", kind, outcome: "unknown", line: "", command, task, ...(agent ? { agent } : {}) });
    return;
  }
  const { outcome, line } = outcomeOf(c, command, outputOf(input, ok), ok);
  append(folder, { at, type: "run", kind, outcome, line, command, ...(agent ? { agent } : {}) });
}

/**
 * The reply's sentences: one per line, split after . ! or ?; markdown emphasis and code marks taken out, and quoted
 * phrases too: a quote names words, it doesn't claim them (found live, 2026-11-22: 'checks my "tests pass" claims').
 */
function sentences(text: string): string[] {
  return text
    .replace(/[*`]/g, "")
    .replace(/"[^"\n]*"|“[^”\n]*”/g, "…")
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^\s*(?:[-•]|\d+\.)\s+/, "").trim())
    .filter(Boolean);
}

/**
 * A background run's result from its notice: the output file it names, judged by the runner's summary line as any run
 * is, and the exit code the notice or the file gives.
 */
function judgeNotice(c: Config, run: Run, notice: TaskNotice): { outcome: Run["outcome"]; line: string } {
  let text = "";
  try {
    text = notice.file ? readFileSync(notice.file, "utf8") : "";
  } catch {
    // the file is gone: the notice's exit code is all there is
  }
  const code = /exit code (\d+)/i.exec(notice.summary)?.[1] ?? /\[exited with code (\d+)\]/.exec(text)?.[1];
  const judged = outcomeOf(c, run.command, text, code === "0");
  const byExit = !judged.line || judged.line === "exit status 0" || judged.line === "a non-zero exit status";
  return code === undefined && byExit ? { outcome: "unknown", line: "" } : judged;
}

/**
 * Records the result of each of the session's background runs whose notice is in the transcript now and wasn't
 * recorded before, as of when the notice came. Called at each owner message (a notice comes as one) and at Stop.
 */
function settle(c: Config, folder: string, transcript: string): void {
  if (!transcript) return;
  const all = events(folder);
  const done = new Set(all.filter((e): e is Settled => e.type === "settled").map((e) => e.task));
  const waiting = all.filter((e): e is Run => e.type === "run" && !!e.task && !done.has(e.task));
  if (!waiting.length) return;
  const notices = taskNotices(transcript);
  for (const run of waiting) {
    const notice = [...notices].reverse().find((n) => n.task === run.task);
    if (notice) append(folder, { at: notice.at || new Date().toISOString(), type: "settled", task: run.task!, ...judgeNotice(c, run, notice) });
  }
}

/** Events with each background run carrying its recorded result and when it came, or "running" while none is. */
function withResults(all: Event[]): Event[] {
  const results = new Map(all.filter((e): e is Settled => e.type === "settled").map((e) => [e.task, e]));
  return all.map((e) => {
    if (e.type !== "run" || !e.task) return e;
    const r = results.get(e.task);
    return r ? { ...e, outcome: r.outcome, line: r.line, done: r.at } : { ...e, outcome: "running" };
  });
}

const latest = (runs: Run[], kinds: Kind[]) => [...runs].reverse().find((r) => kinds.includes(r.kind));
const what = (r: Run) => (r.line ? `: ${r.line}` : "");

/** Stop: the turn's claims against the session's runs. Text to report, or nothing. */
function onClaims(c: Config, folder: string, input: HookInput, ctx: HookContext): string {
  begin(ctx);
  const since = begin(ctx);
  if (!settings(c).claims) return "";
  const transcript = String(input.transcript_path ?? "");
  const now = new Date().toISOString();
  // The turn's whole reply, each piece with when it was written (old fault 1: an answer before the tool calls). The
  // final message may not be in the transcript yet at Stop: it is written now.
  const pieces = transcript ? replyPieces(transcript, pattern(c, "readback.not_owner")) : [];
  const final = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
  if (final && !pieces.some((p) => p.text.includes(final))) pieces.push({ text: final, at: now });
  // The agent's own runs and changes: a sub-agent's are its own work, often in another checkout.
  settle(c, folder, transcript);
  const all = withResults(events(folder)).filter((e) => !e.agent);
  const turn = load<{ prompt?: string }>(join(folder, "turn.json"), {}).prompt ?? "";
  // A turn that began before the extension kept evidence can't be judged: its runs weren't recorded (found live,
  // 2026-11-22, when it was switched on in the middle of the agent's own turn).
  if (!turn || turn < since) return "";
  const found: string[] = [];
  const claim = (s: string, reason: string) => found.push(`your reply says "${s}", but ${reason}`);
  for (const piece of pieces) {
    const written = piece.at || now;
    // Only what this turn wrote: an earlier turn's pieces were judged at its own end (a sub-agent's notice starts a
    // turn while the reply still reaches back to the owner's last message). Each by what came before it.
    if (written < turn) continue;
    // A background run counts from its start (the code it tested), its result only once its notice had come.
    const runs = all
      .filter((e): e is Run => e.type === "run" && e.at <= written)
      .map((r) => (r.task && (!r.done || r.done > written) ? { ...r, outcome: "running" as const } : r));
    const changes = all.filter((e): e is Changed => e.type === "change" && e.at <= written);
    const lastChange = changes.at(-1)?.at ?? "";
    const changedThisTurn = changes.some((e) => e.at >= turn);
    for (const s of sentences(piece.text)) checkSentence(c, s, runs, lastChange, changedThisTurn, claim);
  }
  append(folder, { at: now, type: "judged", flagged: found.length });
  if (!found.length) return "";
  return `Sieve (evidence): ${found.join("; ")}. Run the check and say what it shows, or correct the claim.`;
}

/** One sentence against the runs and changes before it was written. */
function checkSentence(c: Config, s: string, runs: Run[], lastChange: string, changedThisTurn: boolean, claim: (s: string, reason: string) => void): void {
  if (s.endsWith("?")) return;
  {
    if (pattern(c, "evidence.claims_tests").test(s)) {
      const r = latest(runs, ["test"]);
      if (!r) claim(s, "no test run of yours is recorded before it");
      else if (r.outcome === "failed") claim(s, `the last test run failed${what(r)}`);
      else if (r.outcome === "unknown") claim(s, `the last test run's result couldn't be read (${r.command})`);
      else if (r.outcome === "running") claim(s, `the last test run was still running in the background (${r.command})`);
      else if (lastChange > r.at) claim(s, "the code changed after the last test run");
      return;
    }
    if (pattern(c, "evidence.claims_build").test(s)) {
      const r = latest(runs, ["build"]) ?? latest(runs, ["lint"]);
      if (!r) claim(s, "no build of yours is recorded before it");
      else if (r.outcome === "failed") claim(s, `the last ${r.kind === "build" ? "build" : "type check or lint"} failed${what(r)}`);
      else if (r.outcome === "unknown") claim(s, `the last build's result couldn't be read (${r.command})`);
      else if (r.outcome === "running") claim(s, `the last build was still running in the background (${r.command})`);
      else if (lastChange > r.at) claim(s, "the code changed after the last build");
      return;
    }
    if (changedThisTurn && pattern(c, "evidence.claims_done").test(s)) {
      const after = runs.filter((r) => r.at >= lastChange);
      const r = after.at(-1);
      if (!r) claim(s, "nothing (no test, build or lint) ran after the last change");
      else if (after.some((x) => x.outcome === "failed")) {
        const bad = [...after].reverse().find((x) => x.outcome === "failed")!;
        claim(s, `a ${bad.kind} run after the last change failed${what(bad)}`);
      }
    }
  }
}

/** When the reading pass settled an item to this status: the last time it did, and in which session. */
function settledAt(item: BucketItem, status: string): { at: string; session: string } | null {
  const h = [...(item.history ?? [])].reverse().find((e) => e.status === status);
  return h ? { at: h.at, session: h.session } : null;
}

/** Before execution: work marked done, and facts about runs marked established, with nothing run behind them. */
function onBrief(c: Config, ctx: HookContext): string {
  const since = begin(ctx);
  if (!settings(c).brief) return "";
  const shownFile = join(own(ctx), "reported.json");
  const shown = load<{ ids: string[] }>(shownFile, { ids: [] });
  const sessionEvents = new Map<string, Event[]>();
  const of = (session: string) => {
    if (!sessionEvents.has(session)) sessionEvents.set(session, withResults(events(sessionFolder(ctx.root, session))));
    return sessionEvents.get(session)!;
  };
  const passing = (e: Event, kinds: Kind[]): e is Run => e.type === "run" && e.outcome === "passed" && kinds.includes(e.kind);
  /**
   * The agent's own events in the turn an item was settled in. The reading pass dates an item when it files it, after
   * the turn, so the turn is the last one whose start the extension saw before that; none means the turn began before
   * the extension kept evidence, and the item isn't judged (found live, 2026-11-22). A sub-agent's events are its own.
   */
  const turnOf = (session: string, at: string): Event[] | null => {
    const mine = of(session).filter((e) => !e.agent && e.at <= at);
    const start = mine.filter((e) => e.type === "turn").at(-1);
    return start ? mine.filter((e) => e.at >= start.at) : null;
  };
  const lines: string[] = [];
  for (const t of loadBucket(ctx.root, "commitments_tasks")) {
    if (t.status !== "completed" || shown.ids.includes(t.id)) continue;
    if ((t.who ?? t.source?.role) !== "agent") continue;
    const done = settledAt(t, "completed");
    if (!done || done.at < since) continue;
    const turn = turnOf(done.session, done.at);
    if (!turn) continue;
    const lastChange = turn.filter((e) => e.type === "change").at(-1);
    if (!lastChange) continue; // no file changed: nothing a run could show
    if (turn.some((e) => e.at >= lastChange.at && passing(e, ["test", "build"]))) continue;
    lines.push(`- task: ${t.text} [${t.id}] (no passing test or build after its last change)`);
    shown.ids.push(t.id);
  }
  const checkable = pattern(c, "evidence.checkable_fact");
  for (const f of loadBucket(ctx.root, "knowledge_facts")) {
    if (f.status !== "established" || shown.ids.includes(f.id) || !checkable.test(f.text)) continue;
    const set = settledAt(f, "established");
    if (!set || set.at < since) continue;
    const turn = turnOf(set.session, set.at);
    if (!turn) continue;
    const last = turn.filter((e): e is Run => e.type === "run").at(-1);
    if (last && last.outcome === "passed") continue;
    lines.push(`- fact: ${f.text} [${f.id}] (${last ? `the last run before it ${last.outcome === "failed" ? "failed" : "couldn't be read"}` : "no run in its turn"})`);
    shown.ids.push(f.id);
  }
  if (!lines.length) return "";
  save(shownFile, shown);
  return `Sieve (evidence): marked done or established on words alone, with no passing run behind it. Treat these as claimed until a run shows them:\n${lines.join("\n")}`;
}

/** Every session's events: each session folder under the state root that has an evidence.jsonl. */
function allEvents(root: string): Event[] {
  let folders: string[];
  try {
    folders = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(root, d.name));
  } catch {
    return [];
  }
  return folders.flatMap((f) => withResults(events(f)));
}

/** The extension's numbers for the app (owner, 2026-11-22), counted from its records in every session. */
function counts(_c: Config, root: string): Metric[] {
  const all = allEvents(root);
  const runs = all.filter((e): e is Run => e.type === "run");
  const judged = all.filter((e): e is Judged => e.type === "judged");
  const shown = load<{ ids?: unknown }>(join(root, "evidence", "reported.json"), {}).ids;
  return [
    // The most telling number first: the app's health strip shows each extension's first.
    { name: "claims flagged", value: judged.reduce((n, j) => n + j.flagged, 0), what: "Claims the runs didn't back, reported to the owner and the agent." },
    { name: "end-of-turn checks", value: judged.length, what: "Turns whose reply was checked against the runs." },
    { name: "test, build and lint runs", value: runs.length, what: "Runs recorded, the agent's and its sub-agents'." },
    { name: "runs that failed", value: runs.filter((r) => r.outcome === "failed").length, what: "By the runner's own summary line, else its exit status." },
    {
      name: "runs whose result couldn't be read",
      value: runs.filter((r) => r.outcome === "unknown").length,
      what: "No summary line, and the exit status may not be the runner's (a pipe, ; or ||).",
    },
    {
      name: "tasks and facts shown as claimed",
      value: Array.isArray(shown) ? shown.length : 0,
      what: "Work marked done, or facts about runs marked established, with no passing run behind them.",
    },
  ];
}

export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "evidence.counts": counts };

export const parts: Record<string, Part> = {
  "evidence.runs": { onAfterTool: (c, folder, input, ok, ctx) => onRun(c, folder, input, ok, ctx) },
  "evidence.claims": { onStop: async (c, folder, input, ctx) => onClaims(c, folder, input, ctx) },
  "evidence.brief": {
    onStart: (c, _folder, _input, ctx) => onBrief(c, ctx),
    // An owner's message starts a turn: recorded first, so the brief sees it, and the turn's work is judged within it.
    onPrompt: (c, folder, input, ctx) => {
      begin(ctx);
      settle(c, folder, String(input.transcript_path ?? ""));
      append(folder, { at: new Date().toISOString(), type: "turn" });
      return onBrief(c, ctx);
    },
  },
};

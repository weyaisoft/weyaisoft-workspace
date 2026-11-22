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
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pattern, type Config } from "../../config.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { loadBucket, type BucketItem } from "../../reading.js";
import { load, save, sessionFolder } from "../../state.js";
import { lastReply } from "../../transcript.js";

export type Kind = "test" | "lint" | "build";
export interface Run {
  at: string;
  type: "run";
  kind: Kind;
  outcome: "passed" | "failed" | "unknown";
  line: string;
  command: string;
  agent?: string;
}
export interface Changed {
  at: string;
  type: "change";
  file: string;
  agent?: string;
}
type Event = Run | Changed;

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
    const file = String(args.file_path ?? args.notebook_path ?? "");
    if (file) append(folder, { at, type: "change", file, ...(agent ? { agent } : {}) });
    return;
  }
  if (!SHELLS.has(tool)) return;
  const command = String(args.command ?? "");
  const kind = kindOf(c, command);
  if (!kind) return;
  const { outcome, line } = outcomeOf(c, command, outputOf(input, ok), ok);
  append(folder, { at, type: "run", kind, outcome, line, command, ...(agent ? { agent } : {}) });
}

/** The reply's sentences: one per line, split after . ! or ?; markdown emphasis and code marks taken out. */
function sentences(text: string): string[] {
  return text
    .replace(/[*`]/g, "")
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^\s*(?:[-•]|\d+\.)\s+/, "").trim())
    .filter(Boolean);
}

const latest = (runs: Run[], kinds: Kind[]) => [...runs].reverse().find((r) => kinds.includes(r.kind));
const what = (r: Run) => (r.line ? `: ${r.line}` : "");

/** Stop: the turn's claims against the session's runs. Text to report, or nothing. */
function onClaims(c: Config, folder: string, input: HookInput, ctx: HookContext): string {
  begin(ctx);
  if (!settings(c).claims) return "";
  const transcript = String(input.transcript_path ?? "");
  const whole = transcript ? lastReply(transcript, pattern(c, "readback.not_owner")) : "";
  const final = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
  const reply = whole.includes(final) ? whole : `${whole}\n${final}`;
  const all = events(folder);
  const runs = all.filter((e): e is Run => e.type === "run");
  const changes = all.filter((e): e is Changed => e.type === "change");
  const lastChange = changes.at(-1)?.at ?? "";
  const turn = load<{ prompt?: string }>(join(folder, "turn.json"), {}).prompt ?? "";
  const changedThisTurn = changes.some((e) => e.at >= turn);
  const found: string[] = [];
  const claim = (s: string, reason: string) => found.push(`your reply says "${s}", but ${reason}`);
  for (const s of sentences(reply)) {
    if (s.endsWith("?")) continue;
    if (pattern(c, "evidence.claims_tests").test(s)) {
      const r = latest(runs, ["test"]);
      if (!r) claim(s, "no test run is recorded in this session");
      else if (r.outcome === "failed") claim(s, `the last test run failed${what(r)}`);
      else if (r.outcome === "unknown") claim(s, `the last test run's result couldn't be read (${r.command})`);
      else if (lastChange > r.at) claim(s, "the code changed after the last test run");
      continue;
    }
    if (pattern(c, "evidence.claims_build").test(s)) {
      const r = latest(runs, ["build"]) ?? latest(runs, ["lint"]);
      if (!r) claim(s, "no build is recorded in this session");
      else if (r.outcome === "failed") claim(s, `the last ${r.kind === "build" ? "build" : "type check or lint"} failed${what(r)}`);
      else if (r.outcome === "unknown") claim(s, `the last build's result couldn't be read (${r.command})`);
      else if (lastChange > r.at) claim(s, "the code changed after the last build");
      continue;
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
  if (!found.length) return "";
  return `Sieve (evidence): ${found.join("; ")}. Run the check and say what it shows, or correct the claim.`;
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
    if (!sessionEvents.has(session)) sessionEvents.set(session, events(sessionFolder(ctx.root, session)));
    return sessionEvents.get(session)!;
  };
  const passing = (e: Event, kinds: Kind[]): e is Run => e.type === "run" && e.outcome === "passed" && kinds.includes(e.kind);
  const lines: string[] = [];
  for (const t of loadBucket(ctx.root, "commitments_tasks")) {
    if (t.status !== "completed" || shown.ids.includes(t.id)) continue;
    if ((t.who ?? t.source?.role) !== "agent") continue;
    const done = settledAt(t, "completed");
    if (!done || done.at < since) continue;
    const before = of(done.session).filter((e) => e.at <= done.at);
    const lastChange = before.filter((e) => e.type === "change").at(-1);
    if (!lastChange) continue; // no file changed: nothing a run could show
    if (before.some((e) => e.at >= lastChange.at && passing(e, ["test", "build"]))) continue;
    lines.push(`- task: ${t.text} [${t.id}] (no passing test or build after its last change)`);
    shown.ids.push(t.id);
  }
  const checkable = pattern(c, "evidence.checkable_fact");
  for (const f of loadBucket(ctx.root, "knowledge_facts")) {
    if (f.status !== "established" || shown.ids.includes(f.id) || !checkable.test(f.text)) continue;
    const set = settledAt(f, "established");
    if (!set || set.at < since) continue;
    const before = of(set.session).filter((e): e is Run => e.type === "run" && e.at <= set.at);
    const last = before.at(-1);
    if (last && last.outcome === "passed") continue;
    lines.push(`- fact: ${f.text} [${f.id}] (${last ? `the last run before it ${last.outcome === "failed" ? "failed" : "couldn't be read"}` : "no run before it"})`);
    shown.ids.push(f.id);
  }
  if (!lines.length) return "";
  save(shownFile, shown);
  return `Sieve (evidence): marked done or established on words alone, with no passing run behind it. Treat these as claimed until a run shows them:\n${lines.join("\n")}`;
}

export const parts: Record<string, Part> = {
  "evidence.runs": { onAfterTool: (c, folder, input, ok, ctx) => onRun(c, folder, input, ok, ctx) },
  "evidence.claims": { onStop: async (c, folder, input, ctx) => onClaims(c, folder, input, ctx) },
  "evidence.brief": {
    onStart: (c, _folder, _input, ctx) => onBrief(c, ctx),
    onPrompt: (c, _folder, _input, ctx) => onBrief(c, ctx),
  },
};

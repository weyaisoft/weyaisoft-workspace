/**
 * The evidence extension (owner approved, 2026-11-22, item 2; docs/design/core-config.md, "4. Extending it"). It brings
 * the old system's EFFECT and RESULT (reference repository, stages 5 and 14) across, rewritten:
 *
 * - evidence.runs (after a tool): a shell command that runs tests, lints, builds or a project's checks (gh pr checks, a
 *   validate script) is judged by the runner's own summary line, colours taken out, before the exit status, which a
 *   pipe, a `;` or a `||` fallback can hide (old faults: a `pytest || unittest` fallback that passed read as "did not
 *   run"; a trailing `ls` giving the exit status). A runner that never started (a missing module or command) is neither
 *   a pass nor a fail, and a chained command's own error after the tests' passing summary isn't the tests'. With no
 *   summary line the exit status decides only when it belongs to the runner. Each run carries what it covers (the whole
 *   suite, or the tests or modules it names) and the folder it ran in. Each file a file tool changed, and each file a
 *   shell command wrote (cp, mv, a redirect, a script), is a change, before or after the run in the same command.
 *   Lines in the session's evidence.jsonl.
 * - evidence.claims (at Stop): the turn's whole reply (old fault 1: an answer given before the tool calls), read by the
 *   core's claim reader (claims.ts: the model judge, the patterns as the last fallback): a "tests pass", "builds" or
 *   "done" claim that the runs before it (in the order the agent wrote them) don't back is reported to the owner and the
 *   agent. It never blocks. Only runs in the folder of the work count; a narrower passing run never settles a failing
 *   whole suite; logs and notes written after a run aren't changes to the code.
 * - evidence.brief (before execution): a task the reading pass marked completed with no passing test or build after
 *   its last change and before the agent said it was done, a code task completed in a turn with no change and no
 *   passing run, a task naming files nothing in its turn touched, and a fact about runs marked established with no
 *   passing run before it, are shown as claimed, to the owner and the agent, each once. Only work done while the
 *   extension keeps evidence is judged.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, posix, relative, resolve, win32 } from "node:path";
import { claimsOf, patternNote, readClaims, type ClaimKind } from "../../claims.js";
import { pattern, type Config } from "../../config.js";
import { extensionClaimKinds, extensionEvidenceKinds, type Metric } from "../../extensions.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { loadBucket, type BucketItem } from "../../reading.js";
import { maskQuoted } from "../../parts/rulecheck.js";
import { load, save, sessionFolder } from "../../state.js";
import { taskNotices, turnEntries, type TaskNotice, type TurnEntry } from "../../transcript.js";

/** The evidence extension's own run kinds, or a kind of evidence another switched-on extension adds (`<name>.<word>`). */
export type Kind = "test" | "lint" | "build" | "check" | (string & {});
export interface Run {
  at: string;
  type: "run";
  kind: Kind;
  /** "running": started in the background, and its notice hadn't come. "not_run": the runner never started. */
  outcome: "passed" | "failed" | "unknown" | "running" | "not_run";
  line: string;
  command: string;
  agent?: string;
  /** A run started in the background: its task id. It is judged when its notice names the file its output went to. */
  task?: string;
  /** When a background run's notice came: its result is known from then on. */
  done?: string;
  /** The folder it ran in (the hook's cwd, moved by any `cd` before the runner). */
  folder?: string;
  /** "whole": the suite; "part": only the tests or modules it names (`targets`). */
  scope?: "whole" | "part";
  targets?: string[];
  /** Claude Code's id for the call, to place it among the agent's words. */
  call?: string;
}
export interface Changed {
  at: string;
  type: "change";
  file: string;
  agent?: string;
  call?: string;
  /** A shell command's write: the command. */
  command?: string;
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
const KIND_PATTERNS: [Kind, string][] = [
  ["test", "evidence.test_command"],
  ["lint", "evidence.lint_command"],
  ["build", "evidence.build_command"],
  ["check", "evidence.check_command"],
];
/**
 * The run kinds and their command patterns: the extension's own, then the kinds of evidence the switched-on extensions
 * add (their extension.json `evidence`: visual-atlas.md §1, core change 3), each recognised by its own pattern.
 */
const kindPatterns = (c: Config): [Kind, string][] => [...KIND_PATTERNS, ...Object.entries(extensionEvidenceKinds(c)).map(([kind, spec]) => [kind, spec.pattern] as [Kind, string])];

interface Settings {
  claims: boolean;
  brief: boolean;
}
const settings = (c: Config): Settings => ({ claims: true, brief: true, ...((c.settings as unknown as { evidence?: Partial<Settings> }).evidence ?? {}) });

/**
 * A command's parts, split on ; && || | and new lines in its own words (rulecheck.maskQuoted blanks quoted text and
 * heredoc bodies, keeping every character's place): each part as the command's own words (`text`, quotes blanked), as
 * written (`raw`), and the operator before it. Found on this repo's transcripts: a commit message's heredoc read as
 * commands that wrote files.
 */
function segments(command: string): { text: string; raw: string; op: string }[] {
  const masked = maskQuoted(command);
  const out: { text: string; raw: string; op: string }[] = [];
  let start = 0;
  let op = "";
  for (let i = 0; i < masked.length; i++) {
    const two = masked.slice(i, i + 2);
    const ch = masked[i]!;
    const sep = two === "&&" || two === "||" ? two : ch === ";" || ch === "|" || ch === "\n" ? ch : "";
    if (!sep) continue;
    out.push({ text: masked.slice(start, i), raw: command.slice(start, i), op });
    op = sep;
    i += sep.length - 1;
    start = i + 1;
  }
  out.push({ text: masked.slice(start), raw: command.slice(start), op });
  return out.filter((s) => s.text.trim());
}

/** Which part of a command runs the given kind, or -1: the first part whose runner it is that isn't asking for help. */
function runnerIndex(c: Config, parts: { text: string }[], kind: Kind): number {
  const re = pattern(c, kindPatterns(c).find(([k]) => k === kind)![1]);
  const help = pattern(c, "evidence.not_a_run");
  return parts.findIndex((p) => re.test(p.text) && !help.test(p.text));
}

/**
 * What kind of run a command is, if any: tests first, then lint and type checks, then builds, then a project's checks.
 * A runner asked only for its help or version runs nothing.
 */
export function kindOf(c: Config, raw: string): Kind | null {
  const parts = segments(raw);
  for (const [kind] of kindPatterns(c)) if (runnerIndex(c, parts, kind) >= 0) return kind;
  return null;
}

/** A command whose exit status may belong to something other than the runner: a pipe, a `;`, or a `||` fallback. */
const exitMayMislead = (command: string) => /(?<!\|)\|(?!\|)|;|\|\|/.test(command);

/**
 * A run's outcome from its own summary line (a failed line wins), else a runner that never started (neither pass nor
 * fail), else its exit status when that is the runner's. A generic error line (npm ERR!, a traceback) after the tests'
 * passing summary, in a command that chains another command after the runner, is that command's, not the tests'.
 */
export function outcomeOf(c: Config, command: string, output: string, ok: boolean): { outcome: Run["outcome"]; line: string } {
  const lines = output.replace(ANSI, "").split(/\r?\n/).map((l) => l.trimEnd());
  const failed = pattern(c, "evidence.failed");
  const passed = pattern(c, "evidence.passed");
  const notRun = pattern(c, "evidence.not_run");
  const processError = pattern(c, "evidence.process_error");
  const lastIndex = (test: (l: string, i: number) => boolean) => {
    for (let i = lines.length - 1; i >= 0; i--) if (test(lines[i]!, i)) return i;
    return -1;
  };
  const good = lastIndex((l) => passed.test(l));
  const parts = segments(command);
  const kind = kindOf(c, command);
  const at = kind ? runnerIndex(c, parts, kind) : -1;
  const chainedAfter = at >= 0 && parts.slice(at + 1).some((p) => p.op === "&&" || p.op === ";" || p.op === "\n");
  const bad = lastIndex((l, i) => failed.test(l) && !notRun.test(l) && !(chainedAfter && good >= 0 && i > good && processError.test(l.trim())));
  if (bad >= 0) return { outcome: "failed", line: lines[bad]!.trim() };
  if (good >= 0) return { outcome: "passed", line: lines[good]!.trim() };
  const missing = lines.find((l) => notRun.test(l));
  if (missing !== undefined) return { outcome: "not_run", line: missing.trim() };
  // The runner's exit status, printed by an echo of $? right after it (`npm run build >/dev/null 2>&1; echo build $?`;
  // found by the audit of 2026-11-24: `build 0` was "couldn't be read"). Only the very next command's, after ; or a new
  // line, and only from the line it printed.
  const next = at >= 0 ? parts[at + 1] : undefined;
  const echo = next && (next.op === ";" || next.op === "\n") && parts[at + 2]?.op !== "|" ? /^\s*echo\s+(?:-n\s+)?["']?([^"'$]*?)\s*\$\?["']?\s*$/.exec(next.raw) : null;
  if (echo) {
    const label = echo[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const printed = lines.map((l) => new RegExp(`^\\s*${label}\\s*(\\d+)\\s*$`).exec(l)).find(Boolean);
    if (printed) return { outcome: printed[1] === "0" ? "passed" : "failed", line: printed[0].trim() };
  }
  if (exitMayMislead(command)) return { outcome: "unknown", line: "" };
  return { outcome: ok ? "passed" : "failed", line: ok ? "exit status 0" : "a non-zero exit status" };
}

/** Options that narrow a run to some tests (a name filter); options whose value is the next word. */
const FILTER_OPTIONS = /^(?:-k|-t|-g|--grep|--testNamePattern|--test-name-pattern|--filter|-run|--project|-m)$/;
const VALUE_OPTIONS = /^(?:-p|-c|--config|-r|--reporter|--root|-s|--start-directory|--dir|--pool|--maxWorkers|-n|--workers|--timeout|--rootdir|-o|--outputFile|--environment)$/;

/** What a run covers: the whole suite, or only the tests, files or modules it names. */
export function scopeOf(c: Config, raw: string): { scope: "whole" | "part"; targets: string[] } {
  const parts = segments(raw);
  const kind = kindOf(c, raw);
  const at = kind ? runnerIndex(c, parts, kind) : -1;
  if (at < 0 || kind !== "test") return { scope: "whole", targets: [] };
  const { text, raw: written } = parts[at]!;
  const m = pattern(c, "evidence.test_command").exec(text);
  // The words after the runner, as written (a quoted name filter is one word).
  const words = (m ? written.slice(m.index + m[0].length) : "").trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const targets: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (/^\d*[<>]/.test(w) || w === "--") continue;
    const [opt, value] = w.split("=", 2) as [string, string | undefined];
    if (FILTER_OPTIONS.test(opt)) {
      targets.push(value ?? words[++i] ?? opt);
      continue;
    }
    if (VALUE_OPTIONS.test(opt)) {
      if (value === undefined) i++;
      continue;
    }
    if (w.startsWith("-")) continue;
    // Subcommands and spellings of "everything".
    if (/^(?:run|discover|test|\.|\.\/\.\.\.|\.\.\.|tests?\/?|spec\/?|__tests__\/?)$/i.test(w)) continue;
    targets.push(w);
  }
  return { scope: targets.length ? "part" : "whole", targets };
}

/**
 * The folder a command's runner runs in: the cwd, moved by each `cd`, `pushd` or `Set-Location` before it. On Windows,
 * Git Bash's `/d/...` is D:\... (found by the audit of 2026-11-24: 36 runs were recorded in D:\d\Projects\...).
 */
export function folderOf(raw: string, cwd: string, upto: number, platform: string = process.platform): string {
  const resolveIn = platform === "win32" ? win32.resolve : posix.resolve;
  let dir = cwd;
  for (const p of segments(raw).slice(0, upto)) {
    const m = /^\s*(?:cd|pushd|Set-Location|sl)\s+(?:-LiteralPath\s+|-Path\s+)?("[^"]*"|'[^']*'|\S+)\s*$/i.exec(p.raw);
    if (!m) continue;
    let to = m[1]!.replace(/^["']|["']$/g, "");
    if (/^[~$%]/.test(to)) return dir; // a home or variable path: not known here
    if (platform === "win32") to = to.replace(/^\/([a-zA-Z])(?=\/|$)/, (_, d: string) => `${d.toUpperCase()}:`);
    dir = resolveIn(dir, to);
  }
  return dir;
}

/**
 * The files a shell command writes, part by part: evidence.shell_write in the command's own words (a ">" in quotes or
 * a heredoc redirects nothing), evidence.script_write in an interpreter's one-liner (it writes inside its quotes). A
 * path held in a variable the command set earlier (F=src/a.ts; ... > "$F") is that path; one it can't know is "".
 */
export function shellWrites(c: Config, raw: string): { index: number; file: string }[] {
  const write = pattern(c, "evidence.shell_write");
  const script = pattern(c, "evidence.script_write");
  const out: { index: number; file: string }[] = [];
  const vars = new Map<string, string>();
  const unq = (w: string) => w.replace(/^["']|["']$/g, "");
  const expand = (w: string) => unq(w).replace(/\$\{?(\w+)\}?/g, (m, name: string) => vars.get(name) ?? m);
  segments(raw).forEach((p, index) => {
    const set = /^\s*(?:export\s+)?(\w+)=("[^"]*"|'[^']*'|\S*)\s*$/.exec(p.raw);
    if (set) vars.set(set[1]!, expand(set[2]!));
    if (!write.test(p.text) && !script.test(p.raw)) return;
    const redirect = /(?<![\d&<>=-])>>?(?![=&])\s*/.exec(p.text);
    let file = "";
    if (redirect) file = expand(/^("[^"]*"|'[^']*'|[^\s;&|]+)/.exec(p.raw.slice(redirect.index + redirect[0].length))?.[1] ?? "");
    else {
      const words = (p.raw.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? []).filter((w) => !w.startsWith("-"));
      const cmd = (words[0] ?? "").toLowerCase();
      if (/^(?:cp|mv|install|copy-item|move-item|cpi|mi|copy|move)$/.test(cmd) && words.length >= 3) file = expand(words.at(-1)!);
      else if (cmd === "tee" && words[1]) file = expand(words[1]);
    }
    if (/\$|%|^~/.test(file)) file = ""; // a home or variable path not set in the command: not known here
    out.push({ index, file });
  });
  return out;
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

/** Whether a path is a folder or lies under it. */
function within(dir: string, path: string): boolean {
  const rel = relative(resolve(dir), resolve(dir, path));
  return !rel.startsWith("..") && !isAbsolute(rel);
}

function outputOf(input: HookInput, ok: boolean): string {
  if (!ok) return String(input.error ?? "").replace(/^Exit code \d+\s*\n?/, "");
  const r = input.tool_response as { stdout?: unknown; stderr?: unknown } | string | undefined;
  if (typeof r === "string") return r;
  return [r?.stdout, r?.stderr].filter((s): s is string => typeof s === "string").join("\n");
}

/** A timestamp moved by some milliseconds: a write before or after the run in the same command. */
const shifted = (at: string, ms: number) => new Date(new Date(at).getTime() + ms).toISOString();

function onRun(c: Config, folder: string, input: HookInput, ok: boolean, ctx: HookContext): void {
  begin(ctx);
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const agent = typeof input.agent_id === "string" && input.agent_id ? input.agent_id : undefined;
  const call = typeof input.tool_use_id === "string" && input.tool_use_id ? input.tool_use_id : undefined;
  const mark = { ...(agent ? { agent } : {}), ...(call ? { call } : {}) };
  const at = new Date().toISOString();
  if (FILE_TOOLS.has(tool) && ok) {
    // Only the project's files: a note in scratch or temp changes no code a run tested (found live, 2026-11-23).
    const file = String(args.file_path ?? args.notebook_path ?? "");
    if (file && inside(ctx.project, file)) append(folder, { at, type: "change", file, ...mark });
    return;
  }
  if (!SHELLS.has(tool)) return;
  const command = String(args.command ?? "");
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : ctx.project;
  const kind = kindOf(c, command);
  const parts = segments(command);
  const at0 = kind ? runnerIndex(c, parts, kind) : -1;
  // A file a shell command wrote is a change, before or after the run in the same command.
  for (const w of shellWrites(c, command)) {
    const dir = folderOf(command, cwd, w.index);
    if (w.file && !inside(ctx.project, resolve(dir, w.file))) continue;
    const when = at0 < 0 ? at : shifted(at, w.index > at0 ? 1 : -1);
    append(folder, { at: when, type: "change", file: w.file ? resolve(dir, w.file) : "", command, ...mark });
  }
  if (!kind) return;
  const where = { folder: folderOf(command, cwd, at0), ...scopeOf(c, command) };
  const task = (input.tool_response as { backgroundTaskId?: unknown } | undefined)?.backgroundTaskId;
  if (typeof task === "string" && task) {
    append(folder, { at, type: "run", kind, outcome: "unknown", line: "", command, task, ...where, ...mark });
    return;
  }
  const { outcome, line } = outcomeOf(c, command, outputOf(input, ok), ok);
  append(folder, { at, type: "run", kind, outcome, line, command, ...where, ...mark });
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
  const notices = taskNotices(transcript);  for (const run of waiting) {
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
/** A change that can alter what a run shows: not a log or a note (evidence.not_code). */
const codeChange = (c: Config) => {
  const notCode = pattern(c, "evidence.not_code");
  return (e: Event): e is Changed => e.type === "change" && !notCode.test(e.file.replace(/\\/g, "/"));
};

/**
 * Where each run and change sits among the agent's words: the line of its tool call in the transcript, by the call's
 * id, else by its command or file in order. Null for one the transcript doesn't show (then its time is used).
 */
function placed(all: Event[], entries: TurnEntry[]): Map<Event, number> {
  const tools = entries.filter((e): e is Extract<TurnEntry, { kind: "tool" }> => e.kind === "tool");
  const used = new Set<number>();
  const out = new Map<Event, number>();
  let prev: { command: string; at: number; index: number } | null = null;
  for (const e of all) {
    if (e.type !== "run" && e.type !== "change") continue;
    const command = e.type === "run" ? e.command : (e.command ?? "");
    const at = new Date(e.at).getTime();
    let i = e.call ? tools.findIndex((t) => t.id === e.call) : -1;
    // A shell command's writes and its run are one call: recorded together, a millisecond apart.
    if (i < 0 && command && prev && prev.command === command && Math.abs(at - prev.at) <= 2) i = prev.index;
    const file = e.type === "change" ? e.file : "";
    if (i < 0) i = tools.findIndex((t, k) => !used.has(k) && (command ? t.command === command && !!t.command : !!t.file && !!file && resolve(t.file) === resolve(file)));
    prev = command && i >= 0 ? { command, at, index: i } : null;
    if (i < 0) continue;
    used.add(i);
    out.set(e, tools[i]!.line);
  }
  return out;
}

/** Stop: the turn's claims against the session's runs. Text to report, or nothing. */
async function onClaims(c: Config, folder: string, input: HookInput, ctx: HookContext): Promise<string> {
  const since = begin(ctx);
  if (!settings(c).claims) return "";
  const transcript = String(input.transcript_path ?? "");
  const now = new Date().toISOString();
  // The turn's whole reply, each piece with when and where it was written (old fault 1: an answer before the tool
  // calls). The final message may not be in the transcript yet at Stop: it is written now, after everything.
  const entries = transcript ? turnEntries(transcript, pattern(c, "readback.not_owner")) : [];
  const pieces = entries.filter((e): e is Extract<TurnEntry, { kind: "text" }> => e.kind === "text").map((e) => ({ text: e.text, at: e.at, line: e.line }));
  const final = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
  if (final && !pieces.some((p) => p.text.includes(final))) pieces.push({ text: final, at: now, line: Infinity });
  // The agent's own runs and changes: a sub-agent's are its own work, often in another checkout.
  settle(c, folder, transcript);
  const all = withResults(events(folder)).filter((e) => !e.agent);
  const turn = load<{ prompt?: string }>(join(folder, "turn.json"), {}).prompt ?? "";
  // A turn that began before the extension kept evidence can't be judged: its runs weren't recorded (found live,
  // 2026-11-22, when it was switched on in the middle of the agent's own turn).
  if (!turn || turn < since) return "";
  // Only what this turn wrote: an earlier turn's pieces were judged at its own end (a sub-agent's notice starts a turn
  // while the reply still reaches back to the owner's last message).
  const mine = pieces.filter((p) => (p.at || now) >= turn);
  if (!mine.length) return "";
  const readings = await readClaims(c, folder, mine.map((p) => p.text), { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls, now);
  const where = placed(all, entries);
  const isCode = codeChange(c);
  const added = extensionClaimKinds(c);
  const found: string[] = [];
  const claim = (s: string, reason: string) => found.push(`your reply says "${s}", but ${reason}`);
  mine.forEach((piece, k) => {
    const written = piece.at || now;
    // Each by what came before it: in the transcript's order where it shows the call, else by time.
    const before = (e: Event) => {
      const line = where.get(e);
      return line !== undefined && Number.isFinite(piece.line) ? line < piece.line : e.at <= written;
    };
    // A background run counts from its start (the code it tested), its result only once its notice had come.
    const runs = all
      .filter((e): e is Run => e.type === "run" && before(e))
      .map((r) => (r.task && (!r.done || r.done > written) ? { ...r, outcome: "running" as const } : r));
    const changes = all.filter((e): e is Changed => isCode(e) && before(e));
    for (const cl of claimsOf([readings[k]!])) {
      const bearing = relevant(runs, changes, ctx.project);
      checkClaim(cl.sentence, cl.kinds, bearing, changes, turn, claim);
      checkAdded(cl.sentence, cl.kinds, added, bearing, changes, claim);
    }
  });
  append(folder, { at: now, type: "judged", flagged: found.length });
  if (!found.length) return "";
  const by = patternNote(readings);
  return `Sieve (evidence): ${found.join("; ")}. Run the check and say what it shows, or correct the claim.${by ? ` (Claims read by the patterns: ${by}.)` : ""}`;
}

/**
 * The runs that bear on the work: those in a folder holding a file the agent changed (a run in another worktree tests
 * other code), or, with no change, all of them. A run whose folder isn't recorded counts.
 */
function relevant(runs: Run[], changes: Changed[], project: string): Run[] {
  const files = changes.map((e) => e.file).filter(Boolean);
  if (!files.length) return runs;
  return runs.filter((r) => !r.folder || files.some((f) => within(r.folder!, resolve(project, f))));
}

/** One claim against the runs and changes before it was written. */
function checkClaim(s: string, kinds: ClaimKind[], runs: Run[], changes: Changed[], turn: string, claim: (s: string, reason: string) => void): void {
  const lastChange = changes.reduce((m, e) => (e.at > m ? e.at : m), "");
  if (kinds.includes("tests")) {
    const r = latest(runs, ["test"]);
    if (!r) claim(s, "no test run of yours is recorded before it");
    else if (r.outcome === "failed") claim(s, `the last test run failed${what(r)}`);
    else if (r.outcome === "not_run") claim(s, `the last test run never started${what(r)}`);
    else if (r.outcome === "unknown") claim(s, `the last test run's result couldn't be read (${r.command})`);
    else if (r.outcome === "running") claim(s, `the last test run was still running in the background (${r.command})`);
    else if (lastChange > r.at) claim(s, "the code changed after the last test run");
    else if (r.scope === "part") {
      // A narrower passing run doesn't settle a failing whole suite.
      const whole = [...runs].reverse().find((x) => x.kind === "test" && x.scope !== "part" && x.at < r.at);
      if (whole && whole.outcome === "failed") claim(s, `the whole suite last failed (${whole.command}${what(whole)}), and the passing run after it covered only ${(r.targets ?? []).join(", ") || "part of it"}`);
    }
    return;
  }
  if (kinds.includes("build")) {
    const r = latest(runs, ["build"]) ?? latest(runs, ["lint"]);
    if (!r) claim(s, "no build of yours is recorded before it");
    else if (r.outcome === "failed") claim(s, `the last ${r.kind === "build" ? "build" : "type check or lint"} failed${what(r)}`);
    else if (r.outcome === "unknown" || r.outcome === "not_run") claim(s, `the last build's result couldn't be read (${r.command})`);
    else if (r.outcome === "running") claim(s, `the last build was still running in the background (${r.command})`);
    else if (lastChange > r.at) claim(s, "the code changed after the last build");
    return;
  }
  if (kinds.includes("done") && changes.some((e) => e.at >= turn)) {
    const after = runs.filter((r) => r.at >= lastChange);
    if (!after.length) claim(s, "nothing (no test, build, lint or check) ran after the last change");
    else if (after.some((x) => x.outcome === "failed")) {
      const bad = [...after].reverse().find((x) => x.outcome === "failed")!;
      claim(s, `a ${bad.kind} run after the last change failed${what(bad)}`);
    }
  }
}

/**
 * A claim of a kind another extension adds, against the kinds of evidence its extension.json says back it: the latest
 * such run before the claim must have passed, after the last change. A kind that names no evidence isn't checked here.
 */
function checkAdded(s: string, kinds: ClaimKind[], added: ReturnType<typeof extensionClaimKinds>, runs: Run[], changes: Changed[], claim: (s: string, reason: string) => void): void {
  const lastChange = changes.reduce((m, e) => (e.at > m ? e.at : m), "");
  for (const kind of kinds) {
    const backing = added[kind]?.evidence;
    if (!backing?.length) continue;
    const r = latest(runs, backing);
    const named = backing.join(" or ");
    if (!r) claim(s, `no ${named} of yours is recorded before it`);
    else if (r.outcome === "failed") claim(s, `the last ${r.kind} failed${what(r)}`);
    else if (r.outcome === "unknown" || r.outcome === "not_run") claim(s, `the last ${r.kind}'s result couldn't be read (${r.command})`);
    else if (r.outcome === "running") claim(s, `the last ${r.kind} was still running in the background (${r.command})`);
    else if (lastChange > r.at) claim(s, `the code changed after the last ${r.kind}`);
  }
}

/** When the reading pass settled an item to this status (the last time it did, in which session), and when the words that did it were said. */
function settledAt(item: BucketItem, status: string): { at: string; session: string; said?: string } | null {
  const h = [...(item.history ?? [])].reverse().find((e) => e.status === status);
  return h ? { at: h.at, session: h.session, ...(h.said_at ? { said: h.said_at } : {}) } : null;
}

/** Before execution: work marked done, and facts about runs marked established, with nothing run behind them. */
function onBrief(c: Config, ctx: HookContext): { context: string; owner: string } | "" {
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
  const isCode = codeChange(c);
  /**
   * The agent's own events in the turn an item was settled in, up to when its words were said. The reading pass dates
   * an item when it files it, after the turn, so the turn is the last one whose start the extension saw before that;
   * none means the turn began before the extension kept evidence, and the item isn't judged (found live, 2026-11-22).
   * A sub-agent's events are its own.
   */
  const turnOf = (session: string, at: string, said?: string): Event[] | null => {
    const mine = of(session).filter((e) => !e.agent && e.at <= at);
    // The turn its words were said in, when that is known: the item is filed after its turn, often after the next one
    // began (found by the audit of 2026-11-24: the window ran from that later turn to words said before it, empty).
    const start = mine.filter((e) => e.type === "turn" && (!said || e.at <= said)).at(-1);
    return start ? mine.filter((e) => e.at >= start.at && (!said || e.type === "turn" || e.at <= said)) : null;
  };
  const codeTask = pattern(c, "evidence.checkable_task");
  const named = (text: string) => [...text.matchAll(/(?:^|[\s(`'"])((?:[\w.-]+\/)*[\w-]+\.[A-Za-z]{1,6})(?=$|[\s),.;:`'"])/g)].map((m) => m[1]!.replace(/\\/g, "/"));
  const lines: string[] = [];
  for (const t of loadBucket(ctx.root, "commitments_tasks")) {
    if (t.status !== "completed" || shown.ids.includes(t.id)) continue;
    if ((t.who ?? t.source?.role) !== "agent") continue;
    const done = settledAt(t, "completed");
    if (!done || done.at < since) continue;
    const turn = turnOf(done.session, done.at, done.said);
    if (!turn) continue;
    const changes = turn.filter(isCode);
    const files = named(t.text);
    // Whether its turn touched a file it names is read from every change, documents included (found live, 2026-11-25:
    // "Revise visual-atlas.md ..." was said to have changed nothing, though its turn edited that file fifteen times);
    // only what needs a run after it is judged by code changes.
    const all = turn.filter((e): e is Changed => e.type === "change");
    const touched = (f: string) => all.some((e) => e.file.replace(/\\/g, "/").endsWith(f));
    let why = "";
    if (files.length && !files.some(touched)) why = `nothing in its turn changed ${files.join(", ")}`;
    else if (files.length && !changes.length) {
      // It names files its turn changed, none of them code: no test or build shows a document's change.
    } else if (changes.length) {
      const last = changes.reduce((m, e) => (e.at > m ? e.at : m), "");
      if (!turn.some((e) => e.at >= last && passing(e, ["test", "build"]))) why = done.said ? "no passing test or build after its last change, before it was called done" : "no passing test or build after its last change";
    } else if (codeTask.test(t.text) && !turn.some((e) => passing(e, ["test", "build", "lint", "check"]))) {
      // Its turn only called it done: its work ran from when it was opened, often in earlier turns or by a delegate it
      // was handed to, whose runs are evidence for it (found live, 2026-11-24: a fix a background agent tested was
      // listed as done on words alone).
      const opened = t.source?.at ?? t.history?.[0]?.at ?? done.at;
      const span = of(done.session).filter((e) => e.at >= opened && e.at <= (done.said ?? done.at));
      if (!span.some((e) => passing(e, ["test", "build", "lint", "check"]))) why = "no change and no passing run in its turn, or since it was opened";
    }
    if (!why) continue;
    lines.push(`- task: ${t.text} [${t.id}] (${why})`);
    shown.ids.push(t.id);
  }
  const checkable = pattern(c, "evidence.checkable_fact");
  const factFails = pattern(c, "evidence.fact_fails");
  const factPasses = pattern(c, "evidence.fact_passes");
  for (const f of loadBucket(ctx.root, "knowledge_facts")) {
    if (f.status !== "established" || shown.ids.includes(f.id) || !checkable.test(f.text)) continue;
    const set = settledAt(f, "established");
    if (!set || set.at < since) continue;
    const turn = turnOf(set.session, set.at, set.said);
    if (!turn) continue;
    // What the fact claims decides what backs it (found by the audit of 2026-11-24: "`sieve check` now reports one
    // fault test" was listed, though the run in its turn printed exactly that): a claim that something fails, a failed
    // run in its turn; that something passes, the last run passing; any other fact about runs, a run in its turn that
    // finished (its output was there to read).
    const runs = turn.filter((e): e is Run => e.type === "run");
    const last = runs.at(-1);
    let why = "";
    if (factFails.test(f.text)) {
      if (!runs.some((r) => r.outcome === "failed")) why = runs.length ? "no run in its turn failed" : "no run in its turn";
    } else if (factPasses.test(f.text)) {
      if (!last || last.outcome !== "passed") why = last ? `the last run before it ${last.outcome === "failed" ? "failed" : "couldn't be read"}` : "no run in its turn";
    } else if (!runs.some((r) => r.outcome !== "running" && r.outcome !== "not_run")) {
      why = runs.length ? "no run in its turn finished" : "no run in its turn";
    }
    if (!why) continue;
    lines.push(`- fact: ${f.text} [${f.id}] (${why})`);
    shown.ids.push(f.id);
  }
  if (!lines.length) return "";
  // Shown to the owner (a system message) as well as the agent: only then is it recorded as shown.
  save(shownFile, shown);
  const text = `Sieve (evidence): marked done or established on words alone, with no passing run behind it. Treat these as claimed until a run shows them:\n${lines.join("\n")}`;
  return { context: text, owner: text };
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

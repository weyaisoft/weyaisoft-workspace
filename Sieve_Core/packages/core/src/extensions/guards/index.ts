/**
 * Extension guards (owner, 2026-11-22; docs/design/core-config.md, "4. Extending it"). Before a tool call it stops what
 * the hard rules in CLAUDE.md forbid, each check switched by settings.guards (all on while the extension is on):
 *
 *   force_push       git push --force, -f, --force-with-lease, --mirror or a +refspec (also held in a variable the
 *                    command sets), in Bash and PowerShell; branch protection or a ruleset changed through gh api
 *   history_rewrite  filter-branch, filter-repo, BFG, reflog expire or delete, update-ref -d on a branch (rebase, amend
 *                    and reset --hard pass: rules.json, guards_history_rewrite, says why; so do a rewrite tool's
 *                    --help, --version, and filter-repo's --dry-run and --analyze, which rewrite nothing)
 *   outside_writes   the file tools writing outside the project's repository (its top and every worktree of it), temp,
 *                    Claude Code's memory and plans, and the paths settings.guards.allowed_paths lists; shell commands
 *                    as a best effort
 *   delegates        an Agent or delegate_task call while settings.guards.delegate_limit (the owner's three) are running
 *   detached         nohup, setsid, disown, a trailing &, start /b, Start-Process without -Wait, in commands and in the
 *                    code a brief asks for (not code its words forbid: "Never use `nohup ... &`")
 *   foreground       an Agent call with run_in_background false, or a delegate_task with mode "wait", while another
 *                    sub-agent or delegate runs, or whose brief describes long work (owner, 2026-11-23, c-05b5104c)
 *
 * The patterns are in its rules.json, each with its examples (`sieve test`); its rules carry no core `checks`, so the
 * core's rule check doesn't run them a second time. A stopped call is recorded in the session's guards.json by its tool
 * and a hash of its input; once the owner confirms a read-back naming it, later than the stop, or naming the exact
 * command in its code (before the stop too), that same call goes through once (the read-back's own state,
 * readback.json, says when and what was confirmed). A call let through that fails gives the yes back for the same call.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pattern, type Config } from "../../config.js";
import type { Metric, RunningAgent } from "../../extensions.js";
import type { HookContext, HookInput, Part } from "../../hook.js";
import { confirmedBefore, isOpen, lastReadback, type Confirmed, type ReadbackState } from "../../parts/readback.js";
import { load, save } from "../../state.js";

export interface GuardSettings {
  force_push: boolean;
  history_rewrite: boolean;
  outside_writes: boolean;
  allowed_paths: string[];
  delegates: boolean;
  delegate_limit: number;
  detached: boolean;
  foreground: boolean;
}

/** A sub-agent or delegate the guard let through, until it is known to have ended. */
export interface Flight {
  id: string;
  tool: string;
  what: string;
  at: string;
  /** The brief it was given (Agent's prompt, delegate_task's task): the on-stop check reads it ("stopcheck.delegated"). */
  brief?: string;
  /** Its call returned and it goes on in the background (with its task id, when the result names one). */
  async?: boolean;
  task?: string;
}

interface Stopped {
  id: string;
  tool: string;
  rule: string;
  at: string;
  /** How many times this same call was stopped (for the extension's numbers); 1 when absent. */
  times?: number;
  /** When the owner's confirmed read-back let it through, and that confirmation's time. */
  used?: string;
  confirmed?: string;
  /** How many times a call the owner's yes let through failed, giving the yes back (after()). */
  failed?: number;
}

interface GuardState {
  stopped: Stopped[];
  running: Flight[];
}

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELLS = new Set(["Bash", "PowerShell"]);
const WIN = process.platform === "win32";
const stateFile = (folder: string) => join(folder, "guards.json");
const loadState = (folder: string): GuardState => ({ stopped: [], running: [], ...load<Partial<GuardState>>(stateFile(folder), {}) });

function settings(config: Config): GuardSettings {
  const own = (config.settings as unknown as { guards?: Partial<GuardSettings> }).guards ?? {};
  return { force_push: true, history_rewrite: true, outside_writes: true, allowed_paths: [], delegates: true, delegate_limit: 3, detached: true, foreground: true, ...own };
}

/** A check is on when its switch is and a layer hasn't switched its rule off. */
function enabled(config: Config, s: GuardSettings, check: keyof GuardSettings, rule: string): boolean {
  return s[check] !== false && config.rules.rules.find((r) => r.id === rule)?.enabled !== false;
}

// ------------------------------------------------------------------------------------------- reading commands

/** Heredoc bodies and PowerShell here-strings taken out: they are text a command reads, not commands. */
function stripHeredocs(command: string): string {
  return command
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1[^\n]*\n(?:[\s\S]*?\n)?[ \t]*\2(?=[ \t]*(?:$|\n|\)))/g, "<<$2")
    .replace(/@'[\s\S]*?\n'@|@"[\s\S]*?\n"@/g, "''");
}

/**
 * The command as the patterns read it: heredocs out, and quoted text blanked ("" or '') when it holds a space or
 * ; & | < >, so a commit message or a URL can't match; quoted text without them ('+main', "D:\x") is kept unquoted.
 */
export function normalize(command: string): string {
  return stripHeredocs(command).replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => {
    const inner = q.slice(1, -1);
    return !inner || /[\s;&|<>]/.test(inner) ? q[0]!.repeat(2) : inner;
  });
}

type Word = { text: string; quoted: boolean; op?: boolean };

/**
 * Segments (split on unquoted ; | & and new lines) of words, quotes kept whole, redirection operators as words of their
 * own. A subshell's or command substitution's ( ) and backticks end a segment too, and each stands as a segment of its
 * own ("(" or ")"), so a cd inside one moves the folder only until it closes. Found live, 2026-11-24: in
 * `(cd D:/x && ls 2>/dev/null)` the target was read as "/dev/null)" and resolved to D:\dev\null), a write outside.
 */
function segments(command: string): Word[][] {
  const out: Word[][] = [];
  let words: Word[] = [];
  let word = "";
  let quoted = false;
  let inWord = false;
  let quote: string | null = null;
  let tick = false;
  const endWord = () => {
    if (inWord) words.push({ text: word, quoted });
    word = "";
    quoted = false;
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      quoted = true;
      inWord = true;
    } else if (c === ">") {
      // the operator takes a word made only of a stream number, & or * just before it (2>, &>, *>)
      let op = "";
      if (inWord && !quoted && /^(?:\d|&|\*)?$/.test(word)) {
        op = word;
        word = "";
        inWord = false;
      } else endWord();
      op += ">";
      if (command[i + 1] === ">") op += command[++i];
      if (command[i + 1] === "&") op += command[++i];
      words.push({ text: op, quoted: false, op: true });
    } else if (c === "(" || c === ")" || c === "`") {
      endSegment();
      const opens = c === "(" || (c === "`" && !tick);
      if (c === "`") tick = !tick;
      out.push([{ text: opens ? "(" : ")", quoted: false, op: true }]);
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] !== ">")) {
      endSegment();
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  endSegment();
  return out;
}

// Flags whose value is not a path: PowerShell's (and its common parameters') and install's.
const VALUE_FLAGS =
  /^-(?:Value|InputObject|Encoding|ItemType|Filter|Include|Exclude|Stream|Name|NewName|Credential|Depth|ErrorAction|WarningAction|InformationAction|ErrorVariable|WarningVariable|InformationVariable|OutVariable|OutBuffer|PipelineVariable|ProgressAction|m|mode|o|g)$/i;
const CD = /^(?:cd|chdir|Set-Location|sl|pushd|Push-Location)$/i;
const DEST_FLAGS = /^(?:-Destination|-t|--target-directory|-Path|-LiteralPath|-FilePath|-DestinationPath)$/i;
const OUTPUT_FLAGS: Record<string, RegExp> = {
  curl: /^(?:-o|--output)$/,
  wget: /^(?:-O|--output-document|-P|--directory-prefix)$/,
};
const PS_OUTPUT = /^-OutFile$/i;

/**
 * The paths a shell command writes, moves or deletes (best effort: redirections and the writing commands), each with
 * the folder it is taken from: `cwd`, moved by each cd, Set-Location or pushd in order (git -C moves only git).
 */
export function shellTargets(config: Config, command: string, cwd: string, home: string): { path: string; base: string }[] {
  const writing = pattern(config, "guards.writing_command");
  const copying = pattern(config, "guards.copy_command");
  const download = pattern(config, "guards.download_command");
  const found: { path: string; base: string }[] = [];
  let base = cwd;
  const outer: string[] = [];
  for (const all of segments(stripHeredocs(command))) {
    if (all.length === 1 && all[0]!.op && (all[0]!.text === "(" || all[0]!.text === ")")) {
      if (all[0]!.text === "(") outer.push(base);
      else base = outer.pop() ?? base;
      continue;
    }
    const targets: string[] = [];
    const words: Word[] = [];
    for (let i = 0; i < all.length; i++) {
      const w = all[i] as Word;
      if (!w.op) {
        words.push(w);
        continue;
      }
      const next = all[i + 1];
      i++; // the operator's target (or, after >&, a stream number) is not an argument
      if (next && !w.text.endsWith("&")) targets.push(next.text);
    }
    let k = 0;
    while (k < words.length && ((!words[k]!.quoted && /^[A-Za-z_]\w*=/.test(words[k]!.text)) || ["sudo", "&", "."].includes(words[k]!.text))) k++;
    const program = basename((words[k]?.text ?? "").replace(/\\/g, "/")).replace(/\.exe$/i, "");
    const args = words.slice(k + 1);
    const add = () => found.push(...targets.map((path) => ({ path, base })));
    if (CD.test(program)) {
      add();
      // its folder: the value of -Path or -LiteralPath, else its first plain argument; cd alone goes home
      let to: string | undefined;
      for (let i = 0; i < args.length && to === undefined; i++) {
        const a = args[i] as Word;
        if (!a.quoted && /^-(?:Literal)?Path$/i.test(a.text)) to = args[i + 1]?.text;
        else if (a.quoted || !a.text.startsWith("-") || a.text === "-") to = a.text;
      }
      base = to === undefined ? home : to === "-" ? base : (fullPath(to, base, home) ?? base);
      continue;
    }
    if (!program || !writing.test(program)) {
      add();
      continue;
    }
    if (download.test(program)) {
      const flag = OUTPUT_FLAGS[program.toLowerCase()] ?? PS_OUTPUT;
      for (let i = 0; i < args.length; i++) if (!args[i]!.quoted && flag.test(args[i]!.text) && args[i + 1]) targets.push(args[++i]!.text);
      add();
      continue;
    }
    const plain: string[] = [];
    const named: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i] as Word;
      if (a.quoted || !a.text.startsWith("-") || a.text === "-") {
        plain.push(a.text);
        continue;
      }
      const [flag, value] = a.text.split(/=(.*)/s) as [string, string | undefined];
      if (DEST_FLAGS.test(flag)) {
        const to = value ?? args[++i]?.text;
        if (to) named.push(to);
      } else if (VALUE_FLAGS.test(flag) && value === undefined) i++;
    }
    if (copying.test(program)) targets.push(...(named.length ? named : plain.slice(-1)));
    else targets.push(...named, ...plain);
    add();
  }
  return found;
}

// ------------------------------------------------------------------------------------------- paths

/** A target as a full path, or null when it is a stream, a device, or a variable Sieve can't resolve. */
function fullPath(target: string, base: string, home: string): string | null {
  let t = target.trim();
  if (!t || /^(?:\/dev\/(?:null|stdout|stderr|tty)|nul|\$null|con|&\d)$/i.test(t)) return null;
  const temp = tmpdir();
  t = t
    .replace(/^~(?=$|[\\/])/, home)
    .replace(/^\$\{?HOME\}?(?=$|[\\/])/, home)
    .replace(/^\$env:(?:USERPROFILE|HOME)(?=$|[\\/])/i, home)
    .replace(/^%USERPROFILE%/i, home)
    .replace(/^\$env:(?:TEMP|TMP)(?=$|[\\/])/i, temp)
    .replace(/^\$\{?TMPDIR\}?(?=$|[\\/])/, temp)
    .replace(/^%(?:TEMP|TMP)%/i, temp);
  if (/^[$%]/.test(t)) return null;
  if (WIN) {
    // Git Bash's /c/... is drive C:, and its /tmp is the user's temp folder
    t = t.replace(/^\/([a-z])(?=\/|$)/i, (_, d: string) => `${d.toUpperCase()}:`);
    if (/^\/tmp(?=\/|$)/.test(t)) t = temp + t.slice(4);
  }
  return resolve(base, t);
}

const norm = (p: string) => (WIN ? resolve(p).toLowerCase() : resolve(p));

function within(path: string, root: string): boolean {
  const rel = relative(norm(root), norm(path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Where writes may go: the project, the temp folder, Claude Code's plans, the paths a layer lists (memory: allowed()). */
export function allowedRoots(config: Config, project: string, home: string): string[] {
  const temp = [tmpdir(), process.env.TEMP, process.env.TMP, process.env.TMPDIR].filter((p): p is string => Boolean(p));
  const listed = settings(config).allowed_paths.map((p) => fullPath(p, project, home)).filter((p): p is string => Boolean(p));
  return [project, ...temp, join(home, ".claude", "plans"), ...listed];
}

/**
 * The repository the project is in: its top (a session started in a subfolder may write elsewhere in it; the
 * reference's S24) and every worktree of it (a `git worktree add` checkout of the same repository is not outside it;
 * S22). Asked of git only when a path falls outside the other allowed folders. None outside a git repository.
 */
export function repositoryRoots(project: string): string[] {
  const git = (...args: string[]) => execFileSync("git", ["-C", project, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  try {
    const top = git("rev-parse", "--show-toplevel").trim();
    const trees = git("worktree", "list", "--porcelain")
      .split("\n")
      .filter((l) => l.startsWith("worktree "))
      .map((l) => l.slice("worktree ".length).trim());
    return [top, ...trees].filter(Boolean).map((p) => resolve(p));
  } catch {
    return [];
  }
}

function allowed(path: string, roots: string[], home: string, more?: () => string[]): boolean {
  if (allowedPlain(path, roots, home)) return true;
  return !!more && more().some((r) => within(path, r));
}

function allowedPlain(path: string, roots: string[], home: string): boolean {
  if (roots.some((r) => within(path, r))) return true;
  // Claude Code's memory: ~/.claude/projects/<project>/memory/...
  const projects = join(home, ".claude", "projects");
  if (!within(path, projects)) return false;
  const parts = relative(norm(projects), norm(path)).split(sep);
  return parts.length >= 3 && parts[1] === "memory";
}

// ------------------------------------------------------------------------------------------- sub-agents and delegates

/** What a tool result says about the launch: ended, or going on in the background with its task id. */
function outcome(config: Config, tool: string, content: unknown, extra?: unknown, error = false): { ended: boolean; task?: string } {
  if (error) return { ended: true };
  const text = JSON.stringify(content ?? "") + JSON.stringify(extra ?? "");
  if (tool === "mcp__t3-code__delegate_task") {
    const task = /taskId\\*"\s*:\s*\\*"([^"\\]+)/.exec(text)?.[1];
    const status = /\\*"status\\*"\s*:\s*\\*"([^"\\]+)/.exec(text)?.[1];
    // T3 answers a background delegate with status "running"; one it waited for ends with its own status
    return task && (!status || pattern(config, "guards.still_running").test(status)) ? { ended: false, task } : { ended: true };
  }
  const async = /isAsync\\*"?\s*:\s*true|async_launched|Async agent launched/.test(text);
  return async ? { ended: false, task: /agentId\\*"?\s*[:=]\s*\\*"?([\w-]+)/.exec(text)?.[1] } : { ended: true };
}

/** The texts of a transcript entry that can carry a notice from Claude Code or T3 (never a tool's output or the agent's words). */
function notices(entry: Record<string, unknown>): string[] {
  if (entry.type === "queue-operation") return typeof entry.content === "string" ? [entry.content] : [];
  const attachment = entry.attachment as { type?: string; prompt?: unknown } | undefined;
  if (entry.type === "attachment") return attachment?.type === "queued_command" && typeof attachment.prompt === "string" ? [attachment.prompt] : [];
  if (entry.type !== "user") return [];
  const content = (entry.message as { content?: unknown } | undefined)?.content;
  if (typeof content === "string") return [content];
  if (!Array.isArray(content) || content.some((c) => (c as { type?: string })?.type === "tool_result")) return [];
  return content.map((c) => (c as { text?: unknown })?.text).filter((t): t is string => typeof t === "string");
}

interface View {
  launches: Map<string, Flight>;
  results: Map<string, { ended: boolean; task?: string }>;
  endedTasks: Set<string>;
  endedIds: Set<string>;
}

/**
 * A file's lines, read a chunk at a time: a session's transcript can be larger than Node can hold as one string (one
 * here was over 512 MB, 2026-11-22: readFileSync failed with ERR_STRING_TOO_LONG). An unreadable file has none.
 */
function* lines(path: string): Generator<string> {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return;
  }
  const decoder = new StringDecoder("utf8");
  const buffer = Buffer.alloc(1 << 20);
  let rest = "";
  try {
    for (let n = readSync(fd, buffer, 0, buffer.length, null); n > 0; n = readSync(fd, buffer, 0, buffer.length, null)) {
      const parts = (rest + decoder.write(buffer.subarray(0, n))).split("\n");
      rest = parts.pop() ?? "";
      yield* parts;
    }
    rest += decoder.end();
    if (rest) yield rest;
  } finally {
    closeSync(fd);
  }
}

/** The transcripts read for launches, their results and notices; `watch` adds the calls the guard let through. */
function readTranscripts(config: Config, paths: string[], watch: Flight[] = []): View {
  const view: View = { launches: new Map(), results: new Map(), endedTasks: new Set(), endedIds: new Set() };
  const watched = new Map(watch.map((f) => [f.id, f]));
  const tool = pattern(config, "guards.delegate_tool");
  const still = pattern(config, "guards.still_running");
  const note = new RegExp(pattern(config, "guards.task_notification").source, "g");
  const done = new RegExp(pattern(config, "guards.delegate_done").source, "g");
  for (const path of paths) {
    for (const line of lines(path)) {
      if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes("<task-notification>") && !line.includes("Delegated task ")) continue;
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const content = (entry.message as { content?: unknown } | undefined)?.content;
      if (entry.type === "assistant" && Array.isArray(content)) {
        for (const c of content as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
          if (c?.type !== "tool_use" || !c.id || !c.name) continue;
          if (tool.test(c.name)) view.launches.set(c.id, { id: c.id, tool: c.name, what: describe(c.input), brief: briefOf(c.input), at: String(entry.timestamp ?? "") });
          else if (/task_cancel$/.test(c.name) && typeof c.input?.taskId === "string") view.endedTasks.add(c.input.taskId);
        }
      }
      if (entry.type === "user" && Array.isArray(content)) {
        for (const c of content as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]) {
          const launch = c?.type === "tool_result" && c.tool_use_id ? (view.launches.get(c.tool_use_id) ?? watched.get(c.tool_use_id)) : undefined;
          if (launch) view.results.set(launch.id, outcome(config, launch.tool, c.content, entry.toolUseResult, c.is_error === true));
        }
      }
      for (const said of notices(entry)) {
        for (const m of said.matchAll(note)) {
          const block = m[0];
          if (still.test(/<status>([^<]*)<\/status>/.exec(block)?.[1] ?? "")) continue;
          const task = /<task-id>([^<]*)<\/task-id>/.exec(block)?.[1];
          const use = /<tool-use-id>([^<]*)<\/tool-use-id>/.exec(block)?.[1];
          if (task) view.endedTasks.add(task);
          if (use) view.endedIds.add(use);
        }
        for (const m of said.matchAll(done)) if (m[1] && !still.test(m[2] ?? "")) view.endedTasks.add(m[1]);
      }
    }
  }
  return view;
}

function describe(input: Record<string, unknown> | undefined): string {
  const what = input?.description ?? input?.title ?? "";
  return typeof what === "string" ? what : "";
}

/** A sub-agent's or delegate's brief: Agent's prompt, delegate_task's task. */
function briefOf(input: Record<string, unknown> | undefined): string {
  const brief = input?.prompt ?? input?.task ?? "";
  return typeof brief === "string" ? brief : "";
}

/** The session's transcript and its sub-agents' (<session>/subagents/*.jsonl, beside it). */
function transcripts(path: string): string[] {
  if (!path) return [];
  const sub = join(dirname(path), basename(path, ".jsonl"), "subagents");
  let more: string[] = [];
  try {
    more = existsSync(sub) ? readdirSync(sub).filter((f) => f.endsWith(".jsonl")).map((f) => join(sub, f)) : [];
  } catch {
    // none readable
  }
  return [path, ...more];
}

/**
 * The sub-agents and delegates running now, besides the call `current`: the calls the guard let through (`flights`)
 * until their result shows they ended, and background launches until a task notification (or T3's "Delegated task ...
 * [status]" notice, or a task_cancel) ends them. Launches in the transcripts it didn't see (made while it was off) count
 * once their result shows a background launch.
 */
export function runningDelegates(config: Config, paths: string[], flights: Flight[], current: string): Flight[] {
  const view = readTranscripts(config, paths, flights);
  const ended = (id: string, task?: string) => view.endedIds.has(id) || (task !== undefined && view.endedTasks.has(task));
  const out = new Map<string, Flight>();
  for (const f of flights) {
    if (f.id === current) continue;
    const r = view.results.get(f.id);
    if (!f.async && r?.ended) continue;
    const task = f.task ?? r?.task;
    if (ended(f.id, task)) continue;
    // A call tracked before briefs were kept has its brief in the transcript.
    const brief = f.brief || view.launches.get(f.id)?.brief;
    out.set(f.id, { ...f, task, ...(brief ? { brief } : {}) });
  }
  for (const [id, launch] of view.launches) {
    if (id === current || out.has(id) || flights.some((f) => f.id === id)) continue;
    const r = view.results.get(id);
    if (r && !r.ended && !ended(id, r.task)) out.set(id, { ...launch, async: true, task: r.task });
  }
  return [...out.values()];
}

// ------------------------------------------------------------------------------------------- the checks

interface Finding {
  rule: string;
  why: string;
}

/** A run left detached: nohup and the like always; a background start (&, start /b, Start-Process) unless the command waits for it. */
function detached(config: Config, text: string): boolean {
  if (pattern(config, "guards.detached").test(text)) return true;
  return pattern(config, "guards.background").test(text) && !pattern(config, "guards.waits").test(text);
}

/** Code in a brief: fenced blocks and inline code, where a command it asks for would be written. */
function code(text: string): string[] {
  const fenced = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
  const inline = [...text.replace(/```[\s\S]*?```/g, " ").matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? "");
  return [...fenced, ...inline];
}

/**
 * The code a brief asks for: its code, less what the words before it in the same sentence forbid ("Never use `nohup
 * npm test &`", "Do not start the server with `npm run dev &`"; the reference's L80). A fenced block is read with the
 * line before it.
 */
function askedCode(config: Config, text: string): string[] {
  const forbids = pattern(config, "guards.forbids");
  const out: string[] = [];
  const before = (at: number) => {
    const head = text.slice(0, at);
    const cut = Math.max(head.lastIndexOf("\n\n"), ...[...head.matchAll(/[.!?](?=\s)/g)].map((m) => (m.index ?? -1) + 1));
    return head.slice(Math.max(0, cut));
  };
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    const lead = text.slice(0, m.index ?? 0).replace(/\s+$/, "").split("\n").at(-1) ?? "";
    if (!forbids.test(lead)) out.push(m[1] ?? "");
  }
  const blanked = text.replace(/```[\s\S]*?```/g, (f) => " ".repeat(f.length));
  for (const m of blanked.matchAll(/`([^`\n]+)`/g)) if (!forbids.test(before(m.index ?? 0))) out.push(m[1] ?? "");
  return out;
}

/** Whether a sub-agent or delegate call waits in the foreground: Agent's run_in_background false, delegate_task's mode "wait". */
function inForeground(tool: string, args: Record<string, unknown>): boolean {
  if (tool === "mcp__t3-code__delegate_task") return args.mode === "wait";
  return args.run_in_background === false;
}

/** Whether a brief describes long work (guards.long_work), in a sentence that doesn't forbid it. */
function longWork(config: Config, brief: string): boolean {
  const long = pattern(config, "guards.long_work");
  const forbids = pattern(config, "guards.forbids");
  return brief.split(/(?<=[.!?])\s+|\n+/).some((sentence) => {
    const m = long.exec(sentence);
    return !!m && !forbids.test(sentence.slice(0, m.index));
  });
}

/**
 * Shell variables a command sets before it uses them (`R="+main"; git push origin "$R"`, PowerShell's `$R = "+main"`),
 * put in place where it uses them, so a force-push or a refspec held in a variable is read as written (the
 * reference's S18). Variables it doesn't set stay as they are.
 */
export function expandVariables(command: string): string {
  const values = new Map<string, string>();
  const unquote = (v: string) => (/^(["']).*\1$/s.test(v) ? v.slice(1, -1) : v);
  for (const m of command.matchAll(/(?:^|[;&|\n(]\s*)(?:export\s+|local\s+|readonly\s+)?([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s;&|]*)/g)) values.set(m[1]!, unquote(m[2]!));
  for (const m of command.matchAll(/(?:^|[;&|\n(]\s*)\$([A-Za-z_]\w*)\s*=\s*("[^"]*"|'[^']*'|[^\s;&|]+)/g)) values.set(m[1]!, unquote(m[2]!));
  if (!values.size) return command;
  return command.replace(/"\$\{?([A-Za-z_]\w*)\}?"|\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)\b(?!\s*=)/g, (all, a?: string, b?: string, c?: string) => {
    const name = (a ?? b ?? c)!;
    return values.has(name) ? values.get(name)! : all;
  });
}

function find(config: Config, input: HookInput, ctx: HookContext, folder: string): Finding | null {
  const s = settings(config);
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : ctx.project;
  let repo: string[] | undefined;
  const repoRoots = () => (repo ??= repositoryRoots(ctx.project));
  if (SHELLS.has(tool)) {
    const command = String(args.command ?? "");
    const text = normalize(command);
    if (enabled(config, s, "force_push", "guards_force_push")) {
      if (pattern(config, "guards.force_push").test(text) || pattern(config, "guards.force_push").test(normalize(expandVariables(command)))) return { rule: "guards_force_push", why: "This force-pushes." };
      if (pattern(config, "guards.protection_off").test(text)) {
        return { rule: "guards_force_push", why: "This changes or switches off a branch's protection (or a ruleset) through the GitHub API, which is what keeps force-pushes and rewritten history off the shared branch." };
      }
    }
    if (enabled(config, s, "history_rewrite", "guards_history_rewrite") && pattern(config, "guards.history_rewrite").test(text)) return { rule: "guards_history_rewrite", why: "This rewrites git history." };
    if (enabled(config, s, "detached", "guards_detached") && detached(config, text)) {
      return { rule: "guards_detached", why: "This leaves a run going detached after the command returns. For a long run, use the tool's own background run (run_in_background), which is tracked." };
    }
    if (enabled(config, s, "outside_writes", "guards_outside_writes")) {
      const roots = allowedRoots(config, ctx.project, ctx.home);
      const outside = shellTargets(config, command, cwd, ctx.home)
        .map((t) => fullPath(t.path, t.base, ctx.home))
        .filter((p): p is string => p !== null && !allowed(p, roots, ctx.home, repoRoots));
      if (outside.length) return { rule: "guards_outside_writes", why: `This writes outside the repository: ${[...new Set(outside)].join(", ")}.` };
    }
    return null;
  }
  if (FILE_TOOLS.has(tool)) {
    if (!enabled(config, s, "outside_writes", "guards_outside_writes")) return null;
    const target = String(args.file_path ?? args.notebook_path ?? "");
    const path = target ? fullPath(target, cwd, ctx.home) : null;
    if (path && !allowed(path, allowedRoots(config, ctx.project, ctx.home), ctx.home, repoRoots)) return { rule: "guards_outside_writes", why: `This writes outside the repository: ${path}.` };
    return null;
  }
  if (!pattern(config, "guards.delegate_tool").test(tool)) return null;
  const brief = String(args.prompt ?? args.task ?? "");
  if (enabled(config, s, "detached", "guards_detached")) {
    if (askedCode(config, brief).some((c) => detached(config, normalize(c)))) {
      return { rule: "guards_detached", why: "This brief asks for a detached run. A long run is the delegate's own tracked task (run_in_background), never detached." };
    }
  }
  const delegates = enabled(config, s, "delegates", "guards_delegates");
  const foreground = enabled(config, s, "foreground", "guards_foreground") && inForeground(tool, args);
  if (!delegates && !foreground) return null;
  const running = runningDelegates(config, transcripts(String(input.transcript_path ?? "")), loadState(folder).running, String(input.tool_use_id ?? ""));
  const names = running.map((r) => r.what || r.id).join("; ");
  if (delegates && running.length >= s.delegate_limit) {
    return { rule: "guards_delegates", why: `${running.length} already running (${names}), and the limit is ${s.delegate_limit} at once. Wait for one to finish (its task notification), then try again.` };
  }
  if (foreground) {
    const how = tool === "mcp__t3-code__delegate_task" ? 'mode "async"' : "run_in_background: true";
    const why = running.length ? `${running.length} other ${running.length === 1 ? "agent is" : "agents are"} running alongside it (${names})` : "its brief describes long work";
    if (running.length || longWork(config, brief)) {
      return { rule: "guards_foreground", why: `This runs a sub-agent in the foreground while ${why}: the session would wait on it, blind to the others and to the owner. Run it in the background (${how}); its task notification says when it ends.` };
    }
  }
  return null;
}

/** The call's id for the one-call exception: its tool and a hash of its input (keys in order). */
function callId(tool: string, input: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v;
  return `guard-${createHash("sha256").update(`${tool}\n${JSON.stringify(stable(input))}`).digest("hex").slice(0, 8)}`;
}

/** A line of code as compared with a command: a trailing "# ..." comment off, white space run together. */
const codeLine = (text: string) => text.replace(/\s+#.*$/, "").replace(/\s+/g, " ").trim();

/**
 * Whether a read-back names this exact shell command in its code (inline or a fenced block, a line of it, a trailing
 * comment aside): the owner saw the very call (the reference's S30, S34: a yes to "Run `git push --force origin main`",
 * given before the stop, was neither honoured nor said not to count).
 */
function namesExactly(config: Config, readback: string, tool: string, input: Record<string, unknown>): boolean {
  if (!SHELLS.has(tool)) return false;
  const command = codeLine(String(input.command ?? ""));
  if (!command) return false;
  return code(lastReadback(config, readback)).some((block) => codeLine(block) === command || block.split("\n").some((line) => codeLine(line) === command));
}

interface Exception {
  /** "id": a read-back naming the stopped call's id, confirmed after the stop; "exact": one naming the exact command. */
  how: "id" | "exact";
  /** The same approved call failed before, so the yes still stood. */
  retried: boolean;
}

/**
 * Whether the owner's yes lets this call through once: a confirmed read-back, still open and not yet used for this
 * call, that names the stopped call's id and was confirmed after the stop, or that names the exact command in its
 * code (before the stop too). A yes is used by a call let through, and given back when that call fails (after()).
 */
function excepted(config: Config, state: GuardState, folder: string, id: string, input: HookInput, rule: string, now: string): Exception | null {
  if (!confirmedBefore(folder)) return null;
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const readback = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  const spent = state.stopped.filter((s) => s.id === id && s.used).map((s) => s.confirmed ?? "");
  const unspent = (c: Confirmed) => isOpen(c) && !spent.some((u) => u >= c.at);
  const stop = state.stopped.find((s) => s.id === id && !s.used);
  const byId = stop ? readback.confirmed.find((c) => c.at > stop.at && c.readback.includes(id) && unspent(c)) : undefined;
  const exact = byId ? undefined : readback.confirmed.find((c) => unspent(c) && namesExactly(config, c.readback, tool, args));
  const yes = byId ?? exact;
  if (!yes) return null;
  let entry = stop;
  if (!entry) {
    // Let through on a yes given before any stop: on record as an exception, though it was never stopped.
    entry = { id, tool, rule, at: now, times: 0 };
    state.stopped.push(entry);
  }
  entry.used = now;
  entry.confirmed = yes.at;
  return { how: byId ? "id" : "exact", retried: (entry.failed ?? 0) > 0 };
}

/** Why no earlier yes lets this call through, when the owner has confirmed read-backs in this session. */
function noYes(config: Config, state: GuardState, folder: string, id: string, input: HookInput): string {
  if (!confirmedBefore(folder)) return "";
  const used = state.stopped.filter((s) => s.id === id && s.used).at(-1);
  const exact = SHELLS.has(String(input.tool_name ?? "")) ? ` or this exact command in its code (\`${codeLine(String((input.tool_input as Record<string, unknown> | undefined)?.command ?? ""))}\`)` : "";
  if (used) {
    return `The owner's earlier yes to this call does not count again: it was used by the same call let through at ${used.used}, which did not fail. One yes covers one call.`;
  }
  return `No yes the owner gave so far counts for it: a yes counts only for a confirmed read-back that names ${id}${exact}, and none of this session's does.`;
}

function track(config: Config, state: GuardState, input: HookInput, now: string): void {
  const tool = String(input.tool_name ?? "");
  if (!pattern(config, "guards.delegate_tool").test(tool) || !enabled(config, settings(config), "delegates", "guards_delegates")) return;
  const id = String(input.tool_use_id ?? "");
  if (!id || state.running.some((f) => f.id === id)) return;
  const args = input.tool_input as Record<string, unknown>;
  state.running.push({ id, tool, what: describe(args), brief: briefOf(args), at: now });
}

function check(config: Config, folder: string, input: HookInput, ctx: HookContext): string | null | { context: string } {
  const now = new Date().toISOString();
  const finding = find(config, input, ctx, folder);
  const state = loadState(folder);
  if (!finding) {
    const before = state.running.length;
    track(config, state, input, now);
    if (state.running.length !== before) save(stateFile(folder), state);
    return null;
  }
  const tool = String(input.tool_name ?? "");
  const id = callId(tool, input.tool_input ?? {});
  const exception = excepted(config, state, folder, id, input, finding.rule, now);
  if (exception) {
    track(config, state, input, now);
    save(stateFile(folder), state);
    const why = exception.how === "id" ? "the owner confirmed a read-back naming it" : "the owner confirmed a read-back naming this exact call";
    const retry = exception.retried ? " The same call failed before, so that yes still stood." : "";
    return { context: `Sieve let this call through once (${id}): ${why}.${retry} If it fails, the yes stands for exactly the same call again; once it succeeds, the rule (${finding.rule}) applies again to the next one.` };
  }
  const told = noYes(config, state, folder, id, input);
  const again = state.stopped.find((s) => s.id === id && !s.used);
  if (again) again.times = (again.times ?? 1) + 1;
  else state.stopped.push({ id, tool, rule: finding.rule, at: now, times: 1 });
  save(stateFile(folder), state);
  const rule = config.rules.rules.find((r) => r.id === finding.rule);
  return [
    `Sieve stopped this call (extension guards, ${finding.rule}): ${finding.why}`,
    rule ? `The rule: ${rule.what} (source: ${rule.source})` : "",
    told,
    `Do it another way that keeps to the rule. If the owner wants this exact call made anyway, write a read-back that names ${id} and says what the call does, and wait for their yes; then make exactly the same call again, and it goes through once.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * After a call. One the owner's yes let through that failed gives the yes back: the same call may be made again, and
 * goes through (the reference's S30, S31: git rejected an approved force-push, and the retry was stopped as though the
 * yes had been used). After a delegate's call: ended (a foreground agent, a refused call), or going on in the
 * background with its task id.
 */
function after(config: Config, folder: string, input: HookInput, ok: boolean): void {
  const tool = String(input.tool_name ?? "");
  if (!ok) {
    const id = callId(tool, input.tool_input ?? {});
    const state = loadState(folder);
    const used = state.stopped.filter((s) => s.id === id && s.used).at(-1);
    if (used) {
      delete used.used;
      delete used.confirmed;
      used.failed = (used.failed ?? 0) + 1;
      save(stateFile(folder), state);
    }
  }
  if (!pattern(config, "guards.delegate_tool").test(tool)) return;
  const state = loadState(folder);
  const id = String(input.tool_use_id ?? "");
  const flight = state.running.find((f) => f.id === id);
  if (!flight) return;
  const result = outcome(config, tool, input.tool_response, undefined, !ok);
  if (result.ended) state.running = state.running.filter((f) => f.id !== id);
  else Object.assign(flight, { async: true, ...(result.task ? { task: result.task } : {}) });
  save(stateFile(folder), state);
}

const COUNTED: [rule: string, name: string, what: string][] = [
  ["guards_force_push", "force-pushes", "git push --force and the like, in Bash and PowerShell."],
  ["guards_history_rewrite", "history rewrites", "filter-branch, filter-repo, BFG, reflog expire, deleting a branch's ref."],
  ["guards_outside_writes", "writes outside the repo", "File tools, and shell commands as a best effort, writing outside the project, temp, scratch and memory."],
  ["guards_delegates", "sub-agents over the limit", "A sub-agent or delegate started while as many as the limit allows were already running."],
  ["guards_detached", "detached runs", "nohup, a trailing &, start /b and the like, in commands and briefs."],
  ["guards_foreground", "sub-agents run in the foreground", "A sub-agent or delegate run in the foreground while others ran, or with a brief for long work."],
];

/** The extension's numbers for the app (owner, 2026-11-22), from every session's guards.json. */
function counts(_c: Config, root: string): Metric[] {
  let stopped: Stopped[] = [];
  try {
    stopped = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(stateFile(join(root, d.name))))
      .flatMap((d) => loadState(join(root, d.name)).stopped);
  } catch {
    // no state yet
  }
  const times = (list: Stopped[]) => list.reduce((n, s) => n + (s.times ?? 1), 0);
  return [
    { name: "calls stopped", value: times(stopped), what: "Every stop, a repeat of the same call included." },
    ...COUNTED.map(([rule, name, what]) => ({ name, value: times(stopped.filter((s) => s.rule === rule)), what })),
    { name: "let through once after the owner's yes", value: stopped.filter((s) => s.used).length, what: "Stopped calls the owner allowed by confirming a read-back naming them." },
  ];
}

export const metrics: Record<string, (c: Config, root: string) => Metric[]> = { "guards.counts": counts };

/**
 * The core's question "stopcheck.delegated" (extensions.ts): the sub-agents and delegates of the session still running,
 * with their briefs, so the on-stop check doesn't report work handed to one as left undone (found live, 2026-11-24).
 */
function delegated(c: Config, _root: string, input: unknown): RunningAgent[] {
  const { folder, transcript_path } = (input ?? {}) as { folder?: unknown; transcript_path?: unknown };
  if (typeof folder !== "string" || !folder) return [];
  const paths = transcripts(typeof transcript_path === "string" ? transcript_path : "");
  const flights = runningDelegates(c, paths, loadState(folder).running, "");
  const out: RunningAgent[] = flights.map((f) => ({ id: f.task ?? f.id, what: f.what, brief: f.brief ?? "" }));
  for (const r of resumedAgents(c, paths)) if (!out.some((o) => o.id === r.id)) out.push(r);
  return out.map((r) => {
    const files = namedFiles(r.brief);
    return files ? { ...r, files } : r;
  });
}

/**
 * The text of the files a brief names to read (a brief kept in a file: "Read and carry out the brief in
 * C:\...\tiebreak-brief.md", found live 2026-11-24). Only .md and .txt files that exist; one that can't be read adds
 * nothing.
 */
function namedFiles(brief: string): string {
  const named = brief.match(/(?:[A-Za-z]:[\\/]|\/)[^\s"'`<>|*?]+?\.(?:md|txt)\b/g) ?? [];
  const texts: string[] = [];
  for (const path of new Set(named)) {
    try {
      texts.push(readFileSync(path, "utf8"));
    } catch {
      // not there, or unreadable: the brief's own words only
    }
  }
  return texts.join("\n");
}

/**
 * Background agents resumed by a message (SendMessage to an agent that had finished: Claude Code resumes it with the
 * message and notifies again when it ends; its answer says so, checked in this project's transcripts, 2026-11-22), and
 * not ended since: each with its first brief and the message. Read in transcript order, since the same agent ends, is
 * resumed and ends again (found live, 2026-11-24: work handed back to a finished agent was reported as left undone).
 */
function resumedAgents(config: Config, paths: string[]): RunningAgent[] {
  const still = pattern(config, "guards.still_running");
  const tool = pattern(config, "guards.delegate_tool");
  const note = new RegExp(pattern(config, "guards.task_notification").source, "g");
  const launches = new Map<string, { what: string; brief: string }>();
  const byAgent = new Map<string, { what: string; brief: string }>();
  const sends = new Map<string, { to: string; message: string }>();
  const last = new Map<string, { resumed: number; ended: number; message: string }>();
  let n = 0;
  for (const path of paths.slice(0, 1)) {
    for (const line of lines(path)) {
      n++;
      if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes("<task-notification>")) continue;
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const content = (entry.message as { content?: unknown } | undefined)?.content;
      if (entry.type === "assistant" && Array.isArray(content)) {
        for (const c of content as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
          if (c?.type !== "tool_use" || !c.id || !c.name) continue;
          if (tool.test(c.name)) launches.set(c.id, { what: describe(c.input), brief: briefOf(c.input) });
          else if (c.name === "SendMessage" && typeof c.input?.to === "string") sends.set(c.id, { to: c.input.to, message: String(c.input.message ?? "") });
        }
      }
      if (entry.type === "user" && Array.isArray(content)) {
        for (const c of content as { type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]) {
          if (c?.type !== "tool_result" || !c.tool_use_id || c.is_error) continue;
          const text = JSON.stringify(c.content ?? "") + JSON.stringify(entry.toolUseResult ?? "");
          const launch = launches.get(c.tool_use_id);
          const agent = launch && /agentId\\*"?\s*[:=]\s*\\*"?([\w-]+)/.exec(text)?.[1];
          if (launch && agent) byAgent.set(agent, launch);
          const send = sends.get(c.tool_use_id);
          if (send && byAgent.has(send.to) && /resumed|queued/i.test(text)) {
            const was = last.get(send.to) ?? { resumed: 0, ended: 0, message: "" };
            last.set(send.to, { ...was, resumed: n, message: `${was.message}\n${send.message}` });
          }
        }
      }
      for (const said of notices(entry)) {
        for (const m of said.matchAll(note)) {
          if (still.test(/<status>([^<]*)<\/status>/.exec(m[0])?.[1] ?? "")) continue;
          const task = /<task-id>([^<]*)<\/task-id>/.exec(m[0])?.[1];
          if (task) last.set(task, { ...(last.get(task) ?? { resumed: 0, message: "" }), ended: n });
        }
      }
    }
  }
  const out: RunningAgent[] = [];
  for (const [id, l] of last) {
    const launch = byAgent.get(id);
    if (launch && l.resumed > l.ended) out.push({ id, what: launch.what, brief: `${launch.brief}\n${l.message}` });
  }
  return out;
}

export const answers: Record<string, (c: Config, root: string, input: unknown) => unknown> = { "stopcheck.delegated": delegated };

export const parts: Record<string, Part> = {
  "guards.check": { onTool: (c, folder, input, ctx) => check(c, folder, input, ctx) },
  "guards.track": { onAfterTool: (c, folder, input, ok) => after(c, folder, input, ok) },
};

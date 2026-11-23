/**
 * The approval read-back (owner, 2026-11-20; docs/design/approval-readback.md). When the owner's message answers or
 * approves something the agent asked or proposed, the agent reads back each question with the answer it will act on,
 * what approving it does and what it replaces, and changes nothing until the owner says a plain yes to that read-back.
 * Anything other than a plain yes asks for it again. The patterns and the read-only list are in rules.json, each with
 * the examples it must keep to.
 */
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pattern, type Config, type ReadOnlyList, type ReadOnlyPowerShellList } from "../config.js";
import type { Decision } from "../judge.js";
import { load, save } from "../state.js";

export interface ReadbackState {
  pending: { owner: string; at: string } | null;
  /**
   * `ended`: when the owner moved on from it (a message that was neither a yes nor a go-ahead): from then on it binds
   * no change to its items (found live, 2026-11-23: a morning's read-back bound the afternoon's unrelated work).
   */
  confirmed: { readback: string; owner: string; at: string; ended?: string }[];
}

/**
 * A confirmed read-back item's lasting id (2026-11-23): the session, when the read-back was confirmed and the item's
 * number identify it, so changes, links and bucket items can name it, also for records kept before ids existed.
 */
export function itemId(session: string, readbackAt: string, number: number): string {
  return `r-${createHash("sha1").update(`${session}\0${readbackAt}\0${number}`).digest("hex").slice(0, 8)}`;
}

/** The reply's last read-back, from its "Read-back:" mark on (the whole reply when it has none). */
export function lastReadback(config: Config, reply: string): string {
  const lines = reply.split("\n");
  const mark = pattern(config, "readback.mark");
  for (let i = lines.length - 1; i >= 0; i--) if (mark.test(lines[i] as string)) return lines.slice(i).join("\n");
  return reply;
}

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const EMPTY: ReadbackState = { pending: null, confirmed: [] };

export const HOLD =
  "The owner's answer hasn't been confirmed yet (their read-back rule): change nothing until it is. " +
  'Reply with the read-back (start it with a line "Read-back:") and wait for the owner\'s yes.';

const file = (folder: string) => join(folder, "readback.json");

/** The reply's prose: code blocks, inline code and quotations taken out, so a "?" in them asks nothing. */
export function prose(text: string): string {
  return text.replace(/```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, " ");
}

/**
 * The read-back instructions, with the impact lines only when the settings keep them: "readback" after the owner's
 * answer, "readback-upfront" at the start of a session (the read-back written into the agent's first reply, so a yes
 * confirms it in one round; owner, 2026-11-22).
 */
export function instructions(config: Config, name: "readback" | "readback-upfront" = "readback"): string {
  const impact = config.settings.readback.impact;
  return config
    .instructions(name)
    .split("\n")
    .filter((line) => impact || !line.startsWith("[impact] "))
    .map((line) => line.replace(/^\[impact\] /, ""))
    .join("\n")
    .trim();
}

export const STILL_WAITS =
  "The owner asked a question; answer it. The earlier answer still waits for the owner to confirm your read-back, " +
  "so changes stay held until they do.";

/** The owner's message only asks: a question of their own, with nothing in it that answers or chooses. */
function ownerOnlyAsks(config: Config, prompt: string): boolean {
  const text = prompt.trim();
  return pattern(config, "readback.owner_asks").test(text) && !pattern(config, "readback.owner_answers").test(text);
}

function plainYes(config: Config, text: string): boolean {
  const said = text.replace(/\s+/g, " ").trim();
  return pattern(config, "readback.plain_yes").test(said) && !pattern(config, "readback.not_plain_yes").test(said);
}

/** How many numbered items a read-back approves: its numbered lines, less those it marks still open. */
export function approvedItems(config: Config, readback: string): number {
  const item = pattern(config, "readback.item");
  const open = pattern(config, "readback.item_open");
  return lastReadback(config, readback).split("\n").filter((line) => item.test(line) && !open.test(line)).length;
}

/** Whether the owner has confirmed a read-back earlier in this session. */
export function confirmedBefore(folder: string): boolean {
  return load<ReadbackState>(file(folder), structuredClone(EMPTY)).confirmed.length > 0;
}

/** Whether a read-back is waiting for the owner's yes in this session. */
export function isPending(folder: string): boolean {
  return load<ReadbackState>(file(folder), structuredClone(EMPTY)).pending !== null;
}

/**
 * What the owner's message does, by the patterns: confirms the read-back, answers or approves something, only asks,
 * or none of these. The judge (judge.ts) gives the same four when a model reads it instead.
 */
export function patternDecision(config: Config, before: string, prompt: string): Decision {
  if (pattern(config, "readback.mark").test(before) && plainYes(config, prompt)) return "confirm";
  // The owner asking a question of their own is not an answer, whatever the agent's last reply asked (old fault,
  // 2026-11-20: "whats in claude.md so far?" was read back as an approval).
  if (ownerOnlyAsks(config, prompt)) return "question";
  const said = prompt.replace(/\s+/g, " ").trim();
  const answering =
    pattern(config, "readback.mark").test(before) ||
    pattern(config, "readback.asks").test(prose(before)) ||
    pattern(config, "readback.awaits").test(prose(before)) ||
    pattern(config, "readback.approves").test(said);
  return answering ? "answer" : "other";
}

/**
 * UserPromptSubmit: the read-back's step for this owner message, given what it does (from the judge, or the patterns
 * when none is given). Returns the text for the agent, or "".
 */
export function onPrompt(config: Config, folder: string, before: string, prompt: string, now: string, decision?: Decision): string {
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  if (!config.settings.readback.enabled) {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return "";
  }
  const shown = pattern(config, "readback.mark").test(before);
  let does = decision ?? patternDecision(config, before, prompt);
  // A yes with no read-back to confirm answers whatever was asked; after a read-back, anything but a yes or a
  // question of the owner's own asks for the read-back again. One exception, from the judge only: a go-ahead on work
  // the agent reports the owner already confirmed (found live, 2026-11-22: a fourth read-back was asked for), which
  // needs a read-back confirmed earlier in this session.
  const goAhead = does === "confirm" && !shown && decision === "confirm" && state.confirmed.length > 0;
  if (does === "confirm" && !shown && !goAhead) does = "answer";
  if (does === "other" && shown) does = "answer";
  if (does === "confirm") {
    // A go-ahead carries on the read-back already confirmed: its items, not the agent's report, are what it approves.
    const readback = goAhead ? (state.confirmed.at(-1)?.readback ?? before) : before;
    state.confirmed.push({ readback, owner: prompt, at: now });
    save(file(folder), { ...state, pending: null });
    if (goAhead) return "The owner gave the go-ahead on work they already confirmed. Do that work now, exactly as it was confirmed; ask for no further read-back.";
    const several = approvedItems(config, before) > 1 ? " Several items are approved: when you report, say which item (by its number) each change is for." : "";
    return `The owner confirmed your read-back. Act on exactly the answers listed in it; anything it marked still open stays open.${several} If their message also asks something, answer that as well.`;
  }
  // Anything else moves on from the read-back last confirmed: it binds no later change.
  const last = state.confirmed.at(-1);
  if (last && !last.ended) {
    last.ended = now;
    save(file(folder), state);
  }
  // Set aside for work that changes nothing (the judge only): nothing to read back yet, and nothing held.
  if (does === "aside") {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return "The owner set your proposal aside for now and asked for work that changes nothing: do that. What you proposed is not approved; when you propose it again, write the read-back again.";
  }
  // A read-back already waiting stays held while the owner asks.
  if (does === "question") return state.pending ? STILL_WAITS : "";
  if (does === "other") {
    if (state.pending) save(file(folder), { ...state, pending: null });
    return "";
  }
  save(file(folder), { ...state, pending: { owner: prompt, at: now } });
  return instructions(config);
}

/** SessionStart: ask the agent to write the read-back into its first reply (owner, 2026-11-22). */
export function onStart(config: Config): string {
  return config.settings.readback.enabled ? instructions(config, "readback-upfront") : "";
}

/** PreToolUse: the reason to hold this call while a read-back waits, or null. */
export function onTool(config: Config, folder: string, tool: string, input: Record<string, unknown>, project?: string): string | null {
  if (!config.settings.readback.enabled) return null;
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  if (!state.pending) return null;
  // Notes written into the temp folder, outside the project, change nothing the read-back is about (found live,
  // 2026-11-23: a researcher's scratch notes were held).
  if (project && EDIT_TOOLS.has(tool) && scratchFile(String(input.file_path ?? input.notebook_path ?? ""), project)) return null;
  return changesFiles(tool, input, config.rules.lists["readback.read_only"], config.rules.lists["readback.read_only_powershell"]) ? HOLD : null;
}

/** A file in the system's temp folder that isn't inside the project. */
function scratchFile(path: string, project: string): boolean {
  if (!path || !isAbsolute(path)) return false;
  const inside = (dir: string) => {
    const rel = relative(resolve(dir), resolve(path));
    return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
  };
  return inside(tmpdir()) && !inside(project);
}

/** Whether a call can change files. A PowerShell command counts as a change unless `ps` is given and it only reads. */
export function changesFiles(tool: string, input: Record<string, unknown>, list: ReadOnlyList, ps?: ReadOnlyPowerShellList): boolean {
  if (EDIT_TOOLS.has(tool)) return true;
  if (tool === "Bash") return !readOnly(String(input.command ?? ""), list);
  if (tool === "PowerShell") return !ps || !readOnlyPowerShell(String(input.command ?? ""), ps, list);
  return false;
}

// ---------------------------------------------------------------------------------------------- shell commands

/** Split a command line into segments (on ; && || | & and new lines) and words, keeping quoted text whole. Returns
 * null for anything not understood (command substitution, an unclosed quote), which is then held. */
function parse(command: string): string[][] | null {
  if (/`|\$\(|<\(|>\(/.test(command)) return null;
  const segments: string[][] = [];
  let words: string[] = [];
  let word = "";
  let quote: string | null = null;
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] !== ">" && command[i - 1] !== ">")) {
      endSegment();
    } else if (c === " " || c === "\t") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (quote) return null;
  endSegment();
  return segments;
}

const SAFE_TARGET = /^(?:\/dev\/(?:null|stdout|stderr)|&\d)$/;

export function readOnly(command: string, list: ReadOnlyList): boolean {
  const segments = parse(command);
  if (segments === null) return false;
  for (let words of segments) {
    // redirections: only into /dev/null or another stream
    for (let i = 0; i < words.length; i++) {
      const redirect = /^(\d*|&)>>?(.*)$/.exec(words[i] as string);
      if (!redirect) continue;
      const target = redirect[2] || words[i + 1] || "";
      if (!SAFE_TARGET.test(target)) return false;
    }
    words = words.filter((w, i) => !/^(\d*|&)>>?/.test(w) && !(i > 0 && /^(\d*|&)>>?$/.test(words[i - 1] as string)));
    words = words.filter((w) => !/^</.test(w));
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] as string)) words = words.slice(1);
    const [program, ...args] = words;
    if (!program) continue;
    if (program === "git") {
      if (!gitReadOnly(args, list)) return false;
    } else if (program === "ssh") {
      // The command run on the other machine is checked by the same rules (found live, 2026-11-23: reading the
      // reference repository over ssh was held). No command (a login), background, forwarding or control: held.
      const remote = sshCommand(args);
      if (remote === null || !readOnly(remote, list)) return false;
    } else if (program === "sed") {
      // sed only prints unless it edits in place or its script writes (w, W) or runs (e) something.
      if (args.some((a) => /^-[a-zA-Z]*i|^--in-place/.test(a))) return false;
      if (args.some((a) => !a.startsWith("-") && /(?:^|[;{}\n]|\/[a-zA-Z0-9]*)\s*[wWe](?:\s|$)/.test(a))) return false;
    } else if (program === "gh") {
      if (!ghReadOnly(args, list)) return false;
    } else if (program === "find") {
      if (args.some((a) => list.find_forbidden.includes(a))) return false;
    } else if (!list.programs.includes(program)) {
      return false;
    } else if (program === "env" && args.some((a) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(a) && !a.startsWith("-"))) {
      return false; // env runs another program
    } else if (program === "sort" && args.some((a) => a === "-o" || a.startsWith("--output"))) {
      return false;
    } else if (program === "uniq" && args.filter((a) => !a.startsWith("-")).length > 1) {
      return false; // uniq IN OUT writes OUT
    } else if (program === "date" && args.some((a) => a === "-s" || a.startsWith("--set"))) {
      return false;
    }
  }
  return true;
}

/** ssh's options that take a value, and those that make it more than one command run and done. */
const SSH_VALUE = new Set(["-b", "-c", "-E", "-e", "-F", "-I", "-i", "-J", "-l", "-m", "-o", "-p", "-Q", "-S", "-B"]);
const SSH_NOT_ONE_COMMAND = /^-[a-zA-Z]*[fNLRDOWwMs]/;

/** The command an ssh call runs on the other machine, or null when it runs none, or does more (see above). */
function sshCommand(args: string[]): string | null {
  let i = 0;
  for (; i < args.length && (args[i] as string).startsWith("-"); i++) {
    const a = args[i] as string;
    if (SSH_NOT_ONE_COMMAND.test(a)) return null;
    if (SSH_VALUE.has(a)) i++;
  }
  const command = args.slice(i + 1).join(" ").trim();
  return i < args.length && command ? command : null;
}

/** gh: only the subcommand-and-action pairs the list names ("pr view"); `gh api` and anything else is held. */
function ghReadOnly(args: string[], list: ReadOnlyList): boolean {
  const [sub, action] = args;
  return Boolean(sub && action && (list.gh ?? []).includes(`${sub} ${action}`));
}

// ---------------------------------------------------------------------------------------------- PowerShell

type PsWord = { text: string; quoted: boolean };

/**
 * Split a PowerShell command into segments: on ; | && || and new lines, and at every ( ) { } $( @( @{, so what runs
 * inside a block, a group or a subexpression (also one inside a "..." string) is a segment of its own and is checked.
 * Returns null for anything not understood, which is then held: a backtick (escape or line continuation), an unclosed
 * quote or bracket, or a method call (a name right before "(", as in $x.Delete() or [IO.File]::WriteAllText(...)).
 */
function parsePowerShell(command: string): PsWord[][] | null {
  if (command.includes("`")) return null;
  const segments: PsWord[][] = [];
  let words: PsWord[] = [];
  let word = "";
  let quoted = false;
  let inWord = false;
  const modes: string[] = ["code"]; // "code", "'" or '"'; a "$(" inside a "..." string pushes "code" until its ")"
  const endWord = () => {
    if (inWord) words.push({ text: word, quoted });
    word = "";
    quoted = false;
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] as string;
    const mode = modes.at(-1);
    if (mode === "'") {
      if (c === "'" && command[i + 1] === "'") word += command[++i];
      else if (c === "'") modes.pop();
      else word += c;
      continue;
    }
    if (mode === '"') {
      if (c === '"' && command[i + 1] === '"') word += command[++i];
      else if (c === '"') modes.pop();
      else if (c === "$" && command[i + 1] === "(") {
        // the string so far ends its segment; the subexpression is a segment of its own, checked as code
        endSegment();
        modes.push("sub", "code");
        i++;
      } else word += c;
      continue;
    }
    // code
    if (c === "'" || c === '"') {
      if (!inWord) quoted = true;
      inWord = true;
      modes.push(c);
    } else if (c === "(" || c === "{" || ((c === "$" || c === "@") && (command[i + 1] === "(" || command[i + 1] === "{"))) {
      // a name right before "(" is a method call, unless it is a keyword written without a space ("if(")
      if (c === "(" && inWord && !/^(?:if|elseif|foreach|for|while|switch)$/i.test(word)) return null;
      if (c !== "(" && c !== "{") i++;
      endSegment();
      modes.push("code");
    } else if (c === ")" || c === "}") {
      endSegment();
      if (modes.length < 2) return null;
      modes.pop();
      if (modes.at(-1) === "sub") {
        modes.pop(); // back inside the "..." string: its rest is a string word starting a segment of its own
        quoted = true;
        inWord = true;
      }
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      if (c === "&" || (c === "|" && command[i + 1] === "|")) i++;
      endSegment();
    } else if (c === " " || c === "\t" || c === "\r" || c === ",") {
      endWord();
    } else {
      word += c;
      inWord = true;
    }
  }
  if (modes.length !== 1) return null;
  endSegment();
  return segments;
}

const PS_SAFE_TARGET = /^(?:\$null|&\d)$/i;

export function readOnlyPowerShell(command: string, ps: ReadOnlyPowerShellList, list: ReadOnlyList): boolean {
  const segments = parsePowerShell(command);
  if (segments === null) return false;
  const verbs = new Set(ps.verbs.map((v) => v.toLowerCase()));
  const commands = new Set(ps.commands.map((v) => v.toLowerCase()));
  for (let words of segments) {
    // redirections: only into $null or another stream
    for (let i = 0; i < words.length; i++) {
      const w = words[i] as PsWord;
      if (w.quoted) continue;
      const redirect = /^(\d|\*)?>>?(.*)$/.exec(w.text);
      if (!redirect) continue;
      const target = redirect[2] || words[i + 1]?.text || "";
      if (!PS_SAFE_TARGET.test(target)) return false;
    }
    words = words.filter((w, i) => w.quoted || !(/^(\d|\*)?>>?/.test(w.text) || (i > 0 && /^(\d|\*)?>>?$/.test((words[i - 1] as PsWord).text))));
    // an assignment to a variable changes no file; what is assigned is checked
    if (words.length >= 2 && /^\$[\w:]+$/.test((words[0] as PsWord).text) && (words[1] as PsWord).text === "=") words = words.slice(2);
    const first = words[0];
    if (!first) continue;
    const name = first.text;
    if (first.quoted || /^\d/.test(name)) continue; // a string or number on its own is only output
    if (name.startsWith("$")) continue; // an expression (methods were refused when parsing)
    if (/^\.\w/.test(name) || /^-\w+$/.test(name)) continue; // a property of a group's result; an operator
    if (name === "&" || name === "." || name.startsWith("[")) return false; // call operator, dot-sourcing, .NET type
    const lower = name.toLowerCase();
    if (commands.has(lower)) continue;
    const verb = /^([a-z]+)-[a-z0-9]+$/i.exec(name)?.[1]?.toLowerCase();
    if (verb && verbs.has(verb)) continue;
    // a program (or an alias such as ls or cat) that readback.read_only allows, checked the same way
    const text = words.map((w) => (w.quoted ? `'${w.text.replace(/'/g, "")}'` : w.text.replace(/[\\]/g, "/"))).join(" ");
    if (!readOnly(text, list)) return false;
  }
  return true;
}

function gitReadOnly(args: string[], list: ReadOnlyList): boolean {
  let i = 0;
  while (i < args.length && (args[i] as string).startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (!sub || !list.git.includes(sub)) return false;
  if (rest.some((a) => a.startsWith("--output"))) return false;
  if (list.git_listing.includes(sub)) {
    if (rest.some((a) => list.git_listing_forbidden.includes(a))) return false;
    if (rest.some((a) => !a.startsWith("-")) && !(sub === "remote" && rest.every((a) => a === "-v" || a === "show" || !a))) {
      return false;
    }
  }
  return true;
}

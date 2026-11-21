/**
 * The approval read-back (owner, 2026-11-20; docs/design/approval-readback.md). When the owner's message answers or
 * approves something the agent asked or proposed, the agent reads back each question with the answer it will act on,
 * what approving it does and what it replaces, and changes nothing until the owner says a plain yes to that read-back.
 * Anything other than a plain yes asks for it again. The patterns and the read-only list are in rules.json, each with
 * the examples it must keep to.
 */
import { join } from "node:path";
import { pattern, type Config, type ReadOnlyList } from "../config.js";
import type { Decision } from "../judge.js";
import { load, save } from "../state.js";

export interface ReadbackState {
  pending: { owner: string; at: string } | null;
  confirmed: { readback: string; owner: string; at: string }[];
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

export function instructions(config: Config): string {
  const impact = config.settings.readback.impact;
  return config
    .instructions("readback")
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
  return readback.split("\n").filter((line) => item.test(line) && !open.test(line)).length;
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
  // question of the owner's own asks for the read-back again.
  if (does === "confirm" && !shown) does = "answer";
  if (does === "other" && shown) does = "answer";
  if (does === "confirm") {
    state.confirmed.push({ readback: before, owner: prompt, at: now });
    save(file(folder), { ...state, pending: null });
    const several = approvedItems(config, before) > 1 ? " Several items are approved: when you report, say which item (by its number) each change is for." : "";
    return `The owner confirmed your read-back. Act on exactly the answers listed in it; anything it marked still open stays open.${several}`;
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

/** PreToolUse: the reason to hold this call while a read-back waits, or null. */
export function onTool(config: Config, folder: string, tool: string, input: Record<string, unknown>): string | null {
  if (!config.settings.readback.enabled) return null;
  const state = load<ReadbackState>(file(folder), structuredClone(EMPTY));
  if (!state.pending) return null;
  return changesFiles(tool, input, config.rules.lists["readback.read_only"]) ? HOLD : null;
}

export function changesFiles(tool: string, input: Record<string, unknown>, list: ReadOnlyList): boolean {
  if (EDIT_TOOLS.has(tool)) return true;
  if (tool === "Bash") return !readOnly(String(input.command ?? ""), list);
  // PowerShell commands aren't read for what they do, so every one is held (a gap until 2026-11-21).
  if (tool === "PowerShell") return true;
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

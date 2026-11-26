#!/usr/bin/env node
/**
 * Sieve's one hook entry point. Claude Code runs it for each event with the event's JSON on stdin; hooks.json says
 * which parts run for which event. It never blocks by failing: a part that breaks is logged and reported to the owner
 * as a system message, and nothing it would have decided is applied. A part that calls a model hands back what it
 * announced (every fallback; owner, 2026-11-21): the owner sees it as a system message, the agent is told to pass it
 * on, and it is recorded in the state folder's models.jsonl.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { authorPatterns, ownerWords } from "./author.js";
import { homeProject } from "./checkout.js";
import { loadConfig, pattern, type Config } from "./config.js";
import { register } from "./copies.js";
import { startedDirectly } from "./entry.js";
import { askExtensions, eventParts, extensionPart, type RunningAgent } from "./extensions.js";
import { judge, type Offered } from "./judge.js";
import { modelsRecord, type Post, type RoleResult } from "./models.js";
import * as atlas from "./parts/atlas.js";
import * as changes from "./parts/changes.js";
import * as readback from "./parts/readback.js";
import * as record from "./parts/record.js";
import * as records from "./parts/records.js";
import * as promised from "./parts/promised.js";
import * as content from "./parts/content.js";
import * as attributed from "./parts/attributed.js";
import * as holdscope from "./parts/holdscope.js";
import * as upfront from "./parts/upfront.js";
import * as rulecheck from "./parts/rulecheck.js";
import * as skills from "./parts/skills.js";
import * as standing from "./parts/standing.js";
import * as stopcheck from "./parts/stopcheck.js";
import * as brief from "./brief.js";
import * as repair from "./repair.js";
import { readingPass } from "./reading.js";
import { linkTurnWork } from "./decision-work.js";
import { refreshRules } from "./rules.js";
import { lastReply, lastReplyMatching, lastReplyMatchingSince, turnStart } from "./transcript.js";
import { load, save, sessionFolder, stateRoot } from "./state.js";
import { firingKey, partText, queued, stage, takeQueued } from "./staged.js";
import { dropRepeats, resetRepeats } from "./repeats.js";
import * as subscriptions from "./subscriptions.js";

export type HookInput = { hook_event_name?: string; session_id?: string; transcript_path?: string; cwd?: string } & Record<
  string,
  unknown
>;
export type HookOutput = Record<string, unknown>;

/** What a part may use besides the event: the time left within the hook's limit, and where model calls go. */
export interface HookContext {
  deadlineMs: number;
  home: string;
  /** This machine's name, to find its cliproxy in systems.json. */
  host: string;
  post?: Post;
  /** Model calls the part made, with what they announced. */
  calls: RoleResult[];
  /** The project, and the folder Sieve's state for it is kept in. */
  project: string;
  root: string;
  /** Skills: what the judge is offered (allowed skills Claude may run), and what it named. */
  skills?: { offer: Offered[]; suggested: string[] };
  /** Runs another event's parts with this event's input, within this hook's time. */
  again?: (event: string) => Promise<HookOutput>;
}

/**
 * Text for the agent (context) that the owner must see too (owner): given to the owner as a system message, so it is
 * shown, not only told to the agent.
 */
export interface ForBoth {
  context: string;
  owner: string;
}

/** One part of Sieve's work at the events it handles. An extension's code exports its parts in this shape. */
export interface Part {
  /** Text for the agent, or { block } to stop the owner's message before it reaches the agent (a skill not allowed). */
  onPrompt?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => string | ForBoth | { block: string } | Promise<string | ForBoth>;
  /** Before a tool call: the reason to stop it, or null; or a warning that lets it through; or context for the agent. */
  onTool?: (
    c: Config,
    folder: string,
    input: HookInput,
    ctx: HookContext,
  ) => string | null | { warn: string } | { context: string } | Promise<string | null | { warn: string } | { context: string }>;
  /** After a tool call; ok is false for PostToolUseFailure. Text it returns goes to the agent beside the tool's result. */
  onAfterTool?: (c: Config, folder: string, input: HookInput, ok: boolean, ctx: HookContext) => string | undefined | void;
  /**
   * At Stop; it may call models, whose announcements the hook passes on. Text it returns goes to the owner and the
   * agent; { block } from a foreground part sends the turn back to the agent with that reason (hooks.md, "Stop").
   */
  onStop?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => Promise<string | { block: string } | void>;
  /** At SessionStart: text for the agent. A background part may call models (and so be async), as at Stop. */
  onStart?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => string | ForBoth | Promise<string | ForBoth>;
  /** At PreCompact: instructions for the compaction summary (written as plain text). */
  onPreCompact?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => string;
  /** At PostCompact, with the summary. It may call models, whose announcements the hook passes on. */
  onPostCompact?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => void | Promise<void>;
  /** At SessionEnd. Claude Code discards what SessionEnd hooks say (hooks.md, "SessionEnd"), so it returns nothing. */
  onEnd?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => Promise<void>;
  /** At SubagentStop, when a sub-agent finishes (with its last_assistant_message): text for the owner and the agent. */
  onSubagentStop?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => string | Promise<string>;
  /**
   * At PermissionRequest, when Claude Code is about to ask the owner to permit a call: the reason to deny it, or null.
   * The input has the call's tool and input but no tool_use_id (hooks.md, "PermissionRequest").
   */
  onPermission?: (c: Config, folder: string, input: HookInput, ctx: HookContext) => string | null;
}

/** When the session's last turn started and when its on-stop work last finished (handle() keeps it). */
interface Turn {
  prompt?: string;
  stopped?: string;
}

const PARTS: Record<string, Part> = {
  // A turn whose on-stop work never finished gets it at SessionEnd. Measured 2026-11-21 (scratch probe/, Claude Code
  // 2.1.330): in a one-shot `claude -p` run Claude Code never starts a background Stop hook, while SessionEnd fires
  // (reason "other"). Found in the Docker test runs, where headless sessions never had a reading pass or turn record.
  // What those Stop parts say would be lost with SessionEnd's output, so it is kept, and shown to the owner (and passed
  // to the agent to repeat) at the next message or session start (owner, 2026-11-23, the fix plan's item 1).
  finish_turn: {
    onEnd: async (_c, folder, _input, ctx) => {
      const turn = load<Turn>(join(folder, "turn.json"), {});
      if (!turn.prompt || (turn.stopped && turn.stopped >= turn.prompt)) return;
      const out = await ctx.again?.("Stop");
      const said = typeof out?.systemMessage === "string" ? out.systemMessage : "";
      if (said) keep(ctx.root, folder.split(/[\\/]/).pop() ?? "", said);
    },
  },
  readback: {
    // The read-back written into the agent's first reply, so the owner's yes confirms it in one round.
    onStart: (c) => readback.onStart(c),
    onPrompt: async (c, folder, input, ctx) => {
      const path = String(input.transcript_path ?? "");
      // A background task's notice, another session's or agent's message relayed in, or text the owner only pasted is
      // not the owner speaking: it asks for no read-back, confirms none, ends none, and leaves the hold as it is (owner,
      // 2026-11-21 and 2026-11-23); nor does it end the agent's reply. Only the owner's own words are judged.
      const notOwner = pattern(c, "readback.not_owner");
      let before = lastReply(path, notOwner);
      const prompt = ownerWords(authorPatterns(c), String(input.prompt ?? ""));
      if (!prompt) return "";
      // A read-back still waits and the agent's last reply only points back to it (answering a question of the
      // owner's, asking nothing new): the owner's answer is to that read-back (owner, 2026-11-21).
      if (readback.isPending(folder) && !pattern(c, "readback.mark").test(before) && !pattern(c, "readback.asks").test(readback.prose(before))) {
        const waiting = lastReplyMatching(path, pattern(c, "readback.mark"), notOwner);
        if (waiting) before = `${waiting}\n\n${before}`;
      }
      // A read-back given up front that the owner has only asked questions about since (found live, 2026-11-25: "wwud",
      // a recommendation without the read-back, then "yes to all 3", read back again): the judge is shown it too, and
      // decides whether the owner's yes is to it. Only the judge: the patterns can't tell a yes to it from a yes to
      // something new the last reply asks.
      let earlier = "";
      if (!readback.isPending(folder) && !pattern(c, "readback.mark").test(before)) {
        const { reply, ownerAfter } = lastReplyMatchingSince(path, pattern(c, "readback.mark"), notOwner);
        if (reply && readback.onlyAskedSince(folder, ownerAfter) && !readback.wasConfirmed(folder, reply)) earlier = reply;
      }
      let decision;
      if (c.settings.readback.enabled && c.settings.readback.judge) {
        const judged = await judge(c, before, prompt, readback.isPending(folder), { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.skills?.offer, readback.confirmedBefore(folder), earlier);
        ctx.calls.push(judged.result);
        decision = judged.decision ?? undefined;
        if (ctx.skills) ctx.skills.suggested = judged.skills;
      }
      // Confirmed: what the owner approved is that read-back, so it is what is kept.
      if (earlier && decision === "confirm") before = `${earlier}\n\n${before}`;
      return readback.onPrompt(c, folder, before, prompt, new Date().toISOString(), decision);
    },
    // The hold while a read-back waits; then what stands (decisions_hold, commitments_gate: standing.ts), whose stops
    // the owner's confirmed read-back releases too.
    onTool: async (c, folder, input, ctx) => {
      const tool = String(input.tool_name ?? "");
      const args = (input.tool_input ?? {}) as Record<string, unknown>;
      // The transcript: the owner's own messages since a decision are the owner's newer word on it, as the judge reads them.
      // A call the hold stops goes on when the judge finds it is earlier approved work the waiting answer doesn't touch
      // (#556: no id need be named in it).
      const held = readback.onTool(c, folder, tool, args, ctx.project, agentOf(input), new Date().toISOString(), String(input.tool_use_id ?? ""));
      if (held && !(await holdscope.release(c, ctx.root, folder, tool, args, models(ctx), ctx.calls))) return held;
      return (
        (await standing.onTool(c, ctx.root, folder, tool, args, new Date().toISOString(), models(ctx), ctx.calls, agentOf(input), String(input.transcript_path ?? "") || undefined))
      );
    },
  },
  // Rule checks before tools: a call that breaks a core rule's check is stopped, or warned about. At PermissionRequest
  // the same stops deny the permission: the owner isn't asked to permit what a core rule forbids, where the PreToolUse
  // check didn't decide (a part that failed, or ran out of time, lets the call through to the permission dialog).
  rulecheck: {
    onTool: (c, folder, input, ctx) => {
      const { stop, warn } = rulecheck.onTool(c, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, {
        folder,
        root: ctx.root,
        cwd: typeof input.cwd === "string" && input.cwd ? input.cwd : ctx.project,
      });
      return stop ?? (warn ? { warn } : null);
    },
    onPermission: (c, folder, input, ctx) =>
      rulecheck.onTool(c, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, {
        folder,
        root: ctx.root,
        cwd: typeof input.cwd === "string" && input.cwd ? input.cwd : ctx.project,
      }).stop,
  },
  // Skills: the bucket refreshed and a typed /name that isn't allowed blocked, first among the parts that read the
  // owner's message; a Skill call that isn't allowed stopped; uses recorded; the turn summed up at Stop.
  skills: {
    onPrompt: (c, folder, input, ctx) => {
      const { block, skills: found } = skills.onPrompt(c, ctx.project, ctx.home, ctx.root, folder, String(input.prompt ?? ""), new Date().toISOString());
      if (block) return { block };
      ctx.skills = { offer: skills.offer(c, found), suggested: [] };
      return "";
    },
    onTool: (c, folder, input, ctx) =>
      skills.onTool(c, ctx.root, folder, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, new Date().toISOString(), agentOf(input)),
    onAfterTool: (c, folder, input, ok, ctx) =>
      skills.onAfterTool(c, ctx.root, folder, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, ok, new Date().toISOString(), agentOf(input)),
    onStop: async (c, folder, input, ctx) => {
      skills.claudeCodeRefusals(c, ctx.root, folder, String(input.transcript_path ?? ""), new Date().toISOString());
      skills.onStop(c, ctx.root, folder, new Date().toISOString());
    },
    onEnd: async (c, folder, input, ctx) =>
      skills.claudeCodeRefusals(c, ctx.root, folder, String(input.transcript_path ?? ""), new Date().toISOString()),
  },
  // After the judge: the allowed skills it named as fitting the owner's message, and the agent told to use them.
  skill_suggest: {
    onPrompt: (c, folder, _input, ctx) => skills.onSuggested(c, ctx.root, folder, ctx.skills?.suggested ?? [], new Date().toISOString()),
  },
  record: {
    onAfterTool: (c, folder, input, ok) => record.onAfterTool(c, folder, input, ok, new Date().toISOString()),
  },
  // Change memory: the project's tree before and after each call that can change files, the exact change, the
  // approved item it is for, and the items a commit's changes carry. Last before a tool, so a stopped call takes none.
  changes: {
    onTool: (c, folder, input, ctx) => {
      changes.beforeTool(c, ctx.project, ctx.root, folder, input, new Date().toISOString(), ctx.deadlineMs);
      return null;
    },
    onAfterTool: (c, folder, input, ok, ctx) => changes.afterTool(c, ctx.project, ctx.root, folder, input, ok, new Date().toISOString(), ctx.deadlineMs),
  },
  // Subscriptions (research #564, design B; r-f5f9829f): commitments and decisions whose records name an edit, a commit
  // or a test or build outcome, brought back when it happens. Off unless settings subscriptions.enabled; given last, in the room left (below).
  subscriptions: {
    onTool: (c, folder, input, ctx) => {
      const text = subscriptions.onTool(c, ctx.root, folder, ctx.project, input);
      // The E3b experiment's stop once (settings subscriptions.experiment.stop_once, off by default) stops the call.
      if (typeof text === "object") return text.deny;
      return text ? { context: text } : null;
    },
    onPrompt: (c, folder, input, ctx) => subscriptions.onPrompt(c, ctx.root, folder, input),
    onAfterTool: (c, folder, input, ok, ctx) => subscriptions.onAfterTool(c, ctx.root, folder, input, ok, new Date().toISOString()),
  },
  // SemAtlas: the map's first build at HEAD (in the background at SessionStart), and before an edit the approved items
  // tied to the code it touches. Its steps after each change and commit ride on the change memory, which has the trees.
  // The map of the records' own project (the main checkout's folder, also for a session opened in a worktree).
  atlas: {
    onStart: (c, _folder, _input, ctx) => atlas.onStart(c, homeProject(ctx.project), ctx.root, new Date().toISOString()),
    onTool: (c, folder, input, ctx) => {
      const text = atlas.beforeTool(c, homeProject(ctx.project), ctx.root, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, folder, ctx.deadlineMs);
      return text ? { context: text } : null;
    },
  },
  // The Rules bucket, rebuilt before the owner's message is read whenever a rule file has changed.
  // The reading pass: what was said since the last pass, filed into the buckets by the batch model.
  reading: {
    onStop: async (c, folder, input, ctx) => {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const result = await readingPass(c, ctx.root, folder, session, String(input.transcript_path ?? ""), new Date().toISOString(), {
        deadlineMs: ctx.deadlineMs,
        home: ctx.home,
        host: ctx.host,
        post: ctx.post,
      }, ctx.project);
      ctx.calls.push(...result.calls);
      // Each decision of this session in the agent's words takes the changes of the turn it was said in.
      const transcript = String(input.transcript_path ?? "");
      if (transcript) linkTurnWork(ctx.root, new Map([[session, transcript]]), ctx.project);
    },
  },
  // The on-stop check: changes made while a read-back waited, and promised work left outstanding. It reports only.
  stopcheck: {
    onStop: async (c, folder, input, ctx) => {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const reply =
        typeof input.last_assistant_message === "string" ? input.last_assistant_message : lastReply(String(input.transcript_path ?? ""), pattern(c, "readback.not_owner"));
      // The sub-agents and delegates still running, from the extensions that know (the core's question
      // "stopcheck.delegated", extensions.ts): work handed to one isn't left undone. One that fails adds none.
      const asked = await askExtensions(c, ctx.root, "stopcheck.delegated", { session, folder, transcript_path: String(input.transcript_path ?? "") });
      const running = asked.flatMap((a) => (Array.isArray(a.answer) ? (a.answer as RunningAgent[]) : [])).filter((r) => r && typeof r.brief === "string");
      return stopcheck.onStop(c, ctx.project, ctx.root, folder, session, reply, new Date().toISOString(), running);
    },
    // A sub-agent's final reply, checked by the rules that apply to replies (a secret in it).
    onSubagentStop: (c, _folder, input) => stopcheck.onSubagentStop(c, typeof input.last_assistant_message === "string" ? input.last_assistant_message : ""),
  },
  // The brief: what is still live in the buckets, whole at the start, then only what is new.
  // Compaction repair: what must survive (with the owner's words not yet filed), what the summary dropped, changed or
  // reversed, delivered at the restart or before the agent's next call or with the owner's next message, whichever
  // comes first; a write using a value the summary got wrong is stopped.
  repair: {
    onPreCompact: (c, folder, input, ctx) => repair.beforeCompaction(c, ctx.root, folder, String(input.transcript_path ?? ""), new Date().toISOString(), agentOf(input)),
    onPostCompact: async (c, folder, input, ctx) => {
      const call = await repair.afterCompaction(c, ctx.root, folder, String(input.compact_summary ?? ""), new Date().toISOString(), models(ctx), agentOf(input));
      if (call) ctx.calls.push(call);
    },
    onStart: async (c, folder, input, ctx) => {
      const { text, call } = await repair.onStart(c, ctx.root, folder, String(input.source ?? ""), String(input.transcript_path ?? ""), new Date().toISOString(), models(ctx), agentOf(input));
      if (call) ctx.calls.push(call);
      return text;
    },
    onPrompt: (c, folder, input, ctx) => repair.onPrompt(c, ctx.root, folder, String(input.prompt ?? "")),
    onTool: (_c, folder, input, ctx) => repair.onTool(ctx.root, folder, String(input.tool_name ?? ""), (input.tool_input ?? {}) as Record<string, unknown>, agentOf(input)),
  },
  brief: {
    onStart: (_c, folder, _input, ctx) => brief.onStart(ctx.root, folder, new Date().toISOString()),
    onPrompt: (_c, folder, _input, ctx) => brief.onPrompt(ctx.root, folder, new Date().toISOString()),
  },
  rules: {
    onPrompt: (c, folder, input, ctx) => {
      // Which checks the owner's message sets aside for this turn (unless_asked: scoped_tests, a full run asked for).
      rulecheck.onPrompt(c, folder, ownerWords(authorPatterns(c), String(input.prompt ?? "")));
      refreshRules(ctx.project, ctx.home, ctx.root, new Date().toISOString(), c);
      return "";
    },
  },
  // The records rules (owner, 2026-11-23): a commit whose changes have no reason and a merge whose records aren't clean
  // are stopped; at Stop (a foreground hook of its own), a reply saying work is done is sent back until they're clean.
  records: {
    // A commit's named reason is checked by the judge (a model call), within the hook's time.
    onTool: (c, folder, input, ctx) =>
      records.beforeTool(c, ctx.project, ctx.root, folder, input, new Date().toISOString(), { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls),
    // The turn's reply is read for claims by the claim reader (claims.ts: the judge, the patterns as the last fallback).
    onStop: async (c, folder, input, ctx) =>
      records.onStop(c, ctx.project, ctx.root, folder, input, new Date().toISOString(), { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls),
  },
  // No stopping on a promise (foreground at Stop): a reply saying what the agent will do next, or its own work in this
  // session still outstanding, sends the turn back.
  promised: {
    onStop: async (c, folder, input, ctx) => {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const reply =
        typeof input.last_assistant_message === "string" ? input.last_assistant_message : lastReply(String(input.transcript_path ?? ""), pattern(c, "readback.not_owner"));
      return promised.onStop(c, ctx.root, folder, session, reply, { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls);
    },
  },
  // Approving the writing isn't approving what it says (foreground at Stop): work written for an item that approves
  // writing a design, plan or proposal sends the turn back until its content is put to the owner as its own read-back.
  content: {
    onStop: async (c, folder, input, ctx) => {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const reply =
        typeof input.last_assistant_message === "string" ? input.last_assistant_message : lastReply(String(input.transcript_path ?? ""), pattern(c, "readback.not_owner"));
      const since = turnStart(String(input.transcript_path ?? ""), pattern(c, "readback.not_owner"));
      return content.onStop(c, ctx.root, folder, session, reply, { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls, since);
    },
  },
  // The agent can't put words in the owner's mouth (foreground at Stop): a reply saying the owner said or asked something
  // their own messages don't say is sent back.
  attributed: {
    onStop: async (c, folder, input, ctx) => {
      const transcript = String(input.transcript_path ?? "");
      const reply = typeof input.last_assistant_message === "string" ? input.last_assistant_message : lastReply(transcript, pattern(c, "readback.not_owner"));
      return attributed.onStop(c, folder, transcript, reply, { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls);
    },
  },
  // The read-back in the same reply (foreground at Stop; #553): a reply asking the owner to approve what still needs a
  // read-back (deleting, publishing, rewriting history, overruling a decision, a choice left open), with none in it, is
  // sent back to write it, so the owner's first yes confirms it.
  upfront: {
    onStop: async (c, folder, input, ctx) => {
      const reply =
        typeof input.last_assistant_message === "string" ? input.last_assistant_message : lastReply(String(input.transcript_path ?? ""), pattern(c, "readback.not_owner"));
      return upfront.onStop(c, folder, reply, { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post }, ctx.calls, String(input.transcript_path ?? ""));
    },
  },
};

/** A warning the owner hasn't been shown yet: said where Claude Code discards hook output (SessionEnd). */
interface Kept {
  session: string;
  at: string;
  text: string;
}
const keptFile = (root: string) => join(root, "undelivered.json");

/** Keeps a warning until it can be shown to the owner (the project's ledger, so a later session shows it too). */
export function keep(root: string, session: string, text: string, now = new Date().toISOString()): void {
  const kept = load<{ items: Kept[] }>(keptFile(root), { items: [] });
  save(keptFile(root), { items: [...kept.items, { session, at: now, text }] });
}

/** The kept warnings, taken off the ledger: they are being shown now. */
function takeKept(root: string): Kept[] {
  const kept = load<{ items: Kept[] }>(keptFile(root), { items: [] }).items;
  if (kept.length) save(keptFile(root), { items: [] });
  return kept;
}

/** Where a part's model calls go, within the hook's time. */
function models(ctx: HookContext) {
  return { deadlineMs: ctx.deadlineMs, home: ctx.home, host: ctx.host, post: ctx.post };
}

/** A sub-agent's id, when the call is one of its. */
function agentOf(input: HookInput): string | undefined {
  return typeof input.agent_id === "string" && input.agent_id ? input.agent_id : undefined;
}

/** The parts hooks.json may name. */
export const PART_NAMES: string[] = Object.keys(PARTS);

/**
 * What the owner and the agent are told about model calls, and the record of them. A role with no model chosen is
 * announced once per session; every other switch, every time.
 */
function announce(root: string, folder: string, event: string, calls: RoleResult[]): string[] {
  const said: string[] = [];
  const seen = load<{ unchosen: string[] }>(join(folder, "announced.json"), { unchosen: [] });
  for (const call of calls) {
    if (call.unchosen && seen.unchosen.includes(call.role)) continue;
    if (call.unchosen) seen.unchosen.push(call.role);
    said.push(...call.announcements);
  }
  if (calls.some((c) => c.unchosen)) save(join(folder, "announced.json"), seen);
  try {
    mkdirSync(root, { recursive: true });
    const session = folder.split(/[\\/]/).pop();
    for (const call of calls) {
      const line = { at: new Date().toISOString(), event, session, ...modelsRecord(call) };
      appendFileSync(join(root, "models.jsonl"), `${JSON.stringify(line)}\n`);
    }
  } catch {
    // the record is best effort; the announcement itself still goes out
  }
  return said;
}

/**
 * One event. `background` is the second, async hook of an event (hooks.json "background"): it runs that event's
 * background parts, which Claude Code doesn't time out and the session doesn't wait for. `foreground` is a hook the
 * session waits for, for an event whose main hook runs in the background (hooks.json "foreground": Stop, so the done
 * check can send a turn back while the reading pass stays in the background).
 */
export async function handle(
  input: HookInput,
  env: NodeJS.ProcessEnv = process.env,
  post?: Post,
  options: { background?: boolean; foreground?: boolean; deadlineMs?: number; part?: number } = {},
): Promise<HookOutput> {
  const startedMs = Date.now();
  const event = String(input.hook_event_name ?? "");
  // SIEVE_PROJECT names the project when the session starts elsewhere (a T3 worktree starts one folder above it).
  const project = env.SIEVE_PROJECT || env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  let config: Config;
  try {
    config = loadConfig(project, env);
  } catch (error) {
    return { systemMessage: `Sieve could not run: ${(error as Error).message}` };
  }
  const root = stateRoot(project, config.settings.state_dir, env);
  const folder = sessionFolder(root, String(input.session_id ?? ""));
  const key = firingKey(input);
  // A part hook (`--part k`, hooks.json part_hooks) only gives part k of what this event's main hook staged (staged.ts).
  if (options.part) {
    const text = await partText(folder, event, options.part, key, startedMs, options.deadlineMs ?? deadline(config, event));
    return text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {};
  }
  const max = config.hooks.claude_code?.output_chars;
  const main = !options.background && !options.foreground;
  const agent = String(input.agent_id ?? "main");
  // After a compaction or /clear the conversation no longer holds what Sieve gave: the repeat rule starts afresh.
  if (main && (event === "PostCompact" || (event === "SessionStart" && (input.source === "compact" || input.source === "clear")))) resetRepeats(folder, agent);
  // While parts of what Sieve must deliver are still queued, a call that would change files waits: it is refused, the
  // reason carrying the next part (staged.ts). Reads and test runs go through, and carry the parts as context.
  if (main && max && event === "PreToolUse" && queued(folder)) {
    const tool = String(input.tool_name ?? "");
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    if (readback.changesFiles(tool, args, config.rules.lists["readback.read_only"], config.rules.lists["readback.read_only_powershell"], true)) {
      const note = "\n\n[Sieve: this part of what Sieve must deliver hadn't reached you yet. Read it, then make the call again.]";
      const next = takeQueued(folder, max - note.length, true).join("\n\n");
      return { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: next + note } };
    }
  }
  // This copy's records, findable from the project's other copies on this machine (copies.ts).
  try {
    if (!env.SIEVE_STATE) register(homeProject(project), root, env);
  } catch {
    // only a reader's convenience: the event itself is unaffected
  }
  const texts: string[] = [];
  /** Which part gave each of `texts` (the repeat rule applies only to the parts hooks.json names in repeat_once). */
  const givers: string[] = [];
  const plain: string[] = [];
  const problems: string[] = [];
  const reports: string[] = [];
  const home = env.HOME || env.USERPROFILE || homedir();
  const background = options.background === true;
  const foreground = options.foreground === true && !background;
  const deadlineMs = options.deadlineMs ?? (background ? backgroundDeadline(config) : deadline(config, event));
  const ctx: HookContext = { deadlineMs, home, host: env.SIEVE_HOSTNAME || hostname(), post, calls: [], project, root };
  ctx.again = (other) => handle({ ...input, hook_event_name: other }, env, post, { deadlineMs });
  const names = foreground ? (config.hooks.foreground?.[event] ?? []) : eventParts(config, event, background);
  let giver = "";
  for (const name of names) {
    while (givers.length < texts.length) givers.push(giver);
    giver = name;
    try {
      // The core's parts, then a switched-on extension's (loaded from its code only when one of its parts runs).
      const part = PARTS[name] ?? (await extensionPart<Part>(config, name));
      if (!part) throw new Error(`hooks.json names a part "${name}" that Sieve doesn't have`);
      if (event === "PreToolUse" && part.onTool) {
        const reason = await part.onTool(config, folder, input, ctx);
        if (reason && typeof reason === "object") {
          if ("context" in reason) texts.push(reason.context);
          else {
            // A warning is for the agent (additionalContext, which reaches Claude next to the tool's result) and is
            // also shown to the user (systemMessage, which Claude doesn't see): hooks.md, found live 2026-11-22.
            texts.push(reason.warn);
            reports.push(reason.warn);
          }
        } else if (reason) {
          return { hookSpecificOutput: { hookEventName: event, permissionDecision: "deny", permissionDecisionReason: reason } };
        }
      } else if (event === "UserPromptSubmit" && part.onPrompt) {
        const text = await part.onPrompt(config, folder, input, ctx);
        // Blocking: "the command doesn't run"; the reason is shown to the owner (hooks.md, "UserPromptSubmit").
        if (text && typeof text === "object" && "block" in text) return { decision: "block", reason: text.block };
        if (text && typeof text === "object") {
          texts.push(text.context);
          reports.push(text.owner);
        } else if (text) texts.push(text);
      } else if (event === "PreCompact" && part.onPreCompact) {
        const text = part.onPreCompact(config, folder, input, ctx);
        if (text) plain.push(text);
      } else if (event === "PostCompact" && part.onPostCompact) {
        await part.onPostCompact(config, folder, input, ctx);
      } else if (event === "SessionStart" && part.onStart) {
        const text = await part.onStart(config, folder, input, ctx);
        if (text && typeof text === "object") {
          texts.push(text.context);
          reports.push(text.owner);
        } else if (text) texts.push(text);
      } else if (event === "Stop" && part.onStop) {
        const text = await part.onStop(config, folder, input, ctx);
        // Blocking: "prevents Claude from stopping", the reason telling it how to go on (hooks.md, "Stop"). Only the
        // foreground hook can: a background hook's answer comes after the turn has ended.
        if (text && typeof text === "object") {
          if (foreground) return { decision: "block", reason: whole(config, folder, event, "reason", text.block) };
          reports.push(text.block);
        } else if (text) reports.push(text);
      } else if ((event === "PostToolUse" || event === "PostToolUseFailure") && part.onAfterTool) {
        // additionalContext "is added to Claude's context" beside the tool's result (hooks.md, "PostToolUse").
        const text = part.onAfterTool(config, folder, input, event === "PostToolUse", ctx);
        if (text) texts.push(text);
      } else if (event === "SessionEnd" && part.onEnd) {
        await part.onEnd(config, folder, input, ctx);
      } else if (event === "SubagentStop" && part.onSubagentStop) {
        const text = await part.onSubagentStop(config, folder, input, ctx);
        if (text) reports.push(text);
      } else if (event === "PermissionRequest" && part.onPermission) {
        const reason = part.onPermission(config, folder, input, ctx);
        // Denying: the decision object; message "tells Claude why" (hooks.md, "PermissionRequest", decision control).
        if (reason) return { hookSpecificOutput: { hookEventName: event, decision: { behavior: "deny", message: reason } } };
      }
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`);
      try {
        mkdirSync(root, { recursive: true });
        appendFileSync(join(root, "errors.log"), `${new Date().toISOString()} ${event} ${name}: ${(error as Error).stack}\n`);
      } catch {
        // nowhere to log: the system message below still says it
      }
    }
  }
  while (givers.length < texts.length) givers.push(giver);
  // The turn's marks, for finish_turn: a prompt that got through opens a turn; the end of the Stop parts closes it.
  if (!background && !foreground && (event === "UserPromptSubmit" || event === "Stop")) {
    try {
      const turn = load<Turn>(join(folder, "turn.json"), {});
      save(join(folder, "turn.json"), { ...turn, [event === "Stop" ? "stopped" : "prompt"]: new Date().toISOString() });
    } catch {
      // without the mark, SessionEnd only misses a catch-up; the event itself is unaffected
    }
  }
  // Warnings the owner was never shown (said at the end of a session, whose output Claude Code discards): shown now, at
  // the first message or session start, and only then taken off the ledger. The agent is told to repeat them, since a
  // headless run's owner reads only the agent's reply.
  if (!background && !foreground && (event === "UserPromptSubmit" || event === "SessionStart")) {
    try {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const kept = takeKept(root);
      if (kept.length) {
        const list = kept.map((k) => `${k.session === session ? "" : `(session ${k.session}, ${k.at}) `}${k.text}`).join("\n");
        reports.unshift(`Sieve kept this from the end of an earlier turn, which you weren't shown:\n${list}`);
        givers.unshift("");
        texts.unshift(`Sieve: the owner was never shown these warnings from the end of an earlier turn (Claude Code discards what hooks say when a session ends). Tell the owner in one line at the start of your reply:\n${list}`);
      }
    } catch (error) {
      problems.push(`kept warnings: ${(error as Error).message}`);
    }
  }
  const said = ctx.calls.length ? announce(root, folder, event, ctx.calls) : [];
  if (said.length) {
    givers.unshift("");
    texts.unshift(`Sieve switched models (no fallback is silent). Tell the owner in one line at the start of your reply:\n${said.join("\n")}`);
  }
  const out: HookOutput = {};
  const fit = (text: string, name: string) => whole(config, folder, event, name, text);
  // PreCompact's output is read as plain instructions for the summary, not JSON.
  if (plain.length) out.plain = fit(plain.join("\n\n"), "plain");
  // Stop takes no hookSpecificOutput; its (background) systemMessage reaches the agent on the next turn as well. Nor do
  // PreCompact and PostCompact (hooks.md lists no additionalContext for them): what PostCompact announces goes to the
  // owner as a system message, and to the agent with the compaction's correction (repair.ts).
  if (event !== "Stop" && event !== "PreCompact" && event !== "PostCompact") {
    // Record lines this agent was already given since the last compaction aren't given again (repeats.ts).
    const once = new Set(config.hooks.repeat_once ?? []);
    // Each subscription's firing is placed on its own (one call can fire several).
    for (let i = texts.length - 1; i >= 0; i--) {
      const pieces = texts[i]!.split(new RegExp(`\\n\\n(?=${subscriptions.INCLUSION_HEADER})`));
      if (pieces.length < 2) continue;
      texts.splice(i, 1, ...pieces);
      givers.splice(i, 1, ...pieces.map(() => givers[i] ?? ""));
    }
    const dedupe = (t: string, i: number) => (main && once.has(givers[i] ?? "") ? dropRepeats(folder, agent, t) : t);
    // What a subscription brings comes after everything else, only in the room left in this output: it never pushes
    // what Sieve must deliver into a later part, and what doesn't fit is named, not given (subscriptions.ts, G1, G2).
    // It is marked as given only once it is placed.
    const isInclusion = (t: string) => t.startsWith(subscriptions.INCLUSION_HEADER);
    const kept = texts.map((t, i) => (isInclusion(t) ? "" : dedupe(t, i))).filter(Boolean);
    // Parts Sieve still owes (staged.ts) fill the room after this text, so while any is queued there is none for these.
    const owed = max ? queued(folder) : false;
    let room = max ? (owed ? 0 : max - kept.join("\n\n").length) : Infinity;
    texts.forEach((t, i) => {
      if (!isInclusion(t)) return;
      const sub = t.slice(subscriptions.INCLUSION_HEADER.length).match(/s-[0-9a-f]{8}/)?.[0] ?? "";
      if (t.length + 2 <= room) {
        const given = dedupe(t, i);
        if (given) kept.push(given);
        room -= given.length + 2;
        return;
      }
      const ids = [...new Set([...t.matchAll(/\[([gqdckp]-[0-9a-f]{8})\]/g)].map((m) => m[1]!))];
      subscriptions.missed(root, sub, ids, new Date().toISOString());
      const note = `Sieve: subscription ${sub} fired, but what it brings (${ids.join(", ")}) wasn't given: no room beside what Sieve must deliver at this moment (\`sieve subscriptions\` lists it).`;
      if (note.length + 2 <= room) {
        kept.push(note);
        room -= note.length + 2;
      }
    });
    const joined = kept.join("\n\n");
    const context = main && max ? delivered(folder, event, joined, max, key, config.hooks.part_hooks?.[event] ?? 0) : fit(joined, "context");
    if (context) out.hookSpecificOutput = { hookEventName: event, additionalContext: context };
  }
  const failed = problems.length ? [`Sieve part failed (nothing it would have decided was applied): ${problems.join("; ")}`] : [];
  if (said.length || failed.length || reports.length) out.systemMessage = fit([...said, ...reports, ...failed].join("\n"), "message");
  return out;
}

/** How long the hook's parts may take: a limit a layer sets, else Claude Code's own (hooks.json, claude_code). */
// The hook's own work around the model call (start-up, reading config and state, writing the answer): measured 66-82
// ms over 8 runs on windows-host, 2026-11-21 (scratch measure-margin.mjs). 500 ms leaves room for a slower machine.
const MARGIN_MS = 500;
function deadline(config: Config, event: string): number {
  if (config.hooks.events?.[event]?.async) {
    const own = config.hooks.events[event]?.timeout_seconds ?? config.hooks.timeout_seconds;
    return own ? own * 1000 - MARGIN_MS : Infinity; // Claude Code doesn't time out background hooks
  }
  const cc = config.hooks.claude_code?.timeout_seconds ?? {};
  const seconds = config.hooks.events?.[event]?.timeout_seconds ?? config.hooks.timeout_seconds ?? cc[event] ?? cc.default;
  // The margin is the time left to write the answer before Claude Code stops the hook; without one it would discard
  // everything the hook decided.
  return seconds ? seconds * 1000 - MARGIN_MS : Infinity;
}

/** A background hook: no limit unless a layer sets one (Claude Code doesn't time out async hooks; hooks.json, claude_code). */
function backgroundDeadline(config: Config): number {
  const seconds = config.hooks.timeout_seconds;
  return seconds ? seconds * 1000 - MARGIN_MS : Infinity;
}

/**
 * The main hook's context for the agent, within Claude Code's limit (staged.ts): a text past it is given as part 1, the
 * rest by the event's part hooks or queued; queued parts that fit are added (at an event with no text of its own, at
 * least one). An event with part hooks always stages, so they never wait for a main hook that has nothing to give.
 */
const QUEUE_EVENTS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure"]);
function delivered(folder: string, event: string, text: string, max: number, key: string, partHooks: number): string {
  let out = text.length > max || partHooks > 0 ? stage(folder, event, text, max, key, partHooks) : text;
  if (QUEUE_EVENTS.has(event)) {
    const room = max - out.length - 2;
    const more = takeQueued(folder, room, !out);
    if (more.length) out = [out, ...more].filter(Boolean).join("\n\n");
  }
  return out;
}

/**
 * Text past Claude Code's limit for one field (hooks.json, claude_code.output_chars) would reach the agent as a
 * preview only. Instead the whole text is saved in the session's folder and the agent is told to read it; what fits
 * is still given directly. Nothing is cut.
 */
function whole(config: Config, folder: string, event: string, name: string, text: string): string {
  const max = config.hooks.claude_code?.output_chars;
  if (!max || text.length <= max) return text;
  const path = join(folder, `${event}-${name}-${Date.now()}.md`);
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path, text);
  } catch {
    return text; // can't save it: Claude Code keeps its own copy and a preview
  }
  const note = `\n\n[Sieve: this is longer than Claude Code passes on, so it is saved whole in ${path}. Read that file now; what is above is only its start.]`;
  return text.slice(0, max - note.length) + note;
}

/** Runs one hook: the event on stdin, the answer on stdout. The launcher (../launch.js) calls it in a sealed build. */
export async function main(): Promise<void> {
  // Node keeps compiled code between runs (in the system's temp folder): loading the TypeScript compiler, which
  // SemAtlas reads code with, took 79-81 ms without it and 30-31 ms with it (windows-host, 2026-11-21, scratch ts-load.mjs).
  try {
    enableCompileCache?.();
  } catch {
    // no cache: only slower
  }
  let input: HookInput = {};
  try {
    input = JSON.parse(readFileSync(0, "utf8") || "{}") as HookInput;
  } catch (error) {
    process.stdout.write(JSON.stringify({ systemMessage: `Sieve got input it couldn't read: ${(error as Error).message}` }));
    return;
  }
  const at = process.argv.indexOf("--part");
  const part = at >= 0 ? Number(process.argv[at + 1]) || undefined : undefined;
  const out = await handle(input, process.env, undefined, { background: process.argv.includes("--background"), foreground: process.argv.includes("--foreground"), part });
  if (typeof out.plain === "string") process.stdout.write(out.plain);
  else if (Object.keys(out).length) process.stdout.write(JSON.stringify(out));
}

if (startedDirectly(import.meta.url, process.argv[1])) void main();

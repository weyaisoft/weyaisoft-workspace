/**
 * The on-stop check (part 6 of the buckets and hook moments; owner, 2026-11-20). After each turn, in the background
 * Stop hook and after the reading pass, Sieve looks at what the turn did and reports, never blocks (an old fault sent
 * a correct answer back by blocking at Stop):
 *
 * - changes made while a read-back was waiting for the owner's yes: file edits, and shell commands that weren't
 *   read-only, that succeeded after the read-back was asked for. Each is reported once and filed under Problems &
 *   Corrections.
 * - work the agent said it would do this turn that is still outstanding, when its last reply asks the owner nothing
 *   (a reply that asks or waits for the owner has a reason to stop); work handed to a sub-agent or delegate still
 *   running (as the extensions answering "stopcheck.delegated" say) is said to be with it instead.
 * - a rule check with a reminder (`at_stop`) whose covered files the turn changed, while neither the files that
 *   satisfy it changed nor its skill was used (the documents check: code changed, no document).
 * - the rule checks that apply to replies (tools "Reply" in rules.json): a secret-looking value in the agent's last
 *   reply, and at SubagentStop in a sub-agent's (the reference's S11: the hard rule "never print a token" applies to
 *   replies too). It can't be unsaid, so it is reported, never sent back.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { pattern, type Config } from "../config.js";
import type { RunningAgent } from "../extensions.js";
import { loadBucket, type BucketItem } from "../reading.js";
import { load, save } from "../state.js";
import { loadSkills, usedSkills, type Skill } from "../skills.js";
import { readChanges } from "./changes.js";
import { approvedItems, changesFiles, prose, sessionLines, type ReadbackState } from "./readback.js";
import { changedFiles, covered, findings, isSkill, needsSkill } from "./rulecheck.js";

interface Seen {
  /** Lines of actions.jsonl already looked at. */
  actions: number;
  /** When the check last ran: commitments filed after it are this turn's. */
  lastAt: string;
}

interface Action {
  at?: string;
  tool?: string;
  ok?: boolean;
  input?: string;
  /** Set when a sub-agent made the call (record.ts). */
  agent?: unknown;
}

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * Whether a call was the agent's own change to the project: not a sub-agent's, and for file tools, a file inside the
 * project (a file written in scratch or temp changes nothing the owner approved). Found live, 2026-11-21: the report
 * came back turn after turn while sub-agents wrote their own files in scratch. Shell commands carry no single path,
 * so they still count.
 */
function ownProjectChange(project: string, a: Action): boolean {
  if (a.agent) return false;
  if (!FILE_TOOLS.has(String(a.tool ?? ""))) return true;
  const path = String(a.input ?? "");
  if (!path) return true;
  return inside(project, path);
}

/** Whether a path is a file inside the project. */
function inside(project: string, path: string): boolean {
  const rel = relative(resolve(project), resolve(project, path));
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function actions(folder: string): Action[] {
  try {
    return readFileSync(join(folder, "actions.jsonl"), "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l) as Action;
        } catch {
          return {};
        }
      });
  } catch {
    return [];
  }
}

/** Whether the agent's last reply asks the owner something or waits for their say. */
export function waitsForOwner(config: Config, reply: string): boolean {
  const text = prose(reply);
  return (
    pattern(config, "readback.mark").test(reply) || pattern(config, "readback.asks").test(text) || pattern(config, "readback.awaits").test(text)
  );
}

function list(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join("\n");
}

/**
 * The rule checks that apply to replies (checks naming "Reply" in rules.json: a secret-looking value, the reference's
 * S11): what the reply breaks, said without repeating what matched. `whose` names the reply ("the agent's last reply",
 * "the sub-agent's reply").
 */
export function replyCheck(config: Config, reply: string, whose: string): string {
  if (!reply) return "";
  const found = findings(config, "Reply", { text: reply });
  if (!found.length) return "";
  return `Sieve: ${whose} may break a rule:\n${list(found.map((f) => `${f.rule}: ${f.check.what ?? f.what}`))}`;
}

/** SubagentStop: the sub-agent's final reply, checked by the rules that apply to replies. */
export function onSubagentStop(config: Config, reply: string): string {
  return replyCheck(config, reply, "the sub-agent's reply");
}

/**
 * Words that say nothing of what a piece of work is about, left out when an item's words are looked for in a brief: plain
 * words, and how work is done rather than what it is ("test first, using a background agent", in the live items of
 * 2026-11-24, and in nearly every brief).
 */
const PLAIN = new Set(
  [
    "the and for with from that this these those into onto then than when once after before each every all any its are was were will would should could can not but has have had our your their them they what which who how why there here also only still just now it's own one two out off over under about via per",
    "test tests first fix find using use background agent agents sub delegate delegated report back real",
  ]
    .join(" ")
    .split(" "),
);

/** An item's or a brief's words, each cut to a stem (plural, -ed, -ing off), the plain ones left out. */
function stems(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? [])
    .filter((w) => w.length >= 3 && !PLAIN.has(w))
    .map((w) => {
      const cut = w.replace(/(?:ing|ed|es|s)$/, "");
      return cut.length >= 3 ? cut : w;
    });
}

/** Whether two stems are one word: the same, or the same first letters (at least four, up to five). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.min(5, a.length, b.length);
  return n >= 4 && a.slice(0, n) === b.slice(0, n);
}

/**
 * The running sub-agent or delegate an item of work is with, or undefined: its id is in the agent's description, brief
 * or the files its brief names, or most of its words are (two in three; the reading pass files items in its own words,
 * after the brief was written, so the id is often not there: checked on the live cases of 2026-11-24). Of several, the
 * one whose own description and brief hold most of them: a brief file shared by several agents tells them apart less.
 */
export function withAgent(item: Pick<BucketItem, "id" | "text">, running: RunningAgent[]): RunningAgent | undefined {
  const id = item.id.toLowerCase();
  const mine = [...new Set(stems(item.text))];
  const share = (text: string) => {
    if (!mine.length) return 0;
    const theirs = [...new Set(stems(text))];
    return mine.filter((w) => theirs.some((t) => sameWord(w, t))).length / mine.length;
  };
  let best: { r: RunningAgent; rank: number[] } | undefined;
  for (const r of running) {
    const own = `${r.what}\n${r.brief}`;
    const all = `${own}\n${r.files ?? ""}`;
    const named = !!id && all.toLowerCase().includes(id);
    const whole = share(all);
    if (!named && whole * 3 < 2) continue;
    const rank = [named ? 1 : 0, share(own), whole];
    if (!best || ahead(rank, best.rank)) best = { r, rank };
  }
  return best?.r;
}

/** Whether rank `a` comes before `b`: the first place where they differ is higher in `a`. */
function ahead(a: number[], b: number[]): boolean {
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return (a[k] ?? 0) > (b[k] ?? 0);
  return false;
}

/**
 * Stop: what the owner should know about this turn, or "". `running`: the sub-agents and delegates still running, from
 * the extensions that answer "stopcheck.delegated" (extensions.ts); work whose id or words are in one's brief is said to
 * be with it, not left undone.
 */
export function onStop(config: Config, project: string, root: string, folder: string, session: string, reply: string, now: string, running: RunningAgent[] = []): string {
  const seen = load<Seen>(join(folder, "stopcheck.json"), { actions: 0, lastAt: "" });
  const said: string[] = [];
  const broken = replyCheck(config, reply, "the agent's last reply");
  if (broken) said.push(broken);

  const all = actions(folder);
  const fresh = all.slice(Math.min(seen.actions, all.length));
  const readback = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  if (readback.pending && config.settings.readback.enabled) {
    const since = readback.pending.at;
    const readOnly = config.rules.lists["readback.read_only"];
    const ps = config.rules.lists["readback.read_only_powershell"];
    // With the change record on, what really changed project files (and wasn't put back, nor a pull) is named; a command
    // the hold let through only reading changed nothing (#555: its guess named reads as changes). Without a change
    // record for the session (switched off, or no repository to snapshot), the guess.
    const lines = config.settings.changes?.enabled && existsSync(join(folder, "changes.jsonl"))
      ? sessionLines(folder)
          .filter((c) => c.at >= since && (c.files ?? []).length && !c.put_back && !c.pull && !c.note)
          .map((c) => `${c.tool ?? ""} ${String(c.input ?? "")}`.trim())
      : fresh
          .filter((a) => a.ok === true && (a.at ?? "") >= since && changesFiles(String(a.tool ?? ""), { command: a.input ?? "" }, readOnly, ps))
          .map((a) => `${a.tool} ${String(a.input ?? "")}`);
    if (lines.length) {
      said.push(`Sieve: changes were made while a read-back was waiting for the owner's yes:\n${list(lines)}`);
      fileProblem(root, session, now, `The agent changed files while a read-back was waiting for the owner's yes (${lines.join("; ")})`);
    }
  }

  // Several items approved (owner, 2026-11-21): the report says which item each change was for.
  const last = readback.confirmed.at(-1);
  if (last && config.settings.readback.enabled) {
    const items = approvedItems(config, last.readback);
    const readOnly = config.rules.lists["readback.read_only"];
    // Found live, 2026-11-22: read-only PowerShell commands counted as changes, so the note fired on turns that changed nothing.
    const ps = config.rules.lists["readback.read_only_powershell"];
    const changed = fresh.some(
      (a) =>
        a.ok === true &&
        (a.at ?? "") >= last.at &&
        ownProjectChange(project, a) &&
        changesFiles(String(a.tool ?? ""), { command: a.input ?? "" }, readOnly, ps),
    );
    // The change record may say it already: each change of the turn tied, as it happened or by the commit that carried
    // it, to an item or to a commitment (one the agent filed for a fault, say). Then nothing is asked of the agent
    // (p-42365b12); read only when the note would otherwise be said.
    const since = [last.at, fresh.find((a) => a.at)?.at ?? ""].sort().at(-1)!;
    const recordSaysWhich = () => {
      if (!config.settings.changes?.enabled || !existsSync(join(folder, "changes.jsonl"))) return false;
      const session = basename(folder);
      const turn = readChanges(root).filter((c) => c.session === session && c.at >= since && (c.files ?? []).length && !(c as { put_back?: unknown }).put_back && !c.pull && !c.note);
      // A file added and removed again within the turn (a scratch test, say) leaves nothing behind to account for.
      const added = new Set(turn.flatMap((c) => (c.files ?? []).filter((f) => f.status === "A").map((f) => f.path)));
      const gone = new Set(turn.flatMap((c) => (c.files ?? []).filter((f) => f.status === "D" && added.has(f.path)).map((f) => f.path)));
      const left = turn.filter((c) => (c.files ?? []).some((f) => !gone.has(f.path)));
      // No change recorded in the turn: nothing in the project changed, whatever a command looked like (a command run on
      // another machine over ssh, say; c-9069b1ae). The record, not a guess from the command's text, is what counts.
      return left.every((c) => (c.for?.items ?? []).length > 0);
    };
    if (items > 1 && changed && !pattern(config, "readback.names_item").test(reply) && !recordSaysWhich()) {
      said.push(`Sieve: the agent changed files under ${items} approved items without saying which item each change was for. Say it in your next reply.`);
    }
  }

  // Skill checks with a reminder (skills mechanisms, owner 2026-11-22): the turn changed files a check covers, and
  // neither the files that satisfy it changed nor its skill was used. Only the turn's file tools carry paths.
  const turnFiles = fresh
    .filter((a) => a.ok === true && FILE_TOOLS.has(String(a.tool ?? "")) && a.input && inside(project, String(a.input)))
    .map((a) => relative(resolve(project), resolve(project, String(a.input))).replace(/\\/g, "/"));
  if (turnFiles.length) {
    const used = usedSkills(folder);
    let skills: Skill[] | null = null;
    for (const rule of (config.rules.rules ?? []).filter((r) => r.enabled !== false)) {
      for (const check of (rule.checks ?? []).filter((c) => c.at_stop && c.changed)) {
        if (check.requires_skill && used.some((u) => isSkill(u, check.requires_skill!))) continue;
        const files = covered(config, check, [...new Set(turnFiles)]);
        if (!files) continue;
        skills ??= loadSkills(root);
        said.push(`Sieve: ${rule.id}: ${check.what ?? rule.what}${changedFiles(files)}${needsSkill(config, check, skills)}`);
      }
    }
  }

  if (!waitsForOwner(config, reply)) {
    const promised = loadBucket(root, "commitments_tasks").filter(
      // Whose task it is (who), not who said it; items filed before who existed fall back to who said it.
      (i) => i.status === "outstanding" && (i.who ?? i.source.role) === "agent" && i.source.session === session && i.source.at > seen.lastAt,
    );
    // Work handed to a sub-agent or delegate still running isn't left undone (found live, 2026-11-24): said apart.
    const handed = promised.map((i) => ({ i, agent: withAgent(i, running) }));
    const left = handed.filter((h) => !h.agent).map((h) => h.i);
    const away = handed.filter((h): h is { i: BucketItem; agent: RunningAgent } => !!h.agent);
    if (left.length) {
      said.push(`Sieve: the agent stopped with work it said it would do still outstanding:\n${list(left.map((i) => `${i.text} [${i.id}]`))}`);
    }
    if (away.length) {
      said.push(`Sieve: work the agent said it would do is with a background agent still running:\n${list(away.map((h) => `${h.i.text} [${h.i.id}], with "${h.agent.what || h.agent.id}"`))}`);
    }
  }

  save(join(folder, "stopcheck.json"), { actions: all.length, lastAt: now });
  return said.join("\n\n");
}

function fileProblem(root: string, session: string, now: string, text: string): void {
  const path = join(root, "buckets", "problems_corrections.json");
  const items = loadBucket(root, "problems_corrections");
  const id = `p-${createHash("sha1").update(`${text}\n${session}\n${now}`).digest("hex").slice(0, 8)}`;
  // Open until a reading pass settles it (problems' statuses, 2026-11-24).
  const item: BucketItem = { id, text, status: "open", source: { session, role: "sieve", at: now }, history: [{ at: now, status: "open", session }] };
  save(path, { items: [...items, item] });
}

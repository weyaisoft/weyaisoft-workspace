/**
 * Decisions tied to the work that carried them out (owner, 2026-11-24, read-back item r-ed6e39db: "how are they not
 * tied to the decisions?"). An approved item's changes record its id, and a decision filed from the owner's yes to a
 * read-back reaches that work through its readback_items. Any other decision reached nothing: on this repo's records,
 * 55 of the 60 current decisions led to no code, so "where is this decision carried out?" could only be guessed by word
 * search (p-f24d9498).
 *
 * Such a decision now records the changes of its turn. One in the agent's words ("Sieve now stops any command that
 * edits a file") takes the work done before them, since the owner's last message; one in the owner's words, with no
 * read-back item behind it, the work done after them, up to the owner's next message (placed only once that message
 * exists). Each change keeps its diff and SemAtlas's ids for the code it touched, so the decision reaches that code as
 * recorded, with no guess about which code it meant. When the words were said is the time the item records (said_at,
 * kept since 2026-11-23); for an item filed before that, the first message of its session whose text holds its exact
 * words. Run after the reading pass at every Stop, for that session's decisions (hook.ts), and by `sieve tie-old` for
 * decisions filed before, each against its own session's transcript.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readChanges, readLinks, type Change, type CommitLink } from "./parts/changes.js";
import { loadBucket, saveBucket, type BucketItem } from "./reading.js";
import { run } from "./repo.js";

/**
 * The work of a decision's turn: the recorded changes made in it, the turn's bounds (`from` null: no earlier message),
 * and `brought`: the recorded changes of the commits a pull in the turn brought in (work done in another session or by
 * a delegate, committed and merged, then pulled here; found on this repo's records, 2026-11-24: d-32261283's turn held
 * four pulls and no edit).
 */
export interface TurnWork {
  changes: string[];
  how: "turn";
  from: string | null;
  to: string;
  brought?: string[];
  /**
   * The merged pull requests its words name ("merged as #445"), and the recorded changes their commits carry: a
   * decision is often reported in a later turn than its work (found on this repo's records, 2026-11-24: most of them
   * name the pull request that carried it out). A number no merge of the repository has, or whose commits carry no
   * recorded change, gives nothing.
   */
  prs?: number[];
  named?: string[];
}

/** A message of the transcript: the user's own prompt or the agent's text, with when it was written. */
interface Said {
  role: "owner" | "agent";
  at: string;
  text: string;
}

/**
 * The user's own messages and the agent's text, oldest first. A user entry counts when it holds text and isn't a tool's
 * result, a compaction summary, a meta entry Claude Code adds, or a sub-agent's (sidechain) prompt.
 */
export function transcriptMessages(transcript: string): Said[] {
  let raw = "";
  try {
    raw = readFileSync(transcript, "utf8");
  } catch {
    return [];
  }
  const out: Said[] = [];
  for (const line of raw.split("\n")) {
    if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
    let e: { type?: string; timestamp?: string; isMeta?: boolean; isCompactSummary?: boolean; isSidechain?: boolean; message?: { content?: unknown } };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if ((e.type !== "user" && e.type !== "assistant") || !e.timestamp || e.isMeta || e.isCompactSummary || e.isSidechain) continue;
    const content = e.message?.content;
    const parts = Array.isArray(content) ? (content as { type?: string; text?: string }[]) : [];
    if (e.type === "user" && parts.some((p) => p.type === "tool_result")) continue;
    const text = typeof content === "string" ? content : parts.filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n");
    if (text.trim()) out.push({ role: e.type === "user" ? "owner" : "agent", at: e.timestamp, text });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** When the user's own messages were written, oldest first. */
export const promptTimes = (transcript: string): string[] => transcriptMessages(transcript).filter((m) => m.role === "owner").map((m) => m.at);

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** When an item's words were said: its said_at, else the first message of its role in the transcript holding its exact words. */
function saidAt(d: BucketItem, messages: Said[]): string | null {
  if (d.source.said_at) return d.source.said_at;
  const quote = plain(d.quote ?? "");
  if (!quote) return null;
  return messages.find((m) => m.role === d.source.role && plain(m.text).includes(quote))?.at ?? null;
}

/** A change that is work: not a note, not unfinished, not a pull (no one's work), with files changed. */
const isWork = (c: Change) => !c.note && !c.unfinished && !c.pull && !!c.files?.length;

/** The session's changes made after `from` (null: from the start) and before `to`, both exclusive, or up to `to` with `upTo`. */
function inTurn(changes: Change[], session: string, from: string | null, to: string, upTo: boolean): Change[] {
  return changes.filter((c) => c.session === session && (from === null || c.at > from) && (upTo ? c.at <= to : c.at < to));
}

/**
 * The recorded changes the turn's pulls brought in: those carried by the commits each pull brought (git's from..to),
 * by the commit records. `commitsBetween` lists the commits; none without git.
 */
function broughtBy(turn: Change[], links: CommitLink[], commitsBetween: (from: string, to: string) => string[]): string[] {
  const pulls = turn.flatMap((c) => (c.pull ? [c.pull] : c.pulled ? [c.pulled] : []));
  if (!pulls.length) return [];
  const commits = new Set(pulls.flatMap((p) => commitsBetween(p.from, p.to)));
  return [...new Set(links.filter((l) => commits.has(l.commit)).flatMap((l) => l.changes))];
}

/**
 * The work of the turn a decision was said in, from its session's messages: in the agent's words, since the owner's last
 * message up to them; in the owner's, from them to the owner's next message. Null when it can't be placed yet.
 */
export function decisionTurn(
  d: BucketItem,
  messages: Said[],
  changes: Change[],
  links: CommitLink[] = [],
  commitsBetween: (from: string, to: string) => string[] = () => [],
  prCommits: (pr: number) => string[] = () => [],
): TurnWork | null {
  const at = saidAt(d, messages);
  if (!at) return null;
  const prompts = messages.filter((m) => m.role === "owner").map((m) => m.at);
  let from: string | null;
  let to: string;
  let turn: Change[];
  if (d.source.role === "owner") {
    const next = prompts.find((t) => t > at);
    if (!next) return null;
    [from, to, turn] = [at, next, inTurn(changes, d.source.session, at, next, false)];
  } else {
    from = prompts.filter((t) => t < at).at(-1) ?? null;
    [to, turn] = [at, inTurn(changes, d.source.session, from, at, true)];
  }
  const own = turn.filter(isWork).map((c) => c.id);
  const seen = new Set(own);
  const brought = broughtBy(turn, links, commitsBetween).filter((id) => !seen.has(id));
  brought.forEach((id) => seen.add(id));
  // The pull requests its own words name, merged: the changes their commits carry.
  const prs: number[] = [];
  const named: string[] = [];
  for (const pr of new Set([...`${d.text}\n${d.quote ?? ""}`.matchAll(/#(\d+)\b/g)].map((m) => Number(m[1])))) {
    const commits = new Set(prCommits(pr));
    const carried = links.filter((l) => commits.has(l.commit)).flatMap((l) => l.changes);
    if (!carried.length) continue;
    prs.push(pr);
    for (const id of carried) if (!seen.has(id)) (seen.add(id), named.push(id));
  }
  return { changes: own, how: "turn", from, to, ...(brought.length ? { brought } : {}), ...(prs.length ? { prs, named } : {}) };
}

/**
 * The commits each merged pull request brought into the repository (the merge and what its second parent added), by
 * the merge commits' own words ("Merge pull request #N from ..."), read once.
 */
function gitPrCommits(project: string, between: (from: string, to: string) => string[]): (pr: number) => string[] {
  let merges: Map<number, string> | null = null;
  return (pr) => {
    if (!merges) {
      merges = new Map();
      try {
        for (const line of run(project, ["log", "--merges", "--format=%H %P%x09%s"]).split(/\r?\n/)) {
          const m = /^(\S+) (\S+) (\S+)\tMerge pull request #(\d+) /.exec(line);
          if (m && !merges.has(Number(m[4]))) merges.set(Number(m[4]), `${m[2]} ${m[1]}`);
        }
      } catch {
        // no git: nothing named can be found
      }
    }
    const found = merges.get(pr);
    if (!found) return [];
    const [first, merge] = found.split(" ") as [string, string];
    return between(first, merge);
  };
}

/** The commits `to` has that `from` hasn't, newest first, read in the project; none when git can't say. */
function gitCommitsBetween(project: string): (from: string, to: string) => string[] {
  const seen = new Map<string, string[]>();
  return (from, to) => {
    const key = `${from}..${to}`;
    if (!seen.has(key)) {
      try {
        seen.set(key, run(project, ["rev-list", key]).split(/\r?\n/).filter(Boolean));
      } catch {
        seen.set(key, []);
      }
    }
    return seen.get(key)!;
  };
}

/** The decisions that still need their turn's work: none recorded, and none reached through a read-back item. */
const wanting = (d: BucketItem) => !d.work && !d.readback_items?.length && (d.source.role === "agent" || d.source.role === "owner");

/**
 * Records, on each decision of the given sessions that still needs it, the changes of its turn (an empty list when that
 * turn changed nothing: it is placed, and not looked at again). `transcripts` gives each session's transcript; a
 * session without one is left for a later run. Returns how many decisions were placed, and how many of them reach at
 * least one change.
 */
export function linkTurnWork(root: string, transcripts: Map<string, string>, project?: string, changes: Change[] = readChanges(root)): { placed: number; withWork: number } {
  const decisions = loadBucket(root, "decisions");
  if (!decisions.some(wanting)) return { placed: 0, withWork: 0 };
  const links = readLinks(root);
  const between = project ? gitCommitsBetween(project) : () => [];
  const named = project ? gitPrCommits(project, between) : () => [];
  const read = new Map<string, Said[]>();
  let placed = 0;
  let withWork = 0;
  for (const d of decisions) {
    if (!wanting(d)) continue;
    const transcript = transcripts.get(d.source.session);
    if (!transcript || !existsSync(transcript)) continue;
    if (!read.has(transcript)) read.set(transcript, transcriptMessages(transcript));
    const work = decisionTurn(d, read.get(transcript)!, changes, links, between, named);
    if (!work) continue;
    d.work = work;
    placed++;
    if (work.changes.length || work.brought?.length || work.named?.length) withWork++;
  }
  if (placed) saveBucket(root, "decisions", decisions);
  return { placed, withWork };
}

/**
 * The transcript Claude Code keeps for a session: `<session>.jsonl` in one of the project folders under its config
 * folder (CLAUDE_CONFIG_DIR, else ~/.claude). Null when none is found.
 */
export function findTranscript(session: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = env.CLAUDE_CONFIG_DIR || join(env.HOME || env.USERPROFILE || homedir(), ".claude");
  const projects = join(base, "projects");
  let dirs: string[] = [];
  try {
    dirs = readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const file = join(projects, dir, `${session}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Every session that has a decision still needing its turn's work, with its transcript where one is found. */
export function transcriptsFor(root: string, env: NodeJS.ProcessEnv = process.env): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of loadBucket(root, "decisions")) {
    if (!wanting(d) || out.has(d.source.session)) continue;
    const found = findTranscript(d.source.session, env);
    if (found) out.set(d.source.session, found);
  }
  return out;
}

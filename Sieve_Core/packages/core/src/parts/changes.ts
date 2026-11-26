/**
 * Change memory and decision-to-code links (docs/design/core-config.md, "Change memory (DIFFMEM) as part of the core"
 * and "Making decision-to-code robust"; owner approved, 2026-11-21).
 *
 * 1. The exact change of each call. Before a call that can change files (the file tools, and shell commands that
 *    aren't read-only: readback.changesFiles), the project's working tree is snapshotted, and again after it, so a
 *    shell command's real effect is kept, not just the command. Snapshots use git with Sieve's own index and object
 *    folder in the state folder (the repository's objects are only read, as alternates), so the repository's index
 *    and objects are never touched. Only the project's folder is snapshotted, also when it sits inside a bigger
 *    repository. A call that changed something gets one line in the session's changes.jsonl: the call, the trees
 *    before and after, the files, and the whole diff, with anything that looks like a secret redacted.
 * 2. Each change tied to the approved item it is for, as it happens: after a confirmed read-back, the one item it
 *    approves, or when it approves several, the item(s) the call's description names ("for 2", "item 2", "#2"), else
 *    the item the agent's words before the call name last, else "unnamed".
 * 3. Commits carry the links: when the agent runs git commit, each new commit is recorded in the state folder's
 *    links.jsonl with the items its changes were for. Recorded only: the command isn't rewritten, no git hook is
 *    installed. A commit's changes that had no item take what the commit names (its command, or the agent's words
 *    before it): an approved item's number, or an open commitment's id (owner, 2026-11-23: most of a day's changes
 *    had been tied to nothing, as a change was tied only when the agent named its item before each edit). The tie is
 *    kept in the commit's line (`tied`) and in SemAtlas's links, and readChanges gives the change it.
 * A call working in another checkout of the repository (a git worktree holding the project's folder: checkout.ts) is
 * snapshotted there, with that checkout's own index and SemAtlas map, and its commits are linked the same way; its line
 * names the checkout. A session opened in a worktree keeps its records with the main checkout's (state.ts), so its own
 * folder is such a checkout too.
 *
 * Capture and records integrity (the reference's faults, group 11; docs/reference-faults.md):
 * - Hooks running at once lose nothing: snapshots take one lock (they write into one object folder, and two processes
 *   writing the same object failed with "unable to write file ... Permission denied"), a refused rename is tried again
 *   (state.ts), and a call whose after-snapshot fails keeps its pending file, so it is closed as unfinished, not lost.
 * - A file tool's record holds its own file only: files that changed while it ran belong to calls running at the same
 *   time, or to no call, and are named apart (`elsewhere`). A shell call's record names the calls open at the same time
 *   (`overlap`), and leaves out the files those file tools wrote.
 * - A call that got PreToolUse and never a result (refused at the permission prompt, its hook killed) is closed by a
 *   later call: its line says it is unfinished, with what changed from its start until it was closed.
 * - Writes Sieve can't see are marked: a file tool's file outside the project's folder or ignored by git, and paths a
 *   command names there; a command that changed nothing Sieve covers says so.
 * - A rewrite that keeps the file's size and an older time (cp -p) is still seen: Git for Windows keeps a file's
 *   creation time as its ctime, so its index trusts size and mtime alone; files whose change time (Node's ctime, NTFS's
 *   ChangeTime) is after the last snapshot are read again.
 * - What the store keeps is recorded (`stored`) and can be cleaned (cleanStore, `sieve store --clean`). Binary content
 *   that isn't already in the repository is left out (`left_out`): its diff would hold no lines, so a short stand-in
 *   naming its size and git blob id takes its place in the snapshot.
 * - A commit is linked however the command reached its checkout: a shell call that may change files notes the HEAD of
 *   every checkout of the repository, and any that moved during the call has its commits linked (in a checkout the
 *   command's git commit didn't run in, only those its reflog says were made there).
 * - A pull is no one's work: a shell call's change that is wholly its checkout's HEAD moving with no work committed
 *   there (a pull, a plain merge, a switch to another branch, a reset) is marked `pull` (pullOf); no commit carries it
 *   and it needs no reason.
 */
import { appendFileSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { addLinks, afterCommit, atlasOn, checkoutMaps, loadLinks, loadMap, lock, recordChange, type ChangeUnit, type NewLink } from "../atlas/index.js";
import { checkoutFor, homeProject, projectHeads, type Checkout } from "../checkout.js";
import { pattern, type Config } from "../config.js";
import { findRepo, run, snapshotEnv, type Repo } from "../repo.js";
import { load, pause, RETRY_MS, save, transient } from "../state.js";
import { lastAgentTextAt, turnTextAt } from "../transcript.js";
import { itemId } from "../ids.js";
import { approvedList, bareNumbers, changesFiles, isOpen, itemIds, itemNumbers, openItems, resolveItems, UNSURE, type NamedItem, type ReadbackState, type Resolved } from "./readback.js";
import { brief, plainText, redact } from "./record.js";
import { commandDir, commandMatch } from "./rulecheck.js";

export interface FileChange {
  path: string;
  /** git's letter: A added, M modified, D deleted, R renamed, C copied, T type changed. */
  status: string;
  /** The old path of a rename or copy. */
  from?: string;
}

export interface ItemRef {
  /** The item's lasting id (readback.itemId), on records made from 2026-11-23; a commitment's or decision's own id (c-..., d-...). */
  id?: string;
  /** An approved item's number; 0 for an open commitment or a decision. */
  number: number;
  text: string;
  /**
   * "commitment": an open commitment from the Commitments & Tasks bucket, not a read-back's item. "decision": a current
   * decision from the Decisions bucket, named only where a link asks for decisions (linkNamed; never a commit's reason).
   */
  kind?: "commitment" | "decision";
  /** The number of the item (in the same read-back) this one is a step of (readback.item_parent). */
  parent?: number;
}

/** How a change's reason is named to a reader: "item 2", "commitment c-0a1b2c3d" or "decision d-0a1b2c3d". */
export const itemLabel = (i: { number: number; id?: string; kind?: string }) => (i.kind === "commitment" || i.kind === "decision" ? `${i.kind} ${i.id}` : `item ${i.number}`);

/** Which approved item(s) a change was for. */
export interface ChangeFor {
  /** When the read-back was confirmed: it identifies the read-back in the session's readback.json ("" for a commitment alone). */
  readback_at: string;
  /**
   * "only item", "description" (the call named it), "reply" (the agent's words before it), "commit" (the commit that
   * carried it named it), "unnamed", "unnumbered".
   */
  how: string;
  items: ItemRef[];
  note?: string;
}

export interface Change {
  at: string;
  /**
   * A shell call's checkout HEAD when the call began (null in a repository with no commit yet): git's times are whole
   * seconds, so this tells a commit made in the call's own second before it from one made after (records.ts).
   */
  head?: string | null;
  session: string;
  id: string;
  tool: string;
  ok: boolean;
  agent?: { id: string; type: unknown };
  action?: string;
  input: string;
  before: string;
  after: string;
  files: FileChange[];
  diff: string;
  for?: ChangeFor;
  /** SemAtlas's ids of the units (and files) the change touched, at that moment (atlas/map.ts). */
  units?: ChangeUnit[];
  /** Why the ids are missing or partial (a file mid-edit, a map rebuilt, a busy map). */
  units_note?: string;
  /** A line that only notes something (the project isn't in a git repository). */
  note?: string;
  /** The project's folder in the other checkout (git worktree) the call worked in; absent for the project itself. */
  checkout?: string;
  /** A call that got PreToolUse and never a result: why it was closed without one. */
  unfinished?: string;
  /** Files that changed while a file tool ran, which aren't its own (other calls at the same time, or none). */
  elsewhere?: string[];
  /** Other calls open while this one ran (their changes may be in a shell call's diff). */
  overlap?: string[];
  /** Paths the call wrote or named outside what Sieve records: outside the project's folder, or ignored by git. */
  outside?: { path: string; why: "outside the project" | "ignored by git" }[];
  /** "unseen": a call that may change files changed nothing inside what Sieve records. */
  coverage?: string;
  /** New content the call put in Sieve's snapshot store, by file (bytes as stored). */
  stored?: { path: string; bytes: number }[];
  /** Binary content left out of the store (a stand-in takes its place in the snapshot). */
  left_out?: { path: string; bytes: number; blob: string }[];
  /** What left_out means, in words. */
  store_note?: string;
  /**
   * The change is wholly its checkout's HEAD moving forward during the call to commits made elsewhere (a pull, or a
   * fast-forward merge): HEAD from `from` to `to`. No work of its own, so it needs no reason, and no commit carries it.
   */
  pull?: { from: string; to: string };
  /**
   * Part of the call's change was its checkout's HEAD moving forward to commits made elsewhere: these files are, before,
   * as `from` has them and, after, as `to` has them. They are no one's work and aren't in `files` or `diff`, which hold
   * the call's own work only (found live, 2026-11-24: `git pull && npm install`, npm rewriting the lock file, made the
   * whole pull reasonless work).
   */
  pulled?: { from: string; to: string; files: string[] };
}

export interface CommitLink {
  at: string;
  session: string;
  commit: string;
  subject: string;
  /** The commit's files, relative to the project. */
  files: string[];
  items: (ItemRef & { readback_at: string })[];
  /** The recorded changes (by tool call id) the commit carries. */
  changes: string[];
  /** Of those, how many had no approved item (after the ties below). */
  without_item?: number;
  /**
   * Changes that had no item and took what the commit named; `note` says how when no judge found the work fits (by
   * rule), and when the change was made before the owner approved the item.
   */
  tied?: { change: string; readback_at: string; items: ItemRef[]; note?: string }[];
  /**
   * How what the commit named was read: an item number in several open read-backs, taken from the latest; an item no
   * open read-back approves (the records check says so for a change left with no reason).
   */
  note?: string;
}

interface Pending {
  before: string;
  at: string;
  /** The call's tool_use_id (the file's name is a safe form of it). */
  id?: string;
  tool?: string;
  /** A sub-agent's id, when the call is one of its (its transcript is apart). */
  agent?: string;
  /** A file tool's file, relative to the checkout's project folder (absent when it is outside it). */
  file?: string;
  /** HEAD before a git commit command (null when the repository has no commit yet); records made before heads. */
  head?: string | null;
  /** A shell call's view of every checkout before it ran: the project's folder in each, and its HEAD. */
  heads?: Record<string, string | null>;
  /** The command names a git commit (in its own words), and the project's folder in the checkout it runs in. */
  commits?: boolean;
  commitDir?: string;
  /** The other checkout the call works in (absent: the project itself). */
  checkout?: Checkout;
  /** A shell call's place (where its git commit runs, else its folder), when that was no other checkout before it ran. */
  place?: string;
  /** Other calls open when this one started, with a file tool's file in the same checkout. */
  open?: { id: string; file?: string }[];
}

const PENDING = "changes-pending";
const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * How long a call may go without a result before a later call closes it as unfinished, when the transcript can't say
 * whether it is still running: the longest a call that takes a snapshot can run. Those are the file tools (instant)
 * and Bash and PowerShell, whose own timeout is at most 600000 ms (Claude Code's Bash tool: "timeout ... max 600000").
 * With the transcript, a call is closed as soon as its result is there without its PostToolUse, and never while its
 * request is there without a result (waiting at the permission prompt, or running).
 */
export const UNFINISHED_AFTER_MS = 600_000;

/**
 * The project's repository, found once per session (kept in the session folder). Outside a repository, one note goes
 * into changes.jsonl and nothing else happens; it is looked for again next time, in case one was made.
 */
function repoFor(project: string, root: string, folder: string, now: string): Repo | null {
  const file = join(folder, "changes-repo.json");
  const known = load<{ project?: string; repo?: Repo | null; noted?: boolean }>(file, {});
  if (known.project === project && known.repo) return known.repo;
  const repo = findRepo(project, root);
  // The file is only a cache: a failure to write it (another hook writing it at the same moment) loses nothing.
  const cache = (data: object) => {
    try {
      save(file, data);
    } catch {
      // looked for again next time
    }
  };
  if (repo) {
    cache({ project, repo });
    return repo;
  }
  if (!(known.project === project && known.noted)) {
    append(join(folder, "changes.jsonl"), {
      at: now,
      note: `The project (${project}) is not in a git repository (or git can't be run), so Sieve keeps no exact changes for it.`,
    });
    cache({ project, repo: null, noted: true });
  }
  return null;
}

/** A binary file whose content a snapshot left out of the store: its stand-in names its size and git blob id. */
export interface LeftOut {
  path: string;
  bytes: number;
  blob: string;
}

/** git's own test for binary content: a NUL in the first 8000 bytes (xdiff-interface.c, buffer_is_binary). */
const FIRST_FEW_BYTES = 8000;

/** The size of a regular file whose start holds a NUL (binary, as git judges it), else null. */
function binarySize(path: string): number | null {
  let fd: number | null = null;
  try {
    const st = lstatSync(path);
    if (!st.isFile()) return null;
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(Math.min(FIRST_FEW_BYTES, st.size));
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, n).includes(0) ? st.size : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** git's failures that come from another process holding a file at that moment (Windows), worth one more try. */
const transientGit = (error: unknown) =>
  /unable to write|Permission denied|being used by another process|unable to create '[^']*\.lock'|EBUSY|EPERM|EACCES/i.test(String((error as Error).message));

/**
 * The project's working tree as a git tree id. The index is Sieve's own, kept between calls so unchanged files aren't
 * read again; each call works on its own copy. Snapshots take one lock while they write (all write into one object
 * folder), waiting at most until `until` (the hook's own time limit), and then go ahead without it.
 */
export function snapshot(project: string, root: string, repo: Repo, tag: string, checkout: string | null = null, until = Infinity): string {
  return takeSnapshot(project, root, repo, tag, checkout, until).tree;
}

export function takeSnapshot(project: string, root: string, repo: Repo, tag: string, checkout: string | null = null, until = Infinity): { tree: string; leftOut: LeftOut[] } {
  mkdirSync(join(root, "snapshots", "objects"), { recursive: true });
  const release = lock(root, until, "snapshot-lock");
  try {
    const retryUntil = Math.min(until, Date.now() + RETRY_MS);
    for (;;) {
      try {
        return snapshotOnce(project, root, repo, tag, checkout);
      } catch (error) {
        if (!transientGit(error) || Date.now() >= retryUntil) throw error;
        pause(25);
      }
    }
  } finally {
    release?.();
  }
}

function snapshotOnce(project: string, root: string, repo: Repo, tag: string, checkout: string | null): { tree: string; leftOut: LeftOut[] } {
  const store = join(root, "snapshots");
  // Each checkout keeps its own index (all share one object folder, so their trees can be compared).
  const shared = join(store, checkout ? `index-${checkout}` : "index");
  const own = join(store, `index.${process.pid}.${tag}`);
  const start = new Date();
  // When the shared index was taken (its time is set to the start of the snapshot that wrote it).
  let since = 0;
  try {
    if (existsSync(shared)) {
      since = statSync(shared).mtimeMs;
      copyFileSync(shared, own);
    }
  } catch {
    since = 0; // no copy: this snapshot starts from an empty index, which only makes it slower
  }
  try {
    const env = snapshotEnv(root, repo, own);
    const exclude = repo.exclude ? [`:(exclude)${repo.exclude}`] : [];
    // H: in the index; C: changed by size or time; ?: new, not ignored.
    const listed = run(project, ["-c", "core.quotepath=false", "ls-files", "-z", "-t", "-c", "-m", "-o", "--exclude-standard", "--", ".", ...exclude], env).split("\0");
    const tracked: string[] = [];
    const candidates = new Set<string>();
    for (const entry of listed) {
      if (entry.length < 3) continue;
      const path = entry.slice(2);
      if (entry[0] === "H" || entry[0] === "S") tracked.push(path);
      else if (entry[0] === "C" || entry[0] === "?") candidates.add(path);
    }
    // Files changed since the last snapshot whatever their size and mtime say (cp -p): read again.
    const forced: string[] = [];
    if (since) {
      for (const path of tracked) {
        if (candidates.has(path)) continue;
        try {
          if (statSync(join(project, path)).ctimeMs >= since) forced.push(path);
        } catch {
          // gone: git add -A sees that itself
        }
      }
      if (forced.length) run(project, ["update-index", "-z", "--force-remove", "--stdin"], env, `${forced.join("\0")}\0`);
    }
    for (const path of forced) candidates.add(path);
    // Binary content not already in the repository is left out of the store: a stand-in takes its place.
    const leftOut: LeftOut[] = [];
    const binaries = [...candidates].flatMap((path) => {
      if (path.includes("\n")) return [];
      const bytes = binarySize(join(project, path));
      return bytes === null ? [] : [{ path, bytes }];
    });
    if (binaries.length) {
      // Whole paths: hash-object reads --stdin-paths from the repository's top, not from the project's folder.
      const blobs = run(project, ["hash-object", "--stdin-paths"], env, `${binaries.map((b) => resolve(project, b.path)).join("\n")}\n`).split(/\r?\n/).filter(Boolean);
      const known = run(project, ["cat-file", "--batch-check"], env, `${blobs.join("\n")}\n`).split(/\r?\n/).filter(Boolean);
      binaries.forEach((b, i) => {
        const blob = blobs[i];
        if (blob && known[i]?.endsWith(" missing")) leftOut.push({ ...b, blob });
      });
    }
    const pathspecs = [".", ...exclude, ...leftOut.map((l) => `:(exclude,literal)${l.path}`)];
    run(project, ["-c", "core.safecrlf=false", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], env, `${pathspecs.join("\0")}\0`);
    if (leftOut.length) {
      const entries = leftOut.map((l) => {
        const text = `Sieve left out this binary file's content (not kept in its snapshot store): ${l.bytes} bytes, git blob ${l.blob}.\n`;
        const stand = run(project, ["hash-object", "-w", "--stdin"], env, text).trim();
        let mode = "100644";
        try {
          if (process.platform !== "win32" && statSync(join(project, l.path)).mode & 0o100) mode = "100755";
        } catch {
          // the plain mode
        }
        return `${mode} ${stand}\t${repo.prefix}${l.path}\0`;
      });
      run(project, ["update-index", "-z", "--index-info"], env, entries.join(""));
    }
    const tree = run(project, ["write-tree", ...(repo.prefix ? [`--prefix=${repo.prefix}`] : [])], env).trim();
    try {
      utimesSync(own, start, start);
      renameSync(own, shared);
    } catch {
      // another call is reading the shared index: it stays as it was
    }
    return { tree, leftOut };
  } finally {
    rmSync(own, { force: true });
  }
}

/** Limits a diff to some paths of the trees (they are the project's folder), or to all but some. */
const only = (paths: string[]) => paths.map((p) => `:(top,literal)${p}`);
const allBut = (paths: string[]) => (paths.length ? [":(top)", ...paths.map((p) => `:(top,exclude,literal)${p}`)] : []);

function files(project: string, root: string, repo: Repo, before: string, after: string, limit: string[] = []): (FileChange & { blob: string })[] {
  const env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  const words = run(project, ["diff-tree", "-r", "-z", "-M", "--raw", "--no-abbrev", before, after, ...(limit.length ? ["--", ...limit] : [])], env).split("\0");
  const out: (FileChange & { blob: string })[] = [];
  for (let i = 0; i < words.length; ) {
    const head = words[i++] ?? "";
    if (!head.startsWith(":")) continue;
    const [, , , blob = "", status = ""] = head.slice(1).split(" ");
    const letter = status[0] as string;
    if (letter === "R" || letter === "C") {
      const from = words[i++] ?? "";
      out.push({ path: words[i++] ?? "", status: letter, from, blob });
    } else {
      out.push({ path: words[i++] ?? "", status: letter, blob });
    }
  }
  return out;
}

function diff(project: string, root: string, repo: Repo, before: string, after: string, limit: string[] = []): string {
  const env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  return run(project, ["-c", "core.quotepath=false", "diff-tree", "-r", "-p", "-M", "--no-color", "--no-ext-diff", "--no-textconv", before, after, ...(limit.length ? ["--", ...limit] : [])], env);
}

/** The new content of a change's files that sits in Sieve's own store (not the repository's), with its stored size. */
function storedOf(root: string, changed: { path: string; blob: string }[]): { path: string; bytes: number }[] {
  return changed.flatMap((f) => {
    if (!/^[0-9a-f]{40,64}$/.test(f.blob) || /^0+$/.test(f.blob)) return [];
    try {
      return [{ path: f.path, bytes: statSync(join(root, "snapshots", "objects", f.blob.slice(0, 2), f.blob.slice(2))).size }];
    } catch {
      return []; // in the repository's objects, or packed: nothing new kept
    }
  });
}

function head(project: string): string | null {
  try {
    return run(project, ["rev-parse", "-q", "--verify", "HEAD"]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * git's words for a move of HEAD that made a commit in the checkout (a reflog subject): a commit (also an amend, an
 * initial commit, a merge's commit), a merge made here, a cherry-pick, a revert, a patch applied, a commit a rebase
 * replayed. Not made here: a pull's or a merge's fast-forward, a reset, a checkout. git writes these words itself, in
 * English whatever the language it speaks (refs.c, builtin/*.c: reflog messages are never translated).
 */
const MADE_HERE = /^(commit|cherry-pick|revert|am)\b|^(pull|rebase)\b[^:]*\((pick|continue|squash|fixup|reword|edit)\)|: Merge made by/;

/**
 * HEAD's moves in a checkout during a call, newest first, from the checkout's own reflog (each git worktree keeps its
 * own): back to the move that brought HEAD to `was` (HEAD when the call started), and never before the call's start.
 * The reflog's times are whole seconds, so a move in the second the call started is told apart by `was`: the moves
 * before it (a commit made just before the call) end there. Null when the reflog holds none: git keeps none there
 * (core.logAllRefUpdates off), or HEAD didn't move.
 */
function headMoves(dir: string, since: string, was: string | null): Move[] | null {
  const from = Math.floor(Date.parse(since) / 1000);
  const moves: Move[] = [];
  for (const m of reflog(dir) ?? []) {
    if (m.time < from || m.sha === was) break;
    moves.push(m);
  }
  return moves.length ? moves : null;
}

/** A move of HEAD in a checkout's reflog: the commit it moved to, when (whole seconds), and git's words for it. */
interface Move {
  sha: string;
  time: number;
  what: string;
}

/** A checkout's reflog of HEAD, newest first; null when git keeps none there or can't read it. */
function reflog(dir: string): Move[] | null {
  let out = "";
  try {
    out = run(dir, ["log", "-g", "--date=unix", "--format=%H%x09%gd%x09%gs", "HEAD"]);
  } catch {
    return null;
  }
  const moves: Move[] = [];
  for (const line of out.split(/\r?\n/)) {
    const [sha = "", at = "", ...what] = line.split("\t");
    const time = Number(/\{(\d+)\}/.exec(at)?.[1]);
    if (sha && Number.isFinite(time)) moves.push({ sha, time, what: what.join("\t") });
  }
  return moves.length ? moves : null;
}

/**
 * A merge commit that is exactly git's own automatic merge of its parents: it brings commits made elsewhere in and adds
 * no work (2026-11-24: `git merge --no-edit origin/main` in a pull request's worktree). A merge whose tree differs
 * from that (a conflict resolved by hand, an edit made in the merge) is work of its own.
 */
export function plainMerge(dir: string, sha: string): boolean {
  try {
    const parents = run(dir, ["show", "-s", "--format=%P", sha]).trim().split(/\s+/).filter(Boolean);
    if (parents.length !== 2) return false;
    const tree = run(dir, ["show", "-s", "--format=%T", sha]).trim();
    // --write-tree exits 1 on a conflict, so run() throws and the merge counts as its own work.
    const auto = run(dir, ["merge-tree", "--write-tree", parents[0]!, parents[1]!]).trim().split(/\r?\n/)[0];
    return Boolean(tree) && auto === tree;
  } catch {
    return false;
  }
}

/**
 * For a merge commit, the files (repository paths, as the records keep them, relative to the project folder) whose
 * content differs from git's automatic merge of its parents: the merge's own work. Null for a commit that isn't a
 * two-parent merge, or when git can't tell. (Moved here from records.ts, 2026-11-26, so a merge's record can be made
 * with it too: linkCommits.)
 */
export function mergeOwnFiles(dir: string, sha: string): Set<string> | null {
  try {
    const parents = run(dir, ["show", "-s", "--format=%P", sha]).trim().split(/\s+/).filter(Boolean);
    if (parents.length !== 2) return null;
    let auto: string;
    try {
      auto = run(dir, ["merge-tree", "--write-tree", parents[0]!, parents[1]!]).trim().split(/\r?\n/)[0] ?? "";
    } catch (e) {
      // A conflict: git still writes the tree (with conflict markers) as the first line of its output.
      auto = String((e as { stdout?: string }).stdout ?? "").trim().split(/\r?\n/)[0] ?? "";
    }
    if (!/^[0-9a-f]{40,64}$/.test(auto)) return null;
    const prefix = run(dir, ["rev-parse", "--show-prefix"]).trim();
    const changed = run(dir, ["diff", "--name-only", auto, sha]).split(/\r?\n/).filter(Boolean);
    return new Set(changed.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)));
  } catch {
    return null;
  }
}

/**
 * A commit's files, relative to the project's folder; a merge's, those it changed against its first parent (git shows
 * a merge none by default; the option is git 2.31's, and an older git falls back to that).
 */
function commitFiles(dir: string, commit: string): string[] {
  const names = ["diff-tree", "--root", "-r", "--no-commit-id", "--name-only", "-z", "--relative"];
  let listed: string;
  try {
    listed = run(dir, [...names, "--diff-merges=first-parent", commit]);
  } catch {
    listed = run(dir, [...names, commit]);
  }
  return listed.split("\0").filter(Boolean);
}

/** A move that made work in the checkout: a commit made there, other than a plain merge of commits made elsewhere. */
const madeHere = (dir: string, m: Pick<Move, "sha" | "what">) => MADE_HERE.test(m.what) && !plainMerge(dir, m.sha);

/** A commit's tree of the project's folder (the tree a snapshot is compared with). */
const treeOf = (repo: Repo, sha: string) => (repo.prefix ? `${sha}:${repo.prefix.replace(/\/+$/, "")}` : `${sha}^{tree}`);

/** Whether every one of the paths is, in `before`, as `was` has it and, in `after`, as `now` has it (pulledFiles: whether `now` descends from `was` doesn't matter). */
function asHeadsHaveIt(here: string, root: string, repo: Repo, was: string, now: string, before: string, after: string, paths: string[]): boolean {
  if (!commits(here, was, now)) return false;
  const limit = only(paths);
  return !files(here, root, repo, before, treeOf(repo, was), limit).length && !files(here, root, repo, after, treeOf(repo, now), limit).length;
}

/**
 * Whether a call's change in a checkout is wholly that checkout's HEAD moving during the call, from `was` to `now`,
 * with no work committed there: a pull, a fast-forward, a plain merge of commits made elsewhere, a switch to another
 * branch, or a reset. Every file the change touched is, before, as `was` has it and, after, as `now` has it; and no
 * work was committed in the checkout meanwhile (its reflog; with none kept, every commit brought in is older than the
 * call, or a plain merge). Found live, 2026-11-24: pulls of merged pull requests, a long call during which one was
 * pulled, a merge of main into a pull request's branch, and a switch to a branch that didn't descend from the one
 * before were taken as reasonless work.
 */
function pullOf<F extends FileChange>(here: string, root: string, repo: Repo, was: string | null | undefined, now: string | null, start: string, before: string, after: string, changed: F[]): { from: string; to: string; pulled: F[] } | null {
  const pathsOf = (f: FileChange) => (f.from ? [f.path, f.from] : [f.path]);
  const paths = changed.flatMap(pathsOf);
  if (!was || !now || was === now || !paths.length) return null;
  const moves = headMoves(here, start, was);
  if (moves) {
    if (moves.some((m) => madeHere(here, m))) return null;
  } else {
    const from = Math.floor(Date.parse(start) / 1000);
    const made = run(here, ["log", "--format=%H %ct", `${was}..${now}`]).split(/\r?\n/).filter(Boolean).map((l) => l.split(" "));
    if (made.some(([sha = "", t]) => Number(t) >= from && !plainMerge(here, sha))) return null;
  }
  // Each file is the pull's when it is, before, as `was` has it and, after, as `now` has it; any other is the call's.
  const names = new Set(pulledFiles(here, root, repo, was, now, before, after, changed));
  const pulled = changed.filter((f) => names.has(f.path));
  return pulled.length ? { from: was, to: now, pulled } : null;
}

/**
 * A recorded change, written before changes were marked as pulls, that pullOf would have marked: found from its
 * checkout's reflog, as its HEAD then was not recorded. `now` is HEAD when the call ended; `was` is any HEAD before it,
 * back to the move before the call could have started, with no work committed in between. A call can't have started
 * longer ago than UNFINISHED_AFTER_MS (the longest a Bash or PowerShell call can run).
 */
function pullAfter(dir: string, root: string, repo: Repo, c: Change, moves: Move[]): { from: string; to: string; files?: string[] } | null {
  const end = Math.floor(Date.parse(c.at) / 1000);
  const bound = Math.floor((Date.parse(c.at) - UNFINISHED_AFTER_MS) / 1000);
  const paths = c.files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]));
  // HEAD at the call's end is the newest move at or before that second. The reflog keeps whole seconds, so a commit
  // made in the checkout in the very second the call ended may have come just after it (found 2026-11-24: the test of
  // this repair failed 2 runs in 3 when the next commit fell in that second). Such a move is tried as HEAD at the end
  // first, then passed over; a commit that really was the call's work still stops the mark, since the change's files
  // then aren't as the earlier HEAD has them.
  for (let i = moves.findIndex((m) => m.time <= end); i >= 0 && i < moves.length; i++) {
    const now = moves[i] as Move;
    if (now.time < bound) return null; // HEAD didn't move while the call could have run
    const found = pullFrom(dir, root, repo, c, moves, i, bound, paths);
    if (found) return found;
    if (!(now.time === end && madeHere(dir, now))) return null;
  }
  return null;
}

/** pullAfter's search from HEAD at the call's end (`moves[i]`) back through the moves the call could have spanned. */
function pullFrom(dir: string, root: string, repo: Repo, c: Change, moves: Move[], i: number, bound: number, paths: string[]): { from: string; to: string; files?: string[] } | null {
  const now = moves[i] as Move;
  let part: { from: string; to: string; files: string[] } | null = null;
  for (let j = i + 1; j < moves.length; j++) {
    if (madeHere(dir, moves[j - 1] as Move)) break;
    const was = moves[j] as Move;
    if (was.sha !== now.sha) {
      if (asHeadsHaveIt(dir, root, repo, was.sha, now.sha, c.before, c.after, paths)) return { from: was.sha, to: now.sha };
      // Part of it a pull (the files as the two HEADs have them), the rest the call's own work: the first such pair.
      if (!part) {
        const files = pulledFiles(dir, root, repo, was.sha, now.sha, c.before, c.after, c.files);
        if (files.length) part = { from: was.sha, to: now.sha, files };
      }
    }
    if (was.time < bound) break;
  }
  return part;
}

/**
 * The files of a change that are, before, as `was` has them and, after, as `now` has them. Whether `now` descends from
 * `was` doesn't matter (a switch to another branch, a reset): a commit's changes are measured against HEAD, so what
 * HEAD's move did to the files can never reach one (found by the meaning agent, 2026-11-24: a switch to a branch that
 * didn't descend from the one before was recorded as work, and the next commit there carried main's changes).
 */
function pulledFiles(here: string, root: string, repo: Repo, was: string, now: string, before: string, after: string, changed: FileChange[]): string[] {
  const pathsOf = (f: FileChange) => (f.from ? [f.path, f.from] : [f.path]);
  if (!commits(here, was, now)) return [];
  const limit = only(changed.flatMap(pathsOf));
  const off = new Set([...files(here, root, repo, before, treeOf(repo, was), limit), ...files(here, root, repo, after, treeOf(repo, now), limit)].flatMap(pathsOf));
  return changed.filter((f) => !pathsOf(f).some((p) => off.has(p))).map((f) => f.path);
}

/**
 * Whether git still has each of these commits (a reflog can name one since collected). Any other failure to read
 * (the snapshots' store gone, say) is thrown, not taken as "no pull": a repair run would otherwise withdraw every
 * repair it made (seen 2026-11-24 with a first draft of this change that caught every failure, run on a copy of the
 * records made without the store).
 */
function commits(here: string, ...shas: string[]): boolean {
  try {
    for (const sha of shas) run(here, ["cat-file", "-e", `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Records repaired after the fact (repairPulls): a change marked as a pull, or a change taken off a commit's record;
 * or, with `withdraw`, such a repair taken back (a later run no longer finds it).
 */
interface Repair {
  at: string;
  change: string;
  how: string;
  pull?: { from: string; to: string };
  /** Part of the change was a pull: these files are taken off its work (Change.pulled). */
  pulled?: { from: string; to: string; files: string[] };
  commit?: string;
  /** The change is added to the commit's record (a merge recorded with no files), not taken off it. */
  add?: boolean;
  withdraw?: boolean;
}
const REPAIRS = "repairs.jsonl";
const repairKey = (r: Pick<Repair, "commit" | "change" | "add">) => (r.commit ? `${r.add ? "add" : "off"}\0${r.commit}\0${r.change}` : `pull\0${r.change}`);

/** The repairs in force: each one as last written, less those withdrawn since. */
function activeRepairs(root: string): Map<string, Repair> {
  const out = new Map<string, Repair>();
  for (const r of jsonLines<Repair>(join(root, REPAIRS))) {
    if (r.withdraw) out.delete(repairKey(r));
    else out.set(repairKey(r), r);
  }
  return out;
}

/**
 * Repairs records written before changes were marked as pulls (found live, 2026-11-24: commit 6c562925 carried the
 * main checkout's pulls and failed every records check). A recorded shell change that pullOf would have marked is
 * marked now; and a change a commit's record carried is taken off it when it is a pull, or when it was made in a
 * checkout whose reflog, reaching back to the change, shows that commit never made there. A checkout is read only
 * while it is still a worktree of the repository: a removed worktree's folder left behind inside the main checkout
 * reads the main checkout's reflog (found live, 2026-11-24: the first run took 1,116 changes off their own commits).
 * Each run works from the records as written and writes what differs from the repairs in force: new ones, and
 * withdrawals of earlier ones it no longer finds. Kept in repairs.jsonl, read by readChanges and readLinks.
 */
export function repairPulls(root: string, project: string, now = new Date().toISOString()): { pulls: number; partly: number; dropped: number; added: number; withdrawn: number } {
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return { pulls: 0, partly: 0, dropped: 0, added: 0, withdrawn: 0 };
  }
  const changes = sessions.flatMap((s) => sessionChanges(join(root, s), s));
  const byId = new Map(changes.map((c) => [c.id, c]));
  const places = new Map<string, string | null>();
  // The folder a change's reflog is read in: the project's, or its worktree's while it is still one.
  const placeOf = (c: Change): string | null => {
    if (!c.checkout) return project;
    if (!places.has(c.checkout)) {
      const co = existsSync(c.checkout) ? checkoutFor(project, c.checkout) : null;
      places.set(c.checkout, co?.key && samePlace(co.project, c.checkout) ? c.checkout : null);
    }
    return places.get(c.checkout) ?? null;
  };
  const logs = new Map<string, Move[] | null>();
  const logOf = (dir: string) => {
    if (!logs.has(dir)) logs.set(dir, reflog(dir));
    return logs.get(dir) ?? null;
  };
  const repos = new Map<string, Repo | null>();
  const wanted = new Map<string, Repair>();
  const pulls = new Map<string, { from: string; to: string }>();
  for (const c of changes) {
    if (c.pull) pulls.set(c.id, c.pull);
    if (c.pull || c.pulled || c.note || c.unfinished || !isShell(c.tool) || !c.files?.length || !c.before || !c.after) continue;
    const dir = placeOf(c);
    const moves = dir ? logOf(dir) : null;
    if (!dir || !moves) continue;
    if (!repos.has(dir)) repos.set(dir, findRepo(dir, root));
    const repo = repos.get(dir);
    const found = repo ? pullAfter(dir, root, repo, c, moves) : null;
    if (!found) continue;
    if (found.files) {
      const r: Repair = { at: now, change: c.id, how: "partly a pull, marked later: these files came in with commits made elsewhere", pulled: { from: found.from, to: found.to, files: found.files } };
      wanted.set(repairKey(r), r);
      continue;
    }
    const pull = { from: found.from, to: found.to };
    pulls.set(c.id, pull);
    const r: Repair = { at: now, change: c.id, how: "a pull, marked later: commits made elsewhere coming in", pull };
    wanted.set(repairKey(r), r);
  }
  for (const l of jsonLines<CommitLink>(join(root, "links.jsonl"))) {
    for (const id of l.changes) {
      const c = byId.get(id);
      if (!c) continue;
      const dir = placeOf(c);
      const moves = dir ? logOf(dir) : null;
      const covers = !!moves && (moves.at(-1)?.time ?? Infinity) <= Math.floor(Date.parse(c.at) / 1000);
      const notMade = covers && !moves.some((m) => m.sha === l.commit && MADE_HERE.test(m.what));
      const why = pulls.has(id) ? "it is a pull" : notMade ? `it was made in ${String(dir).replace(/\\/g, "/")}, where the commit wasn't made` : null;
      if (!why) continue;
      const r: Repair = { at: now, commit: l.commit, change: id, how: `taken off the commit's record: ${why}` };
      wanted.set(repairKey(r), r);
    }
  }
  // A merge recorded with no files (git showed a merge none until 2026-11-24): the session's changes it carries are
  // those made in the checkout whose reflog shows the merge committed there, since the work committed there before it,
  // touching its files (against its first parent), and carried by no other record.
  const rawLinks = jsonLines<CommitLink>(join(root, "links.jsonl"));
  // Carried by a record after this run's drops: the old code also linked the commits a merge brought in, which took the
  // merge's own changes (live, 2026-11-24: c5ab08b2, brought in by e508b678, carried its conflict's resolution).
  const carried = new Set(rawLinks.flatMap((l) => l.changes.filter((id) => !wanted.has(repairKey({ commit: l.commit, change: id })))));
  for (const l of rawLinks) {
    if (l.files.length || l.changes.length) continue;
    let files: string[] = [];
    try {
      if (run(project, ["show", "-s", "--format=%P", l.commit]).trim().split(/\s+/).length === 2) files = commitFiles(project, l.commit);
    } catch {
      continue; // the commit isn't here
    }
    if (!files.length) continue;
    const set = new Set(files);
    for (const c of changes) {
      if (c.session !== l.session || pulls.has(c.id) || carried.has(c.id) || c.note || !c.files?.length || c.at > l.at) continue;
      if (!c.files.some((f) => set.has(f.path) || (f.from !== undefined && set.has(f.from)))) continue;
      const dir = placeOf(c);
      const moves = dir ? logOf(dir) : null;
      const at = moves?.findIndex((m) => m.sha === l.commit && madeHere(dir as string, m)) ?? -1;
      if (!moves || at < 0) continue;
      const before = moves.slice(at + 1).find((m) => madeHere(dir as string, m));
      if (before && Math.floor(Date.parse(c.at) / 1000) < before.time) continue;
      const r: Repair = { at: now, commit: l.commit, change: c.id, add: true, how: "added to the commit's record: the merge's own change, which its record (no files) missed" };
      wanted.set(repairKey(r), r);
    }
  }
  const active = activeRepairs(root);
  const lines: Repair[] = [...wanted].filter(([k]) => !active.has(k)).map(([, r]) => r);
  // A repair is withdrawn only when this run could look again and didn't find it: one whose change was made in a
  // checkout whose reflog can't be read any more (a worktree since removed) stays, since nothing now says it was wrong
  // (found 2026-11-24 on a copy of this repo's records: 18 repairs made while their worktrees existed were withdrawn).
  const readable = (id: string) => {
    const c = byId.get(id);
    const dir = c ? placeOf(c) : null;
    return !!dir && !!logOf(dir);
  };
  const withdrawn = [...active].filter(([k, r]) => !wanted.has(k) && readable(r.change)).map(([, r]) => ({ at: now, change: r.change, ...(r.commit ? { commit: r.commit } : {}), ...(r.add ? { add: true } : {}), how: "withdrawn: a later run no longer finds it", withdraw: true }));
  if (lines.length || withdrawn.length) {
    mkdirSync(root, { recursive: true });
    appendFileSync(join(root, REPAIRS), [...lines, ...withdrawn].map((l) => `${JSON.stringify(l)}\n`).join(""));
  }
  return { pulls: lines.filter((r) => r.pull).length, partly: lines.filter((r) => r.pulled).length, dropped: lines.filter((r) => r.commit && !r.add).length, added: lines.filter((r) => r.add).length, withdrawn: withdrawn.length };
}

function append(path: string, line: object): void {
  mkdirSync(join(path, ".."), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_");
const norm = (p: string) => {
  const r = resolve(p).replace(/\\/g, "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
};
const isShell = (tool: string) => tool === "Bash" || tool === "PowerShell";

/** The calls whose before-snapshot waits for their result (by their file's safe id). */
function pendingIds(folder: string): string[] {
  try {
    return readdirSync(join(folder, PENDING))
      .filter((n) => n.endsWith(".json"))
      .map((n) => n.slice(0, -5));
  } catch {
    return [];
  }
}

/** A path relative to a folder, when it is inside it (forward slashes); null outside. */
function inside(base: string, path: string): string | null {
  const rel = relative(resolve(base), resolve(base, path));
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel.replace(/\\/g, "/") : null;
}

/** A file tool's file. */
function fileTarget(tool: string, args: Record<string, unknown>): string | null {
  if (!FILE_TOOLS.has(tool)) return null;
  const file = args.file_path ?? args.notebook_path;
  return typeof file === "string" && file ? file : null;
}

/** PreToolUse: the tree before a call that can change files. Never stops the call. */
export function beforeTool(config: Config, project: string, root: string, folder: string, input: Record<string, unknown>, now: string, deadlineMs = Infinity): void {
  if (!config.settings.changes?.enabled) return;
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const id = String(input.tool_use_id ?? "");
  if (!id || !changesFiles(tool, args, config.rules.lists["readback.read_only"], config.rules.lists["readback.read_only_powershell"])) return;
  const until = Date.now() + deadlineMs;
  const home = homeProject(project);
  const cwd = String(input.cwd ?? project);
  // A command that commits works where its git commit runs, whatever folder it moves to afterwards.
  const commit = isShell(tool) ? commandMatch(String(args.command ?? ""), pattern(config, "changes.git_commit"), cwd) : null;
  const runs = commit ? commit.dir : placeOf(tool, args, cwd);
  // A command that names paths in another checkout of the project works there (c-49fdc9b2: a script run from the main
  // checkout wrote into a worktree by naming its path, and its change was recorded against the main checkout).
  const place = commit ? runs : (namedCheckoutPath(home, tool, args, runs) ?? runs);
  const checkout = checkoutFor(home, place);
  const repo = repoIn(checkout, home, root, folder, now);
  if (!repo) return;
  // The calls open now, with a file tool's file: what ran at the same time as this one.
  const open = pendingIds(folder).map((o) => {
    const other = load<Pending | null>(join(folder, PENDING, `${o}.json`), null);
    return other?.file && (other.checkout?.key ?? null) === checkout.key ? { id: other.id ?? o, file: other.file } : { id: other?.id ?? o };
  });
  const pending: Pending = { before: snapshot(checkout.project, root, repo, safe(id), checkout.key, until), at: now, id, tool };
  if (typeof input.agent_id === "string" && input.agent_id) pending.agent = input.agent_id;
  if (checkout.key) pending.checkout = checkout;
  const target = fileTarget(tool, args);
  const own = target ? inside(checkout.project, resolve(cwd, target)) : null;
  if (own) pending.file = own;
  if (open.length) pending.open = open;
  if (isShell(tool)) {
    // Every checkout's HEAD, so a commit is linked however the command reaches its checkout (cd "$W", a script).
    pending.heads = Object.fromEntries(projectHeads(home).map((h) => [norm(h.project), h.head]));
    // A place that is no other checkout yet may be one the command itself creates (git worktree add ... && cd ...).
    if (!checkout.key) pending.place = resolve(home, place);
    if (commit) {
      pending.commits = true;
      pending.commitDir = norm(checkout.project);
    }
  }
  save(join(folder, PENDING, `${safe(id)}.json`), pending);
}

/** The last path a shell command names that lies in a checkout of the project other than the one it runs in, or null. */
function namedCheckoutPath(home: string, tool: string, args: Record<string, unknown>, place: string): string | null {
  if (!isShell(tool) || typeof args.command !== "string") return null;
  const here = checkoutFor(home, place).key;
  const others = namedPaths(args.command, place).filter((p) => {
    const c = checkoutFor(home, p);
    return !!c.key && c.key !== here;
  });
  return others.at(-1) ?? null;
}

/** Where a call works: the file of a file tool, else the folder a command runs in (after its cd or git -C). */
function placeOf(tool: string, args: Record<string, unknown>, cwd: string): string {
  const file = args.file_path ?? args.notebook_path;
  if (typeof file === "string" && file) return file;
  if ((tool === "Bash" || tool === "PowerShell") && typeof args.command === "string") return commandDir(args.command, cwd);
  return cwd;
}

/**
 * The commit a checkout started at, when it was created at or after `since` (its reflog of HEAD begins then); null
 * when it was there before, or its start can't be read. Found live, 2026-11-26 (#549): a command that created a
 * worktree and committed in it was the main checkout's call, since the worktree didn't exist when it began, and its
 * commit went unrecorded.
 */
function startOf(dir: string, since: string): string | null {
  const first = reflog(dir)?.at(-1);
  return first && first.time >= Math.floor(Date.parse(since) / 1000) ? first.sha : null;
}

/** The checkout a shell call's place is in, when the call created it: with the commit it started at and that commit's tree of the project's folder. */
function createdBy(home: string, root: string, pending: Pending): { checkout: Checkout; base: string; before: string } | null {
  if (!pending.place || !pending.heads) return null;
  const checkout = checkoutFor(home, pending.place);
  if (!checkout.key || pending.heads[norm(checkout.project)] !== undefined) return null;
  const base = startOf(checkout.project, pending.at);
  const repo = base ? findRepo(checkout.project, root) : null;
  if (!base || !repo) return null;
  try {
    return { checkout, base, before: run(checkout.project, ["rev-parse", treeOf(repo, base)]).trim() };
  } catch {
    return null;
  }
}

/** Whether another checkout is still a worktree of the project's repository (not removed, nor left as a bare folder). */
const stillThere = (home: string, checkout: Checkout) => existsSync(checkout.project) && checkoutFor(home, checkout.project).key === checkout.key;

/** The repository as read from the checkout: the project's (found once per session), or another checkout's. */
function repoIn(checkout: Checkout, project: string, root: string, folder: string, now: string): Repo | null {
  return checkout.key ? findRepo(checkout.project, root) : repoFor(project, root, folder, now);
}

/**
 * PostToolUse and PostToolUseFailure: the change the call made, tied to its item, and the commits it made. With
 * SemAtlas on (settings atlas.enabled), the change also gets the ids of the units it changed and the map moves forward
 * (atlas/map.ts); `deadlineMs` is how long it may wait for the map's lock (the hook's own time limit).
 */
export function afterTool(
  config: Config,
  project: string,
  root: string,
  folder: string,
  input: Record<string, unknown>,
  ok: boolean,
  now: string,
  deadlineMs = Infinity,
): string | undefined {
  if (!config.settings.changes?.enabled) return undefined;
  const until = Date.now() + deadlineMs;
  const home = homeProject(project);
  const id = String(input.tool_use_id ?? "");
  let failure: unknown;
  let mine: Taken | null = null;
  try {
    mine = id ? recordOwn(config, home, root, folder, input, ok, now, until) : null;
  } catch (error) {
    failure = error;
  }
  // Then the calls that never got a result, whatever happened to this one.
  try {
    closeUnfinished(config, home, root, folder, input, id, now, until, mine);
  } catch (error) {
    failure ??= error;
  }
  if (failure) throw failure;
  return mine?.told;
}

/** The tree a call's after-snapshot took, in which checkout, and the files its record holds. */
interface Taken {
  key: string | null;
  tree: string;
  files: string[];
  /** What the agent is told after the call (what Sieve put back), if anything. */
  told?: string;
}

/** Whether the read-back hold let this call through unsure (readback.ts, UNSURE); the mark is taken off as it is read. */
function unsureCall(folder: string, id: string): boolean {
  const path = join(folder, UNSURE);
  const marks = load<Record<string, string>>(path, {});
  if (!id || !marks[id]) return false;
  const { [id]: _taken, ...rest } = marks;
  save(path, rest);
  return true;
}

/**
 * Puts the files a call changed back as they were before it (its before-snapshot): an added file is removed, a changed
 * or deleted one is written back, a rename undone. A file whose earlier content the snapshot left out (a binary
 * stand-in) can't be put back and is named in `kept`.
 */
function putBack(project: string, root: string, repo: Repo, before: string, changed: FileChange[]): { back: string[]; kept: string[] } {
  const env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  const back: string[] = [];
  const kept: string[] = [];
  const restore = (path: string, existed: boolean) => {
    const abs = join(project, path);
    if (!existed) {
      rmSync(abs, { force: true });
      back.push(path);
      return;
    }
    const sha = run(project, ["rev-parse", `${before}:${path}`], env).trim();
    const data = execFileSync("git", ["cat-file", "blob", sha], { cwd: project, env, windowsHide: true, maxBuffer: Infinity });
    if (data.subarray(0, 64).toString("utf8").startsWith("Sieve left out this binary file's content")) {
      kept.push(path);
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    back.push(path);
  };
  for (const f of changed) {
    if ((f.status === "R" || f.status === "C") && f.from) {
      if (f.status === "R") restore(f.from, true);
      restore(f.path, false);
    } else restore(f.path, f.status !== "A");
  }
  return { back, kept };
}

/** Moves a pending file aside for one reader: false when another took it first (or it is gone). */
function claim(from: string, to: string): boolean {
  const until = Date.now() + RETRY_MS;
  for (;;) {
    try {
      renameSync(from, to);
      return true;
    } catch (error) {
      if (!transient(error) || Date.now() >= until) return false;
      pause(5);
    }
  }
}

function recordOwn(config: Config, home: string, root: string, folder: string, input: Record<string, unknown>, ok: boolean, now: string, until: number): Taken | null {
  const id = String(input.tool_use_id ?? "");
  const file = join(folder, PENDING, `${safe(id)}.json`);
  const taking = `${file}.taking.${process.pid}`;
  if (!existsSync(file) || !claim(file, taking)) return null;
  const pending = load<Pending | null>(taking, null);
  if (!pending) {
    rmSync(taking, { force: true });
    return null;
  }
  try {
    const got = recordCall(config, home, root, folder, input, ok, now, until, pending);
    rmSync(taking, { force: true });
    return got;
  } catch (error) {
    // Kept, so a later call closes it as unfinished with what changed: a failed snapshot loses no record.
    try {
      renameSync(taking, file);
    } catch {
      // stays aside under its taking name
    }
    throw error;
  }
}

function recordCall(config: Config, home: string, root: string, folder: string, input: Record<string, unknown>, ok: boolean, now: string, until: number, pending: Pending): Taken | null {
  const id = String(input.tool_use_id ?? "");
  const made = pending.checkout ? null : createdBy(home, root, pending);
  if (made && pending.heads) {
    // The call works in a checkout it created: its work there is measured from the commit the checkout started at, and
    // its commits are linked from that commit, as when the checkout is made by one call and worked in by the next.
    pending.checkout = made.checkout;
    pending.before = made.before;
    pending.heads[norm(made.checkout.project)] = made.base;
    if (pending.commits) pending.commitDir = norm(made.checkout.project);
  }
  const checkout: Checkout = pending.checkout ?? { project: home, key: null };
  // A worktree removed while the call ran (found live, 2026-11-23: its leftover folder was snapshotted as an ignored
  // folder of the main checkout, and the call's record was lost): an error, so the call is closed as unfinished.
  if (checkout.key && !stillThere(home, checkout)) throw new Error(`its checkout (${checkout.project}) is gone: it was removed while the call ran`);
  const repo = repoIn(checkout, home, root, folder, now);
  if (!repo) return null;
  const here = checkout.project;
  const shot = takeSnapshot(here, root, repo, safe(id), checkout.key, until);
  const after = shot.tree;
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const shell = isShell(tool);
  // The calls open at the same time as this one: at its start, and now.
  const openNow = pendingIds(folder)
    .filter((o) => o !== safe(id))
    .map((o) => {
      const other = load<Pending | null>(join(folder, PENDING, `${o}.json`), null);
      return { id: other?.id ?? o, file: other?.file && (other.checkout?.key ?? null) === checkout.key ? other.file : undefined };
    });
  const overlap = [...(pending.open ?? []), ...openNow];
  const theirs = [...new Set(overlap.flatMap((o) => (o.file ? [o.file] : [])))];
  const all = after !== pending.before ? files(here, root, repo, pending.before, after) : [];
  // A file tool changes its own file only; a shell call, anything but what file tools running with it wrote.
  const target = fileTarget(tool, args);
  let changed = target ? all.filter((f) => pending.file !== undefined && f.path === pending.file) : all.filter((f) => !theirs.includes(f.path));
  let limit = target ? only(changed.map((f) => f.path)) : changed.length < all.length ? allBut(theirs) : [];
  const line: Record<string, unknown> = { at: now, id, tool, ok };
  let told: string | undefined;
  if (checkout.key) line.checkout = here.replace(/\\/g, "/");
  if (typeof input.agent_id === "string" && input.agent_id) line.agent = { id: input.agent_id, type: input.agent_type ?? null };
  if (typeof args.description === "string" && args.description) line.action = plainText(redact(config, args.description));
  line.input = plainText(redact(config, brief(tool, args)));
  const outside = outsideOf(here, String(input.cwd ?? home), tool, args, pending.file, changed.length > 0);
  if (changed.length) {
    line.before = pending.before;
    line.after = after;
    // A shell call whose whole change is its checkout's HEAD moving to commits made elsewhere (a pull): no work. When
    // only part of it is (a pull, then a command that changed other files), the pulled files are taken out of the
    // record: they are no one's, and the rest is the call's work.
    const was = pending.heads ? pending.heads[norm(here)] : pending.head;
    if (was !== undefined) line.head = was;
    const part = shell ? pullOf(here, root, repo, was, head(here), pending.at, pending.before, after, changed) : null;
    const pulled = part && part.pulled.length === changed.length ? { from: part.from, to: part.to } : null;
    let pulledPatch: string | undefined;
    if (part && !pulled) {
      const taken = new Set(part.pulled);
      line.pulled = { from: part.from, to: part.to, files: part.pulled.map((f) => f.path) };
      pulledPatch = diff(here, root, repo, pending.before, after, only(part.pulled.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))));
      changed = changed.filter((f) => !taken.has(f));
      limit = only(changed.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])));
    }
    line.files = changed.map(({ blob: _blob, ...f }) => f);
    const patch = diff(here, root, repo, pending.before, after, limit);
    line.diff = plainText(redact(config, patch));
    // A command the read-back hold let through to measure (#555), that changed the project while the read-back waited:
    // what it changed is put back, the record says so, and the agent is told. It is no one's work.
    if (unsureCall(folder, id) && !pulled) {
      const { back, kept } = putBack(here, root, repo, pending.before, changed);
      line.note = `Put back by Sieve: changed while a read-back waited for the owner's yes, by a command the hold let through to measure (#555)${back.length ? `: ${back.join(", ")}` : ""}.${kept.length ? ` Not put back (Sieve's snapshot holds no copy): ${kept.join(", ")}.` : ""}`;
      line.put_back = back;
      told = `Sieve put back what this command changed in the project while a read-back waits for the owner's yes: ${back.join(", ")}.${kept.length ? ` It couldn't put back ${kept.join(", ")} (no copy in its snapshot): put ${kept.length === 1 ? "it" : "them"} back yourself.` : ""} Nothing may change before their yes; if the command was meant to change these, it waits for the yes too.`;
    }
    if (pulled) line.pull = pulled;
    const tied = pulled || line.put_back ? undefined : itemFor(config, folder, typeof args.description === "string" ? args.description : "", String(input.transcript_path ?? ""));
    if (tied) line.for = tied;
    const stored = storedOf(root, changed);
    if (stored.length) line.stored = stored;
    const left = shot.leftOut.filter((l) => changed.some((f) => f.path === l.path));
    if (left.length) {
      line.left_out = left;
      line.store_note = `Binary content left out of Sieve's snapshot store (no diff shows it; a stand-in names its size and blob): ${left.map((l) => `${l.path} (${l.bytes} bytes)`).join(", ")}.`;
    }
    const elsewhere = target ? all.filter((f) => !changed.includes(f)).map((f) => f.path) : [];
    if (elsewhere.length) line.elsewhere = elsewhere;
    if (shell && overlap.length) line.overlap = [...new Set(overlap.map((o) => o.id))];
    if (outside.length) line.outside = outside;
    if (atlasOn(config) && !line.put_back) {
      const session = folder.split(/[\\/]/).pop() ?? "";
      const items = (tied?.items ?? []).map((i) => i.id ?? itemId(session, tied?.readback_at ?? "", i.number));
      try {
        const got = recordChange(config, here, root, repo, { id, at: now, before: pending.before, after, patch, pull: !!pulled, ...(pulledPatch ? { pulledPatch } : {}) }, until, now, items, checkout.key);
        if (got.units) line.units = got.units;
        if (got.note) line.units_note = got.note;
      } catch (error) {
        // The change itself is still kept; only its code ids are missing, and it says why.
        line.units_note = `SemAtlas couldn't take this change's code ids: ${(error as Error).message}`;
      }
    }
    append(join(folder, "changes.jsonl"), line);
  } else if (outside.length || shell) {
    // Nothing Sieve covers changed: said, with what the call wrote or named that Sieve can't see.
    line.coverage = outside.length ? "outside" : "unseen";
    if (outside.length) line.outside = outside;
    line.note = outside.length
      ? `Outside what Sieve records (the project's folder, less paths git ignores), so no change of these is kept: ${outside.map((o) => `${o.path} (${o.why})`).join(", ")}.`
      : "No change inside what Sieve records (the project's folder, less paths git ignores); a write outside it isn't seen.";
    append(join(folder, "changes.jsonl"), line);
  }
  // The agent's words of this turn only (found live, 2026-11-24: a commit took c-05b5104c from the reply of the day before).
  // And only those since this session's last commit (sinceLastCommit, c-88743b07).
  const said = () => `${String(args.command ?? "")}\n${sinceLastCommit(root, basename(folder), turnTextAt(String(input.transcript_path ?? ""), pattern(config, "readback.not_owner")))}`;
  if (pending.heads) {
    // Every checkout whose HEAD moved while the call ran: its new commits are linked. In the checkout where the
    // command's own git commit runs, all of them (as before); in another (the command reached it through a variable,
    // or a script), the commits made during the call (a pull's were made elsewhere, before), and without git commit in
    // the command's words only those that carry this session's changes.
    for (const h of projectHeads(home)) {
      // A checkout created while the call ran (by it, or by a script it ran): from the commit it started at.
      const was = pending.heads[norm(h.project)] ?? startOf(h.project, pending.at) ?? undefined;
      if (was === undefined || !h.head || h.head === was) continue;
      const own = pending.commits && pending.commitDir === norm(h.project);
      linkCommits(config, h.project, root, folder, was, now, said(), until, home, pending.at, !pending.commits, !!own, id);
      // The map moves forward to the commit (a failure here leaves it for the next change, which catches it up).
      if (atlasOn(config) && h.key === checkout.key) afterCommit(config, here, root, repo, after, until, now, checkout.key);
    }
  } else if (pending.head !== undefined) {
    linkCommits(config, here, root, folder, pending.head, now, said(), until, home, undefined, false, true, id);
    if (atlasOn(config)) afterCommit(config, here, root, repo, after, until, now, checkout.key);
  }
  return { key: checkout.key, tree: after, files: changed.map((f) => f.path), ...(told ? { told } : {}) };
}

/** Words of a command that name a path (not options, URLs, variables or the null device). */
function namedPaths(command: string, dir: string): string[] {
  const out: string[] = [];
  for (const raw of command.match(/"[^"\n]*"|'[^'\n]*'|[^\s;&|()<>"']+/g) ?? []) {
    let word = raw.replace(/^["']|["']$/g, "");
    if (!word || word.startsWith("-") || word.includes("://") || /[$%=*?{}`]/.test(word)) continue;
    if (/^(\/dev\/null|nul|\$null)$/i.test(word)) continue;
    if (!/[\\/]/.test(word) && !word.startsWith("~")) continue;
    if (word.startsWith("~")) word = join(homedir(), word.slice(1));
    if (process.platform === "win32") word = word.replace(/^\/([a-z])(?=\/|$)/i, (_, d: string) => `${d.toUpperCase()}:`);
    out.push(resolve(dir, word));
  }
  return [...new Set(out)];
}

/**
 * What a call wrote, or a command named, that Sieve's record doesn't cover: outside the checkout's project folder, or
 * ignored by git there (the snapshot sees neither). A file tool's file is certain; a command's paths are what its words
 * name. Sieve's own state folder is left out.
 */
function outsideOf(here: string, cwd: string, tool: string, args: Record<string, unknown>, own: string | undefined, changed: boolean): { path: string; why: "outside the project" | "ignored by git" }[] {
  const target = fileTarget(tool, args);
  const paths = target ? (changed ? [] : [resolve(cwd, target)]) : isShell(tool) ? namedPaths(String(args.command ?? ""), commandDir(String(args.command ?? ""), cwd)) : [];
  const out: { path: string; why: "outside the project" | "ignored by git" }[] = [];
  const within: string[] = [];
  for (const p of paths) {
    const rel = target && own !== undefined ? own : inside(here, p);
    if (rel === null) out.push({ path: p.replace(/\\/g, "/"), why: "outside the project" });
    else if (!/^\.sieve\//.test(rel)) within.push(rel);
  }
  if (within.length) {
    let ignored: string[] = [];
    try {
      ignored = run(here, ["check-ignore", "-z", "--stdin"], undefined, `${within.join("\0")}\0`).split("\0").filter(Boolean);
    } catch {
      // exit 1: none is ignored
    }
    for (const rel of ignored) out.push({ path: rel.replace(/\\/g, "/"), why: "ignored by git" });
  }
  return out;
}

/** Whether a transcript (or a sub-agent's, beside it) holds a call's request, and its result. */
function seen(transcript: string, agent: string | undefined, id: string, cache: Map<string, string>): { asked: boolean; answered: boolean } {
  const files = agent && transcript ? [join(transcript.replace(/\.jsonl$/, ""), "subagents", `agent-${agent}.jsonl`), transcript] : [transcript];
  let asked = false;
  let answered = false;
  for (const f of files) {
    if (!f) continue;
    if (!cache.has(f)) {
      try {
        cache.set(f, readFileSync(f, "utf8"));
      } catch {
        cache.set(f, "");
      }
    }
    const text = cache.get(f) as string;
    asked ||= text.includes(`"id":"${id}"`);
    answered ||= text.includes(`"tool_use_id":"${id}"`);
  }
  return { asked, answered };
}

/**
 * Calls that got PreToolUse and never a result: refused at the permission prompt, or their PostToolUse hook killed.
 * Each is closed once its result is in the transcript without a record, or, when the transcript doesn't show its
 * request at all, once it is older than any call can run (UNFINISHED_AFTER_MS). Its line says it is unfinished and
 * holds what changed in its checkout from its start until now, less the files calls recorded since then claimed.
 */
function closeUnfinished(config: Config, home: string, root: string, folder: string, input: Record<string, unknown>, ownId: string, now: string, until: number, mine: Taken | null): void {
  const others = pendingIds(folder).filter((o) => o !== safe(ownId));
  if (!others.length) return;
  const transcript = String(input.transcript_path ?? "");
  const cache = new Map<string, string>();
  for (const o of others) {
    const file = join(folder, PENDING, `${o}.json`);
    const pending = load<Pending | null>(file, null);
    if (!pending) continue;
    const id = pending.id ?? o;
    const age = Date.now() - Date.parse(pending.at);
    const { asked, answered } = seen(transcript, pending.agent, id, cache);
    const why = answered
      ? "its result is in the transcript, but its PostToolUse never came (refused at the permission prompt, or its hook was stopped)"
      : !asked && age >= UNFINISHED_AFTER_MS
        ? `no result came for ${Math.round(age / 60000)} minutes, longer than any call can run`
        : null;
    if (!why) continue;
    const closing = `${file}.closing.${process.pid}`;
    if (!claim(file, closing)) continue;
    try {
      const line: Record<string, unknown> = { at: now, id, tool: pending.tool ?? "", ok: false, unfinished: `Closed without a result: ${why}.` };
      if (pending.agent) line.agent = { id: pending.agent, type: null };
      const checkout: Checkout = pending.checkout ?? { project: home, key: null };
      if (checkout.key) line.checkout = checkout.project.replace(/\\/g, "/");
      try {
        const repo = !checkout.key || stillThere(home, checkout) ? repoIn(checkout, home, root, folder, now) : null;
        if (!repo) throw new Error("its checkout is gone");
        const tree = mine && mine.key === checkout.key ? mine.tree : snapshot(checkout.project, root, repo, `closing-${safe(id)}`, checkout.key, until);
        // What recorded calls since its start claimed, and this call's own files, aren't its.
        const claimed = new Set([...(mine && mine.key === checkout.key ? mine.files : []), ...sessionChanges(folder, "").filter((c) => c.at > pending.at && c.id !== id && (c.checkout ?? null) === (line.checkout ?? null)).flatMap((c) => (c.files ?? []).map((f) => f.path))]);
        const all = tree !== pending.before ? files(checkout.project, root, repo, pending.before, tree) : [];
        const changed = all.filter((f) => !claimed.has(f.path));
        line.before = pending.before;
        line.after = tree;
        line.files = changed.map(({ blob: _blob, ...f }) => f);
        if (changed.length) {
          line.diff = plainText(redact(config, diff(checkout.project, root, repo, pending.before, tree, only(changed.map((f) => f.path)))));
          line.unfinished += " Its files are what changed from its start until it was closed, which may include changes made outside any call.";
        }
      } catch (error) {
        line.unfinished += ` What it changed couldn't be taken: ${(error as Error).message.split("\n")[0]}.`;
      }
      append(join(folder, "changes.jsonl"), line);
    } finally {
      rmSync(closing, { force: true });
    }
  }
}

// ------------------------------------------------------------------------------------------ approved items

/** The items a read-back approves (readback.ts, where the read-back's own parsing lives). */
export { approvedList };

/** An item resolved by the read-back, as a change or commit records it. */
const asRef = (i: NamedItem): ItemRef => ({ id: i.id, number: i.number, text: i.text, ...(i.parent !== undefined ? { parent: i.parent } : {}) });

/** What a resolution leaves to say: numbers no open read-back approves, older read-backs passed over, ambiguity settled. */
function noteOf(r: Resolved, request?: { owner: string; at: string }): string | undefined {
  const notes = [...r.notes];
  if (r.stray.length) notes.push(`names ${r.stray.length === 1 ? "item" : "items"} ${r.stray.join(", ")}, which no open read-back approves`);
  for (const o of r.older) {
    notes.push(`names item ${o.number} of the read-back confirmed ${o.readback_at}, but the owner made a new request since ("${(request?.owner ?? "").replace(/\s+/g, " ").trim().slice(0, 80)}"); a commit naming the item ties it`);
  }
  return notes.length ? notes.join("; ") : undefined;
}

/**
 * The agent's words, unless they were written before this session's last recorded commit: a commit closes the work
 * its earlier words named, so they no longer name what a later change or commit is for (c-88743b07: the agent's newer
 * words weren't in the transcript yet when the hook read it, and words from before a commit tied an edit, and named a
 * later commit's reason, for other work). Words with no time are taken as before.
 */
export function sinceLastCommit(root: string, session: string, said: { text: string; at: string }): string {
  if (!said.at || !said.text) return said.text;
  return readLinks(root).some((l) => l.session === session && l.at > said.at) ? "" : said.text;
}

function itemFor(config: Config, folder: string, description: string, transcript: string): ChangeFor | undefined {
  if (!config.settings.readback.enabled) return undefined;
  const state = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  // Confirmed read-backs stay open until replaced or withdrawn (owner, 2026-11-23); with none open, nothing binds.
  const open = (state.confirmed ?? []).filter((r) => isOpen(r));
  const latest = open.at(-1);
  if (!latest) return undefined;
  // One approved item no longer ties every change made after it (owner, 2026-11-23, read-back item 3: unrelated work
  // had been tied to a read-back's only item, such as hook code to "Create the .env for the npm token"): a change is
  // tied when something names its item, as with several, or by the commit that carries it.
  if (!open.some((r) => openItems(config, r).length)) return { readback_at: latest.at, how: "unnumbered", items: [] };
  // The call's description names its item(s); else the agent's words before the call, where the item it names last is
  // the one it is working on ("Item 1 is done. Now for 2").
  let how = "description";
  let naming = description;
  let named = [...new Set(itemNumbers(config, description).flat())];
  let ids = itemIds(description);
  if (!named.length && !ids.length && transcript) {
    how = "reply";
    naming = sinceLastCommit(dirname(folder), basename(folder), lastAgentTextAt(transcript));
    named = [...new Set(itemNumbers(config, naming).at(-1) ?? [])];
    ids = itemIds(naming);
  }
  // After the owner's latest new request, the agent's words tie a change only to items confirmed since (the
  // reference's L38); an earlier item is tied by a commit naming it.
  const resolved = resolveItems(config, folder, named, ids, { since: state.request?.at, bare: bareNumbers(config, naming) });
  // The agent's word alone doesn't tie a change to an item that leaves out what those words name (L35: "Item 1: the
  // take-over mode" for "the button only; take-over mode stays out").
  const left = resolved.items.flatMap((i) => {
    const out = leftOut(config, i.text, naming);
    return out ? [{ i, out }] : [];
  });
  const items = resolved.items.filter((i) => !left.some((l) => l.i === i)).map(asRef);
  const notes = [noteOf(resolved, state.request), ...left.map((l) => `named item ${l.i.number}, but item ${l.i.number} leaves out "${l.out}", which the words naming it are about: not tied`)].filter(Boolean);
  const note = notes.length ? notes.join("; ") : undefined;
  return { readback_at: resolved.items[0]?.readback_at ?? latest.at, how: items.length ? how : "unnamed", items, ...(note ? { note } : {}) };
}

/** Words too common to tell what an item leaves out from what it keeps. */
const SMALL = new Set(["the", "a", "an", "any", "all", "its", "of", "for", "to", "in", "on", "and", "or", "it", "this", "that"]);

/**
 * What an approved item leaves out (changes.item_excludes) that `naming` (the words naming the item for a change) is
 * about: every word of it is in those words. Null when the item leaves nothing out, or the words don't name it.
 */
export function leftOut(config: Config, item: string, naming: string): string | null {
  const re = pattern(config, "changes.item_excludes");
  const all = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  const said = new Set(naming.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  for (const m of item.matchAll(all)) {
    const phrase = (m[1] ?? m[2] ?? "").trim();
    const words = (phrase.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !SMALL.has(w));
    if (words.length && words.every((w) => said.has(w))) return phrase.replace(/^the\s+/i, "");
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ commits

/**
 * The reasons a text names: the numbers of the session's open read-back's approved items it mentions
 * (changes.item_ref), and the ids of open commitments it mentions (records.commitment_ref). A read-back the owner has
 * moved on from, a number it doesn't approve and a commitment that isn't outstanding name nothing. With `asOf`, the
 * read-back open at that time is the one (an old commit's), and a commitment counts unless it was dropped.
 *
 * With `decisions` (linkNamed: an extension's link that needs a decision as its reason, such as a look-and-feel
 * decision on the code drawing a region; visual-atlas.md §1), also the current decisions it names by id
 * (records.decision_ref); with `asOf`, a decision counts unless it was rejected. Commits and the records check never
 * pass it, so a decision is never a commit's reason.
 */
export function namedReasons(config: Config, root: string, folder: string, text: string, asOf?: string, opts: { decisions?: boolean } = {}): { readback_at: string; items: ItemRef[]; note?: string } {
  const items: ItemRef[] = [];
  let at = "";
  let note: string | undefined;
  if (config.settings.readback.enabled) {
    // Every read-back still open (then, with `asOf`) can be named: a number in several is the latest's, and the note
    // says so; an item's lasting id names exactly one (owner, 2026-11-23).
    const resolved = resolveItems(config, folder, [...new Set(itemNumbers(config, text).flat())], itemIds(text), { asOf, bare: bareNumbers(config, text) });
    items.push(...resolved.items.map(asRef));
    at = resolved.items[0]?.readback_at ?? "";
    note = noteOf(resolved);
  }
  const ref = pattern(config, "records.commitment_ref");
  const ids = new Set([...text.matchAll(new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`))].map((m) => m[0].toLowerCase()));
  if (ids.size) {
    const open = load<{ items?: { id: string; text: string; status: string }[] }>(join(root, "buckets", "commitments_tasks.json"), {}).items ?? [];
    const counts = (status: string) => (asOf ? status !== "dropped" : status === "outstanding");
    for (const c of open) if (counts(c.status) && ids.has(c.id.toLowerCase())) items.push({ kind: "commitment", id: c.id, number: 0, text: c.text });
  }
  if (opts.decisions) {
    const dref = pattern(config, "records.decision_ref");
    const named = [...new Set([...text.matchAll(new RegExp(dref.source, dref.flags.includes("g") ? dref.flags : `${dref.flags}g`))].map((m) => m[0].toLowerCase()))];
    if (named.length) {
      const known = load<{ items?: { id: string; text: string; status: string }[] }>(join(root, "buckets", "decisions.json"), {}).items ?? [];
      const counts = (status: string) => (asOf ? status !== "rejected" : status === "current");
      const notes: string[] = [];
      for (const id of named) {
        const d = known.find((k) => k.id.toLowerCase() === id);
        if (!d) notes.push(`names decision ${id}, which isn't on record`);
        else if (!counts(d.status)) notes.push(`names decision ${d.id}, which is ${d.status}`);
        else items.push({ kind: "decision", id: d.id, number: 0, text: d.text });
      }
      if (notes.length) note = [note, ...notes].filter(Boolean).join("; ");
    }
  }
  return { readback_at: at, items, ...(note ? { note } : {}) };
}

/**
 * SemAtlas's links for a recorded change to the reasons `text` names, decisions too (namedReasons with `decisions`):
 * for an extension whose links need a decision as their reason (a look-and-feel decision on the code that draws a
 * region: visual-atlas.md §1, core change 2). The links are SemAtlas's own, by item id, schema-checked as any other;
 * a change that touched no code id makes none. What the text names that doesn't count is in `note`.
 */
export function linkNamed(config: Config, root: string, folder: string, change: Change, text: string, until = Infinity): { items: ItemRef[]; note?: string } {
  const named = namedReasons(config, root, folder, text, undefined, { decisions: true });
  if (named.items.length && atlasOn(config)) {
    const refs = linksFor(change, named.items, named.readback_at);
    if (refs.length) addLinks(root, refs, until);
  }
  return { items: named.items, ...(named.note ? { note: named.note } : {}) };
}

/** The judge's verdict on a commit command (records.ts, before the tool), by its tool call's id, for the ties after it. */
export interface CommitCheck {
  at: string;
  /** true: the work fits the named reasons; null: no model answered. (A false verdict stops the commit.) */
  fits: boolean | null;
  why?: string;
}
export const CHECKS = "commit-checks.json";

/** Records the judge's verdict on a commit command, so the ties made after it know whether its reasons were checked. */
export function saveCheck(folder: string, call: string, check: CommitCheck): void {
  if (!call) return;
  const file = join(folder, CHECKS);
  save(file, { ...load<Record<string, CommitCheck>>(file, {}), [call]: check });
}

/**
 * Which of a commit's changes with no item take what it names. When the judge found its work fits the named reasons,
 * all of them. Otherwise (no model answered, or no judge is set to check: the reference's L39, B56, B64: a commit
 * naming one item tied every change it carried, the unrelated ones too), by rule, and the tie says so:
 * - a step of the process (changes.process_item: merge, push, release, run the tests) governs no code: a commit naming
 *   only such items ties nothing;
 * - when the commit carries changes already tied to the named item, only the changes to the files those touched take
 *   it (a typo fixed elsewhere along the way stays without a reason, for the records check to list);
 * - when none is, all of them take it (one piece of work).
 * A change made before the owner approved the item it takes (its read-back confirmed after the change) is tied with a
 * note saying so (the reference's Appendix B, timing).
 */
function commitTies(config: Config, picked: Change[], named: { readback_at: string; items: ItemRef[] }, verdict: CommitCheck | undefined): NonNullable<CommitLink["tied"]> {
  const untied = picked.filter((c) => !c.for?.items.length);
  if (!untied.length) return [];
  let items = named.items;
  let take = untied;
  let rule = "";
  if (verdict?.fits !== true) {
    const why = verdict ? "no model answered the judge" : "no judge checked the commit's reason";
    const process = pattern(config, "changes.process_item");
    items = named.items.filter((i) => i.kind === "commitment" || !process.test(i.text));
    if (!items.length) return [];
    const same = (a: ItemRef, b: ItemRef) => (a.id && b.id ? a.id === b.id : a.number === b.number && a.kind === b.kind);
    const anchors = picked.filter((c) => c.for?.items.some((i) => items.some((n) => same(i, n))));
    if (anchors.length) {
      const files = new Set(anchors.flatMap((c) => (c.files ?? []).map((f) => f.path)));
      take = untied.filter((c) => (c.files ?? []).some((f) => files.has(f.path)));
      rule = `${why}, so Sieve tied it by rule: it touches a file the changes already tied to the named item touched`;
    } else rule = `${why}, so Sieve tied it by rule: the commit names this item and none of its changes was tied to another`;
  }
  return take.map((c) => {
    const early = items.filter((i) => i.kind !== "commitment" && named.readback_at && c.at < named.readback_at);
    const notes = [rule, early.length ? `made before the owner approved ${early.map((i) => `item ${i.number}`).join(", ")} (its read-back was confirmed ${named.readback_at}, after this change)` : ""].filter(Boolean);
    return { change: c.id, readback_at: named.readback_at, items, ...(notes.length ? { note: notes.join("; ") } : {}) };
  });
}

/**
 * Records the commits made in a checkout since `before`. With `since` (the call's start), a commit is recorded only
 * when the checkout's reflog says work was committed there during the call (not brought in by a pull, a fast-forward
 * or a plain merge); `own` is the checkout where the command's own git commit runs. With `needCarry` (no git commit
 * in the command's words: a script, or another session's commit seen moving a checkout), only one that carries
 * changes of this session. Two records of one commit are read together (records.commitScope).
 */
function linkCommits(config: Config, project: string, root: string, folder: string, before: string | null, now: string, said = "", until = Infinity, main = project, since?: string, needCarry = false, own = false, call?: string): void {
  const after = head(project);
  if (!after || after === before) return;
  let shas = run(project, ["rev-list", "--reverse", before ? `${before}..${after}` : after]).split(/\r?\n/).filter(Boolean);
  if (since) {
    // Made in this checkout during the call: by its reflog (each worktree keeps its own), where HEAD's moves say work
    // was committed here, not brought by a pull, a fast-forward or a plain merge of commits made elsewhere (found live,
    // 2026-11-24: a worktree's commit, pulled into the main checkout during a long call, was linked there and carried
    // the main checkout's changes; and a merge's own commit lost its change to a commit the merge brought in). With no
    // reflog kept: in the checkout where the command's own git commit runs, all of them (as before); in another,
    // committed during the call (git's times are whole seconds: the call's start, rounded down), with one parent.
    const moves = headMoves(project, since, before);
    const from = Math.floor(Date.parse(since) / 1000);
    if (moves || !own) {
      const made = new Set(
        moves
          ? moves.filter((m) => madeHere(project, m)).map((m) => m.sha)
          : run(project, ["log", "--format=%H %ct %P", before ? `${before}..${after}` : after])
              .split(/\r?\n/)
              .map((l) => l.split(" "))
              .filter(([sha, time, ...parents]) => sha && Number(time) >= from && parents.filter(Boolean).length === 1)
              .map(([sha]) => sha as string),
      );
      shas = shas.filter((s) => made.has(s));
    }
  }
  if (!shas.length) return;
  const session = folder.split(/[\\/]/).pop() ?? "";
  const done = new Set(readLinks(root).filter((l) => l.session === session).flatMap((l) => l.changes));
  // Only the changes made in the checkout the commit was made in (found live, 2026-11-23: a pull in the main
  // checkout, to the same files, was carried and tied by a worktree's commit), and no pull (also one repairPulls
  // marked): it is no one's work. Each with the ties made since it was recorded (an untie by the judge leaves it for a
  // commit naming its real reason).
  const mine = sessionTied(root, folder, session).filter((c) => !c.note && !c.pull && c.id && samePlace(c.checkout ?? main, project));
  const sameItem = (a: { readback_at: string } & ItemRef, b: { readback_at: string } & ItemRef) =>
    a.kind === "commitment" || b.kind === "commitment" ? a.id === b.id : a.readback_at === b.readback_at && a.number === b.number;
  const verdict = call ? load<Record<string, CommitCheck>>(join(folder, CHECKS), {})[call] : undefined;
  for (const commit of shas) {
    const committed = commitFiles(project, commit);
    // A merge's own work is only where its tree differs from git's automatic merge (found live, 2026-11-26, #541: a
    // merge committed with main's version of a file it brought in took the edits made to that file before it, which
    // the next commit carried, and that commit was reported as holding work no recorded change holds).
    const own = mergeOwnFiles(project, commit);
    const set = new Set(own ? committed.filter((f) => own.has(f)) : committed);
    const picked = mine.filter((c) => !done.has(c.id) && (c.files ?? []).some((f) => set.has(f.path) || (f.from !== undefined && set.has(f.from))));
    if (needCarry && !picked.length) continue;
    for (const c of picked) done.add(c.id);
    // What the commit names: the command and the agent's words before it, and the commit's own message (a script's
    // commit, or one seen made by another call, names its reason there and nowhere else).
    const message = run(project, ["show", "-s", "--format=%B", commit]);
    const named: { readback_at: string; items: ItemRef[]; note?: string } = namedReasons(config, root, folder, `${said}\n${message}`);
    // Changes with no item take what the commit names: all of them when the judge found the work fits it, else by rule.
    const tied: NonNullable<CommitLink["tied"]> = named.items.length ? commitTies(config, picked, named, verdict) : [];
    const items: CommitLink["items"] = [];
    const add = (at: string, i: ItemRef) => {
      const entry = { readback_at: at, number: i.number, text: i.text, ...(i.kind ? { kind: i.kind, id: i.id } : {}) };
      if (!items.some((x) => sameItem(x, entry))) items.push(entry);
    };
    for (const c of picked) for (const i of c.for?.items ?? []) add(c.for?.readback_at ?? "", i);
    for (const t of tied) for (const i of t.items) add(t.readback_at, i);
    const without = picked.filter((c) => !c.for?.items.length).length - tied.length;
    const subject = plainText(redact(config, run(project, ["show", "-s", "--format=%s", commit]).trim()));
    const link: CommitLink = { at: now, session, commit, subject, files: committed, items, changes: picked.map((c) => c.id) };
    if (without) link.without_item = without;
    if (tied.length) link.tied = tied;
    // Also when nothing was tied: the records check says what the commit named that didn't count.
    if (named.note) link.note = named.note;
    append(join(root, "links.jsonl"), link);
    // SemAtlas's links for the changes just tied, by the code ids each change touched when it was made.
    if (tied.length && atlasOn(config)) {
      const refs = tied.flatMap((t) => {
        const c = picked.find((p) => p.id === t.change);
        return c ? linksFor(c, t.items, t.readback_at) : [];
      });
      if (refs.length) addLinks(root, refs, until);
    }
  }
}

/**
 * SemAtlas's links for a recorded change tied to items afterwards (by its commit, or by an old commit's message): one
 * per item, by its lasting id, on the code ids the change touched when it was made, with the lines it wrote in each
 * (when the change's record has them).
 */
export function linksFor(c: Change, items: ItemRef[], readbackAt: string): NewLink[] {
  const ids = [...new Set((c.units ?? []).map((u) => u.id))];
  if (!ids.length) return [];
  const known = (c.units ?? []).every((u) => u.added !== undefined);
  const wrote = known ? Object.fromEntries((c.units ?? []).map((u) => [u.id, u.added ?? 0])) : undefined;
  return items.map((i) => ({ ids, item: i.id ?? itemId(c.session, readbackAt, i.number), change: c.id, at: c.at, ...(wrote ? { wrote } : {}) }));
}

// ------------------------------------------------------------------------------------------------ reading

function jsonLines<T>(path: string): T[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // a line cut short by a crash is skipped
    }
  }
  return out;
}

function sessionChanges(folder: string, session: string): Change[] {
  return jsonLines<Change>(join(folder, "changes.jsonl")).map((c) => ({ ...c, session }));
}

/** A diff's added ("+") or removed ("-") lines that hold a word, trimmed (not its file headers). */
export const diffLines = (diff: string | undefined, sign: "+" | "-"): string[] =>
  (diff ?? "")
    .split("\n")
    .filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3)))
    .map((l) => l.slice(1).trim())
    .filter((l) => /[A-Za-z]/.test(l));

/**
 * The changes that only undo: every line they add, an earlier change in the same checkout (a git worktree) took out,
 * or they take out too (a line git's diff shows moved, not new). Found live, 2026-11-23: an attempt undone by a recorded
 * command left the undo tied to the attempt's item, and the lines it put back are the main checkout's own; one of them
 * was unchanged, shown taken out and added again.
 */
export function undoes(changes: Change[]): Set<string> {
  const out = new Set<string>();
  const removed = new Map<string, Set<string>>();
  for (const c of changes) {
    if (!c.checkout) continue;
    const gone = removed.get(c.checkout) ?? new Set<string>();
    const taken = new Set(diffLines(c.diff, "-"));
    const fresh = diffLines(c.diff, "+").filter((l) => !taken.has(l));
    if (fresh.length && fresh.every((l) => gone.has(l))) out.add(c.id);
    for (const l of taken) gone.add(l);
    removed.set(c.checkout, gone);
  }
  return out;
}

const samePlace = (a: string, b: string) => {
  const norm = (p: string) => resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

/**
 * Whether a recorded change's work is in the code the checkout at `here` (its project folder) has. A change made in
 * that checkout is, and so is one made in the project itself (a worktree starts from it) or one with no record; one made
 * in another checkout (a git worktree) only once some line it added, holding a word, is in its files here: work tried in
 * a worktree and thrown away never reached the main checkout, though every checkout's map shares the ids its links are
 * kept by (found live, 2026-11-23). Some line, not every one: work that landed and was edited since still counts.
 */
export function workIsHere(
  change: Pick<Change, "checkout" | "files" | "diff"> | undefined,
  here: string,
  undoes = false,
  read: (file: string) => string = (file) => readFileSync(file, "utf8"),
): boolean {
  if (!change?.checkout || samePlace(change.checkout, here)) return true;
  // An undo (only lines an earlier change in its checkout took out) is no work for an item elsewhere.
  if (undoes) return false;
  const added = diffLines(change.diff, "+");
  if (!added.length) return true;
  const text = (change.files ?? [])
    .map((f) => {
      try {
        return read(join(here, f.path));
      } catch {
        return "";
      }
    })
    .join("\n");
  return added.some((l) => text.includes(l));
}

/** Every recorded change in every session under the state folder, oldest first. */
export function readChanges(root: string): Change[] {
  let sessions: string[] = [];
  try {
    sessions = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }
  const all = sessions.flatMap((s) => sessionChanges(join(root, s), s));
  // A change with no item that a commit tied (CommitLink.tied), or that was tied later by its old commit's message
  // (ties.jsonl: records.tieOld), is read with that tie.
  applyTies(root, all);
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

type Tie = { at?: string; change: string; readback_at: string; items: ItemRef[]; how: string; note?: string };

/**
 * Gives recorded changes the ties made after them, in the order they were made: a commit's (CommitLink.tied), an old
 * commit's message tied later, and unties (records.tieOld: an old silent tie to a read-back's only item on a change no
 * commit carried; records.untieUnfit: a tie by the agent's naming that the judge found doesn't fit the work). An untie
 * takes the tie away; any other tie only fills a change that has none at that point, so a change untied and then
 * carried by a commit naming its real reason takes that.
 */
function applyTies(root: string, changes: Change[]): void {
  const events: Tie[] = [];
  const links = readLinks(root);
  const carried = new Set(links.flatMap((l) => l.changes));
  for (const l of links) for (const t of l.tied ?? []) events.push({ ...t, at: l.at, how: "commit" });
  // tie-old's untie is for a change no commit carried: it holds only while that is so (2026-11-24: a faulty repair took
  // changes off their commits, and tie-old untied them; once the repair was withdrawn, their ties came back).
  // The judge's untie (records.untieUnfit) is for a change the stopped commit would carry: one a recorded commit had
  // carried already wasn't, so the untie doesn't hold for it (found live 2026-11-26, #542).
  const carriedAt = new Map<string, string>();
  for (const l of links) for (const id of l.changes) if (!carriedAt.has(id) || l.at < carriedAt.get(id)!) carriedAt.set(id, l.at);
  const before = (t: Tie) => (carriedAt.get(t.change) ?? "￿") < (t.at ?? "");
  for (const t of jsonLines<Tie>(join(root, "ties.jsonl"))) {
    if (t.how.includes("carried by no commit") && carried.has(t.change)) continue;
    if (t.how.startsWith("untied: the judge") && before(t)) continue;
    events.push(t);
  }
  // Stable: events with the same time keep their file order (links first, then ties.jsonl, as before).
  const ordered = events.map((e, i) => ({ e, i })).sort((a, b) => ((a.e.at ?? "") < (b.e.at ?? "") ? -1 : (a.e.at ?? "") > (b.e.at ?? "") ? 1 : a.i - b.i));
  const byId = new Map(changes.map((c) => [c.id, c]));
  for (const { e: t } of ordered) {
    const c = byId.get(t.change);
    if (!c) continue;
    const untie = t.how.startsWith("untied");
    if (untie || !c.for?.items.length) c.for = { readback_at: t.readback_at, how: t.how, items: t.items, ...(t.note ? { note: t.note } : {}) };
  }
  // A change repairPulls marked as a pull is read as one: no one's work, so no item either.
  const pulls = repairedPulls(root);
  // One marked as partly a pull: its pulled files are taken off its work (its diff still shows them).
  const parts = new Map([...activeRepairs(root).values()].flatMap((r) => (r.pulled ? [[r.change, r.pulled] as const] : [])));
  for (const c of changes) {
    const part = parts.get(c.id);
    if (part && !c.pull && !c.pulled) {
      const taken = new Set(part.files);
      c.pulled = part;
      c.files = c.files.filter((f) => !taken.has(f.path));
    }
    const pull = pulls.get(c.id);
    if (!pull || c.pull) continue;
    c.pull = pull;
    delete c.for;
  }
}

/** The session's recorded changes with the ties made since applied (applyTies), as the commits after them must see them. */
function sessionTied(root: string, folder: string, session: string): Change[] {
  const changes = sessionChanges(folder, session);
  applyTies(root, changes);
  return changes;
}

/** Whether two folders are the same place (case aside on Windows). */
export { samePlace };

/** Every commit linked to its changes' items, oldest first. */
export function readLinks(root: string): CommitLink[] {
  const links = jsonLines<CommitLink>(join(root, "links.jsonl"));
  // Changes taken off a commit's record by repairPulls, or added to a merge's record that missed them.
  const repairs = [...activeRepairs(root).values()].filter((r) => r.commit);
  if (!repairs.length) return links;
  const off = new Set(repairs.flatMap((r) => (r.add ? [] : [`${r.commit}\0${r.change}`])));
  const added = new Map<string, string[]>();
  for (const r of repairs) if (r.add) added.set(r.commit as string, [...(added.get(r.commit as string) ?? []), r.change]);
  const kept = (commit: string) => (id: string) => !off.has(`${commit}\0${id}`);
  const seen = new Set<string>();
  return links.map((l) => {
    // The added changes go on the commit's first record.
    const more = seen.has(l.commit) ? [] : (added.get(l.commit) ?? []).filter((id) => !l.changes.includes(id));
    seen.add(l.commit);
    return { ...l, changes: [...l.changes.filter(kept(l.commit)), ...more], ...(l.tied ? { tied: l.tied.filter((t) => kept(l.commit)(t.change)) } : {}) };
  });
}

/**
 * SemAtlas's links given back to committed changes that have a reason and code ids but no link to that reason
 * (2026-11-24: tie-old's untie, made over a faulty repair, took 18 changes' links away; when the repair was withdrawn
 * their ties came back without them). addLinks keeps a link already there as it is. The number of changes relinked.
 */
export function relinkTied(root: string): number {
  const linked = new Set(Object.values(loadLinks(root)).flat().map((l) => `${l.change}\0${l.item}`));
  const carried = new Set(readLinks(root).flatMap((l) => l.changes));
  const refs: NewLink[] = [];
  let n = 0;
  for (const c of readChanges(root)) {
    if (!carried.has(c.id) || !c.for?.items.length || !c.units?.length) continue;
    const missing = linksFor(c, c.for.items, c.for.readback_at).filter((r) => !linked.has(`${r.change}\0${r.item}`));
    if (!missing.length) continue;
    refs.push(...missing);
    n++;
  }
  if (refs.length) addLinks(root, refs, Infinity);
  return n;
}

/** The changes repairPulls marked as pulls, by id, with the move each one was. */
/**
 * The recorded changes whose work reached the project's checkout: those carried by a commit in its HEAD's history (by
 * the commit records). What SemAtlas may credit lines in it to when it gives back lost origins (atlas restoreOrigins).
 */
export function mergedChanges(root: string, project: string): Set<string> {
  let history: Set<string>;
  try {
    history = new Set(run(project, ["rev-list", "HEAD"]).split(/\r?\n/).filter(Boolean));
  } catch {
    return new Set();
  }
  return new Set(readLinks(root).filter((l) => history.has(l.commit)).flatMap((l) => l.changes));
}

/**
 * Every change the records hold as a pull, marked when it was made or repaired since: its id, with the files it pulled
 * (null for a whole pull). What SemAtlas's line record must not credit to anyone (atlas untagPulls).
 */
export function pullChanges(root: string): Map<string, Set<string> | null> {
  const out = new Map<string, Set<string> | null>();
  for (const c of readChanges(root)) {
    if (c.pull) out.set(c.id, null);
    else if (c.pulled) out.set(c.id, new Set(c.pulled.files));
  }
  return out;
}

function repairedPulls(root: string): Map<string, { from: string; to: string }> {
  return new Map([...activeRepairs(root).values()].flatMap((r) => (r.pull ? [[r.change, r.pull] as const] : [])));
}

// ------------------------------------------------------------------------------------------- integrity

/** The records files the check reads: each session's changes.jsonl, and the commits' and later ties' files. */
export function recordFiles(root: string): string[] {
  const out = ["links.jsonl", "ties.jsonl", REPAIRS].map((f) => join(root, f)).filter((f) => existsSync(f));
  try {
    for (const d of readdirSync(root, { withFileTypes: true })) {
      const f = join(root, d.name, "changes.jsonl");
      if (d.isDirectory() && existsSync(f)) out.push(f);
    }
  } catch {
    // no state yet
  }
  return out;
}

/**
 * The lines of a records file that can't be read (a crash left null bytes, a line cut short): each is a record the
 * readers skip, so a check that read past them would call lost work clean (the reference's B61).
 */
export function damagedLines(path: string): number[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  const bad: number[] = [];
  text.split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    if (line.includes("\u0000")) return void bad.push(i + 1);
    try {
      JSON.parse(line);
    } catch {
      bad.push(i + 1);
    }
  });
  return bad;
}

/** Every records file with unreadable lines, and which. */
export function damagedRecords(root: string): { file: string; lines: number[] }[] {
  return recordFiles(root).flatMap((file) => {
    const lines = damagedLines(file);
    return lines.length ? [{ file, lines }] : [];
  });
}

/**
 * Moves a records file's unreadable lines into `<file>.damaged` (as JSON strings, each with its line number and when
 * it was set aside), keeping the readable ones in place; the check then stops naming them. Returns how many moved.
 */
export function setAsideDamage(file: string, now = new Date().toISOString()): number {
  const bad = new Set(damagedLines(file));
  if (!bad.size) return 0;
  const lines = readFileSync(file, "utf8").split("\n");
  const kept = lines.filter((_, i) => !bad.has(i + 1));
  const aside = lines.flatMap((l, i) => (bad.has(i + 1) ? [`${JSON.stringify({ at: now, line: i + 1, text: l.replace(/\u0000/g, "\\0") })}\n`] : []));
  appendFileSync(`${file}.damaged`, aside.join(""));
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, kept.join("\n"));
  renameSync(temporary, file);
  return bad.size;
}

/** What Sieve's snapshot store holds: loose objects and their bytes. */
export function storeSize(root: string): { objects: number; bytes: number } {
  const dir = join(root, "snapshots", "objects");
  let objects = 0;
  let bytes = 0;
  try {
    for (const sub of readdirSync(dir)) {
      if (!/^[0-9a-f]{2}$/.test(sub)) continue;
      for (const f of readdirSync(join(dir, sub))) {
        objects++;
        bytes += statSync(join(dir, sub, f)).size;
      }
    }
  } catch {
    // no store yet
  }
  return { objects, bytes };
}

/**
 * Cleans Sieve's snapshot store: every loose object that nothing still needs is removed. Still needed: the trees of
 * calls waiting for their result, each SemAtlas map's tree and blobs, and the blobs the snapshot indexes hold (an
 * index trusts that its blobs exist). Trees of recorded changes aren't: a change's line keeps its files and whole diff,
 * and its tree ids stay as names only. Done under the snapshot lock, so no snapshot is writing meanwhile.
 */
export function cleanStore(project: string, root: string, until = Infinity): { objects: number; bytes: number; kept: number } {
  const home = homeProject(project);
  const repo = findRepo(home, root);
  if (!repo) throw new Error(`the project (${home}) is not in a git repository`);
  const release = lock(root, until, "snapshot-lock");
  if (!release) throw new Error("a snapshot held the store's lock for the whole time allowed");
  try {
    const store = join(root, "snapshots");
    const trees = new Set<string>();
    const blobs = new Set<string>();
    // Calls waiting for their result (under any name a reader moved them to).
    for (const d of existsSync(root) ? readdirSync(root, { withFileTypes: true }) : []) {
      const dir = join(root, d.name, PENDING);
      if (!d.isDirectory() || !existsSync(dir)) continue;
      for (const f of readdirSync(dir)) {
        const before = load<{ before?: string }>(join(dir, f), {}).before;
        if (before) trees.add(before);
      }
    }
    for (const map of [loadMap(root), ...checkoutMaps(root).values()]) {
      if (!map) continue;
      trees.add(map.tree);
      for (const b of [...Object.values(map.files ?? {}), ...Object.values(map.waiting ?? {})]) if (b) blobs.add(b);
    }
    for (const f of existsSync(store) ? readdirSync(store) : []) {
      if (!f.startsWith("index")) continue;
      const listed = run(home, ["ls-files", "-s", "-z"], snapshotEnv(root, repo, join(store, f))).split("\0");
      for (const e of listed) {
        const sha = e.split(" ")[1];
        if (sha) blobs.add(sha);
      }
    }
    const keep = new Set(blobs);
    if (trees.size) {
      const env = snapshotEnv(root, repo, join(store, "index"));
      const out = run(home, ["rev-list", "--objects", "--no-walk", "--missing=allow-any", "--stdin"], env, `${[...trees].join("\n")}\n`);
      for (const l of out.split(/\r?\n/)) if (l) keep.add(l.slice(0, l.indexOf(" ") < 0 ? undefined : l.indexOf(" ")));
    }
    let objects = 0;
    let bytes = 0;
    const dir = join(store, "objects");
    for (const sub of existsSync(dir) ? readdirSync(dir) : []) {
      if (!/^[0-9a-f]{2}$/.test(sub)) continue;
      for (const f of readdirSync(join(dir, sub))) {
        if (keep.has(sub + f)) continue;
        const path = join(dir, sub, f);
        bytes += statSync(path).size;
        rmSync(path, { force: true });
        objects++;
      }
    }
    return { objects, bytes, kept: keep.size };
  } finally {
    release();
  }
}

/** The changes and commits for an approved item, by its number ("2", "#2") or words of its text. */
export function findChanges(root: string, query: string): { changes: Change[]; links: CommitLink[] } {
  const q = query.trim();
  const number = /^#?\d+$/.test(q) ? Number(q.replace("#", "")) : null;
  const matches = (i: ItemRef) => (number !== null ? i.number === number : i.text.toLowerCase().includes(q.toLowerCase()));
  return {
    changes: readChanges(root).filter((c) => c.for?.items.some(matches)),
    links: readLinks(root).filter((l) => l.items.some((i) => i.kind !== "commitment" && matches(i))),
  };
}

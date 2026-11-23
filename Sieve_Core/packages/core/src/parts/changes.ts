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
 * names the checkout.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { addLinks, afterCommit, atlasOn, recordChange, type ChangeUnit, type NewLink } from "../atlas/index.js";
import { checkoutFor, type Checkout } from "../checkout.js";
import { pattern, type Config } from "../config.js";
import { findRepo, run, snapshotEnv, type Repo } from "../repo.js";
import { load, save } from "../state.js";
import { lastAgentText } from "../transcript.js";
import { changesFiles, itemId, lastReadback, type ReadbackState } from "./readback.js";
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
  /** The item's lasting id (readback.itemId), on records made from 2026-11-23; a commitment's own id (c-...). */
  id?: string;
  /** An approved item's number; 0 for an open commitment. */
  number: number;
  text: string;
  /** "commitment": an open commitment from the Commitments & Tasks bucket, not a read-back's item. */
  kind?: "commitment";
}

/** How a change's reason is named to a reader: "item 2", or "commitment c-0a1b2c3d". */
export const itemLabel = (i: { number: number; id?: string; kind?: string }) => (i.kind === "commitment" ? `commitment ${i.id}` : `item ${i.number}`);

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
  /** Changes that had no item and took what the commit named. */
  tied?: { change: string; readback_at: string; items: ItemRef[] }[];
}

interface Pending {
  before: string;
  at: string;
  /** HEAD before a git commit command (null when the repository has no commit yet). */
  head?: string | null;
  /** The other checkout the call works in (absent: the project itself). */
  checkout?: Checkout;
}

const PENDING = "changes-pending";

/**
 * The project's repository, found once per session (kept in the session folder). Outside a repository, one note goes
 * into changes.jsonl and nothing else happens; it is looked for again next time, in case one was made.
 */
function repoFor(project: string, root: string, folder: string, now: string): Repo | null {
  const file = join(folder, "changes-repo.json");
  const known = load<{ project?: string; repo?: Repo | null; noted?: boolean }>(file, {});
  if (known.project === project && known.repo) return known.repo;
  const repo = findRepo(project, root);
  if (repo) {
    save(file, { project, repo });
    return repo;
  }
  if (!(known.project === project && known.noted)) {
    append(join(folder, "changes.jsonl"), {
      at: now,
      note: `The project (${project}) is not in a git repository (or git can't be run), so Sieve keeps no exact changes for it.`,
    });
    save(file, { project, repo: null, noted: true });
  }
  return null;
}

/**
 * The project's working tree as a git tree id. The index is Sieve's own, kept between calls so unchanged files aren't
 * read again; each call works on its own copy, so calls running at once don't wait on one lock.
 */
export function snapshot(project: string, root: string, repo: Repo, tag: string, checkout: string | null = null): string {
  const store = join(root, "snapshots");
  mkdirSync(join(store, "objects"), { recursive: true });
  // Each checkout keeps its own index (all share one object folder, so their trees can be compared).
  const shared = join(store, checkout ? `index-${checkout}` : "index");
  const own = join(store, `index.${process.pid}.${tag}`);
  try {
    if (existsSync(shared)) copyFileSync(shared, own);
  } catch {
    // no copy: this snapshot starts from an empty index, which only makes it slower
  }
  try {
    const env = snapshotEnv(root, repo, own);
    const exclude = repo.exclude ? [`:(exclude)${repo.exclude}`] : [];
    run(project, ["-c", "core.safecrlf=false", "add", "-A", "--", ".", ...exclude], env);
    const tree = run(project, ["write-tree", ...(repo.prefix ? [`--prefix=${repo.prefix}`] : [])], env).trim();
    try {
      renameSync(own, shared);
    } catch {
      // another call is reading the shared index: it stays as it was
    }
    return tree;
  } finally {
    rmSync(own, { force: true });
  }
}

function files(project: string, root: string, repo: Repo, before: string, after: string): FileChange[] {
  const env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  const words = run(project, ["diff-tree", "-r", "-z", "-M", "--name-status", before, after], env).split("\0");
  const out: FileChange[] = [];
  for (let i = 0; i < words.length; ) {
    const status = words[i++] ?? "";
    if (!status) continue;
    const letter = status[0] as string;
    if (letter === "R" || letter === "C") {
      const from = words[i++] ?? "";
      out.push({ path: words[i++] ?? "", status: letter, from });
    } else {
      out.push({ path: words[i++] ?? "", status: letter });
    }
  }
  return out;
}

function diff(project: string, root: string, repo: Repo, before: string, after: string): string {
  const env = snapshotEnv(root, repo, join(root, "snapshots", "index"));
  return run(project, ["-c", "core.quotepath=false", "diff-tree", "-r", "-p", "-M", "--no-color", "--no-ext-diff", "--no-textconv", before, after], env);
}

function head(project: string): string | null {
  try {
    return run(project, ["rev-parse", "-q", "--verify", "HEAD"]).trim() || null;
  } catch {
    return null;
  }
}

function append(path: string, line: object): void {
  mkdirSync(join(path, ".."), { recursive: true });
  appendFileSync(path, `${JSON.stringify(line)}\n`);
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "_");

/** PreToolUse: the tree before a call that can change files. Never stops the call. */
export function beforeTool(config: Config, project: string, root: string, folder: string, input: Record<string, unknown>, now: string): void {
  if (!config.settings.changes?.enabled) return;
  const tool = String(input.tool_name ?? "");
  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const id = String(input.tool_use_id ?? "");
  if (!id || !changesFiles(tool, args, config.rules.lists["readback.read_only"], config.rules.lists["readback.read_only_powershell"])) return;
  const cwd = String(input.cwd ?? project);
  // A command that commits works where its git commit runs, whatever folder it moves to afterwards.
  const commit = tool === "Bash" || tool === "PowerShell" ? commandMatch(String(args.command ?? ""), pattern(config, "changes.git_commit"), cwd) : null;
  const checkout = checkoutFor(project, commit ? commit.dir : placeOf(tool, args, cwd));
  const repo = repoIn(checkout, project, root, folder, now);
  if (!repo) return;
  const pending: Pending = { before: snapshot(checkout.project, root, repo, safe(id), checkout.key), at: now };
  if (checkout.key) pending.checkout = checkout;
  if (commit) pending.head = head(checkout.project);
  save(join(folder, PENDING, `${safe(id)}.json`), pending);
}

/** Where a call works: the file of a file tool, else the folder a command runs in (after its cd or git -C). */
function placeOf(tool: string, args: Record<string, unknown>, cwd: string): string {
  const file = args.file_path ?? args.notebook_path;
  if (typeof file === "string" && file) return file;
  if ((tool === "Bash" || tool === "PowerShell") && typeof args.command === "string") return commandDir(args.command, cwd);
  return cwd;
}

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
): void {
  if (!config.settings.changes?.enabled) return;
  const started = Date.now();
  const id = String(input.tool_use_id ?? "");
  const file = join(folder, PENDING, `${safe(id)}.json`);
  const pending = id ? load<Pending | null>(file, null) : null;
  if (!pending) return;
  try {
    const checkout: Checkout = pending.checkout ?? { project, key: null };
    const repo = repoIn(checkout, project, root, folder, now);
    if (!repo) return;
    const here = checkout.project;
    const after = snapshot(here, root, repo, safe(id), checkout.key);
    const tool = String(input.tool_name ?? "");
    const args = (input.tool_input ?? {}) as Record<string, unknown>;
    if (after !== pending.before) {
      const line: Record<string, unknown> = { at: now, id, tool, ok };
      if (checkout.key) line.checkout = here.replace(/\\/g, "/");
      if (typeof input.agent_id === "string" && input.agent_id) line.agent = { id: input.agent_id, type: input.agent_type ?? null };
      if (typeof args.description === "string" && args.description) line.action = plainText(redact(config, args.description));
      line.input = plainText(redact(config, brief(tool, args)));
      line.before = pending.before;
      line.after = after;
      line.files = files(here, root, repo, pending.before, after);
      const patch = diff(here, root, repo, pending.before, after);
      line.diff = plainText(redact(config, patch));
      const tied = itemFor(config, folder, typeof args.description === "string" ? args.description : "", String(input.transcript_path ?? ""));
      if (tied) line.for = tied;
      if (atlasOn(config)) {
        const session = folder.split(/[\\/]/).pop() ?? "";
        const items = (tied?.items ?? []).map((i) => i.id ?? itemId(session, tied?.readback_at ?? "", i.number));
        try {
          const got = recordChange(config, here, root, repo, { id, at: now, before: pending.before, after, patch }, started + deadlineMs, now, items, checkout.key);
          if (got.units) line.units = got.units;
          if (got.note) line.units_note = got.note;
        } catch (error) {
          // The change itself is still kept; only its code ids are missing, and it says why.
          line.units_note = `SemAtlas couldn't take this change's code ids: ${(error as Error).message}`;
        }
      }
      append(join(folder, "changes.jsonl"), line);
    }
    if (pending.head !== undefined) {
      const said = `${String(args.command ?? "")}\n${lastAgentText(String(input.transcript_path ?? ""))}`;
      linkCommits(config, here, root, folder, pending.head, now, said, started + deadlineMs, project);
      // The map moves forward to the commit (a failure here leaves it for the next change, which catches it up).
      if (atlasOn(config)) afterCommit(config, here, root, repo, after, started + deadlineMs, now, checkout.key);
    }
  } finally {
    rmSync(file, { force: true });
  }
}

// ------------------------------------------------------------------------------------------ approved items

/** The items a read-back approves: its numbered lines, less those it marks still open, with number and text. */
export function approvedList(config: Config, readback: string): ItemRef[] {
  const item = pattern(config, "readback.item");
  const open = pattern(config, "readback.item_open");
  // Only the reply's last read-back: a reply may hold an earlier one, or numbered lists, above the one confirmed.
  return lastReadback(config, readback)
    .split("\n")
    .filter((line) => item.test(line) && !open.test(line))
    .map((line) => ({
      number: Number(/\d+/.exec(line)?.[0]),
      text: line
        .replace(/^[ \t>*_]*\d+[.)]\s+/, "")
        .replace(/\*\*|__/g, "")
        .trim(),
    }));
}

/** The item numbers a text names, by each mention in order (changes.item_ref). */
function mentions(config: Config, text: string): number[][] {
  const ref = pattern(config, "changes.item_ref");
  const all = new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`);
  return [...text.matchAll(all)].map((m) => (m[0].match(/\d+/g) ?? []).map(Number));
}

function itemFor(config: Config, folder: string, description: string, transcript: string): ChangeFor | undefined {
  if (!config.settings.readback.enabled) return undefined;
  const state = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  const last = state.confirmed.at(-1);
  // A read-back the owner has moved on from binds nothing: a wrong link is worse than none (the reference's C8 trial
  // failed on edits given to whatever was open, not to what governed them).
  if (!last || last.ended) return undefined;
  const at = last.at;
  const session = basename(folder);
  const approved = approvedList(config, last.readback).map((i) => ({ id: itemId(session, at, i.number), ...i }));
  // One approved item no longer ties every change made after it (owner, 2026-11-23, read-back item 3: unrelated work
  // had been tied to a read-back's only item, such as hook code to "Create the .env for the npm token"): a change is
  // tied when something names its item, as with several, or by the commit that carries it.
  if (!approved.length) return { readback_at: at, how: "unnumbered", items: [] };
  // The call's description names its item(s); else the agent's words before the call, where the item it names last is
  // the one it is working on ("Item 1 is done. Now for 2").
  let how = "description";
  let named = [...new Set(mentions(config, description).flat())];
  if (!named.length && transcript) {
    how = "reply";
    named = [...new Set(mentions(config, lastAgentText(transcript)).at(-1) ?? [])];
  }
  const items = approved.filter((i) => named.includes(i.number));
  const stray = named.filter((n) => !approved.some((i) => i.number === n));
  const note = stray.length
    ? `names ${stray.length === 1 ? "item" : "items"} ${stray.join(", ")}, which the read-back doesn't approve`
    : undefined;
  return { readback_at: at, how: items.length ? how : "unnamed", items, ...(note ? { note } : {}) };
}

// ------------------------------------------------------------------------------------------------ commits

/**
 * The reasons a text names: the numbers of the session's open read-back's approved items it mentions
 * (changes.item_ref), and the ids of open commitments it mentions (records.commitment_ref). A read-back the owner has
 * moved on from, a number it doesn't approve and a commitment that isn't outstanding name nothing. With `asOf`, the
 * read-back open at that time is the one (an old commit's), and a commitment counts unless it was dropped.
 */
export function namedReasons(config: Config, root: string, folder: string, text: string, asOf?: string): { readback_at: string; items: ItemRef[] } {
  const items: ItemRef[] = [];
  let at = "";
  const state = load<ReadbackState>(join(folder, "readback.json"), { pending: null, confirmed: [] });
  const last = asOf ? state.confirmed.filter((r) => r.at <= asOf && !(r.ended && r.ended <= asOf)).at(-1) : state.confirmed.at(-1);
  if (config.settings.readback.enabled && last && (asOf || !last.ended)) {
    const named = new Set(mentions(config, text).flat());
    const session = basename(folder);
    for (const i of approvedList(config, last.readback)) {
      if (named.has(i.number)) items.push({ id: itemId(session, last.at, i.number), ...i });
    }
    if (items.length) at = last.at;
  }
  const ref = pattern(config, "records.commitment_ref");
  const ids = new Set([...text.matchAll(new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`))].map((m) => m[0].toLowerCase()));
  if (ids.size) {
    const open = load<{ items?: { id: string; text: string; status: string }[] }>(join(root, "buckets", "commitments_tasks.json"), {}).items ?? [];
    const counts = (status: string) => (asOf ? status !== "dropped" : status === "outstanding");
    for (const c of open) if (counts(c.status) && ids.has(c.id.toLowerCase())) items.push({ kind: "commitment", id: c.id, number: 0, text: c.text });
  }
  return { readback_at: at, items };
}

function linkCommits(config: Config, project: string, root: string, folder: string, before: string | null, now: string, said = "", until = Infinity, main = project): void {
  const after = head(project);
  if (!after || after === before) return;
  const shas = run(project, ["rev-list", "--reverse", before ? `${before}..${after}` : after]).split(/\r?\n/).filter(Boolean);
  const session = folder.split(/[\\/]/).pop() ?? "";
  const done = new Set(readLinks(root).filter((l) => l.session === session).flatMap((l) => l.changes));
  // Only the changes made in the checkout the commit was made in (found live, 2026-11-23: a pull in the main
  // checkout, to the same files, was carried and tied by a worktree's commit).
  const mine = sessionChanges(folder, session).filter((c) => !c.note && c.id && samePlace(c.checkout ?? main, project));
  const named = said ? namedReasons(config, root, folder, said) : { readback_at: "", items: [] };
  const sameItem = (a: { readback_at: string } & ItemRef, b: { readback_at: string } & ItemRef) =>
    a.kind === "commitment" || b.kind === "commitment" ? a.id === b.id : a.readback_at === b.readback_at && a.number === b.number;
  for (const commit of shas) {
    const committed = run(project, ["diff-tree", "--root", "-r", "--no-commit-id", "--name-only", "-z", "--relative", commit]).split("\0").filter(Boolean);
    const set = new Set(committed);
    const picked = mine.filter((c) => !done.has(c.id) && (c.files ?? []).some((f) => set.has(f.path) || (f.from !== undefined && set.has(f.from))));
    for (const c of picked) done.add(c.id);
    // Changes with no item take what the commit names.
    const tied: NonNullable<CommitLink["tied"]> = named.items.length
      ? picked.filter((c) => !c.for?.items.length).map((c) => ({ change: c.id, readback_at: named.readback_at, items: named.items }))
      : [];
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
export function workIsHere(change: Pick<Change, "checkout" | "files" | "diff"> | undefined, here: string, undoes = false): boolean {
  if (!change?.checkout || samePlace(change.checkout, here)) return true;
  // An undo (only lines an earlier change in its checkout took out) is no work for an item elsewhere.
  if (undoes) return false;
  const added = diffLines(change.diff, "+");
  if (!added.length) return true;
  const text = (change.files ?? [])
    .map((f) => {
      try {
        return readFileSync(join(here, f.path), "utf8");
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
  const ties = new Map<string, { readback_at: string; items: ItemRef[]; how: string }>();
  for (const l of readLinks(root)) for (const t of l.tied ?? []) ties.set(t.change, { ...t, how: "commit" });
  for (const t of jsonLines<{ change: string; readback_at: string; items: ItemRef[]; how: string }>(join(root, "ties.jsonl"))) {
    if (!ties.has(t.change) || t.how.startsWith("untied")) ties.set(t.change, t);
  }
  for (const c of all) {
    const t = ties.get(c.id);
    // An untie (records.tieOld: an old silent tie to a read-back's only item on a change no commit carried) takes the
    // tie away; any other tie only fills a change that had none.
    const untie = t?.how.startsWith("untied") === true;
    if (t && (untie || !c.for?.items.length)) c.for = { readback_at: t.readback_at, how: t.how, items: t.items };
  }
  return all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** Whether two folders are the same place (case aside on Windows). */
export { samePlace };

/** Every commit linked to its changes' items, oldest first. */
export function readLinks(root: string): CommitLink[] {
  return jsonLines<CommitLink>(join(root, "links.jsonl"));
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

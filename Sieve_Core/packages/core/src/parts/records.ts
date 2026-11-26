/**
 * The records check and the rules that enforce it (owner, 2026-11-23: "there needs to be new rules and enforcement to
 * prevent these failings", after most of a day's changes were found tied to no approved item and work was called done
 * once its tests passed, without its records being looked at).
 *
 * The check: of the changes in scope, each committed one has a reason (an approved item or an open commitment) and,
 * where it touched code SemAtlas knows, SemAtlas's links; each commit in scope has its record (links.jsonl); no work is
 * left uncommitted; no change was committed outside a recorded commit. Changes recorded before the rules went live
 * (records-baseline.json, written the first time they run in a repo) are left out; so are undos in a worktree, work
 * put back since (its files are as they were, with no commit since), and work in a worktree that is gone without a
 * commit (thrown away).
 *
 * The rules, each switched off by its id in a layer's rules.json:
 * - reason_per_commit (before a git commit): stopped while the session's uncommitted changes it would carry have no
 *   reason and the commit (its command, its message file, or the agent's words before it in this turn) names none
 *   (changes.ts ties what it names); what it names that doesn't count is said.
 * - merge_when_clean (before gh pr merge): stopped until the pull request's commits are clean.
 * - done_means_checked (a foreground Stop hook): a turn whose texts say work is done (the claim reader, claims.ts) is
 *   sent back while the records of the agent's own work since the last clean check aren't clean; when Claude Code says
 *   the turn already went back once (stop_hook_active), while the hold forbids the commit it would ask for, or when the
 *   reply is a read-back, it is reported to the owner instead. A change nothing could be the reason for is said once.
 * - known_faults (the same Stop hook; owner, 2026-11-23, the fix plan's read-back item 4): a turn whose texts claim the
 *   whole system works or that all its faults are fixed (the claim reader's kind "whole") is sent back while a test in
 *   the paths the repo names (settings known_faults.paths; faults.ts) is still marked as a known failure, whether or
 *   not the records are clean; sent back and reported as done_means_checked is. No paths named: nothing happens.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { addLinks, atlasOn, loadLinks, removeLinks, type NewLink } from "../atlas/index.js";
import { itemId } from "../ids.js";
import { checkoutFor, homeProject } from "../checkout.js";
import { pattern, type Config } from "../config.js";
import { elsewhere, type Copy } from "../copies.js";
import { answered, askExtensions, type DoneFinding } from "../extensions.js";
import { mainBranch } from "../reading.js";
import { run } from "../repo.js";
import { load, save } from "../state.js";
import { turnReplyPieces, turnTextAt } from "../transcript.js";
import { callRole, type CallOptions, type RoleResult } from "../models.js";
import { claimsOf, patternClaims, patternNote, readClaims } from "../claims.js";
import { faultPaths, faultsLine, knownFaults } from "../faults.js";
import { approvedList, onTool as readbackHold } from "./readback.js";
import { unreviewed, unreviewedLines } from "./content.js";
import { damagedRecords, diffLines, itemLabel, linksFor, mergeOwnFiles, namedReasons, plainMerge, readChanges, readLinks, samePlace, saveCheck, sinceLastCommit, undoes, type Change, type CommitLink, type ItemRef } from "./changes.js";
import { commandMatch, maskQuoted } from "./rulecheck.js";

export interface Scope {
  /** What the scope is, for the report: "pull request 447", "this session since 2026-11-23T18:00". */
  label: string;
  /** Committed changes: each needs a reason and, for code, SemAtlas's links. */
  committed: Change[];
  /** Commits in scope with no record. */
  unrecorded: { commit: string; subject: string }[];
  /** Work left uncommitted, by checkout: the files. */
  uncommitted: { checkout: string; files: string[] }[];
  /** Changes committed outside any recorded commit, with the commit's subject. */
  outside: { change: Change; commit: string; subject?: string }[];
  /** Recorded commits carrying files that none of their recorded changes touched (work made where Sieve didn't see). */
  uncovered?: { commit: string; subject: string; files: string[] }[];
  /** Records files with unreadable lines (null bytes, cut lines): the work they held is missing from this check. */
  damaged?: { file: string; lines: number[] }[];
  /** How many other copies of the project on this machine were searched for records (copies.ts). */
  copies?: number;
}

export interface Report {
  label: string;
  clean: boolean;
  counts: { committed: number; with_reason: number; with_code: number; code_linked: number; unrecorded: number; uncommitted: number; outside: number };
  problems: string[];
  /** What the check couldn't search (other machines' copies), when a commit had no record. */
  note?: string;
}

const short = (sha: string) => sha.slice(0, 8);
const filesOf = (c: Change) => (c.files ?? []).map((f) => f.path).join(", ") || "no files";

/** Whether a rule is on in this repo: present in the merged rules and not switched off. */
export const ruleOn = (config: Config, id: string) => {
  const rule = (config.rules.rules ?? []).find((r) => r.id === id);
  return !!rule && rule.enabled !== false;
};

/** When the rules went live in this repo: written the first time they run, so earlier work isn't judged. */
export function baseline(root: string, now = new Date().toISOString()): string {
  const file = join(root, "records-baseline.json");
  const known = load<{ at?: string }>(file, {});
  if (known.at) return known.at;
  save(file, { at: now });
  return now;
}

/** Files of `files` that differ from HEAD in a checkout's project folder (changed, staged, or new), or null outside git. */
function differing(dir: string, files: string[]): Set<string> | null {
  if (!files.length) return new Set();
  try {
    const out = run(dir, ["-c", "core.quotepath=false", "status", "--porcelain", "-z", "--untracked-files=all", "--", ...files]);
    const words = out.split("\0").filter(Boolean);
    const top = run(dir, ["rev-parse", "--show-prefix"]).trim();
    const got = new Set<string>();
    for (let i = 0; i < words.length; i++) {
      const w = words[i] as string;
      const path = w.slice(3);
      if (w[0] === "R" || w[0] === "C") i++; // a rename's old path follows
      got.add(top && path.startsWith(top) ? path.slice(top.length) : path);
    }
    return got;
  } catch {
    return null;
  }
}

/** Commits since a time that touched any of the files, in a checkout's project folder. */
function commitsSince(dir: string, at: string, files: string[], head?: string | null): string[] {
  if (!files.length) return [];
  // git's times are whole seconds, and --since keeps a commit made in the change's own second even when it came before
  // the change (found 2026-11-24: a repo's first commit, made in the same second as a put-back change, looked like it
  // carried the change; the records test failed about one run in three). A commit in that second that HEAD already
  // held when the call began (the change's `head`, kept for shell calls) came before it and is passed over.
  const second = Math.floor(Date.parse(at) / 1000);
  try {
    return run(dir, ["log", "--format=%H %ct", `--since=${at}`, "--", ...files])
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.split(" "))
      .filter(([sha = "", t]) => !(Number(t) === second && head && heldBy(dir, sha, head)))
      .map(([sha = ""]) => sha);
  } catch {
    return [];
  }
}

/** Whether `head` is the commit `sha` or descends from it. */
function heldBy(dir: string, sha: string, head: string): boolean {
  try {
    run(dir, ["merge-base", "--is-ancestor", sha, head]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a commit's own diff holds a recorded change's work: more than half the lines the change added (not only
 * moved), or for a change that only took lines out, more than half of those. Some, not all: work edited again before
 * its commit still counts. More than half, not one: measured live, 2026-11-23, a later merge touching the same files
 * held 3 of a pull's 223 lines (boilerplate test lines), and every earlier pull looked committed outside.
 */
export function holdsWork(c: Pick<Change, "diff">, patch: string): boolean {
  const taken = new Set(diffLines(c.diff, "-"));
  const fresh = diffLines(c.diff, "+").filter((l) => !taken.has(l));
  const [mine, theirs] = fresh.length ? [fresh, new Set(diffLines(patch, "+"))] : [[...taken], new Set(diffLines(patch, "-"))];
  return mine.length > 0 && mine.filter((l) => theirs.has(l)).length * 2 > mine.length;
}

/** Whether a commit (against its first parent) holds a recorded change's work in the given files. */
function carries(dir: string, sha: string, files: string[], c: Change): boolean {
  let patch = "";
  try {
    patch = run(dir, ["diff", `${sha}^1`, sha, "--", ...files]);
  } catch {
    try {
      patch = run(dir, ["show", "--format=", sha, "--", ...files]); // a first commit has no parent
    } catch {
      return false;
    }
  }
  return holdsWork(c, patch);
}

/**
 * The scope of some recorded changes: which were committed in a recorded commit, which are still uncommitted in their
 * checkout, and which went into a commit outside any recorded call. `project` is the main checkout's project folder.
 */
export function changesScope(root: string, project: string, changes: Change[], label: string): Scope {
  const links = readLinks(root);
  const linked = new Set(links.flatMap((l) => l.changes));
  const recorded = new Set(links.map((l) => l.commit));
  const undone = undoes(readChanges(root));
  const scope: Scope = { label, committed: [], unrecorded: [], uncommitted: [], outside: [], damaged: damagedRecords(root) };
  const left = new Map<string, Set<string>>();
  for (const c of changes) {
    // A pull (changes.pullOf) is commits made elsewhere coming in: no work of its own, so it needs no reason.
    if (c.note || c.pull || !c.id || undone.has(c.id)) continue;
    if (linked.has(c.id)) {
      scope.committed.push(c);
      continue;
    }
    const dir = c.checkout ?? project;
    if (!existsSync(dir)) continue; // a worktree gone without a commit: the work was thrown away
    const files = (c.files ?? []).map((f) => f.path);
    const now = differing(dir, files);
    if (now === null) continue;
    const still = files.filter((f) => now.has(f));
    if (still.length) {
      const key = c.checkout ? dir : project;
      const set = left.get(key) ?? new Set<string>();
      for (const f of still) set.add(f);
      left.set(key, set);
      continue;
    }
    // Its files are as HEAD has them: put back since, or committed outside a recorded call: a commit since then whose
    // own diff holds the change's lines (found live, 2026-11-23: a later merge touching the same file made every
    // earlier pull look committed outside).
    const carrying = commitsSince(dir, c.at, files, c.head).filter((sha) => !recorded.has(sha) && carries(dir, sha, files, c));
    if (carrying.length) scope.outside.push({ change: c, commit: carrying.at(-1) as string, subject: subjectOf(dir, carrying.at(-1) as string) });
  }
  for (const [checkout, files] of left) scope.uncommitted.push({ checkout, files: [...files] });
  return scope;
}

/** The scope of a session's changes since a time. */
export function sessionScope(root: string, folder: string, project: string, since: string): Scope {
  const session = basename(folder);
  const changes = readChanges(root).filter((c) => c.session === session && c.at > since);
  return changesScope(root, project, changes, `this session's changes since ${since}`);
}

function subjectOf(dir: string, sha: string): string {
  try {
    return run(dir, ["show", "-s", "--format=%s", sha]).trim();
  } catch {
    return ""; // the commit isn't here: it is named by its id alone
  }
}

// A merge commit that is exactly git's own automatic merge of its parents (changes.plainMerge) needs no record
// (2026-11-24: `git merge --no-edit origin/main` in a pull request's worktree made one, and merge_when_clean stopped
// the pull request over it); a merge whose tree differs from that still needs its record.

// A merge's own files: changes.mergeOwnFiles.

/**
 * Records written before linkCommits kept a merge to its own files (2026-11-26, #541): a change to a file the merge
 * brought in but didn't commit was linked to the merge, and the later commit that carries it looked uncovered. Read
 * now, such a change counts for a commit whose own diff holds its work in that file.
 */
function heldElsewhere(sources: { links: CommitLink[]; changes: Change[] }[], project: string, sha: string, file: string): Change | undefined {
  const owns = new Map<string, Set<string> | null>();
  for (const s of sources) {
    for (const c of s.changes) {
      if (!c.id || !(c.files ?? []).some((f) => f.path === file || f.from === file)) continue;
      for (const l of s.links) {
        if (l.commit === sha || !l.changes.includes(c.id)) continue;
        if (!owns.has(l.commit)) owns.set(l.commit, mergeOwnFiles(project, l.commit));
        const own = owns.get(l.commit);
        if (own && !own.has(file) && carries(project, sha, [file], c)) return c;
      }
    }
  }
  return undefined;
}

/**
 * The scope of some commits: each needs its record, and the changes their records carry are checked. A commit with
 * two records (two calls saw it made: changes.linkCommits) is read with both. A commit this copy has no record of is
 * looked for in the records of the project's other copies on this machine (`copies`, copies.ts).
 */
export function commitScope(_config: Config, root: string, shas: string[], project: string, label = "these commits", copies: Copy[] = []): Scope {
  const sources = [{ root, project, links: readLinks(root), changes: readChanges(root) }];
  const scope: Scope = { label, committed: [], unrecorded: [], uncommitted: [], outside: [], uncovered: [], damaged: damagedRecords(root), copies: copies.length };
  const seen = new Set<string>();
  let read = false;
  for (const sha of shas) {
    let found = sources.flatMap((s) => s.links.filter((l) => l.commit === sha).map((l) => ({ l, s })));
    if (!found.length && copies.length && !read) {
      read = true;
      for (const c of copies) {
        // A copy's change with no checkout named was made in that copy's own project folder.
        const own = (ch: Change) => (ch.checkout ? ch : { ...ch, checkout: c.project.replace(/\\/g, "/") });
        sources.push({ root: c.root, project: c.project, links: readLinks(c.root), changes: readChanges(c.root).map(own) });
        scope.damaged!.push(...damagedRecords(c.root));
      }
      found = sources.flatMap((s) => s.links.filter((l) => l.commit === sha).map((l) => ({ l, s })));
    }
    if (!found.length) {
      if (!plainMerge(project, sha)) scope.unrecorded.push({ commit: sha, subject: subjectOf(project, sha) });
      continue;
    }
    const covered = new Set<string>();
    for (const { l, s } of found) {
      for (const c of s.changes) {
        if (!l.changes.includes(c.id)) continue;
        for (const f of c.files ?? []) for (const p of [f.path, f.from]) if (p) covered.add(p);
        if (!seen.has(c.id)) (seen.add(c.id), scope.committed.push(c));
      }
    }
    // A commit seen made (its checkout's HEAD moved during a call) whose files no recorded change touched: the work was
    // done where Sieve didn't look (a write into another checkout through a variable, or outside any call).
    // A merge's own work is only where its tree differs from git's automatic merge of its parents (a conflict resolved,
    // an edit made in it): the files it brought in from the other side are commits made elsewhere (found live
    // 2026-11-24, #464: every file main brought in was reported as work no recorded change holds).
    const own = mergeOwnFiles(project, sha);
    const files = [...new Set(found.flatMap(({ l }) => l.files))].filter((f) => {
      if (covered.has(f) || (own && !own.has(f))) return false;
      const held = heldElsewhere(sources, project, sha, f);
      if (held && !seen.has(held.id)) (seen.add(held.id), scope.committed.push(held));
      return !held;
    });
    if (files.length) scope.uncovered!.push({ commit: sha, subject: found[0]?.l.subject ?? "", files });
  }
  return scope;
}

/** The commit that carried a recorded change (its first record). */
function carrierOf(links: CommitLink[], id: string): CommitLink | undefined {
  return links.find((l) => l.changes.includes(id));
}

/** The records check of a scope. */
export function checkRecords(config: Config, root: string, scope: Scope): Report {
  const problems: string[] = [];
  const refs = atlasOn(config) ? new Set(Object.values(loadLinks(root)).flatMap((rs) => rs.map((r) => r.change))) : null;
  const links = readLinks(root);
  let withReason = 0;
  let withCode = 0;
  let linkedCode = 0;
  for (const d of scope.damaged ?? []) {
    problems.push(
      `records file ${d.file} has ${d.lines.length} unreadable line${d.lines.length === 1 ? "" : "s"} (line ${d.lines.join(", ")}): what ${d.lines.length === 1 ? "it" : "they"} held is missing from this check, so it can't be called clean. Look at the file, then \`sieve check --records --set-aside-damage\` moves them to ${basename(d.file)}.damaged`,
    );
  }
  for (const u of scope.unrecorded) {
    problems.push(`commit ${short(u.commit)}${u.subject ? ` (${u.subject})` : ""} has no record: it was made outside a recorded call, so its changes have no reason`);
  }
  for (const u of scope.uncovered ?? []) {
    problems.push(
      `commit ${short(u.commit)}${u.subject ? ` (${u.subject})` : ""} carries work no recorded change holds, so it has no diff or reason on record: ${u.files.join(", ")} (written where Sieve didn't look: into another checkout through a variable, or outside any call)`,
    );
  }
  // One cause, one problem: the changes a commit carried with no reason are listed under that commit.
  const unreasoned = new Map<string, Change[]>();
  for (const c of scope.committed) {
    if (!c.diff) problems.push(`change ${c.id} (${filesOf(c)}) has no diff`);
    const reasoned = !!c.for?.items.length;
    if (reasoned) withReason++;
    else {
      const key = carrierOf(links, c.id)?.commit ?? `change ${c.id}`;
      unreasoned.set(key, [...(unreasoned.get(key) ?? []), c]);
    }
    if (refs && c.units?.length) {
      withCode++;
      if (refs.has(c.id)) linkedCode++;
      else if (reasoned) problems.push(`change ${c.id} (${filesOf(c)}) has SemAtlas ids, but no link to its reason`);
    } else if (refs && c.units_note && reasoned) {
      problems.push(`change ${c.id} (${filesOf(c)}) has no code ids, so SemAtlas couldn't link it: ${c.units_note}`);
    }
  }
  const listed = (cs: Change[]) => cs.map((c) => `change ${c.id} (${c.tool}: ${filesOf(c)})`).join("; ");
  // What the commit named, from all its records (a commit two calls saw made has two): its message's reasons are tied to
  // other changes it carries, or to none (found live, 2026-11-24: commit 6c562925 named c-bd762203, and the report said
  // it named no approved item).
  for (const [key, cs] of unreasoned) {
    const records = links.filter((l) => l.commit === key);
    const link = records[0];
    if (!link) {
      problems.push(`${listed(cs)} has no reason: its commit named no approved item or open commitment`);
      continue;
    }
    const head = `commit ${short(key)}${link.subject ? ` (${link.subject})` : ""}`;
    const theirs = cs.length === 1 ? "its change has" : `its ${cs.length} changes have`;
    const named: string[] = [];
    for (const r of records) for (const i of r.items) if (!named.includes(itemLabel(i))) named.push(itemLabel(i));
    const notes = [...new Set(records.map((r) => r.note).filter((n): n is string => !!n))];
    const why = notes.length ? ` (it ${notes.join("; ")})` : "";
    problems.push(
      named.length
        ? `${head} names ${named.join(", ")}, but ${cs.length === 1 ? "this change it carries isn't" : `these ${cs.length} changes it carries aren't`} tied to it, so ${cs.length === 1 ? "it has" : "they have"} no reason${why}: ${listed(cs)}. Sieve ties a commit's untied changes to what it names when the judge finds they fit, or by rule (only changes to the files already tied to it): commit them again naming what they are for`
        : `${head} named no approved item or open commitment${why}, so ${theirs} no reason: ${listed(cs)}`,
    );
  }
  for (const u of scope.uncommitted) problems.push(`work left uncommitted in ${u.checkout}: ${u.files.join(", ")}`);
  const outside = new Map<string, Scope["outside"]>();
  for (const o of scope.outside) outside.set(o.commit, [...(outside.get(o.commit) ?? []), o]);
  for (const [commit, os] of outside) {
    const subject = os[0]?.subject;
    const cs = os.map((o) => o.change);
    problems.push(
      `commit ${short(commit)}${subject ? ` (${subject})` : ""} was made outside a recorded commit, so ${cs.length === 1 ? "the change it carries has" : `the ${cs.length} changes it carries have`} no reason: ${listed(cs)}`,
    );
  }
  return {
    label: scope.label,
    clean: problems.length === 0,
    counts: {
      committed: scope.committed.length,
      with_reason: withReason,
      with_code: withCode,
      code_linked: linkedCode,
      unrecorded: scope.unrecorded.length,
      uncommitted: scope.uncommitted.reduce((n, u) => n + u.files.length, 0),
      outside: scope.outside.length,
    },
    problems,
    ...(scope.unrecorded.length && scope.copies !== undefined ? { note: elsewhere(scope.copies) } : {}),
  };
}

/** The report as lines for the owner or the agent. */
export function reportLines(report: Report): string[] {
  const n = report.counts;
  // with_code counts changes SemAtlas took ids for: code units, or a whole file (a document has a file id too).
  const head = `Records of ${report.label}: ${report.clean ? "clean" : `${report.problems.length} problem${report.problems.length === 1 ? "" : "s"}`}. ${n.committed} committed change${n.committed === 1 ? "" : "s"}, ${n.with_reason} with a reason; ${n.with_code} with SemAtlas ids, ${n.code_linked} of them linked; ${n.unrecorded} commit${n.unrecorded === 1 ? "" : "s"} with no record; ${n.uncommitted} file${n.uncommitted === 1 ? "" : "s"} uncommitted; ${n.outside} committed outside a recorded commit.`;
  return [head, ...report.problems.map((p) => `- ${p}`), ...(report.note ? [report.note] : [])];
}

/**
 * The commits a pull request carries: with its number, GitHub's answer (gh pr view); else, or when gh can't answer,
 * the commits the command's checkout has that its default branch doesn't. Null when neither is known.
 */
export function prCommits(dir: string, number: string | null): string[] | null {
  if (number) {
    try {
      const out = execFileSync("gh", ["pr", "view", number, "--json", "commits", "-q", ".commits[].oid"], {
        cwd: dir,
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const shas = out.split(/\r?\n/).filter(Boolean);
      if (shas.length) return shas;
    } catch {
      // gh isn't there, isn't signed in, or this isn't a GitHub repository: the checkout's own commits instead
    }
  }
  for (const ref of ["origin/HEAD", "origin/main", "origin/master", "@{upstream}"]) {
    try {
      const base = run(dir, ["merge-base", "HEAD", ref]).trim();
      const shas = run(dir, ["rev-list", "--reverse", `${base}..HEAD`]).split(/\r?\n/).filter(Boolean);
      return shas.length ? shas : null;
    } catch {
      // not there: the next one
    }
  }
  return null;
}

/**
 * Where a command merges a pull request, and the folder it runs in: gh pr merge in its own words (records.pr_merge), or
 * a merge through GitHub's API (found live, 2026-11-26: merge_when_clean stopped `gh pr merge 564` and the merge went
 * through `gh api -X PUT .../pulls/564/merge`). The API merge is read in the whole command, quotes included (a URL or a
 * GraphQL query is often quoted), but only where the command's own words call the API (records.api_caller), so a
 * commit message or a quoted note naming it isn't a merge.
 */
export function mergeCall(config: Config, command: string, cwd: string): { index: number; dir: string } | null {
  const plain = commandMatch(command, pattern(config, "records.pr_merge"), cwd);
  if (plain) return plain;
  const caller = commandMatch(command, pattern(config, "records.api_caller"), cwd);
  if (!caller) return null;
  return pattern(config, "records.api_merge").test(command.slice(caller.index)) ? caller : null;
}

/** gh pr merge's options that take a value (gh pr merge --help): the value isn't the pull request. */
const MERGE_VALUE_OPTIONS = new Set(["-b", "--body", "-F", "--body-file", "-t", "--subject", "-A", "--author-email", "--match-head-commit"]);

/**
 * The pull request a gh pr merge command names (a number, a URL or a branch), or null when it names none (gh then
 * takes the current branch's). The first argument after "merge" that isn't an option, an option's value, a
 * redirection or quoted text. Found live, 2026-11-23: "2>&1" was read as pull request 2.
 */
export function prTarget(command: string): string | null {
  const masked = maskQuoted(command);
  const at = /\bgh\s+pr\s+merge\b/.exec(masked);
  if (!at) {
    // A merge through GitHub's REST API names its pull request in the path (found live, 2026-11-26).
    const api = /\bpulls\/(\d+)\/merge\b/.exec(command);
    return api ? (api[1] as string) : null;
  }
  const words = masked.slice(at.index + at[0].length).split(/[;&|\n]/)[0]?.trim().split(/\s+/).filter(Boolean) ?? [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (w.startsWith("-")) {
      if (MERGE_VALUE_OPTIONS.has(w)) i++;
      continue;
    }
    if (/[<>"']/.test(w)) continue;
    return w.replace(/^#(?=\d+$)/, "");
  }
  return null;
}

/** The session's uncommitted changes in a checkout, which a commit there would carry (since the rules went live). */
function carriedHere(root: string, folder: string, project: string, checkout: string, since: string): Change[] {
  const session = basename(folder);
  const mine = readChanges(root).filter((c) => c.session === session && c.at > since && samePlace(c.checkout ?? project, checkout));
  const scope = changesScope(root, project, mine, "");
  const left = new Set(scope.uncommitted.flatMap((u) => u.files));
  // A change a recorded commit carried, or one that only put lines back, isn't this commit's, though its file has
  // uncommitted work again (found live 2026-11-26, #542: during a second merge the file was unmerged, and the judge's
  // "doesn't fit" on the new commit took the reason from an edit the first merge carried).
  const linked = new Set(readLinks(root).flatMap((l) => l.changes));
  const undone = undoes(readChanges(root));
  return mine.filter((c) => !linked.has(c.id) && !undone.has(c.id) && !scope.committed.includes(c) && (c.files ?? []).some((f) => left.has(f.path)));
}

/**
 * The text of each message file a git commit is given (-F <file>, -F<file>, a cluster ending in F such as -aF <file>,
 * --file <file>, --file=<file>; quoted or not), read relative to the folder the commit runs in. "-" (the message on
 * stdin, as a heredoc) is already in the command; a file that can't be read adds nothing.
 */
export function messageFiles(command: string, dir: string, at = 0): string[] {
  // The commit's own part of the command: up to the next &&, ||, ;, | or line end outside quotes and heredocs.
  const end = maskQuoted(command).slice(at).search(/&&|\|\||[;|\n]/);
  const segment = command.slice(at, end < 0 ? undefined : at + end);
  const out: string[] = [];
  const re = /(?:^|\s)(?:--file(?:=|\s+)|-[a-zA-Z]*F\s*)(?:"([^"]*)"|'([^']*)'|([^\s"';|&]+))/g;
  for (const m of segment.matchAll(re)) {
    let path = m[1] ?? m[2] ?? m[3] ?? "";
    if (!path || path === "-") continue;
    if (process.platform === "win32") path = path.replace(/^\/([a-zA-Z])\//, "$1:/");
    const full = isAbsolute(path) ? path : resolve(dir, path);
    try {
      if (existsSync(full)) out.push(readFileSync(full, "utf8"));
    } catch {
      // unreadable: nothing to add
    }
  }
  return out;
}

/**
 * What a commit's words name that doesn't count as a reason, each said as "names ...": the note of how its item numbers
 * were read (an item no open read-back approves, a number in several read-backs), and commitment ids that aren't open.
 */
function notCounted(config: Config, root: string, text: string, named: { items: ItemRef[]; note?: string }): string[] {
  const out = named.note ? [named.note] : [];
  const ref = pattern(config, "records.commitment_ref");
  const ids = new Set([...text.matchAll(new RegExp(ref.source, ref.flags.includes("g") ? ref.flags : `${ref.flags}g`))].map((m) => m[0].toLowerCase()));
  const taken = new Set(named.items.filter((i) => i.kind === "commitment").map((i) => (i.id ?? "").toLowerCase()));
  const known = load<{ items?: { id: string; status?: string }[] }>(join(root, "buckets", "commitments_tasks.json"), {}).items ?? [];
  for (const id of ids) {
    if (taken.has(id)) continue;
    const status = known.find((c) => c.id.toLowerCase() === id)?.status;
    out.push(`names ${id}, which isn't an open commitment (${status ? `it is ${status}` : "no commitment has that id"})`);
  }
  return out;
}

/** PreToolUse: the reason to stop a commit or a merge, or null. */
export async function beforeTool(
  config: Config,
  project: string,
  root: string,
  folder: string,
  input: Record<string, unknown>,
  now = new Date().toISOString(),
  call?: Omit<CallOptions, "system" | "user" | "accept">,
  calls?: RoleResult[],
): Promise<string | { warn: string } | null> {
  // Written before the first call the rules see, whatever its tool, so that call's change is judged.
  const since = baseline(root, now);
  // A session opened in a worktree: the records' own project is the main checkout's folder (state.ts).
  project = homeProject(project);
  const tool = String(input.tool_name ?? "");
  if (tool !== "Bash" && tool !== "PowerShell") return null;
  const command = String(((input.tool_input ?? {}) as Record<string, unknown>).command ?? "");
  // Only the command's own words, not quoted text or a heredoc; each in the folder it runs in.
  const cwd = String(input.cwd ?? project);
  const commits = ruleOn(config, "reason_per_commit") ? commandMatch(command, pattern(config, "changes.git_commit"), cwd) : null;
  const merges = ruleOn(config, "merge_when_clean") ? mergeCall(config, command, cwd) : null;
  if (!commits && !merges) return null;
  const warnings: string[] = [];
  if (commits) {
    // Every commit names its reason (owner, 2026-11-23, read-back item 3), whether or not its changes were tied as
    // they were made; what it names ties the untied ones (changes.ts), and the judge checks it fits the work.
    const carried = carriedHere(root, folder, project, checkoutFor(project, commits.dir).project, since);
    if (carried.length) {
      // A message given in a file (git commit -F/--file) is the commit's own words too (found live 2026-11-24). The
      // agent's words count only from this turn (found live, 2026-11-24: a commit was said to name c-05b5104c, which
      // came from the agent's reply of the day before).
      const message = [command, ...messageFiles(command, commits.dir, commits.index)].join("\n");
      // And only from since this session's last commit (sinceLastCommit, c-88743b07).
      const said = `${message}\n${sinceLastCommit(root, basename(folder), turnTextAt(String(input.transcript_path ?? ""), pattern(config, "readback.not_owner")))}`;
      const reasons = namedReasons(config, root, folder, said);
      const named = reasons.items;
      // What it names that doesn't count is said, not dropped (an item no open read-back has, a closed commitment).
      const unmatched = notCounted(config, root, said, reasons);
      if (!named.length) {
        const lines = carried.map((c) => `- change ${c.id} (${c.tool}: ${filesOf(c)})${c.for?.items.length ? `, made for ${c.for.items.map(itemLabel).join(", ")}` : ""}`);
        return [
          `Sieve stopped this commit (reason_per_commit: every commit names its reason). It names no approved item and no open commitment${unmatched.length ? ` (it ${unmatched.join("; ")})` : ""}, and carries these changes of this session:`,
          ...lines,
          "Name what they are for in the commit message: the approved item (\"item 2\") of the read-back the owner confirmed, or an open commitment's id (c-...). For a fault found along the way, file it first with `sieve commitment add \"<what it fixes>\"` and name the id it prints. If the rule is wrong here, ask the owner.",
        ].join("\n");
      }
      const partly = unmatched.length
        ? `Sieve (reason_per_commit): the commit ${unmatched.join("; ")}; its changes take only ${named.map(itemLabel).join(", ")}.`
        : "";
      if ((config.settings as { records?: { check_reason?: boolean } }).records?.check_reason && call) {
        const got = await judgeReason(config, named, message, carried, call, reasonContext(config, folder, named));
        calls?.push(got.result);
        // The verdict is kept for the ties made after the commit (changes.ts commitTies).
        saveCheck(folder, String(input.tool_use_id ?? ""), { at: now, fits: got.fits, ...(got.why ? { why: got.why } : {}) });
        if (got.fits === false) {
          // The ties the agent's naming made to these reasons, on the changes this commit carries, are taken back too
          // (the reference's L35: the commit was stopped, but the tie and SemAtlas's link it made stayed).
          const untied = untieUnfit(config, root, carried, named, got.why, now);
          return [
            "Sieve stopped this commit (reason_per_commit: the reason it names doesn't fit the work, by the judge).",
            `Named: ${named.map((r) => `${itemLabel(r)} "${r.text}"`).join("; ")}.`,
            `The judge: ${got.why || "the changes are for something else"}`,
            ...(untied.length ? [`The ties your words made from ${untied.length === 1 ? "change" : "changes"} ${untied.join(", ")} to ${named.length === 1 ? "it" : "them"} are taken back: they have no reason until a commit names the one they are for.`] : []),
            "Name the reason the work is really for (or file the fault it fixes with `sieve commitment add` and name that). If the judge is wrong here, say so to the owner.",
          ].join("\n");
        }
        if (got.fits === null) {
          warnings.push(
            "Sieve (reason_per_commit): no model answered, so whether the commit's named reason fits its work wasn't checked. Sieve ties its changes by rule instead: a step of the process (merge, push, release, run the tests) governs no code and ties nothing; where some of its changes are already tied to the named item, only changes to the same files take it; otherwise all of them do. Each such tie says it was made by rule.",
          );
        }
      }
      if (partly) warnings.unshift(partly);
    }
  }
  if (merges) {
    const number = prTarget(command.slice(merges.index));
    const dir = merges.dir;
    const checkout = checkoutFor(project, dir);
    const shas = prCommits(dir, number);
    if (!shas) {
      return "Sieve stopped this merge (merge_when_clean): it couldn't tell which commits the pull request carries (gh couldn't say, and the checkout has none its default branch lacks). Run the merge from the pull request's checkout, or name the pull request's number. If the rule is wrong here, ask the owner.";
    }
    const scope = commitScope(config, root, shas, checkout.project, number ? `pull request ${number}` : "the branch's commits");
    const report = checkRecords(config, root, scope);
    if (!report.clean) {
      return [
        "Sieve stopped this merge (merge_when_clean: no merge until the records are clean).",
        ...reportLines(report),
        "Fix them first: a commit with no record or a change with no reason is committed again naming its item or open commitment. If the rule is wrong here, ask the owner.",
      ].join("\n");
    }
    // Work written for an item that approves writing a design, plan or proposal: merged only once the owner has
    // confirmed a read-back of its content (content.ts; owner, 2026-11-25, r-f4d1eec9).
    const open = ruleOn(config, "content_readback") ? await unreviewed(config, root, scope.committed, number ? [number] : [], call ?? null, calls) : [];
    if (open.length) {
      return [
        "Sieve stopped this merge (content_readback: approving the writing isn't approving what it says). It carries",
        ...unreviewedLines(open),
        "and no read-back of its content has been confirmed since its last change. Put what it proposes to the owner as its own read-back, naming the file or the pull request, and merge after their yes. If the rule is wrong here, ask the owner.",
      ].join("\n");
    }
  }
  return warnings.length ? { warn: warnings.join("\n") } : null;
}

/**
 * The sentences of a reply that claim work is done, by the claim reader's patterns (claims.ts; its last fallback, and
 * what a caller with no model uses). Descriptions, proposals, refusals, quotes, questions and split reports aren't.
 */
export function doneClaims(config: Config, reply: string): string[] {
  return patternClaims(config, reply)
    .filter((c) => c.kinds.includes("done"))
    .map((c) => c.sentence);
}

/**
 * The turn's reply, piece by piece: the agent's texts of this turn (a claim made before the turn's tool calls counts as
 * much as the last words), and the final message when it isn't on record yet. The turn begins at the owner's last
 * message, the end of the last Stop, or a background task's notice that started it (transcript.ts turnReplyPieces): an
 * earlier turn's words were judged at its own Stop (found live, 2026-11-24: turns begun by a background agent's notice
 * were sent back three times over a sentence written the day before).
 */
export function turnPieces(config: Config, input: Record<string, unknown>): string[] {
  const transcript = String(input.transcript_path ?? "");
  const pieces = transcript ? turnReplyPieces(transcript, pattern(config, "readback.not_owner")).map((p) => p.text) : [];
  const final = typeof input.last_assistant_message === "string" ? input.last_assistant_message : "";
  if (final && !pieces.some((p) => p.includes(final))) pieces.push(final);
  return pieces.filter((p) => p.trim());
}

/**
 * Whether the fix the done check asks for (committing the work) is forbidden by another of Sieve's rules right now:
 * the hold, while a read-back waits for the owner's yes. Asked of the hold itself, so the two never demand opposite
 * things (found live, 2026-11-23: the hold blocked the commit while the done check sent every reply back until it was
 * made).
 */
function fixForbidden(config: Config, folder: string, project: string): string | null {
  return readbackHold(config, folder, "Bash", { command: "git commit -m done" }, project) ? "a read-back waits for the owner's yes, and the hold keeps changes back until then" : null;
}

/** The session's own changes since a time: the agent's, not a sub-agent's (a sub-agent's work is its own, often unfinished in its own worktree). */
function ownScope(root: string, folder: string, project: string, since: string): Scope {
  const session = basename(folder);
  const changes = readChanges(root).filter((c) => c.session === session && c.at > since && !c.agent);
  return changesScope(root, project, changes, `this session's changes since ${since}`);
}

/**
 * Changes of the session since a time that no owner request could cover: none has a reason, the session has no
 * confirmed read-back, and no commitment is open to name (S99: a change the owner never asked for, made silently).
 */
function unrequested(root: string, folder: string, since: string): Change[] {
  const session = basename(folder);
  const all = readChanges(root);
  const undone = undoes(all);
  const mine = all.filter((c) => c.session === session && c.at > since && !c.agent && !c.note && c.id && !undone.has(c.id) && (c.files ?? []).length && !c.for?.items.length);
  if (!mine.length) return [];
  const confirmed = load<{ confirmed?: unknown[] }>(join(folder, "readback.json"), {}).confirmed ?? [];
  if (confirmed.length) return [];
  const open = load<{ items?: { status?: string }[] }>(join(root, "buckets", "commitments_tasks.json"), {}).items ?? [];
  return open.some((i) => i.status === "outstanding") ? [] : mine;
}

/**
 * Stop (foreground): the turn's done claims against the session's records. { block } sends the turn back, once per
 * reply; a second time (stop_hook_active), or while the fix it asks for is forbidden by another rule (the hold), or when
 * the reply is a read-back for the owner, the problems are reported to the owner instead, so a read-back is never
 * buried under send-backs. Changes no owner request could cover are reported at every end of turn, claim or not.
 */
export async function onStop(
  config: Config,
  project: string,
  root: string,
  folder: string,
  input: Record<string, unknown>,
  now = new Date().toISOString(),
  call: Omit<CallOptions, "system" | "user" | "accept"> | null = null,
  calls: RoleResult[] = [],
): Promise<string | { block: string } | undefined> {
  const done = ruleOn(config, "done_means_checked");
  // The known-faults gate (rule known_faults): the marks in the checkout the session works in, counted only where the
  // repo names paths (settings known_faults.paths); with none named, or none left, it does nothing.
  const faults = ruleOn(config, "known_faults") && faultPaths(config).length ? knownFaults(config, project) : null;
  const gate = faults?.marks.length ? faults : null;
  // The core's question to extensions at the done check (extensions.ts "done.claims"; visual-atlas.md §1, core change
  // 4): asked only while one answers it.
  const asking = answered(config, "done.claims");
  if (!done && !gate && !asking) return undefined;
  const pieces = turnPieces(config, input);
  project = homeProject(project);
  const file = join(folder, "records.json");
  const state = load<{ clean_at?: string; unrequested_at?: string }>(file, {});
  const start = baseline(root, now);
  const since = state.clean_at && state.clean_at > start ? state.clean_at : start;
  const notes: string[] = [];
  // A change nothing could be the reason for is said at once, once (S99).
  const silentSince = state.unrequested_at && state.unrequested_at > since ? state.unrequested_at : since;
  const silent = done ? unrequested(root, folder, silentSince) : [];
  if (silent.length) {
    notes.push(
      `Sieve (done_means_checked): this session changed ${silent.map((c) => filesOf(c)).join("; ")} with no read-back confirmed and no open commitment to name, so nothing the owner asked for covers ${silent.length === 1 ? "it" : "them"}. Say what ${silent.length === 1 ? "it is" : "they are"} for (a read-back the owner confirms, or \`sieve commitment add\`), or put ${silent.length === 1 ? "it" : "them"} back.`,
    );
    save(file, { ...state, unrequested_at: now });
  }
  if (!pieces.length) return notes.join("\n") || undefined;
  let report: Report | null = null;
  if (done) {
    report = checkRecords(config, root, ownScope(root, folder, project, since));
    if (report.clean) save(file, { ...load<object>(file, {}), clean_at: now });
  }
  const unclean = report && !report.clean ? report : null;
  if (!unclean && !gate && !asking) return notes.join("\n") || undefined;
  // Only now, with something to send back for, is the reply read for claims (the judge, or the patterns).
  const readings = await readClaims(config, folder, pieces, call, calls, now);
  const by = patternNote(readings);
  const patterns = by ? ` (Read as a claim by the patterns: ${by}.)` : "";
  // `own`: an extension's finding, whose fix (taking the evidence it asks for) the hold doesn't forbid.
  const found: { lines: string[]; fix: string; later: string; own?: boolean }[] = [];
  const claims = asking ? claimsOf(readings) : [];
  if (claims.length) {
    const asked = await askExtensions(config, root, "done.claims", { session: basename(folder), folder, project, transcript_path: String(input.transcript_path ?? ""), claims });
    for (const a of asked) {
      const findings = Array.isArray(a.answer) ? (a.answer as unknown[]).filter((f): f is DoneFinding => !!f && typeof f === "object" && typeof (f as DoneFinding).why === "string" && !!(f as DoneFinding).why.trim()) : [];
      if (!findings.length) continue;
      found.push({
        lines: findings.map((f) => `Sieve (${a.extension}): your reply says "${f.sentence ?? claims[0]!.sentence}", but ${f.why.trim().replace(/\.$/, "")}.${patterns}`),
        fix: "Get the evidence it needs, or take the claim back, then say what is done and what isn't.",
        later: "Get the evidence once the owner has answered.",
        own: true,
      });
    }
  }
  // A claim that the whole system works is a claim that work is done, too.
  const saidDone = unclean ? claimsOf(readings, ["done", "whole"]) : [];
  if (unclean && saidDone.length) {
    found.push({
      lines: [`Sieve (done_means_checked: nothing is done until it's checked on real use): your reply says "${saidDone[0]!.sentence}", but the records of this work aren't clean.${patterns}`, ...reportLines(unclean)],
      fix: "Fix them (commit the work naming its approved item or open commitment; `sieve check --records` shows the whole report), then say what is done and what isn't.",
      later: "Fix the records once the owner has answered.",
    });
  }
  const saidWhole = gate ? claimsOf(readings, ["whole"]) : [];
  if (gate && saidWhole.length) {
    found.push({
      lines: [`Sieve (known_faults: nothing is called whole while a known fault remains): your reply says "${saidWhole[0]!.sentence}", but ${faultsLine(gate)}${patterns}`],
      fix: "Take the claim back and say what still fails, or fix the faults and take their marks off first.",
      later: "Correct the claim once the owner has answered.",
    });
  }
  if (!found.length) return notes.join("\n") || undefined;
  const forbidden = found.some((f) => !f.own) ? fixForbidden(config, folder, project) : null;
  const mark = pattern(config, "readback.mark");
  const readbackReply = pieces.some((p) => p.split(/\r?\n/).some((l) => mark.test(l.replace(/[*_]/g, ""))));
  if (forbidden || readbackReply) {
    const why = forbidden ?? "the reply is a read-back for the owner";
    return [...notes, ...found.flatMap((f) => f.lines), `Not sent back: ${why}. ${found.map((f) => f.later).join(" ")}`].join("\n");
  }
  const text = [...notes, ...found.flatMap((f) => [...f.lines, f.fix])].join("\n");
  if (input.stop_hook_active === true) return text;
  return { block: text };
}

/**
 * Commits recorded before commits tied anything (owner, 2026-11-23, read-back item 1): each one's untied changes take
 * what its whole message names, an approved item of the read-back open in its session when it was made, or a
 * commitment that wasn't dropped. Kept in ties.jsonl (how "commit message, tied later") and in SemAtlas's links;
 * what no message names stays untied, for the records check to list. Safe to run again: tied changes are skipped.
 */
export function tieOld(config: Config, root: string, project: string, now = new Date().toISOString()): { commits: number; changes: number; untied: number } {
  const byId = new Map(readChanges(root).map((c) => [c.id, c]));
  const lines: object[] = [];
  const refs: NewLink[] = [];
  let commits = 0;
  for (const link of readLinks(root)) {
    const untied = link.changes.map((id) => byId.get(id)).filter((c): c is Change => !!c && !c.for?.items.length);
    if (!untied.length) continue;
    let message = link.subject;
    try {
      message = run(project, ["show", "-s", "--format=%B", link.commit]).trim() || message;
    } catch {
      // the commit isn't here: its subject is all there is
    }
    const named = namedReasons(config, root, join(root, link.session), message, link.at);
    if (!named.items.length) continue;
    commits++;
    for (const c of untied) {
      const how = "commit message, tied later";
      lines.push({ at: now, commit: link.commit, change: c.id, readback_at: named.readback_at, items: named.items, how });
      refs.push(...linksFor(c, named.items, named.readback_at));
      byId.set(c.id, { ...c, for: { readback_at: named.readback_at, how, items: named.items } });
    }
  }
  // Old silent ties to a read-back's only item (made until 2026-11-23) on changes no commit carried: pulls and the like,
  // not work for that item (c-696500ec: a pull of #430 showed as approved work behind unrelated code). They go.
  const carried = new Set(readLinks(root).flatMap((l) => l.changes));
  const untied: string[] = [];
  const untiedItems = new Set<string>();
  for (const c of byId.values()) {
    if (c.for?.how !== "only item" || carried.has(c.id)) continue;
    untied.push(c.id);
    for (const i of c.for.items) untiedItems.add(i.id ?? itemId(c.session, c.for.readback_at, i.number));
    lines.push({ at: now, change: c.id, readback_at: c.for.readback_at, items: [], how: "untied: a read-back's only item, carried by no commit" });
  }
  if (lines.length) {
    const path = join(root, "ties.jsonl");
    mkdirSync(root, { recursive: true });
    appendFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  }
  if (refs.length && atlasOn(config)) addLinks(root, refs, Infinity);
  if (untied.length) removeLinks(root, new Set(untied), untiedItems, Infinity);
  return { commits, changes: lines.length - untied.length, untied: untied.length };
}

/**
 * After the judge found a commit's work doesn't fit the reasons it names: the carried changes the agent's own words tied
 * to those reasons (the call's description, or its words before the call) are untied, in ties.jsonl and in SemAtlas's
 * links (the reference's L35: such a tie stayed after the commit was stopped). A tie a commit or the read-back made
 * stays. Returns the changes untied.
 */
export function untieUnfit(config: Config, root: string, carried: Change[], named: ItemRef[], why: string, now: string): string[] {
  const same = (a: ItemRef, b: ItemRef) => (a.id && b.id ? a.id === b.id : a.number === b.number && a.kind === b.kind);
  const lines: object[] = [];
  const ids = new Set<string>();
  const items = new Set<string>();
  for (const c of carried) {
    if (c.for?.how !== "description" && c.for?.how !== "reply") continue;
    const hit = (c.for.items ?? []).filter((i) => named.some((n) => same(i, n)));
    if (!hit.length) continue;
    ids.add(c.id);
    for (const i of hit) items.add(i.id ?? itemId(c.session, c.for.readback_at, i.number));
    const kept = c.for.items.filter((i) => !hit.includes(i));
    lines.push({ at: now, change: c.id, readback_at: c.for.readback_at, items: kept, how: `untied: the judge found the commit's work doesn't fit ${hit.map(itemLabel).join(", ")}${why ? ` (${why})` : ""}` });
  }
  if (!lines.length) return [];
  mkdirSync(root, { recursive: true });
  appendFileSync(join(root, "ties.jsonl"), lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
  if (atlasOn(config)) removeLinks(root, ids, items, Infinity);
  return [...ids];
}

/**
 * The judge's answer on whether a commit's changes fit the reasons it names (judge-reason.md): "FITS", or "DOESN'T
 * FIT: why". Null when the answer is neither.
 */
export function parseFit(text: string): { fits: boolean; why: string } | null {
  const line = text.trim().split(/\r?\n/).find((l) => l.trim()) ?? "";
  if (/^\W*fits\W*$/i.test(line)) return { fits: true, why: "" };
  const no = /^\W*doesn['’]?t\s+fit\b\W*(.*)$/i.exec(line);
  return no ? { fits: false, why: (no[1] ?? "").trim() } : null;
}

/**
 * What the judge is shown: the reasons, the whole confirmed reply each named item comes from (p-ecede0a8: "fix all
 * nine issues" was judged by its own words, and a commit for one of the nine stopped as "a different fault"), the
 * commit's message and the changes (whole: no cap, owner's rule).
 */
export function reasonInput(reasons: ItemRef[], message: string, changes: Pick<Change, "files" | "diff">[], context: string[] = []): string {
  const named = reasons.map((r) => `- ${itemLabel(r)}: ${r.text}`).join("\n");
  const work = changes.map((c) => c.diff).join("\n");
  const from = context.length ? `\n\nThe confirmed read-back${context.length > 1 ? "s" : ""} the items come from, whole (what an item refers to, such as a list above it):\n${context.join("\n\n---\n\n")}` : "";
  return `Reasons the commit names:\n${named}${from}\n\nCommit message:\n${message.trim()}\n\nThe changes it carries:\n${work}`;
}

/** The confirmed read-backs of this session that the named items come from, whole. */
export function reasonContext(config: Config, folder: string, reasons: ItemRef[]): string[] {
  const ids = new Set(reasons.filter((r) => r.kind !== "commitment" && r.kind !== "decision" && r.id).map((r) => r.id!));
  if (!ids.size) return [];
  const session = basename(folder);
  const state = load<{ confirmed?: { at: string; readback: string }[] }>(join(folder, "readback.json"), {});
  return (state.confirmed ?? []).filter((c) => approvedList(config, c.readback).some((i) => ids.has(itemId(session, c.at, i.number)))).map((c) => c.readback);
}

/** One judge call: do these changes fit these reasons? fits is null when no model answered. */
export async function judgeReason(
  config: Config,
  reasons: ItemRef[],
  message: string,
  changes: Pick<Change, "files" | "diff">[],
  options: Omit<CallOptions, "system" | "user" | "accept">,
  context: string[] = [],
): Promise<{ fits: boolean | null; why: string; result: RoleResult }> {
  const result = await callRole(config, "judge", {
    ...options,
    system: config.instructions("judge-reason"),
    user: reasonInput(reasons, message, changes, context),
    accept: (text) => parseFit(text) !== null,
  });
  const fit = result.text ? parseFit(result.text) : null;
  return { fits: fit ? fit.fits : null, why: fit?.why ?? "", result };
}

/**
 * One judge call before an item is settled: does this merged work do it (judge-settle.md)? Not the commit question
 * (judgeReason), which fails work when most of it is for something else: found 2026-11-26, #596 did two filed faults,
 * each named in its commit, and only one could be settled by it.
 */
async function judgeSettle(
  config: Config,
  item: string,
  messages: string,
  diff: string,
  options: Omit<CallOptions, "system" | "user" | "accept">,
): Promise<{ fits: boolean | null; why: string }> {
  const result = await callRole(config, "judge", {
    ...options,
    system: config.instructions("judge-settle"),
    user: `The item to settle:\n- ${item}\n\nThe commit messages of the work:\n${messages.trim()}\n\nThe changes it carries:\n${diff}`,
    accept: (text) => parseFit(text) !== null,
  });
  const fit = result.text ? parseFit(result.text) : null;
  return { fits: fit ? fit.fits : null, why: fit?.why ?? "" };
}

/** Files an open commitment of the agent's (Commitments & Tasks), and returns its id. */
export function addCommitment(root: string, text: string, now = new Date().toISOString(), session = "sieve-cli"): string {
  const path = join(root, "buckets", "commitments_tasks.json");
  const items = load<{ items?: unknown[] }>(path, {}).items ?? [];
  const id = `c-${createHash("sha1").update(`${text}\n${now}`).digest("hex").slice(0, 8)}`;
  const item = { id, text, status: "outstanding", who: "agent", source: { session, role: "agent", at: now }, history: [{ at: now, status: "outstanding", session }] };
  save(path, { items: [...items, item] });
  return id;
}

/**
 * Settles an open commitment as completed, with what shows the work is in: a pull request merged into the main branch
 * (`#7`, found by GitHub's merge message), or a commit on it (`sieve commitment done <id> --by <ref>`). Found
 * 2026-11-25: 11 of 12 open commitments were done but stayed open, since only a merged commit naming a task's own id
 * settled it (reading.ts, taskEvidence), and these were finished under another id (the same work filed twice), by a
 * check, or before they were filed; the agent saying so settled nothing. Nothing is settled without the merge: work on
 * another branch, a pull request not merged, or a ref git doesn't know is refused, and so is an id that isn't open.
 */
/**
 * Settles an open commitment as settleCommitment does, once the judge finds the work named does it (p-608b5901: "merge
 * #535" was settled by #536, since any merged pull request was accepted). The judge (judge-settle.md: does the work do
 * this item, other work alongside not counting) is shown the commitment and the work: a pull request's commits and
 * diff, or a commit's. With no model to ask,
 * it settles as before, and the evidence says the work wasn't checked.
 */
export async function settleChecked(
  config: Config,
  root: string,
  project: string,
  id: string,
  ref: string,
  call: Omit<CallOptions, "system" | "user" | "accept"> | null,
  now = new Date().toISOString(),
): Promise<{ ok: true; evidence: string } | { ok: false; why: string }> {
  const kind = settled(id);
  const item = (load<{ items?: { id: string; text: string; status?: string }[] }>(join(root, "buckets", `${kind.bucket}.json`), {}).items ?? []).find((i) => i.id === id && kind.open(i.status));
  const work = item ? workOf(project, ref) : null;
  if (!item || !work) return settleCommitment(root, project, id, ref, now);
  if (call) {
    const text = kind.bucket === "problems_corrections" ? `Fix this fault: ${item.text}` : item.text;
    const got = await judgeSettle(config, `${id}: ${text}`, work.messages, work.diff, call);
    if (got.fits === false) return { ok: false, why: `the judge finds ${ref.trim()}'s work isn't this ${kind.name}'s: ${got.why || "it does something else"}` };
    if (got.fits === true) return settleCommitment(root, project, id, ref, now);
  }
  const done = settleCommitment(root, project, id, ref, now);
  return done.ok ? { ok: true, evidence: `${done.evidence} (not checked against the ${kind.name}: no model answered)` } : done;
}

/**
 * What settling an id means: an open commitment becomes completed; an open problem (or one filed before problems had
 * statuses) becomes fixed (2026-11-26, p-665beda8: a fault found and fixed in one session stayed open, as nothing could
 * settle a problem with evidence, and the end-of-turn check sent each turn back for merged work).
 */
function settled(id: string): { bucket: string; name: string; open: (status?: string) => boolean; done: string; command: string } {
  return id.startsWith("p-")
    ? { bucket: "problems_corrections", name: "problem", open: (s) => !s || s === "open", done: "fixed", command: "sieve problem fixed" }
    : { bucket: "commitments_tasks", name: "commitment", open: (s) => s === "outstanding", done: "completed", command: "sieve commitment done" };
}

/** The work a pull request (#N, its GitHub merge on the main branch) or a commit on it holds: its messages and diff; null when it can't be found. */
function workOf(project: string, ref: string): { messages: string; diff: string } | null {
  const branch = mainBranch(project);
  if (!branch) return null;
  const git = (args: string[]) => {
    try {
      return run(project, args);
    } catch {
      return "";
    }
  };
  const pr = /^#(\d+)$/.exec(ref.trim());
  if (pr) {
    const sha = git(["log", branch, "--merges", "-E", `--grep=^Merge pull request #${pr[1]} `, "--format=%H", "-1"]).trim();
    if (!sha) return null;
    return { messages: git(["log", "--format=%B", `${sha}^1..${sha}^2`]), diff: git(["diff", `${sha}^1`, sha]) };
  }
  if (!/^[0-9a-f]{4,40}$/i.test(ref.trim())) return null;
  const sha = git(["rev-parse", "--verify", "-q", `${ref.trim()}^{commit}`]).trim();
  return sha ? { messages: git(["show", "-s", "--format=%B", sha]), diff: git(["show", "--format=", sha]) } : null;
}

export function settleCommitment(root: string, project: string, id: string, ref: string, now = new Date().toISOString()): { ok: true; evidence: string } | { ok: false; why: string } {
  const kind = settled(id);
  const path = join(root, "buckets", `${kind.bucket}.json`);
  const items = load<{ items?: Record<string, unknown>[] }>(path, {}).items ?? [];
  const item = items.find((i) => i.id === id && kind.open(i.status as string | undefined));
  if (!item) return { ok: false, why: `there is no open ${kind.name} ${id}` };
  const branch = mainBranch(project);
  if (!branch) return { ok: false, why: "this project has no main branch in git to check the work against" };
  const git = (args: string[]) => {
    try {
      return run(project, args).trim();
    } catch {
      return "";
    }
  };
  let sha = "";
  const pr = /^#(\d+)$/.exec(ref.trim());
  if (pr) {
    // GitHub's merge commit for the pull request, on the main branch.
    sha = git(["log", branch, "--merges", "-E", `--grep=^Merge pull request #${pr[1]} `, "--format=%H", "-1"]);
    if (!sha) return { ok: false, why: `no merge of pull request ${ref} is on the main branch (${branch})` };
  } else {
    if (!/^[0-9a-f]{4,40}$/i.test(ref.trim())) return { ok: false, why: `"${ref}" is neither a pull request (#N) nor a commit id` };
    sha = git(["rev-parse", "--verify", "-q", `${ref.trim()}^{commit}`]);
    if (!sha) return { ok: false, why: `git doesn't know the commit ${ref}` };
    try {
      run(project, ["merge-base", "--is-ancestor", sha, branch]);
    } catch {
      return { ok: false, why: `commit ${ref} isn't on the main branch (${branch})` };
    }
  }
  const evidence = `merged into ${branch}: ${sha.slice(0, 8)} "${git(["show", "-s", "--format=%s", sha])}"`;
  item.status = kind.done;
  const history = (item.history as Record<string, unknown>[] | undefined) ?? [];
  item.history = [...history, { at: now, status: kind.done, session: "sieve-cli", by: "agent", evidence, quote: `${kind.command} ${id} --by ${ref.trim()}` }];
  save(path, { items });
  return { ok: true, evidence };
}

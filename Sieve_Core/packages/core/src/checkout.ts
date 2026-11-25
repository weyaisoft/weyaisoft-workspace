/**
 * Which checkout of the project's repository a tool call works in (found live, 2026-11-23). Agents often work in a
 * git worktree: another checkout of the same repository, often under the project's own ignored folders (this
 * monorepo's temp/, T3's worktrees). The change memory and SemAtlas snapshotted only the main checkout, so a
 * worktree's edits were never recorded one by one. A call's checkout is the linked worktree its place is in (an edit's
 * file, a command's folder after its cd or git -C), when that worktree belongs to the same repository and holds the
 * project's folder; otherwise the project itself.
 */
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { run } from "./repo.js";

export interface Checkout {
  /** The project's folder in this checkout. */
  project: string;
  /** null for the main checkout (the project itself); otherwise a short id of the checkout's project folder. */
  key: string | null;
}

const norm = (path: string) => {
  const p = resolve(path).replace(/\\/g, "/");
  return process.platform === "win32" ? p.toLowerCase() : p;
};

export const checkoutKey = (folder: string) => createHash("sha1").update(norm(folder)).digest("hex").slice(0, 12);

/** The nearest folder at or above `place` that exists. */
function existing(place: string): string | null {
  for (let dir = resolve(place); ; dir = dirname(dir)) {
    if (existsSync(dir)) return statSync(dir).isDirectory() ? dir : dirname(dir);
    if (dirname(dir) === dir) return null;
  }
}

/** The top of the linked worktree `place` is in (a folder whose .git is a file), or null at a main checkout or none. */
function linkedTop(place: string): string | null {
  const start = existing(place);
  if (!start) return null;
  for (let dir = start; ; dir = dirname(dir)) {
    const dotgit = join(dir, ".git");
    if (existsSync(dotgit)) return statSync(dotgit).isFile() ? dir : null;
    if (dirname(dir) === dir) return null;
  }
}

function repoOf(dir: string): { top: string; common: string; prefix: string } | null {
  try {
    const [top = "", common = "", prefix = ""] = run(dir, ["rev-parse", "--show-toplevel", "--git-common-dir", "--show-prefix"]).split(/\r?\n/);
    return { top: norm(top), common: norm(resolve(dir, common)), prefix };
  } catch {
    return null;
  }
}

/** Every checkout of the repository `dir` is in (git worktree list): its top folder and HEAD; the main one first. */
export function worktrees(dir: string): { top: string; head: string | null; bare: boolean }[] {
  let out: string;
  try {
    out = run(dir, ["worktree", "list", "--porcelain"]);
  } catch {
    return [];
  }
  const list: { top: string; head: string | null; bare: boolean }[] = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const top = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!top) continue;
    const head = lines.find((l) => l.startsWith("HEAD "))?.slice(5) ?? null;
    list.push({ top: resolve(top), head: head && !/^0+$/.test(head) ? head : null, bare: lines.includes("bare") });
  }
  return list;
}

/** The project's folder in each checkout of its repository, with that checkout's HEAD (null before a first commit). */
export function projectHeads(project: string): { project: string; key: string | null; head: string | null }[] {
  const ours = repoOf(project);
  if (!ours) return [];
  const home = homeProject(project);
  return worktrees(project)
    .filter((w) => !w.bare)
    .map((w) => {
      const folder = resolve(join(w.top, ours.prefix));
      return { project: folder, key: norm(folder) === norm(home) ? null : checkoutKey(folder), head: w.head };
    })
    .filter((w) => existsSync(w.project));
}

const homes = new Map<string, string>();

/**
 * The project's folder in the repository's main checkout, when `project` is the same folder in a linked worktree (a
 * folder whose .git is a file); otherwise `project` itself. Sieve's records are kept there, so every checkout of the
 * project reads and writes the same ones.
 */
export function homeProject(project: string): string {
  const key = norm(project);
  const known = homes.get(key);
  if (known !== undefined) return known;
  let home = project;
  if (linkedTop(project)) {
    const main = worktrees(project)[0];
    const ours = repoOf(project);
    if (main && !main.bare && ours) {
      const folder = resolve(join(main.top, ours.prefix));
      if (existsSync(folder)) home = folder;
    }
  }
  homes.set(key, home);
  return home;
}

/** The checkout a call at `place` (a file or folder, absolute or relative to the project) works in. */
export function checkoutFor(project: string, place: string): Checkout {
  const main: Checkout = { project, key: null };
  if (!place) return main;
  const top = linkedTop(resolve(project, place));
  if (!top) return main;
  const ours = repoOf(project);
  if (!ours || norm(top) === ours.top) return main;
  const theirs = repoOf(top);
  if (!theirs || theirs.common !== ours.common) return main;
  const folder = resolve(join(top, ours.prefix));
  if (!existsSync(folder)) return main;
  return { project: folder, key: checkoutKey(folder) };
}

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

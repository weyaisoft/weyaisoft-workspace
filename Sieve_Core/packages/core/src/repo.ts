/**
 * The project's git repository as Sieve reads it: the change memory's snapshots (parts/changes.ts) and SemAtlas's map
 * (atlas/) both use git with Sieve's own index and object folder in the state folder; the repository's objects are
 * only read, as alternates, so its index and objects are never touched.
 */
import { execFileSync } from "node:child_process";
import { isAbsolute, join, relative, resolve } from "node:path";

export interface Repo {
  /** The project's path inside the repository ("" at its top, else ending in "/"). */
  prefix: string;
  /** The repository's object folder, read as alternates. */
  objects: string;
  /** Sieve's state folder, relative to the project, when it is inside the project and git doesn't ignore it. */
  exclude: string | null;
}

export function run(cwd: string, args: string[], env?: NodeJS.ProcessEnv, input?: string): string {
  // No output limit (owner's rule: no cap without proof): a diff is kept whole.
  return execFileSync("git", args, { cwd, env, encoding: "utf8", windowsHide: true, maxBuffer: Infinity, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
}

/** git's environment for snapshots: Sieve's own index and objects; the repository's objects are read, never written. */
export function snapshotEnv(root: string, repo: Repo, index: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of ["GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[key];
  return { ...env, GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: join(root, "snapshots", "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: repo.objects };
}

export function findRepo(project: string, root: string): Repo | null {
  let out: string;
  try {
    out = run(project, ["rev-parse", "--show-toplevel", "--show-prefix", "--git-path", "objects"]);
  } catch {
    return null;
  }
  const [, prefix = "", objects = ""] = out.split(/\r?\n/);
  let exclude: string | null = null;
  const inside = relative(resolve(project), resolve(root));
  if (inside && !inside.startsWith("..") && !isAbsolute(inside)) {
    const path = inside.replace(/\\/g, "/");
    try {
      run(project, ["check-ignore", "-q", "--", `${path}/`]);
    } catch {
      exclude = path; // not ignored (exit 1): leave it out by pathspec, or Sieve's own files would show as changes
    }
  }
  return { prefix, objects: resolve(project, objects), exclude };
}

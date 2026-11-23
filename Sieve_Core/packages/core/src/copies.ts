/**
 * Other copies of the project on this machine, and where their records are (the reference's L65 and L70: a clone had
 * no records and `sieve where` answered "unrecorded" without saying that other copies' sessions weren't searched).
 * Records are kept in each copy's state folder (worktrees of one repository share their main checkout's: state.ts);
 * a clone is another copy. A copy is the same project when its repository has the same first commit(s) and the
 * project sits at the same path in it. Each hook registers its copy's state folder in the user's Sieve folder
 * (SIEVE_HOME, else ~/.sieve), projects.json, so a reader can search every copy on this machine; copies on other
 * machines can't be searched, and the readers say so.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { run } from "./repo.js";
import { load, save } from "./state.js";

export interface Copy {
  /** The copy's state folder. */
  root: string;
  /** The copy's project folder (its main checkout's). */
  project: string;
}

type Registry = Record<string, Record<string, { project: string }>>;

const registryFile = (env: NodeJS.ProcessEnv) => join(env.SIEVE_HOME || join(env.HOME || env.USERPROFILE || homedir(), ".sieve"), "projects.json");
const norm = (p: string) => {
  const r = resolve(p).replace(/\\/g, "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
};

/**
 * The project's identity: its repository's first commit(s) and its path in the repository; null before a commit. Kept
 * in the state folder's project.json when `cache` (the hooks); a reader leaves the state folder as it is.
 */
export function identity(project: string, root: string, cache = true): string | null {
  const file = join(root, "project.json");
  const known = load<{ identity?: string; project?: string }>(file, {});
  if (known.identity && known.project && norm(known.project) === norm(project)) return known.identity;
  let first: string;
  let prefix: string;
  try {
    first = run(project, ["rev-list", "--max-parents=0", "HEAD"]).split(/\r?\n/).filter(Boolean).sort().join(",");
    prefix = run(project, ["rev-parse", "--show-prefix"]).trim();
  } catch {
    return null;
  }
  if (!first) return null;
  const id = createHash("sha1").update(`${first}\n${prefix}`).digest("hex").slice(0, 16);
  if (cache) {
    try {
      save(file, { identity: id, project: resolve(project) });
    } catch {
      // only a cache: it is worked out again next time
    }
  }
  return id;
}

/** Registers this copy's state folder under the project's identity (once; copies whose folder is gone are dropped). */
export function register(project: string, root: string, env: NodeJS.ProcessEnv): void {
  const id = identity(project, root);
  if (!id) return;
  const file = registryFile(env);
  const registry = load<Registry>(file, {});
  const mine = registry[id] ?? {};
  if (mine[resolve(root)]?.project === resolve(project)) return;
  for (const roots of Object.values(registry)) for (const r of Object.keys(roots)) if (!existsSync(r)) delete roots[r];
  registry[id] = { ...(registry[id] ?? {}), [resolve(root)]: { project: resolve(project) } };
  save(file, registry);
}

/** The other copies of this project on this machine whose state folders exist (not this one). */
export function otherCopies(project: string, root: string, env: NodeJS.ProcessEnv): Copy[] {
  const id = identity(project, root, false);
  if (!id) return [];
  const roots = load<Registry>(registryFile(env), {})[id] ?? {};
  return Object.entries(roots)
    .filter(([r]) => norm(r) !== norm(root) && existsSync(r))
    .map(([r, v]) => ({ root: r, project: v.project }));
}

/** What a reader says about copies it couldn't search. */
export const elsewhere = (searched: number) =>
  `Searched the records of ${searched === 0 ? "this copy only" : `this copy and ${searched} other ${searched === 1 ? "copy" : "copies"} of the project on this machine`}; copies on other machines (or never opened with Sieve here) weren't searched.`;

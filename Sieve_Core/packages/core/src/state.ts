/** Per-session state, one JSON file per part, written atomically (a temporary file, then a rename). */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { homeProject } from "./checkout.js";

/**
 * The folder Sieve's state for a project is kept in. A relative state_dir is under the project's folder in the
 * repository's main checkout, also when the project is opened in a linked worktree (found live, 2026-11-23: `sieve
 * check --records --pr 453` run from the pull request's worktree read that worktree's own empty state and called every
 * commit unrecorded): the records are the project's, whichever checkout reads or writes them.
 */
export function stateRoot(project: string, stateDir: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.SIEVE_STATE) return env.SIEVE_STATE;
  return isAbsolute(stateDir) ? stateDir : join(homeProject(project), stateDir);
}

export function sessionFolder(root: string, session: string): string {
  const safe = session.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
  return join(root, safe);
}

export function load<T>(path: string, empty: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return empty;
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
/** Waits without spinning (hooks are synchronous code). */
export const pause = (ms: number) => Atomics.wait(sleeper, 0, 0, ms);

/**
 * How long a rename onto a state file is tried again while Windows refuses it (EPERM, EACCES, EBUSY: the file is
 * being read or replaced by another process at that moment; found live, 2026-11-23, hooks running at once lost their
 * records on "EPERM renaming changes-repo.json"). Measured on windows-host, 2026-11-23 (scratch measure-rename.mjs): 12
 * processes reading and replacing one file in a tight loop, five rounds, the longest a rename kept failing was 47-61
 * ms. The limit is there so a file that can never be replaced (made read-only) fails instead of hanging the hook.
 */
export const RETRY_MS = 1000;
export const transient = (error: unknown) => ["EPERM", "EACCES", "EBUSY"].includes(String((error as NodeJS.ErrnoException).code));

export function save(path: string, data: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 1), "utf8");
  const until = Date.now() + RETRY_MS;
  for (;;) {
    try {
      renameSync(temporary, path);
      return;
    } catch (error) {
      if (!transient(error) || Date.now() >= until) {
        rmSync(temporary, { force: true });
        throw error;
      }
      pause(5);
    }
  }
}

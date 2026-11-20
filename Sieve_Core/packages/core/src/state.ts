/** Per-session state, one JSON file per part, written atomically (a temporary file, then a rename). */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export function stateRoot(project: string, stateDir: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.SIEVE_STATE) return env.SIEVE_STATE;
  return isAbsolute(stateDir) ? stateDir : join(project, stateDir);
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

export function save(path: string, data: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 1), "utf8");
  renameSync(temporary, path);
}

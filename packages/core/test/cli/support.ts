// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 TST-0033
// Shared helpers for the command-line tests: scratch folders under the repository's ignored temp/ folder (never the
// system temp folder), throwaway git repositories made there, hidden child processes, and a snapshot of a folder's
// files to prove a refusal changed nothing.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SCRATCH_ROOT = join(REPO_ROOT, "temp", "cli-test");

/** A new, empty scratch folder under temp/; the caller removes it with removeScratch when its test ends. */
export function newScratch(): string {
  const path = join(SCRATCH_ROOT, `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  mkdirSync(path, { recursive: true });
  return path;
}

export function removeScratch(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 5 });
}

/** Runs a program hidden, without a shell, with standard input closed; throws when it does not exit 0. */
export function runQuiet(spawn: typeof spawnSync, file: string, args: readonly string[], cwd: string): string {
  const result = spawn(file, [...args], { cwd, encoding: "utf8", windowsHide: true, shell: false, input: "" });
  if (result.status !== 0) throw new Error(`${file} ${args.join(" ")} exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

/** Makes `dir` a git repository whose .gitignore lists the given patterns. */
export function gitProject(spawn: typeof spawnSync, dir: string, ignored: readonly string[] = [".env.local"]): void {
  runQuiet(spawn, "git", ["init", "-q"], dir);
  if (ignored.length > 0) writeFileSync(join(dir, ".gitignore"), `${ignored.join("\n")}\n`);
}

/** Every file under `dir` except .git, with its bytes as latin1, so a refusal can be proved to change nothing. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (folder: string, prefix: string): void => {
    for (const name of readdirSync(folder).sort()) {
      if (name === ".git") continue;
      const path = join(folder, name);
      const entry = lstatSync(path);
      if (entry.isSymbolicLink()) files[prefix + name] = "<link>";
      else if (entry.isDirectory()) walk(path, `${prefix}${name}/`);
      else files[prefix + name] = readFileSync(path, "latin1");
    }
  };
  walk(dir, "");
  return files;
}

/**
 * SemAtlas's labelled cases and their score (`sieve atlas eval`, run with the tests: test/atlas-eval.test.ts). Each case
 * is a short history and the answer a person gave for one unit at its end: the reference's identity faults (faults-A.md
 * L1-L26, rewritten as file versions) and units from this repository's own history (commits named by id). The score is
 * how many cases SemAtlas answers as labelled; a wrong one prints what came out.
 *
 * The cases are data (config/atlas-cases.json, schema "sieve-atlas-cases/1"): a case is added by adding an entry.
 * A history case whose commits aren't in the repository the command runs in (the npm package elsewhere) is counted as
 * not available, never as right.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CORE_CONFIG } from "../config.js";
import { findRepo, run } from "../repo.js";
import { advance, AtlasGit, buildMap, locate, stepThrough, type AtlasMap } from "./map.js";

export const CASES_SCHEMA = "sieve-atlas-cases/1";
export const CASES_FILE = join(CORE_CONFIG, "atlas-cases.json");

type Expect = { status: "unit"; path: string; name: string } | { status: "ambiguous"; candidates: string[] } | { status: "lost" };

interface FileCase {
  id: string;
  source: string;
  /** File versions in order: each step writes the files given (null deletes one) over the step before. */
  steps: Record<string, string | null>[];
  ask: { path: string; name: string };
  expect: Expect;
}

interface HistoryCase {
  id: string;
  source: string;
  /** Commits of the repository, oldest first; the map steps through the first parents between them. */
  commits: string[];
  /** The project's folder in the repository ("" for its top). */
  prefix: string;
  ask: { path: string; name: string };
  expect: Expect;
}

type Case = FileCase | HistoryCase;

export interface EvalResult {
  cases: number;
  right: string[];
  wrong: { id: string; source: string; expected: string; got: string }[];
  unavailable: { id: string; why: string }[];
}

const said = (e: Expect | ReturnType<typeof answer>): string =>
  e.status === "unit" ? `UNIT ${e.path} ${e.name}` : e.status === "ambiguous" ? `AMBIGUOUS [${[...e.candidates].sort().join(", ")}]` : e.status.toUpperCase();

function answer(map: AtlasMap, id: string): Expect | { status: "unknown" } {
  const w = locate(map, id);
  if (w.status === "unit") return { status: "unit", path: w.place.path, name: w.place.name };
  if (w.status === "ambiguous") return { status: "ambiguous", candidates: w.candidates.map((c) => `${c.path} ${c.name}`) };
  if (w.status === "lost") return { status: "lost" };
  return { status: "unknown" };
}

function idAt(map: AtlasMap, ask: { path: string; name: string }): string | null {
  const found = Object.entries(map.ids).filter(([, e]) => e.status === "unit" && e.path === ask.path && e.name === ask.name);
  return found.length === 1 ? (found[0]![0] as string) : null;
}

export function loadCases(file = CASES_FILE): Case[] {
  const value = JSON.parse(readFileSync(file, "utf8")) as { schema?: string; cases?: Case[] };
  if (value.schema !== CASES_SCHEMA || !Array.isArray(value.cases)) throw new Error(`${file} isn't a ${CASES_SCHEMA} file`);
  return value.cases;
}

function runFiles(c: FileCase, scratch: string, now: string): Expect | { status: "unknown" } | string {
  const repo = join(scratch, c.id.replace(/[^\w-]/g, "_"));
  mkdirSync(repo, { recursive: true });
  run(repo, ["init", "-q"]);
  const trees: string[] = [];
  for (const step of c.steps) {
    for (const [path, text] of Object.entries(step)) {
      const file = join(repo, path);
      if (text === null) rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }
    run(repo, ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "add", "-A"]);
    trees.push(run(repo, ["write-tree"]).trim());
  }
  const state = join(repo, ".atlas-eval");
  const found = findRepo(repo, state);
  if (!found) return "the case's repository couldn't be read";
  const git = new AtlasGit(repo, state, found);
  const map = buildMap(git, trees[0] as string, null, now);
  const id = idAt(map, c.ask);
  if (!id) return `no single unit ${c.ask.name} in ${c.ask.path} at the first step`;
  for (const tree of trees.slice(1)) advance(git, map, tree, now);
  return answer(map, id);
}

function runHistory(c: HistoryCase, project: string, scratch: string, now: string): Expect | { status: "unknown" } | string | null {
  const state = join(scratch, c.id.replace(/[^\w-]/g, "_"));
  const found = findRepo(project, state);
  if (!found) return null;
  const top = run(project, ["rev-parse", "--show-toplevel"]).trim();
  const repo = { ...found, prefix: c.prefix ? `${c.prefix.replace(/\/$/, "")}/` : "", exclude: null };
  const git = new AtlasGit(top, state, repo);
  // Commits are named by their short ids (a full one reads as a secret to Sieve's own no_secrets rule).
  const full: string[] = [];
  for (const short of c.commits) {
    try {
      full.push(run(top, ["rev-parse", "--verify", "-q", `${short}^{commit}`]).trim());
    } catch {
      return null;
    }
  }
  const ends = git.treesOf(full);
  if (ends.some((t) => !t)) return null;
  const first = full[0] as string;
  const commits: string[] = [];
  for (let i = 1; i < full.length; i++) {
    const chain = git.chain(full[i - 1] as string, full[i] as string);
    commits.push(...(chain ?? [full[i] as string]));
  }
  const map = buildMap(git, ends[0] as string, first, now);
  const id = idAt(map, c.ask);
  if (!id) return `no single unit ${c.ask.name} in ${c.ask.path} at ${first}`;
  const trees = git.treesOf(commits);
  if (trees.some((t) => !t)) return null;
  stepThrough(git, map, trees as string[], now);
  return answer(map, id);
}

/** Runs every case; `project` is a folder in the repository the history cases' commits are looked for in. */
export function runEval(project: string, file = CASES_FILE): EvalResult {
  const cases = loadCases(file);
  const scratch = mkdtempSync(join(tmpdir(), "sieve-atlas-eval-"));
  const now = new Date().toISOString();
  const result: EvalResult = { cases: cases.length, right: [], wrong: [], unavailable: [] };
  try {
    for (const c of cases) {
      let got: ReturnType<typeof runFiles> | null;
      try {
        got = "steps" in c ? runFiles(c, scratch, now) : runHistory(c, project, scratch, now);
      } catch (error) {
        got = `it failed: ${(error as Error).message.split("\n")[0]}`;
      }
      if (got === null) {
        result.unavailable.push({ id: c.id, why: "its commits aren't in this repository" });
        continue;
      }
      const text = typeof got === "string" ? got : said(got);
      if (text === said(c.expect)) result.right.push(c.id);
      else result.wrong.push({ id: c.id, source: c.source, expected: said(c.expect), got: text });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return result;
}

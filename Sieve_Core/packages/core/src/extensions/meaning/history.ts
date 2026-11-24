/**
 * The history of the code, from git (found 2026-11-23, p-f24d9498): every question about a decision or a past change
 * missed, because the records they need are older than the exact chain from items to code, and nothing ties them to
 * code. Git's history is the chain every repository has. Each commit that isn't a merge (a merge's message names a
 * branch, and its work is in the commits it brings) says what it did in its message and in the lines it added to files
 * that hold no code (the documents written with it, as this repo's rule keeps them); those words are about the units
 * its diff changed: the units its added lines are in, or that it took lines out of, in the file as that commit left it
 * (the innermost unit: a method, not its class). A unit is found again now by its path and name; one renamed or moved
 * since keeps none of its old history.
 *
 * A commit that changed many units speaks less for each: its words count 1/n for each of its n units (search.ts). The
 * units of a commit don't change, so they are kept by commit in meaning/history.json and worked out only for new
 * commits; the messages and documents' lines are read from git each time (one `git log`).
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { languageOf, unitsOf } from "../../atlas/units.js";
import { run } from "../../repo.js";
import { load, save } from "../../state.js";
import { meaningDir } from "./describe.js";

export interface Commit {
  sha: string;
  /** Its message without trailers ("Co-Authored-By: Name <mail>"), and the lines it added to files holding no code. */
  text: string;
  /** The units it changed, as "path::name" (the path relative to the project), each once. */
  units: string[];
}

const historyFile = (root: string) => join(meaningDir(root), "history.json");
/** A trailer line naming a person ("Co-Authored-By: Name <mail>", "Signed-off-by: ..."): no words about the work. */
const TRAILER = /^[A-Za-z][\w-]*:\s.*<[^<>\s]+@[^<>\s]+>\s*$/;

interface Parsed {
  sha: string;
  message: string;
  /** Per code file, the added hunks in the new file: [first line, count] (count 0: lines only taken out after it). */
  hunks: Map<string, [number, number][]>;
  /** The lines added to files holding no code. */
  prose: string[];
}

function parseLog(out: string): Parsed[] {
  const commits: Parsed[] = [];
  for (const chunk of out.split("\x1e").slice(1)) {
    const [sha = "", message = "", diff = ""] = chunk.split("\x00");
    const hunks = new Map<string, [number, number][]>();
    const prose: string[] = [];
    let path: string | null = null;
    for (const line of diff.split("\n")) {
      if (line.startsWith("+++ ")) {
        path = line.startsWith("+++ b/") ? line.slice(6) : null;
        if (path && languageOf(path)) hunks.set(path, []);
        continue;
      }
      if (line.startsWith("--- ") || line.startsWith("diff --git ")) continue;
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (h) {
        if (path && hunks.has(path)) hunks.get(path)!.push([Number(h[1]), h[2] === undefined ? 1 : Number(h[2])]);
        continue;
      }
      if (path && !hunks.has(path) && line.startsWith("+")) prose.push(line.slice(1));
    }
    commits.push({ sha: sha.trim(), message, hunks, prose });
  }
  return commits;
}

/** The units a commit changed, in the files as it left them (read in one `git cat-file --batch`). */
function unitsChanged(project: string, prefix: string, commits: Parsed[]): Map<string, string[]> {
  const wanted = commits.flatMap((c) => [...c.hunks.keys()].map((path) => ({ sha: c.sha, path, spec: `${c.sha}:${prefix}${path}` })));
  const texts = new Map<string, string>();
  if (wanted.length) {
    // Kept as bytes: the sizes git gives are in bytes.
    const batch = execFileSync("git", ["cat-file", "--batch"], {
      cwd: project,
      input: `${wanted.map((w) => w.spec).join("\n")}\n`,
      maxBuffer: Infinity, // no cap without proof (owner's rule): every file is read whole
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let pos = 0;
    for (const w of wanted) {
      const nl = batch.indexOf(10, pos);
      if (nl < 0) break;
      const head = batch.subarray(pos, nl).toString("utf8");
      pos = nl + 1;
      const m = / blob (\d+)$/.exec(head);
      if (!m) continue; // "missing" (a file the commit deleted has no +++ b/ path, so this is rare)
      const size = Number(m[1]);
      texts.set(w.spec, batch.subarray(pos, pos + size).toString("utf8"));
      pos += size + 1;
    }
  }
  const out = new Map<string, string[]>();
  for (const c of commits) {
    const found: string[] = [];
    for (const [path, hunks] of c.hunks) {
      const text = texts.get(`${c.sha}:${prefix}${path}`);
      if (text === undefined) continue;
      const units = unitsOf(path, text).units;
      const hit = units.filter((u) =>
        hunks.some(([start, count]) => (count > 0 ? u.span[0] <= start + count - 1 && start <= u.span[1] : u.span[0] <= start && start < u.span[1])),
      );
      const inner = hit.filter((u) => !hit.some((v) => v !== u && v.name.startsWith(`${u.name}.`)));
      for (const u of inner) found.push(`${path}::${u.name}`);
    }
    out.set(c.sha, [...new Set(found)]);
  }
  return out;
}

/**
 * The project's commits, newest first, each with its words and the units it changed. Empty when the project isn't in
 * a git repository or git fails: search goes on without history.
 */
export function commitHistory(project: string, root: string): Commit[] {
  let prefix: string;
  let out: string;
  try {
    prefix = run(project, ["rev-parse", "--show-prefix"]).trim();
    out = run(project, ["-c", "core.quotepath=off", "log", "--no-merges", "-U0", "--no-color", "--no-renames", "--no-ext-diff", "--relative", "--format=%x1e%H%x00%B%x00", "--", "."]);
  } catch {
    return [];
  }
  const parsed = parseLog(out);
  const cache = load<{ units?: Record<string, string[]> }>(historyFile(root), {});
  const known = cache.units ?? {};
  const fresh = parsed.filter((c) => !known[c.sha]);
  if (fresh.length) {
    try {
      for (const [sha, units] of unitsChanged(project, prefix, fresh)) known[sha] = units;
      save(historyFile(root), { units: known });
    } catch {
      // a commit's files couldn't be read: its units are worked out next time
    }
  }
  return parsed.map((c) => ({
    sha: c.sha,
    text: [...c.message.split(/\r?\n/).filter((l) => !TRAILER.test(l.trim())), ...c.prose].join("\n"),
    units: known[c.sha] ?? [],
  }));
}

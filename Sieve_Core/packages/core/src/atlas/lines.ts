/**
 * Where each line came from (the map's `lines`, schema.ts): for every file a recorded change has written, the id of the
 * change that last wrote each line, or "" when none did. Moved forward by the same diffs the map steps by: a recorded
 * change's lines get its id; lines changed outside any recorded call (folded into the next step, a commit, a pull of
 * other people's commits, a catch-up before an edit) get "". Files no recorded change wrote aren't kept: every line ""
 * (so the store grows with what Sieve recorded, not with the repository).
 *
 * This is what a link covers (a link's lines are its change's lines in the unit), what tells history from work the code
 * still carries (all of a change's lines replaced), and what answers "written outside recorded sessions".
 */
import type { AtlasMap, Run } from "./schema.js";

export interface PatchFile {
  from: string | null;
  to: string | null;
  status: string;
  /** Line numbers removed (old side) and added (new side), with each added line's text. */
  old: number[];
  added: number[];
  addedText: Map<number, string>;
  /** Each removed line's text (old side). */
  oldText: Map<number, string>;
}

/** The changed line numbers of each file in a git patch. */
export function changedLines(patch: string): PatchFile[] {
  const files: PatchFile[] = [];
  let file: PatchFile | null = null;
  let o = 0;
  let n = 0;
  const path = (text: string) => {
    const t = text.replace(/\t$/, "");
    const unquoted = t.startsWith('"') ? (JSON.parse(t) as string) : t;
    return unquoted === "/dev/null" ? null : unquoted.replace(/^[ab]\//, "");
  };
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { from: null, to: null, status: "M", old: [], added: [], addedText: new Map(), oldText: new Map() };
      files.push(file);
      inHunk = false;
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line);
      if (m) {
        file.from = m[1] ?? null;
        file.to = m[2] ?? null;
      }
      continue;
    }
    if (!file) continue;
    if (!inHunk) {
      if (line.startsWith("new file mode")) file.status = "A";
      else if (line.startsWith("deleted file mode")) file.status = "D";
      else if (line.startsWith("rename from ")) {
        file.status = "R";
        file.from = line.slice(12);
      } else if (line.startsWith("rename to ")) file.to = line.slice(10);
      else if (line.startsWith("--- ")) file.from = path(line.slice(4));
      else if (line.startsWith("+++ ")) file.to = path(line.slice(4));
    }
    if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        o = Number(m[1]);
        n = Number(m[2]);
        inHunk = true;
      }
    } else if (!inHunk) continue;
    else if (line.startsWith("-")) {
      file.oldText.set(o, line.slice(1));
      file.old.push(o++);
    }
    else if (line.startsWith("+")) {
      file.addedText.set(n, line.slice(1));
      file.added.push(n++);
    } else if (line.startsWith(" ")) {
      o++;
      n++;
    }
  }
  for (const f of files) {
    if (f.status === "A") f.from = null;
    if (f.status === "D") f.to = null;
  }
  return files;
}

/** A file's origins, one per line, as far as they are kept (lines past the end are ""). */
export function expand(runs: Run[] | undefined): string[] {
  const out: string[] = [];
  for (const [tag, count] of runs ?? []) for (let i = 0; i < count; i++) out.push(tag);
  return out;
}

/** Runs from origins per line; trailing "" lines are left out (they read as "" anyway). */
export function compress(tags: string[]): Run[] {
  let end = tags.length;
  while (end > 0 && tags[end - 1] === "") end--;
  const runs: Run[] = [];
  for (let i = 0; i < end; i++) {
    const tag = tags[i] as string;
    const last = runs.at(-1);
    if (last && last[0] === tag) last[1]++;
    else runs.push([tag, 1]);
  }
  return runs;
}

/** The origins after one file's diff: kept lines keep theirs, added lines get `tag` (or what `carry` gives a moved one). */
function step(old: string[], f: PatchFile, tag: string, carry?: (text: string | undefined) => string): string[] {
  const removed = new Set(f.old);
  const added = new Set(f.added);
  const lastOld = Math.max(old.length, ...f.old, 0);
  const lastNew = Math.max(...f.added, 0);
  const out: string[] = [];
  let o = 1;
  let n = 1;
  for (;;) {
    if (added.has(n)) {
      out.push(carry ? carry(f.addedText.get(n)) : tag);
      n++;
    } else if (removed.has(o)) o++;
    else if (o > lastOld && n > lastNew) break;
    else {
      out.push(old[o - 1] ?? "");
      o++;
      n++;
    }
  }
  return out;
}

/**
 * What other checkouts of the repository say wrote the lines of a file: for each line's text (trimmed), the origins
 * their maps keep for it in their version of that file, in order. Undefined when none keeps any for the path.
 */
export type Elsewhere = (path: string) => Map<string, string[]> | undefined;

/** The texts of a version of a file (lines, CRLF read as LF) and its origins: each written line's text to its origins. */
export function originsByText(text: string, runs: Run[] | undefined): Map<string, string[]> {
  const tags = expand(runs);
  const out = new Map<string, string[]>();
  text.replace(/\r\n?/g, "\n").split("\n").forEach((line, i) => {
    const tag = tags[i] ?? "";
    const key = line.trim();
    if (tag && /[A-Za-z]/.test(key)) out.set(key, [...(out.get(key) ?? []), tag]);
  });
  return out;
}

/**
 * Moves the map's line origins through a patch (git's diff of one step): a recorded change's (`tag` its id), or one made
 * outside any recorded call (`tag` "").
 *
 * Outside a recorded call, a line not moved from elsewhere in the patch takes the origin another checkout's map keeps for
 * the same text in the same file (`elsewhere`): work done in a git worktree comes back to the main checkout by a merge
 * or pull, which no recorded call here wrote, and its lines are the worktree's recorded changes' (found live
 * 2026-11-24: after a merge every line a worktree's changes wrote read "written outside recorded sessions", so their
 * links counted as history). The same path only: the same text typed into another file is not that work.
 */
export function trackLines(map: AtlasMap, patch: string, tag: string, elsewhere?: Elsewhere): void {
  const files = changedLines(patch);
  // Outside any recorded call (a pull of commits made elsewhere, a commit folded in), a line taken out in one place and
  // put back word for word in another (in this file or another) was moved, not written: it keeps its origin. Found
  // 2026-11-24: a pulled commit that moved a function into a new file left none of the lines a recorded change had
  // written in it, so the change's item no longer reached the function. A recorded change's own lines stay its own.
  const moved = new Map<string, string[]>();
  if (!tag) {
    for (const f of files) {
      const was = f.from ? expand(map.lines[f.from]) : [];
      for (const line of f.old) {
        const text = (f.oldText.get(line) ?? "").trim();
        const origin = was[line - 1] ?? "";
        if (origin && /[A-Za-z]/.test(text)) moved.set(text, [...(moved.get(text) ?? []), origin]);
      }
    }
  }
  for (const f of files) {
    const old = f.from ? map.lines[f.from] : undefined;
    if (f.from && (f.status === "R" || f.status === "D")) delete map.lines[f.from];
    if (!f.to) continue;
    const there = tag ? undefined : elsewhere?.(f.to);
    if (!old && !tag && !moved.size && !there?.size) {
      delete map.lines[f.to];
      continue;
    }
    const carry = (text: string | undefined) => {
      const key = (text ?? "").trim();
      return moved.get(key)?.shift() ?? there?.get(key)?.shift() ?? "";
    };
    const tags = step(expand(old), f, tag, tag ? undefined : carry);
    if (there?.size) fillWordless(tags, f);
    const runs = compress(tags);
    if (runs.length) map.lines[f.to] = runs;
    else delete map.lines[f.to];
  }
}

/**
 * The lines with no word that came back from another checkout's work (an added line holding no letter: a blank line,
 * a brace, a comment marker), given the origin of the code they belong to, since their text can't be matched (found
 * 2026-11-24 on this repo's map: 33 of 78 lines of a worktree's file pulled into the main checkout read "written outside
 * recorded sessions", every one of them such a line). A closing line (only closing brackets, `;`, `,` or `*\/`) belongs
 * to the code above it; an opening line (`/**`, `{`, `(`, `[`) to the code below; any other (a blank line, ` *`) only
 * when the code above and below agree. "The code above" is the nearest line that isn't one of these (none at the file's
 * start: then the other side alone decides, and the same at its end). A line whose side has no origin stays no one's.
 */
export function fillWordless(tags: string[], f: Pick<PatchFile, "added" | "addedText">): void {
  const wordless = (n: number) => f.addedText.has(n) && !/[A-Za-z0-9]/.test(f.addedText.get(n) ?? "");
  const nearest = (n: number, dir: -1 | 1): string | null => {
    for (let i = n + dir; i >= 1 && i <= tags.length; i += dir) if (!wordless(i)) return tags[i - 1] ?? "";
    return null;
  };
  const fill: [number, string][] = [];
  for (const n of f.added) {
    if (!wordless(n) || tags[n - 1]) continue;
    const text = (f.addedText.get(n) ?? "").trim();
    const up = nearest(n, -1);
    const down = nearest(n, 1);
    const closing = text !== "" && /^[)\]}>;,*/\s]+$/.test(text) && !text.startsWith("/");
    const opening = text !== "" && /^(?:\/\*\*?|[{([]+)$/.test(text);
    const origin = closing ? (up ?? down) : opening ? (down ?? up) : up === null ? down : down === null ? up : up === down ? up : "";
    if (origin) fill.push([n, origin]);
  }
  for (const [n, origin] of fill) tags[n - 1] = origin;
}

/** The paths of a patch whose origins are kept (old side), so a step outside recorded calls needs only their diff. */
export function trackedIn(map: AtlasMap, paths: string[]): string[] {
  return paths.filter((p) => map.lines[p]);
}

/** The origins of lines from..to (inclusive, 1-based) of a file: each origin with its count. */
export function originsIn(map: AtlasMap, path: string, from: number, to: number, skip: (line: number) => boolean = () => false): Map<string, number> {
  const tags = expand(map.lines[path]);
  const out = new Map<string, number>();
  for (let line = from; line <= to; line++) {
    if (skip(line)) continue;
    const tag = tags[line - 1] ?? "";
    out.set(tag, (out.get(tag) ?? 0) + 1);
  }
  return out;
}

/** The line numbers of a file whose origin is the given change. */
export function linesOf(map: AtlasMap, path: string, change: string): number[] {
  const out: number[] = [];
  expand(map.lines[path]).forEach((tag, i) => {
    if (tag === change) out.push(i + 1);
  });
  return out;
}

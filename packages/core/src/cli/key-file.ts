// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0071 REQ-0074 ARC-0007 ARC-0023 IMP-0017 IMP-0042
// The key file (ARC-0023, REQ-0060): the env file the command line writes the master secret and the signing keys to.
// It is written only when git confirms it is ignored, never through a symbolic link or over a directory, created with
// mode 0600 and replaced whole (a temporary file in the same folder, then a rename), so a failure never leaves half a
// file. Every line the command does not change is kept byte for byte: the text is read and written as latin1, which
// maps each byte to one character and back. Refusals name the file and say what to do; they never quote a line.

import { randomBytes } from "node:crypto";
import {
  type Stats,
  closeSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { MAX_CHILD_OUTPUT_BYTES, runHidden } from "./child.js";

/** The default env file of the keys commands and of init's master secret. */
export const DEFAULT_ENV_FILE = ".env.local";

/**
 * The staged private key that keys rotate keeps in the key file (ARC-0007). It is not a runtime variable: fromEnv
 * never reads it, so nothing signs with it until keys activate makes it EVO_AUTH_SIGNING_KEY.
 */
export const STAGED_SIGNING_KEY_VARIABLE = "EVO_AUTH_STAGED_SIGNING_KEY";

/** The mode a key file is created with: read and write for the owner only. */
export const KEY_FILE_MODE = 0o600;

/** A refusal the user can act on: the message says what is wrong and what to do, and names no value. */
export class Refusal extends Error {
  override readonly name = "Refusal";
}

/** A file the user named, as an absolute path and as they can recognise it. */
export interface TargetFile {
  readonly path: string;
  readonly shown: string;
}

/** How a path is shown: relative to `base` when it lies inside it, otherwise absolute. */
function shownFrom(base: string, path: string): string {
  const fromBase = relative(base, path);
  return fromBase === "" || fromBase.startsWith("..") || isAbsolute(fromBase) ? path : fromBase;
}

/** Resolves a path given on the command line against the working directory. */
export function targetFile(cwd: string, given: string): TargetFile {
  const path = resolve(cwd, given);
  return { path, shown: shownFrom(cwd, path) };
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return null;
    throw error;
  }
}

/** True when anything (a file, a folder or a link) is at the path. */
export function exists(path: string): boolean {
  return lstatOrNull(path) !== null;
}

function realFolderOf(path: string): string | null {
  try {
    const real = realpathSync.native(dirname(path));
    return statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/**
 * The file's name as the folder holds it: the typed name when an entry has exactly that name, otherwise the one entry
 * whose name differs from it only in letter case (on a case-insensitive file system the typed name opens that file).
 * The typed name when no such entry exists.
 */
function nameOnDisk(folder: string, typed: string): string {
  const names = readdirSync(folder);
  if (names.includes(typed)) return typed;
  const lower = typed.toLowerCase();
  const matches = names.filter((name) => name.toLowerCase() === lower);
  return matches.length === 1 ? matches[0]! : typed;
}

/**
 * Whether two repository paths name the same file on any file system git may meet: both are Unicode-normalised (NFC),
 * then counted the same when their lower-cased or their upper-cased forms are equal. Comparing both cases errs
 * towards matching, which is the safe side for a file that must not be tracked: lower-casing alone misses pairs such
 * as the German sharp s and SS, and upper-casing alone misses pairs that only lower-casing joins. Trailing dots and
 * spaces of each part are dropped first, because Windows drops them when it opens or creates a file, so .env.local.
 * written there lands in .env.local.
 */
export function samePath(a: string, b: string): boolean {
  const x = withoutTrailing(a.normalize("NFC"));
  const y = withoutTrailing(b.normalize("NFC"));
  return x.toLowerCase() === y.toLowerCase() || x.toUpperCase() === y.toUpperCase();
}

/** The path with the trailing dots and spaces of each part dropped, as Windows drops them. */
function withoutTrailing(path: string): string {
  return path.split("/").map((part) => part.replace(/[. ]+$/, "")).join("/");
}

/** How two paths that samePath matches differ, in the words a refusal uses. */
function howTheyDiffer(a: string, b: string): string {
  const reasons: string[] = [];
  if (withoutTrailing(a) !== withoutTrailing(b)) reasons.push("letter case or Unicode form");
  if (withoutTrailing(a) !== a || withoutTrailing(b) !== b) reasons.push("trailing dots or spaces, which Windows drops when it opens a file");
  return reasons.join(" and ");
}

/** The nearest folder from `dir` up to the file system root that holds a .git entry (a folder or a gitfile), or null. */
function gitEntryAbove(dir: string): string | null {
  for (let at = dir; ; at = dirname(at)) {
    if (exists(join(at, ".git"))) return at;
    if (dirname(at) === at) return null;
  }
}

/**
 * The nearest folder from `dir` up to, but not including, `top` that holds a .git entry, or null. git skips a .git it
 * does not recognise (a corrupt HEAD, an empty folder) and answers with the next repository up, and a repository whose
 * core.worktree points higher answers with that higher folder; either way a repository git did not name lies between,
 * and it may track the file. `top` is the folder git named for `dir`, so it is `dir` or one of its parents.
 */
function gitEntryBelow(dir: string, top: string, failed: Refusal): string | null {
  for (let at = dir; at !== top; at = dirname(at)) {
    if (exists(join(at, ".git"))) return at;
    if (dirname(at) === at) throw failed;
  }
  return null;
}

/** Where a folder sits in its repository: the repository's top folder and the folder's path from it. */
interface Located {
  readonly top: string;
  readonly prefix: string;
}

/**
 * The repository that holds `dir`, or null when git says there is none. git answers a folder outside every repository
 * with exit 128, the same code it uses for other fatal errors, and its message may be translated, so the message is
 * not read: exit 128 counts as "no repository" only when no folder from `dir` up to the root holds a .git entry, which
 * is where git looked. When one does, `unread` gets that folder and git's message (a stray .git, a repository git
 * refuses to read for its owner, or one beyond a ceiling) and its refusal is thrown. Any other failure throws `failed`.
 */
function locate(dir: string, failed: Refusal, unread: (folder: string, stderr: string) => Refusal): Located | null {
  const located = runHidden("git", ["-C", dir, "rev-parse", "--show-cdup", "--show-prefix"], dir);
  if (located.errorCode === null && located.status === 128) {
    const holder = gitEntryAbove(dir);
    if (holder === null) return null;
    throw unread(holder, located.stderr);
  }
  const lines = located.status === 0 && located.errorCode === null ? located.stdoutExact?.split("\n") : undefined;
  if (lines?.length !== 3 || lines[2] !== "") throw failed;
  return { top: resolve(dir, lines[0]!), prefix: lines[1]! };
}

/** The entry of the repository at `top` that names `target` (a path from that top) under samePath, if any. */
function trackedEntry(top: string, target: string, failed: Refusal, shown: string): string | undefined {
  const listed = runHidden("git", ["-C", top, "ls-files", "-z"], top);
  if (listed.errorCode === "ENOBUFS") {
    throw new Refusal(
      `The index of the git repository at ${shown} is too large for evo-auth to read (over ${MAX_CHILD_OUTPUT_BYTES / 1024 / 1024} MiB), so it cannot be confirmed that git will not commit the key file. Nothing was written.`,
    );
  }
  if (listed.status !== 0 || listed.errorCode !== null) throw failed;
  const listing = listed.stdoutExact;
  if (listing === null) {
    throw new Refusal(
      `The index of the git repository at ${shown} holds a path that is not valid UTF-8, so evo-auth cannot compare it with the key file. Nothing was written.`,
    );
  }
  if (listing !== "" && !listing.endsWith("\0")) throw failed;
  // Whole path against whole path: a submodule's single entry for its folder is a prefix of paths under it, not a match.
  return listing.split("\0").find((path) => path !== "" && samePath(path, target));
}

/** The path of `file` from `top` with / between folders, or null when the file is not under that top. */
function pathFromTop(top: string, file: string): string | null {
  const path = relative(top, file);
  if (path === "" || path.startsWith("..") || isAbsolute(path)) return null;
  return path.split(sep).join("/");
}

/**
 * True when git refused a repository because another account owns its folder ("dubious ownership"). git's message
 * may be translated, but the advice it gives always names the setting safe.directory, which is never translated, so
 * that name is what is looked for. Any other failure keeps its own refusal.
 */
function refusedForOwner(stderr: string): boolean {
  return stderr.includes("safe.directory");
}

/**
 * Refuses unless the key file may be written, and returns where it really lands: only where no repository whose work
 * tree holds the file's real location will commit it. The file's folder is resolved to its real path (links and
 * junctions followed) and an existing file to its real name (the file system's real-path call, which also turns a
 * Windows 8.3 short name into the long one), and every git question is about that real path. The file itself may not be
 * a link or a folder.
 *
 * Ignored is asked of the nearest repository only, with check-ignore --no-index (it reads its argument as a pathspec,
 * so without --no-index a name such as .env[l] would match a tracked .envl and be reported as not ignored). That is
 * enough: an enclosing repository's git add records a nested repository as one entry and never adds the files inside
 * it, so the only way an enclosing repository commits the file is by already tracking it, which the walk below finds.
 *
 * Tracked is asked of every repository that holds the file: the nearest one, then each enclosing one, found by asking
 * git from the folder above the previous repository's top until git says there is none. Each index is listed whole
 * (ls-files -z from its top, no pathspec) and compared in this tool with the file's path from that top, whole path
 * against whole path, under samePath, so no repository setting decides whether letter case matters. A name that
 * differs from a tracked one only in case, Unicode form or trailing dots and spaces is refused too; being wrongly
 * strict is the safe side.
 *
 * At every step of the walk, the nearest repository included, no folder from the one git was asked about up to, but
 * not including, the top git named may hold a .git entry: git skips a .git it does not recognise and answers with the
 * next repository up, so a repository it did not name could track the file. A submodule or nested repository git
 * recognises is itself the top, so for it there is nothing in between.
 *
 * Every git answer must be complete and expected, or nothing is written: only check-ignore's "ignored" (0) allows a
 * write, and a failed, stopped, oversized, unterminated or undecodable answer from rev-parse or ls-files refuses.
 */
export function guardKeyFile(cwd: string, file: TargetFile): TargetFile {
  const folder = realFolderOf(file.path);
  if (folder === null) {
    throw new Refusal(`The folder of ${file.shown} does not exist. Create it, or name an env file in an existing folder.`);
  }
  const entry = lstatOrNull(file.path);
  if (entry?.isSymbolicLink()) {
    throw new Refusal(`${file.shown} is a symbolic link. Key files are never written through a link: name the real file instead.`);
  }
  if (entry !== null && !entry.isFile()) {
    throw new Refusal(`${file.shown} is not a regular file. Name a file for the keys, not a folder.`);
  }
  let realCwd = cwd;
  try {
    realCwd = realpathSync.native(cwd);
  } catch {
    // The working directory as given; it only shapes how paths are shown.
  }
  const name = entry === null ? basename(file.path) : nameOnDisk(folder, basename(realpathSync.native(file.path)));
  const realPath = join(folder, name);
  const real: TargetFile = { path: realPath, shown: shownFrom(realCwd, realPath) };

  const unreadable = new Refusal(
    `git did not give a complete answer about ${real.shown}, so it cannot be confirmed that git will not commit it. Nothing was written; check that git works in this repository, then run the command again.`,
  );

  const ownerRefusal = (holder: string): Refusal =>
    new Refusal(
      `git refuses to read the repository at ${shownFrom(realCwd, holder)} because that folder is owned by another account (git calls this "dubious ownership"), so it cannot be confirmed that git will not commit ${real.shown}. Nothing was written. Run the command as the account that owns the folder, or, if you trust the folder, add it to git's safe.directory list as git's own message describes (git config --global --add safe.directory followed by the folder), then run the command again.`,
    );

  // Ignored, by the nearest repository: 0 is ignored, 1 is not; anything else (128: no repository) refuses.
  const asked = runHidden("git", ["-C", folder, "check-ignore", "-q", "--no-index", "--", real.path], folder);
  if (asked.errorCode === "ENOENT") {
    throw new Refusal(
      "git could not be started. It is needed to confirm that the key file is ignored: install git and run the command again inside your project.",
    );
  }
  if (asked.errorCode !== null) throw unreadable;
  if (asked.status !== 0 && asked.status !== 1 && refusedForOwner(asked.stderr)) throw ownerRefusal(gitEntryAbove(folder) ?? folder);
  if (asked.status !== 0 && asked.status !== 1) {
    throw new Refusal(
      `git cannot confirm that ${real.shown} is ignored: its folder is not in a git repository. Run the command inside your project's git repository and name an env file inside it that .gitignore lists.`,
    );
  }

  const unread = (holder: string, stderr: string): Refusal =>
    refusedForOwner(stderr)
      ? ownerRefusal(holder)
      : new Refusal(
          `git could not read a repository at ${shownFrom(realCwd, holder)}, which holds a .git entry, so it cannot be confirmed that git will not commit ${real.shown}. Nothing was written; check that git works in that folder, then run the command again.`,
        );

  // Tracked, by every repository that holds the file: the nearest, then each enclosing one up to the root.
  const nearest = locate(folder, unreadable, unread);
  if (nearest === null) throw unreadable;
  for (let repository: Located | null = nearest, from = folder, depth = 0; repository !== null; depth++) {
    const { top }: Located = repository;
    const target = pathFromTop(top, realPath);
    if (target === null) throw unreadable;
    const topShown = shownFrom(realCwd, top);
    const tracked = trackedEntry(top, target, unreadable, topShown);
    if (tracked !== undefined) {
      const trackedShown = shownFrom(realCwd, join(top, tracked));
      const by = depth === 0 ? "git" : `the enclosing git repository at ${topShown}`;
      if (tracked === target) {
        throw new Refusal(
          `${trackedShown} is tracked by ${by}, so a key written to it could be committed. Remove it from that repository's index with git rm --cached, make sure its .gitignore lists it, then run the command again.`,
        );
      }
      throw new Refusal(
        `${real.shown} would collide with ${trackedShown}, which ${by} tracks; the two names differ only in ${howTheyDiffer(target, tracked)}, so a key written to one can be committed as the other. Name an env file that differs by more than that, or remove the tracked file from that repository's index with git rm --cached.`,
      );
    }
    const between = gitEntryBelow(from, top, unreadable);
    if (between !== null) {
      throw new Refusal(
        `${shownFrom(realCwd, between)} holds a .git entry that git did not treat as a repository (it answered with the one at ${topShown}), so evo-auth cannot tell whether it will commit ${real.shown}. Nothing was written. If it is a repository, fix it so git reads it there; if it is a leftover, remove it. Then run the command again.`,
      );
    }
    const above = dirname(top);
    from = above;
    repository = above === top ? null : locate(above, unreadable, unread);
    if (repository !== null && pathFromTop(repository.top, top) === null) throw unreadable;
  }
  if (asked.status === 0) return real;
  throw new Refusal(`${real.shown} is not ignored by git, so a key written to it could be committed. Add it to .gitignore, then run the command again.`);
}

/** The file's text as latin1 (one character per byte), or null when there is no file. */
export function readText(file: TargetFile): string | null {
  if (!exists(file.path)) return null;
  return readFileSync(file.path, "latin1");
}

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

interface Line {
  readonly body: string;
  readonly end: string;
}

/** A UTF-8 byte-order mark as the three latin1 characters it reads as. */
const BYTE_ORDER_MARK = "\xEF\xBB\xBF";

/** Splits off a leading byte-order mark, which is not part of the first line's name and is written back unchanged. */
function splitMark(text: string): { readonly mark: string; readonly rest: string } {
  return text.startsWith(BYTE_ORDER_MARK) ? { mark: BYTE_ORDER_MARK, rest: text.slice(BYTE_ORDER_MARK.length) } : { mark: "", rest: text };
}

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  for (const piece of text.split(/(?<=\n)/)) {
    if (piece === "") continue;
    const end = piece.endsWith("\r\n") ? "\r\n" : piece.endsWith("\n") ? "\n" : "";
    lines.push({ body: piece.slice(0, piece.length - end.length), end });
  }
  return lines;
}

function unquote(raw: string): string {
  const value = raw.trim();
  if (value.length >= 2 && (value[0] === "'" || value[0] === '"') && value.at(-1) === value[0]) return value.slice(1, -1);
  return value;
}

/**
 * The variables assigned in an env file, NAME=value per line, with an optional export prefix; comments and other
 * lines are skipped. A name assigned twice is refused, since env loaders disagree about which one wins.
 */
export function readAssignments(text: string | null, file: TargetFile): Map<string, string> {
  const values = new Map<string, string>();
  if (text === null) return values;
  for (const { body } of splitLines(splitMark(text).rest)) {
    const match = ASSIGNMENT.exec(body);
    if (match === null) continue;
    const name = match[1]!;
    if (values.has(name)) {
      throw new Refusal(`${file.shown} assigns ${name} more than once. Keep one line for it, then run the command again.`);
    }
    values.set(name, unquote(body.slice(match[0].length)));
  }
  return values;
}

/**
 * The env file's text with each variable set: an assigned variable gets the new value on its own line, keeping what
 * comes before the = sign; a new one is added at the end. Every other line, and every line ending, is unchanged.
 */
export function withVariables(text: string | null, updates: ReadonlyMap<string, string>): string {
  const { mark, rest } = splitMark(text ?? "");
  const lines = splitLines(rest);
  const eol = lines.find((line) => line.end !== "")?.end ?? "\n";
  const pending = new Map(updates);
  const out = lines.map(({ body, end }) => {
    const match = ASSIGNMENT.exec(body);
    const name = match?.[1];
    if (match === null || name === undefined || !pending.has(name)) return body + end;
    const value = pending.get(name)!;
    pending.delete(name);
    return body.slice(0, match[0].length) + value + end;
  });
  if (pending.size > 0 && out.length > 0 && lines.at(-1)!.end === "") out[out.length - 1] += eol;
  for (const [name, value] of pending) out.push(`${name}=${value}${eol}`);
  return mark + out.join("");
}

/**
 * The env file's text with the lines that assign any of `names` removed, each with its line ending. Every other line,
 * and every line ending, is unchanged.
 */
export function withoutVariables(text: string | null, names: ReadonlySet<string>): string {
  const { mark, rest } = splitMark(text ?? "");
  const kept = splitLines(rest).filter(({ body }) => {
    const name = ASSIGNMENT.exec(body)?.[1];
    return name === undefined || !names.has(name);
  });
  return mark + kept.map(({ body, end }) => body + end).join("");
}

/**
 * Writes the key file whole: a new temporary file in the same folder, created with mode 0600 and synced, then renamed
 * over the target, so the target is either the old file or the new one. The temporary file is removed on any failure.
 * On Windows the mode bits do not restrict who can read the file; it gets the folder's permissions.
 */
export function writeKeyFile(file: TargetFile, text: string): void {
  const temporary = join(dirname(file.path), `.${basename(file.path)}.${randomBytes(6).toString("hex")}.tmp`);
  let written = false;
  try {
    const fd = openSync(temporary, "wx", KEY_FILE_MODE);
    try {
      writeSync(fd, Buffer.from(text, "latin1"));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, file.path);
    written = true;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Refusal(`Could not write ${file.shown}${typeof code === "string" ? ` (${code})` : ""}; it was not changed.`);
  } finally {
    if (!written) rmSync(temporary, { force: true });
  }
}

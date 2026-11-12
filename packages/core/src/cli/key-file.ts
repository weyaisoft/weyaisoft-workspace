// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0025 REQ-0033 REQ-0060 REQ-0074 ARC-0007 ARC-0023 IMP-0017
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
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import { runHidden } from "./child.js";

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
 * as the German sharp s and SS, and upper-casing alone misses pairs that only lower-casing joins.
 */
export function samePath(a: string, b: string): boolean {
  const x = a.normalize("NFC");
  const y = b.normalize("NFC");
  return x.toLowerCase() === y.toLowerCase() || x.toUpperCase() === y.toUpperCase();
}

/**
 * Refuses unless the key file may be written, and returns where it really lands. The file's folder is resolved to its
 * real path (links and junctions followed) and an existing file to its name on disk, and the question "ignored, and
 * not tracked" goes to the repository that holds that real folder, about that real path: git runs with the real folder
 * as its working directory. So a linked folder, a nested repository or a name typed in another letter case cannot send
 * the key to a file git would commit, while a project reached through a linked folder keeps working. The file itself
 * may not be a link or a folder.
 *
 * Tracked is answered from the whole index of that repository, so a tracked file deleted from disk and not yet
 * committed is still found. The target's path from the repository's top (the folder's prefix as git reports it, plus
 * the name) is compared in this tool with every index path, whole path against whole path, under samePath: no
 * pathspec and no repository setting decides whether letter case matters. Being wrongly strict is the safe side, so on
 * a case-sensitive repository a name that differs from a tracked one only in case or Unicode form is refused too.
 *
 * Every git answer must be complete and expected, or nothing is written: only check-ignore's "ignored" (0) allows a
 * write, and a failed, stopped, oversized, unterminated or undecodable answer from rev-parse or ls-files refuses.
 * The ignore rules are asked with check-ignore --no-index, so they are judged apart from the index.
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
  const name = entry === null ? basename(file.path) : nameOnDisk(folder, basename(file.path));
  const realPath = join(folder, name);
  const real: TargetFile = { path: realPath, shown: shownFrom(realCwd, realPath) };

  const unreadable = new Refusal(
    `git did not give a complete answer about ${real.shown}, so it cannot be confirmed that git will not commit it. Nothing was written; check that git works in this repository, then run the command again.`,
  );

  // Ignored: 0 is ignored, 1 is not ignored; anything else (128: the folder is in no repository) refuses. --no-index
  // keeps the index out of this answer: check-ignore reads its argument as a pathspec, so without it a name such as
  // .env[l] would match a tracked .envl and be reported as not ignored. Tracked is answered from the index below.
  const asked = runHidden("git", ["-C", folder, "check-ignore", "-q", "--no-index", "--", real.path], folder);
  if (asked.errorCode === "ENOENT") {
    throw new Refusal(
      "git could not be started. It is needed to confirm that the key file is ignored: install git and run the command again inside your project.",
    );
  }
  if (asked.errorCode !== null) throw unreadable;
  if (asked.status !== 0 && asked.status !== 1) {
    throw new Refusal(
      `git cannot confirm that ${real.shown} is ignored: its folder is not in a git repository. Run the command inside your project's git repository and name an env file inside it that .gitignore lists.`,
    );
  }

  // The folder's place in its repository: two lines, the way up to the top and the way down to the folder.
  const located = runHidden("git", ["-C", folder, "rev-parse", "--show-cdup", "--show-prefix"], folder);
  const lines = located.status === 0 && located.errorCode === null ? located.stdoutExact?.split("\n") : undefined;
  if (lines?.length !== 3 || lines[2] !== "") throw unreadable;
  const top = resolve(folder, lines[0]!);
  const target = `${lines[1]!}${name}`;

  // The whole index, as paths from the top: run from the top with no pathspec, each path ended by a NUL.
  const listed = runHidden("git", ["-C", top, "ls-files", "-z"], top);
  const listing = listed.status === 0 && listed.errorCode === null ? listed.stdoutExact : null;
  if (listing === null || (listing !== "" && !listing.endsWith("\0"))) throw unreadable;
  const tracked = listing.split("\0").find((path) => path !== "" && samePath(path, target));
  if (tracked !== undefined) {
    const trackedShown = shownFrom(realCwd, join(top, tracked));
    if (tracked === target) {
      throw new Refusal(
        `${trackedShown} is tracked by git, so a key written to it could be committed. Remove it from the index with git rm --cached, make sure .gitignore lists it, then run the command again.`,
      );
    }
    throw new Refusal(
      `${real.shown} would collide with ${trackedShown}, which git tracks; the two names differ only in letter case or Unicode form, so a key written to one can be committed as the other. Name an env file that differs by more than letter case, or remove the tracked file from the index with git rm --cached.`,
    );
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

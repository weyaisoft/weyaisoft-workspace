// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 ARC-0061 IMP-0075
// Copies of the database file (ARC-0061): the copy written before a migration and backup(dest). Both use VACUUM INTO,
// which reads the file and writes a consistent copy of what is committed; it runs only outside a transaction. The
// target is first created empty by an exclusive create, with mode 0600 (owner read and write) on POSIX, which fails
// when anything is already at that path; VACUUM INTO then writes into the empty file it was given, keeping its mode,
// and refuses a file that is not empty. So a copy never replaces a file, and two copies cannot claim the same name.

import { closeSync, openSync, statSync, unlinkSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Connection } from "./driver.js";

function errorCode(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown error";
}

/** Creates `target` empty, with mode 0600 on POSIX. False when something is already at that path. */
export function reserveCopy(target: string): boolean {
  try {
    closeSync(openSync(target, "wx", 0o600));
    return true;
  } catch (error) {
    if (errorCode(error) === "EEXIST") return false;
    throw new Error(`the copy ${basename(target)} could not be created (${errorCode(error)})`);
  }
}

/** Removes a copy this module created; one already gone is not an error. */
export function removeCopy(target: string): void {
  try {
    unlinkSync(target);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw new Error(`the copy ${basename(target)} could not be removed (${errorCode(error)})`);
  }
}

/** Writes the committed contents of the connection's file into `target`, which reserveCopy has created empty. */
export function copyInto(connection: Connection, target: string): void {
  if (connection.inTransaction) throw new Error("a copy of the database is written only outside a transaction");
  try {
    connection.run("VACUUM INTO ?", [target]);
  } catch (error) {
    removeCopy(target);
    throw error;
  }
}

// The paths that are the database itself: a copy written over one of them would destroy what it copies.
const DATABASE_FILES = [
  ["", "the database file itself"],
  ["-wal", "the database file's write-ahead log"],
  ["-shm", "the database file's shared-memory index"],
] as const;

function samePath(a: string, b: string): boolean {
  // Windows and macOS file systems compare names without regard to case by default.
  return process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * backup(dest): a consistent copy of the committed rows at `dest`, a path that does not exist yet, in a folder that
 * does. The caller runs it between operations, never inside one's transaction. Each refusal names what is wrong and
 * the destination's file name, and nothing else of the path.
 */
export function backupTo(connection: Connection, databasePath: string, dest: unknown): void {
  if (typeof dest !== "string" || dest === "" || dest.includes("\0")) throw new TypeError("backup: the destination must be the path of a new file");
  const target = resolve(dest);
  const name = basename(target);
  const database = resolve(databasePath);
  for (const [suffix, what] of DATABASE_FILES) {
    if (samePath(target, database + suffix)) throw new Error(`backup: the destination ${name} is ${what}`);
  }
  if (statSync(dirname(target), { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`backup: the folder the destination ${name} would be written in does not exist`);
  }
  if (!reserveCopy(target)) throw new Error(`backup: the destination ${name} already exists, and a backup never replaces a file`);
  copyInto(connection, target);
}

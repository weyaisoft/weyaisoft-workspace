// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 REQ-0121 ARC-0061 ARC-0067 IMP-0078
// The commands that act on the database file alone (ARC-0061, ARC-0067): migrate and backup <dest>. Each loads the
// server options for the database path, runs the storage's own step and prints one plain line for the result. A
// refusal or a failure is printed with its message, which names the file and what is wrong, and ends in exit 1.

import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";

import type { CliIo } from "./main.js";
import { loadServerOptions } from "./options.js";
import { Refusal } from "./refusal.js";
import { openSqliteStorage } from "../storage/adapter.js";
import { migrate } from "../storage/migrate.js";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "an unknown error";
}

/** evo-auth-server migrate: brings the database file to the schema version this release reads (ARC-0061). */
export async function migrateCommand(io: CliIo, optionsFile: string | undefined): Promise<void> {
  const { databasePath } = await loadServerOptions(io.cwd, optionsFile);
  let result: Awaited<ReturnType<typeof migrate>>;
  try {
    result = await migrate({ path: databasePath });
  } catch (error) {
    throw new Refusal(`migrate failed: ${messageOf(error)}.`);
  }
  switch (result.outcome) {
    case "current":
      io.out(`The database is already at the current schema version (${result.version}); nothing was changed.`);
      return;
    case "migrated":
      io.out(`Migrated the database from schema version ${result.from} to ${result.to}. The file as it was is kept beside it as ${result.backup}.`);
      return;
    case "refused":
      throw new Refusal(`migrate refused: ${result.reason}.`);
  }
}

/**
 * evo-auth-server backup <dest>: a consistent copy of the committed rows at `dest`, which must not exist yet. It is
 * safe while the server runs. A path with no database file is refused rather than created, as migrate does.
 */
export async function backupCommand(io: CliIo, dest: string, optionsFile: string | undefined): Promise<void> {
  const { databasePath } = await loadServerOptions(io.cwd, optionsFile);
  if (!existsSync(databasePath)) throw new Refusal(`backup refused: there is no database file at ${basename(databasePath)}, the path the server options name.`);
  const target = resolve(io.cwd, dest);
  let adapter: ReturnType<typeof openSqliteStorage>;
  try {
    adapter = openSqliteStorage({ path: databasePath });
  } catch (error) {
    throw new Refusal(`backup failed: ${messageOf(error)}.`);
  }
  try {
    await adapter.backup(target);
  } catch (error) {
    // backup's own refusals already start with "backup:" and name the destination's file name.
    const message = messageOf(error);
    throw new Refusal(message.startsWith("backup:") ? `${message}.` : `backup failed: ${message}.`);
  } finally {
    await adapter.close();
  }
  io.out(`Wrote a backup of the database to ${target}.`);
}

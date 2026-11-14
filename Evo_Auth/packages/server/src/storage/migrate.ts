// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 ARC-0061 IMP-0075
// migrate: the migration on its own, as the migrate command runs it (ARC-0061). It opens the file exactly as the server
// does at start, so an older file is copied and migrated and a newer one refused unchanged, reports what happened as a
// value, and closes the file.

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { openSqliteStorage, type OpenInternals, type SqliteStorageOptions } from "./adapter.js";
import { SCHEMA_PLAN, SchemaVersionRefusal } from "./migrations.js";

/** What migrate did. backup is the file name of the copy written beside the database before the migration. */
export type MigrateResult =
  | { readonly outcome: "current"; readonly version: number }
  | { readonly outcome: "migrated"; readonly from: number; readonly to: number; readonly backup: string }
  | { readonly outcome: "refused"; readonly reason: string };

/**
 * Brings the database file at `options.path` to the schema version this package reads. A path with no file is
 * refused rather than created, so a mistyped path does not leave a new database behind. A failure that is not a
 * refusal (the file in use, a step that fails, a damaged file) is thrown.
 */
export async function migrate(options: SqliteStorageOptions, internals: OpenInternals = {}): Promise<MigrateResult> {
  const path = (options as { readonly path?: unknown } | null)?.path;
  if (typeof path === "string" && path !== "" && !path.includes("\0") && !existsSync(path)) {
    return { outcome: "refused", reason: "there is no database file at that path" };
  }
  let adapter: ReturnType<typeof openSqliteStorage>;
  try {
    adapter = openSqliteStorage(options, internals);
  } catch (error) {
    if (error instanceof SchemaVersionRefusal) return { outcome: "refused", reason: error.message };
    throw error;
  }
  const { opened } = adapter;
  await adapter.close();
  if (opened.kind === "migrated") return { outcome: "migrated", from: opened.from, to: opened.to, backup: basename(opened.backup) };
  // An existing empty file is a new database: it now holds the current version's tables.
  return { outcome: "current", version: opened.kind === "current" ? opened.version : (internals.plan ?? SCHEMA_PLAN).version };
}

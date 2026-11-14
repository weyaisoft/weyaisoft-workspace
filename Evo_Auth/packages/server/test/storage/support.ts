// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0058 REQ-0072 REQ-0115 REQ-0119 TST-0110 TST-0111 TST-0112
// Shared support for the adapter's tests: fresh database files under one temporary folder of the OS, each adapter
// closed after its test and the folder removed after the file; the storage contract's adapter over a SQLite file
// (TST-0110); a second connection to the same file; and the settings and context the flows read.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach } from "vitest";
import type { Hooks, OperationContext, StorageSettings } from "@evo-auth/core/storage";
import { createMemoryClock, defaultStorageSettings, type StorageContractAdapter, type StorageContractOptions } from "@evo-auth/core/testing";
import { openSqliteStorage, type SqliteAdapter, type SqliteClock } from "../../src/storage/adapter.js";
import { openConnection, type Connection } from "../../src/storage/driver.js";

const folder = mkdtempSync(join(tmpdir(), "evo-auth-server-"));
let files = 0;
const opened: { close(): Promise<void> | void }[] = [];

afterEach(async () => {
  for (const item of opened.splice(0).reverse()) await item.close();
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A path for a new database file in this test file's folder. */
export function freshPath(): string {
  files += 1;
  return join(folder, `db-${files}.sqlite`);
}

/** Closes `item` after the current test. */
export function closeAfter<T extends { close(): Promise<void> | void }>(item: T): T {
  opened.push(item);
  return item;
}

export function context(settings: Partial<StorageSettings> = {}, hooks: Hooks = {}): OperationContext {
  return { settings: { ...defaultStorageSettings(), ...settings }, hooks };
}

/** An adapter on a new file, closed after the test. */
export function openAdapter(clock: SqliteClock = createMemoryClock(), path: string = freshPath()): SqliteAdapter {
  return closeAfter(openSqliteStorage({ path, clock }));
}

/** A second connection to the file at `path`, as another process would hold one, closed after the test. */
export function secondConnection(path: string): Connection {
  const connection = openConnection(path);
  connection.exec("PRAGMA busy_timeout = 0");
  return closeAfter(connection);
}

/** What the storage contract needs, over a new SQLite file: the operations, transact, the job list and the clock. */
export function contractAdapter(options: StorageContractOptions): StorageContractAdapter {
  const clock = createMemoryClock();
  const adapter = openAdapter(clock);
  const ctx = context(options.settings, options.hooks);
  return {
    ...adapter.operations(ctx),
    clock,
    transact: (fn) => adapter.transact(ctx, fn),
    jobs: { list: () => adapter.pendingJobs(), runNext: () => adapter.runNextJob(ctx) },
  };
}

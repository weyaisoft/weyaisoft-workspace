// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0006 REQ-0058 REQ-0072 REQ-0115 ARC-0058 ARC-0060 ARC-0063 IMP-0073
// Measures operations per second through the SQLite adapter (ARC-0060): a measurement, not a test, with no pass mark.
//
//   pnpm build && node packages/server/test/throughput.mjs [operations] [folder]
//
// Each operation is hitRateLimit, core's flow for one rate-limit bucket: it reads the bucket's row by index and writes
// it (an insert for a new window, a patch otherwise), inside BEGIN IMMEDIATE ... COMMIT with synchronous=FULL, one at
// a time, as every operation runs. The keys rotate over 16 buckets. The database is a new file in a new folder under
// `folder` (default: the OS temporary folder), removed afterwards.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultStorageSettings } from "@evo-auth/core/testing";
import { createSqliteStorage } from "../dist/index.js";

const operations = Number(process.argv[2] ?? 20_000);
if (!Number.isInteger(operations) || operations < 1) throw new Error("the number of operations must be a whole number of at least 1");
const folder = mkdtempSync(join(process.argv[3] ?? tmpdir(), "evo-auth-throughput-"));
const storage = createSqliteStorage({ path: join(folder, "throughput.sqlite") });
try {
  const store = storage.operations({ settings: defaultStorageSettings(), hooks: {} });
  for (let i = 0; i < 200; i += 1) await store.hitRateLimit(`warm:${i % 16}`, 1_000_000_000, 3600);
  const started = process.hrtime.bigint();
  for (let i = 0; i < operations; i += 1) await store.hitRateLimit(`bucket:${i % 16}`, 1_000_000_000, 3600);
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  console.log(`${operations} operations in ${seconds.toFixed(2)} s: ${Math.round(operations / seconds)} a second, ${((seconds * 1000) / operations).toFixed(3)} ms each`);
  console.log(`Node ${process.version}, folder ${folder}`);
} finally {
  await storage.close();
  rmSync(folder, { recursive: true, force: true });
}

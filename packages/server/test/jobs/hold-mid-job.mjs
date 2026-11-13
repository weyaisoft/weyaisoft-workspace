// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0117 TST-0114
// The child process of the restart test (TST-0114): a server's runner on the database file, stopped dead in the middle
// of a clean-up job. It loads the package as compiled by the test, starts a runner on the file and, at the clean-up's
// first session delete, inside the job's open transaction, prints "mid-job" and blocks until it is killed.
//
// Arguments: the compiled package's folder, the package.json of @evo-auth/server (core is resolved from there) and
// the database file.

import { writeSync } from "node:fs";
import { registerHooks } from "node:module";
import * as sqlite from "node:sqlite";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [compiled, serverPackage, path] = process.argv.slice(2);
const fromServer = pathToFileURL(serverPackage).href;

// The compiled files sit in a scratch folder with no node_modules above them: resolve core as the package does.
registerHooks({
  resolve(specifier, context, nextResolve) {
    return specifier.startsWith("@evo-auth/core") ? nextResolve(specifier, { ...context, parentURL: fromServer }) : nextResolve(specifier, context);
  },
});

const Database = sqlite.Database ?? sqlite.DatabaseSync;
const probe = new Database(":memory:");
const Statement = Object.getPrototypeOf(probe.prepare("SELECT 1"));
probe.close();
const run = Statement.run;
Statement.run = function (...values) {
  if (this.sourceSQL.startsWith('DELETE FROM "sessions"')) {
    writeSync(1, "mid-job\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  return run.apply(this, values);
};

const { openSqliteStorage } = await import(pathToFileURL(join(compiled, "storage", "adapter.js")).href);
const { createJobRunner } = await import(pathToFileURL(join(compiled, "jobs", "runner.js")).href);
const { defaultStorageSettings } = await import("@evo-auth/core/testing");

const storage = openSqliteStorage({ path });
const runner = createJobRunner({ storage, context: { settings: defaultStorageSettings(), hooks: {} }, logger: () => {} });
await runner.start();
await runner.step();
writeSync(2, "the clean-up finished without reaching a session delete\n");
process.exit(3);

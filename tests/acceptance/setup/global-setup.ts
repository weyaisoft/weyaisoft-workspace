// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The browser run's global setup: refuses to start while a process from an earlier run of this checkout's browser
// tests is still running, makes the run's temporary directory (the process registry and the run certificate live
// there), and builds core with tsc -b, which rebuilds whatever changed since the last build, so the servers that
// import packages/core/dist run the current source.

import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT, RUN_DIR_VARIABLE, leftoverAcceptanceProcesses } from "./processes.js";

function buildCore(): Promise<void> {
  const tsc = join(REPO_ROOT, "node_modules", "typescript", "bin", "tsc");
  return new Promise((resolvePromise, reject) => {
    execFile(process.execPath, [tsc, "-b", join("packages", "core")], { cwd: REPO_ROOT, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`building packages/core failed:\n${stdout}${stderr}`));
      else resolvePromise();
    });
  });
}

export default async function globalSetup(): Promise<void> {
  const leftovers = await leftoverAcceptanceProcesses();
  if (leftovers.length > 0) {
    throw new Error(
      `processes from an earlier browser run of this checkout are still running: ${leftovers.map((e) => `${e.name} ${e.pid}`).join(", ")}`,
    );
  }
  console.log("browser run: no process from an earlier run of this checkout is running");
  process.env[RUN_DIR_VARIABLE] = mkdtempSync(join(tmpdir(), "evo-acceptance-"));
  await buildCore();
}

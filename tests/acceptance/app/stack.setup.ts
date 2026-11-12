// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0062
// The acceptance projects' setup (the acceptance-setup project). It checks what every browser project needs before it
// starts its stack and fails here, by name, when something is missing: nothing may be listening on port 3000 (the
// example's publicUrl names it; the setup waits for the port to be free, and this run stops no process it did not start), the pinned Convex backend is present
// and is the pinned bytes, and every package is built. The global setup builds core only, so the rest is built here.
//
// The stack itself (fake GitHub, backend, example copy, dev server) is started by each browser project's worker, in
// fixtures.ts: Playwright gives every project its own worker and ends the setup project's worker before the next
// project starts, so a server started here would outlive the process that owns its handle.

import { execFile } from "node:child_process";
import { join } from "node:path";
import { test as setup } from "@playwright/test";
import { backendBinary } from "../../../packages/convex/test/local-backend/harness/backend.js";
import { REPO_ROOT } from "../setup/processes.js";
import { APP_PORT, PORT_WAIT_LIMIT_MS, waitForPortFree } from "./stack.js";

function runHidden(args: readonly string[]): Promise<void> {
  return new Promise((done, fail) => {
    execFile(process.execPath, [...args], { cwd: REPO_ROOT, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) fail(new Error(`${args.slice(0, 2).join(" ")} failed:\n${stdout}${stderr}`));
      else done();
    });
  });
}

setup("the stack's prerequisites are in place", async () => {
  setup.setTimeout(600_000 + PORT_WAIT_LIMIT_MS);
  await waitForPortFree(APP_PORT);
  // Throws the one refusal that names the fetch command when the backend is missing or is not the pinned bytes.
  backendBinary();
  await runHidden([join(REPO_ROOT, "node_modules", "typescript", "bin", "tsc"), "-b"]);
  await runHidden([join(REPO_ROOT, "scripts", "copy-assets.mjs")]);
});

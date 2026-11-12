// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The browser run's global teardown: lists every process the run recorded (servers, the proxy and the browsers, by
// PID), confirms each is gone, and deletes the run's temporary directory with the certificate's private key in it. A
// recorded process still running fails the run by name. It is stopped only when planStops allows it: same PID and
// start time as recorded, started no earlier than the run's runner, and its image is the harness's Node binary or a
// Playwright browser. Any other is named with its PID, image and start time and left running. A recorded PID that now
// belongs to another process is named and left alone. A process running one of this checkout's acceptance scripts
// that the registry does not list also fails the run, and is named, not stopped.

import { rmSync } from "node:fs";
import {
  RUN_DIR_VARIABLE,
  harnessStopRules,
  leftoverAcceptanceProcesses,
  readRegistry,
  readRunner,
  startedAt,
  stopRecorded,
  waitUntilGone,
  whyRunning,
} from "./processes.js";

export default async function globalTeardown(): Promise<void> {
  const dir = process.env[RUN_DIR_VARIABLE];
  if (dir === undefined || dir === "") return;
  const started = readRegistry(dir);
  const remaining = await waitUntilGone(started, 5_000);
  const plan = await stopRecorded(started, harnessStopRules(readRunner(dir)));
  const unrecorded = (await leftoverAcceptanceProcesses()).filter((entry) => !started.some((s) => s.pid === entry.pid));
  rmSync(dir, { recursive: true, force: true });
  console.log(`browser run: ${started.length} processes started, ${started.length - remaining.length} confirmed gone`);
  for (const entry of started) {
    const stopped = plan.stop.some((s) => s.pid === entry.pid && s.created === entry.created);
    const named = plan.named.find((n) => n.entry.pid === entry.pid && n.entry.created === entry.created);
    const state = stopped ? "STILL RUNNING (stopped by teardown)" : named !== undefined ? `NOT STOPPED: ${named.reason}` : "gone";
    console.log(`  ${entry.role}: ${entry.name} pid ${entry.pid} ${state}`);
  }
  for (const entry of unrecorded) {
    console.log(`  not in the registry: ${entry.name} pid ${entry.pid}, image ${entry.image || "unknown"}, started ${startedAt(entry)}; not stopped`);
  }
  const failing = [
    ...plan.stop.map((entry) => whyRunning(entry, plan)),
    ...plan.named.filter((n) => n.leftover).map((n) => whyRunning(n.entry, plan)),
    ...unrecorded.map((e) => `not in the registry: ${e.name} pid ${e.pid}, image ${e.image || "unknown"}, started ${startedAt(e)}`),
  ];
  if (failing.length > 0) {
    throw new Error(`browser run: processes recorded or left by the run were still running at teardown: ${failing.join("; ")}`);
  }
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The browser run's global teardown: lists every process the run recorded (servers, the proxy and the browsers, by
// PID), confirms each is gone, stops any that is not and fails the run naming it, and deletes the run's temporary
// directory with the certificate's private key in it. It never stops a recorded process that started before the
// run's runner, which the run cannot have started; such a process is named, not stopped. A process running one of
// this checkout's acceptance scripts that the registry does not list also fails the run, and is named, not stopped.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  RUN_DIR_VARIABLE,
  type StartedProcess,
  leftoverAcceptanceProcesses,
  readRegistry,
  startOrder,
  stopLeftovers,
  waitUntilGone,
} from "./processes.js";

export default async function globalTeardown(): Promise<void> {
  const dir = process.env[RUN_DIR_VARIABLE];
  if (dir === undefined || dir === "") return;
  const runnerFile = join(dir, "runner.json");
  const runner = existsSync(runnerFile) ? (JSON.parse(readFileSync(runnerFile, "utf8")) as StartedProcess) : null;
  const started = readRegistry(dir);
  const remaining = await waitUntilGone(started, 5_000);
  const unrecorded = (await leftoverAcceptanceProcesses()).filter((entry) => !started.some((s) => s.pid === entry.pid));
  const startedByRun = (entry: StartedProcess): boolean => runner !== null && startOrder(entry) >= startOrder(runner);
  const stopped = await stopLeftovers(remaining.filter(startedByRun));
  const notStopped = remaining.filter((entry) => !startedByRun(entry));
  rmSync(dir, { recursive: true, force: true });
  console.log(`browser run: ${started.length} processes started, ${started.length - remaining.length} confirmed gone`);
  for (const entry of started) {
    const left = remaining.some((r) => r.pid === entry.pid && r.created === entry.created);
    const state = !left ? "gone" : startedByRun(entry) ? "STILL RUNNING (stopped by teardown)" : "STILL RUNNING (started before this run; not stopped)";
    console.log(`  ${entry.role}: ${entry.name} pid ${entry.pid} ${state}`);
  }
  if (stopped.length > 0 || notStopped.length > 0 || unrecorded.length > 0) {
    const names = [...stopped, ...notStopped, ...unrecorded].map((e) => `${e.name} ${e.pid}`).join(", ");
    throw new Error(`browser run: processes recorded or left by the run were still running at teardown: ${names}`);
  }
}

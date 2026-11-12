// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The browser run's global setup. For each earlier run that ended without its teardown (its runner is gone), it stops
// the recorded processes still running that planStops allows (same PID and start time, started no earlier than that
// run's runner, the harness's Node binary or a Playwright browser), names the rest and refuses to start while any of
// them runs. It then deletes, and names, that run's temporary directory (a killed runner leaves the run certificate's
// private key there), leaving alone a directory whose runner is still running. It refuses to start while any process
// whose command line names this checkout's acceptance scripts is running, and never stops one on that ground.
// It clears the cookie probe's records, makes this run's temporary directory, stamps the run, and builds core with
// tsc -b, which rebuilds whatever changed since the last build, so the servers that import packages/core/dist run
// the current source.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REPO_ROOT,
  RUN_DIR_VARIABLE,
  type StartedProcess,
  harnessStopRules,
  leftoverAcceptanceProcesses,
  listProcesses,
  readRegistry,
  readRunner,
  startedAt,
  stillRunning,
  stopRecorded,
  waitUntilGone,
  whyRunning,
} from "./processes.js";

/** Where the cookie probe writes its records; cleared at the start of every run. */
export const COOKIE_PROBE_RECORD_DIR = join(REPO_ROOT, "temp", "acceptance", "cookie-probe");

// A run directory is mkdtemp's six characters after this prefix, holding processes.jsonl from its first moment.
const RUN_DIR_PREFIX = "evo-acceptance-";
const RUN_DIR_NAME = /^evo-acceptance-[A-Za-z0-9]{6}$/;
const RUNNER_FILE = "runner.json";

const STAMP = {
  startedAt: "EVO_ACCEPTANCE_RUN_STARTED_AT",
  commit: "EVO_ACCEPTANCE_RUN_COMMIT",
  playwright: "EVO_ACCEPTANCE_RUN_PLAYWRIGHT",
} as const;

/** When the run started, the commit it ran on, and the Playwright and Node versions, for each record. */
export function runStamp(): { runStartedAt: string; commit: string; playwrightVersion: string; nodeVersion: string } {
  return {
    runStartedAt: process.env[STAMP.startedAt] ?? "unknown",
    commit: process.env[STAMP.commit] ?? "unknown",
    playwrightVersion: process.env[STAMP.playwright] ?? "unknown",
    nodeVersion: process.version,
  };
}

function buildCore(): Promise<void> {
  const tsc = join(REPO_ROOT, "node_modules", "typescript", "bin", "tsc");
  return new Promise((resolvePromise, reject) => {
    execFile(process.execPath, [tsc, "-b", join("packages", "core")], { cwd: REPO_ROOT, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`building packages/core failed:\n${stdout}${stderr}`));
      else resolvePromise();
    });
  });
}

/**
 * Stops what planStops allows of the processes recorded by earlier runs whose runner is gone and deletes their
 * directories; throws naming any recorded process that runs on.
 */
async function clearEarlierRunDirs(): Promise<void> {
  const base = tmpdir();
  const dirs = readdirSync(base)
    .filter((name) => RUN_DIR_NAME.test(name))
    .map((name) => join(base, name))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "processes.jsonl")));
  for (const dir of dirs) {
    const runner = readRunner(dir);
    let recorded: StartedProcess[] | null;
    try {
      recorded = readRegistry(dir);
    } catch {
      recorded = null;
    }
    if (runner === null || recorded === null) {
      throw new Error(
        `the earlier browser run directory ${dir} has a ${runner === null ? "runner.json" : "process registry"} this harness cannot read, so nothing in it was stopped; check that none of its processes runs and remove the directory by hand`,
      );
    }
    if ((await stillRunning([runner])).length > 0) {
      console.log(`browser run: ${dir} belongs to a run still in progress (runner ${runner.name} ${runner.pid}); left alone`);
      continue;
    }
    const plan = await stopRecorded(recorded, harnessStopRules(runner));
    for (const entry of plan.stop) console.log(`browser run: stopped ${entry.role}: ${entry.name} pid ${entry.pid}, left by an earlier run (${dir})`);
    for (const named of plan.named) console.log(`browser run: ${named.entry.role}: ${named.reason} (${dir})`);
    const running = await waitUntilGone(recorded, 10_000);
    if (running.length > 0) {
      throw new Error(`a process an earlier browser run started is still running: ${running.map((e) => whyRunning(e, plan)).join("; ")} (run directory ${dir})`);
    }
    rmSync(dir, { recursive: true, force: true });
    console.log(`browser run: removed ${dir}, left by an earlier run that ended without its teardown`);
  }
}

export default async function globalSetup(): Promise<void> {
  await clearEarlierRunDirs();
  const leftovers = await leftoverAcceptanceProcesses();
  if (leftovers.length > 0) {
    const names = leftovers.map((e) => `${e.name} pid ${e.pid}, image ${e.image || "unknown"}, started ${startedAt(e)}`);
    throw new Error(`processes from an earlier browser run of this checkout are still running, not stopped: ${names.join("; ")}`);
  }
  console.log("browser run: no process from an earlier run of this checkout is running");
  rmSync(COOKIE_PROBE_RECORD_DIR, { recursive: true, force: true });

  // The runner goes in before the registry, so an earlier-run clean-up never finds this directory with a registry
  // and no runner.
  const self = (await listProcesses()).find((entry) => entry.pid === process.pid);
  if (self === undefined) throw new Error("the browser run could not find its own runner in the process table");
  const dir = mkdtempSync(join(tmpdir(), RUN_DIR_PREFIX));
  const runner: StartedProcess = { role: "runner", pid: self.pid, name: self.name, created: self.created, image: self.image, commandLine: self.commandLine };
  writeFileSync(join(dir, RUNNER_FILE), JSON.stringify(runner));
  writeFileSync(join(dir, "processes.jsonl"), "");
  process.env[RUN_DIR_VARIABLE] = dir;

  process.env[STAMP.startedAt] = new Date().toISOString();
  process.env[STAMP.commit] = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, windowsHide: true, encoding: "utf8" }).trim();
  const playwrightPackage = join(REPO_ROOT, "node_modules", "@playwright", "test", "package.json");
  process.env[STAMP.playwright] = (JSON.parse(readFileSync(playwrightPackage, "utf8")) as { version: string }).version;
  await buildCore();
}

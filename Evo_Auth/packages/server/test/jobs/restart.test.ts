// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0117 TST-0114
// TST-0114, the hard stop: a server process is killed in the middle of a clean-up job, with the job's row deleted and
// some of the user's rows deleted inside its open transaction. On the file opened again nothing of that transaction
// is there: the job is still pending and the user's rows are all present. Once the dead server's lease has expired a
// new runner takes it and runs the clean-up exactly once.
//
// The package is compiled from source into a scratch folder of the OS's temporary folder, so the test needs no earlier
// build of the server package. The child is started hidden, without a shell, with its arguments as a list.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMemoryClock } from "@evo-auth/core/testing";
import { context, freshPath, openAdapter } from "../storage/support.js";
import { countRows, jobCounts, runnerOver, signedInUser } from "./support.js";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const CHILD = fileURLToPath(new URL("hold-mid-job.mjs", import.meta.url));

let scratch: string | undefined;
let compiled: string;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), "evo-auth-server-build-"));
  compiled = join(scratch, "dist");
  const { default: getExePath } = (await import(pathToFileURL(join(REPO_ROOT, "node_modules/typescript/lib/getExePath.js")).href)) as { default: () => string };
  const build = spawnSync(getExePath(), ["-p", join(PACKAGE, "tsconfig.json"), "--outDir", compiled, "--tsBuildInfoFile", join(scratch, "server.tsbuildinfo")], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    input: "",
  });
  expect(`${build.stdout}${build.stderr}`).toBe("");
  expect(build.status).toBe(0);
}, 180_000);

afterAll(() => {
  if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
});

/** Starts the child on the file, waits until it is blocked inside the job, kills it and waits for it to end. */
async function killMidJob(path: string): Promise<void> {
  const child = spawn(process.execPath, [CHILD, compiled, join(PACKAGE, "package.json"), path], { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const ended = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`test: the child never reached the job (stderr: ${stderr})`)), 30_000);
      child.stdout.on("data", () => {
        if (stdout.includes("mid-job")) {
          clearTimeout(timer);
          resolve();
        }
      });
      void ended.then((code) => {
        clearTimeout(timer);
        reject(new Error(`test: the child ended with ${code} before reaching the job (stderr: ${stderr})`));
      });
    });
  } finally {
    child.kill("SIGKILL");
    await ended;
  }
}

describe("a server killed in the middle of a job", () => {
  it("leaves the job pending and its writes undone, and a new server runs it exactly once", { timeout: 60_000 }, async () => {
    const path = freshPath();
    const first = openAdapter({ now: () => Date.now() }, path);
    const storage = first.operations(context());
    const userId = await signedInUser(storage);
    const other = await signedInUser(storage);
    await storage.deleteUserStart(userId);
    expect(jobCounts(path)["cleanupBatch"]).toBe(1);
    await first.close();

    await killMidJob(path);

    // The killed transaction left nothing: the job and every row of the user are still there.
    expect(jobCounts(path)["cleanupBatch"]).toBe(1);
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(1);
    expect(countRows(path, "accounts", `"userId" = ?`, [userId])).toBe(1);
    expect(countRows(path, "runner_lease")).toBe(1);

    // The dead server's lease refuses a new runner until it expires.
    const clock = createMemoryClock(Date.now());
    const second = openAdapter(clock, path);
    const { runner, events } = runnerOver(second);
    await expect(runner.start()).rejects.toThrow(/runner_lease/);
    clock.advance(31_000);
    await runner.start();
    await runner.step();

    expect(jobCounts(path)["cleanupBatch"]).toBeUndefined();
    expect(countRows(path, "sessions", `"userId" = ?`, [userId])).toBe(0);
    expect(countRows(path, "accounts", `"userId" = ?`, [userId])).toBe(0);
    expect(countRows(path, "users", `"_id" = ?`, [userId])).toBe(1);
    expect(countRows(path, "sessions", `"userId" = ?`, [other])).toBe(1);
    // The sweeps the killed server ran before the clean-up each left one successor; none ran twice into two chains.
    expect(jobCounts(path)).toEqual({ sweepAuthEvents: 1, sweepRateLimits: 1, sweepSessions: 1 });
    expect(events).toEqual([]);
  });
});

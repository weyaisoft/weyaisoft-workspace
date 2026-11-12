// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The run's lifetime, in the test runner's main thread: start the backend and the fetch server, give the deployment its
// throwaway environment, push the fixture, and hand the cases what they need in memory. The teardown runs on success
// and on failure: it stops each registered process through its own handle, waits until the process table no longer
// lists it, fails the run naming anything the suite started that still runs, and deletes the run's folder. On an
// interrupt the registered processes are ended through their handles before the runner exits.

import type { TestProject } from "vitest/node";
import { Run, type RunState } from "./backend.js";
import { newRunEnvironment, secretValues, type RunEnvironment } from "./environment.js";

/** What the cases receive from the setup. */
export interface LocalBackendContext {
  readonly run: RunState;
  readonly fetchBase: string;
  readonly environment: RunEnvironment;
  /** True when the run was asked to rewrite recorded-facts.json. */
  readonly record: boolean;
}

declare module "vitest" {
  export interface ProvidedContext {
    localBackend: LocalBackendContext;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const run = new Run();
  let finished = false;

  // Ends every registered process through its handle and deletes the run's folder, which holds the backend's copy of
  // the throwaway environment. Synchronous, so it also runs on an exiting process.
  const onExit = (): void => {
    run.registry.killAllNow();
    try {
      run.removeFolder();
    } catch (error) {
      console.error(`the local-backend run's folder ${run.dir} could not be deleted: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const onSignal = (): void => process.exit(130);
  process.once("exit", onExit);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  async function teardown(): Promise<void> {
    if (finished) return;
    finished = true;
    const problems: string[] = [];
    for (const { role } of run.registry.registered()) {
      try {
        await run.registry.stop(role);
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    for (const left of await run.registry.leftovers()) problems.push(`still running: ${left}`);
    if (problems.length === 0) {
      try {
        run.removeFolder();
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (problems.length > 0) {
      // The runner reports a teardown error without always failing on it, so the exit code is set here too. The exit
      // handler stays, so a registered process that is still running is ended through its handle when the runner exits.
      process.exitCode = 1;
      throw new Error(`the local-backend run did not end cleanly:\n${problems.map((p) => run.scrub(p)).join("\n")}`);
    }
    process.off("exit", onExit);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  try {
    await run.startBackend();
    const fetchBase = await run.startFetchServer();
    const environment = await newRunEnvironment();
    for (const value of secretValues(environment)) run.keepSecret(value);
    for (const [name, value] of Object.entries(environment.variables)) await run.setEnv(name, value);
    await run.deploy();
    project.provide("localBackend", { run: run.state(), fetchBase, environment, record: process.env["EVO_LOCAL_BACKEND_RECORD"] === "1" });
  } catch (error) {
    try {
      await teardown();
    } catch (cleanup) {
      throw new Error(`${run.scrub(error instanceof Error ? error.message : String(error))}\n${cleanup instanceof Error ? cleanup.message : String(cleanup)}`);
    }
    throw error;
  }
  return teardown;
}

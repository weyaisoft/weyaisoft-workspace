// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The process registry's leftover check, on a process table supplied here: a process counts as left by a spawned
// child only if it started while that child held its PID. No process is started and none is read or stopped.

import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { ProcessRegistry, startTimeAt, type ProcessRow, type SpawnHandle } from "./harness/processes.js";
import { REPO_ROOT } from "./harness/backend.js";

const CHILD_PID = 42568;
const NODE = process.execPath;
const now = Date.now();
// Whole seconds apart, so the cases hold where start times are whole seconds.
const at = (offsetMs: number): string => startTimeAt(now + offsetMs);

/** A registry that has noted one spawned child, taken just before `spawnedAt`, with its handle to report the exit. */
function registryWithChild(spawnedAt: number): { registry: ProcessRegistry; exit(): void } {
  const registry = new ProcessRegistry(REPO_ROOT);
  const handle = Object.assign(new EventEmitter(), { pid: CHILD_PID });
  registry.noteSpawn(handle as unknown as SpawnHandle, at(spawnedAt));
  return { registry, exit: () => handle.emit("exit", 0, null) };
}

const row = (pid: number, ppid: number, created: string, image = NODE): ProcessRow => ({ pid, ppid, name: "node.exe", created, image });

describe("leftovers", () => {
  it("does not report a Node process started under the PID after the spawned child that held it exited", async () => {
    const { registry, exit } = registryWithChild(-20_000);
    exit();
    // The PID's new holder (another program's cmd.exe) and its Node child both started after the exit.
    const table = [row(CHILD_PID, 50612, at(5_000), "C:\\Windows\\System32\\cmd.exe"), row(38640, CHILD_PID, at(6_000))];
    expect(await registry.leftovers(table)).toEqual([]);
  });

  it("reports a process the spawned child started while it lives", async () => {
    const { registry } = registryWithChild(-20_000);
    const table = [row(CHILD_PID, process.pid, at(-19_000)), row(38640, CHILD_PID, at(-10_000))];
    const left = await registry.leftovers(table);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(/^left by a child of the suite: node\.exe pid 38640,/);
  });

  it("reports a process the spawned child started before it exited, after the exit", async () => {
    const { registry, exit } = registryWithChild(-20_000);
    const orphan = row(38640, CHILD_PID, at(-10_000));
    exit();
    expect(await registry.leftovers([orphan])).toHaveLength(1);
    // Still reported once another process holds the PID: the orphan is older than the new holder, not under it.
    const reused = [row(CHILD_PID, 50612, at(5_000), "C:\\Windows\\System32\\cmd.exe"), orphan, row(38641, CHILD_PID, at(6_000))];
    const left = await registry.leftovers(reused);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(/pid 38640,/);
  });

  it("reports the descendants of a reported process", async () => {
    const { registry, exit } = registryWithChild(-20_000);
    exit();
    const table = [row(38640, CHILD_PID, at(-10_000)), row(38700, 38640, at(-9_000), "C:\\Windows\\System32\\conhost.exe"), row(38800, 38700, at(-8_000), "C:\\x\\y.exe")];
    const left = await registry.leftovers(table);
    expect(left).toHaveLength(3);
    expect(left[1]).toMatch(/^descendant of pid 38640: node\.exe pid 38700,/);
    expect(left[2]).toMatch(/^descendant of pid 38700: node\.exe pid 38800,/);
  });
});

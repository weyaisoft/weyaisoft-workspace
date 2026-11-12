// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// The process listing the harness relies on, against the real operating system. Another program on the machine can run
// with a command line that holds a control character (or a character the shell's output code page cannot carry); the
// listing must still be read, with that command line intact, and the leftover check must still find a process whose
// command line names tests/acceptance. When the listing fails for any reason, startServer (and the stop of a server it
// started) ends the child it started before it throws, so a failed listing never leaves a server running. The child
// processes here are started by the test, hidden, and stopped by the test.

import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { REPO_ROOT, leftoverAcceptanceProcesses, listProcesses, overrideProcessListing, startServer, systemProcessTable } from "../setup/processes.js";

const HOLD = "setTimeout(() => {}, 120000)";
const READY = "console.log('planted server ready'); setTimeout(() => {}, 120000)";

function plant(code: string, ...extra: string[]): ChildProcess {
  return spawn(process.execPath, ["-e", code, ...extra], { stdio: "ignore", windowsHide: true, shell: false });
}

async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill();
  await exited;
}

const withMarker = async (marker: string): Promise<number> => (await listProcesses()).filter((entry) => entry.commandLine.includes(marker)).length;

test("the listing is read, command line intact, while a process holds a control character in its command line", async () => {
  const id = randomBytes(6).toString("hex");
  const odd = `odd-${id}-\u0019-\u0001-\u001f-’-é-漢-end`;
  const named = join(REPO_ROOT, "tests", "acceptance", `planted-${id}`);
  const child = plant(HOLD, odd, named);
  try {
    const pid = child.pid;
    expect(pid, "the planted process started").toBeDefined();
    const table = await listProcesses();
    const entry = table.find((row) => row.pid === pid);
    expect(entry, "the planted process is in the listing").toBeDefined();
    expect(entry?.commandLine).toContain(named);
    // Windows keeps the command line as typed; ps prints a control character as a placeholder, so only the text around it is compared there.
    if (process.platform === "win32") expect(entry?.commandLine).toContain(odd);
    else expect(entry?.commandLine).toContain(`odd-${id}-`);
    expect(table.length, "the whole table was read, not only the planted row").toBeGreaterThan(5);
    const left = await leftoverAcceptanceProcesses();
    expect(left.map((row) => row.pid), "the leftover check still matches a command line naming tests/acceptance").toContain(pid);
  } finally {
    await end(child);
  }
  expect(await withMarker(`planted-${id}`), "the planted process is gone").toBe(0);
});

test("when the listing fails, startServer stops the child it started before it throws", async () => {
  const marker = `planted-${randomBytes(6).toString("hex")}`;
  let sawChild = false;
  overrideProcessListing(async () => {
    sawChild = (await systemProcessTable()).some((row) => row.commandLine.includes(marker));
    throw new Error("the listing was made to fail");
  });
  try {
    await expect(
      startServer({ role: "planted server", command: process.execPath, args: ["-e", HOLD, marker], ready: { line: /never printed/ }, readyTimeoutMs: 20_000 }),
    ).rejects.toThrow("the listing was made to fail");
  } finally {
    overrideProcessListing(undefined);
  }
  expect(sawChild, "the child was running when the listing failed").toBe(true);
  expect(await withMarker(marker), "the child is gone when startServer has thrown").toBe(0);
});

test("when the listing fails while a server is stopped, the child it started is still stopped", async () => {
  const marker = `planted-${randomBytes(6).toString("hex")}`;
  const server = await startServer({ role: "planted server", command: process.execPath, args: ["-e", READY, marker], ready: { line: /planted server ready/ }, readyTimeoutMs: 20_000 });
  try {
    expect(await withMarker(marker), "the server is running").toBe(1);
    overrideProcessListing(() => Promise.reject(new Error("the listing was made to fail")));
    await expect(server.stop()).rejects.toThrow("the listing was made to fail");
  } finally {
    overrideProcessListing(undefined);
    server.kill();
  }
  expect(await withMarker(marker), "the child is gone after the stop failed").toBe(0);
});

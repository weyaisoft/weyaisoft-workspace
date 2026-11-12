// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// The harness's process tree, checked on a fixed process table: a process whose recorded parent PID now belongs to a
// newer process, because Windows keeps a parent PID after the parent exits and later reuses it, is not taken for that
// newer process's child, so the run never records, or stops, a process it did not start.

import { expect, test } from "@playwright/test";
import { type ProcessEntry, descendantsIn } from "../setup/processes.js";

// Start times in the form of the current platform: a FILETIME count on Windows, a date elsewhere.
const at = (minute: number): string =>
  process.platform === "win32" ? String(133_000_000_000_000_000 + minute * 600_000_000) : new Date(Date.UTC(2026, 10, 12, 1, minute)).toUTCString();
const proc = (pid: number, ppid: number, minute: number, name: string): ProcessEntry => ({ pid, ppid, name, created: at(minute), commandLine: "" });

test("a process whose parent PID was reused by a newer process is not its descendant", () => {
  const table = [
    proc(150, 200, 1, "pythonw.exe"), // started at minute 1 by the PID 200 of that time, which has since exited
    proc(151, 150, 2, "ssh.exe"),
    proc(200, 1, 30, "node.exe"), // the run's worker, which now holds PID 200
    proc(300, 200, 31, "chrome-headless-shell.exe"),
    proc(301, 300, 32, "chrome-headless-shell.exe"),
  ];
  expect(descendantsIn(table, 200).map((entry) => entry.pid)).toEqual([300, 301]);
});

test("a root that is not in the table has no descendants", () => {
  expect(descendantsIn([proc(300, 200, 31, "chrome-headless-shell.exe")], 200)).toEqual([]);
});

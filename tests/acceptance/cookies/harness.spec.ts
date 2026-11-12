// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// What the harness may stop, checked on fixed process tables. A process whose recorded parent PID now belongs to a
// newer process, because Windows keeps a parent PID after the parent exits and later reuses it, is not taken for that
// newer process's child. A recorded process is stopped only when it still has its recorded PID and start time, started
// no earlier than the run's runner, and runs the harness's Node binary or a Playwright browser; anything else is named
// with its PID, image and start time and left running.

import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type ProcessEntry, type StartedProcess, type StopRules, descendantsIn, planStops } from "../setup/processes.js";

// Start times in the form of the current platform: a FILETIME count on Windows, a date elsewhere.
const at = (minute: number): string =>
  process.platform === "win32" ? String(133_000_000_000_000_000 + minute * 600_000_000) : new Date(Date.UTC(2026, 10, 12, 1, minute)).toUTCString();
const ROOT = process.platform === "win32" ? "C:\\fixture" : "/fixture";
const NODE = join(ROOT, "node", process.platform === "win32" ? "node.exe" : "node");
const BROWSERS = join(ROOT, "ms-playwright");
const CHROME = join(BROWSERS, "chromium_headless_shell-1", "chrome-headless-shell.exe");
const PING = join(ROOT, "System32", "PING.EXE");
const SSH = join(ROOT, "OpenSSH", "ssh.exe");

const proc = (pid: number, ppid: number, minute: number, name: string, image = ""): ProcessEntry => ({
  pid,
  ppid,
  name,
  created: at(minute),
  commandLine: "",
  image,
});
const recorded = (entry: ProcessEntry, role: string): StartedProcess => ({
  role,
  pid: entry.pid,
  name: entry.name,
  created: entry.created,
  image: entry.image,
  commandLine: entry.commandLine,
});

const runner = proc(200, 1, 30, "node.exe", NODE);
const rules: StopRules = { runner: recorded(runner, "runner"), nodeImage: NODE, browserDir: BROWSERS };

test("a process whose parent PID was reused by a newer process is not its descendant", () => {
  const table = [
    proc(150, 200, 1, "pythonw.exe"), // started at minute 1 by the PID 200 of that time, which has since exited
    proc(151, 150, 2, "ssh.exe"),
    runner, // the run's runner, which now holds PID 200
    proc(300, 200, 31, "chrome-headless-shell.exe"),
    proc(301, 300, 32, "chrome-headless-shell.exe"),
  ];
  expect(descendantsIn(table, 200).map((entry) => entry.pid)).toEqual([300, 301]);
});

test("a root that is not in the table has no descendants", () => {
  expect(descendantsIn([proc(300, 200, 31, "chrome-headless-shell.exe")], 200)).toEqual([]);
});

test("the run's Node servers and Playwright browsers are stopped", () => {
  const server = proc(310, 200, 31, "node.exe", NODE);
  const browser = proc(311, 200, 32, "chrome-headless-shell.exe", CHROME);
  const plan = planStops([recorded(server, "probe server"), recorded(browser, "chromium browser")], [runner, server, browser], rules);
  expect(plan.stop.map((entry) => entry.pid)).toEqual([310, 311]);
  expect(plan.named).toEqual([]);
});

test("a foreign image recorded as a descendant is named and not stopped", () => {
  const foreign = proc(320, 311, 33, "PING.EXE", PING);
  const plan = planStops([recorded(foreign, "chromium browser")], [runner, foreign], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named).toHaveLength(1);
  expect(plan.named[0]?.leftover).toBe(true);
  expect(plan.named[0]?.reason).toContain("pid 320");
  expect(plan.named[0]?.reason).toContain(PING);
  expect(plan.named[0]?.reason).toContain("neither the harness's Node binary nor a Playwright browser");
});

test("a registry PID whose start time no longer matches is named and not stopped", () => {
  const server = proc(330, 200, 31, "node.exe", NODE);
  const reuser = proc(330, 1, 40, "node.exe", NODE); // the same PID, now held by a later process of the same image
  const plan = planStops([recorded(server, "probe server")], [runner, reuser], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named).toHaveLength(1);
  expect(plan.named[0]?.leftover).toBe(false);
  expect(plan.named[0]?.reason).toContain("its PID now belongs to another process");
});

test("a process recorded through a stale parent PID, older than the runner, is named and not stopped", () => {
  const older = proc(151, 150, 2, "ssh.exe", SSH);
  const plan = planStops([recorded(older, "chromium browser")], [runner, older], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named[0]?.leftover).toBe(true);
  expect(plan.named[0]?.reason).toContain("started before the run's runner");
});

test("an older Node or browser process is not stopped either, nor anything when the runner is unknown", () => {
  const olderNode = proc(152, 1, 3, "node.exe", NODE);
  const server = proc(310, 200, 31, "node.exe", NODE);
  expect(planStops([recorded(olderNode, "probe server")], [runner, olderNode], rules).stop).toEqual([]);
  expect(planStops([recorded(server, "probe server")], [runner, server], { ...rules, runner: null }).stop).toEqual([]);
});

test("an image only beside the browser directory, or unknown, is not taken for a browser", () => {
  const beside = proc(340, 200, 31, "chrome.exe", `${BROWSERS}-other${process.platform === "win32" ? "\\" : "/"}chrome.exe`);
  const unknown = proc(341, 200, 31, "chrome.exe", "");
  const plan = planStops([recorded(beside, "chromium browser"), recorded(unknown, "chromium browser")], [runner, beside, unknown], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => named.entry.pid)).toEqual([340, 341]);
});

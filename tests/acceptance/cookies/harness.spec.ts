// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// What the harness may stop, checked on fixed process tables. A process whose recorded parent PID now belongs to a
// newer process, because Windows keeps a parent PID after the parent exits and later reuses it, is not taken for that
// newer process's child. A walk starts only from a root whose PID and start time are the recorded ones, and a server's
// tree is not walked once it has exited, so the children of a process that took over its PID are never adopted. A
// recorded process is stopped only when it still has its recorded PID and start time, started no earlier than the
// run's runner, and runs the harness's Node binary or a Playwright browser; anything else is named with its PID, image
// and start time and left running.

import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  type ProcessEntry,
  type StartedProcess,
  type StopRules,
  descendantsIn,
  planStops,
  spawnedRoot,
  startTimeNow,
  startedNoEarlier,
  treeToRecord,
} from "../setup/processes.js";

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
  expect(descendantsIn(table, runner).map((entry) => entry.pid)).toEqual([300, 301]);
});

test("a root that is not in the table has no descendants", () => {
  expect(descendantsIn([proc(300, 200, 31, "chrome-headless-shell.exe")], runner)).toEqual([]);
});

test("a child that started in the same instant as its parent is its descendant", () => {
  const server = proc(400, 200, 31, "node.exe", NODE);
  const consoleHost = proc(401, 400, 31, "conhost.exe"); // a console host starts with its console program
  expect(descendantsIn([runner, server, consoleHost], server).map((entry) => entry.pid)).toEqual([401]);
});

test("a grandchild that started before its recorded parent is not adopted, even if it started after the root", () => {
  const server = proc(400, 200, 31, "node.exe", NODE);
  const child = proc(402, 400, 35, "node.exe", NODE);
  const older = proc(403, 402, 33, "node.exe", NODE); // its parent PID 402 belonged to another process at minute 33
  expect(descendantsIn([runner, server, child, older], server).map((entry) => entry.pid)).toEqual([402]);
});

test("a root whose PID now belongs to another process adopts nothing and plans nothing", () => {
  const recordedRoot = recorded(proc(5000, 200, 31, "node.exe", NODE), "probe server");
  const table = [runner, proc(5000, 1, 40, "node.exe", NODE), proc(5001, 5000, 41, "node.exe", NODE)];
  expect(descendantsIn(table, recordedRoot)).toEqual([]);
  expect(treeToRecord(table, recordedRoot, false)).toEqual([]);
  const plan = planStops([recordedRoot], table, rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => [named.entry.pid, named.leftover])).toEqual([[5000, false]]);
});

test("a foreign node.exe holding the server's PID, with a node.exe child, has neither stopped", () => {
  // A PID reused by another process with a child: the runner from minute 30; the server held PID 5000 from minute 31;
  // since minute 40 PID 5000 belongs to a node.exe the run did not start, with a node.exe child 5001 from minute 41.
  const table = [runner, proc(5000, 1, 40, "node.exe", NODE), proc(5001, 5000, 41, "node.exe", NODE)];
  const server = recorded(proc(5000, 200, 31, "node.exe", NODE), "probe server");
  for (const exited of [false, true]) {
    const tree = [server, ...treeToRecord(table, server, exited).map((entry) => recorded(entry, "probe server (child)"))];
    const plan = planStops(tree, table, rules);
    expect(plan.stop.map((entry) => entry.pid)).toEqual([]);
    expect(tree.map((entry) => entry.pid)).not.toContain(5001);
  }
});

test("a server that exits before it is ready, whose PID is then reused, has only its own gone processes planned", () => {
  const spawnedAfter = { created: at(31) };
  const atStart = [runner, proc(5000, 200, 31, "node.exe", NODE), proc(5002, 5000, 31, "conhost.exe", "C:\\Windows\\System32\\conhost.exe")];
  const own = spawnedRoot(atStart, 5000, spawnedAfter, NODE, false);
  expect(own?.pid).toBe(5000);
  const root = own === null ? null : recorded(own, "probe server");
  const atStartTree = treeToRecord(atStart, root, false).map((entry) => recorded(entry, "probe server (child)"));
  expect(atStartTree.map((entry) => entry.pid)).toEqual([5002]);
  // It exits; Windows gives PID 5000 to a node.exe the run did not start, which starts a child; then stop() runs.
  const atStop = [runner, proc(5000, 1, 40, "node.exe", NODE), proc(5001, 5000, 41, "node.exe", NODE)];
  const tree = [...(root === null ? [] : [root]), ...atStartTree, ...treeToRecord(atStop, root, true).map((entry) => recorded(entry, "probe server (child)"))];
  expect(tree.map((entry) => entry.pid)).toEqual([5000, 5002]);
  const plan = planStops(tree, atStop, rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => [named.entry.pid, named.leftover])).toEqual([[5000, false]]);
});

test("a server that exited before its start-up recording has no root, even when its PID went to a node.exe started after the spawn", () => {
  // The server exited at once and Windows gave PID 5000 to a node.exe of the harness's own image, started after the
  // moment just before the spawn, so only the exit tells it apart from the server.
  const spawnedAfter = { created: at(31) };
  const foreign = proc(5000, 1, 32, "node.exe", NODE);
  const table = [runner, foreign, proc(5001, 5000, 33, "node.exe", NODE)];
  expect(spawnedRoot(table, 5000, spawnedAfter, NODE, false)?.pid, "without the exit it would pass").toBe(5000);
  const own = spawnedRoot(table, 5000, spawnedAfter, NODE, true);
  expect(own).toBeNull();
  const root = own === null ? null : recorded(own, "probe server");
  const tree = [...(root === null ? [] : [root]), ...treeToRecord(table, root, true).map((entry) => recorded(entry, "probe server (child)"))];
  expect(tree).toEqual([]);
  expect(planStops(tree, table, rules).stop).toEqual([]);
});

test("a spawned process is taken as the root only with a start time after the spawn and the spawned image", () => {
  const spawnedAfter = { created: at(31) };
  expect(spawnedRoot([proc(5000, 200, 31, "node.exe", NODE)], 5000, spawnedAfter, NODE, false)?.pid).toBe(5000);
  expect(spawnedRoot([proc(5000, 200, 29, "node.exe", NODE)], 5000, spawnedAfter, NODE, false)).toBeNull();
  expect(spawnedRoot([proc(5000, 200, 31, "PING.EXE", PING)], 5000, spawnedAfter, NODE, false)).toBeNull();
  expect(spawnedRoot([proc(5000, 200, 31, "node.exe", "")], 5000, spawnedAfter, NODE, false)).toBeNull();
  expect(spawnedRoot([proc(5001, 200, 31, "node.exe", NODE)], 5000, spawnedAfter, NODE, false)).toBeNull();
});

test("start times compare exactly, and a missing or unreadable one is never no earlier", () => {
  if (process.platform === "win32") {
    // One 100 ns step apart: the same whole millisecond, still ordered.
    expect(startedNoEarlier({ created: "133000000000000001" }, { created: "133000000000000000" })).toBe(true);
    expect(startedNoEarlier({ created: "133000000000000000" }, { created: "133000000000000001" })).toBe(false);
  }
  expect(startedNoEarlier({ created: at(31) }, { created: at(31) })).toBe(true);
  expect(startedNoEarlier({ created: "" }, { created: at(31) })).toBe(false);
  expect(startedNoEarlier({ created: at(31) }, { created: "" })).toBe(false);
  expect(startedNoEarlier({ created: "" }, { created: "" })).toBe(false);
  expect(startedNoEarlier({ created: at(31) }, { created: "not a time" })).toBe(false);
  expect(startedNoEarlier({ created: "not a time" }, { created: at(31) })).toBe(false);
});

test("a parent-PID cycle among processes that started in the same instant ends the walk", () => {
  // Each process's recorded parent PID names the next, back to the root: possible only through PID reuse.
  const server = proc(420, 422, 31, "node.exe", NODE);
  const table = [runner, server, proc(421, 420, 31, "node.exe", NODE), proc(422, 421, 31, "node.exe", NODE)];
  expect(descendantsIn(table, server).map((entry) => entry.pid).sort()).toEqual([421, 422]);
});

test("the time just before a spawn is the current time in the platform's start-time form", () => {
  const before = Date.now();
  const now = startTimeNow();
  const ms = process.platform === "win32" ? Number(BigInt(now.created) / 10_000n) - 11_644_473_600_000 : Date.parse(now.created);
  expect(ms).toBeLessThanOrEqual(Date.now());
  expect(ms).toBeGreaterThanOrEqual(process.platform === "win32" ? before : before - 1_000);
});

test("a server's tree is walked only from its recorded root and only while it has not exited", () => {
  const server = proc(400, 200, 31, "node.exe", NODE);
  const table = [runner, server, proc(401, 400, 31, "conhost.exe")];
  expect(treeToRecord(table, recorded(server, "probe server"), false).map((entry) => entry.pid)).toEqual([401]);
  expect(treeToRecord(table, recorded(server, "probe server"), true)).toEqual([]);
  expect(treeToRecord(table, null, false)).toEqual([]);
});

test("a process with no start time, or a runner with an unreadable one, is named as a leftover and not stopped", () => {
  const timeless = proc(410, 200, 31, "node.exe", NODE);
  const noStart = { ...timeless, created: "" };
  const plan = planStops([recorded(noStart, "probe server")], [runner, noStart], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => [named.entry.pid, named.leftover])).toEqual([[410, true]]);
  const unreadableRunner = { ...rules, runner: { ...recorded(runner, "runner"), created: "not a time" } };
  const plan2 = planStops([recorded(timeless, "probe server")], [runner, timeless], unreadableRunner);
  expect(plan2.stop).toEqual([]);
  expect(plan2.named.map((named) => [named.entry.pid, named.leftover])).toEqual([[410, true]]);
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

test("the harness's Node binary and the browser directory match whatever the letter case on Windows", () => {
  test.skip(process.platform !== "win32", "Windows paths only");
  const server = proc(350, 200, 31, "node.exe", NODE.toUpperCase());
  const browser = proc(351, 200, 31, "chrome.exe", CHROME.toUpperCase());
  const lowerRules = { ...rules, nodeImage: NODE.toLowerCase(), browserDir: BROWSERS.toLowerCase() };
  const plan = planStops([recorded(server, "probe server"), recorded(browser, "chromium browser")], [runner, server, browser], lowerRules);
  expect(plan.stop.map((entry) => entry.pid)).toEqual([350, 351]);
});

test("the browser directory itself, or a path on another drive, is not taken for a browser", () => {
  const itself = proc(360, 200, 31, "ms-playwright", BROWSERS);
  const otherDrive = proc(361, 200, 31, "chrome.exe", process.platform === "win32" ? "D:\\chrome.exe" : "/elsewhere/chrome");
  const plan = planStops([recorded(itself, "chromium browser"), recorded(otherDrive, "chromium browser")], [runner, itself, otherDrive], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => named.entry.pid)).toEqual([360, 361]);
});

test("an unknown image is never allowed, even when the browser directory or the spawned command is the working directory", () => {
  // An empty path resolves to the working directory, so only the explicit check keeps an unknown image out.
  const unknown = proc(342, 200, 31, "chrome.exe", "");
  const plan = planStops([recorded(unknown, "chromium browser")], [runner, unknown], { ...rules, browserDir: join(process.cwd(), "..") });
  expect(plan.stop).toEqual([]);
  expect(spawnedRoot([proc(5000, 200, 31, "node.exe", "")], 5000, { created: at(31) }, process.cwd(), false)).toBeNull();
});

test("an image only beside the browser directory, or unknown, is not taken for a browser", () => {
  const beside = proc(340, 200, 31, "chrome.exe", `${BROWSERS}-other${process.platform === "win32" ? "\\" : "/"}chrome.exe`);
  const unknown = proc(341, 200, 31, "chrome.exe", "");
  const plan = planStops([recorded(beside, "chromium browser"), recorded(unknown, "chromium browser")], [runner, beside, unknown], rules);
  expect(plan.stop).toEqual([]);
  expect(plan.named.map((named) => named.entry.pid)).toEqual([340, 341]);
});

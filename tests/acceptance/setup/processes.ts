// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// Start, wait for and stop the servers a browser run needs, hidden, and keep a run-wide list of every process the
// run started (ARC-0025: every layer runs hidden). Each start appends its process to the run's registry with its
// creation time, image path and command line, so the global teardown can confirm by PID and creation time that each
// one is gone. Nothing is stopped on one inference: planStops stops a process only when it is in the registry with a
// matching PID and start time, started no earlier than the run's runner, and its image is the Node binary running the
// harness or lies under Playwright's browser directory. Anything else is named and left running. A process tree is
// walked only from a root whose PID and start time prove it is the process that was spawned, and a server's tree is
// never walked once the server has exited, because its PID may by then belong to another process.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

/** The environment variable that names the run's temporary directory, set by the global setup. */
export const RUN_DIR_VARIABLE = "EVO_ACCEPTANCE_RUN_DIR";

/** The repository root. */
export const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

/** One process in the operating system's process table. */
export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  /** The executable's file name. */
  readonly name: string;
  /** When the process started, as the platform reports it; with pid it identifies the process. */
  readonly created: string;
  /** The command line, or "" when the platform does not show it. */
  readonly commandLine: string;
  /** The executable's full path, or "" when the platform does not show it. */
  readonly image: string;
}

/** A process the run started, as the registry keeps it. The command line is kept for diagnosis only. */
export interface StartedProcess {
  readonly role: string;
  readonly pid: number;
  readonly name: string;
  readonly created: string;
  readonly image: string;
  readonly commandLine: string;
}

/** The run's temporary directory. Throws when the global setup has not run. */
export function runDir(): string {
  const dir = process.env[RUN_DIR_VARIABLE];
  if (dir === undefined || dir === "" || !existsSync(dir)) {
    throw new Error(`${RUN_DIR_VARIABLE} is not set to an existing directory: run the browser tests through playwright.config.ts`);
  }
  return dir;
}

function registryPath(dir: string = runDir()): string {
  return join(dir, "processes.jsonl");
}

function runHidden(file: string, args: readonly string[]): Promise<{ stdout: string; pid: number | undefined }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, [...args], { windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${file} failed: ${error.message}${stderr ? `
${stderr}` : ""}`));
      else resolve({ stdout, pid: child.pid });
    });
  });
}

// Windows: one CIM query; CreationDate as a FILETIME number so it compares exactly. The name, command line and image
// path of each process are any text at all (another program's command line can hold a control character that
// Windows PowerShell leaves raw in its JSON, or a character its output code page cannot carry), so each leaves the
// query as the Base64 of its UTF-8 bytes: the output is then plain ASCII whatever the machine is running.
const WINDOWS_QUERY =
  "$b = { param($s) if ($null -eq $s) { '' } else { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$s)) } }; " +
  "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ p = $_.ProcessId; pp = $_.ParentProcessId; " +
  "n = (& $b $_.Name); c = if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc().ToString() } else { '' }; " +
  "cl = (& $b $_.CommandLine); i = (& $b $_.ExecutablePath) } } | ConvertTo-Json -Compress -Depth 2";

const decoded = (value: unknown): string => (typeof value === "string" ? Buffer.from(value, "base64").toString("utf8") : "");

let listingOverride: (() => Promise<ProcessEntry[]>) | undefined;

/** For tests only: replaces the process listing (for example with one that fails); undefined restores it. */
export function overrideProcessListing(replacement: (() => Promise<ProcessEntry[]>) | undefined): void {
  listingOverride = replacement;
}

/** The process table, from one hidden query, without the query's own processes. */
export async function listProcesses(): Promise<ProcessEntry[]> {
  if (listingOverride !== undefined) return listingOverride();
  return systemProcessTable();
}

/** The operating system's process table, read by the real query (what listProcesses returns unless a test replaces it). */
export async function systemProcessTable(): Promise<ProcessEntry[]> {
  const { entries, queryPid } = await queryProcesses();
  return entries.filter((entry) => entry.pid !== queryPid && entry.ppid !== queryPid);
}

async function queryProcesses(): Promise<{ entries: ProcessEntry[]; queryPid: number | undefined }> {
  if (process.platform === "win32") {
    const { stdout: out, pid: queryPid } = await runHidden("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WINDOWS_QUERY]);
    const parsed: unknown = JSON.parse(out);
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as { p: number; pp: number; n: unknown; c: string; cl: unknown; i: unknown }[];
    return {
      entries: rows.map((row) => ({ pid: row.p, ppid: row.pp, name: decoded(row.n), created: row.c, commandLine: decoded(row.cl), image: decoded(row.i) })),
      queryPid,
    };
  }
  // POSIX: lstart is five fixed fields (weekday, month, day, time, year) before the command line.
  const { stdout: out, pid: queryPid } = await runHidden("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args="]);
  const entries: ProcessEntry[] = [];
  for (const line of out.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 8) continue;
    const commandLine = fields.slice(7).join(" ");
    entries.push({
      pid: Number(fields[0]),
      ppid: Number(fields[1]),
      name: (fields[7] ?? "").split("/").pop() ?? "",
      created: fields.slice(2, 7).join(" "),
      commandLine,
      // argv[0] counts as the image only when it is a full path; otherwise the image is unknown and never stopped.
      image: (fields[7] ?? "").startsWith("/") ? (fields[7] ?? "") : "",
    });
  }
  return { entries, queryPid };
}

/**
 * Processes running one of this checkout's acceptance scripts (their command line names tests/acceptance under this
 * repository), other than the current process.
 */
export async function leftoverAcceptanceProcesses(): Promise<ProcessEntry[]> {
  const base = join(REPO_ROOT, "tests", "acceptance");
  const markers = [base, base.replaceAll("\\", "/")].map((marker) => marker.toLowerCase());
  return (await listProcesses()).filter(
    (entry) => entry.pid !== process.pid && markers.some((marker) => entry.commandLine.toLowerCase().includes(marker)),
  );
}

/**
 * When a process started, in whole milliseconds, for messages: from the FILETIME count (100 ns steps, beyond
 * JavaScript's safe integers, so divided as a BigInt) on Windows, from the start date elsewhere. NaN when the platform
 * gave no start time. Start times are compared exactly with startedNoEarlier, not with this.
 */
export function startOrder(entry: { readonly created: string }): number {
  if (process.platform !== "win32") return Date.parse(entry.created);
  return /^\d+$/.test(entry.created) ? Number(BigInt(entry.created) / 10_000n) : Number.NaN;
}

/**
 * Whether a started no earlier than b, compared exactly: the FILETIME counts as BigInts on Windows, the dates
 * elsewhere. False when either start time is missing or unreadable.
 */
export function startedNoEarlier(a: { readonly created: string }, b: { readonly created: string }): boolean {
  if (process.platform === "win32") {
    return /^\d+$/.test(a.created) && /^\d+$/.test(b.created) && BigInt(a.created) >= BigInt(b.created);
  }
  const first = Date.parse(a.created);
  const second = Date.parse(b.created);
  return !Number.isNaN(first) && !Number.isNaN(second) && first >= second;
}

/**
 * The current time as a process start time of this platform, rounded down: a FILETIME count on Windows, a date to the
 * second elsewhere. A process spawned after this call has a start time no earlier than it. Elsewhere one more second is
 * taken off: ps works a start time out from the boot time in whole seconds, so the table can show a process as started
 * in the second before the one it was spawned in (seen on Ubuntu 24.04).
 */
export function startTimeNow(): { readonly created: string } {
  const ms = Date.now();
  // A FILETIME counts 100 ns steps from 1601-01-01, 11,644,473,600,000 ms before the Unix epoch.
  if (process.platform === "win32") return { created: String((BigInt(ms) + 11_644_473_600_000n) * 10_000n) };
  return { created: new Date((Math.floor(ms / 1000) - 1) * 1000).toUTCString() };
}

/**
 * Every process descended from root; root itself is not included. The walk starts only when the table's entry for the
 * root's PID has the root's start time: once a process exits, Windows can give its PID to an unrelated process, whose
 * children must not be taken for the root's. A process counts as a child only if it started no earlier than its
 * parent: Windows keeps a process's parent PID after the parent exits, and once that PID is reused an unrelated older
 * process would otherwise look like a child of the new holder.
 */
export function descendantsIn(table: readonly ProcessEntry[], root: { readonly pid: number; readonly created: string }): ProcessEntry[] {
  const rootEntry = table.find((entry) => entry.pid === root.pid && entry.created === root.created);
  if (rootEntry === undefined) return [];
  const found: ProcessEntry[] = [];
  const frontier: ProcessEntry[] = [rootEntry];
  const seen = new Set<number>([root.pid]);
  while (frontier.length > 0) {
    const parent = frontier.pop() as ProcessEntry;
    for (const entry of table) {
      if (entry.ppid === parent.pid && !seen.has(entry.pid) && startedNoEarlier(entry, parent)) {
        seen.add(entry.pid);
        found.push(entry);
        frontier.push(entry);
      }
    }
  }
  return found;
}

/** A registry or runner entry as written by this harness, or null when it is anything else. */
function asStarted(value: unknown): StartedProcess | null {
  if (typeof value !== "object" || value === null) return null;
  const entry = value as Record<string, unknown>;
  const ok =
    typeof entry["role"] === "string" &&
    Number.isSafeInteger(entry["pid"]) &&
    (entry["pid"] as number) > 0 &&
    typeof entry["name"] === "string" &&
    typeof entry["created"] === "string" &&
    typeof entry["image"] === "string" &&
    typeof entry["commandLine"] === "string";
  return ok ? (entry as unknown as StartedProcess) : null;
}

/** The processes the run's registry lists, in the order they were recorded, one entry per process. Throws on a malformed line. */
export function readRegistry(dir: string = runDir()): StartedProcess[] {
  const path = registryPath(dir);
  if (!existsSync(path)) return [];
  const seen = new Set<string>();
  const entries: StartedProcess[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }
    const entry = asStarted(parsed);
    if (entry === null) throw new Error(`the process registry ${path} has a line this harness did not write`);
    const key = `${entry.pid}@${entry.created}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }
  return entries;
}

/** Appends processes to the run's registry. */
export function recordStarted(role: string, entries: readonly ProcessEntry[]): StartedProcess[] {
  const started = entries.map((entry) => ({
    role,
    pid: entry.pid,
    name: entry.name,
    created: entry.created,
    image: entry.image,
    commandLine: entry.commandLine,
  }));
  if (started.length > 0) appendFileSync(registryPath(), started.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
  return started;
}

/** The recorded processes that are still running: same PID and same creation time. */
export async function stillRunning(started: readonly StartedProcess[]): Promise<StartedProcess[]> {
  if (started.length === 0) return [];
  const live = new Set((await listProcesses()).map((entry) => `${entry.pid}@${entry.created}`));
  return started.filter((entry) => live.has(`${entry.pid}@${entry.created}`));
}

/** Polls until none of the recorded processes runs, up to waitMs; returns the ones still running. */
export async function waitUntilGone(started: readonly StartedProcess[], waitMs: number): Promise<StartedProcess[]> {
  const deadline = Date.now() + waitMs;
  let remaining = await stillRunning(started);
  while (remaining.length > 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    remaining = await stillRunning(remaining);
  }
  return remaining;
}

/** The run's runner as runner.json in the run directory records it, or null when it is missing or malformed. */
export function readRunner(dir: string): StartedProcess | null {
  const path = join(dir, "runner.json");
  if (!existsSync(path)) return null;
  try {
    return asStarted(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

/** Where Playwright keeps its browsers: PLAYWRIGHT_BROWSERS_PATH, else the platform's default cache directory. */
export function playwrightBrowsersDir(): string {
  const configured = process.env["PLAYWRIGHT_BROWSERS_PATH"];
  if (configured !== undefined && configured !== "" && configured !== "0") return resolve(configured);
  if (process.platform === "win32") return join(process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData", "Local"), "ms-playwright");
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "ms-playwright");
  return join(homedir(), ".cache", "ms-playwright");
}

/** What may be stopped: processes started no earlier than the runner, running the given Node binary or a browser. */
export interface StopRules {
  readonly runner: StartedProcess | null;
  readonly nodeImage: string;
  readonly browserDir: string;
}

/** The rules for this harness: the Node binary running it and Playwright's browser directory. */
export function harnessStopRules(runner: StartedProcess | null): StopRules {
  return { runner, nodeImage: process.execPath, browserDir: playwrightBrowsersDir() };
}

/** A recorded process that will not be stopped, and why. leftover: it is still the recorded process, still running. */
export interface NamedProcess {
  readonly entry: StartedProcess;
  readonly reason: string;
  readonly leftover: boolean;
}

export interface StopPlan {
  readonly stop: readonly StartedProcess[];
  readonly named: readonly NamedProcess[];
}

const samePath = (a: string, b: string): boolean =>
  process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

// path.relative ignores letter case on Windows.
function under(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** When a process started, as an ISO time, for messages. */
export function startedAt(entry: { readonly created: string }): string {
  const ms = startOrder(entry);
  if (Number.isNaN(ms)) return "an unknown time";
  // A Windows start time counts from 1601-01-01, 11,644,473,600,000 ms before the Unix epoch.
  return new Date(process.platform === "win32" ? ms - 11_644_473_600_000 : ms).toISOString();
}

const describe = (entry: ProcessEntry | StartedProcess): string =>
  `${entry.name} pid ${entry.pid}, image ${entry.image === "" ? "unknown" : entry.image}, started ${startedAt(entry)}`;

/**
 * Decides, for each recorded process, whether it may be stopped. A process that is gone needs nothing. One whose PID
 * now belongs to a process with another start time is named and is not a leftover. A process still running with its
 * recorded PID and start time is stopped only when it started no earlier than the runner and its image, as the
 * process table shows it now, is the harness's Node binary or lies under Playwright's browser directory; otherwise it
 * is named as a leftover that must not be stopped.
 */
export function planStops(recorded: readonly StartedProcess[], table: readonly ProcessEntry[], rules: StopRules): StopPlan {
  const stop: StartedProcess[] = [];
  const named: NamedProcess[] = [];
  for (const entry of recorded) {
    const live = table.find((candidate) => candidate.pid === entry.pid);
    if (live === undefined) continue;
    if (live.created !== entry.created) {
      named.push({ entry, leftover: false, reason: `its PID now belongs to another process (${describe(live)}); not stopped` });
      continue;
    }
    if (rules.runner === null || !startedNoEarlier(live, rules.runner)) {
      named.push({ entry, leftover: true, reason: `${describe(live)}: started before the run's runner, or the runner is unknown; not stopped` });
      continue;
    }
    const allowed = live.image !== "" && (samePath(live.image, rules.nodeImage) || under(rules.browserDir, live.image));
    if (!allowed) {
      named.push({ entry, leftover: true, reason: `${describe(live)}: its image is neither the harness's Node binary nor a Playwright browser; not stopped` });
      continue;
    }
    stop.push(entry);
  }
  return { stop, named };
}

/** A still-running recorded process, named with the reason it was not stopped, if the plan gave one. */
export function whyRunning(entry: StartedProcess, plan: StopPlan): string {
  const named = plan.named.find((n) => n.entry.pid === entry.pid && n.entry.created === entry.created);
  return `${entry.role}: ${named === undefined ? `${entry.name} pid ${entry.pid}, stopped but still running` : named.reason}`;
}

/** Plans the stops against the live process table and stops what the plan allows. */
export async function stopRecorded(recorded: readonly StartedProcess[], rules: StopRules): Promise<StopPlan> {
  const plan = planStops(recorded, await listProcesses(), rules);
  for (const entry of plan.stop) {
    try {
      process.kill(entry.pid);
    } catch {
      // Already gone.
    }
  }
  return plan;
}

/**
 * The table's entry for a process just spawned, or null when the entry for that PID cannot be proven to be it: the
 * spawned process must not have exited (its PID may already belong to another process started after the spawn, of the
 * same image), its start time must be no earlier than the moment just before the spawn, and its image the command that
 * was spawned.
 */
export function spawnedRoot(
  table: readonly ProcessEntry[],
  pid: number,
  spawnedAfter: { readonly created: string },
  command: string,
  exited: boolean,
): ProcessEntry | null {
  if (exited) return null;
  const entry = table.find((candidate) => candidate.pid === pid);
  if (entry === undefined || !startedNoEarlier(entry, spawnedAfter)) return null;
  return entry.image !== "" && samePath(entry.image, command) ? entry : null;
}

/**
 * What a server's stop plans beyond what was recorded while it ran: the root's current descendants, walked only from
 * the root as recorded at start-up and only while the server has not exited.
 */
export function treeToRecord(table: readonly ProcessEntry[], root: StartedProcess | null, exited: boolean): ProcessEntry[] {
  return root === null || exited ? [] : descendantsIn(table, root);
}

/** How a started server says it is ready. */
export type Readiness =
  /** A line of its standard output matches; the line is handed back. */
  | { readonly line: RegExp }
  /** An HTTP GET of the URL gets any response. */
  | { readonly url: string };

export interface StartOptions {
  /** A short name for messages and the registry. */
  readonly role: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly ready: Readiness;
  /** How long to wait for readiness before stopping it and failing. */
  readonly readyTimeoutMs?: number;
}

export interface ManagedServer {
  readonly role: string;
  readonly pid: number;
  /** The output line that matched, when readiness was a line. */
  readonly readyLine: string;
  /** Everything it has written to standard output and standard error so far. */
  output(): string;
  /**
   * Stops it and every process descended from it: closes its standard input (a server that exits when its input
   * ends stops cleanly), waits, then ends the remaining tree. Resolves when every process of the tree is gone; rejects
   * naming any that is not.
   */
  stop(): Promise<void>;
  /** Ends the server through its own process handle, never by PID; does nothing once it has exited. */
  kill(): void;
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2_000) });
    await response.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

/** Starts a server hidden (no console window, no shell), records it, and waits until it is ready. */
export async function startServer(options: StartOptions): Promise<ManagedServer> {
  const readyTimeoutMs = options.readyTimeoutMs ?? 30_000;
  const spawnedAfter = startTimeNow();
  const child: ChildProcess = spawn(options.command, [...options.args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
  });
  if (child.pid === undefined) {
    const error = await new Promise<Error>((resolve) => child.once("error", resolve));
    throw new Error(`${options.role} did not start: ${error.message}`);
  }
  const pid = child.pid;
  let output = "";
  let exited = false;
  const exit = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  void exit.then(() => {
    exited = true;
  });
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => (output += chunk));

  // The process and what it has already started (on Windows, the hidden console host of a console program), only once
  // the table's entry for its PID is proven to be the process just spawned and while it has not exited.
  // The child is already running. If the table cannot be read, it is stopped through its own handle (nothing else of it
  // can be proven without the table) before the error is thrown, so a failed listing never leaves a server behind.
  const stopOwnChild = async (): Promise<void> => {
    child.stdin?.end();
    if (!exited) child.kill();
    await Promise.race([exit, new Promise<void>((r) => setTimeout(r, 10_000))]);
  };
  let table: ProcessEntry[];
  try {
    table = await listProcesses();
  } catch (error) {
    await stopOwnChild();
    throw error;
  }
  const own = spawnedRoot(table, pid, spawnedAfter, options.command, exited);
  const [root = null] = own === null ? [] : recordStarted(options.role, [own]);
  const recorded = [...(root === null ? [] : [root]), ...recordStarted(`${options.role} (child)`, treeToRecord(table, root, exited))];

  async function stopTree(): Promise<void> {
    let later: ProcessEntry[];
    try {
      later = await listProcesses();
    } catch (error) {
      await stopOwnChild();
      throw error;
    }
    const tree = [...recorded, ...recordStarted(`${options.role} (child)`, treeToRecord(later, root, exited))];
    child.stdin?.end();
    const gracefulExit = await Promise.race([exit.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 5_000))]);
    // The process this call spawned is stopped through its own handle; the rest of the tree only as planStops allows.
    if (!gracefulExit) child.kill();
    await exit;
    const plan = await stopRecorded(tree, harnessStopRules(readRunner(runDir())));
    const remaining = await waitUntilGone(tree, 10_000);
    if (remaining.length > 0) {
      throw new Error(`${options.role}: processes still running after stop: ${remaining.map((e) => whyRunning(e, plan)).join("; ")}`);
    }
  }

  const readyLine = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${options.role} was not ready after ${readyTimeoutMs} ms`)), readyTimeoutMs);
    let buffered = "";
    child.stdout?.on("data", (chunk: string) => {
      output += chunk;
      if (!("line" in options.ready)) return;
      buffered += chunk;
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        if (options.ready.line.test(line)) {
          clearTimeout(timer);
          resolve(line.trim());
          return;
        }
      }
    });
    void exit.then(() => {
      clearTimeout(timer);
      reject(new Error(`${options.role} exited before it was ready:\n${output}`));
    });
    if ("url" in options.ready) {
      const url = options.ready.url;
      void (async () => {
        while (!exited) {
          if (await answers(url)) {
            clearTimeout(timer);
            resolve("");
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      })();
    }
  }).catch(async (error: unknown) => {
    await stopTree().catch(() => undefined);
    throw error;
  });

  return {
    role: options.role,
    pid,
    readyLine,
    output: () => output,
    stop: stopTree,
    kill: () => {
      if (!exited) child.kill();
    },
  };
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The processes this suite starts, and nothing else. Each long-lived process (the backend, the fetch server) is
// recorded at spawn by PID, exact start time and image path, read from the process table once the spawned process is
// proven to be the entry for its PID; it is stopped only through its own child handle and only while all three still
// match. Every child the suite spawns, short-lived ones included, is noted with the start-time floor taken just before
// the spawn and, once it exits, a start-time ceiling taken when its handle reports the exit, so the final check can find
// what such a child left behind (for example the bundler a CLI run starts) and nothing a later holder of its PID started.
// No command line is ever read: the backend's carries its instance secret.

import { execFile, type ChildProcess } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

/** One row of the process table: no command line. */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly name: string;
  /** The start time as the platform reports it: a FILETIME count on Windows, a date elsewhere. */
  readonly created: string;
  /** The executable's full path, or "" when the platform does not show it. */
  readonly image: string;
}

/** A long-lived process the suite started, as recorded at spawn. */
export interface Registered {
  readonly role: string;
  readonly pid: number;
  readonly created: string;
  readonly image: string;
}

const WINDOWS_QUERY =
  "Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ p = $_.ProcessId; pp = $_.ParentProcessId; n = $_.Name; " +
  "c = if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc().ToString() } else { '' }; i = $_.ExecutablePath } } | ConvertTo-Json -Compress -Depth 2";

function runHidden(file: string, args: readonly string[]): Promise<{ stdout: string; pid: number | undefined }> {
  return new Promise((done, fail) => {
    const child = execFile(file, [...args], { windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout) => {
      if (error) fail(new Error(`${file} failed with ${String(error.code ?? "an error")}`));
      else done({ stdout, pid: child.pid });
    });
    child.stdin?.end();
  });
}

/** The process table, without the query's own process. */
export async function processTable(): Promise<ProcessRow[]> {
  if (process.platform === "win32") {
    const { stdout, pid } = await runHidden("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_QUERY]);
    const parsed: unknown = JSON.parse(stdout);
    const rows = (Array.isArray(parsed) ? parsed : [parsed]) as { p: number; pp: number; n: string | null; c: string; i: string | null }[];
    return rows
      .filter((row) => row.p !== pid && row.pp !== pid)
      .map((row) => ({ pid: row.p, ppid: row.pp, name: row.n ?? "", created: row.c, image: row.i ?? "" }));
  }
  // POSIX: lstart is five fields before the short name; the image comes from /proc where there is one.
  const { stdout, pid } = await runHidden("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "comm="]);
  const rows: ProcessRow[] = [];
  for (const line of stdout.split("\n")) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 8) continue;
    const rowPid = Number(fields[0]);
    if (rowPid === pid) continue;
    let image = "";
    try {
      if (existsSync(`/proc/${rowPid}/exe`)) image = readlinkSync(`/proc/${rowPid}/exe`);
    } catch {
      image = "";
    }
    rows.push({ pid: rowPid, ppid: Number(fields[1]), name: fields.slice(7).join(" "), created: fields.slice(2, 7).join(" "), image });
  }
  return rows;
}

/**
 * A time read from Date.now() as a process start time of this platform: rounded down by default, or, with `ceiling`,
 * rounded up past the rest of that millisecond (Date.now() drops it) and then to the platform's unit.
 */
export function startTimeAt(ms: number, ceiling = false): string {
  const at = ceiling ? ms + 1 : ms;
  // A FILETIME counts 100 ns steps from 1601-01-01, 11,644,473,600,000 ms before the Unix epoch.
  if (process.platform === "win32") return String((BigInt(at) + 11_644_473_600_000n) * 10_000n);
  return new Date((ceiling ? Math.ceil(at / 1000) : Math.floor(at / 1000)) * 1000).toUTCString();
}

/**
 * The current time as a process start time of this platform, rounded down, for the time just before a spawn. Outside
 * Windows one more second is taken off: ps works a start time out from the boot time in whole seconds, so the table can
 * show a process as started in the second before the one it was spawned in (seen on Ubuntu 24.04).
 */
export function startTimeNow(): string {
  return startTimeAt(process.platform === "win32" ? Date.now() : Date.now() - 1000);
}

/** Whether start time a is no earlier than b, compared exactly; false when either is unreadable. */
export function startedNoEarlier(a: string, b: string): boolean {
  if (process.platform === "win32") return /^\d+$/.test(a) && /^\d+$/.test(b) && BigInt(a) >= BigInt(b);
  const first = Date.parse(a);
  const second = Date.parse(b);
  return !Number.isNaN(first) && !Number.isNaN(second) && first >= second;
}

/** A start time as an ISO date, for messages. */
export function startedAt(created: string): string {
  if (process.platform !== "win32") return new Date(Date.parse(created)).toISOString();
  if (!/^\d+$/.test(created)) return "an unknown time";
  return new Date(Number(BigInt(created) / 10_000n) - 11_644_473_600_000).toISOString();
}

export function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);
}

export function isUnder(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const describeRow = (row: { readonly pid: number; readonly created: string; readonly image: string }): string =>
  `pid ${row.pid}, started ${startedAt(row.created)}, image ${row.image === "" ? "unknown" : row.image}`;

interface Spawned {
  readonly pid: number;
  /** A start time no later than the child's own. */
  readonly after: string;
  /** Once its handle has reported the exit: a start time no earlier than the exit, and earlier than any reuse of its PID. */
  exitedBy?: string;
}

/** What noteSpawn needs of a spawned child: its PID and its exit event. */
export type SpawnHandle = Pick<ChildProcess, "pid" | "once">;

interface Live extends Registered {
  readonly child: ChildProcess;
  readonly exited: Promise<void>;
}

/** The suite's own processes: what it registered and every child it spawned. */
export class ProcessRegistry {
  readonly #live = new Map<string, Live>();
  readonly #stopped: Registered[] = [];
  readonly #spawned: Spawned[] = [];
  readonly #ownedRoot: string;

  /** `ownedRoot`: the folder under which an image of a leftover child counts as the suite's (the repository). */
  constructor(ownedRoot: string) {
    this.#ownedRoot = ownedRoot;
  }

  /**
   * Notes a child just spawned, short-lived or not; `after` was taken just before the spawn. When its handle reports
   * the exit, the time is noted, rounded up: a process the child started began before then. Node closes the child's
   * process handle only after the exit event has run its listeners, and Windows reuses no PID while a handle to its
   * process is open, so a later holder of the PID started after the noted time. The rounding up adds under 1 ms; a
   * reused PID's holder would have to be created and then start its own child inside it, and process creation takes far
   * longer (in the case that prompted this, 30 ms between the two). Elsewhere start times are whole seconds, so a reuse within the second of the exit is not told apart.
   */
  noteSpawn(child: SpawnHandle, after: string): void {
    const pid = child.pid;
    if (pid === undefined) return;
    const spawned: Spawned = { pid, after };
    this.#spawned.push(spawned);
    child.once("exit", () => {
      spawned.exitedBy = startTimeAt(Date.now(), true);
    });
  }

  /**
   * Records a long-lived child: the table's entry for its PID must have started no earlier than `after` and run
   * `image`, and the child must not have exited. Otherwise the child is ended through its handle and this throws.
   */
  async register(role: string, child: ChildProcess, image: string, after: string, exited: Promise<void>): Promise<Registered> {
    const pid = child.pid;
    let gone = false;
    void exited.then(() => {
      gone = true;
    });
    const row = pid === undefined ? undefined : (await processTable()).find((entry) => entry.pid === pid);
    if (pid === undefined || gone || row === undefined || !startedNoEarlier(row.created, after) || !samePath(row.image, image)) {
      if (!gone) child.kill();
      throw new Error(`${role}: the process just started could not be proven to be the entry for its PID (image ${image})`);
    }
    const entry: Live = { role, pid, created: row.created, image: row.image, child, exited };
    this.#live.set(role, entry);
    return { role, pid, created: row.created, image: row.image };
  }

  /** The recorded long-lived processes, still registered. */
  registered(): Registered[] {
    return [...this.#live.values()].map(({ role, pid, created, image }) => ({ role, pid, created, image }));
  }

  /** Every long-lived process recorded during the run, stopped or not. */
  everRegistered(): Registered[] {
    return [...this.#stopped, ...this.registered()];
  }

  /**
   * Stops one registered process through its own handle, only while its PID, start time and image still match the
   * process table, then waits until the table no longer lists it. Throws naming it if it remains.
   */
  async stop(role: string, waitMs = 20_000): Promise<void> {
    const entry = this.#live.get(role);
    if (entry === undefined) return;
    const row = (await processTable()).find((candidate) => candidate.pid === entry.pid);
    if (row !== undefined && row.created === entry.created && samePath(row.image, entry.image)) entry.child.kill();
    await Promise.race([entry.exited, new Promise((done) => setTimeout(done, waitMs))]);
    const deadline = Date.now() + waitMs;
    for (;;) {
      const still = (await processTable()).some((candidate) => candidate.pid === entry.pid && candidate.created === entry.created);
      if (!still) break;
      if (Date.now() > deadline) throw new Error(`${role} is still running after it was stopped: ${describeRow(entry)}`);
      await new Promise((done) => setTimeout(done, 250));
    }
    this.#live.delete(role);
    this.#stopped.push({ role: entry.role, pid: entry.pid, created: entry.created, image: entry.image });
  }

  /**
   * Ends every registered process through its handle and waits, blocking, up to `waitMs` until each has exited, so its
   * files can be deleted next: for an interrupt or an exiting process, where nothing asynchronous runs any more.
   */
  killAllNow(waitMs = 10_000): void {
    const live = [...this.#live.values()].filter((entry) => entry.child.exitCode === null && entry.child.signalCode === null);
    for (const entry of live) entry.child.kill();
    const pause = new Int32Array(new SharedArrayBuffer(4));
    const deadline = Date.now() + waitMs;
    for (const entry of live) {
      while (Date.now() < deadline) {
        try {
          // Signal 0 only asks whether the PID exists; the exiting process has just been ended through its handle.
          process.kill(entry.pid, 0);
        } catch {
          break;
        }
        Atomics.wait(pause, 0, 0, 100);
      }
    }
  }

  /**
   * Whether `row` was started by a child the suite spawned: a spawned child had its parent PID, and the row started
   * while that child held it, no earlier than the spawn and, once the child has exited, no later than the exit. A later
   * holder of that PID started after the exit, and so did everything under it, so none of it is the suite's (the same
   * idea as the acceptance harness's descendantsIn, which walks only from a root proven to hold its PID). An orphan the
   * child started keeps its parent PID and its start time, so it is still the suite's whoever holds that PID now.
   */
  #startedBySpawned(row: ProcessRow): boolean {
    return this.#spawned.some(
      (spawned) =>
        spawned.pid === row.ppid &&
        startedNoEarlier(row.created, spawned.after) &&
        (spawned.exitedBy === undefined || startedNoEarlier(spawned.exitedBy, row.created)),
    );
  }

  /**
   * What the suite started that still runs: each registered process still matching its record, each process started
   * by a child the suite spawned while that child lived (see #startedBySpawned) that runs an image under the
   * repository or the Node binary, and every descendant of those. Nothing is stopped here. `table` is the process table
   * to read, for tests; by default the live one.
   */
  async leftovers(table?: readonly ProcessRow[]): Promise<string[]> {
    table ??= await processTable();
    const found = new Map<number, string>();
    for (const entry of this.#live.values()) {
      if (table.some((row) => row.pid === entry.pid && row.created === entry.created)) found.set(entry.pid, `${entry.role}: ${describeRow(entry)}`);
    }
    const frontier: ProcessRow[] = [];
    for (const row of table) {
      const owned = row.image !== "" && (isUnder(this.#ownedRoot, row.image) || samePath(row.image, process.execPath));
      if (owned && !found.has(row.pid) && this.#startedBySpawned(row)) {
        found.set(row.pid, `left by a child of the suite: ${row.name} ${describeRow(row)}`);
        frontier.push(row);
      }
    }
    while (frontier.length > 0) {
      const parent = frontier.pop() as ProcessRow;
      for (const row of table) {
        if (row.ppid === parent.pid && startedNoEarlier(row.created, parent.created) && !found.has(row.pid)) {
          found.set(row.pid, `descendant of pid ${parent.pid}: ${row.name} ${describeRow(row)}`);
          frontier.push(row);
        }
      }
    }
    return [...found.values()];
  }
}

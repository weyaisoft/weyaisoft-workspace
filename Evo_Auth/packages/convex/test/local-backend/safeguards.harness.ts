// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The local-backend harness's own safeguards, checked with no backend and no network: the binary resolver refuses any
// bytes but the pinned ones, the fetch script refuses a wrong archive or executable (through its injected fetch), the
// bind check refuses a server that listens beyond the loopback address, and every error leaving the setup, the teardown
// and a failed spawn is scrubbed of the run's throwaway values.
//
// The bind check's failing case runs a tiny server on a non-loopback address of this machine, on a port this case
// picked, for the length of that one assertion; it is closed straight after.

import { afterAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import type { TestProject } from "vitest/node";
import { installBackend } from "./fetch-backend.mjs";
import { BINARY_REFUSED, REPO_ROOT, Run, ScrubbedTail, randomHex, verifyExecutable } from "./harness/backend.js";
import { checkLoopbackOnly, nonLoopbackAddresses, type InterfaceTable } from "./harness/bind-check.js";
import { setupRun, type LocalBackendContext } from "./harness/global-setup.js";
import { retryWhile, writesUntilAccepted, type Outcome } from "./harness/retry.js";

const SCRATCH = join(REPO_ROOT, "temp", "local-backend", `harness-${randomHex(6)}`);
mkdirSync(SCRATCH, { recursive: true });
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A zip archive of stored (uncompressed) entries, built here so the fetch script can be fed known bytes. */
function zip(entries: readonly { readonly name: string; readonly data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const EXECUTABLE = "convex-local-backend.exe";
const PAYLOAD = Buffer.from("the pinned executable's bytes, for this test only");

/** A release table with one row for `archive`, pinning PAYLOAD as the executable unless told otherwise. */
function table(archive: Buffer, overrides: { sha256?: string; executableSha256?: string } = {}) {
  return {
    version: "test-release",
    downloadBase: "https://example.invalid/releases",
    platforms: {
      "test-platform": {
        asset: "backend.zip",
        sha256: overrides.sha256 ?? sha256(archive),
        executable: EXECUTABLE,
        executableSha256: overrides.executableSha256 ?? sha256(PAYLOAD),
      },
    },
  };
}

/** A fetch that serves `archive` and records each call, so the test needs no network. */
function servedBy(archive: Buffer): { fetchFn: typeof fetch; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const fetchFn = async (...args: unknown[]): Promise<Response> => {
    calls.push(args);
    return new Response(new Uint8Array(archive), { status: 200 });
  };
  return { calls, fetchFn: fetchFn as typeof fetch };
}

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));
}

describe("the backend binary resolver", () => {
  const file = join(SCRATCH, "resolver", EXECUTABLE);
  mkdirSync(join(SCRATCH, "resolver"), { recursive: true });

  it("accepts exactly the pinned bytes", () => {
    writeFileSync(file, PAYLOAD);
    expect(verifyExecutable(file, sha256(PAYLOAD))).toBe(file);
  });

  it("refuses a file one byte different, a truncated file and a missing file, naming the fetch command and no path", () => {
    const changed = Buffer.from(PAYLOAD);
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1;
    const cases: [string, () => void][] = [
      ["one byte different", () => writeFileSync(file, changed)],
      ["truncated", () => writeFileSync(file, PAYLOAD.subarray(0, PAYLOAD.length - 1))],
      ["missing", () => rmSync(file, { force: true })],
    ];
    for (const [what, prepare] of cases) {
      prepare();
      let message = "accepted";
      try {
        verifyExecutable(file, sha256(PAYLOAD));
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message, what).toBe(BINARY_REFUSED);
      expect(message, what).toContain("pnpm local-backend:fetch");
      expect(message.includes(SCRATCH), `${what}: names no path`).toBe(false);
    }
  });
});

describe("the fetch script, through its injected fetch", () => {
  const install = async (archive: Buffer, rows: ReturnType<typeof table>, binRoot: string): Promise<string> => {
    const { fetchFn, calls } = servedBy(archive);
    try {
      return await installBackend({ table: rows, platform: "test-platform", fetchFn, binRoot });
    } finally {
      expect(calls, "one request, for the pinned asset's URL and nothing else").toEqual([["https://example.invalid/releases/test-release/backend.zip"]]);
    }
  };
  const refusal = async (run: () => Promise<unknown>): Promise<string> => {
    try {
      await run();
      return "installed";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };

  it("installs an archive whose hash and executable's hash both match the row", async () => {
    const archive = zip([{ name: "README.md", data: Buffer.from("other") }, { name: EXECUTABLE, data: PAYLOAD }]);
    const binRoot = join(SCRATCH, "fetch-good");
    const target = await install(archive, table(archive), binRoot);
    expect(sha256(readFileSync(target))).toBe(sha256(PAYLOAD));
    expect(filesUnder(binRoot)).toEqual([join("test-release", "test-platform", EXECUTABLE)]);
  });

  it("refuses an archive whose hash is not the row's, installing nothing", async () => {
    const archive = zip([{ name: EXECUTABLE, data: PAYLOAD }]);
    const binRoot = join(SCRATCH, "fetch-archive-hash");
    expect(await refusal(() => install(archive, table(archive, { sha256: "0".repeat(64) }), binRoot))).toMatch(/has SHA-256 [0-9a-f]{64}, not the pinned 0{64}; nothing was installed/);
    expect(filesUnder(binRoot)).toEqual([]);
  });

  it("refuses an executable whose hash is not the row's, installing nothing", async () => {
    const archive = zip([{ name: EXECUTABLE, data: PAYLOAD }]);
    const binRoot = join(SCRATCH, "fetch-executable-hash");
    expect(await refusal(() => install(archive, table(archive, { executableSha256: "f".repeat(64) }), binRoot))).toMatch(
      new RegExp(`${EXECUTABLE.replace(".", "\\.")} in backend\\.zip has SHA-256 [0-9a-f]{64}, not the pinned f{64}; nothing was installed`),
    );
    expect(filesUnder(binRoot)).toEqual([]);
  });

  it("removes the partial file when putting the executable in place fails", async () => {
    const archive = zip([{ name: EXECUTABLE, data: PAYLOAD }]);
    const binRoot = join(SCRATCH, "fetch-replace-fails");
    // A folder holding a file stands where the executable goes, so removing the old target fails after the partial file
    // is written; the removal and the rename share one catch, which is what this checks.
    const target = join(binRoot, "test-release", "test-platform", EXECUTABLE);
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "keep"), "x");
    expect(await refusal(() => install(archive, table(archive), binRoot))).not.toBe("installed");
    expect(filesUnder(binRoot), "only the folder's own file is left; no partial file").toEqual([join("test-release", "test-platform", EXECUTABLE, "keep")]);
  });

  it("refuses an archive whose entry has another name or a path that climbs out, writing nothing anywhere", async () => {
    for (const name of ["convex-local-backend-other.exe", `../${EXECUTABLE}`, `bin/../../${EXECUTABLE}`]) {
      const archive = zip([{ name, data: PAYLOAD }]);
      const binRoot = join(SCRATCH, "fetch-entry", "bin");
      expect(await refusal(() => install(archive, table(archive), binRoot)), name).toBe(`backend.zip holds no entry named ${EXECUTABLE}; nothing was installed`);
      expect(filesUnder(join(SCRATCH, "fetch-entry")), name).toEqual([]);
    }
  });
});

/** Listens on host:port (0 picks one) and returns the server and its port. */
function listen(host: string, port: number): Promise<{ server: net.Server; port: number }> {
  return new Promise((done, fail) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once("error", fail);
    server.listen(port, host, () => {
      const address = server.address();
      done({ server, port: typeof address === "object" && address !== null ? address.port : 0 });
    });
  });
}

const close = (server: net.Server): Promise<void> => new Promise((done) => server.close(() => done()));

describe("the bind check", () => {
  it("lists every non-internal address of an interface table once, IPv4 and IPv6, link-local with its scope", () => {
    const entry = (address: string, family: "IPv4" | "IPv6", internal: boolean, scopeid?: number) => ({ address, family, internal, scopeid, netmask: "", mac: "", cidr: null });
    const table = {
      ethernet: [entry("192.0.2.10", "IPv4", false), entry("2001:db8::10", "IPv6", false, 0), entry("fe80::1234:5678", "IPv6", false, 7)],
      loopback: [entry("127.0.0.1", "IPv4", true), entry("::1", "IPv6", true, 0)],
      wireless: [entry("192.0.2.10", "IPv4", false), entry("198.51.100.20", "IPv4", false)],
      unplugged: [],
    } as unknown as InterfaceTable;
    expect(nonLoopbackAddresses(table)).toEqual(["192.0.2.10", "2001:db8::10", "fe80::1234:5678%7", "198.51.100.20"]);
  });

  it("passes a server on 127.0.0.1 only, trying every non-internal address of this machine", async () => {
    const { server, port } = await listen("127.0.0.1", 0);
    try {
      const report = await checkLoopbackOnly([port]);
      // Read from the machine's own table here, not from the function the check used.
      const machine = new Set(Object.values(os.networkInterfaces()).flatMap((entries) => entries ?? []).filter((entry) => !entry.internal).map((entry) => entry.address));
      expect([...new Set(report.addresses.map((host) => host.split("%")[0]))].sort()).toEqual([...machine].sort());
      expect(report.lines).toEqual(report.addresses.map((host) => `${host} port ${port}: refused`));
    } finally {
      await close(server);
    }
  });

  it("fails when its control finds the port closed on 127.0.0.1", async () => {
    const { server, port } = await listen("127.0.0.1", 0);
    await close(server);
    await expect(checkLoopbackOnly([port], [])).rejects.toThrow(`port ${port} on 127.0.0.1 gave ECONNREFUSED`);
  });

  it("fails, naming the address and port, when the same port also listens on a non-loopback address of this machine", async () => {
    const address = nonLoopbackAddresses().find((host) => net.isIPv4(host));
    if (address === undefined) {
      // This machine has no non-loopback IPv4 address, so there is nothing to listen on: said here, not skipped.
      expect(nonLoopbackAddresses().filter((host) => net.isIPv4(host))).toEqual([]);
      return;
    }
    const loopback = await listen("127.0.0.1", 0);
    let outside: { server: net.Server } | null = null;
    try {
      outside = await listen(address, loopback.port);
      await expect(checkLoopbackOnly([loopback.port], [address])).rejects.toThrow(`${address} port ${loopback.port} gave open`);
    } finally {
      if (outside !== null) await close(outside.server);
      await close(loopback.server);
    }
  });
});

describe("errors leaving the harness are scrubbed", () => {
  const project = { provide: () => undefined } as unknown as Pick<TestProject, "provide">;
  const secretsOf = (run: Run): string[] => ["instance", "admin", "variable"].map((kind) => run.keepSecret(`${kind}-${randomHex(16)}`));
  const expectClean = (message: string, secrets: readonly string[]): void => {
    for (const secret of secrets) expect(message.includes(secret), "a registered value in the message").toBe(false);
    expect(message).toContain("[redacted]");
  };

  it("on the setup path", async () => {
    const run = new Run();
    const secrets = secretsOf(run);
    let message = "no error";
    try {
      await setupRun(project, run, async () => {
        throw new Error(`setup failed with ${secrets.join(" and ")}`);
      });
    } catch (error) {
      message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    }
    expectClean(message, secrets);
    expect(existsSync(run.dir), "the teardown deleted the run's folder").toBe(false);
  });

  it("on the teardown path", async () => {
    const run = new Run();
    const secrets = secretsOf(run);
    const teardown = await setupRun(project, run, async () => ({}) as LocalBackendContext);
    run.registry.leftovers = async () => [`a process holding ${secrets.join(" and ")}`];
    const exitCode = process.exitCode;
    let message = "no error";
    try {
      await teardown();
    } catch (error) {
      message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    } finally {
      // The teardown marks the runner's exit as failed; this case made it fail on purpose.
      process.exitCode = exitCode;
      run.removeFolder();
    }
    expectClean(message, secrets);
  });

  it("on the spawn-failure path", async () => {
    const run = new Run();
    const secrets = secretsOf(run);
    let message = "no error";
    try {
      await run.spawnLongLived("probe", join(SCRATCH, `${secrets.join("-")}.exe`), [], { PATH: process.env["PATH"] });
    } catch (error) {
      message = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);
    } finally {
      run.removeFolder();
    }
    expect(message).toContain("did not start");
    expectClean(message, secrets);
  });

  it("keeps an AggregateError's inner messages, scrubbed", () => {
    const run = new Run();
    const secrets = secretsOf(run);
    try {
      const error = run.scrubbed(new AggregateError([new Error(`first holds ${secrets[0]}`), new Error("second")], `outer holds ${secrets[1]}`));
      expectClean(error.message, secrets);
      expect(error.message).toBe("outer holds [redacted]: first holds [redacted]; second");
    } finally {
      run.removeFolder();
    }
  });

  it("scrubs a child's output before cutting it, so a value the cut would split leaves no part of itself", () => {
    const secret = `secret-${randomHex(16)}`;
    const tail = new ScrubbedTail((text) => text.split(secret).join("[redacted]"), 100);
    // The last 100 characters begin 5 characters before the value ends; the value also arrives split across chunks.
    const text = `${"a".repeat(50)}${secret}${"b".repeat(95)}`;
    for (let at = 0; at < text.length; at += 17) tail.append(text.slice(at, at + 17));
    const read = tail.read();
    expect(read).toHaveLength(100);
    for (let length = 4; length <= secret.length; length += 1) expect(read.includes(secret.slice(-length)), `the value's last ${length} characters`).toBe(false);
  });
});

describe("the write retry", () => {
  /** A fake clock that moves only when the retry sleeps, and an attempt that plays back `outcomes`, counting calls. */
  function rig(outcomes: Outcome<number>[]) {
    const state = { now: 0, calls: 0, sleeps: [] as number[] };
    return {
      state,
      attempt: async (): Promise<Outcome<number>> => outcomes[Math.min(state.calls++, outcomes.length - 1)] as Outcome<number>,
      options: { deadlineMs: 3_000, pauseMs: 1_000, now: () => state.now, sleep: async (ms: number) => void (state.sleeps.push(ms), (state.now += ms)) },
    };
  }
  const isRate = (message: string): boolean => message.startsWith("rate");

  it("returns another refusal after exactly one call, as it was", async () => {
    const other: Outcome<number> = { ok: false, message: "Too many reads in a single function execution" };
    const { state, attempt, options } = rig([other, { ok: true, value: 1 }]);
    expect(await retryWhile(attempt, isRate, options)).toBe(other);
    expect(state.calls).toBe(1);
  });

  it("retries a rate-limit refusal and returns the later success", async () => {
    const { state, attempt, options } = rig([{ ok: false, message: "rate 1" }, { ok: false, message: "rate 2" }, { ok: true, value: 16_000 }]);
    expect(await retryWhile(attempt, isRate, options)).toEqual({ ok: true, value: 16_000 });
    expect(state.calls).toBe(3);
    expect(state.sleeps).toEqual([1_000, 1_000]);
  });

  it("ends rate-limit refusals at the deadline with the last refusal and no call after it", async () => {
    const refusals: Outcome<number>[] = Array.from({ length: 10 }, (_, n) => ({ ok: false, message: `rate ${n + 1}` }));
    const { state, attempt, options } = rig(refusals);
    // Attempts start at 0, 1,000 and 2,000 ms; one at 3,000 ms would start at the deadline, so it is not made.
    expect(await retryWhile(attempt, isRate, options)).toBe(refusals[2]);
    expect(state.calls).toBe(3);
    expect(state.now).toBe(2_000);
  });

  it("treats only the backend's per-second write-rate refusal as the rate limit", async () => {
    let calls = 0;
    const perFunction: Outcome<number> = { ok: false, message: "Uncaught Error: Too many writes in a single function execution (limit: 16000)" };
    expect(await writesUntilAccepted(async () => (calls++, perFunction))).toBe(perFunction);
    expect(calls).toBe(1);
    calls = 0;
    const rate: Outcome<number> = { ok: false, message: "Too many writes per second. Your deployment is limited to 4 MiB bytes written per second." };
    expect(await writesUntilAccepted(async () => (calls++ === 0 ? rate : { ok: true, value: 16_000 }))).toEqual({ ok: true, value: 16_000 });
    expect(calls).toBe(2);
  });
});

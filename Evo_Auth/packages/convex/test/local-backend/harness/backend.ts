// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// Starts the pinned Convex backend for one run and drives the installed Convex CLI against it as a self-hosted
// deployment. Nothing here uses an account, a login or a cloud deployment.
//
// The instance secret is on the backend's command line for the length of a run: the binary takes it in no other way.
// It is random per run, guards a backend that listens on 127.0.0.1 only and holds throwaway values, and is never
// printed, logged, written or put in a message.
//
// Every other throwaway value (the admin key and each EVO_AUTH_* value) reaches a child only through its environment
// or its standard input. Every child starts hidden, with no shell and its arguments as a list. Everything the CLI
// writes (home, profile, cache, temporary files) goes under the run's own scratch folder, which the teardown deletes.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmdirSync, rmSync } from "node:fs";
import net from "node:net";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "../../../../core/dist/crypto/index.js";
import { isUnder, ProcessRegistry, startTimeNow, type Registered } from "./processes.js";

export const HERE = resolve(import.meta.dirname, "..");
export const PACKAGE_ROOT = resolve(HERE, "..", "..");
export const REPO_ROOT = resolve(PACKAGE_ROOT, "..", "..");
export const FIXTURE_DIR = join(HERE, "app");
const RUNS_ROOT = join(REPO_ROOT, "temp", "local-backend", "runs");

interface Release {
  readonly version: string;
  readonly platforms: Readonly<
    Record<string, { readonly asset: string; readonly sha256: string; readonly executable: string; readonly executableSha256: string }>
  >;
}

const release = JSON.parse(readFileSync(join(HERE, "backend-release.json"), "utf8")) as Release;

/** The pinned backend release, which the binary itself does not report. */
export const BACKEND_VERSION = release.version;

const CONVEX_PACKAGE_JSON = createRequire(join(PACKAGE_ROOT, "package.json")).resolve("convex/package.json");
const convexPackage = JSON.parse(readFileSync(CONVEX_PACKAGE_JSON, "utf8")) as { version: string; bin: Readonly<Record<string, string>> };

/** The installed Convex CLI's version. */
export const CLI_VERSION = convexPackage.version;

const CLI_MAIN = join(dirname(CONVEX_PACKAGE_JSON), convexPackage.bin["convex"] ?? "bin/main.js");

/** The one refusal for a backend binary that is missing or is not the pinned bytes. It names no path. */
export const BINARY_REFUSED = `the Convex backend ${release.version} is missing or does not match its pinned SHA-256: run pnpm local-backend:fetch`;

/** The SHA-256 of a file, read in pieces; null when it cannot be read. */
function fileSha256(path: string): string | null {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch {
    return null;
  }
  try {
    const hash = createHash("sha256");
    const piece = Buffer.alloc(1024 * 1024);
    for (let read = readSync(fd, piece); read > 0; read = readSync(fd, piece)) hash.update(piece.subarray(0, read));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

/** Returns `path` when the file there hashes to `sha256`; otherwise throws BINARY_REFUSED. */
export function verifyExecutable(path: string, sha256: string): string {
  if (fileSha256(path) !== sha256) throw new Error(BINARY_REFUSED);
  return path;
}

/**
 * The backend binary for this platform, hashed now and refused unless it is the pinned executable. Every spawn of the
 * binary calls this immediately before it, so what is started is what was just checked (see startBackend).
 */
export function backendBinary(): string {
  const platform = `${process.platform}-${process.arch}`;
  const row = release.platforms[platform];
  if (row === undefined) throw new Error(`no pinned Convex backend for ${platform}: add its row to backend-release.json`);
  return verifyExecutable(join(REPO_ROOT, "temp", "local-backend", "bin", release.version, platform, row.executable), row.executableSha256);
}

/** Hex text of `bytes` random bytes from core's generator. */
export function randomHex(bytes: number): string {
  return Buffer.from(randomBytes(bytes)).toString("hex");
}

/** A free TCP port on 127.0.0.1, found by binding port 0 there. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = net.createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => done(port));
    });
  });
}

/** What a finished child gave back. */
export interface ChildResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * A child's output, read back scrubbed and cut to its last `limit` characters. The whole text is kept and scrubbed
 * before it is cut, so a throwaway value that a cut would split is replaced whole instead of leaving its tail. A
 * child's output over one run is small (the backend logs to its log sink), so keeping all of it costs little.
 */
export class ScrubbedTail {
  #text = "";
  readonly #scrub: (text: string) => string;
  readonly #limit: number;

  constructor(scrub: (text: string) => string, limit: number) {
    this.#scrub = scrub;
    this.#limit = limit;
  }

  append(chunk: string): void {
    this.#text += chunk;
  }

  read(): string {
    return this.#scrub(this.#text).slice(-this.#limit);
  }
}

/** A long-lived child just started and registered. */
export interface LongLived {
  readonly child: ChildProcess;
  readonly exited: Promise<void>;
  readonly registered: Registered;
  /** The end of what it has written so far, scrubbed. */
  output(): string;
}

/** A run as handed from the global setup to the cases, in memory. */
export interface RunState {
  readonly id: string;
  readonly cloudUrl: string;
  readonly siteUrl: string;
  readonly adminKey: string;
  readonly secrets: readonly string[];
}

/** The run: its folder, its backend's addresses, its admin key and the values it must never let out. */
export class Run {
  readonly id: string;
  readonly dir: string;
  readonly home: string;
  readonly logSink: string;
  readonly registry = new ProcessRegistry(REPO_ROOT);
  readonly #secrets = new Set<string>();
  #adminKey = "";
  cloudUrl = "";
  siteUrl = "";

  /** A new run with its own folder, or, given the state of a run started elsewhere in this process, that run. */
  constructor(state?: RunState) {
    this.id = state?.id ?? randomHex(6);
    this.dir = join(RUNS_ROOT, this.id);
    this.home = join(this.dir, "home");
    this.logSink = join(this.dir, "backend.log");
    if (state === undefined) {
      mkdirSync(this.home, { recursive: true });
      return;
    }
    this.cloudUrl = state.cloudUrl;
    this.siteUrl = state.siteUrl;
    this.#adminKey = state.adminKey;
    for (const secret of state.secrets) this.keepSecret(secret);
  }

  /** What another part of this process needs to drive this run; it stays in memory. */
  state(): RunState {
    return { id: this.id, cloudUrl: this.cloudUrl, siteUrl: this.siteUrl, adminKey: this.#adminKey, secrets: [...this.#secrets] };
  }

  /** Remembers a throwaway value so that no output this suite reports can carry it. */
  keepSecret(value: string): string {
    if (value !== "") this.#secrets.add(value);
    return value;
  }

  /** `text` with every remembered throwaway value replaced. */
  scrub(text: string): string {
    let clean = text;
    for (const secret of this.#secrets) clean = clean.split(secret).join("[redacted]");
    return clean;
  }

  /**
   * `error` as a new Error whose message has every remembered throwaway value replaced. Nothing of the original is kept
   * (no cause, no stack), so nothing printed from it can carry a value. Every error that leaves the harness passes
   * through this.
   */
  scrubbed(error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error);
    // An AggregateError's detail is in its inner errors; their messages are kept, scrubbed with the rest.
    const inner = error instanceof AggregateError ? error.errors.map((each: unknown) => (each instanceof Error ? each.message : String(each))) : [];
    return new Error(this.scrub(inner.length === 0 ? message : `${message}: ${inner.join("; ")}`));
  }

  /** Whether `text` holds any remembered throwaway value; the value itself is never returned. */
  holdsSecret(text: string): boolean {
    for (const secret of this.#secrets) if (text.includes(secret)) return true;
    return false;
  }

  /** Runs a short-lived child hidden, with no shell; `input` is written to its standard input, which is then closed. */
  runChild(file: string, args: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}): Promise<ChildResult> {
    return new Promise((done) => {
      const after = startTimeNow();
      const child = execFile(
        file,
        [...args],
        { cwd: options.cwd, env: options.env, windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
          done({ code, stdout, stderr });
        },
      );
      this.registry.noteSpawn(child, after);
      if (options.input !== undefined) child.stdin?.end(options.input);
      else child.stdin?.end();
    });
  }

  /** The environment of every CLI run: the deployment and the admin key, and every profile folder under scratch. */
  #cliEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env["PATH"],
      HOME: this.home,
      USERPROFILE: this.home,
      LOCALAPPDATA: join(this.home, "local"),
      APPDATA: join(this.home, "roaming"),
      XDG_CACHE_HOME: join(this.home, "cache"),
      XDG_CONFIG_HOME: join(this.home, "config"),
      XDG_STATE_HOME: join(this.home, "state"),
      TEMP: join(this.home, "tmp"),
      TMP: join(this.home, "tmp"),
      TMPDIR: join(this.home, "tmp"),
      CI: "1",
      CONVEX_SELF_HOSTED_URL: this.cloudUrl,
      CONVEX_SELF_HOSTED_ADMIN_KEY: this.#adminKey,
    };
    for (const name of ["SystemRoot", "windir", "ComSpec", "PATHEXT"]) if (process.env[name] !== undefined) env[name] = process.env[name];
    return env;
  }

  /** Runs the installed Convex CLI in `cwd`, the fixture folder by default; `input` goes to its standard input. */
  async cli(args: readonly string[], input?: string, cwd: string = FIXTURE_DIR): Promise<ChildResult> {
    mkdirSync(join(this.home, "tmp"), { recursive: true });
    const result = await this.runChild(process.execPath, [CLI_MAIN, ...args], { cwd, env: this.#cliEnv(), input });
    return { code: result.code, stdout: this.scrub(result.stdout), stderr: this.scrub(result.stderr) };
  }

  /** Runs the CLI and throws, with the end of its scrubbed output, when it fails. */
  async cliOk(args: readonly string[], input?: string, cwd?: string): Promise<ChildResult> {
    const result = await this.cli(args, input, cwd);
    if (result.code !== 0) {
      const tail = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.trim() !== "").slice(-12).join("\n");
      throw this.scrubbed(`convex ${args[0] ?? ""} failed with exit code ${result.code}:\n${tail}`);
    }
    return result;
  }

  /** Sets one deployment variable, its value on the CLI's standard input. */
  setEnv(name: string, value: string): Promise<ChildResult> {
    return this.cliOk(["env", "set", name], value);
  }

  /** Pushes the app in `dir`, the fixture by default. Its generated files are committed, so the push regenerates nothing. */
  deploy(dir: string = FIXTURE_DIR): Promise<ChildResult> {
    return this.cliOk(["deploy", "--yes", "--typecheck", "disable", "--codegen", "disable"], undefined, dir);
  }

  /**
   * Starts a long-lived child hidden, with no shell and standard input closed, from the runs folder, and registers it
   * at spawn. A child that does not start, or cannot be proven to be the entry for its PID, is refused with a scrubbed
   * message naming the role, the image and the error's name, never the arguments.
   */
  async spawnLongLived(role: string, file: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<LongLived> {
    try {
      mkdirSync(RUNS_ROOT, { recursive: true });
      const after = startTimeNow();
      const child = spawn(file, [...args], { cwd: RUNS_ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false });
      this.registry.noteSpawn(child, after);
      const output = new ScrubbedTail((text) => this.scrub(text), 20_000);
      child.stdout?.setEncoding("utf8").on("data", (chunk: string) => output.append(chunk));
      child.stderr?.setEncoding("utf8").on("data", (chunk: string) => output.append(chunk));
      const spawnError = new Promise<Error>((done) => child.once("error", done));
      const exited = new Promise<void>((done) => child.once("exit", () => done()));
      if (child.pid === undefined) {
        const error = await spawnError;
        throw new Error(`${role} (${file}) did not start (${error.name}${"code" in error ? ` ${String(error.code)}` : ""})`);
      }
      const registered = await this.registry.register(role, child, file, after, exited);
      return { child, exited, registered, output: () => output.read() };
    } catch (error) {
      throw this.scrubbed(error);
    }
  }

  /**
   * Starts the backend: hidden, standard input closed, bound to 127.0.0.1 on two free ports, its data in this run's
   * folder, with an instance name and a random instance secret made here. Then makes the admin key with the binary's
   * own key generation, read from its standard output into memory.
   *
   * The binary is hashed immediately before each of its two spawns (the backend and the key generation), so no spawn
   * runs bytes that were not just checked; hashing once per run would leave the file open to change between the two.
   */
  async startBackend(): Promise<Registered> {
    try {
      const name = `evo-lb-${this.id}`;
      const instanceSecret = randomHex(32);
      this.keepSecret(instanceSecret);
      const port = await freePort();
      let site = await freePort();
      while (site === port) site = await freePort();
      this.cloudUrl = `http://127.0.0.1:${port}`;
      this.siteUrl = `http://127.0.0.1:${site}`;
      const args = [
        "--interface", "127.0.0.1",
        "--port", String(port),
        "--site-proxy-port", String(site),
        "--convex-origin", this.cloudUrl,
        "--convex-site", this.siteUrl,
        "--instance-name", name,
        "--instance-secret", instanceSecret,
        "--local-storage", join(this.dir, "storage"),
        "--local-log-sink", this.logSink,
        "--disable-beacon",
        join(this.dir, "convex_local_backend.sqlite3"),
      ];
      const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"], TEMP: this.home, TMP: this.home, TMPDIR: this.home, DISABLE_BEACON: "1" };
      for (const variable of ["SystemRoot", "windir"]) if (process.env[variable] !== undefined) env[variable] = process.env[variable];
      const backend = await this.spawnLongLived("backend", backendBinary(), args, env);

      const deadline = Date.now() + 90_000;
      let ended = false;
      void backend.exited.then(() => {
        ended = true;
      });
      for (;;) {
        if (ended) throw new Error(`the backend exited with code ${String(backend.child.exitCode)} before it was ready:\n${backend.output().slice(-2_000)}`);
        try {
          const response = await fetch(`${this.cloudUrl}/instance_name`, { signal: AbortSignal.timeout(2_000) });
          if ((await response.text()) === name) break;
        } catch {
          // Not listening yet.
        }
        if (Date.now() > deadline) throw new Error(`the backend was not ready after 90 s:\n${backend.output().slice(-2_000)}`);
        await new Promise((done) => setTimeout(done, 250));
      }

      const binary = backendBinary();
      const keygen = await this.runChild(binary, ["keygen", "admin-key", "--instance-name", name, "--instance-secret", instanceSecret], { cwd: RUNS_ROOT, env });
      if (keygen.code !== 0) throw new Error(`the backend's key generation (${binary}) failed with exit code ${keygen.code}`);
      this.#adminKey = this.keepSecret(keygen.stdout.trim());
      if (this.#adminKey === "") throw new Error(`the backend's key generation (${binary}) printed no admin key`);
      return backend.registered;
    } catch (error) {
      throw this.scrubbed(error);
    }
  }

  /** Starts the fetch case's HTTP server on 127.0.0.1, hidden and registered; returns its origin. */
  async startFetchServer(): Promise<string> {
    try {
      const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"] };
      for (const variable of ["SystemRoot", "windir"]) if (process.env[variable] !== undefined) env[variable] = process.env[variable];
      const server = await this.spawnLongLived("fetch server", process.execPath, [join(HERE, "harness", "fetch-server.mjs")], env);
      const port = await new Promise<number>((done, fail) => {
        const timer = setTimeout(() => fail(new Error("the fetch server did not report its port within 15 s")), 15_000);
        // The line may have arrived before this listener, so everything the child has written so far is read each time.
        const look = (): void => {
          const match = /listening (\d+)/.exec(server.output());
          if (match !== null) {
            clearTimeout(timer);
            done(Number(match[1]));
          }
        };
        server.child.stdout?.on("data", look);
        look();
        void server.exited.then(() => {
          clearTimeout(timer);
          fail(new Error(`the fetch server (${process.execPath}) exited before it was ready`));
        });
      });
      return `http://127.0.0.1:${port}`;
    } catch (error) {
      throw this.scrubbed(error);
    }
  }

  /** The admin key, for an in-process client of this run's deployment; never for a message. */
  adminKey(): string {
    return this.#adminKey;
  }

  /** The backend's log so far: what the deployment's functions wrote. */
  log(): string {
    return existsSync(this.logSink) ? readFileSync(this.logSink, "utf8") : "";
  }

  /**
   * Deletes the run's folder. It must be a real folder directly under the runs folder, not a link, so nothing outside
   * the run can be reached.
   */
  removeFolder(): void {
    try {
      if (existsSync(this.dir)) {
        const stat = lstatSync(this.dir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`the run folder ${this.dir} is not a plain folder; not deleted`);
        const real = realpathSync(this.dir);
        if (!isUnder(realpathSync(RUNS_ROOT), real)) throw new Error(`the run folder ${this.dir} is not under ${RUNS_ROOT}; not deleted`);
        // A backend that has just been ended can hold its files for a moment, so a refused delete is tried again for
        // up to 15 s; blocking, so this also works while the process exits.
        const pause = new Int32Array(new SharedArrayBuffer(4));
        const deadline = Date.now() + 15_000;
        for (let done = false; !done; ) {
          try {
            rmSync(real, { recursive: true, force: true });
            done = true;
          } catch (error) {
            if (Date.now() > deadline) throw error;
            Atomics.wait(pause, 0, 0, 250);
          }
        }
      }
    } catch (error) {
      throw this.scrubbed(error);
    }
    // The runs folder goes too once no run's folder is left in it; another run's folder keeps it.
    try {
      rmdirSync(RUNS_ROOT);
    } catch {
      // Not empty, or already gone.
    }
  }
}

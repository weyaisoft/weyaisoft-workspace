// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0062
// The real stack one browser project runs against, hidden and on the loopback address only: a fake GitHub and a fake
// OpenID Connect provider, the pinned local Convex backend (started through the local-backend suite's own helpers), a
// scratch copy of the example app in which only shared/providers.ts differs (it lists githubForTesting() and an oidc()
// provider pointed at the fake, which is goal 1 of REQ-0103: a second provider added by configuration alone; and the
// admins list of shared/auth-config.ts while a test sets it with listAdmins), that copy's Convex functions deployed as
// a self-hosted deployment, and the copy's dev server on port 3000. Throwaway values are made in memory and reach a
// child only through its environment or
// its standard input; nothing here prints or writes one.
//
// Every long-lived process is registered when it starts and stopped through the handle it was started with (the dev
// server through the harness registry of tests/acceptance/setup/processes.ts, the backend through the local-backend
// helpers' registry). The backend is also entered in the run's registry, without a command line, so the run's teardown
// counts it and confirms it is gone.

import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { dirname, join } from "node:path";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { Run } from "../../../packages/convex/test/local-backend/harness/backend.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { type FakeGithub, createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../../packages/core/test-support/fake-oidc.js";
import { type ManagedServer, REPO_ROOT, type StartOptions, recordStarted, startServer } from "../setup/processes.js";

/** The example app, and the port its publicUrl names. The app is opened as localhost, never as 127.0.0.1. */
export const EXAMPLE_DIR = join(REPO_ROOT, "examples", "tanstack-convex");
export const APP_PORT = 3000;
export const APP_ORIGIN = `http://localhost:${APP_PORT}`;

/** The avatar the fake's profile carries. The browser never reaches it: the tests answer the request themselves. */
export const AVATAR_URL = "https://avatars.evo-auth.invalid/u/4242.png";

/** The second provider of the copy: an oidc() provider with this id and label, pointed at the fake OIDC provider. */
export const OIDC_PROVIDER = { id: "acme", label: "Acme ID" } as const;
/** The avatar the fake OIDC provider's users carry; answered by the tests like AVATAR_URL. */
export const OIDC_AVATAR_URL = "https://avatars.evo-auth.invalid/oidc/acme.png";

// What the app is made of: everything Vite and Start read to serve it. Nothing else of the example is copied.
export const APP_ENTRIES = ["package.json", "vite.config.ts", "src", "shared", "convex"] as const;
/** The one file the copy changes (ARC-0024). */
export const SWAPPED_FILE = "shared/providers.ts";
/** The shared config module, which listAdmins rewrites in the copy, and the example's empty admins list in it. */
export const CONFIG_FILE = "shared/auth-config.ts";
const EMPTY_ADMINS = "admins: { userIds: [] },";
/** The example's two-step setting in the same module, which requireSecondFactor rewrites in the copy. */
export const SECOND_FACTOR_ON = "secondFactor: { enabled: true },";

/**
 * The example's shared config module with the admins listed and, when required, two-step sign-in required: the copy's
 * module as listAdmins and requireSecondFactor leave it. Refuses when the example no longer holds the text it rewrites.
 */
export function rewrittenConfig(example: string, admins: readonly string[], required: boolean): string {
  const needed = admins.length > 0 ? [EMPTY_ADMINS, SECOND_FACTOR_ON] : [SECOND_FACTOR_ON];
  for (const text of needed) if (!example.includes(text)) throw new Error(`the example's ${CONFIG_FILE} no longer holds ${text}`);
  let config = example;
  if (admins.length > 0) config = config.replace(EMPTY_ADMINS, `admins: { userIds: ${JSON.stringify(admins)} },`);
  if (required) config = config.replace(SECOND_FACTOR_ON, "secondFactor: { enabled: true, required: true },");
  return config;
}

/**
 * The line every copy's providers module ends with: the example's passwordBreachCheck turned off, so no test sends a
 * password's hash prefix to Have I Been Pwned, the outside service the example calls.
 */
export const NO_BREACH_CHECK = "export const passwordBreachCheck = false;";

/** A throwaway password pepper (EVO_AUTH_PASSWORD_PEPPER), which the example's passwords need: 32 random bytes. */
export function newPepper(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * A throwaway key for the second factor's sealed authenticator secrets (EVO_AUTH_SECOND_FACTOR_KEY), which the example
 * needs because it has two-step sign-in on: 32 random bytes, made apart from the pepper.
 */
export function newSecondFactorKey(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * What the example's shared/providers.ts becomes in the copy: the fake GitHub, and a second provider added by
 * configuration alone, oidc() pointed at the fake OIDC provider on loopback http (the example runs with cookies.devMode).
 */
function swappedProviders(loginBase: string, apiBase: string, oidcUrls: FakeOidcUrls): string {
  return [
    'import { oidc } from "@evo-auth/core";',
    'import { githubForTesting } from "@evo-auth/core/testing";',
    "",
    "export const providers = [",
    `  githubForTesting({ loginBase: ${JSON.stringify(loginBase)}, apiBase: ${JSON.stringify(apiBase)} }),`,
    "  oidc({",
    `    id: ${JSON.stringify(OIDC_PROVIDER.id)},`,
    `    label: ${JSON.stringify(OIDC_PROVIDER.label)},`,
    `    issuer: ${JSON.stringify(oidcUrls.issuer)},`,
    `    authorizationEndpoint: ${JSON.stringify(oidcUrls.authorizationEndpoint)},`,
    `    tokenEndpoint: ${JSON.stringify(oidcUrls.tokenEndpoint)},`,
    `    jwksUri: ${JSON.stringify(oidcUrls.jwksUri)},`,
    `    userinfoEndpoint: ${JSON.stringify(oidcUrls.userinfoEndpoint)},`,
    "  }),",
    "];",
    NO_BREACH_CHECK,
    "",
  ].join("\n");
}

// Variables of this process that must never reach the app server: it gets only the values below.
export const INHERITED = /^(EVO_AUTH_|VITE_|CONVEX_|NODE_ENV$|NODE_OPTIONS$|PLAYWRIGHT|PW_|FORCE_COLOR$|DEBUG_COLORS$)/;

/** The loopback addresses on which something accepts a connection on the port. */
async function busyHosts(port: number): Promise<string[]> {
  const busy: string[] = [];
  for (const host of ["127.0.0.1", "::1"]) {
    const open = await new Promise<boolean>((done) => {
      const socket = net.connect({ host, port });
      socket.setTimeout(2_000, () => {
        socket.destroy();
        done(false);
      });
      socket.once("connect", () => {
        socket.destroy();
        done(true);
      });
      socket.once("error", () => done(false));
    });
    if (open) busy.push(host);
  }
  return busy;
}

/** How long a run waits for the example's port before it gives up, so a server left running does not hang a run for ever. */
export const PORT_WAIT_LIMIT_MS = 20 * 60_000;
/** How many times a run starts the example's server when the port was taken between the check and the bind. */
export const START_ATTEMPTS = 5;

export interface PortWaitOptions {
  /** The longest wait, in milliseconds. */
  readonly limitMs?: number;
  /** The pause between two looks at the port, in milliseconds. */
  readonly pollMs?: number;
  /** Where the two lines about a wait go. */
  readonly log?: (line: string) => void;
}

/**
 * Waits until neither loopback address accepts a connection on the port, and resolves with the milliseconds waited
 * (0 when it was free at once). Prints one line when a wait begins and one when it ends. After the limit it throws,
 * naming the port and the length of the wait. It stops no process: whoever holds the port keeps it.
 */
export async function waitForPortFree(port: number, options: PortWaitOptions = {}): Promise<number> {
  const limitMs = options.limitMs ?? PORT_WAIT_LIMIT_MS;
  const pollMs = options.pollMs ?? 1_000;
  const log = options.log ?? ((line: string) => console.log(line));
  const began = Date.now();
  let busy = await busyHosts(port);
  if (busy.length === 0) return 0;
  log(`port ${port} is in use (${busy.join(" and ")} accepts a connection): waiting for it to be free, for at most ${Math.round(limitMs / 1000)} s`);
  while (busy.length > 0) {
    const waited = Date.now() - began;
    if (waited >= limitMs) {
      throw new Error(
        `port ${port} is in use (${busy.join(" and ")} accepts a connection): the example app needs it, and this run stops no process it did not start; it waited ${Math.round(waited / 1000)} s`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, limitMs - waited)));
    busy = await busyHosts(port);
  }
  const waited = Date.now() - began;
  log(`port ${port} is free after waiting ${(waited / 1000).toFixed(1)} s`);
  return waited;
}

/**
 * Whether a start failure is the server failing to bind because another process took the port: the example's dev
 * server runs with strictPort ("Port 3000 is already in use"), and a Node server reports EADDRINUSE. Any other failure is
 * not.
 */
export function isPortTaken(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Port \d+ is already in use|EADDRINUSE/i.test(message);
}

/**
 * Runs one attempt to start the stack after the port is free. The server that binds is the lock: when two runs both
 * saw the port free, one fails to bind. That attempt has already stopped what it started, so the run goes back to
 * waiting and tries again, up to the attempts given. Any other failure, and a failure whose own cleanup was incomplete,
 * is thrown as it is.
 */
export async function startWhenPortFree<T>(
  start: () => Promise<T>,
  options: PortWaitOptions & { readonly port: number; readonly attempts?: number },
): Promise<T> {
  const attempts = options.attempts ?? START_ATTEMPTS;
  const log = options.log ?? ((line: string) => console.log(line));
  for (let attempt = 1; ; attempt++) {
    await waitForPortFree(options.port, options);
    try {
      return await start();
    } catch (error) {
      const unclean = error instanceof Error && error.message.includes("did not stop cleanly");
      if (!isPortTaken(error) || unclean || attempt >= attempts) throw error;
      log(`port ${options.port} was taken by another run before the server bound it (attempt ${attempt} of ${attempts}); waiting and trying again`);
    }
  }
}

/** Whether a TCP connection to the port on the loopback address is refused. */
export async function refuses(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.setTimeout(3_000, () => {
      socket.destroy();
      done(false);
    });
    socket.once("connect", () => {
      socket.destroy();
      done(false);
    });
    socket.once("error", (error: NodeJS.ErrnoException) => done(error.code === "ECONNREFUSED"));
  });
}

// ---- the scratch copy ----

function filesUnder(root: string, entry: string, into: Map<string, string>): void {
  const path = join(root, entry);
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const child of readdirSync(path)) filesUnder(root, `${entry}/${child}`, into);
  } else {
    into.set(entry, createHash("sha256").update(readFileSync(path)).digest("hex"));
  }
}

function digests(root: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of APP_ENTRIES) filesUnder(root, entry, map);
  return map;
}

/** The files, relative to each root, that exist in one and not the other or differ in content. */
export function differingFiles(a: string, b: string): string[] {
  const first = digests(a);
  const second = digests(b);
  return [...new Set([...first.keys(), ...second.keys()])].filter((name) => first.get(name) !== second.get(name)).sort();
}

/**
 * A scratch copy of the example under the example's own ignored dist folder, so the copy finds its packages in the
 * example's node_modules (the merged example tests do the same). Plain files only: no link, junction or symlink is made.
 */
function makeCopy(loginBase: string, apiBase: string, oidcUrls: FakeOidcUrls): { readonly path: string; readonly differing: readonly string[]; remove(): void } {
  const base = join(EXAMPLE_DIR, "dist");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, "acceptance-"));
  for (const entry of APP_ENTRIES) cpSync(join(EXAMPLE_DIR, entry), join(path, entry), { recursive: true });
  writeFileSync(join(path, SWAPPED_FILE), swappedProviders(loginBase, apiBase, oidcUrls));
  const differing = differingFiles(EXAMPLE_DIR, path);
  if (differing.join() !== SWAPPED_FILE) {
    rmSync(path, { recursive: true, force: true });
    throw new Error(`the scratch copy of the example must differ from it in ${SWAPPED_FILE} only; it differs in: ${differing.join(", ") || "nothing"}`);
  }
  return {
    path,
    differing: Object.freeze(differing),
    remove() {
      rmSync(path, { recursive: true, force: true });
      try {
        rmdirSync(base);
      } catch {
        // Another run's folder, or the example's own build, is still in it.
      }
    },
  };
}

// ---- the Convex command line, against the copy ----

const convexPackage = createRequire(join(REPO_ROOT, "packages", "convex", "package.json")).resolve("convex/package.json");
export const CLI_MAIN = join(dirname(convexPackage), (JSON.parse(readFileSync(convexPackage, "utf8")) as { bin: Record<string, string> }).bin["convex"] ?? "bin/main.js");
export const VITE_BIN = join(EXAMPLE_DIR, "node_modules", "vite", "bin", "vite.js");

/**
 * The environment the local-backend suite gives the command line (its home, profile, cache and temporary folders under
 * the run's scratch; the deployment and its admin key), for a run in the copy's folder: the suite's helper runs its
 * command line in its own fixture folder only.
 */
export function cliEnvironment(run: Run): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env["PATH"],
    HOME: run.home,
    USERPROFILE: run.home,
    LOCALAPPDATA: join(run.home, "local"),
    APPDATA: join(run.home, "roaming"),
    XDG_CACHE_HOME: join(run.home, "cache"),
    XDG_CONFIG_HOME: join(run.home, "config"),
    XDG_STATE_HOME: join(run.home, "state"),
    TEMP: join(run.home, "tmp"),
    TMP: join(run.home, "tmp"),
    TMPDIR: join(run.home, "tmp"),
    CI: "1",
    CONVEX_SELF_HOSTED_URL: run.cloudUrl,
    CONVEX_SELF_HOSTED_ADMIN_KEY: run.adminKey(),
  };
  for (const name of ["SystemRoot", "windir", "ComSpec", "PATHEXT"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  return env;
}

/** Deploys the copy's Convex functions to the run's deployment, with standard input closed. */
export async function deployCopy(run: Run, copyDir: string): Promise<void> {
  mkdirSync(join(run.home, "tmp"), { recursive: true });
  const result = await run.runChild(process.execPath, [CLI_MAIN, "deploy", "--yes", "--typecheck", "disable", "--codegen", "disable"], {
    cwd: copyDir,
    env: cliEnvironment(run),
  });
  if (result.code !== 0) {
    const tail = run.scrub(`${result.stdout}\n${result.stderr}`).split("\n").filter((line) => line.trim() !== "").slice(-12).join("\n");
    throw run.scrubbed(`convex deploy of the example copy failed with exit code ${result.code}:\n${tail}`);
  }
}

// ---- the stack ----

/** One row of the component's authEvents table, as the tests read it. */
export interface StoredEvent {
  readonly type: string;
  readonly userId?: string;
  readonly sessionId?: string;
  readonly reason?: string;
  readonly at: number;
}

/** What the tests use of a running stack. Nothing here carries a secret. */
export interface Stack {
  /** http://localhost:3000, the origin the browser opens. */
  readonly origin: string;
  readonly fake: FakeGithub;
  /** The fake OpenID Connect provider the copy's second provider points at. */
  readonly oidc: FakeOidc;
  /** The scratch copy of the example the dev server serves. */
  readonly copyDir: string;
  /**
   * The files in which the copy differed from the example when it was made, before the dev server started (the server's
   * router plugin then writes src/routeTree.gen.ts again from src/routes).
   */
  readonly copyDiffering: readonly string[];
  /** The deployment's HTTP API origin (the browser's Convex client) and its HTTP actions origin (the app's proxy target). */
  readonly convexUrl: string;
  readonly siteUrl: string;
  /** Seconds each part of the start took, for the report. */
  readonly timings: Readonly<Record<string, number>>;
  /** What the non-loopback bind check tried. */
  readonly bindCheck: string;
  /** Runs a Convex query on the deployment as the holder of accessToken; resolves with the function's value. */
  query(accessToken: string, path: string, args?: Record<string, unknown>): Promise<unknown>;
  /** What the app server has written to its standard output and error. */
  appOutput(): string;
  /** The auth events the component has stored, read with the Convex command line as a developer would. */
  events(): Promise<StoredEvent[]>;
  /**
   * Lists these user ids in admins.userIds of the copy's shared config module and deploys the copy's Convex functions
   * again, as an operator does (REQ-0098); an empty list puts the example's config back.
   */
  listAdmins(userIds: readonly string[]): Promise<void>;
  /**
   * Test-only: sets secondFactor.required in the copy's shared config module and deploys again, the admins listed kept;
   * false puts the example's setting (enabled, not required) back.
   */
  requireSecondFactor(required: boolean): Promise<void>;
  /** Bans a user with the example's internal mutation admin:ban, run with the Convex command line as an operator would. */
  ban(userId: string): Promise<void>;
  /**
   * Test-only: empties the component's rateLimits table with the Convex command line, so the next case starts with no
   * request counted against any bucket, as it would alone on a new stack. Every case reaches the app from 127.0.0.1,
   * so without it each bucket counted per client address (email_sign_up allows 10 sign-ups an hour) is shared by all
   * of a worker's cases.
   */
  clearRateLimits(): Promise<void>;
  /** Stops everything this stack started, confirms each process is gone and its ports are closed, and removes its folders. */
  stop(): Promise<void>;
}

/** What an attempt to start the stack holds, for its stop. The tests give it fakes for the parts they do not exercise. */
export interface AttemptParts {
  /** The example's server, once it is ready; startApp sets it. */
  app: ManagedServer | undefined;
  /** Whether this attempt's app server reached ready, that is, whether it bound the app port. */
  appReady: boolean;
  /** The port the app server binds. */
  readonly appPort: number;
  readonly run: Run | undefined;
  readonly copy: { remove(): void } | undefined;
  readonly fake: { stop(): Promise<void> };
  readonly oidcFake: { stop(): Promise<void> };
  /** The attempt's other ports, by name; 0 is a port not yet opened. */
  readonly ports: readonly (readonly [string, number])[];
  readonly stops: readonly (() => Promise<void>)[];
}

/** Starts the app server and records it in the attempt's parts as ready. A start that fails leaves the parts as they were. */
export async function startApp(parts: AttemptParts, options: StartOptions): Promise<ManagedServer> {
  const server = await startServer(options);
  parts.app = server;
  parts.appReady = true;
  return server;
}

/**
 * The stop of one attempt, and the failure it ends with. The app port is confirmed closed only when this attempt's
 * server reached ready: a server that failed to bind has nothing of its own listening there, and the process that does
 * hold the port (another run's server) must not be taken for this attempt's leftover. Every other port, and every process
 * the attempt started, is still checked.
 */
export function attemptStopper(parts: AttemptParts): { stop(): Promise<void>; failure(error: unknown): Promise<Error> } {
  let stopped = false;
  async function stop(): Promise<void> {
    if (stopped) return;
    stopped = true;
    const { run, app } = parts;
    const problems: string[] = [];
    const attempt = async (what: string, action: () => Promise<void> | void): Promise<void> => {
      try {
        await action();
      } catch (error) {
        problems.push(`${what}: ${run === undefined ? String(error) : run.scrubbed(error).message}`);
      }
    };
    if (app !== undefined) await attempt("example dev server", () => app.stop());
    if (run !== undefined) {
      await attempt("convex backend", () => run.registry.stop("backend"));
      await attempt("process check", async () => {
        const left = await run.registry.leftovers();
        if (left.length > 0) throw new Error(`still running: ${left.join("; ")}`);
      });
    }
    await attempt("fake GitHub", () => parts.fake.stop());
    await attempt("fake OIDC provider", () => parts.oidcFake.stop());
    if (parts.copy !== undefined) await attempt("example copy", () => parts.copy?.remove());
    if (run !== undefined) await attempt("run folder", () => run.removeFolder());
    const closed: (readonly [string, number])[] = [...(parts.appReady ? ([["example app", parts.appPort]] as const) : []), ...parts.ports];
    for (const [name, port] of closed) {
      if (port !== 0) await attempt(`${name} port ${port}`, async () => {
        if (!(await refuses(port))) throw new Error("still accepts connections after the stop");
      });
    }
    for (const extra of parts.stops) await attempt("extra stop", extra);
    if (problems.length > 0) throw new Error(`the stack did not stop cleanly:\n${problems.join("\n")}`);
  }
  return {
    stop,
    async failure(error) {
      let cleanup = "";
      try {
        await stop();
      } catch (failure) {
        cleanup = `\n${failure instanceof Error ? failure.message : String(failure)}`;
      }
      const failure = parts.run === undefined ? (error instanceof Error ? error : new Error(String(error))) : parts.run.scrubbed(error);
      return new Error(`${failure.message}${cleanup}`);
    },
  };
}

/**
 * Starts the stack, waiting first for port 3000 when another run holds it. When the example's server then fails to bind
 * because another run took the port in the gap, that attempt is stopped and the start waits and tries again.
 */
export async function startStack(): Promise<Stack> {
  return startWhenPortFree(startStackOnce, { port: APP_PORT });
}

/** One attempt to start the stack. On any failure it stops what it started before it throws. */
async function startStackOnce(): Promise<Stack> {
  const timings: Record<string, number> = {};
  const lap = (name: string, since: number): void => {
    timings[name] = Math.round((Date.now() - since) / 100) / 10;
  };
  const stops: (() => Promise<void>)[] = [];

  const fake = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  const oidcFake = createFakeOidc({ user: { sub: "acme-user-1", preferred_username: "grace", name: "Grace Hopper", picture: OIDC_AVATAR_URL } });
  let run: Run | undefined;
  let copy: { readonly path: string; readonly differing: readonly string[]; remove(): void } | undefined;
  let backendPort = 0;
  let sitePort = 0;
  let fakePort = 0;
  let oidcPort = 0;
  const parts: AttemptParts = {
    app: undefined,
    appReady: false,
    appPort: APP_PORT,
    get run() {
      return run;
    },
    get copy() {
      return copy;
    },
    fake,
    oidcFake,
    get ports() {
      return [
        ["convex backend", backendPort],
        ["convex site proxy", sitePort],
        ["fake GitHub", fakePort],
        ["fake OIDC provider", oidcPort],
      ] as const;
    },
    stops,
  };
  const stopper = attemptStopper(parts);
  const stop = stopper.stop;

  // A worker that exits before its fixture's teardown ends what it started, through the handles, and removes its folders.
  const onExit = (): void => {
    parts.app?.kill();
    run?.registry.killAllNow();
    try {
      run?.removeFolder();
    } catch {
      // Reported by the next run's leftover check; nothing can be awaited here.
    }
    try {
      copy?.remove();
    } catch {
      // Same.
    }
  };
  process.once("exit", onExit);

  try {
    let t = Date.now();
    const urls = await fake.start();
    fakePort = Number(new URL(urls.loginBase).port);
    const oidcUrls = await oidcFake.start();
    oidcPort = Number(new URL(oidcUrls.issuer).port);
    lap("fake GitHub", t);

    t = Date.now();
    run = new Run();
    const backend = await run.startBackend();
    backendPort = Number(new URL(run.cloudUrl).port);
    sitePort = Number(new URL(run.siteUrl).port);
    recordStarted("convex backend", [{ pid: backend.pid, ppid: 0, name: "convex-local-backend.exe", created: backend.created, image: backend.image, commandLine: "" }]);
    lap("convex backend", t);

    t = Date.now();
    const environment = await newRunEnvironment();
    // The deployment's credentials for both providers are the fakes', so each token exchange succeeds. The second
    // provider's two variables are named by the rule from its id.
    const variables: Record<string, string> = {
      ...environment.variables,
      EVO_AUTH_GITHUB_CLIENT_ID: fake.clientId,
      EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret,
      [`EVO_AUTH_${OIDC_PROVIDER.id.toUpperCase()}_CLIENT_ID`]: oidcFake.clientId,
      [`EVO_AUTH_${OIDC_PROVIDER.id.toUpperCase()}_CLIENT_SECRET`]: oidcFake.clientSecret,
      EVO_AUTH_PASSWORD_PEPPER: newPepper(),
      EVO_AUTH_SECOND_FACTOR_KEY: newSecondFactorKey(),
    };
    for (const value of [...secretValues(environment), ...Object.values(variables)]) run.keepSecret(value);
    for (const [name, value] of Object.entries(variables)) await run.setEnv(name, value);
    lap("deployment environment", t);

    t = Date.now();
    copy = makeCopy(urls.loginBase, urls.apiBase, oidcUrls);
    await deployCopy(run, copy.path);
    lap("deploy", t);

    t = Date.now();
    const env: NodeJS.ProcessEnv = {};
    for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name)) env[name] = value;
    // The app server holds the public key set and a proxy secret; the deployment needs the secret only outside the
    // development cookie mode (ARC-0024). Made here, in memory, and handed to the one child through its environment.
    const proxySecret = randomBytes(32).toString("base64url");
    run.keepSecret(proxySecret);
    Object.assign(env, {
      NO_COLOR: "1",
      EVO_AUTH_PROXY_SECRET: proxySecret,
      EVO_AUTH_PUBLIC_KEYS: variables["EVO_AUTH_PUBLIC_KEYS"],
      VITE_CONVEX_URL: run.cloudUrl,
      VITE_CONVEX_SITE_URL: run.siteUrl,
    });
    const server = await startApp(parts, {
      role: "example dev server",
      command: process.execPath,
      args: [VITE_BIN, "dev"],
      cwd: copy.path,
      env,
      ready: { line: new RegExp(`http://127\\.0\\.0\\.1:${APP_PORT}/`) },
      readyTimeoutMs: 120_000,
    });
    lap("example dev server", t);

    const ports = [APP_PORT, backendPort, sitePort, fakePort, oidcPort];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    const cloudUrl = run.cloudUrl;
    const siteUrl = run.siteUrl;
    const activeRun = run;
    const activeCopy = copy;
    const scrub = (text: string): string => activeRun.scrub(text);
    // What listAdmins and requireSecondFactor have set in the copy's config module, each kept when the other changes.
    let admins: readonly string[] = [];
    let required = false;
    return {
      origin: APP_ORIGIN,
      fake,
      oidc: oidcFake,
      copyDir: activeCopy.path,
      copyDiffering: activeCopy.differing,
      convexUrl: cloudUrl,
      siteUrl,
      timings,
      bindCheck,
      async query(accessToken, path, args = {}) {
        const response = await fetch(`${cloudUrl}/api/query`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
          body: JSON.stringify({ path, args, format: "json" }),
        });
        const body = (await response.json()) as { status?: string; value?: unknown; errorMessage?: string };
        if (body.status !== "success") throw new Error(`the Convex query ${path} failed with HTTP ${response.status}: ${String(body.errorMessage ?? body.status)}`);
        return body.value;
      },
      appOutput: () => scrub(server.output()),
      async events() {
        const result = await activeRun.runChild(
          process.execPath,
          [CLI_MAIN, "data", "authEvents", "--component", "evoauth", "--limit", "1000", "--format", "jsonLines"],
          { cwd: activeCopy.path, env: cliEnvironment(activeRun) },
        );
        if (result.code !== 0) throw activeRun.scrubbed(`convex data authEvents failed with exit code ${result.code}:\n${result.stderr.split("\n").slice(-6).join("\n")}`);
        return result.stdout
          .split("\n")
          .filter((line) => line.trim().startsWith("{"))
          .map((line) => JSON.parse(line) as StoredEvent);
      },
      async listAdmins(userIds) {
        admins = [...userIds];
        writeFileSync(join(activeCopy.path, CONFIG_FILE), rewrittenConfig(readFileSync(join(EXAMPLE_DIR, CONFIG_FILE), "utf8"), admins, required));
        await deployCopy(activeRun, activeCopy.path);
      },
      async requireSecondFactor(value) {
        required = value;
        writeFileSync(join(activeCopy.path, CONFIG_FILE), rewrittenConfig(readFileSync(join(EXAMPLE_DIR, CONFIG_FILE), "utf8"), admins, required));
        await deployCopy(activeRun, activeCopy.path);
      },
      async ban(userId) {
        const result = await activeRun.runChild(process.execPath, [CLI_MAIN, "run", "admin:ban", JSON.stringify({ userId })], {
          cwd: activeCopy.path,
          env: cliEnvironment(activeRun),
        });
        if (result.code !== 0) throw activeRun.scrubbed(`convex run admin:ban failed with exit code ${result.code}:\n${result.stderr.split("\n").slice(-6).join("\n")}`);
      },
      async clearRateLimits() {
        // An empty file imported with --replace leaves the table empty. It is written outside the copy, which the dev
        // server watches.
        mkdirSync(activeRun.home, { recursive: true });
        const empty = join(activeRun.home, "no-rate-limits.jsonl");
        writeFileSync(empty, "");
        const result = await activeRun.runChild(
          process.execPath,
          [CLI_MAIN, "import", "--component", "evoauth", "--table", "rateLimits", "--replace", "--format", "jsonLines", "-y", empty],
          { cwd: activeCopy.path, env: cliEnvironment(activeRun) },
        );
        if (result.code !== 0) throw activeRun.scrubbed(`convex import of an empty rateLimits failed with exit code ${result.code}:\n${result.stderr.split("\n").slice(-6).join("\n")}`);
      },
      async stop() {
        try {
          await stop();
        } finally {
          process.off("exit", onExit);
        }
      },
    };
  } catch (error) {
    const failure = await stopper.failure(error);
    process.off("exit", onExit);
    throw failure;
  }
}

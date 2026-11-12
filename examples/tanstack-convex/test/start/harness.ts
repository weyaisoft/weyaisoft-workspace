// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0019 ARC-0024 TST-0075
// Runs the example's real server for the tests: the Vite dev server, or a production build served by vite preview.
//
// Each run serves a fresh copy of the app's sources (package.json, vite.config.ts, src, shared and convex) in
// a scratch folder under the example's ignored dist folder. Vite and Start load .env files from the folder they run
// in, and the copy holds none, so a developer's .env or .env.local in the example folder never reaches a test server
// and cannot change a result. The copy sits under the example so the built server still finds its packages in the
// example's node_modules. Copies are plain files with no link, and each is removed after its run.
//
// Every child starts hidden, with no shell, standard input closed and arguments as a list, listens on 127.0.0.1 only,
// on a port the system picked free, and is stopped through the handle it was started with. Throwaway values are made
// in memory and reach a child only through its environment; nothing here prints or writes them.

import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const EXAMPLE_DIR = fileURLToPath(new URL("../../", import.meta.url));
const VITE_BIN = join(EXAMPLE_DIR, "node_modules", "vite", "bin", "vite.js");
const SCRATCH_ROOT = join(EXAMPLE_DIR, "dist");

/**
 * What the app is made of: everything Vite and Start read to serve or build it, and nothing else. convex is there for
 * the generated API a page imports to run a Convex query.
 */
const APP_ENTRIES = ["package.json", "vite.config.ts", "src", "shared", "convex"];

/**
 * Variables of the parent that must never reach a child: it gets only the values a test gives it, and Vitest's own
 * NODE_ENV=test would make Vite build and serve the app as development.
 */
const INHERITED = /^(EVO_AUTH_|VITE_|CONVEX_|VITEST|NODE_ENV$)/;

/** A port on 127.0.0.1 that was free a moment ago: the system picks it, so no other process is probed. */
export async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** A throwaway secret: 32 random bytes as base64url without padding, the form fromEnv reads. */
export function throwawaySecret(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** A throwaway public key set: one fresh P-256 public key as the JSON list EVO_AUTH_PUBLIC_KEYS holds. */
export async function throwawayPublicKeys(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return JSON.stringify([{ kty, crv, x, y }]);
}

/** One request a stand-in server received. */
export interface ReceivedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
}

export interface Upstream {
  readonly origin: string;
  readonly requests: ReceivedRequest[];
  close(): Promise<void>;
}

export type Responder = (request: IncomingMessage, response: ServerResponse) => void;

const answerOk: Responder = (_request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end('{"ok":true}');
};

/** A tiny HTTP server on 127.0.0.1 standing in for the Convex deployment; it records each request. */
export async function startUpstream(respond: Responder = answerOk): Promise<Upstream> {
  const requests: ReceivedRequest[] = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method ?? "", url: request.url ?? "", headers: request.headers });
    request.resume();
    request.on("end", () => respond(request, response));
  });
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * A fresh, empty folder made for one run under the example's ignored dist folder. remove() deletes it, and the dist
 * folder too once it is empty; another test file may remove an empty dist between the two steps here, so they retry.
 */
export function scratchDir(prefix: string): { readonly path: string; remove(): void } {
  for (;;) {
    mkdirSync(SCRATCH_ROOT, { recursive: true });
    try {
      const path = mkdtempSync(join(SCRATCH_ROOT, prefix));
      return {
        path,
        remove() {
          rmSync(path, { recursive: true, force: true });
          try {
            rmdirSync(SCRATCH_ROOT);
          } catch {
            // Not empty: another run, or the app's own build, is still there.
          }
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

/** A scratch copy of the app's sources taken from source (the example folder by default), with no env file. */
export function appCopy(source: string = EXAMPLE_DIR): { readonly path: string; remove(): void } {
  const copy = scratchDir("app-");
  for (const entry of APP_ENTRIES) cpSync(join(source, entry), join(copy.path, entry), { recursive: true });
  return copy;
}

function childEnv(values: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name)) env[name] = value;
  // Vite colours its output on Windows even into a pipe; plain text keeps the listening line matchable.
  return { ...env, NO_COLOR: "1", ...values };
}

/** A child this module started: the identity it was registered with at spawn, and its output so far. */
export interface Child {
  readonly pid: number;
  readonly startedAt: Date;
  readonly image: string;
  output(): string;
  /** Resolves with the exit code once the child has exited. */
  exited(): Promise<number | null>;
  stop(): Promise<void>;
}

const live = new Set<Child>();

function run(cwd: string, args: readonly string[], values: Readonly<Record<string, string>>): Child {
  const child: ChildProcess = spawn(process.execPath, [VITE_BIN, ...args], {
    cwd,
    env: childEnv(values),
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });
  if (child.pid === undefined) throw new Error("the child process did not start");
  let output = "";
  child.stdout?.setEncoding("utf8").on("data", (text: string) => (output += text));
  child.stderr?.setEncoding("utf8").on("data", (text: string) => (output += text));
  const exit = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  const handle: Child = {
    pid: child.pid,
    startedAt: new Date(),
    image: process.execPath,
    output: () => output,
    exited: () => exit,
    async stop() {
      // The handle is the process this module spawned, so it cannot name another process that reused the pid.
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exit;
      live.delete(handle);
    },
  };
  live.add(handle);
  void exit.then(() => live.delete(handle));
  console.info(`[harness] started pid=${handle.pid} at=${handle.startedAt.toISOString()} image=${handle.image} ${args[0]}`);
  return handle;
}

/** Stops every child still running; each test file calls it after all its tests. */
export async function stopAll(): Promise<void> {
  await Promise.all([...live].map((child) => child.stop()));
}

/** Builds the app in dir for production, with any extra build arguments; throws with the output when it fails. */
export async function buildApp(dir: string, values: Readonly<Record<string, string>>, args: readonly string[] = []): Promise<void> {
  const child = run(dir, ["build", ...args], values);
  const code = await child.exited();
  if (code !== 0) throw new Error(`vite build exited with ${code}:\n${child.output()}`);
}

export interface App {
  readonly origin: string;
  readonly child: Child;
}

/**
 * Starts the app in dir on a free port of 127.0.0.1: the dev server, or vite preview serving the build buildApp made
 * there. Resolves once the server says it is listening; rejects with its output when it exits first.
 *
 * Another process can take the picked port between freePort() and the server binding it. When the server exits
 * before listening and says the port is in use, it starts again on a fresh port, three starts in all; any other early
 * exit, and a third port failure, rejects with the output.
 */
export async function startApp(
  mode: "dev" | "preview",
  dir: string,
  values: Readonly<Record<string, string>>,
  pickPort: () => Promise<number> = freePort,
): Promise<App> {
  for (let start = 1; ; start++) {
    const port = await pickPort();
    const child = run(dir, [mode, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], values);
    const origin = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 60_000;
    while (!child.output().includes(`${origin}/`)) {
      const ended = await Promise.race([child.exited().then(() => true), new Promise<false>((resolve) => setTimeout(() => resolve(false), 100))]);
      if (ended) {
        if (start < 3 && /already in use/i.test(child.output())) break;
        throw new Error(`the ${mode} server exited before listening:\n${child.output()}`);
      }
      if (Date.now() > deadline) {
        await child.stop();
        throw new Error(`the ${mode} server did not listen within 60 seconds:\n${child.output()}`);
      }
    }
    if (child.output().includes(`${origin}/`)) return { origin, child };
  }
}

export const MODES = ["dev", "preview"] as const;
export type Mode = (typeof MODES)[number];

/** A copy of the app, built when mode is preview, and started with values. Stop it with stopAll and remove(). */
export async function serveCopy(mode: Mode, values: Readonly<Record<string, string>>, source?: string): Promise<App & { remove(): void }> {
  const copy = appCopy(source);
  try {
    if (mode === "preview") await buildApp(copy.path, values);
    return { ...(await startApp(mode, copy.path, values)), remove: copy.remove };
  } catch (error) {
    await stopAll();
    copy.remove();
    throw error;
  }
}

/** The cookie names of the example's config, which runs in the development cookie mode with the default prefix. */
export const COOKIES = { session: "evo_session", refresh: "evo_refresh", uat: "evo_uat", oauth: "evo_oauth" } as const;

/**
 * Throwaway values for every variable the app server reads: the proxy secret and public key set, the proxy target and
 * the Convex client URL. convexUrl defaults to a free loopback port that nothing in these tests contacts.
 */
export async function serverValues(target: string, convexUrl?: string): Promise<Record<string, string>> {
  return {
    EVO_AUTH_PROXY_SECRET: throwawaySecret(),
    EVO_AUTH_PUBLIC_KEYS: await throwawayPublicKeys(),
    VITE_CONVEX_SITE_URL: target,
    VITE_CONVEX_URL: convexUrl ?? `http://127.0.0.1:${await freePort()}`,
  };
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// The stack the server's acceptance cases run against (ARC-0068), beside the hub's and following ARC-0056's rules, all
// hidden and on the loopback address only. No Convex backend: the second example signs in on evo-auth-server.
//
//   the app          a scratch copy of examples/tanstack-server on localhost:3010 (its own dev server, Vite on
//                    127.0.0.1), differing from the example in shared/providers.ts only: githubForTesting() pointed at
//                    the app's fake GitHub, then evoHub({ url }) pointed at the hub.
//   the server       evo-auth-server start in the copy's folder on 127.0.0.1:3011, reading the example's own options
//                    file (evo-auth.server.mjs): the shared config, the listen address and the app's webhook endpoint.
//   the hub          a second evo-auth-server in hub mode on 127.0.0.1:3012, with an options file of its own written in
//                    a scratch folder: publicUrl http://127.0.0.1:3012/auth, an appId that is not an origin,
//                    the app's exact callback address in hub.allowedClients, and its own fake GitHub as its one provider. With one
//                    provider the hub sends an authorize request straight to that provider's start, so it needs no
//                    pages of its own.
//
// The scratch folders (the copy and the hub's) are made under the example's ignored dist folder, so Node finds the
// packages in the example's node_modules, and are removed at the stop. Each server's SQLite files are written inside its
// folder: the server's evo-auth.sqlite and the app's users table under the copy's data folder, the hub's hub.sqlite in
// its own.
//
// Every process is registered when it starts (through the harness registry of tests/acceptance/setup/processes.ts) and
// stopped through its own handle, and every port of the stack is confirmed closed after the stop. Each server starts
// once its port is free (startWhenPortFree, as the other stacks wait). A part that does not start fails the start with
// a message naming that part, after everything already started is stopped. Throwaway keys and secrets are made in
// memory and reach a child only through its environment; output a failing case attaches is scrubbed of them.

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { type FakeGithub, createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { type ManagedServer, REPO_ROOT, type StartOptions, startServer } from "../setup/processes.js";
import { AVATAR_URL, CONFIG_FILE, INHERITED, NO_BREACH_CHECK, newPepper, newSecondFactorKey, refuses, rewrittenConfig, startWhenPortFree } from "./stack.js";

/** The second example, and the ports ARC-0068 gives the stack. */
export const SERVER_EXAMPLE_DIR = join(REPO_ROOT, "examples", "tanstack-server");
export const SERVER_APP_PORT = 3010;
/** The app is opened as localhost, as its publicUrl names it. */
export const SERVER_APP_ORIGIN = `http://localhost:${SERVER_APP_PORT}`;
export const AUTH_SERVER_PORT = 3011;
export const HUB_SERVER_PORT = 3012;
export const HUB_SERVER_ORIGIN = `http://127.0.0.1:${HUB_SERVER_PORT}`;
/** The hub's publicUrl, which is the url the app gives evoHub(). */
export const HUB_SERVER_URL = `${HUB_SERVER_ORIGIN}/auth`;
/** The hub's appId: a name, never an origin, as hub mode requires (ARC-0050). */
export const HUB_SERVER_APP_ID = "evo-hub-server-acceptance";

// What the app is made of: everything Vite, Start and evo-auth-server read to serve it. Nothing else is copied.
const APP_ENTRIES = ["package.json", "vite.config.ts", "evo-auth.server.mjs", "src", "shared", "server"] as const;
/** The one file the copy changes. */
const SWAPPED_FILE = "shared/providers.ts";

const VITE_BIN = join(SERVER_EXAMPLE_DIR, "node_modules", "vite", "bin", "vite.js");
/** The evo-auth-server command's bin entry, as the example's package resolves it: run with this Node, not a shell shim. */
const SERVER_BIN = join(SERVER_EXAMPLE_DIR, "node_modules", "@evo-auth", "server", "dist", "cli", "bin.js");

// ---- the scratch folders ----

function filesUnder(root: string, entry: string, into: Map<string, string>): void {
  const path = join(root, entry);
  if (statSync(path).isDirectory()) {
    for (const child of readdirSync(path)) filesUnder(root, `${entry}/${child}`, into);
  } else {
    into.set(entry, createHash("sha256").update(readFileSync(path)).digest("hex"));
  }
}

/** The files of APP_ENTRIES, relative to each root, that exist in one and not the other or differ in content. */
function differingFiles(a: string, b: string): string[] {
  const digests = (root: string): Map<string, string> => {
    const map = new Map<string, string>();
    for (const entry of APP_ENTRIES) filesUnder(root, entry, map);
    return map;
  };
  const first = digests(a);
  const second = digests(b);
  return [...new Set([...first.keys(), ...second.keys()])].filter((name) => first.get(name) !== second.get(name)).sort();
}

interface Folder {
  readonly path: string;
  remove(): void;
}

/** A fresh folder under the example's ignored dist folder. Plain files only: no link, junction or symlink is made. */
function scratchFolder(prefix: string): Folder {
  const base = join(SERVER_EXAMPLE_DIR, "dist");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, prefix));
  return {
    path,
    remove() {
      // A server that has just been stopped can hold its files for a moment, so a refused delete is tried again.
      rmSync(path, { recursive: true, force: true, maxRetries: 30, retryDelay: 500 });
      try {
        rmdirSync(base);
      } catch {
        // Another run's folder, or the example's own build, is still in it.
      }
    },
  };
}

/** The app's providers module: the app's fake GitHub, then the hub. */
function appProviders(github: { readonly loginBase: string; readonly apiBase: string }): string {
  return [
    'import { evoHub } from "@evo-auth/core";',
    'import { githubForTesting } from "@evo-auth/core/testing";',
    "",
    "export const providers = [",
    `  githubForTesting({ loginBase: ${JSON.stringify(github.loginBase)}, apiBase: ${JSON.stringify(github.apiBase)} }),`,
    `  evoHub({ url: ${JSON.stringify(HUB_SERVER_URL)} }),`,
    "];",
    NO_BREACH_CHECK,
    "",
  ].join("\n");
}

/** The copy of the example; refused if it differs from the example in anything but its providers module. */
function makeCopy(github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const copy = scratchFolder("server-app-");
  for (const entry of APP_ENTRIES) cpSync(join(SERVER_EXAMPLE_DIR, entry), join(copy.path, entry), { recursive: true });
  writeFileSync(join(copy.path, SWAPPED_FILE), appProviders(github));
  const differing = differingFiles(SERVER_EXAMPLE_DIR, copy.path);
  if (differing.join() !== SWAPPED_FILE) {
    copy.remove();
    throw new Error(`the copy of the example must differ from it in ${SWAPPED_FILE} only; it differs in: ${differing.join(", ") || "nothing"}`);
  }
  return copy;
}

/** The hub's folder: its options file, a plain module the hub's evo-auth-server reads. No secret is in it. */
function makeHubFolder(github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const folder = scratchFolder("server-hub-");
  const options = [
    'import { validateConfig } from "@evo-auth/core";',
    'import { githubForTesting } from "@evo-auth/core/testing";',
    "",
    "export default {",
    "  config: validateConfig({",
    `    publicUrl: ${JSON.stringify(HUB_SERVER_URL)},`,
    `    appId: ${JSON.stringify(HUB_SERVER_APP_ID)},`,
    `    hub: { enabled: true, allowedClients: [${JSON.stringify(`${SERVER_APP_ORIGIN}/auth/evo/callback`)}] },`,
    "    cookies: { devMode: true },",
    `    providers: [githubForTesting({ loginBase: ${JSON.stringify(github.loginBase)}, apiBase: ${JSON.stringify(github.apiBase)} })],`,
    "  }),",
    '  database: { path: "hub.sqlite" },',
    `  listen: { host: "127.0.0.1", port: ${HUB_SERVER_PORT} },`,
    "};",
    "",
  ].join("\n");
  writeFileSync(join(folder.path, "evo-auth.server.mjs"), options);
  return folder;
}

// ---- the stack ----

/** What the server's cases use of a running stack. Nothing here carries a secret. */
export interface ServerStack {
  /** http://localhost:3010. */
  readonly origin: string;
  /** The fake GitHub the app's own GitHub provider signs people in with. */
  readonly github: FakeGithub;
  /** The fake GitHub the hub signs people in with. */
  readonly hubGithub: FakeGithub;
  /** Seconds each part of the start took, for the report. */
  readonly timings: Readonly<Record<string, number>>;
  /** What the non-loopback bind check tried. */
  readonly bindCheck: string;
  /** What the three servers have written, scrubbed. */
  serverOutput(): string;
  /**
   * Stops the app's evo-auth-server, confirms its port is closed, and starts it again on the same database file.
   * Windows cannot send another process SIGTERM, so the stop ends the process as a crash would and its runner lease
   * stays held until it expires: the new server is started again while it refuses for that lease, as an operator
   * would retry. Resolves with the seconds the restart took.
   */
  restartAuthServer(): Promise<number>;
  /**
   * Test-only: sets secondFactor.required in the copy's shared config module and restarts the app's evo-auth-server on
   * it (the app's dev server reloads the module itself); false puts the example's setting (enabled, not required) back.
   */
  requireSecondFactor(required: boolean): Promise<void>;
  /**
   * Test-only: lists these user ids in admins.userIds in the copy's shared config module and restarts the app's
   * evo-auth-server on it (the app's dev server reloads the module itself), as an operator would; an empty list puts the
   * example's empty list back. The two-step setting requireSecondFactor last set is kept.
   */
  listAdmins(userIds: readonly string[]): Promise<void>;
  /**
   * Removes a user's second factor with the server's own command, evo-auth-server users second-factor remove, run in
   * the copy's folder as an operator would. Rejects with the command's output, scrubbed.
   */
  removeSecondFactor(userId: string): Promise<string>;
  /**
   * Starts a rotation of the second-factor key as an operator does (REQ-0210, docs/rotating-secrets.md): the app's
   * evo-auth-server gets EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS set to the key's value and a new EVO_AUTH_SECOND_FACTOR_KEY,
   * and is restarted on them.
   */
  rotateSecondFactorKey(): Promise<void>;
  /**
   * Runs evo-auth-server second-factor reseal in the copy's folder, with the server's environment, as an operator would
   * (REQ-0212). Resolves with its exit code and its output, scrubbed.
   */
  resealSecondFactors(): Promise<{ readonly code: number; readonly output: string }>;
  /** Ends the rotation: removes EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS and restarts the app's evo-auth-server. */
  dropPreviousSecondFactorKey(): Promise<void>;
  /**
   * Test-only: which key each stored value of the user's second factor opens under, the secret first and then each
   * backup code: "current", "previous" or "neither". Read from the server's database file and opened here with the keys
   * the stack made; no value leaves the stack.
   */
  secondFactorKeysOf(userId: string): Promise<string[]>;
  /**
   * Test-only: deletes every row of the app's evo-auth-server rateLimits table, so the next case starts with no request
   * counted against any bucket, as it would alone on a new stack. Every case reaches the app from 127.0.0.1, so without
   * it each bucket counted per client address (email_sign_up allows 10 sign-ups an hour) is shared by all of a worker's
   * cases.
   */
  clearRateLimits(): void;
  /** Stops everything this stack started, confirms each process is gone and its ports are closed, and removes its folders. */
  stop(): Promise<void>;
}

/** The environment a server gets: this process's, without anything of evo-auth, Vite, Convex or the runner, plus these. */
function serverEnvironment(values: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name)) env[name] = value;
  return Object.assign(env, { NO_COLOR: "1" }, values);
}

/** One server of the stack, as far as it has started. */
interface Part {
  readonly name: "app dev server" | "evo-auth-server" | "hub evo-auth-server";
  readonly port: number;
  options: StartOptions | undefined;
  server: ManagedServer | undefined;
  /** Whether it reached ready since the last confirmed stop, so its port must close. */
  ready: boolean;
}

/**
 * The AES key core derives from a second-factor key: HKDF-SHA-256 with the salt evo-auth and the label
 * evo-auth/v1/second-factor-secret. Written here with WebCrypto, so the stack reads which key a value is under without
 * reaching into core's internals.
 */
async function secondFactorAesKey(key: string): Promise<CryptoKey> {
  const text = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", Buffer.from(key, "base64url"), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: text.encode("evo-auth"), info: text.encode("evo-auth/v1/second-factor-secret") }, base, 256);
  return crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["decrypt"]);
}

/** Whether a sealed value (12-byte IV, then ciphertext and tag, base64url) opens under `key` with this seal name. */
async function opensUnder(key: CryptoKey, sealName: string, sealed: string): Promise<boolean> {
  const bytes = Buffer.from(sealed, "base64url");
  try {
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: new TextEncoder().encode(sealName) }, key, bytes.subarray(12));
    return true;
  } catch {
    return false;
  }
}

/** How long a restarted server keeps trying while the stopped one's runner lease (30 s) has not expired. */
const LEASE_WAIT_MS = 60_000;

/** Starts the stack. On any failure it stops what it started before it throws, naming the part that failed. */
export async function startServerStack(): Promise<ServerStack> {
  const timings: Record<string, number> = {};
  const github = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  const hubGithub = createFakeGithub({ profile: { id: 4343, login: "lin", name: "Lin Ma", avatar_url: AVATAR_URL } });
  const app: Part = { name: "app dev server", port: SERVER_APP_PORT, options: undefined, server: undefined, ready: false };
  const auth: Part = { name: "evo-auth-server", port: AUTH_SERVER_PORT, options: undefined, server: undefined, ready: false };
  const hub: Part = { name: "hub evo-auth-server", port: HUB_SERVER_PORT, options: undefined, server: undefined, ready: false };
  const parts = [app, auth, hub] as const;
  const folders: Folder[] = [];
  const fakePorts: [string, number][] = [];
  const secrets: string[] = [];
  let stopped = false;

  const scrub = (text: string): string => secrets.reduce((clean, secret) => (secret === "" ? clean : clean.split(secret).join("[secret]")), text);
  const keep = (value: string): string => {
    secrets.push(value);
    return value;
  };

  async function stopPart(part: Part): Promise<void> {
    const server = part.server;
    part.server = undefined;
    if (server !== undefined) await server.stop();
    if (part.ready) {
      if (!(await refuses(part.port))) throw new Error(`port ${part.port} still accepts connections after the ${part.name} stopped`);
      part.ready = false;
    }
  }

  async function startPart(part: Part): Promise<void> {
    if (part.server !== undefined) return;
    const options = part.options;
    if (options === undefined) throw new Error(`the ${part.name} has not been set up`);
    part.server = await startServer(options);
    part.ready = true;
  }

  async function stop(): Promise<void> {
    if (stopped) return;
    stopped = true;
    const problems: string[] = [];
    const attempt = async (what: string, action: () => Promise<void> | void): Promise<void> => {
      try {
        await action();
      } catch (error) {
        problems.push(`${what}: ${scrub(error instanceof Error ? error.message : String(error))}`);
      }
    };
    for (const part of parts) await attempt(part.name, () => stopPart(part));
    await attempt("app's fake GitHub", () => github.stop());
    await attempt("hub's fake GitHub", () => hubGithub.stop());
    for (const folder of folders) await attempt(`scratch folder ${folder.path}`, () => folder.remove());
    for (const [name, port] of fakePorts) {
      await attempt(`${name} port ${port}`, async () => {
        if (!(await refuses(port))) throw new Error("still accepts connections after the stop");
      });
    }
    if (problems.length > 0) throw new Error(`the server stack did not stop cleanly:\n${problems.join("\n")}`);
  }

  // A worker that exits before its fixture's teardown ends what it started, through the handles, and removes its folders.
  const onExit = (): void => {
    for (const part of parts) part.server?.kill();
    for (const folder of folders) {
      try {
        folder.remove();
      } catch {
        // Reported by the next run's leftover check; nothing can be awaited here.
      }
    }
  };
  process.once("exit", onExit);

  /** Runs one named part of the start; a failure is thrown with the part's name in front. */
  async function step<T>(name: string, action: () => Promise<T> | T): Promise<T> {
    const began = Date.now();
    try {
      return await action();
    } catch (error) {
      throw new Error(`${name} did not start: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      timings[name] = Math.round((Date.now() - began) / 100) / 10;
    }
  }

  try {
    const githubUrls = await step("app's fake GitHub", () => github.start());
    fakePorts.push(["app's fake GitHub", Number(new URL(githubUrls.loginBase).port)]);
    const hubUrls = await step("hub's fake GitHub", () => hubGithub.start());
    fakePorts.push(["hub's fake GitHub", Number(new URL(hubUrls.loginBase).port)]);

    // The keys and secrets, made here in memory. The app's server and the app share the public keys, the proxy secret
    // and the webhook secret; the hub has its own keys.
    const variables = await step("keys and folders", async () => {
      const appEnvironment = await newRunEnvironment();
      const hubEnvironment = await newRunEnvironment();
      for (const value of [...secretValues(appEnvironment), ...secretValues(hubEnvironment)]) keep(value);
      const shared = {
        EVO_AUTH_PUBLIC_KEYS: appEnvironment.variables["EVO_AUTH_PUBLIC_KEYS"] ?? "",
        EVO_AUTH_PROXY_SECRET: keep(randomBytes(32).toString("base64url")),
        EVO_AUTH_WEBHOOK_APP_SECRET: keep(`whsec_${randomBytes(32).toString("base64")}`),
      };
      const copy = makeCopy(githubUrls);
      folders.push(copy);
      const hubFolder = makeHubFolder(hubUrls);
      folders.push(hubFolder);
      return {
        copy: copy.path,
        hubFolder: hubFolder.path,
        app: shared,
        auth: <Record<string, string>>{
          ...shared,
          EVO_AUTH_SECRET: appEnvironment.variables["EVO_AUTH_SECRET"] ?? "",
          EVO_AUTH_SIGNING_KEY: appEnvironment.variables["EVO_AUTH_SIGNING_KEY"] ?? "",
          EVO_AUTH_GITHUB_CLIENT_ID: keep(github.clientId),
          EVO_AUTH_GITHUB_CLIENT_SECRET: keep(github.clientSecret),
          EVO_AUTH_PASSWORD_PEPPER: keep(newPepper()),
          EVO_AUTH_SECOND_FACTOR_KEY: keep(newSecondFactorKey()),
        },
        hub: {
          EVO_AUTH_SECRET: hubEnvironment.variables["EVO_AUTH_SECRET"] ?? "",
          EVO_AUTH_SIGNING_KEY: hubEnvironment.variables["EVO_AUTH_SIGNING_KEY"] ?? "",
          EVO_AUTH_PUBLIC_KEYS: hubEnvironment.variables["EVO_AUTH_PUBLIC_KEYS"] ?? "",
          EVO_AUTH_GITHUB_CLIENT_ID: keep(hubGithub.clientId),
          EVO_AUTH_GITHUB_CLIENT_SECRET: keep(hubGithub.clientSecret),
        },
      };
    });

    const listening = (port: number): RegExp => new RegExp(`evo-auth-server is listening on http://127\\.0\\.0\\.1:${port}\\b`);
    auth.options = {
      role: "server stack evo-auth-server",
      command: process.execPath,
      args: [SERVER_BIN, "start"],
      cwd: variables.copy,
      env: serverEnvironment(variables.auth),
      ready: { line: listening(AUTH_SERVER_PORT) },
      readyTimeoutMs: 60_000,
    };
    hub.options = {
      role: "server stack hub evo-auth-server",
      command: process.execPath,
      args: [SERVER_BIN, "start"],
      cwd: variables.hubFolder,
      env: serverEnvironment(variables.hub),
      ready: { line: listening(HUB_SERVER_PORT) },
      readyTimeoutMs: 60_000,
    };
    app.options = {
      role: "server stack app dev server",
      command: process.execPath,
      args: [VITE_BIN, "dev"],
      cwd: variables.copy,
      env: serverEnvironment(variables.app),
      ready: { line: new RegExp(`http://127\\.0\\.0\\.1:${SERVER_APP_PORT}/`) },
      readyTimeoutMs: 120_000,
    };

    // The servers the app relays to and signs in through first, then the app.
    for (const part of [auth, hub, app]) await step(part.name, () => startWhenPortFree(() => startPart(part), { port: part.port }));

    const ports = [...parts.map((part) => part.port), ...fakePorts.map(([, port]) => port)];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    /** Stops the app's evo-auth-server and starts it again on the same database file, waiting out the runner lease. */
    async function restart(): Promise<number> {
      const began = Date.now();
      await stopPart(auth);
      for (;;) {
        try {
          await startPart(auth);
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes("runner_lease") || Date.now() - began > LEASE_WAIT_MS) throw new Error(scrub(message));
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
      return Math.round((Date.now() - began) / 100) / 10;
    }

    /** Sets or removes one of the app's evo-auth-server variables, for its next start. */
    function setAuthVariable(name: string, value: string | undefined): void {
      if (value === undefined) delete variables.auth[name];
      else variables.auth[name] = keep(value);
      auth.options = { ...(auth.options as StartOptions), env: serverEnvironment(variables.auth) };
    }

    /** Runs evo-auth-server with these arguments in the copy's folder and the server's environment. */
    function runServerCommand(args: readonly string[]): Promise<{ code: number; output: string }> {
      return new Promise((resolve) => {
        execFile(process.execPath, [SERVER_BIN, ...args], { cwd: variables.copy, env: serverEnvironment(variables.auth), windowsHide: true, timeout: 120_000 }, (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
          resolve({ code, output: scrub(`${stdout}${stderr}`) });
        });
      });
    }

    // What listAdmins and requireSecondFactor have set in the copy's config module, each kept when the other changes.
    let admins: readonly string[] = [];
    let required = false;
    const rewrite = async (): Promise<void> => {
      const example = readFileSync(join(SERVER_EXAMPLE_DIR, CONFIG_FILE), "utf8");
      writeFileSync(join(variables.copy, CONFIG_FILE), rewrittenConfig(example, admins, required));
      await restart();
    };

    return {
      origin: SERVER_APP_ORIGIN,
      github,
      hubGithub,
      timings,
      bindCheck,
      serverOutput: () => parts.map((part) => `--- ${part.name}\n${scrub(part.server?.output() ?? "(not running)")}`).join("\n"),
      async requireSecondFactor(value) {
        required = value;
        await rewrite();
      },
      async listAdmins(userIds) {
        admins = [...userIds];
        await rewrite();
      },
      removeSecondFactor(userId) {
        return new Promise((resolve, reject) => {
          execFile(
            process.execPath,
            [SERVER_BIN, "users", "second-factor", "remove", userId],
            { cwd: variables.copy, env: serverEnvironment(variables.auth), windowsHide: true, timeout: 60_000 },
            (error, stdout, stderr) => {
              const output = scrub(`${stdout}${stderr}`);
              if (error === null) resolve(output);
              else reject(new Error(`evo-auth-server users second-factor remove failed: ${scrub(error.message)}\n${output}`));
            },
          );
        });
      },
      async rotateSecondFactorKey() {
        setAuthVariable("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS", variables.auth["EVO_AUTH_SECOND_FACTOR_KEY"]);
        setAuthVariable("EVO_AUTH_SECOND_FACTOR_KEY", newSecondFactorKey());
        await restart();
      },
      resealSecondFactors: () => runServerCommand(["second-factor", "reseal"]),
      async dropPreviousSecondFactorKey() {
        setAuthVariable("EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS", undefined);
        await restart();
      },
      async secondFactorKeysOf(userId) {
        const database = new DatabaseSync(join(variables.copy, "data", "evo-auth.sqlite"), { timeout: 10_000, readOnly: true });
        let doc: { secretSealed: string; backupCodeHashes: string[] };
        try {
          const row = database.prepare('SELECT "doc" FROM "secondFactors" WHERE "userId" = ?').get(userId) as { doc: string } | undefined;
          if (row === undefined) throw new Error("the user has no second factor");
          doc = JSON.parse(row.doc) as typeof doc;
        } finally {
          database.close();
        }
        const keys: [string, CryptoKey][] = [];
        for (const [label, name] of [["current", "EVO_AUTH_SECOND_FACTOR_KEY"], ["previous", "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS"]] as const) {
          const value = variables.auth[name];
          if (value !== undefined) keys.push([label, await secondFactorAesKey(value)]);
        }
        const under = async (sealName: string, sealed: string): Promise<string> => {
          for (const [label, key] of keys) if (await opensUnder(key, sealName, sealed)) return label;
          return "neither";
        };
        const found = [await under("second-factor-secret", doc.secretSealed)];
        for (const code of doc.backupCodeHashes) found.push(await under("evo-auth backup code", code));
        return found;
      },
      restartAuthServer: () => restart(),
      clearRateLimits() {
        // The server's own database file (evo-auth.server.mjs: data/evo-auth.sqlite); SQLite lets a second connection
        // write while the server holds the file open, waiting out a lock for up to the timeout.
        const database = new DatabaseSync(join(variables.copy, "data", "evo-auth.sqlite"), { timeout: 10_000 });
        try {
          database.exec('DELETE FROM "rateLimits"');
        } finally {
          database.close();
        }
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
    let cleanup = "";
    try {
      await stop();
    } catch (failure) {
      cleanup = `\n${failure instanceof Error ? failure.message : String(failure)}`;
    }
    process.off("exit", onExit);
    throw new Error(`${scrub(error instanceof Error ? error.message : String(error))}${scrub(cleanup)}`);
  }
}

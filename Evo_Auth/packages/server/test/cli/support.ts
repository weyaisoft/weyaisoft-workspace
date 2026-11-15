// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// Shared support for the evo-auth-server command-line tests: a project folder in the OS's temporary folder (removed
// after the test file) holding a server options file and the database file it names, and a way to run one command line
// the way core's command-line tests do, collecting what it prints and its exit code. A "live" project's options file
// holds a validated config and the environment its secrets are read from, which the test generates in memory; the
// options file reads its options from a registry the test fills, since a file in a temporary folder cannot import the
// workspace's packages. A started server listens on 127.0.0.1 on a port that was free when the test asked for it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach } from "vitest";
import { type AuthConfigInput, type ConfigProvider, validateConfig } from "@evo-auth/core";
import { createSqliteStorage } from "../../src/storage/adapter.js";
import { main, type CliIo } from "../../src/cli/main.js";
import type { WebhookEventType } from "../../src/webhooks/index.js";
import { createFakeProvider, PUBLIC_URL } from "../server/support.js";
import { newSecret } from "../webhooks/support.js";

export { OPTIONS_FILE, loadServerOptions } from "../../src/cli/options.js";

const folders: string[] = [];
const REGISTRY = Symbol.for("evo-auth-server-cli-tests");
type Registry = Map<string, unknown>;
const registry: Registry = ((globalThis as Record<symbol, unknown>)[REGISTRY] ??= new Map()) as Registry;
const registered: string[] = [];

/** The webhook secrets a started server reads from the process's environment, removed again after the test. */
const processVariables: string[] = [];

const running: { stop(): boolean; readonly finished: Promise<number> }[] = [];

afterEach(async () => {
  // A server a test left running, because the test failed before it stopped it, is stopped here.
  for (const server of running.splice(0)) {
    server.stop();
    await server.finished.catch(() => undefined);
  }
  for (const key of registered.splice(0)) registry.delete(key);
  for (const name of processVariables.splice(0)) delete process.env[name];
});

// The folders go once the file's tests are done, after the second connections the tests opened have been closed.
afterAll(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** A new empty folder, removed after the test file. */
export function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "evo-auth-server-cli-"));
  folders.push(folder);
  return folder;
}

/** The text of a minimal valid options file whose database is `databasePath`. */
export function optionsText(databasePath: string): string {
  return `export default { config: {}, database: { path: ${JSON.stringify(databasePath)} }, listen: { port: 3000 } };\n`;
}

/** A project folder: evo-auth.server.mjs naming data.sqlite beside it, and the database file made by the adapter. */
export async function project(): Promise<{ readonly dir: string; readonly database: string }> {
  const dir = newFolder();
  const database = join(dir, "data.sqlite");
  writeFileSync(join(dir, "evo-auth.server.mjs"), optionsText("./data.sqlite"));
  await createSqliteStorage({ path: database }).close();
  return { dir, database };
}

export interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** What a run is given beside the arguments: the environment, and what it does when the process is asked to stop. */
export interface RunExtras {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly onStop?: CliIo["onStop"];
}

/** Runs evo-auth-server with `args` in `cwd`, with `extras`. */
export async function runWith(cwd: string, extras: RunExtras, ...args: string[]): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    cwd,
    env: extras.env ?? {},
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    onStop: extras.onStop ?? (() => () => undefined),
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** Runs evo-auth-server with `args` in `cwd`, with an empty environment. */
export function run(cwd: string, ...args: string[]): Promise<Ran> {
  return runWith(cwd, {}, ...args);
}

// ---- a project that can start ----

let keys: Promise<{ signing: string; publicKeys: string }> | undefined;

function newKeys(): Promise<{ signing: string; publicKeys: string }> {
  keys ??= (async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as Record<string, string>;
    const publicJwk = { kty: jwk["kty"], crv: jwk["crv"], x: jwk["x"], y: jwk["y"] };
    return { signing: JSON.stringify({ ...publicJwk, d: jwk["d"] }), publicKeys: JSON.stringify([publicJwk]) };
  })();
  return keys;
}

/** A free port on 127.0.0.1, asked of the system and released at once. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

export interface LiveOptions {
  /** The endpoints of the webhooks option; each gets a secret in the environment unless it is named in `withoutSecret`. */
  readonly webhooks?: readonly { readonly id: string; readonly url: string; readonly events?: readonly WebhookEventType[] }[];
  readonly withoutSecret?: readonly string[];
  /** Providers enabled beside the fake GitHub, with the variables they read. */
  readonly providers?: readonly ConfigProvider[];
  readonly providerEnv?: Readonly<Record<string, string>>;
  /** The database file to use, when a second project is to share one. A new empty file, made by the adapter, when left out. */
  readonly database?: string;
  readonly port?: number;
  readonly hooks?: Record<string, (...args: never[]) => unknown>;
  /** Settings laid over the project's config. */
  readonly config?: Partial<AuthConfigInput>;
}

export interface LiveProject {
  readonly dir: string;
  readonly database: string;
  readonly port: number;
  /** Every value the environment holds, to prove none is printed. */
  readonly env: Readonly<Record<string, string>>;
}

/** A project whose options file has a validated config, and the environment its secrets are read from. */
export async function liveProject(options: LiveOptions = {}): Promise<LiveProject> {
  const dir = newFolder();
  const database = options.database ?? join(dir, "data.sqlite");
  if (options.database === undefined) await createSqliteStorage({ path: database }).close();
  const port = options.port ?? (await freePort());
  const fake = createFakeProvider();
  const { signing, publicKeys } = await newKeys();
  const env: Record<string, string> = {
    EVO_AUTH_SECRET: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url"),
    EVO_AUTH_SIGNING_KEY: signing,
    EVO_AUTH_PUBLIC_KEYS: publicKeys,
    EVO_AUTH_GITHUB_CLIENT_ID: fake.clientId,
    EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret,
    ...options.providerEnv,
  };
  for (const { id } of options.webhooks ?? []) {
    if (!(options.withoutSecret ?? []).includes(id)) env[`EVO_AUTH_WEBHOOK_${id.toUpperCase()}_SECRET`] = newSecret();
  }
  const key = join(dir, "options");
  registry.set(key, {
    config: validateConfig({ publicUrl: PUBLIC_URL, providers: [fake.provider, ...(options.providers ?? [])], ...options.config }),
    database: { path: database },
    listen: { port },
    trustedProxies: ["127.0.0.1"],
    ...(options.webhooks === undefined ? {} : { webhooks: options.webhooks }),
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
  });
  registered.push(key);
  writeFileSync(join(dir, "evo-auth.server.mjs"), `export default globalThis[Symbol.for("evo-auth-server-cli-tests")].get(${JSON.stringify(key)});\n`);
  return { dir, database, port, env };
}

/** A running `evo-auth-server start`: what it printed, the way to stop it as the signal handler does, and its end. */
export interface Started {
  readonly out: string[];
  readonly err: string[];
  /** Resolves with the port once the listening line is printed, or rejects when the command ended without it. */
  readonly listening: Promise<number>;
  /** Asks it to stop the way SIGTERM does, by calling the handler it registered; false when it registered none. */
  stop(): boolean;
  /** How many handlers are registered and not yet removed. */
  armed(): number;
  readonly finished: Promise<number>;
}

/** Runs `start` in the project without waiting for it to end. The test must stop it. */
export function start(live: LiveProject): Started {
  const out: string[] = [];
  const err: string[] = [];
  const handlers = new Set<() => void>();
  const io: CliIo = {
    cwd: live.dir,
    env: live.env,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    onStop(handler) {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
  };
  // createServer reads each endpoint's secret from the process's own environment, which is where a real start has it.
  for (const [name, value] of Object.entries(live.env)) {
    if (name.startsWith("EVO_AUTH_WEBHOOK_")) {
      process.env[name] = value;
      processVariables.push(name);
    }
  }
  const finished = main(["start"], io);
  const listening = new Promise<number>((resolve, reject) => {
    const timer = setInterval(() => {
      const line = out.find((text) => text.includes("is listening on"));
      if (line !== undefined) {
        clearInterval(timer);
        resolve(Number(/:(\d+),/.exec(line)?.[1]));
      }
    }, 20);
    void finished.then((code) => {
      clearInterval(timer);
      reject(new Error(`start ended with ${code} before it listened: ${err.join(" | ")}`));
    });
  });
  listening.catch(() => undefined);
  const started: Started = {
    out,
    err,
    listening,
    stop() {
      const registered = [...handlers];
      for (const handler of registered) handler();
      return registered.length > 0;
    },
    armed: () => handlers.size,
    finished,
  };
  running.push(started);
  return started;
}

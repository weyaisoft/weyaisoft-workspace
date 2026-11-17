// The stack the Next.js example's browser cases run against (TST-0233, REQ-0222), following ARC-0056's rules as the
// server stack does: every process hidden, on the loopback address only, registered when it starts and stopped through
// its own handle, each port confirmed closed after the stop.
//
//   the app      a scratch copy of examples/nextjs-server on localhost:3010, differing from the example in
//                shared/providers.ts only: githubForTesting() pointed at the fake GitHub, and the breach check off. It
//                runs the example's own custom server (server.mjs) on a production build by default; a case can run
//                it in any of the six setups of TST-0231 (setup()).
//   the server   evo-auth-server start in the copy's folder on 127.0.0.1:3011, reading the example's own options file.
//
// The ports are the server stack's, which never runs at the same time: one Playwright worker, and each stack's fixtures
// are its own. When either port is taken the stack refuses at once with a message naming it (review 19 section 15 A1);
// it never waits for the port. The copy is made under the example's git-ignored .evo-test folder, so Node and Next.js find the packages
// in the example's node_modules, and is removed at the stop. The server's database and the app's users table are written
// inside the copy's data folder.
//
// Next.js's telemetry is off for every next command the stack runs (NEXT_TELEMETRY_DISABLED=1 in each environment,
// before the first). Throwaway keys and secrets are made in memory and reach a child only through its environment;
// output a failing case attaches is scrubbed of them.

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { type FakeGithub, createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { type ManagedServer, REPO_ROOT, type StartOptions, startServer } from "../setup/processes.js";
import { AVATAR_URL, CONFIG_FILE, INHERITED, NO_BREACH_CHECK, newPepper, newSecondFactorKey, refuses, rewrittenConfig, startWhenPortFree, waitForPortFree } from "./stack.js";

export const NEXT_EXAMPLE_DIR = join(REPO_ROOT, "examples", "nextjs-server");
export const NEXT_APP_PORT = 3010;
/** The app is opened as localhost, as its publicUrl names it. */
export const NEXT_APP_ORIGIN = `http://localhost:${NEXT_APP_PORT}`;
export const NEXT_AUTH_PORT = 3011;

// Everything Next.js, the custom server and evo-auth-server read to serve the app. Nothing else is copied.
const APP_ENTRIES = ["package.json", "next.config.mjs", "tsconfig.json", "proxy.ts", "server.mjs", "build.mjs", "evo-auth.server.mjs", "app", "components", "lib", "shared", "server", "styles"] as const;
const SWAPPED_FILE = "shared/providers.ts";

const NEXT_BIN = join(NEXT_EXAMPLE_DIR, "node_modules", "next", "dist", "bin", "next");
const SERVER_BIN = join(NEXT_EXAMPLE_DIR, "node_modules", "@evo-auth", "server", "dist", "cli", "bin.js");

/**
 * The six ways TST-0231 runs the app: the example's custom server on a production build and in development, bare
 * `next dev` under each bundler, and bare `next start` on each bundler's build. Bare next is never how the example runs
 * (its client address would read a forged header), and is used here only to render pages.
 */
export type NextSetup = "custom" | "custom-dev" | "next-dev" | "next-dev-webpack" | "next-start" | "next-start-webpack";
export const NEXT_SETUPS: readonly NextSetup[] = ["custom", "custom-dev", "next-dev", "next-dev-webpack", "next-start", "next-start-webpack"];

/** The bundler whose production build each setup needs, or null for a development server. */
export function buildOf(setup: NextSetup): "turbopack" | "webpack" | null {
  if (setup === "custom" || setup === "next-start") return "turbopack";
  if (setup === "next-start-webpack") return "webpack";
  return null;
}

/** What the server's Next.js cases use of a running stack. Nothing here carries a secret. */
export interface NextStack {
  readonly origin: string;
  readonly github: FakeGithub;
  readonly timings: Readonly<Record<string, number>>;
  readonly bindCheck: string;
  /** The pages warmUp (nextjs-fixtures.ts) loads so a development server has compiled them before a case is timed. */
  readonly warmPages: readonly string[];
  /** Routes warmUp calls with a POST under a development server, each compiled by one request outside any page. */
  readonly warmPosts: readonly { readonly path: string; readonly data?: string }[];
  /** The setup the app runs in now. */
  current(): NextSetup;
  /** Stops the app and starts it in this setup, building first when the setup needs a build the copy does not hold. */
  setup(setup: NextSetup): Promise<void>;
  /**
   * Test-only: lists these user ids in admins.userIds in the copy's shared config module and restarts the app's
   * evo-auth-server on it, as an operator would (the app reads only the public part of the config, which has no admins);
   * an empty list puts the example's empty list back.
   */
  listAdmins(userIds: readonly string[]): Promise<void>;
  /** The types of the auth events recorded for one session, oldest first, read from the server's database file. */
  sessionEvents(sessionId: string): string[];
  serverOutput(): string;
  stop(): Promise<void>;
}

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

function scratchFolder(prefix: string): Folder {
  const base = join(NEXT_EXAMPLE_DIR, ".evo-test");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, prefix));
  return {
    path,
    remove() {
      rmSync(path, { recursive: true, force: true, maxRetries: 30, retryDelay: 500 });
      try {
        rmdirSync(base);
      } catch {
        // Another run's folder is still in it.
      }
    },
  };
}

export function appProviders(github: { readonly loginBase: string; readonly apiBase: string }): string {
  return [
    'import { githubForTesting } from "@evo-auth/core/testing";',
    "",
    `export const providers = [githubForTesting({ loginBase: ${JSON.stringify(github.loginBase)}, apiBase: ${JSON.stringify(github.apiBase)} })];`,
    NO_BREACH_CHECK,
    "",
  ].join("\n");
}

/** The copy of the example; refused if it differs from the example in anything but its providers module. */
function makeCopy(github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const copy = scratchFolder("next-app-");
  for (const entry of APP_ENTRIES) cpSync(join(NEXT_EXAMPLE_DIR, entry), join(copy.path, entry), { recursive: true });
  writeFileSync(join(copy.path, SWAPPED_FILE), appProviders(github));
  const differing = differingFiles(NEXT_EXAMPLE_DIR, copy.path);
  if (differing.join() !== SWAPPED_FILE) {
    copy.remove();
    throw new Error(`the copy of the example must differ from it in ${SWAPPED_FILE} only; it differs in: ${differing.join(", ") || "nothing"}`);
  }
  return copy;
}

export function environment(values: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name) && !name.startsWith("NEXT_")) env[name] = value;
  return Object.assign(env, { NO_COLOR: "1", NEXT_TELEMETRY_DISABLED: "1" }, values);
}

/** Runs `next build` in the copy, hidden; rejects with the build's last lines, scrubbed. nextBin is the example's own next. */
export function build(cwd: string, bundler: "turbopack" | "webpack", env: NodeJS.ProcessEnv, scrub: (text: string) => string, nextBin: string = NEXT_BIN): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [nextBin, "build", ...(bundler === "webpack" ? ["--webpack"] : [])],
      { cwd, env, windowsHide: true, timeout: 600_000, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) resolve();
        else reject(new Error(`next build (${bundler}) failed: ${scrub(error.message)}\n${scrub(`${stdout}${stderr}`).split("\n").slice(-40).join("\n")}`));
      },
    );
  });
}

/** The command that runs the app in a setup, and the output line that says it is ready. nextBin is the example's own next. */
export function appCommand(setup: NextSetup, nextBin: string = NEXT_BIN): { args: string[]; ready: RegExp } {
  const custom = /listening on http:\/\/127\.0\.0\.1:3010\//;
  const bare = /Ready in/;
  const where = ["--port", String(NEXT_APP_PORT), "--hostname", "127.0.0.1"];
  switch (setup) {
    case "custom":
      return { args: ["server.mjs"], ready: custom };
    case "custom-dev":
      return { args: ["server.mjs", "--dev"], ready: custom };
    case "next-dev":
      return { args: [nextBin, "dev", ...where], ready: bare };
    case "next-dev-webpack":
      return { args: [nextBin, "dev", "--webpack", ...where], ready: bare };
    case "next-start":
    case "next-start-webpack":
      return { args: [nextBin, "start", ...where], ready: bare };
  }
}

/** Starts the stack. On any failure it stops what it started before it throws, naming the part that failed. */
/** Throws at once, naming the port, when something on a loopback address accepts a connection on it. */
async function refuseIfTaken(port: number): Promise<void> {
  try {
    await waitForPortFree(port, { limitMs: 0, log: () => undefined });
  } catch (error) {
    throw new Error(
      `the Next.js stack needs port ${port}, and it is taken (${error instanceof Error ? error.message : String(error)}). ` +
        `The stack shares ports ${NEXT_APP_PORT} and ${NEXT_AUTH_PORT} with the TanStack server stack (server-stack.ts): ` +
        "run the nextjs-*.spec.ts files in a run of their own, without the server-*.spec.ts files, and stop whatever else holds the port.",
    );
  }
}

export async function startNextStack(): Promise<NextStack> {
  await refuseIfTaken(NEXT_APP_PORT);
  await refuseIfTaken(NEXT_AUTH_PORT);
  const timings: Record<string, number> = {};
  const github = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  const secrets: string[] = [];
  const folders: Folder[] = [];
  let githubPort: number | undefined;
  let app: ManagedServer | undefined;
  let auth: ManagedServer | undefined;
  let appReady = false;
  let authReady = false;
  let currentSetup: NextSetup = "custom";
  let built: "turbopack" | "webpack" | null = null;
  let stopped = false;

  const scrub = (text: string): string => secrets.reduce((clean, secret) => (secret === "" ? clean : clean.split(secret).join("[secret]")), text);
  const keep = (value: string): string => {
    secrets.push(value);
    return value;
  };

  async function stopApp(): Promise<void> {
    const server = app;
    app = undefined;
    if (server !== undefined) await server.stop();
    if (appReady) {
      if (!(await refuses(NEXT_APP_PORT))) throw new Error(`port ${NEXT_APP_PORT} still accepts connections after the app stopped`);
      appReady = false;
    }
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
    await attempt("app", stopApp);
    await attempt("evo-auth-server", async () => {
      const server = auth;
      auth = undefined;
      if (server !== undefined) await server.stop();
      if (authReady && !(await refuses(NEXT_AUTH_PORT))) throw new Error(`port ${NEXT_AUTH_PORT} still accepts connections after the stop`);
    });
    await attempt("fake GitHub", () => github.stop());
    for (const folder of folders) await attempt(`scratch folder ${folder.path}`, () => folder.remove());
    if (githubPort !== undefined) {
      const port = githubPort;
      await attempt(`fake GitHub port ${port}`, async () => {
        if (!(await refuses(port))) throw new Error("still accepts connections after the stop");
      });
    }
    if (problems.length > 0) throw new Error(`the Next.js stack did not stop cleanly:\n${problems.join("\n")}`);
  }

  const onExit = (): void => {
    app?.kill();
    auth?.kill();
    for (const folder of folders) {
      try {
        folder.remove();
      } catch {
        // Reported by the next run's leftover check; nothing can be awaited here.
      }
    }
  };
  process.once("exit", onExit);

  async function step<T>(name: string, action: () => Promise<T> | T): Promise<T> {
    const began = Date.now();
    try {
      return await action();
    } catch (error) {
      throw new Error(`${name} did not start: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      timings[name] = (timings[name] ?? 0) + Math.round((Date.now() - began) / 100) / 10;
    }
  }

  try {
    const urls = await step("fake GitHub", () => github.start());
    githubPort = Number(new URL(urls.loginBase).port);

    const variables = await step("keys and folders", async () => {
      const run = await newRunEnvironment();
      for (const value of secretValues(run)) keep(value);
      const shared = {
        EVO_AUTH_PUBLIC_KEYS: run.variables["EVO_AUTH_PUBLIC_KEYS"] ?? "",
        EVO_AUTH_PROXY_SECRET: keep(randomBytes(32).toString("base64url")),
        EVO_AUTH_WEBHOOK_APP_SECRET: keep(`whsec_${randomBytes(32).toString("base64")}`),
      };
      const copy = makeCopy(urls);
      folders.push(copy);
      return {
        copy: copy.path,
        app: shared,
        auth: {
          ...shared,
          EVO_AUTH_SECRET: run.variables["EVO_AUTH_SECRET"] ?? "",
          EVO_AUTH_SIGNING_KEY: run.variables["EVO_AUTH_SIGNING_KEY"] ?? "",
          EVO_AUTH_GITHUB_CLIENT_ID: keep(github.clientId),
          EVO_AUTH_GITHUB_CLIENT_SECRET: keep(github.clientSecret),
          EVO_AUTH_PASSWORD_PEPPER: keep(newPepper()),
          EVO_AUTH_SECOND_FACTOR_KEY: keep(newSecondFactorKey()),
        },
      };
    });

    const authOptions: StartOptions = {
      role: "next stack evo-auth-server",
      command: process.execPath,
      args: [SERVER_BIN, "start"],
      cwd: variables.copy,
      env: environment(variables.auth),
      ready: { line: new RegExp(`evo-auth-server is listening on http://127\\.0\\.0\\.1:${NEXT_AUTH_PORT}\\b`) },
      readyTimeoutMs: 60_000,
    };

    async function runIn(setup: NextSetup): Promise<void> {
      await stopApp();
      const needs = buildOf(setup);
      if (needs !== null && built !== needs) {
        await step(`next build (${needs})`, () => build(variables.copy, needs, environment(variables.app), scrub));
        built = needs;
      }
      const command = appCommand(setup);
      await step(`app (${setup})`, () =>
        startWhenPortFree(
          async () => {
            app = await startServer({
              role: `next stack app (${setup})`,
              command: process.execPath,
              args: command.args,
              cwd: variables.copy,
              env: environment(variables.app),
              ready: { line: command.ready },
              readyTimeoutMs: 180_000,
            });
            appReady = true;
          },
          { port: NEXT_APP_PORT, limitMs: 0 },
        ),
      );
      currentSetup = setup;
    }

    await step("evo-auth-server", () =>
      startWhenPortFree(
        async () => {
          auth = await startServer(authOptions);
          authReady = true;
        },
        { port: NEXT_AUTH_PORT, limitMs: 0 },
      ),
    );
    await runIn("custom");

    const ports = [NEXT_APP_PORT, NEXT_AUTH_PORT, githubPort];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    /** Stops evo-auth-server and starts it again on the same database file, waiting out the runner lease. */
    async function restartAuth(): Promise<void> {
      const began = Date.now();
      const server = auth;
      auth = undefined;
      if (server !== undefined) await server.stop();
      if (!(await refuses(NEXT_AUTH_PORT))) throw new Error(`port ${NEXT_AUTH_PORT} still accepts connections after evo-auth-server stopped`);
      for (;;) {
        try {
          auth = await startServer(authOptions);
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes("runner_lease") || Date.now() - began > 60_000) throw new Error(scrub(message));
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
    }

    return {
      origin: NEXT_APP_ORIGIN,
      github,
      timings,
      bindCheck,
      warmPages: ["/", "/sign-in", "/sign-up", "/protected", "/users", "/profile"],
      // Any status will do (401: no session; the receiver refuses an unsigned delivery; 400: not a message).
      warmPosts: [{ path: "/auth/token" }, { path: "/webhooks/evo-auth", data: "{}" }, { path: "/dev/mailbox", data: "{}" }],
      current: () => currentSetup,
      async listAdmins(userIds) {
        const example = readFileSync(join(NEXT_EXAMPLE_DIR, CONFIG_FILE), "utf8");
        writeFileSync(join(variables.copy, CONFIG_FILE), rewrittenConfig(example, userIds, false));
        await restartAuth();
      },
      setup: (setup) => (setup === currentSetup && app !== undefined ? Promise.resolve() : runIn(setup)),
      sessionEvents(sessionId) {
        const database = new DatabaseSync(join(variables.copy, "data", "evo-auth.sqlite"), { readOnly: true });
        try {
          // Each row holds its fields as JSON in the doc column; only indexed fields have columns of their own.
          const rows = database.prepare('SELECT "doc" FROM "authEvents" ORDER BY "seq"').all() as { doc: string }[];
          return rows
            .map((row) => JSON.parse(row.doc) as { sessionId?: unknown; type?: unknown })
            .filter((doc) => doc.sessionId === sessionId)
            .map((doc) => String(doc.type));
        } finally {
          database.close();
        }
      },
      serverOutput: () => [`--- app (${currentSetup})\n${scrub(app?.output() ?? "(not running)")}`, `--- evo-auth-server\n${scrub(auth?.output() ?? "(not running)")}`].join("\n"),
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

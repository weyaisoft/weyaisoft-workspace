// The stack the Next.js example on Convex's browser cases run against (TST-0233, TST-0236, REQ-0223), in the shape of
// nextjs-stack.ts and with the same interface (NextStack), so the same spec files run against either example. Every
// process hidden, on the loopback address only, registered when it starts and stopped through its own handle, each port
// confirmed closed after the stop:
//
//   the app       a scratch copy of examples/nextjs-convex on localhost:3010, differing from the example in
//                 shared/providers.ts only: githubForTesting() pointed at the fake GitHub, and the breach check off. It
//                 runs the example's own custom server (server.mjs) on a production build by default; a case can run it in
//                 any of the six setups of TST-0231 (setup()).
//   the backend   the pinned local Convex backend (the local-backend suite's own helpers), on 127.0.0.1 with ports of its
//                 own. No Convex login, account or cloud deployment. The copy's functions are deployed to it with the
//                 Convex command line, as an operator does.
//
// The app's port is the other Next.js stack's, which never runs at the same time (one Playwright worker): when it is taken
// the stack refuses at once with a message naming the port (review 19 section 15 A1); it never waits for it. The copy is
// made under the example's git-ignored .evo-test folder, so Node and Next.js find the packages in the example's
// node_modules, and is removed at the stop. Next.js's telemetry is off for every next command (NEXT_TELEMETRY_DISABLED=1).
// Throwaway keys and secrets are made in memory and reach a child only through its environment or standard input; output a
// failing case attaches is scrubbed of them.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { Run } from "../../../packages/convex/test/local-backend/harness/backend.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { REPO_ROOT, recordStarted, startServer } from "../setup/processes.js";
import { NEXT_APP_ORIGIN, NEXT_APP_PORT, type NextSetup, type NextStack, appCommand, appProviders, build, buildOf, environment } from "./nextjs-stack.js";
import { AVATAR_URL, CLI_MAIN, CONFIG_FILE, type AttemptParts, attemptStopper, cliEnvironment, deployCopy, newPepper, newSecondFactorKey, refuses, rewrittenConfig, startWhenPortFree, waitForPortFree } from "./stack.js";

/** The two Next.js examples the browser cases run against. */
export type NextExample = "server" | "convex";

export const NEXT_CONVEX_EXAMPLE_DIR = join(REPO_ROOT, "examples", "nextjs-convex");

// Everything Next.js, the custom server and the Convex command line read to serve the app. Nothing else is copied.
const APP_ENTRIES = ["package.json", "next.config.mjs", "tsconfig.json", "proxy.ts", "server.mjs", "build.mjs", "app", "components", "convex", "lib", "shared", "server", "styles"] as const;
const SWAPPED_FILE = "shared/providers.ts";

const NEXT_BIN = join(NEXT_CONVEX_EXAMPLE_DIR, "node_modules", "next", "dist", "bin", "next");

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

/** A scratch copy of the example under its own git-ignored .evo-test folder; refused if it differs in more than providers. */
function makeCopy(github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const base = join(NEXT_CONVEX_EXAMPLE_DIR, ".evo-test");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, "next-convex-app-"));
  const folder: Folder = {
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
  for (const entry of APP_ENTRIES) cpSync(join(NEXT_CONVEX_EXAMPLE_DIR, entry), join(path, entry), { recursive: true });
  writeFileSync(join(path, SWAPPED_FILE), appProviders(github));
  const differing = differingFiles(NEXT_CONVEX_EXAMPLE_DIR, path);
  if (differing.join() !== SWAPPED_FILE) {
    folder.remove();
    throw new Error(`the copy of the example must differ from it in ${SWAPPED_FILE} only; it differs in: ${differing.join(", ") || "nothing"}`);
  }
  return folder;
}

/** Throws at once, naming the port, when something on a loopback address accepts a connection on it. */
async function refuseIfTaken(port: number): Promise<void> {
  try {
    await waitForPortFree(port, { limitMs: 0, log: () => undefined });
  } catch (error) {
    throw new Error(
      `the Next.js on Convex stack needs port ${port}, and it is taken (${error instanceof Error ? error.message : String(error)}). ` +
        `The stack shares port ${NEXT_APP_PORT} with the other Next.js stack and the TanStack server stack: ` +
        "run the nextjs-*.spec.ts files of one example in a run of their own, and stop whatever else holds the port.",
    );
  }
}

/** Starts the stack. On any failure it stops what it started before it throws, naming the part that failed. */
export async function startNextConvexStack(): Promise<NextStack> {
  await refuseIfTaken(NEXT_APP_PORT);
  const timings: Record<string, number> = {};
  const github = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  let run: Run | undefined;
  let copy: Folder | undefined;
  let githubPort = 0;
  let backendPort = 0;
  let sitePort = 0;
  let currentSetup: NextSetup = "custom";
  let built: "turbopack" | "webpack" | null = null;

  const parts: AttemptParts = {
    app: undefined,
    appReady: false,
    appPort: NEXT_APP_PORT,
    get run() {
      return run;
    },
    get copy() {
      return copy;
    },
    fake: github,
    // This stack has no second provider.
    oidcFake: { stop: async () => undefined },
    get ports() {
      return [
        ["convex backend", backendPort],
        ["convex site proxy", sitePort],
        ["fake GitHub", githubPort],
      ] as const;
    },
    stops: [],
  };
  const stopper = attemptStopper(parts);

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

    const active = await step("convex backend", async () => {
      run = new Run();
      const backend = await run.startBackend();
      backendPort = Number(new URL(run.cloudUrl).port);
      sitePort = Number(new URL(run.siteUrl).port);
      recordStarted("convex backend", [{ pid: backend.pid, ppid: 0, name: "convex-local-backend.exe", created: backend.created, image: backend.image, commandLine: "" }]);
      return run;
    });

    const proxySecret = randomBytes(32).toString("base64url");
    active.keepSecret(proxySecret);
    const publicKeys = await step("deployment environment", async () => {
      const environmentValues = await newRunEnvironment();
      // The deployment's credentials for the provider are the fake's, so each token exchange succeeds.
      const variables: Record<string, string> = {
        ...environmentValues.variables,
        EVO_AUTH_GITHUB_CLIENT_ID: github.clientId,
        EVO_AUTH_GITHUB_CLIENT_SECRET: github.clientSecret,
        EVO_AUTH_PASSWORD_PEPPER: newPepper(),
        EVO_AUTH_SECOND_FACTOR_KEY: newSecondFactorKey(),
      };
      for (const value of [...secretValues(environmentValues), ...Object.values(variables)]) active.keepSecret(value);
      for (const [name, value] of Object.entries(variables)) await active.setEnv(name, value);
      return variables["EVO_AUTH_PUBLIC_KEYS"] ?? "";
    });

    const folder = await step("copy and deploy", async () => {
      const made = makeCopy(urls);
      copy = made;
      await deployCopy(active, made.path);
      return made;
    });

    // The app holds the public key set and the proxy secret, and the two Convex addresses: the browser's client address
    // (written into a production build, so a build needs it) and the HTTP actions address the /auth route relays to.
    const appEnvironment = {
      EVO_AUTH_PUBLIC_KEYS: publicKeys,
      EVO_AUTH_PROXY_SECRET: proxySecret,
      NEXT_PUBLIC_CONVEX_URL: active.cloudUrl,
      CONVEX_SITE_URL: active.siteUrl,
    };
    const scrub = (text: string): string => active.scrub(text);
    const nextBin = NEXT_BIN;

    async function stopApp(): Promise<void> {
      const server = parts.app;
      parts.app = undefined;
      if (server !== undefined) await server.stop();
      if (parts.appReady) {
        if (!(await refuses(NEXT_APP_PORT))) throw new Error(`port ${NEXT_APP_PORT} still accepts connections after the app stopped`);
        parts.appReady = false;
      }
    }

    async function runIn(setup: NextSetup): Promise<void> {
      await stopApp();
      const needs = buildOf(setup);
      if (needs !== null && built !== needs) {
        await step(`next build (${needs})`, () => build(folder.path, needs, environment(appEnvironment), scrub, nextBin));
        built = needs;
      }
      const command = appCommand(setup, nextBin);
      await step(`app (${setup})`, () =>
        startWhenPortFree(
          async () => {
            parts.app = await startServer({
              role: `next convex stack app (${setup})`,
              command: process.execPath,
              args: command.args,
              cwd: folder.path,
              env: environment(appEnvironment),
              ready: { line: command.ready },
              readyTimeoutMs: 180_000,
            });
            parts.appReady = true;
          },
          { port: NEXT_APP_PORT, limitMs: 0 },
        ),
      );
      currentSetup = setup;
    }

    await runIn("custom");

    const ports = [NEXT_APP_PORT, backendPort, sitePort, githubPort];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    return {
      origin: NEXT_APP_ORIGIN,
      github,
      timings,
      bindCheck,
      // The pages the three spec files visit. /admin is left out on purpose: warming it under a development server breaks
      // the password sign-in case until the cause of the rebuild is settled (review 19 section 17, Q3).
      warmPages: ["/", "/sign-in", "/sign-up", "/protected", "/profile"],
      // Only the auth route has a route of its own to compile: the development mailbox is read from Convex by the page.
      warmPosts: [{ path: "/auth/token" }],
      current: () => currentSetup,
      async listAdmins(userIds) {
        writeFileSync(join(folder.path, CONFIG_FILE), rewrittenConfig(readFileSync(join(NEXT_CONVEX_EXAMPLE_DIR, CONFIG_FILE), "utf8"), userIds, false));
        await deployCopy(active, folder.path);
      },
      setup: (setup) => (setup === currentSetup && parts.app !== undefined ? Promise.resolve() : runIn(setup)),
      sessionEvents(sessionId) {
        // The component's authEvents table, read with the Convex command line as a developer would. Synchronous, as the
        // standalone stack's read of its database file is: a short command that runs hidden and ends.
        let output: string;
        try {
          output = execFileSync(process.execPath, [CLI_MAIN, "data", "authEvents", "--component", "evoauth", "--limit", "1000", "--format", "jsonLines"], {
            cwd: folder.path,
            env: cliEnvironment(active),
            windowsHide: true,
            encoding: "utf8",
            timeout: 120_000,
            maxBuffer: 64 * 1024 * 1024,
          });
        } catch (error) {
          throw active.scrubbed(`convex data authEvents failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
        }
        return output
          .split("\n")
          .filter((line) => line.trim().startsWith("{"))
          .map((line) => JSON.parse(line) as { sessionId?: unknown; type?: unknown; at?: number })
          .filter((event) => event.sessionId === sessionId)
          .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
          .map((event) => String(event.type));
      },
      serverOutput: () => `--- app (${currentSetup})\n${scrub(parts.app?.output() ?? "(not running)")}`,
      async stop() {
        try {
          await stopper.stop();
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

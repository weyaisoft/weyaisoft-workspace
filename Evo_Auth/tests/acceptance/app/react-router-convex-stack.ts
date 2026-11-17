// The stack the React Router example on Convex's browser cases run against (TST-0247, REQ-0231, ARC-0160), in the shape of
// react-router-stack.ts and with the same interface (RouterStack), so the same spec files run against either example.
// Every process hidden, on the loopback address only, registered when it starts and stopped through its own handle, each
// port confirmed closed after the stop:
//
//   the app       a scratch copy of examples/react-router-convex served by its own server.ts on 127.0.0.1:3010, opened as
//                 localhost:3010, differing from the example in these files only, each checked against the example when the
//                 copy is made: shared/providers.ts (githubForTesting() pointed at the fake GitHub, and the breach check
//                 off, as every stack), app/routes.ts (the probe routes of react-router-stack.ts) and the probe routes
//                 themselves. It runs on a production build by default; a case can run it on the development server.
//   the backend   the pinned local Convex backend (the local-backend suite's own helpers), on 127.0.0.1 with ports of its
//                 own. No Convex login, account or cloud deployment. The copy's functions are deployed to it with the
//                 Convex command line, as an operator does.
//
// Two setups only, "production" and "dev". The basename and nginx setups of the standalone-server stack rewrite the
// example's config and server, and a rewritten config is a deployment of the Convex functions again: the Convex stack
// does not run them, and the project that selects it leaves those cases out (playwright.config.ts).
//
// The app's port is the other React Router stack's, which never runs at the same time (one Playwright worker): when it is
// taken the stack refuses at once with a message naming the port; it never waits for it. The Convex backend takes ports of
// its own, so a run of this stack needs no port the server stack holds apart from 3010. The copy is made under the
// example's git-ignored .evo-test folder, so Node and Vite find the packages in the example's node_modules, and is removed
// at the stop. Throwaway keys and secrets are made in memory and reach a child only through its environment or standard
// input; output a failing case attaches is scrubbed of them.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Run } from "../../../packages/convex/test/local-backend/harness/backend.js";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { REPO_ROOT, recordStarted, startServer } from "../setup/processes.js";
import {
  PROBE_FILES,
  PROBE_ROUTES,
  RR_APP_ORIGIN,
  RR_APP_PORT,
  RR_BIN,
  type RouterSetup,
  type RouterStack,
  appProviders,
  environment,
  isDevelopment,
  rewriteIn,
  run as runCommand,
} from "./react-router-stack.js";
import { AVATAR_URL, CLI_MAIN, CONFIG_FILE, type AttemptParts, attemptStopper, cliEnvironment, deployCopy, newPepper, newSecondFactorKey, refuses, rewrittenConfig, startWhenPortFree, waitForPortFree } from "./stack.js";

/** The two React Router examples the browser cases run against. */
export type RouterExample = "server" | "convex";

/** The setups the Convex stack runs the app in. */
export const CONVEX_SETUPS: readonly RouterSetup[] = ["production", "dev"];

export const RR_CONVEX_EXAMPLE_DIR = join(REPO_ROOT, "examples", "react-router-convex");

// Everything React Router, server.ts and the Convex command line read to serve the app. Nothing else is copied. tsconfig.json
// stays out: it extends ../../tsconfig.base.json, which is not there from the copy's folder, and the build's transforms
// find the example's own tsconfig.json above the copy instead.
const APP_ENTRIES = ["package.json", "react-router.config.ts", "vite.config.ts", "server.ts", "app", "convex", "server", "shared"] as const;
const SWAPPED_FILE = "shared/providers.ts";
/** The pages warmUp loads under a development server, so Vite has compiled each before a case is timed. */
const WARM_PAGES = ["/", "/sign-in", "/sign-up", "/protected", "/profile", "/organization", "/settings", "/admin", "/mailbox", "/probe/streamed", "/probe/account", "/nope"] as const;

function filesUnder(root: string, entry: string, into: Map<string, string>): void {
  const path = join(root, entry);
  if (!existsSync(path)) return;
  if (statSync(path).isDirectory()) {
    for (const child of readdirSync(path)) filesUnder(root, `${entry}/${child}`, into);
  } else {
    into.set(entry, createHash("sha256").update(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).digest("hex"));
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

/** A scratch copy of the example under its own git-ignored .evo-test folder; refused if it differs in more than the swaps. */
function makeCopy(github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const base = join(RR_CONVEX_EXAMPLE_DIR, ".evo-test");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, "rr-convex-app-"));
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
  try {
    for (const entry of APP_ENTRIES) cpSync(join(RR_CONVEX_EXAMPLE_DIR, entry), join(path, entry), { recursive: true });
    writeFileSync(join(path, SWAPPED_FILE), appProviders(github));
    for (const [file, text] of Object.entries(PROBE_FILES)) writeFileSync(join(path, file), text);
    rewriteIn(path, PROBE_ROUTES);
    const allowed = [...new Set([SWAPPED_FILE, ...Object.keys(PROBE_FILES), ...PROBE_ROUTES.map((rewrite) => rewrite.file)])].sort();
    const differing = differingFiles(RR_CONVEX_EXAMPLE_DIR, path);
    if (differing.join() !== allowed.join()) {
      throw new Error(`the copy of the example must differ from it in ${allowed.join(", ")} only; it differs in: ${differing.join(", ") || "nothing"}`);
    }
    return folder;
  } catch (error) {
    folder.remove();
    throw error;
  }
}

/** Throws at once, naming the port, when something on a loopback address accepts a connection on it. */
async function refuseIfTaken(port: number): Promise<void> {
  try {
    await waitForPortFree(port, { limitMs: 0, log: () => undefined });
  } catch (error) {
    throw new Error(
      `the React Router on Convex stack needs port ${port}, and it is taken (${error instanceof Error ? error.message : String(error)}). ` +
        `The stack shares port ${RR_APP_PORT} with the React Router server stack (react-router-stack.ts), the TanStack server stack and the Next.js stacks: ` +
        "run the react-router-*.spec.ts files of one example in a run of their own, and stop whatever else holds the port.",
    );
  }
}

/** Starts the stack. On any failure it stops what it started before it throws, naming the part that failed. */
export async function startRouterConvexStack(): Promise<RouterStack> {
  await refuseIfTaken(RR_APP_PORT);
  const timings: Record<string, number> = {};
  const github = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  let backend: Run | undefined;
  let copy: Folder | undefined;
  let githubPort = 0;
  let backendPort = 0;
  let sitePort = 0;
  let currentSetup: RouterSetup = "production";
  let built = false;

  const parts: AttemptParts = {
    app: undefined,
    appReady: false,
    appPort: RR_APP_PORT,
    get run() {
      return backend;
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
    backend?.registry.killAllNow();
    try {
      backend?.removeFolder();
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
      backend = new Run();
      const started = await backend.startBackend();
      backendPort = Number(new URL(backend.cloudUrl).port);
      sitePort = Number(new URL(backend.siteUrl).port);
      recordStarted("convex backend", [{ pid: started.pid, ppid: 0, name: "convex-local-backend.exe", created: started.created, image: started.image, commandLine: "" }]);
      return backend;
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

    // The app server holds the public key set and the proxy secret, and the two Convex addresses: the deployment's API
    // address, which the root loader hands to the browser's Convex client, and its HTTP actions address, which the app's
    // /auth route relays to.
    const appEnvironment = {
      EVO_AUTH_PUBLIC_KEYS: publicKeys,
      EVO_AUTH_PROXY_SECRET: proxySecret,
      CONVEX_URL: active.cloudUrl,
      CONVEX_SITE_URL: active.siteUrl,
    };
    const scrub = (text: string): string => active.scrub(text);

    async function stopApp(): Promise<void> {
      const server = parts.app;
      parts.app = undefined;
      if (server !== undefined) await server.stop();
      if (parts.appReady) {
        if (!(await refuses(RR_APP_PORT))) throw new Error(`port ${RR_APP_PORT} still accepts connections after the app stopped`);
        parts.appReady = false;
      }
    }

    async function runIn(setup: RouterSetup): Promise<void> {
      if (!CONVEX_SETUPS.includes(setup)) throw new Error(`the React Router on Convex stack runs the "production" and "dev" setups only, not "${setup}"`);
      await stopApp();
      const development = isDevelopment(setup);
      if (!development && !built) {
        await step("react-router build", () => runCommand(process.execPath, [RR_BIN, "build"], folder.path, environment({ NODE_ENV: "production" }), scrub, "react-router build"));
        built = true;
      }
      const args = development ? ["--conditions=development", "server.ts", "--dev"] : ["server.ts"];
      await step(`app (${setup})`, () =>
        startWhenPortFree(
          async () => {
            parts.app = await startServer({
              role: `react router convex stack app (${setup})`,
              command: process.execPath,
              args,
              cwd: folder.path,
              env: environment(appEnvironment),
              ready: { line: new RegExp(`listening on http://127\\.0\\.0\\.1:${RR_APP_PORT}/`) },
              readyTimeoutMs: 180_000,
            });
            parts.appReady = true;
          },
          { port: RR_APP_PORT, limitMs: 0 },
        ),
      );
      currentSetup = setup;
    }

    await runIn("production");

    const ports = [RR_APP_PORT, backendPort, sitePort, githubPort];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    return {
      origin: RR_APP_ORIGIN,
      github,
      timings,
      bindCheck,
      // The Convex example has no webhook receiver and no mailbox intake: its mailbox is read from Convex by the page.
      warmPages: WARM_PAGES,
      warmPosts: ["/auth/token"],
      current: () => currentSetup,
      base: () => "",
      setup: (setup) => (setup === currentSetup && parts.app !== undefined ? Promise.resolve() : runIn(setup)),
      rootChunk() {
        const assets = join(folder.path, "build", "client", "assets");
        const name = readdirSync(assets).find((file) => /^root-[\w-]+\.js$/.test(file));
        if (name === undefined) throw new Error(`no root chunk in ${assets}`);
        return { name, text: readFileSync(join(assets, name), "utf8") };
      },
      async listAdmins(userIds) {
        writeFileSync(join(folder.path, CONFIG_FILE), rewrittenConfig(readFileSync(join(RR_CONVEX_EXAMPLE_DIR, CONFIG_FILE), "utf8").replace(/\r\n/g, "\n"), userIds, false));
        await deployCopy(active, folder.path);
      },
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

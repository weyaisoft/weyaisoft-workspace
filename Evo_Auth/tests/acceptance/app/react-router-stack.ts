// The stack the React Router example's browser cases run against (TST-0244, REQ-0231, ARC-0160), following ARC-0056's
// rules as the Next.js and server stacks do: every process hidden, on the loopback address only, registered when it
// starts and stopped through its own handle, each port confirmed closed after the stop.
//
//   the app      a scratch copy of examples/react-router-server served by its own server.ts on 127.0.0.1:3010, opened as
//                localhost:3010. It runs on a production build by default; a case can run it in any of the setups below
//                (setup()).
//   the server   evo-auth-server start in the copy's folder on 127.0.0.1:3011, reading the copy's own options file.
//   nginx        only in the two nginx setups (check 9, R7): TLS on 127.0.0.1:8443 in front of the app, with a
//                certificate made for the run. It needs nginx and openssl on the machine, so those cases run in the VM.
//
// The copy differs from the example in these files only, each checked against the example when the copy is made:
//   shared/providers.ts      githubForTesting() pointed at the fake GitHub, and the breach check off (as every stack).
//   app/routes.ts            three probe routes added, for cases the example's own pages do not reach: a readAuth
//                            loader a fetcher loads (check 4, the guide's app/routes/me.ts), a page with a deferred
//                            value (check 6), and a requireAuth page holding UserProfile (check 12's deletion).
//   app/routes/probe-*.ts(x) the three probe routes.
// and, in the setups that need their own build of the example (review 22 section 8: checks 5 and 9 each need one):
//   basename                 react-router.config.ts gets basename "/app"; shared/auth-config.ts gets publicUrl and
//                            basePath under /app/auth with signInUrl /app/sign-in and afterSignOutUrl /app, and the
//                            mailbox under /app;
//                            server/settings.ts gets the webhook under /app.
//   nginx, nginx-off         shared/auth-config.ts gets publicUrl https://localhost:8443/auth and loses the development
//                            cookie mode, which refuses an https publicUrl. In "nginx", server/app.ts sets trust proxy to
//                            nginx's own address and reads X-Real-IP, which nginx overwrites (the guide's recipe); in
//                            "nginx-off" server/app.ts stays the example's (trust proxy off, the socket's address).
//
// The ports are the server stack's and the Next.js stack's, which never run at the same time: one Playwright worker, and
// each stack's fixtures are its own. When a port is taken the stack refuses at once with a message naming it; it never
// waits for the port. The copies are made under the example's git-ignored .evo-test folder, so Node and Vite find the
// packages in the example's node_modules, and are removed at the stop. Throwaway keys and secrets are made in memory and
// reach a child only through its environment; output a failing case attaches is scrubbed of them.

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { type FakeGithub, createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { type ManagedServer, REPO_ROOT, type StartOptions, startServer } from "../setup/processes.js";
import { AVATAR_URL, CONFIG_FILE, INHERITED, NO_BREACH_CHECK, newPepper, newSecondFactorKey, refuses, rewrittenConfig, startWhenPortFree, waitForPortFree } from "./stack.js";

export const RR_EXAMPLE_DIR = join(REPO_ROOT, "examples", "react-router-server");
export const RR_APP_PORT = 3010;
/** The app is opened as localhost, as its publicUrl names it. */
export const RR_APP_ORIGIN = `http://localhost:${RR_APP_PORT}`;
export const RR_AUTH_PORT = 3011;
/** nginx's TLS port in the two nginx setups, and the plain port it answers 204 on once it is up. */
export const RR_NGINX_PORT = 8443;
const NGINX_READY_PORT = 8444;
export const RR_NGINX_ORIGIN = `https://localhost:${RR_NGINX_PORT}`;
/** The basename of the basename setup. */
export const RR_BASENAME = "/app";

// Everything React Router, server.ts and evo-auth-server read to serve the app. Nothing else is copied. tsconfig.json
// stays out: it extends ../../tsconfig.base.json, which is not there from the copy's folder, and the build's transforms
// find the example's own tsconfig.json above the copy instead.
const APP_ENTRIES = ["package.json", "react-router.config.ts", "vite.config.ts", "server.ts", "evo-auth.server.mjs", "app", "server", "shared"] as const;

export const RR_BIN = join(RR_EXAMPLE_DIR, "node_modules", "@react-router", "dev", "bin.cjs");
const SERVER_BIN = join(RR_EXAMPLE_DIR, "node_modules", "@evo-auth", "server", "dist", "cli", "bin.js");

/**
 * The ways the cases run the app: the example's server.ts on a production build ("production") and in development
 * ("dev", Node with --conditions=development, D4); under the basename /app ("basename", check 5), built and in
 * development; and for https://localhost:8443 behind nginx, with trust proxy bounded to nginx ("nginx", built, and
 * "nginx-dev") and off ("nginx-off", built), check 9. Review 22 section 8 runs the development server for checks 5 and 9
 * too, in Chromium.
 */
export type RouterSetup = "production" | "dev" | "basename" | "basename-dev" | "nginx" | "nginx-dev" | "nginx-off";

/** Whether a setup runs the development server (server.ts --dev) rather than a production build. */
export function isDevelopment(setup: RouterSetup): boolean {
  return setup === "dev" || setup.endsWith("-dev");
}

/** The copy each setup runs from: setups that share a copy share its build and its database. */
type Variant = "plain" | "basename" | "https";
function variantOf(setup: RouterSetup): Variant {
  if (setup.startsWith("basename")) return "basename";
  if (setup.startsWith("nginx")) return "https";
  return "plain";
}

// ---- the probe routes, added to every copy ----

/** The guide's readAuth resource route (docs/react-router.md, app/routes/me.ts), for check 4's fetcher load. */
const PROBE_ME = `import { type LoaderFunctionArgs, data } from "react-router";

import { evo } from "../lib/auth.server.js";

export async function loader(args: LoaderFunctionArgs) {
  const auth = await evo.readAuth(args);
  if (auth.state !== "signed-in") return data(null, { status: 401 });
  return { name: auth.user.name };
}
`;

/** A page whose loader hands back a value that resolves after the shell, streamed in a later script (check 6). */
const PROBE_STREAMED = `import { type ReactNode, Suspense } from "react";
import { Await } from "react-router";

export function loader() {
  const later = new Promise<string>((resolve) => setTimeout(() => resolve("The streamed value"), 400));
  return { now: "The shell value", later };
}

export default function Streamed({ loaderData }: { readonly loaderData: { readonly now: string; readonly later: Promise<string> } }): ReactNode {
  return (
    <>
      <h1>Streamed</h1>
      <p className="probe-now">{loaderData.now}</p>
      <Suspense fallback={<p className="probe-waiting">Waiting</p>}>
        <Await resolve={loaderData.later}>{(value: string) => <p className="probe-later">{value}</p>}</Await>
      </Suspense>
    </>
  );
}
`;

/** A page requireAuth protects that holds UserProfile, so its Delete account runs on a requireAuth page (check 12). */
const PROBE_ACCOUNT = `import { SignedIn, UserProfile } from "@evo-auth/react";
import type { ReactNode } from "react";
import type { LoaderFunctionArgs } from "react-router";

import { evo } from "../lib/auth.server.js";

export async function loader(args: LoaderFunctionArgs) {
  await evo.requireAuth(args);
  return null;
}

export default function Account(): ReactNode {
  return (
    <>
      <h1>Account</h1>
      <SignedIn>
        <UserProfile />
      </SignedIn>
    </>
  );
}
`;

export const PROBE_FILES: Readonly<Record<string, string>> = {
  "app/routes/probe-me.ts": PROBE_ME,
  "app/routes/probe-streamed.tsx": PROBE_STREAMED,
  "app/routes/probe-account.tsx": PROBE_ACCOUNT,
};

/** One exact replacement in a file of the copy; refused when the example no longer holds the text it replaces. */
export interface Rewrite {
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

export const PROBE_ROUTES: readonly Rewrite[] = [
  {
    file: "app/routes.ts",
    from: '    route("*", "routes/not-found.tsx"),\n',
    to: '    route("probe/streamed", "routes/probe-streamed.tsx"),\n    route("probe/account", "routes/probe-account.tsx"),\n    route("*", "routes/not-found.tsx"),\n',
  },
  { file: "app/routes.ts", from: '  route("auth/*", "routes/auth.ts"),\n', to: '  route("probe/me", "routes/probe-me.ts"),\n  route("auth/*", "routes/auth.ts"),\n' },
];

const BASENAME_REWRITES: readonly Rewrite[] = [
  { file: "react-router.config.ts", from: "export default { ssr: true } satisfies Config;", to: `export default { ssr: true, basename: "${RR_BASENAME}" } satisfies Config;` },
  {
    file: "shared/auth-config.ts",
    from: '  publicUrl: "http://localhost:3010/auth",\n',
    to: `  publicUrl: "http://localhost:3010${RR_BASENAME}/auth",\n  basePath: "${RR_BASENAME}/auth",\n  signInUrl: "${RR_BASENAME}/sign-in",\n  afterSignOutUrl: "${RR_BASENAME}",\n`,
  },
  { file: "shared/auth-config.ts", from: 'devMailboxSender("http://localhost:3010")', to: `devMailboxSender("http://localhost:3010${RR_BASENAME}")` },
  { file: "server/settings.ts", from: 'url: "http://localhost:3010/webhooks/evo-auth"', to: `url: "http://localhost:3010${RR_BASENAME}/webhooks/evo-auth"` },
];

const HTTPS_REWRITES: readonly Rewrite[] = [
  { file: "shared/auth-config.ts", from: '  publicUrl: "http://localhost:3010/auth",\n', to: `  publicUrl: "${RR_NGINX_ORIGIN}/auth",\n` },
  { file: "shared/auth-config.ts", from: "  cookies: { devMode: true },\n", to: "" },
];

/** server/app.ts behind nginx: trust proxy bounded to nginx's address, and the client address from X-Real-IP. */
const TRUSTED_PROXY_REWRITES: readonly Rewrite[] = [
  { file: "server/app.ts", from: 'app.set("trust proxy", false);', to: 'app.set("trust proxy", "127.0.0.1");' },
  { file: "server/app.ts", from: 'context.set(clientAddressContext, req.socket.remoteAddress ?? "");', to: 'context.set(clientAddressContext, String(req.headers["x-real-ip"] ?? ""));' },
];

export function rewriteIn(root: string, rewrites: readonly Rewrite[]): void {
  for (const { file, from, to } of rewrites) {
    const path = join(root, file);
    const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
    if (!text.includes(from)) throw new Error(`the example's ${file} no longer holds ${JSON.stringify(from)}, which the stack rewrites`);
    writeFileSync(path, text.replace(from, to));
  }
}

function rewritesOf(variant: Variant): readonly Rewrite[] {
  return [...PROBE_ROUTES, ...(variant === "basename" ? BASENAME_REWRITES : variant === "https" ? HTTPS_REWRITES : [])];
}

// ---- the copy ----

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

function scratchFolder(prefix: string): Folder {
  const base = join(RR_EXAMPLE_DIR, ".evo-test");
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

/** A copy of the example for a variant; refused when it differs from the example in any file the variant does not name. */
function makeCopy(variant: Variant, github: { readonly loginBase: string; readonly apiBase: string }): Folder {
  const copy = scratchFolder(`rr-${variant}-`);
  try {
    for (const entry of APP_ENTRIES) cpSync(join(RR_EXAMPLE_DIR, entry), join(copy.path, entry), { recursive: true });
    // The example's own build output and route types are never part of a copy: each copy builds its own.
    writeFileSync(join(copy.path, "shared/providers.ts"), appProviders(github));
    for (const [file, text] of Object.entries(PROBE_FILES)) writeFileSync(join(copy.path, file), text);
    const rewrites = rewritesOf(variant);
    rewriteIn(copy.path, rewrites);
    const allowed = [...new Set(["shared/providers.ts", ...Object.keys(PROBE_FILES), ...rewrites.map((rewrite) => rewrite.file)])].sort();
    const differing = differingFiles(RR_EXAMPLE_DIR, copy.path);
    if (differing.join() !== allowed.join()) {
      throw new Error(`the ${variant} copy of the example must differ from it in ${allowed.join(", ")} only; it differs in: ${differing.join(", ") || "nothing"}`);
    }
    return copy;
  } catch (error) {
    copy.remove();
    throw error;
  }
}

export function environment(values: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name)) env[name] = value;
  return Object.assign(env, { NO_COLOR: "1" }, values);
}

/** Runs a command hidden; rejects with its last lines, scrubbed. */
export function run(command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv, scrub: (text: string) => string, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env, windowsHide: true, timeout: 600_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error === null) resolve();
      else reject(new Error(`${what} failed: ${scrub(error.message)}\n${scrub(`${stdout}${stderr}`).split("\n").slice(-40).join("\n")}`));
    });
  });
}

/** The first file named `name` on PATH, or null. */
function onPath(name: string): string | null {
  for (const folder of [...(process.env["PATH"] ?? "").split(delimiter), "/usr/sbin", "/usr/local/sbin"]) {
    if (folder === "") continue;
    const path = join(folder, name);
    if (existsSync(path)) return path;
  }
  return null;
}

/** Whether nginx and openssl are on this machine: the two nginx setups need both. */
export function nginxAvailable(): boolean {
  return onPath("nginx") !== null && onPath("openssl") !== null;
}

/** The nginx config of check 9: TLS on 8443 in front of the app, overwriting the forwarding headers on every request. */
function nginxConfig(folder: string): string {
  const at = (name: string): string => join(folder, name).replace(/\\/g, "/");
  return `worker_processes 1;
pid ${at("nginx.pid")};
error_log stderr;
daemon off;
events { worker_connections 64; }
http {
  access_log off;
  client_body_temp_path ${at("body")};
  proxy_temp_path ${at("proxy")};
  fastcgi_temp_path ${at("fastcgi")};
  uwsgi_temp_path ${at("uwsgi")};
  scgi_temp_path ${at("scgi")};
  server {
    listen 127.0.0.1:${NGINX_READY_PORT};
    location / { return 204; }
  }
  server {
    listen 127.0.0.1:${RR_NGINX_PORT} ssl;
    server_name localhost;
    ssl_certificate ${at("cert.pem")};
    ssl_certificate_key ${at("key.pem")};
    location / {
      proxy_pass http://127.0.0.1:${RR_APP_PORT};
      proxy_http_version 1.1;
      proxy_buffering off;
      proxy_set_header Host $host:$server_port;
      proxy_set_header X-Forwarded-Host $host:$server_port;
      proxy_set_header X-Forwarded-Proto https;
      proxy_set_header X-Forwarded-For $remote_addr;
      proxy_set_header X-Real-IP $remote_addr;
    }
  }
}
`;
}

/** What the React Router cases use of a running stack. Nothing here carries a secret. */
export interface RouterStack {
  /** The origin the browser opens in the current setup: localhost:3010, or nginx's https origin. */
  readonly origin: string;
  readonly github: FakeGithub;
  readonly timings: Readonly<Record<string, number>>;
  readonly bindCheck: string;
  /** The pages warmUp (react-router-fixtures.ts) loads under a development server; the example's own list when left out. */
  readonly warmPages?: readonly string[];
  /** The resource routes warmUp calls with a POST under a development server; the example's own list when left out. */
  readonly warmPosts?: readonly string[];
  /** The setup the app runs in now. */
  current(): RouterSetup;
  /** The base path pages sit under in the current setup: "" or the basename. */
  base(): string;
  /** Stops the app and starts it in this setup, building first when the setup's copy holds no build yet. */
  setup(setup: RouterSetup): Promise<void>;
  /** The built root chunk of the current setup's copy (build/client/assets/root-*.js), as text. */
  rootChunk(): { readonly name: string; readonly text: string };
  /** Test-only: lists these user ids in admins.userIds in the copy's config and restarts evo-auth-server on it. */
  listAdmins(userIds: readonly string[]): Promise<void>;
  /** The types of the auth events recorded for one session, oldest first, read from the server's database file. */
  sessionEvents(sessionId: string): string[];
  serverOutput(): string;
  stop(): Promise<void>;
}

/** Throws at once, naming the port, when something on a loopback address accepts a connection on it. */
async function refuseIfTaken(port: number): Promise<void> {
  try {
    await waitForPortFree(port, { limitMs: 0, log: () => undefined });
  } catch (error) {
    throw new Error(
      `the React Router stack needs port ${port}, and it is taken (${error instanceof Error ? error.message : String(error)}). ` +
        `The stack shares ports ${RR_APP_PORT} and ${RR_AUTH_PORT} with the TanStack server stack (server-stack.ts) and the Next.js stack (nextjs-stack.ts): ` +
        "run the react-router-*.spec.ts files in a run of their own, without the server-*.spec.ts and nextjs-*.spec.ts files, and stop whatever else holds the port.",
    );
  }
}

/** Starts the stack. On any failure it stops what it started before it throws, naming the part that failed. */
export async function startRouterStack(): Promise<RouterStack> {
  await refuseIfTaken(RR_APP_PORT);
  await refuseIfTaken(RR_AUTH_PORT);
  const timings: Record<string, number> = {};
  const github = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  const secrets: string[] = [];
  const folders: Folder[] = [];
  const copies = new Map<Variant, { readonly folder: Folder; built: boolean }>();
  let githubPort: number | undefined;
  let app: ManagedServer | undefined;
  let auth: ManagedServer | undefined;
  let nginx: ManagedServer | undefined;
  let appReady = false;
  let authReady = false;
  let nginxReady = false;
  let authVariant: Variant | undefined;
  let currentSetup: RouterSetup = "production";
  let stopped = false;

  const scrub = (text: string): string => secrets.reduce((clean, secret) => (secret === "" ? clean : clean.split(secret).join("[secret]")), text);
  const keep = (value: string): string => {
    secrets.push(value);
    return value;
  };

  async function stopNginx(): Promise<void> {
    const server = nginx;
    nginx = undefined;
    if (server !== undefined) await server.stop();
    if (nginxReady) {
      for (const port of [RR_NGINX_PORT, NGINX_READY_PORT]) if (!(await refuses(port))) throw new Error(`port ${port} still accepts connections after nginx stopped`);
      nginxReady = false;
    }
  }

  async function stopApp(): Promise<void> {
    await stopNginx();
    const server = app;
    app = undefined;
    if (server !== undefined) await server.stop();
    if (appReady) {
      if (!(await refuses(RR_APP_PORT))) throw new Error(`port ${RR_APP_PORT} still accepts connections after the app stopped`);
      appReady = false;
    }
  }

  async function stopAuth(): Promise<void> {
    const server = auth;
    auth = undefined;
    if (server !== undefined) await server.stop();
    if (authReady) {
      if (!(await refuses(RR_AUTH_PORT))) throw new Error(`port ${RR_AUTH_PORT} still accepts connections after evo-auth-server stopped`);
      authReady = false;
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
    await attempt("evo-auth-server", stopAuth);
    await attempt("fake GitHub", () => github.stop());
    for (const folder of folders) await attempt(`scratch folder ${folder.path}`, () => folder.remove());
    if (githubPort !== undefined) {
      const port = githubPort;
      await attempt(`fake GitHub port ${port}`, async () => {
        if (!(await refuses(port))) throw new Error("still accepts connections after the stop");
      });
    }
    if (problems.length > 0) throw new Error(`the React Router stack did not stop cleanly:\n${problems.join("\n")}`);
  }

  const onExit = (): void => {
    nginx?.kill();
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

    const variables = await step("keys", async () => {
      const runEnvironment = await newRunEnvironment();
      for (const value of secretValues(runEnvironment)) keep(value);
      const shared = {
        EVO_AUTH_PUBLIC_KEYS: runEnvironment.variables["EVO_AUTH_PUBLIC_KEYS"] ?? "",
        EVO_AUTH_PROXY_SECRET: keep(randomBytes(32).toString("base64url")),
        EVO_AUTH_WEBHOOK_APP_SECRET: keep(`whsec_${randomBytes(32).toString("base64")}`),
      };
      return {
        app: shared,
        auth: {
          ...shared,
          EVO_AUTH_SECRET: runEnvironment.variables["EVO_AUTH_SECRET"] ?? "",
          EVO_AUTH_SIGNING_KEY: runEnvironment.variables["EVO_AUTH_SIGNING_KEY"] ?? "",
          EVO_AUTH_GITHUB_CLIENT_ID: keep(github.clientId),
          EVO_AUTH_GITHUB_CLIENT_SECRET: keep(github.clientSecret),
          EVO_AUTH_PASSWORD_PEPPER: keep(newPepper()),
          EVO_AUTH_SECOND_FACTOR_KEY: keep(newSecondFactorKey()),
        },
      };
    });

    function copyFor(variant: Variant): { readonly folder: Folder; built: boolean } {
      let copy = copies.get(variant);
      if (copy === undefined) {
        const folder = makeCopy(variant, urls);
        folders.push(folder);
        copy = { folder, built: false };
        copies.set(variant, copy);
      }
      return copy;
    }

    const authOptions = (cwd: string): StartOptions => ({
      role: "react router stack evo-auth-server",
      command: process.execPath,
      args: [SERVER_BIN, "start"],
      cwd,
      env: environment(variables.auth),
      ready: { line: new RegExp(`evo-auth-server is listening on http://127\\.0\\.0\\.1:${RR_AUTH_PORT}\\b`) },
      readyTimeoutMs: 60_000,
    });

    /** Stops evo-auth-server and starts it again in a copy's folder, waiting out the runner lease of the same database. */
    async function restartAuth(variant: Variant): Promise<void> {
      const began = Date.now();
      await stopAuth();
      const options = authOptions(copyFor(variant).folder.path);
      for (;;) {
        try {
          await startWhenPortFree(
            async () => {
              auth = await startServer(options);
              authReady = true;
            },
            { port: RR_AUTH_PORT, limitMs: 0 },
          );
          authVariant = variant;
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!message.includes("runner_lease") || Date.now() - began > 60_000) throw new Error(scrub(message));
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
    }

    async function startNginx(folder: string): Promise<void> {
      const nginxBin = onPath("nginx");
      const openssl = onPath("openssl");
      if (nginxBin === null || openssl === null) throw new Error("the nginx setups need nginx and openssl on this machine; they run in the VM (R7)");
      await refuseIfTaken(RR_NGINX_PORT);
      await refuseIfTaken(NGINX_READY_PORT);
      const place = join(folder, "nginx");
      mkdirSync(place, { recursive: true });
      if (!existsSync(join(place, "cert.pem"))) {
        await run(
          openssl,
          ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(place, "key.pem"), "-out", join(place, "cert.pem"), "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
          place,
          environment({}),
          scrub,
          "openssl req",
        );
      }
      writeFileSync(join(place, "nginx.conf"), nginxConfig(place));
      nginx = await startServer({
        role: "react router stack nginx",
        command: nginxBin,
        args: ["-p", place, "-c", join(place, "nginx.conf"), "-e", "stderr"],
        cwd: place,
        env: environment({}),
        ready: { url: `http://127.0.0.1:${NGINX_READY_PORT}/` },
        readyTimeoutMs: 30_000,
      });
      nginxReady = true;
    }

    async function runIn(setup: RouterSetup): Promise<void> {
      await stopApp();
      const variant = variantOf(setup);
      const copy = copyFor(variant);
      if (variant === "https") {
        // The two nginx setups share the https copy's build; only server/app.ts differs, which server.ts loads at start.
        const appFile = join(copy.folder.path, "server", "app.ts");
        writeFileSync(appFile, readFileSync(join(RR_EXAMPLE_DIR, "server", "app.ts"), "utf8").replace(/\r\n/g, "\n"));
        if (setup !== "nginx-off") rewriteIn(copy.folder.path, TRUSTED_PROXY_REWRITES);
      }
      if (authVariant !== variant) await step(`evo-auth-server (${variant})`, () => restartAuth(variant));
      const development = isDevelopment(setup);
      if (!development && !copy.built) {
        await step(`react-router build (${variant})`, () => run(process.execPath, [RR_BIN, "build"], copy.folder.path, environment({ NODE_ENV: "production" }), scrub, `react-router build (${variant})`));
        copy.built = true;
      }
      const args = development ? ["--conditions=development", "server.ts", "--dev"] : ["server.ts"];
      await step(`app (${setup})`, () =>
        startWhenPortFree(
          async () => {
            app = await startServer({
              role: `react router stack app (${setup})`,
              command: process.execPath,
              args,
              cwd: copy.folder.path,
              env: environment(variables.app),
              ready: { line: new RegExp(`listening on http://127\\.0\\.0\\.1:${RR_APP_PORT}/`) },
              readyTimeoutMs: 180_000,
            });
            appReady = true;
          },
          { port: RR_APP_PORT, limitMs: 0 },
        ),
      );
      if (variant === "https") await step(`nginx (${setup})`, () => startNginx(copy.folder.path));
      currentSetup = setup;
    }

    await runIn("production");

    const ports = [RR_APP_PORT, RR_AUTH_PORT, githubPort];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    const currentCopy = (): string => copyFor(variantOf(currentSetup)).folder.path;

    return {
      get origin() {
        return variantOf(currentSetup) === "https" ? RR_NGINX_ORIGIN : RR_APP_ORIGIN;
      },
      github,
      timings,
      bindCheck,
      current: () => currentSetup,
      base: () => (variantOf(currentSetup) === "basename" ? RR_BASENAME : ""),
      setup: (setup) => (setup === currentSetup && app !== undefined ? Promise.resolve() : runIn(setup)),
      rootChunk() {
        const assets = join(currentCopy(), "build", "client", "assets");
        const name = readdirSync(assets).find((file) => /^root-[\w-]+\.js$/.test(file));
        if (name === undefined) throw new Error(`no root chunk in ${assets}`);
        return { name, text: readFileSync(join(assets, name), "utf8") };
      },
      async listAdmins(userIds) {
        const variant = variantOf(currentSetup);
        const example = readFileSync(join(RR_EXAMPLE_DIR, CONFIG_FILE), "utf8").replace(/\r\n/g, "\n");
        const path = join(currentCopy(), CONFIG_FILE);
        writeFileSync(path, rewrittenConfig(example, userIds, false));
        const rewrites = rewritesOf(variant).filter((rewrite) => rewrite.file === CONFIG_FILE);
        rewriteIn(currentCopy(), rewrites);
        await restartAuth(variant);
      },
      sessionEvents(sessionId) {
        const database = new DatabaseSync(join(currentCopy(), "data", "evo-auth.sqlite"), { readOnly: true });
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
      serverOutput: () =>
        [
          `--- app (${currentSetup})\n${scrub(app?.output() ?? "(not running)")}`,
          `--- evo-auth-server\n${scrub(auth?.output() ?? "(not running)")}`,
          ...(nginx === undefined ? [] : [`--- nginx\n${scrub(nginx.output())}`]),
        ].join("\n"),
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

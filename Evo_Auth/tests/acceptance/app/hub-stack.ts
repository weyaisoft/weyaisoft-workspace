// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0107 REQ-0108 REQ-0109 REQ-0110 REQ-0111 REQ-0112 REQ-0113 ARC-0025 ARC-0050 ARC-0054 ARC-0055 ARC-0056 TST-0103 TST-0104 TST-0105
// The stack the shared sign-in server's acceptance cases run against (ARC-0056): a real hub and a real app, each a
// scratch copy of the example with its own local Convex backend, both hidden and on the loopback address only. No new
// fake: the hub signs people in with the fake GitHub, and the app's own github() in the fallback copy is a second
// instance of the same fake.
//
//   the hub   the example in hub mode on 127.0.0.1:3001 (so its cookies are separate from the app's): publicUrl
//             http://127.0.0.1:3001/auth, an appId that is not an origin, the exact callback addresses of the two apps
//             (and a second one of the first app's, for a refusal case) in hub.allowedClients, and
//             the fake GitHub as its one provider, or for the sign-in page's cases ("github-and-acme") the fake GitHub
//             and the fake OIDC provider second, as oidc() with second-provider.spec.ts's id and label. Passkeys, which
//             the example turns on, stay on at the hub only for the passkey cases (hubPasskeys); otherwise they are
//             off, so a one-provider hub still sends an authorize request straight to its provider. Its copy differs
//             from the example in shared/auth-config.ts and shared/providers.ts only; the dev server is the example's
//             own, given --port 3001.
//   the app   the example on localhost:3000, whose providers are evoHub({ url }) alone, with no provider variable on
//             its deployment ("hub-only"), or evoHub() beside githubForTesting() ("hub-and-github"), for the migration
//             and fallback cases. Passkeys are off in it: they live at the hub, and a client app shows nothing new.
//             Its copy differs from the example in shared/auth-config.ts (passkeys off) and shared/providers.ts only.
//   the second app   with "hub-only" and a one-provider hub only: another copy whose only provider is evoHub({ url }), on localhost:3002 with
//             its own backend and no provider variable, so one hub user can sign in to two apps on two origins. Cookies
//             are told apart by host, not by port, so this copy also sets cookies.prefix ("evotwo"): its cookies never
//             share a name with the first app's on localhost. Its copy differs in shared/auth-config.ts (publicUrl, the
//             prefix and passkeys off) and shared/providers.ts.
//
// Every long-lived process is registered when it starts and stopped through its own handle, as stack.ts does: each
// dev server through the harness registry of tests/acceptance/setup/processes.ts, each backend through its run's
// registry and entered in the run's registry too, so the run's teardown confirms it is gone. A part that does not start
// fails the start with a message naming that part, after everything already started is stopped. Throwaway values are
// made in memory and reach a child only through its environment or its standard input.

import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkLoopbackOnly } from "../../../packages/convex/test/local-backend/harness/bind-check.js";
import { Run } from "../../../packages/convex/test/local-backend/harness/backend.js";
import { newRunEnvironment, secretValues } from "../../../packages/convex/test/local-backend/harness/environment.js";
import { type FakeGithub, createFakeGithub } from "../../../packages/core/test-support/fake-github.js";
import { type FakeOidc, type FakeOidcUrls, createFakeOidc } from "../../../packages/core/test-support/fake-oidc.js";
import { type ManagedServer, type StartOptions, recordStarted, startServer } from "../setup/processes.js";
import {
  APP_ENTRIES,
  APP_ORIGIN,
  APP_PORT,
  AVATAR_URL,
  CONFIG_FILE,
  EXAMPLE_DIR,
  INHERITED,
  NO_BREACH_CHECK,
  OIDC_AVATAR_URL,
  OIDC_PROVIDER,
  SWAPPED_FILE,
  VITE_BIN,
  deployCopy,
  differingFiles,
  newPepper,
  newSecondFactorKey,
  refuses,
  startWhenPortFree,
} from "./stack.js";

/** The hub's address: 127.0.0.1, so its cookies never meet the app's on localhost. */
export const HUB_PORT = 3001;
export const HUB_ORIGIN = `http://127.0.0.1:${HUB_PORT}`;
/** The hub's publicUrl, which is the url an app gives evoHub(). */
export const HUB_URL = `${HUB_ORIGIN}/auth`;
/** The hub's appId: a name, never an origin, as hub mode requires (ARC-0050). */
export const HUB_APP_ID = "evo-hub-acceptance";
/** The app's provider id and button label for the hub: evoHub()'s defaults. */
export const HUB_PROVIDER = { id: "evo", label: "Evo" } as const;
/** The app's callback for the hub provider, the redirect_uri it sends the hub and repeats at the token endpoint. */
export const APP_HUB_CALLBACK = `${APP_ORIGIN}/auth/${HUB_PROVIDER.id}/callback`;
/**
 * A second address the hub lists for the app, which the app never uses: a code bound to it is a code the app's own
 * token request, repeating APP_HUB_CALLBACK, cannot redeem (hub-refusals.spec.ts case 2). Nothing on the app serves it.
 */
export const APP_OTHER_CALLBACK = `${APP_ORIGIN}/elsewhere/callback`;

/** The second app (hub-only stacks): its port, origin and cookie prefix. */
export const SECOND_APP_PORT = 3002;
export const SECOND_APP_ORIGIN = `http://localhost:${SECOND_APP_PORT}`;
export const SECOND_APP_COOKIE_PREFIX = "evotwo";

/**
 * The exact callback addresses the hub sends codes to (review 14 section 16.3): each app's {publicUrl}/evo/callback on
 * its own port, and the first app's second address.
 */
export const HUB_ALLOWED_CLIENTS = [APP_HUB_CALLBACK, APP_OTHER_CALLBACK, `${SECOND_APP_ORIGIN}/auth/${HUB_PROVIDER.id}/callback`] as const;

/** Which copy of the app runs on port 3000. */
export type HubAppKind = "hub-only" | "hub-and-github";

/** The hub's providers: the fake GitHub alone, or for the sign-in page's cases the fake OIDC provider beside it. */
export type HubProviders = "github" | "github-and-acme";

/** The example's text the hub's copy rewrites in shared/auth-config.ts, and what it becomes. */
const EXAMPLE_PUBLIC_URL = 'publicUrl: "http://localhost:3000/auth",';
const EXAMPLE_INVITATION_URL = 'invitationUrl: "http://localhost:3000/accept-invitation"';
const EXAMPLE_COOKIES = "cookies: { devMode: true },";
const EXAMPLE_PASSKEYS = "passkeys: { enabled: true, signUp: true },";

/** The example's organisation invitation address moved to a copy's own origin, which the product requires of a copy whose publicUrl differs. */
function invitationOn(config: string, origin: string): string {
  if (!config.includes(EXAMPLE_INVITATION_URL)) throw new Error(`the example's ${CONFIG_FILE} no longer holds ${EXAMPLE_INVITATION_URL}`);
  return config.replace(EXAMPLE_INVITATION_URL, `invitationUrl: ${JSON.stringify(`${origin}/accept-invitation`)}`);
}

/** The example's config text with passkeys turned off, for every copy that does not keep them. */
function passkeysOff(config: string): string {
  if (!config.includes(EXAMPLE_PASSKEYS)) throw new Error(`the example's ${CONFIG_FILE} no longer holds ${EXAMPLE_PASSKEYS}`);
  return config.replace(EXAMPLE_PASSKEYS, "passkeys: { enabled: false },");
}
const HUB_SETTINGS = [
  `publicUrl: ${JSON.stringify(HUB_URL)},`,
  `  appId: ${JSON.stringify(HUB_APP_ID)},`,
  `  hub: { enabled: true, allowedClients: ${JSON.stringify(HUB_ALLOWED_CLIENTS)} },`,
].join("\n");

/**
 * The hub's providers, one source line each, written into the hub copy's shared/providers.ts: the fake GitHub, and with
 * the fake OIDC provider's addresses an oidc() provider pointed at it second (its fake and variables are made in
 * startHubStackOnce, beside the hub's GitHub).
 */
function hubProviderLines(github: { readonly loginBase: string; readonly apiBase: string }, oidcUrls: FakeOidcUrls | undefined): readonly string[] {
  const lines = [`githubForTesting({ loginBase: ${JSON.stringify(github.loginBase)}, apiBase: ${JSON.stringify(github.apiBase)} }),`];
  if (oidcUrls === undefined) return lines;
  return [
    ...lines,
    "oidc({",
    `  id: ${JSON.stringify(OIDC_PROVIDER.id)},`,
    `  label: ${JSON.stringify(OIDC_PROVIDER.label)},`,
    `  issuer: ${JSON.stringify(oidcUrls.issuer)},`,
    `  authorizationEndpoint: ${JSON.stringify(oidcUrls.authorizationEndpoint)},`,
    `  tokenEndpoint: ${JSON.stringify(oidcUrls.tokenEndpoint)},`,
    `  jwksUri: ${JSON.stringify(oidcUrls.jwksUri)},`,
    `  userinfoEndpoint: ${JSON.stringify(oidcUrls.userinfoEndpoint)},`,
    "}),",
  ];
}

function providersModule(imports: readonly string[], lines: readonly string[]): string {
  return [...imports, "", "export const providers = [", ...lines.map((line) => `  ${line}`), "];", NO_BREACH_CHECK, ""].join("\n");
}

/** A scratch copy of the example, under its ignored dist folder, with these files written; refused if anything else differs. */
function makeCopy(prefix: string, files: Readonly<Record<string, string>>): { readonly path: string; remove(): void } {
  const base = join(EXAMPLE_DIR, "dist");
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, prefix));
  const remove = (): void => {
    // A server that has just been stopped can hold its files for a moment, so a refused delete is tried again.
    rmSync(path, { recursive: true, force: true, maxRetries: 30, retryDelay: 500 });
    try {
      rmdirSync(base);
    } catch {
      // Another run's folder, or the example's own build, is still in it.
    }
  };
  for (const entry of APP_ENTRIES) cpSync(join(EXAMPLE_DIR, entry), join(path, entry), { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(path, file), text);
  const differing = differingFiles(EXAMPLE_DIR, path);
  const expected = Object.keys(files).sort();
  if (differing.join() !== expected.join()) {
    remove();
    throw new Error(`the ${prefix} copy of the example must differ from it in ${expected.join(", ")} only; it differs in: ${differing.join(", ") || "nothing"}`);
  }
  return { path, remove };
}

/**
 * The hub's copy: hub mode in the config module, with the example's passkeys kept or turned off, and the fake GitHub
 * (and the fake OIDC provider) in the providers module.
 */
function hubFiles(github: { readonly loginBase: string; readonly apiBase: string }, oidcUrls: FakeOidcUrls | undefined, passkeys: boolean): Record<string, string> {
  const example = readFileSync(join(EXAMPLE_DIR, CONFIG_FILE), "utf8");
  if (!example.includes(EXAMPLE_PUBLIC_URL)) throw new Error(`the example's ${CONFIG_FILE} no longer holds ${EXAMPLE_PUBLIC_URL}`);
  const config = invitationOn(example.replace(EXAMPLE_PUBLIC_URL, HUB_SETTINGS), HUB_ORIGIN);
  return {
    [CONFIG_FILE]: passkeys ? config : passkeysOff(config),
    [SWAPPED_FILE]: providersModule(
      [...(oidcUrls === undefined ? [] : ['import { oidc } from "@evo-auth/core";']), 'import { githubForTesting } from "@evo-auth/core/testing";'],
      hubProviderLines(github, oidcUrls),
    ),
  };
}

/** The second app's copy: its own publicUrl and cookie prefix, and evoHub({ url }) alone. */
function secondAppFiles(): Record<string, string> {
  const example = readFileSync(join(EXAMPLE_DIR, CONFIG_FILE), "utf8");
  for (const text of [EXAMPLE_PUBLIC_URL, EXAMPLE_COOKIES]) {
    if (!example.includes(text)) throw new Error(`the example's ${CONFIG_FILE} no longer holds ${text}`);
  }
  const config = invitationOn(
    example
      .replace(EXAMPLE_PUBLIC_URL, `publicUrl: ${JSON.stringify(`${SECOND_APP_ORIGIN}/auth`)},`)
      .replace(EXAMPLE_COOKIES, `cookies: { prefix: ${JSON.stringify(SECOND_APP_COOKIE_PREFIX)}, devMode: true },`),
    SECOND_APP_ORIGIN,
  );
  return { ...appFiles("hub-only", undefined), [CONFIG_FILE]: passkeysOff(config) };
}

/** The app's copy: passkeys off, and evoHub({ url }) alone, or beside the app's own fake GitHub. */
function appFiles(kind: HubAppKind, github: { readonly loginBase: string; readonly apiBase: string } | undefined): Record<string, string> {
  const hubLine = `evoHub({ url: ${JSON.stringify(HUB_URL)} }),`;
  const config = passkeysOff(readFileSync(join(EXAMPLE_DIR, CONFIG_FILE), "utf8"));
  if (kind === "hub-only") return { [CONFIG_FILE]: config, [SWAPPED_FILE]: providersModule(['import { evoHub } from "@evo-auth/core";'], [hubLine]) };
  if (github === undefined) throw new Error("the hub-and-github app needs its own fake GitHub");
  return {
    [CONFIG_FILE]: config,
    [SWAPPED_FILE]: providersModule(
      ['import { evoHub } from "@evo-auth/core";', 'import { githubForTesting } from "@evo-auth/core/testing";'],
      [hubLine, `githubForTesting({ loginBase: ${JSON.stringify(github.loginBase)}, apiBase: ${JSON.stringify(github.apiBase)} }),`],
    ),
  };
}

/** One site of the stack: its backend, its copy and its dev server, as far as they have started. */
interface Site {
  readonly name: "hub" | "app" | "second app";
  readonly port: number;
  run: Run | undefined;
  copy: { readonly path: string; remove(): void } | undefined;
  server: ManagedServer | undefined;
  /** Whether a dev server of this site has reached ready since the last confirmed stop, so its port must close. */
  serverReady: boolean;
  /** How to start its dev server again, once the site is set up. */
  serverOptions: StartOptions | undefined;
  backendPort: number;
  sitePort: number;
}

function newSite(name: Site["name"], port: number): Site {
  return { name, port, run: undefined, copy: undefined, server: undefined, serverReady: false, serverOptions: undefined, backendPort: 0, sitePort: 0 };
}

/** What the hub's cases use of a running stack. Nothing here carries a secret. */
export interface HubStack {
  readonly appKind: HubAppKind;
  readonly hubProviders: HubProviders;
  /** Whether passkeys are on at the hub. */
  readonly hubPasskeys: boolean;
  /** http://localhost:3000. */
  readonly origin: string;
  /** http://127.0.0.1:3001. */
  readonly hubOrigin: string;
  /** http://localhost:3002, the second app, in a hub-only stack; undefined otherwise. */
  readonly secondOrigin: string | undefined;
  /** The fake GitHub the hub signs people in with. */
  readonly hubGithub: FakeGithub;
  /** The fake OIDC provider the hub lists second, with "github-and-acme" only. */
  readonly hubOidc: FakeOidc | undefined;
  /** The app's own fake GitHub, in the hub-and-github copy only. */
  readonly appGithub: FakeGithub | undefined;
  /** Seconds each part of the start took, for the report. */
  readonly timings: Readonly<Record<string, number>>;
  /** What the non-loopback bind check tried. */
  readonly bindCheck: string;
  /** What the hub's and the app's deployments have logged (their functions' console lines), scrubbed. */
  hubLog(): string;
  appLog(): string;
  /** What the dev servers have written, scrubbed. */
  serverOutput(): string;
  /** Stops the hub's server, so nothing answers on 127.0.0.1:3001, and confirms the port is closed. Its deployment keeps its data. */
  stopHub(): Promise<void>;
  /** Starts the hub's server again after stopHub; does nothing while it runs. */
  startHub(): Promise<void>;
  /** Stops everything this stack started, confirms each process is gone and its ports are closed, and removes its folders. */
  stop(): Promise<void>;
}

/**
 * Starts the stack. Everything slow (the backends, their variables, the deployments) is done first; each dev server is
 * then started as soon as its port is free, waiting while another run holds it and trying again when another run takes
 * it between the check and the bind, so the gap another run can fall into is the server's own start. It stops nothing
 * it did not start. On any failure it stops what it started before it throws, naming the part that failed.
 */
export async function startHubStack(appKind: HubAppKind, hubProviders: HubProviders = "github", hubPasskeys = false): Promise<HubStack> {
  return startHubStackOnce(appKind, hubProviders, hubPasskeys);
}

/** The environment a dev server gets: this process's, without anything of evo-auth, Vite, Convex or the runner, plus these. */
function serverEnvironment(values: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!INHERITED.test(name)) env[name] = value;
  return Object.assign(env, { NO_COLOR: "1" }, values);
}

async function startHubStackOnce(appKind: HubAppKind, hubProviders: HubProviders, hubPasskeys: boolean): Promise<HubStack> {
  const timings: Record<string, number> = {};
  const hub = newSite("hub", HUB_PORT);
  const app = newSite("app", APP_PORT);
  // The sign-in page's cases need no second app, so a two-provider hub starts none.
  const second = appKind === "hub-only" && hubProviders === "github" ? newSite("second app", SECOND_APP_PORT) : undefined;
  const sites: readonly Site[] = second === undefined ? [hub, app] : [hub, app, second];
  const hubGithub = createFakeGithub({ profile: { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: AVATAR_URL } });
  const hubOidc =
    hubProviders === "github-and-acme"
      ? createFakeOidc({ user: { sub: "acme-user-1", preferred_username: "grace", name: "Grace Hopper", picture: OIDC_AVATAR_URL } })
      : undefined;
  const appGithub = appKind === "hub-and-github" ? createFakeGithub({ profile: { id: 4343, login: "lin", name: "Lin Ma", avatar_url: AVATAR_URL } }) : undefined;
  const fakePorts: [string, number][] = [];
  let stopped = false;

  const scrub = (text: string): string => sites.reduce((clean, site) => (site.run === undefined ? clean : site.run.scrub(clean)), text);

  async function stopServer(site: Site): Promise<void> {
    const server = site.server;
    site.server = undefined;
    if (server !== undefined) await server.stop();
    if (site.serverReady) {
      if (!(await refuses(site.port))) throw new Error(`port ${site.port} still accepts connections after the ${site.name} server stopped`);
      site.serverReady = false;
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
    for (const site of sites) await attempt(`${site.name} dev server`, () => stopServer(site));
    for (const site of sites) {
      const run = site.run;
      if (run === undefined) continue;
      await attempt(`${site.name} convex backend`, () => run.registry.stop("backend"));
      await attempt(`${site.name} process check`, async () => {
        const left = await run.registry.leftovers();
        if (left.length > 0) throw new Error(`still running: ${left.join("; ")}`);
      });
    }
    await attempt("hub's fake GitHub", () => hubGithub.stop());
    if (hubOidc !== undefined) await attempt("hub's fake OIDC provider", () => hubOidc.stop());
    if (appGithub !== undefined) await attempt("app's fake GitHub", () => appGithub.stop());
    for (const site of sites) if (site.copy !== undefined) await attempt(`${site.name} example copy`, () => site.copy?.remove());
    for (const site of sites) if (site.run !== undefined) await attempt(`${site.name} run folder`, () => site.run?.removeFolder());
    const ports: [string, number][] = [...sites.flatMap((site): [string, number][] => [[`${site.name} convex backend`, site.backendPort], [`${site.name} convex site proxy`, site.sitePort]]), ...fakePorts];
    for (const [name, port] of ports) {
      if (port !== 0) await attempt(`${name} port ${port}`, async () => {
        if (!(await refuses(port))) throw new Error("still accepts connections after the stop");
      });
    }
    if (problems.length > 0) throw new Error(`the hub stack did not stop cleanly:\n${problems.join("\n")}`);
  }

  // A worker that exits before its fixture's teardown ends what it started, through the handles, and removes its folders.
  const onExit = (): void => {
    for (const site of sites) {
      site.server?.kill();
      site.run?.registry.killAllNow();
      try {
        site.run?.removeFolder();
      } catch {
        // Reported by the next run's leftover check; nothing can be awaited here.
      }
      try {
        site.copy?.remove();
      } catch {
        // Same.
      }
    }
  };
  process.once("exit", onExit);

  /** Runs one named part of the start; a failure is thrown with the part's name in front. */
  async function part<T>(name: string, action: () => Promise<T>): Promise<T> {
    const began = Date.now();
    try {
      return await action();
    } catch (error) {
      throw new Error(`${name} did not start: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      timings[name] = Math.round((Date.now() - began) / 100) / 10;
    }
  }

  /** The backend, its variables, the copy and its deployment, and how to start its dev server. */
  async function startSite(site: Site, label: string, variables: Record<string, string>, files: Record<string, string>, devArgs: readonly string[]): Promise<void> {
    const run = new Run();
    site.run = run;
    await part(`${label} convex backend`, async () => {
      const backend = await run.startBackend();
      site.backendPort = Number(new URL(run.cloudUrl).port);
      site.sitePort = Number(new URL(run.siteUrl).port);
      recordStarted(`${label} convex backend`, [{ pid: backend.pid, ppid: 0, name: "convex-local-backend.exe", created: backend.created, image: backend.image, commandLine: "" }]);
    });
    await part(`${label} deployment`, async () => {
      // The example signs in with passwords, which need a pepper of the deployment's own, and has two-step sign-in on,
      // whose authenticator secrets need a key of their own.
      const withPepper = { ...variables, EVO_AUTH_PASSWORD_PEPPER: newPepper(), EVO_AUTH_SECOND_FACTOR_KEY: newSecondFactorKey() };
      for (const value of Object.values(withPepper)) run.keepSecret(value);
      for (const [name, value] of Object.entries(withPepper)) await run.setEnv(name, value);
      site.copy = makeCopy(`${site.name.replace(" ", "-")}-`, files);
      await deployCopy(run, site.copy.path);
    });
    // The app server holds the public key set and a proxy secret, made here in memory and given only to this child.
    const proxySecret = run.keepSecret(randomBytes(32).toString("base64url"));
    site.serverOptions = {
      role: `${label} dev server`,
      command: process.execPath,
      args: [VITE_BIN, "dev", ...devArgs],
      cwd: site.copy?.path,
      env: serverEnvironment({
        EVO_AUTH_PROXY_SECRET: proxySecret,
        EVO_AUTH_PUBLIC_KEYS: variables["EVO_AUTH_PUBLIC_KEYS"] ?? "",
        VITE_CONVEX_URL: run.cloudUrl,
        VITE_CONVEX_SITE_URL: run.siteUrl,
      }),
      ready: { line: new RegExp(`http://127\\.0\\.0\\.1:${site.port}/`) },
      readyTimeoutMs: 120_000,
    };
  }

  /** Starts the site's dev server once its port is free (see startHubStack). */
  async function serveSite(site: Site, label: string): Promise<void> {
    await part(`${label} dev server`, () => startWhenPortFree(() => startSiteServer(site), { port: site.port }));
  }

  async function startSiteServer(site: Site): Promise<void> {
    if (site.server !== undefined) return;
    const options = site.serverOptions;
    if (options === undefined) throw new Error(`the ${site.name} has not been set up`);
    site.server = await startServer(options);
    site.serverReady = true;
  }

  try {
    const hubUrls = await part("hub's fake GitHub", () => hubGithub.start());
    fakePorts.push(["hub's fake GitHub", Number(new URL(hubUrls.loginBase).port)]);
    const oidcUrls = hubOidc === undefined ? undefined : await part("hub's fake OIDC provider", () => hubOidc.start());
    if (oidcUrls !== undefined) fakePorts.push(["hub's fake OIDC provider", Number(new URL(oidcUrls.issuer).port)]);
    const appUrls = appGithub === undefined ? undefined : await part("app's fake GitHub", () => appGithub.start());
    if (appUrls !== undefined) fakePorts.push(["app's fake GitHub", Number(new URL(appUrls.loginBase).port)]);

    // The hub: its deployment holds its own keys and the fake GitHub's credentials.
    // Each site's keys and copy files are made inside a named step, so a failure there names the site as well.
    const withoutGithub = (variables: Record<string, string>): Record<string, string> =>
      Object.fromEntries(Object.entries(variables).filter(([name]) => !name.startsWith("EVO_AUTH_GITHUB_")));

    // The hub: its deployment holds its own keys and the fake GitHub's credentials, and the fake OIDC provider's.
    const hubSetup = await part("hub keys and files", async () => {
      const environment = await newRunEnvironment();
      const oidcVariables =
        hubOidc === undefined
          ? {}
          : {
              [`EVO_AUTH_${OIDC_PROVIDER.id.toUpperCase()}_CLIENT_ID`]: hubOidc.clientId,
              [`EVO_AUTH_${OIDC_PROVIDER.id.toUpperCase()}_CLIENT_SECRET`]: hubOidc.clientSecret,
            };
      const variables = { ...environment.variables, EVO_AUTH_GITHUB_CLIENT_ID: hubGithub.clientId, EVO_AUTH_GITHUB_CLIENT_SECRET: hubGithub.clientSecret, ...oidcVariables };
      return { environment, variables, files: hubFiles(hubUrls, oidcUrls, hubPasskeys) };
    });
    await startSite(hub, "hub", hubSetup.variables, hubSetup.files, ["--port", String(HUB_PORT)]);
    for (const value of secretValues(hubSetup.environment)) hub.run?.keepSecret(value);

    // The app: its own keys; the hub provider needs no variable, so the hub-only copy has none for any provider.
    const appSetup = await part("app keys and files", async () => {
      const environment = await newRunEnvironment();
      const base = withoutGithub(environment.variables);
      const variables = appGithub === undefined ? base : { ...base, EVO_AUTH_GITHUB_CLIENT_ID: appGithub.clientId, EVO_AUTH_GITHUB_CLIENT_SECRET: appGithub.clientSecret };
      return { environment, variables, files: appFiles(appKind, appUrls) };
    });
    await startSite(app, "app", appSetup.variables, appSetup.files, []);
    for (const value of secretValues(appSetup.environment)) app.run?.keepSecret(value);

    // The second app: its own keys, and no provider variable.
    if (second !== undefined) {
      const secondSetup = await part("second app keys and files", async () => {
        const environment = await newRunEnvironment();
        return { environment, variables: withoutGithub(environment.variables), files: secondAppFiles() };
      });
      await startSite(second, "second app", secondSetup.variables, secondSetup.files, ["--port", String(SECOND_APP_PORT)]);
      for (const value of secretValues(secondSetup.environment)) second.run?.keepSecret(value);
    }

    await serveSite(hub, "hub");
    await serveSite(app, "app");
    if (second !== undefined) await serveSite(second, "second app");

    const ports = [...sites.map((site) => site.port), ...sites.flatMap((site) => [site.backendPort, site.sitePort]), ...fakePorts.map(([, port]) => port)];
    const bind = await checkLoopbackOnly(ports);
    const bindCheck =
      bind.addresses.length === 0
        ? "this machine has no non-loopback address, so there was nothing to try"
        : `${bind.lines.length} connections to ${bind.addresses.length} non-loopback addresses on the stack's ${ports.length} ports were all refused`;

    const hubRun = hub.run as Run;
    const appRun = app.run as Run;
    return {
      appKind,
      hubProviders,
      hubPasskeys,
      origin: APP_ORIGIN,
      hubOrigin: HUB_ORIGIN,
      secondOrigin: second === undefined ? undefined : SECOND_APP_ORIGIN,
      hubGithub,
      hubOidc,
      appGithub,
      timings,
      bindCheck,
      hubLog: () => scrub(hubRun.log()),
      appLog: () => scrub(appRun.log()),
      serverOutput: () => sites.map((site) => `--- ${site.name} dev server\n${scrub(site.server?.output() ?? "(not running)")}`).join("\n"),
      stopHub: () => stopServer(hub),
      async startHub() {
        // Running already (a case that failed before its stop): nothing to wait for.
        if (hub.server !== undefined) return;
        await startWhenPortFree(() => startSiteServer(hub), { port: HUB_PORT });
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
    throw new Error(`${scrub(error instanceof Error ? error.message : String(error))}${cleanup}`);
  }
}

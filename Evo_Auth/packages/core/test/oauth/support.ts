// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0014 REQ-0019 REQ-0024 REQ-0034 REQ-0035 REQ-0052 REQ-0081 TST-0002 TST-0013 TST-0040 TST-0061
// Shared support for the OAuth route tests: a world on the in-memory adapter and its clock with the fake GitHub, the
// real signing pipeline, and a storage whose every operation runs the registry's flow function as one adapter
// operation with the operation and each transaction call recorded. A browser is a small cookie jar that applies
// Set-Cookie lines. Keys, secrets and client credentials are generated per world; nothing here prints a token, a
// code, a state or a cookie value.

import { afterEach } from "vitest";
import type { AuthConfig, AuthConfigInput } from "../../src/config/index.js";
import { type AuthCookieJar, createCookies } from "../../src/cookies/index.js";
import { base64urlEncode, deriveOAuthFlowKey, deriveRefreshMacKey, randomBytes } from "../../src/crypto/index.js";
import { publicSetOf } from "../../src/keys/index.js";
import { type FlowAttempt, openFlow } from "../../src/oauth/flow-cookie.js";
import { type OAuthRouteContext, callback, start } from "../../src/oauth/index.js";
import type { PipelineContext } from "../../src/pipeline/index.js";
import type { OAuth2Provider } from "../../src/providers/index.js";
import type { AuthSecrets } from "../../src/secrets/index.js";
import {
  OPERATION_NAMES,
  flows,
  type AuthEventDoc,
  type Hooks,
  type OperationName,
  type SessionDoc,
  type Storage,
  type StorageSettings,
  type Transaction,
} from "../../src/storage/index.js";
import { type MemoryAdapter, type MemoryClock, createMemoryAdapter, createMemoryClock, githubForTesting } from "../../src/testing/index.js";
import { type AccessTokenVerifier, createAccessTokenVerifier } from "../../src/tokens/index.js";
import type { AccessTokenSigner } from "../../src/tokens/sign.js";
import { type FakeGithub, clockFunction, createFakeGithub, createTestConfig } from "../../test-support/index.js";
import { countingTransaction } from "../session/support.js";

export const SECOND = 1000;
export const PUBLIC_URL = "https://app.example.com/auth";
export const CALLBACK_URL = `${PUBLIC_URL}/github/callback`;
/** Where every refusal sends the browser: signInUrl with the code. */
export const REFUSED_LOCATION = "https://app.example.com/sign-in?error=oauth_failed";

/** One storage operation the routes made: its name, its arguments and the transaction calls it made. */
export interface StorageCall {
  readonly operation: OperationName;
  readonly args: readonly unknown[];
  readonly tx: string[];
}

export interface WorldOptions {
  readonly hooks?: Hooks;
  readonly settings?: Partial<StorageSettings>;
  readonly config?: Partial<AuthConfigInput>;
  readonly signer?: AccessTokenSigner;
  /** Replaces the transaction a flow sees, for the cases that need to look inside the operation. */
  readonly wrapTransaction?: (tx: Transaction) => Transaction;
}

export interface World {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly clock: MemoryClock;
  readonly adapter: MemoryAdapter;
  readonly fake: FakeGithub;
  readonly cookies: AuthCookieJar;
  readonly macKey: CryptoKey;
  readonly flowKey: CryptoKey;
  readonly storage: Storage;
  readonly calls: StorageCall[];
  readonly logLines: (readonly [unknown, unknown])[];
  readonly verifier: AccessTokenVerifier;
  /** The client-address HMAC the routes are given; tests change it to act from another address. */
  addressHash: string;
  ctx(): OAuthRouteContext;
}

const fakes: FakeGithub[] = [];
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.stop();
});

export function newAddressHash(): string {
  return base64urlEncode(randomBytes(32));
}

/** A world with its own fake GitHub, stopped after the test. */
export async function createWorld(options: WorldOptions = {}): Promise<World> {
  const fake = createFakeGithub();
  fakes.push(fake);
  const urls = await fake.start();
  const provider = githubForTesting({ loginBase: urls.loginBase, apiBase: urls.apiBase });
  const { config, secrets } = await createTestConfig({
    config: { providers: [provider], refresh: { reuseGraceSeconds: 30 }, ...options.config },
    env: { EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret },
  });
  // The route takes the config's own provider object, the frozen copy validateConfig made.
  const routeProvider = config.providers.find((listed) => listed.id === "github") as unknown as OAuth2Provider;
  const clock = createMemoryClock();
  const adapter = createMemoryAdapter({
    clock,
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
    settings: {
      sessionLifetimeSeconds: config.session.lifetimeSeconds,
      refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
      authEventsRetentionSeconds: config.authEvents.retentionSeconds,
      signInAccountLimit: config.rateLimits.sign_in_account,
      sessionRefreshLimit: config.rateLimits.session_refresh,
      secondFactor: { enabled: config.secondFactor.enabled, required: config.secondFactor.required, passkeys: config.passkeys.enabled },
      ...options.settings,
    },
  });
  const calls: StorageCall[] = [];
  const wrap = options.wrapTransaction ?? ((tx: Transaction) => tx);
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        const call: StorageCall = { operation, args, tx: [] };
        calls.push(call);
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(wrap(countingTransaction(tx, call.tx)), ...args));
      },
    ]),
  ) as unknown as Storage;
  const cookies = createCookies(config);
  const macKey = await deriveRefreshMacKey(secrets.masterSecret());
  const flowKey = await deriveOAuthFlowKey(secrets.masterSecret());
  const logLines: (readonly [unknown, unknown])[] = [];
  const logger = ((event: unknown, code?: unknown) => {
    logLines.push([event, code]);
  }) as PipelineContext["logger"];
  const pipeline: PipelineContext = {
    config,
    secrets,
    storage,
    cookies,
    macKey,
    logger,
    clock: clockFunction(clock),
    ...(options.signer === undefined ? {} : { signer: options.signer }),
  };
  const world: World = {
    config,
    secrets,
    clock,
    adapter,
    fake,
    cookies,
    macKey,
    flowKey,
    storage,
    calls,
    logLines,
    verifier: createAccessTokenVerifier(config, publicSetOf(secrets), { clock: clockFunction(clock) }),
    addressHash: newAddressHash(),
    ctx: () => ({ pipeline, flowKey, provider: routeProvider, addressHash: world.addressHash }),
  };
  return world;
}

/** A browser: the cookies it holds, by name, as Set-Cookie lines left them. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(readonly userAgent: string | null = "Test Browser/1.0") {}

  header(): string | null {
    if (this.jar.size === 0) return null;
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  apply(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const eq = (pair as string).indexOf("=");
      const name = (pair as string).slice(0, eq);
      const value = (pair as string).slice(eq + 1);
      if (/; Max-Age=0(;|$)/.test(line)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  request(url: string): Request {
    const headers = new Headers();
    const cookie = this.header();
    if (cookie !== null) headers.set("cookie", cookie);
    if (this.userAgent !== null) headers.set("user-agent", this.userAgent);
    return new Request(url, { headers });
  }
}

/** The start URL with the given query. */
export function startUrl(query = ""): string {
  return `${PUBLIC_URL}/github/start${query === "" ? "" : `?${query}`}`;
}

/** Runs start in the browser and keeps its cookies. */
export async function runStart(world: World, browser: Browser, query = ""): Promise<Response> {
  const response = await start(browser.request(startUrl(query)), world.ctx());
  browser.apply(response);
  return response;
}

/** Sends the browser to the fake's authorize URL and returns where the fake sent it back (the callback URL). */
export async function authorize(location: string, edit?: (url: URL) => void): Promise<string> {
  const url = new URL(location);
  edit?.(url);
  const response = await fetch(url, { redirect: "manual" });
  const back = response.headers.get("location");
  if (response.status !== 302 || back === null) throw new Error("test: the fake GitHub did not redirect back");
  return back;
}

/** Runs the callback in the browser and keeps its cookies. */
export async function runCallback(world: World, browser: Browser, url: string): Promise<Response> {
  const response = await callback(browser.request(url), world.ctx());
  browser.apply(response);
  return response;
}

/** start, the fake's authorize step and the callback, in one browser. */
export async function signInThrough(world: World, browser: Browser = new Browser(), query = ""): Promise<{ browser: Browser; response: Response }> {
  const started = await runStart(world, browser, query);
  const back = await authorize(started.headers.get("location") as string);
  return { browser, response: await runCallback(world, browser, back) };
}

/** The oauth cookie value a Set-Cookie list sets, or undefined. */
export function oauthValue(world: World, response: Response): string | undefined {
  const line = response.headers.getSetCookie().find((candidate) => candidate.startsWith(`${world.cookies.names.oauth}=`));
  if (line === undefined) return undefined;
  return line.slice(world.cookies.names.oauth.length + 1, line.indexOf(";"));
}

/** Opens a start response's sealed attempt with the state from its authorize URL. */
export async function sealedAttempt(world: World, response: Response): Promise<FlowAttempt> {
  const state = new URL(response.headers.get("location") as string).searchParams.get("state");
  const opened = await openFlow({ key: world.flowKey, cookieName: world.cookies.names.oauth, nowMs: world.clock.now() }, oauthValue(world, response), state);
  if (!opened.ok) throw new Error("test: the sealed attempt did not open");
  return opened.attempt;
}

/** The names the Set-Cookie lines write, with their Max-Age. */
export function setCookies(response: Response): { name: string; maxAge: number }[] {
  return response.headers.getSetCookie().map((line) => ({
    name: line.slice(0, line.indexOf("=")),
    maxAge: Number(/; Max-Age=(\d+)/.exec(line)?.[1]),
  }));
}

/** The Set-Cookie line that clears the oauth cookie, and nothing else. */
export function onlyOAuthCleared(world: World, response: Response): boolean {
  const lines = response.headers.getSetCookie();
  return lines.length === 1 && lines[0] === world.cookies.clearOAuth();
}

export function sessions(world: World): SessionDoc[] {
  return world.adapter.dump("sessions");
}

export function events(world: World, type?: AuthEventDoc["type"]): AuthEventDoc[] {
  return world.adapter.dump("authEvents").filter((event) => type === undefined || event.type === type);
}

export function bucketRows(world: World, bucket: string): number {
  return world.adapter.dump("rateLimits").filter((row) => row.key.startsWith(`${bucket}:`)).length;
}

/** The operations the routes called, by name. */
export function operations(world: World): OperationName[] {
  return world.calls.map((call) => call.operation);
}

/** A snapshot of every table and the job list, for "nothing was written" checks. */
export function snapshot(world: World): string {
  const tables = ["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents"] as const;
  return JSON.stringify([tables.map((table) => world.adapter.dump(table)), world.adapter.jobs.list()]);
}

/** The value of a named cookie in a response's Set-Cookie lines. */
export function cookieValue(response: Response, name: string): string | undefined {
  const line = response.headers.getSetCookie().find((candidate) => candidate.startsWith(`${name}=`));
  return line === undefined ? undefined : line.slice(name.length + 1, line.indexOf(";"));
}

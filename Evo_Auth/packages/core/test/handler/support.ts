// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0015 REQ-0017 REQ-0018 REQ-0019 REQ-0033 REQ-0055 REQ-0056 REQ-0057 REQ-0065 REQ-0081 REQ-0090 TST-0010 TST-0011 TST-0012 TST-0036 TST-0065
// Shared support for the fetch handler tests: a world built through createAuth over the in-memory adapter and its
// clock, with the fake GitHub as the enabled provider; a storage that runs each operation's flow as one adapter
// operation and records the operation, its arguments and every transaction call; a browser that holds cookies and
// sends requests through auth.handler only; sign-ins made through the handler or directly on the adapter; refresh
// tokens minted with the world's MAC key and junk values carrying a session id. Every response that leaves the handler
// is checked here for the rules that hold on all of them: the cache headers, WWW-Authenticate on a 401, Retry-After on
// a 429, Allow on a 405, and no Set-Cookie with a Domain attribute. Keys and secrets are generated per world; nothing
// here prints a token, a cookie value or a secret.

import { afterEach, expect } from "vitest";
import type { ConnectionAddress } from "../../src/address/index.js";
import type { AuthConfig, AuthConfigInput } from "../../src/config/index.js";
import { type AuthCookieJar, createCookies } from "../../src/cookies/index.js";
import { type Auth, createAuth } from "../../src/create-auth.js";
import { base64urlEncode, deriveRefreshMacKey, newNonce, newSessionId, nonceHash, randomBytes, refreshToken } from "../../src/crypto/index.js";
import { type ErrorCode, WWW_AUTHENTICATE } from "../../src/errors/index.js";
import type { AuthHandler } from "../../src/handler/index.js";
import { JWKS_CACHE_CONTROL } from "../../src/keys/index.js";
import type { AuthSecrets } from "../../src/secrets/index.js";
import { createSession } from "../../src/storage/flows/session.js";
import {
  OPERATION_NAMES,
  flows,
  type OperationName,
  type SessionDoc,
  type Storage,
  type StorageSettings,
  type Transaction,
  type UserFields,
} from "../../src/storage/index.js";
import { type MemoryAdapter, type MemoryClock, createMemoryAdapter, createMemoryClock, githubForTesting } from "../../src/testing/index.js";
import { type FakeGithub, createFakeGithub, createTestConfig } from "../../test-support/index.js";
import { countingTransaction } from "../session/support.js";

export const SECOND = 1000;
export const ORIGIN = "https://app.example.com";
export const BASE = `${ORIGIN}/auth`;
/** The connection address every request comes from unless a test says otherwise. */
export const ADDRESS = "203.0.113.7";

/** One storage operation the routes made: its name, its arguments and the transaction calls it made. */
export interface StorageCall {
  readonly operation: OperationName;
  readonly args: readonly unknown[];
  readonly tx: string[];
}

export type LogLine = readonly [event: string, code: ErrorCode | undefined];

export interface WorldOptions {
  readonly config?: Partial<AuthConfigInput>;
  /** Variables laid over the generated env; undefined removes one. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Proxy mode: EVO_AUTH_PROXY_SECRET is set and every browser request carries the proxy's two headers. */
  readonly proxy?: boolean;
  readonly settings?: Partial<StorageSettings>;
  /** Operations replaced in the recorded storage, for the cases that need a failing or watched one. */
  readonly replace?: Partial<Record<OperationName, (...args: unknown[]) => Promise<unknown>>>;
}

export interface World {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly env: Readonly<Record<string, string>>;
  readonly clock: MemoryClock;
  readonly adapter: MemoryAdapter;
  readonly fake: FakeGithub;
  readonly storage: Storage;
  readonly calls: StorageCall[];
  readonly logLines: LogLine[];
  readonly cookies: AuthCookieJar;
  /** The refresh MAC key, derived here the way createAuth derives it, for minting test tokens. */
  readonly macKey: CryptoKey;
  readonly handler: AuthHandler;
  /** auth.sendEmailChallenge, the email job, as createAuth made it for this world. */
  readonly sendEmailChallenge: Auth["sendEmailChallenge"];
  /** Runs every job due now, earliest first; the email job runs through sendEmailChallenge with this world's storage. */
  runJobs(): Promise<void>;
  /** The connection address handed to the handler; a test may change it, or set it to undefined to leave it out. */
  connectionAddress: ConnectionAddress | undefined;
  /** In proxy mode, the headers the proxy adds; empty otherwise. A test may change them. */
  proxyHeaders: Record<string, string>;
  /** Every response that left the handler, in order. */
  readonly responses: Response[];
  /** Sends a request through auth.handler with this world's storage and connection address, and checks the response. */
  handle(request: Request): Promise<Response>;
}

const fakes: FakeGithub[] = [];
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.stop();
});

/** The rules every response that leaves the handler must follow, whatever the route or outcome. */
export function expectEveryResponseRules(response: Response): void {
  const isJwks = response.status === 200 && response.headers.get("cache-control") === JWKS_CACHE_CONTROL;
  if (!isJwks) expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("vary")).toBe("Cookie");
  if (response.status === 401) expect(response.headers.get("www-authenticate")).toBe(WWW_AUTHENTICATE);
  if (response.status === 429) expect(response.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
  if (response.status === 405) expect(response.headers.get("allow")).toMatch(/^[A-Z]+(, [A-Z]+)*$/);
  for (const line of response.headers.getSetCookie()) expect(line.toLowerCase()).not.toContain("domain");
}

export async function createWorld(options: WorldOptions = {}): Promise<World> {
  const fake = createFakeGithub();
  fakes.push(fake);
  const urls = await fake.start();
  const provider = githubForTesting({ loginBase: urls.loginBase, apiBase: urls.apiBase });
  const proxySecret = options.proxy === true ? base64urlEncode(randomBytes(32)) : undefined;
  const { config, secrets, env } = await createTestConfig({
    config: { providers: [provider], refresh: { reuseGraceSeconds: 30 }, ...options.config },
    env: {
      EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret,
      ...(proxySecret === undefined ? {} : { EVO_AUTH_PROXY_SECRET: proxySecret }),
      ...options.env,
    },
  });
  const clock = createMemoryClock();
  const adapter = createMemoryAdapter({
    clock,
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
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        const call: StorageCall = { operation, args, tx: [] };
        calls.push(call);
        const replaced = options.replace?.[operation];
        if (replaced !== undefined) return replaced(...args);
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(countingTransaction(tx, call.tx), ...args));
      },
    ]),
  ) as unknown as Storage;
  const logLines: LogLine[] = [];
  const auth = createAuth(config, secrets, {
    logger: (event, code) => {
      logLines.push([event, code]);
    },
    clock: () => clock.now(),
  });
  const responses: Response[] = [];
  const world: World = {
    config,
    secrets,
    env,
    clock,
    adapter,
    fake,
    storage,
    calls,
    logLines,
    cookies: createCookies(config),
    macKey: await deriveRefreshMacKey(secrets.masterSecret()),
    handler: auth.handler,
    sendEmailChallenge: auth.sendEmailChallenge,
    async runJobs(): Promise<void> {
      const runners = { sendEmailChallenge: (challengeId: string) => auth.sendEmailChallenge(challengeId, { storage }) };
      for (let next = adapter.jobs.list()[0]; next !== undefined && next.runAt <= clock.now(); next = adapter.jobs.list()[0]) {
        await adapter.jobs.runNext(runners);
      }
    },
    connectionAddress: { source: "connection", address: ADDRESS },
    proxyHeaders: proxySecret === undefined ? {} : { "X-Evo-Proxy-Secret": proxySecret, "X-Evo-Client-IP": ADDRESS },
    responses,
    async handle(request: Request): Promise<Response> {
      const context = world.connectionAddress === undefined ? { storage } : { storage, connectionAddress: world.connectionAddress };
      const response = await auth.handler(request, context);
      expectEveryResponseRules(response);
      responses.push(response);
      return response;
    },
  };
  return world;
}

export interface RequestOptions {
  readonly method?: string;
  readonly origin?: string | null;
  readonly cookie?: string | null;
  readonly bearer?: string;
  readonly body?: BodyInit;
  readonly headers?: Record<string, string>;
}

/** A request to `url` (a full URL, or a path under BASE) with the world's proxy headers. POSTs carry ORIGIN by default. */
export function request(world: World, url: string, options: RequestOptions = {}): Request {
  const method = options.method ?? "GET";
  const headers = new Headers(world.proxyHeaders);
  const origin = options.origin === undefined ? (method === "POST" ? ORIGIN : null) : options.origin;
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie !== undefined && options.cookie !== null) headers.set("cookie", options.cookie);
  if (options.bearer !== undefined) headers.set("authorization", `Bearer ${options.bearer}`);
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  const target = url.startsWith("http") ? url : `${BASE}${url}`;
  return new Request(target, { method, headers, ...(options.body === undefined ? {} : { body: options.body }) });
}

/** A browser: the cookies it holds, by name, as Set-Cookie lines left them. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(
    readonly world: World,
    readonly userAgent: string = "Test Browser/1.0",
  ) {}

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

  /** The access token the session cookie holds. */
  accessToken(): string {
    return this.jar.get(this.world.cookies.names.session) as string;
  }

  /** Sends a request with this browser's cookies through the handler and keeps the cookies it sets. */
  async send(url: string, options: RequestOptions = {}): Promise<Response> {
    const response = await this.world.handle(
      request(this.world, url, { cookie: this.header(), ...options, headers: { "user-agent": this.userAgent, ...options.headers } }),
    );
    this.apply(response);
    return response;
  }
}

/** Sends the browser to the fake's authorize URL and returns where the fake sent it back (the callback URL). */
export async function authorize(location: string): Promise<string> {
  const response = await fetch(location, { redirect: "manual" });
  const back = response.headers.get("location");
  if (response.status !== 302 || back === null) throw new Error("test: the fake GitHub did not redirect back");
  return back;
}

/** start, the fake's authorize step and the callback, all through the handler, in one browser. */
export async function signInThrough(world: World, browser: Browser = new Browser(world), query = ""): Promise<{ browser: Browser; response: Response }> {
  const started = await browser.send(`/github/start${query === "" ? "" : `?${query}`}`);
  expect(started.status).toBe(302);
  const back = await authorize(started.headers.get("location") as string);
  return { browser, response: await browser.send(back) };
}

export const USER: UserFields = {
  displayName: "Handler Tester",
  avatarUrl: null,
  createdAt: 0,
  updatedAt: 0,
  publicMetadata: {},
  privateMetadata: {},
};

/** A refresh token the test made. */
export interface Token {
  readonly value: string;
  readonly generation: number;
}

export async function mint(world: World, sessionId: string, generation: number): Promise<Token> {
  return { value: await refreshToken(world.macKey, sessionId, generation, newNonce()), generation };
}

/** A value shaped like a refresh token for `sessionId` whose MAC does not verify. */
export function junk(sessionId: string): string {
  return `${sessionId}.0.${base64urlEncode(randomBytes(32))}.${base64urlEncode(randomBytes(32))}`;
}

/** A session made directly on the adapter: its id, its uat value and its generation-0 refresh token. */
export interface DirectSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly uat: string;
  readonly first: Token;
}

/** Signs a new user in directly on the adapter, so a test can start from a live session without the provider. */
export async function signInDirect(world: World, userId?: string): Promise<DirectSession> {
  const sessionId = newSessionId();
  const nonce = newNonce();
  const first: Token = { value: await refreshToken(world.macKey, sessionId, 0, nonce), generation: 0 };
  const hash = await nonceHash(nonce);
  const owner = await world.adapter.transact(async (tx) => {
    const now = tx.now();
    const id = userId ?? (await tx.insert("users", { ...USER, createdAt: now, updatedAt: now }));
    const created = await createSession(tx, { sessionId, userId: id, userAgent: "Test Browser/1.0", nonceHash: hash });
    if (created.outcome !== "created") throw new Error("test setup: createSession refused a new session id");
    return id;
  });
  return { sessionId, userId: owner, uat: `${Math.floor(world.clock.now() / SECOND)}.${sessionId}`, first };
}

/** The Cookie header a browser sends to {basePath}: uat and each refresh value, in order. */
export function cookieHeader(world: World, uat: string | null, refresh: readonly string[]): string {
  const pairs = refresh.map((value) => `${world.cookies.names.refresh}=${value}`);
  return (uat === null ? pairs : [`${world.cookies.names.uat}=${uat}`, ...pairs]).join("; ");
}

export function sessionRow(world: World, sessionId: string): SessionDoc {
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionId);
  if (row === undefined) throw new Error("test: no session row has that id");
  return row;
}

/** The operations the routes called, by name. */
export function operations(world: World): OperationName[] {
  return world.calls.map((call) => call.operation);
}

export function rateLimitRows(world: World): number {
  return world.adapter.dump("rateLimits").length;
}

/** A snapshot of every table and the job list, for "nothing was written" checks. */
export function snapshot(world: World): string {
  const tables = ["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents"] as const;
  return JSON.stringify([tables.map((table) => world.adapter.dump(table)), world.adapter.jobs.list()]);
}

/** The value and attributes of the named cookie among Set-Cookie lines; undefined when absent. */
export function cookieLine(response: Response, name: string): { value: string; maxAge: number; line: string } | undefined {
  const line = response.headers.getSetCookie().find((candidate) => candidate.startsWith(`${name}=`));
  if (line === undefined) return undefined;
  return { value: line.slice(name.length + 1, line.indexOf(";")), maxAge: Number(/; Max-Age=(\d+)/.exec(line)?.[1]), line };
}

/** The three signed-out lines: session cleared, the host-only refresh cookie expired (Path={basePath}, no Domain), uat 0. */
export function expectSignedOut(world: World, response: Response): void {
  expect(response.headers.getSetCookie()).toEqual([...world.cookies.signedOut()]);
  expect(cookieLine(response, world.cookies.names.session)?.maxAge).toBe(0);
  const refresh = cookieLine(response, world.cookies.names.refresh);
  expect(refresh?.maxAge).toBe(0);
  expect(refresh?.line).toContain(`Path=${world.config.basePath};`);
  expect(cookieLine(response, world.cookies.names.uat)?.value).toBe("0");
}

/** The three signed-in lines; returns the new refresh token. */
export function expectSignedIn(world: World, response: Response): string {
  const lines = response.headers.getSetCookie();
  expect(lines).toHaveLength(3);
  expect(cookieLine(response, world.cookies.names.session)?.value.length).toBeGreaterThan(0);
  const refresh = cookieLine(response, world.cookies.names.refresh)?.value as string;
  expect(refresh.length).toBeGreaterThan(0);
  expect(cookieLine(response, world.cookies.names.uat)?.value).toMatch(/^[1-9][0-9]*\.[A-Za-z0-9_-]{22}$/);
  return refresh;
}

/** The JSON refusal body for `code`, exactly. */
export async function expectRefusal(response: Response, status: number, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(await response.clone().text()).toBe(JSON.stringify({ error: code }));
}

/** The session and user reads exchangeRefresh, signOut or reverifyStart made inside one call. */
export function reads(call: StorageCall): string[] {
  return call.tx.filter((entry) => entry.startsWith("get ") || entry.startsWith("query "));
}

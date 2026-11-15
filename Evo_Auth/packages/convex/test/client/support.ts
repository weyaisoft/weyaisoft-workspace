// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// Shared support for the Convex client tests. A world is a fresh convex-test deployment with transaction limits on: the
// client test app with the component installed as evoauth, and the app's convex/http.ts being a router on which the
// case called registerRoutes, with the fake GitHub as the provider and an environment generated for the case. Every
// request goes through t.fetch on the mounted routes.
//
// The environment: in every case process.env is an object that behaves like Convex's process.env in a function. A
// property read answers with the value; it has no own keys, `in` and Object.hasOwn are false and it gives no property
// descriptor. The EVO_AUTH_* variables are the case's own (useEnv sets them); any other name reads through to the
// real environment. A plain-object environment hid a fault that broke every deployment, so no case runs on one.
//
// The router records: its route method hands each mounted HTTP action a ctx whose runQuery and runMutation note the
// argument object before passing the call on unchanged, and whose meta.getRequestMetadata counts its calls. registerRoutes, its HTTP action and the storage adapter run as
// written; only the ctx Convex hands them is tapped, so `sent` holds every argument object the app sent the component.
//
// Scheduled functions sit on convex-test's setTimeout, which is faked here, so the component's sweeps and cleanup jobs
// never run behind a case. Nothing here prints a secret, a token or a cookie value.

import { convexTest } from "convex-test";
import { httpActionGeneric, httpRouter, type GenericActionCtx, type GenericDataModel, type HttpRouter } from "convex/server";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { validateConfig, type AuthConfig, type AuthConfigInput } from "@evo-auth/core";
import { registerRoutes, type HookReferences } from "../../src/client/index.js";
import componentSchema from "../../src/component/schema.js";
import { components, internal } from "./app/_generated/api.js";
import appSchema from "./app/schema.js";
import { control, resetControl } from "./control.js";
import { fromBase64url, randomText } from "./encoding.js";
import { createFakeGithub, type FakeGithub } from "./fake-github.js";

// oxlint-disable-next-line typescript/no-explicit-any
export type Any = any;

const componentModules = {
  ...import.meta.glob("../../src/component/**/*.ts"),
  "../../src/component/testOnlyReads.ts": () => import("../component/component-reads.js"),
};
const appModules = import.meta.glob("./app/**/*.ts");

export const PROD_URL = "https://app.example.com/auth";
export const PROD_ORIGIN = "https://app.example.com";
export const DEV_URL = "http://localhost:3000/auth";
export const DEV_ORIGIN = "http://localhost:3000";
/** The address the proxy puts in X-Evo-Client-IP unless a case says otherwise. */
export const PROXY_CLIENT_IP = "203.0.113.77";
/** The address Convex request metadata carries unless a case says otherwise. */
export const METADATA_IP = "198.51.100.20";
export const USER_AGENT = "Client Test Browser/1.0";

export const HOOKS: HookReferences = {
  onUserCreated: internal["hooks"]?.["onUserCreated"],
  onUserUpdated: internal["hooks"]?.["onUserUpdated"],
  onUserDeleted: internal["hooks"]?.["onUserDeleted"],
  onSignIn: internal["hooks"]?.["onSignIn"],
  onInvitationCreated: internal["hooks"]?.["onInvitationCreated"],
} as HookReferences;

/** The case's EVO_AUTH_* variables, which the Convex-like environment answers. */
const caseEnv = new Map<string, string>();
const processHolder = process as unknown as { env: Record<string, string | undefined> };
let realEnv: Record<string, string | undefined> = processHolder.env;

/** Convex's process.env as a function sees it: reads only. */
export const convexLikeEnv: Readonly<Record<string, string | undefined>> = new Proxy(
  {},
  {
    get: (_target, key) => {
      if (typeof key !== "string") return undefined;
      return key.startsWith("EVO_AUTH_") ? caseEnv.get(key) : realEnv[key];
    },
    has: () => false,
    ownKeys: () => [],
    getOwnPropertyDescriptor: () => undefined,
  },
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  caseEnv.clear();
  realEnv = processHolder.env;
  processHolder.env = convexLikeEnv as Record<string, string | undefined>;
});

afterEach(() => {
  processHolder.env = realEnv;
  caseEnv.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetControl();
});

// ---- keys and environment ----

interface KeyPair {
  readonly signing: Readonly<Record<"kty" | "crv" | "x" | "y" | "d", string>>;
  readonly publicJwk: Readonly<Record<"kty" | "crv" | "x" | "y", string>>;
}

let keyPair: Promise<KeyPair> | undefined;

/** One P-256 key pair per test file, generated here. */
export function keys(): Promise<KeyPair> {
  keyPair ??= (async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as Record<string, string>;
    const publicJwk = { kty: jwk["kty"] as string, crv: jwk["crv"] as string, x: jwk["x"] as string, y: jwk["y"] as string };
    return { signing: { ...publicJwk, d: jwk["d"] as string }, publicJwk };
  })();
  return keyPair;
}

export interface TestEnv {
  /** The variables, as the deployment's environment holds them. */
  readonly values: Readonly<Record<string, string>>;
  /** Every secret value in them, for the argument scan. */
  readonly secrets: readonly string[];
}

/** A generated environment for the fake GitHub; with `proxy`, EVO_AUTH_PROXY_SECRET is set. */
export async function makeEnv(fake: FakeGithub, proxy: boolean): Promise<TestEnv> {
  const { signing, publicJwk } = await keys();
  const values: Record<string, string> = {
    EVO_AUTH_SECRET: randomText(32),
    EVO_AUTH_PASSWORD_PEPPER: randomText(32),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(signing),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk]),
    EVO_AUTH_GITHUB_CLIENT_ID: fake.clientId,
    EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret,
  };
  if (proxy) values["EVO_AUTH_PROXY_SECRET"] = randomText(32);
  const secrets = [values["EVO_AUTH_SECRET"], values["EVO_AUTH_PASSWORD_PEPPER"], signing.d, values["EVO_AUTH_SIGNING_KEY"], fake.clientSecret, values["EVO_AUTH_PROXY_SECRET"]];
  return { values, secrets: secrets.filter((value): value is string => value !== undefined) };
}

/** Makes exactly these EVO_AUTH_* variables the environment's; every other one is unset. */
export function useEnv(values: Readonly<Record<string, string | undefined>>): void {
  caseEnv.clear();
  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith("EVO_AUTH_")) throw new Error(`useEnv takes EVO_AUTH_* variables only; ${name} is not one`);
    if (value !== undefined) caseEnv.set(name, value);
  }
}

export type Mode = "proxy" | "dev";

/** The validated config: production behind the proxy, or the development cookie mode on localhost. */
export function makeConfig(fake: FakeGithub, mode: Mode, overrides: Partial<AuthConfigInput> = {}): AuthConfig {
  return validateConfig({
    publicUrl: mode === "proxy" ? PROD_URL : DEV_URL,
    ...(mode === "dev" ? { cookies: { devMode: true } } : {}),
    providers: [fake.provider],
    ...overrides,
  });
}

// ---- the deployment ----

/** One argument object the app sent to a component function. */
export interface Sent {
  readonly kind: "query" | "mutation";
  readonly args: Record<string, unknown>;
}

type ActionHandler = (ctx: GenericActionCtx<GenericDataModel>, request: Request) => Promise<Response>;

/** How often the mounted HTTP actions read request metadata. */
export interface MetadataReads {
  count: number;
}

function tap(ctx: GenericActionCtx<GenericDataModel>, sent: Sent[], reads: MetadataReads): GenericActionCtx<GenericDataModel> {
  return {
    ...ctx,
    meta: {
      ...ctx.meta,
      getRequestMetadata: () => {
        reads.count += 1;
        return ctx.meta.getRequestMetadata();
      },
    },
    runQuery: ((reference: Any, args: Record<string, unknown>) => {
      sent.push({ kind: "query", args });
      return ctx.runQuery(reference, args);
    }) as Any,
    runMutation: ((reference: Any, args: Record<string, unknown>) => {
      sent.push({ kind: "mutation", args });
      return ctx.runMutation(reference, args);
    }) as Any,
  };
}

/** A real router whose mounted HTTP actions receive a recording ctx. */
export function recordingRouter(sent: Sent[], reads: MetadataReads = { count: 0 }): HttpRouter {
  const router = httpRouter();
  const route = router.route;
  router.route = (spec) => {
    const inner = (spec.handler as unknown as { readonly _handler: ActionHandler })._handler;
    return route({ ...spec, handler: httpActionGeneric((ctx, request) => inner(tap(ctx, sent, reads), request)) });
  };
  return router;
}

/** A convex-test deployment of the client test app with `router` as its convex/http.ts and the component installed. */
export function deployment(router: HttpRouter): { t: Any; component: Any } {
  const t: Any = convexTest({
    schema: appSchema,
    modules: { ...appModules, "./app/http.ts": () => Promise.resolve({ default: router }) },
    transactionLimits: true,
  } as Any);
  const component = t.registerComponent("evoauth", componentSchema, componentModules);
  return { t, component };
}

export interface WorldOptions {
  readonly mode?: Mode;
  readonly config?: Partial<AuthConfigInput>;
  /** false: registerRoutes gets no hooks. */
  readonly hooks?: boolean;
  readonly fake?: FakeGithub;
}

export interface World {
  readonly t: Any;
  readonly component: Any;
  readonly router: HttpRouter;
  readonly mode: Mode;
  readonly config: AuthConfig;
  readonly env: TestEnv;
  readonly fake: FakeGithub;
  readonly origin: string;
  /** Every argument object sent to the component, in order. */
  readonly sent: Sent[];
  /** The calls of ctx.meta.getRequestMetadata the mounted HTTP actions made. */
  readonly metadataReads: MetadataReads;
  /** Every response t.fetch returned, in order. */
  readonly responses: Response[];
}

export async function createWorld(options: WorldOptions = {}): Promise<World> {
  const mode = options.mode ?? "proxy";
  const fake = options.fake ?? createFakeGithub();
  const env = await makeEnv(fake, mode === "proxy");
  useEnv(env.values);
  const config = makeConfig(fake, mode, options.config);
  const sent: Sent[] = [];
  const metadataReads: MetadataReads = { count: 0 };
  const router = recordingRouter(sent, metadataReads);
  control.emailConfig = config;
  const emailJob = internal.email.emailJob as never;
  registerRoutes(router, components.evoauth, options.hooks === false ? { config, emailJob } : { config, hooks: HOOKS, emailJob });
  const { t, component } = deployment(router);
  return { t, component, router, mode, config, env, fake, origin: new URL(config.publicUrl).origin, sent, metadataReads, responses: [] };
}

// ---- requests ----

export interface SendOptions {
  readonly method?: string;
  /** The Origin header; POSTs carry the world's origin unless this says otherwise, null for none. */
  readonly origin?: string | null;
  readonly cookie?: string | null;
  readonly bearer?: string;
  readonly body?: string;
  /** Headers laid over the proxy's two and the user agent; an empty string removes one. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Convex request metadata; null sends none (ip and userAgent null). */
  readonly metadata?: { readonly ip?: string | null; readonly userAgent?: string | null } | null;
}

/** Sends a request to the mounted routes with t.fetch, as the app's proxy would forward it in proxy mode. */
export async function send(world: World, path: string, options: SendOptions = {}): Promise<Response> {
  const method = options.method ?? "GET";
  const headers = new Headers({ "user-agent": USER_AGENT });
  if (world.mode === "proxy") {
    headers.set("X-Evo-Proxy-Secret", world.env.values["EVO_AUTH_PROXY_SECRET"] as string);
    headers.set("X-Evo-Client-IP", PROXY_CLIENT_IP);
  }
  const origin = options.origin === undefined ? (method === "POST" ? world.origin : null) : options.origin;
  if (origin !== null) headers.set("origin", origin);
  if (options.cookie !== undefined && options.cookie !== null) headers.set("cookie", options.cookie);
  if (options.bearer !== undefined) headers.set("authorization", `Bearer ${options.bearer}`);
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    if (value === "") headers.delete(name);
    else headers.set(name, value);
  }
  const metadata = options.metadata === undefined ? { ip: METADATA_IP, userAgent: USER_AGENT } : options.metadata;
  const accessor = metadata === null ? world.t : world.t.withRequestMetadata(metadata);
  const response: Response = await accessor.fetch(path, { method, headers, ...(options.body === undefined ? {} : { body: options.body }) });
  world.responses.push(response);
  return response;
}

/** A browser: the cookies it holds, as Set-Cookie lines left them. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(
    readonly world: World,
    readonly userAgent: string = USER_AGENT,
  ) {}

  header(): string | null {
    if (this.jar.size === 0) return null;
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  apply(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0] as string;
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      if (/; Max-Age=0(;|$)/.test(line)) this.jar.delete(name);
      else this.jar.set(name, pair.slice(eq + 1));
    }
  }

  async send(path: string, options: SendOptions = {}): Promise<Response> {
    const response = await send(this.world, path, { cookie: this.header(), ...options, headers: { "user-agent": this.userAgent, ...options.headers } });
    this.apply(response);
    return response;
  }

  /** The cookie whose name ends with `suffix` (session, refresh, uat or the oauth cookie). */
  cookie(suffix: string): string | undefined {
    for (const [name, value] of this.jar) if (name.endsWith(suffix)) return value;
    return undefined;
  }
}

/** Start, the fake's authorize step and the callback, all through the mounted routes, in one browser. */
export async function signIn(world: World, browser: Browser = new Browser(world)): Promise<{ browser: Browser; response: Response; oauthCookies: string[] }> {
  const started = await browser.send(`${world.config.basePath}/github/start?redirect=%2Fdashboard`);
  expect(started.status).toBe(302);
  const oauthCookies = started.headers.getSetCookie().map((line) => (line.split(";")[0] as string).split("=").slice(1).join("="));
  const back = world.fake.authorize(started.headers.get("location") as string);
  return { browser, response: await browser.send(back), oauthCookies };
}

/** The session id the uat cookie names. */
export function sessionIdOf(browser: Browser): string {
  const uat = browser.cookie("uat") as string;
  return uat.slice(uat.indexOf(".") + 1);
}

// ---- reading state ----

/**
 * Runs the scheduled functions due now: the timers convex-test set for them fire (setTimeout is faked here), and the
 * functions they started are awaited. The email job and a sweep at delay 0 run; a sweep's successor, due ten minutes
 * later, does not. The fake clock moves a second, not zero: convex-test measures a job's delay from the scheduling
 * mutation's time, which it keeps later than the last commit, so a job scheduled "now" can be a millisecond or so ahead
 * of the wall clock.
 */
export async function runDueJobs(world: World): Promise<void> {
  vi.advanceTimersByTime(1_000);
  await world.t.finishInProgressScheduledFunctions();
}

/** The component's scheduled functions that have not run, with their arguments. */
export async function pendingJobs(world: World): Promise<{ name: string; args: unknown[] }[]> {
  const rows = (await world.t.query(world.component.testOnlyReads.jobs, {})) as { name: string; args: unknown[]; state: { kind: string } }[];
  return rows.filter((row) => row.state.kind === "pending").map((row) => ({ name: row.name, args: row.args }));
}

export async function componentRows(world: World, table: string): Promise<Record<string, Any>[]> {
  return (await world.t.query(world.component.testOnlyReads.rows, { table })) as Record<string, Any>[];
}

export async function appRows(world: World, table: "appLog" | "hookLog"): Promise<Record<string, Any>[]> {
  return (await world.t.run((ctx: Any) => ctx.db.query(table).collect())) as Record<string, Any>[];
}

// ---- tokens ----

export function decodeJwt(token: string): { header: Record<string, Any>; payload: Record<string, Any> } {
  const [header, payload] = token.split(".") as [string, string];
  const text = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, Any>;
  return { header: text(header), payload: text(payload) };
}

/** True when `token`'s ES256 signature verifies under the public JWK. */
export async function verifiesWith(token: string, jwk: Record<string, string>): Promise<boolean> {
  const [header, payload, signature] = token.split(".") as [string, string, string];
  const key = await crypto.subtle.importKey("jwk", { kty: jwk["kty"], crv: jwk["crv"], x: jwk["x"], y: jwk["y"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const signed = new TextEncoder().encode(`${header}.${payload}`);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, new Uint8Array(fromBase64url(signature)), signed);
}

/** The JSON refusal body for `code`, exactly. */
export async function expectRefusal(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await response.clone().text()).toBe(JSON.stringify({ error: code }));
}

/** Every header of the handler's unavailable refusal, as Headers lists them. */
export const UNAVAILABLE_HEADERS = Object.freeze([
  ["cache-control", "private, no-store"],
  ["content-type", "application/json"],
  ["vary", "Cookie"],
]);

/** The unavailable refusal exactly: 503, these headers and no other (no Set-Cookie), and the body unless HEAD. */
export async function expectUnavailable(response: Response, method = "GET"): Promise<void> {
  expect(response.status).toBe(503);
  expect([...response.headers]).toEqual(UNAVAILABLE_HEADERS);
  expect(response.headers.getSetCookie()).toEqual([]);
  if (method !== "HEAD") expect(await response.clone().text()).toBe(JSON.stringify({ error: "unavailable" }));
}

/** Every line console.warn receives from here on, its arguments joined by spaces; nothing is printed. */
export function captureWarnings(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  });
  return lines;
}

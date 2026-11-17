// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0115 REQ-0119 ARC-0058 ARC-0065 IMP-0076
// createServer (ARC-0065): core's Fetch handler over the SQLite storage, served on node:http, with the job runner.
//
// At the call, before anything is opened: the options are read once and checked, each refusal naming the setting and
// never its value; the storage settings are derived from the validated config as the Convex client derives them, and
// with the app's hooks make the context every operation runs with (ARC-0058); createAuth is built with the adapter's
// clock. Outside cookies.devMode the server needs a way to know each request's client address: the proxy secret, so
// core reads it from createAuthProxy's headers, or trustedProxies, so the glue reads it from X-Forwarded-For. Without
// either it refuses to start, the rule the Convex client applies to the proxy secret.
//
// start() takes the job runner's lease (or fails with the runner's message) and starts the background work without
// binding a port: an app that mounts the handler in its own Node server calls it once at boot. The handler answers
// before start(), but no job runs until it is called. listen() calls start(), then binds the port, and resolves with
// the bound address; the background work starts once however often either is called. close() stops accepting
// connections, lets the requests in progress finish, stops the runner, which releases the lease, and closes the
// storage; a request that reaches the server after close() is answered unavailable.
//
// Signed webhooks (ARC-0064): the webhooks option lists the endpoints, and their secrets are read from the
// environment here, so a bad endpoint or a missing or malformed secret refuses createServer, naming the endpoint or the
// variable. The webhook writer's hooks and slot join the context, so every operation writes its deliveries in its own
// transaction, whether the app listens or mounts the handler. The delivery loop runs beside the job runner, under the
// same lease: start() starts it once the runner holds the lease, the shutdown stops it before the runner releases the
// lease, and a runner that finds its lease lost stops it too.

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { AuthError, createAuth, isValidatedConfig, type AuthConfig, type AuthSecrets, type Logger } from "@evo-auth/core";
import type { Hook, Hooks, InvitationCreatedEvent, OperationContext, StorageSettings } from "@evo-auth/core/storage";
import { createJobRunner, type JobRunner } from "../jobs/runner.js";
import { adapterOf, type SqliteAdapter, type SqliteStorage } from "../storage/adapter.js";
// trace: REQ-0024 REQ-0118 ARC-0064 IMP-0077
import { createWebhooks, readWebhookEndpoints, type WebhookEndpointInput } from "../webhooks/index.js";
import { connectionAddress, normaliseIp, readTrustedProxies } from "./address.js";
import { refuseTarget, toRequest, writeResponse } from "./glue.js";

/** Where listen() binds. */
export interface ListenOptions {
  /** 127.0.0.1 when not given. A host that is not loopback is refused unless `public` is true. */
  readonly host?: string;
  /** Required. 0 lets the system choose a free port; listen() resolves with the one it chose. */
  readonly port: number;
  /** Allows a host that is not loopback. There is no TLS: a proxy in front (Caddy, nginx) terminates it. */
  readonly public?: boolean;
}

export interface ServerOptions {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  /** The object fromEnv(env, "auth") returned. */
  readonly secrets: AuthSecrets;
  /** The storage createSqliteStorage returned. The server closes it in close(). */
  readonly storage: SqliteStorage;
  readonly listen: ListenOptions;
  /** The IP addresses of the proxies whose X-Forwarded-For is believed. Empty unless set. */
  readonly trustedProxies?: readonly string[];
  /**
   * The app's hooks. The user hooks and onSignIn run inside the operation that triggered them; onInvitationCreated runs
   * after the invitation's operation has committed, and one that throws is logged as invitation.hook_failed and changes
   * nothing else (review 14 section 13 ruling 1).
   */
  readonly hooks?: ServerHooks;
  /**
   * The endpoints that receive signed webhooks, each with an id (^[a-z][a-z0-9]{1,31}$) and an https URL, or http on
   * localhost, 127.0.0.1 or [::1]. Each endpoint's secret is read from EVO_AUTH_WEBHOOK_{ID}_SECRET, and during a
   * rotation EVO_AUTH_WEBHOOK_{ID}_SECRET_PREVIOUS. An endpoint's optional `events` lists the event types it receives,
   * each known and none twice; without it the endpoint receives user.created, user.updated and user.deleted only. None
   * unless set.
   */
  readonly webhooks?: readonly WebhookEndpointInput[];
  /** Receives event names and reason codes only. Console by default. */
  readonly logger?: Logger;
}

/** What the app's own Node server saw of the connection, for an app that mounts the handler itself. */
export interface HandlerConnection {
  /** The peer address of the connection; trustedProxies applies to it as to the server's own connections. */
  readonly remoteAddress?: string;
}

/** The Fetch function. Without a remoteAddress only the proxy secret gives the request a client address. */
export type ServerHandler = (request: Request, connection?: HandlerConnection) => Promise<Response>;

/** The address listen() bound. */
export interface ListeningAddress {
  readonly host: string;
  readonly port: number;
}

export interface AuthServer {
  readonly handler: ServerHandler;
  /** Takes the job runner's lease and starts the background work, without binding a port. Starts it once. */
  start(): Promise<void>;
  /** Calls start(), binds the port and resolves with the bound address. */
  listen(): Promise<ListeningAddress>;
  /** Stops accepting, lets the requests in progress finish, stops the runner and closes the storage. Safe to call twice. */
  close(): Promise<void>;
}

const OPTION_KEYS: ReadonlySet<PropertyKey> = new Set(["config", "secrets", "storage", "listen", "trustedProxies", "hooks", "webhooks", "logger"]);
const LISTEN_KEYS: ReadonlySet<PropertyKey> = new Set(["host", "port", "public"]);
const HOOK_NAMES: ReadonlySet<PropertyKey> = new Set(["onUserCreated", "onUserUpdated", "onUserDeleted", "onSignIn", "onInvitationCreated"]);
const DEFAULT_HOST = "127.0.0.1";

/** The same line core's default logger writes, for the runner's events when no logger is given. */
const consoleLogger: Logger = (event, code) => {
  console.warn(code === undefined ? `[evo-auth] ${event}` : `[evo-auth] ${event} ${code}`);
};

/** True for localhost and for any address of the loopback range (127.0.0.0/8, ::1, and their IPv4-mapped forms). */
function isLoopback(host: string): boolean {
  if (host === "localhost") return true;
  const address = normaliseIp(host);
  if (address === null) return false;
  return address === "::1" || (isIP(address) === 4 && address.startsWith("127."));
}

function readListen(value: unknown): { readonly host: string; readonly port: number } {
  if (value === null || typeof value !== "object") throw new TypeError("createServer: listen must be { host?, port, public? }");
  for (const key of Reflect.ownKeys(value)) {
    if (!LISTEN_KEYS.has(key)) throw new TypeError(`createServer: listen may hold only host, port and public; ${String(key)} is not one of them`);
  }
  const { host = DEFAULT_HOST, port, public: open } = value as { readonly host?: unknown; readonly port?: unknown; readonly public?: unknown };
  if (port === undefined) throw new TypeError("createServer: listen.port is required");
  if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65_535) throw new TypeError("createServer: listen.port must be a whole number from 0 to 65535");
  if (typeof host !== "string" || host === "") throw new TypeError("createServer: listen.host must be a host name or IP address");
  if (open !== undefined && typeof open !== "boolean") throw new TypeError("createServer: listen.public must be true or false");
  if (open !== true && !isLoopback(host)) {
    throw new TypeError("createServer: listen.host is not a loopback address; set listen.public to true to listen on it, with TLS terminated by a proxy in front");
  }
  return { host, port };
}

/** createServer's hooks: the operation hooks, and onInvitationCreated, which runs after its operation commits. */
type ServerHooks = Hooks & { readonly onInvitationCreated?: Hook<InvitationCreatedEvent> };

function readHooks(value: unknown): ServerHooks {
  if (value === undefined) return Object.freeze({});
  if (value === null || typeof value !== "object") throw new TypeError("createServer: hooks must be an object of functions");
  const hooks: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (!HOOK_NAMES.has(key)) throw new TypeError(`createServer: hooks may hold only ${[...HOOK_NAMES].join(", ")}; ${String(key)} is not one of them`);
    const hook: unknown = (value as Record<PropertyKey, unknown>)[key];
    if (hook === undefined) continue;
    if (typeof hook !== "function") throw new TypeError(`createServer: hooks.${String(key)} must be a function`);
    hooks[key as string] = hook;
  }
  return Object.freeze(hooks) as ServerHooks;
}

/**
 * The settings the flows read, each from the setting its StorageSettings doc names, as the Convex client derives them.
 * The command line derives them with this same function, so a command runs with the settings the server does.
 */
export function storageSettings(config: AuthConfig): StorageSettings {
  const { sign_in_account: signIn, session_refresh: refresh } = config.rateLimits;
  return Object.freeze({
    sessionLifetimeSeconds: config.session.lifetimeSeconds,
    refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
    authEventsRetentionSeconds: config.authEvents.retentionSeconds,
    signInAccountLimit: Object.freeze({ limit: signIn.limit, windowSeconds: signIn.windowSeconds }),
    sessionRefreshLimit: Object.freeze({ limit: refresh.limit, windowSeconds: refresh.windowSeconds }),
    secondFactor: Object.freeze({ enabled: config.secondFactor.enabled, required: config.secondFactor.required, passkeys: config.passkeys.enabled }),
  });
}

/** Core's unavailable refusal, for a request that arrives once the server is closing: JSON, no Set-Cookie. */
function unavailable(): Response {
  const error = new AuthError("unavailable");
  return new Response(JSON.stringify({ error: error.code }), {
    status: error.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}

function readConnection(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object") throw new TypeError("server.handler: the second argument must be { remoteAddress? }");
  const { remoteAddress } = value as { readonly remoteAddress?: unknown };
  if (remoteAddress !== undefined && typeof remoteAddress !== "string") throw new TypeError("server.handler: remoteAddress must be the peer address as text");
  return remoteAddress;
}

function bind(server: Server, host: string, port: number): Promise<ListeningAddress> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => reject(error);
    server.once("error", failed);
    server.listen({ host, port }, () => {
      server.off("error", failed);
      const bound = server.address();
      resolve(Object.freeze({ host, port: typeof bound === "object" && bound !== null ? bound.port : port }));
    });
  });
}

/** Builds the server; nothing is bound until listen(). Every option is checked here. */
export function createServer(options: ServerOptions): AuthServer {
  if (options === null || typeof options !== "object") throw new TypeError("createServer: options must be { config, secrets, storage, listen, trustedProxies?, hooks?, webhooks?, logger? }");
  for (const key of Reflect.ownKeys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new TypeError(`createServer: options may hold only config, secrets, storage, listen, trustedProxies, hooks, webhooks and logger; ${String(key)} is not one of them`);
    }
  }
  const given = options as Partial<Record<keyof ServerOptions, unknown>>;
  const { config, secrets } = given;
  if (!isValidatedConfig(config)) throw new TypeError("createServer: config must be the object validateConfig returned");
  const found = adapterOf(given.storage);
  if (found === undefined) throw new TypeError("createServer: storage must be the storage createSqliteStorage returned");
  const adapter: SqliteAdapter = found;
  const { host, port } = readListen(given.listen);
  const trusted = readTrustedProxies(given.trustedProxies);
  const { onInvitationCreated, ...hooks } = readHooks(given.hooks);
  if (given.logger !== undefined && typeof given.logger !== "function") throw new TypeError("createServer: logger must be a function");
  const logger = (given.logger as Logger | undefined) ?? consoleLogger;
  const webhooks = createWebhooks({ storage: adapter, endpoints: readWebhookEndpoints(given.webhooks), hooks, logger });

  // createAuth refuses secrets that are not the auth-role object fromEnv made, naming EVO_AUTH_SECRET.
  const auth = createAuth(config, secrets as AuthSecrets, { ...(given.logger === undefined ? {} : { logger }), clock: () => adapter.clock.now() });
  const proxySecret = (secrets as AuthSecrets).proxySecret();
  const proxyMode = proxySecret !== null;
  proxySecret?.fill(0);
  if (!proxyMode && trusted.size === 0 && !config.cookies.devMode) {
    throw new TypeError(
      "createServer: outside cookies.devMode, set EVO_AUTH_PROXY_SECRET (requests through createAuthProxy) or trustedProxies (requests through a proxy that sets X-Forwarded-For), so each request's client address is known",
    );
  }

  // The context every operation runs with: the app's hooks with the webhook writer around them, and its slot.
  // onInvitationCreated is not among them: each request's handler context carries it, and the route runs it after the
  // operation has committed, so the link never reaches storage (ARC-0084).
  const context: OperationContext = Object.freeze({
    settings: storageSettings(config),
    hooks: webhooks.hooks,
    ...(webhooks.webhookSlot === undefined ? {} : { webhookSlot: webhooks.webhookSlot }),
  });
  const storage = adapter.operations(context);
  const origin = new URL(config.publicUrl).origin;

  let closing: Promise<void> | undefined;
  let started: Promise<void> | undefined;
  let listening: Promise<ListeningAddress> | undefined;
  let httpServer: Server | undefined;
  let runner: JobRunner | undefined;
  const inProgress = new Set<Promise<unknown>>();
  // Whether the auth side is local (review 21, "devConsoleSender's local rule, by host" W4): false until listen() has
  // bound its address, then whether that host is loopback. Every handler call and email job passes it to core at the time
  // of the call. An app that mounts the handler and calls only start() never sets it: the configured host is not where a
  // mounted handler is served.
  let localAuthSide = false;

  const handler: ServerHandler = (request, connection) => {
    const remoteAddress = readConnection(connection);
    if (closing !== undefined) return Promise.resolve(unavailable());
    const address = proxyMode ? undefined : connectionAddress(request.headers, remoteAddress, trusted);
    const answer = auth.handler(request, {
      storage,
      localAuthSide,
      ...(address === undefined ? {} : { connectionAddress: address }),
      ...(onInvitationCreated === undefined ? {} : { onInvitationCreated }),
    });
    inProgress.add(answer);
    void answer.then(
      () => inProgress.delete(answer),
      () => inProgress.delete(answer),
    );
    return answer;
  };

  async function serveNode(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
    try {
      const request = toRequest(incoming, origin);
      if (request === null) {
        refuseTarget(outgoing);
        return;
      }
      const remoteAddress = incoming.socket.remoteAddress;
      const response = await handler(request, remoteAddress === undefined ? {} : { remoteAddress });
      // A connection is not kept open past a response written while the server is closing.
      if (closing !== undefined) outgoing.shouldKeepAlive = false;
      await writeResponse(response, outgoing);
    } catch {
      logger("server.request_failed");
      if (!outgoing.headersSent) {
        outgoing.statusCode = 500;
        outgoing.end();
      } else {
        outgoing.destroy();
      }
    }
  }

  async function runBackground(): Promise<void> {
    // A lost lease stops the delivery loop with the runner; taking the lease again is not attempted.
    // The email job (review 15 section 5) runs with core's auth and the server's storage, after the route has answered.
    const emailJob = (challengeId: string) => auth.sendEmailChallenge(challengeId, { storage, localAuthSide });
    const jobs = createJobRunner({ storage: adapter, context, logger, onLeaseLost: () => void webhooks.loop.stop(), emailJob });
    await jobs.start();
    runner = jobs;
    webhooks.loop.start();
  }

  function start(): Promise<void> {
    if (closing !== undefined) return Promise.reject(new Error("createServer: start() was called after close()"));
    if (started === undefined) {
      const attempt = runBackground();
      started = attempt;
      // A start refused at boot, the lease held by another server, may be tried again.
      attempt.catch(() => {
        if (started === attempt) started = undefined;
      });
    }
    return started;
  }

  async function listenOn(): Promise<ListeningAddress> {
    await start();
    const server = createHttpServer((incoming, outgoing) => void serveNode(incoming, outgoing));
    const bound = await bind(server, host, port);
    httpServer = server;
    localAuthSide = isLoopback(host);
    return bound;
  }

  async function shutDown(): Promise<void> {
    await listening?.catch(() => undefined);
    await started?.catch(() => undefined);
    const server = httpServer;
    if (server !== undefined) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
    }
    await Promise.allSettled(inProgress);
    // The delivery loop stops before the runner releases the lease.
    await webhooks.loop.stop();
    await runner?.stop();
    await adapter.close();
  }

  return Object.freeze({
    handler,
    start,
    listen(): Promise<ListeningAddress> {
      if (closing !== undefined) return Promise.reject(new Error("createServer: listen() was called after close()"));
      if (listening !== undefined) return Promise.reject(new Error("createServer: listen() has already been called"));
      listening = listenOn();
      return listening;
    },
    close(): Promise<void> {
      closing ??= shutDown();
      return closing;
    },
  });
}

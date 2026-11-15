// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0098 REQ-0099 REQ-0100 REQ-0101 REQ-0102 TST-0087 TST-0088 TST-0089
// Shared support for the admin route tests: users made directly on the in-memory adapter before the config exists,
// so their ids can be listed in admins.userIds; then createAuth over that config, a storage that records each
// operation the routes call (and lets a test replace one), real access tokens signed with the test keys, and requests
// sent through auth.handler only. Every response is checked for the rules that hold on all of them. Keys and secrets
// are generated per world; nothing here prints a token or a secret.

import { expect } from "vitest";
import type { AuthConfig, AuthConfigInput } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { createAuth } from "../../src/create-auth.js";
import { deriveRefreshMacKey, newJti, newNonce, newSessionId, nonceHash, refreshToken } from "../../src/crypto/index.js";
import type { ErrorCode } from "../../src/errors/index.js";
import type { InvitationHook } from "../../src/api/invitation.js";
import type { AuthHandler } from "../../src/handler/index.js";
import { loadSigningKey } from "../../src/keys/index.js";
import type { AuthSecrets, SigningKeyEntry } from "../../src/secrets/index.js";
import { createSession } from "../../src/storage/flows/session.js";
import { OPERATION_NAMES, flows, type OperationName, type Storage, type Transaction, type UserFields } from "../../src/storage/index.js";
import { type MemoryAdapter, type MemoryClock, createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";
import { createAccessTokenSigner, type AccessTokenSigner } from "../../src/tokens/sign.js";
import { createTestConfig } from "../../test-support/index.js";
import { expectEveryResponseRules } from "../handler/support.js";
import { countingTransaction } from "../session/support.js";

export const SECOND = 1000;
export const ORIGIN = "https://app.example.com";
export const BASE = `${ORIGIN}/auth`;

/** Planted in privateMetadata as a key and as a value, so a leak anywhere is found by a search of the text. */
export const PRIVATE_MARKER = "private-marker-admin-5e2a";

/** The nine admin paths with their one method, and a valid input for each when `target` is a user and `session` theirs. */
export const ADMIN_PATHS = [
  ["/admin/users", "GET"],
  ["/admin/user", "GET"],
  ["/admin/user/sessions", "GET"],
  ["/admin/events", "GET"],
  ["/admin/user/ban", "POST"],
  ["/admin/user/unban", "POST"],
  ["/admin/user/delete", "POST"],
  ["/admin/sessions/revoke", "POST"],
  ["/admin/sessions/revoke-all", "POST"],
] as const;

export type AdminPath = (typeof ADMIN_PATHS)[number][0];

/** One storage operation the routes made, with its arguments and its transaction calls. */
export interface StorageCall {
  readonly operation: OperationName;
  readonly args: readonly unknown[];
  readonly tx: string[];
}

/** A user made for a test: their id, and a live session with its id and its generation-0 refresh nonce. */
export interface Person {
  readonly userId: string;
  readonly sessionId: string;
  readonly login: string;
  readonly nonce: string;
}

export interface WorldOptions {
  /** Labels of the users to make before the config, and which of them are listed as admins. */
  readonly people?: readonly string[];
  readonly admins?: readonly string[];
  readonly config?: Partial<AuthConfigInput>;
  /** Variables laid over the generated env. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Operations replaced in the recorded storage. */
  readonly replace?: Partial<Record<OperationName, (...args: unknown[]) => Promise<unknown>>>;
  /** The app's onInvitationCreated, given to the handler on every request. */
  readonly onInvitationCreated?: InvitationHook;
}

export interface World {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  /** The generated environment, secrets included, for scans that must find none of its values. */
  readonly env: Readonly<Record<string, string>>;
  readonly clock: MemoryClock;
  readonly adapter: MemoryAdapter;
  readonly storage: Storage;
  readonly calls: StorageCall[];
  readonly logLines: [string, ErrorCode | undefined][];
  readonly handler: AuthHandler;
  readonly people: Readonly<Record<string, Person>>;
  /** A copy of every response that left the handler, in order, its body unread. */
  readonly responses: Response[];
  /** A fresh access token for a user's session, signed now. */
  token(userId: string, sessionId: string): Promise<string>;
  /** The Cookie header a signed-in browser of `person` sends: the session cookie, the refresh cookie and uat. */
  browserCookies(person: Person): Promise<string>;
  /** Sends a request through auth.handler and checks the rules every response follows. */
  send(path: string, options?: SendOptions): Promise<Response>;
  /** auth.sendEmailChallenge, the email job, as createAuth made it for this world. */
  readonly sendEmailChallenge: (challengeId: string, context: { readonly storage: Storage }) => Promise<void>;
  /** Replaces one operation of the recorded storage from now on, or restores it with undefined. */
  replace(operation: OperationName, fn: ((...args: unknown[]) => Promise<unknown>) | undefined): void;
}

export interface SendOptions {
  readonly method?: string;
  /** The person whose session's token is sent as a Bearer token. */
  readonly as?: Person;
  /** A raw Authorization header value, sent instead. */
  readonly authorization?: string;
  /** A Cookie header. */
  readonly cookie?: string;
  readonly origin?: string | null;
  readonly body?: string;
}

let counter = 0;

/** Inserts a user with a GitHub account and a live session, in one operation; returns the person. */
export async function addPerson(adapter: MemoryAdapter, label: string, fields: Partial<UserFields> = {}): Promise<Person> {
  counter += 1;
  const login = `${label}-login-${counter}`;
  const sessionId = newSessionId();
  const nonce = newNonce();
  const hash = await nonceHash(nonce);
  const userId = await adapter.transact(async (tx) => {
    const now = tx.now();
    const id = await tx.insert("users", {
      displayName: `${label} name`,
      avatarUrl: `https://avatars.example.com/${label}.png`,
      createdAt: now,
      updatedAt: now,
      publicMetadata: { label },
      privateMetadata: { [PRIVATE_MARKER]: PRIVATE_MARKER, note: `secret note ${PRIVATE_MARKER}` },
      ...fields,
    });
    await tx.insert("accounts", { userId: id, provider: "github", providerUserId: `gh-${counter}`, login, linkedAt: now });
    const created = await createSession(tx, { sessionId, userId: id, userAgent: `${label} Browser/1.0`, nonceHash: hash });
    if (created.outcome !== "created") throw new Error("test setup: createSession refused a new session id");
    return id;
  });
  return { userId, sessionId, login, nonce };
}

/**
 * The Cookie pairs of a person's uat and generation-0 refresh token, as the browser sends them to {basePath}: the uat
 * names the session whose refresh candidates are read (ARC-0121's reverify answers rotate them).
 */
export async function refreshCookie(world: Pick<World, "config" | "secrets">, person: Person): Promise<string> {
  const names = createCookies(world.config).names;
  const value = await refreshToken(await deriveRefreshMacKey(world.secrets.masterSecret()), person.sessionId, 0, person.nonce);
  return `${names.uat}=1700000000.${person.sessionId}; ${names.refresh}=${value}`;
}

/** The claims of a compact token, decoded without a check: for reading what a route answered. */
export function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(atob((token.split(".")[1] as string).replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
}

/** Another live session for an existing user; returns its id. */
export async function addSession(adapter: MemoryAdapter, userId: string, userAgent = "Second Browser/2.0"): Promise<string> {
  const sessionId = newSessionId();
  const hash = await nonceHash(newNonce());
  await adapter.transact(async (tx) => {
    const created = await createSession(tx, { sessionId, userId, userAgent, nonceHash: hash });
    if (created.outcome !== "created") throw new Error("test setup: createSession refused a new session id");
  });
  return sessionId;
}

/** Sets a session's lastVerifiedAt directly, as a reverification callback would. */
export async function setLastVerifiedAt(world: World, sessionId: string, at: number | undefined): Promise<void> {
  await world.adapter.transact(async (tx) => {
    const [row] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
    if (row === undefined) throw new Error("test: no session row has that id");
    await tx.patch("sessions", row._id, { lastVerifiedAt: at });
  });
}

/** Makes a person's session freshly reverified, now. */
export function reverified(world: World, person: Person): Promise<void> {
  return setLastVerifiedAt(world, person.sessionId, world.clock.now());
}

/** Runs a flow as one operation on the adapter, for setup the routes do not offer. */
export function run<T>(world: World, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return world.adapter.transact(fn);
}

export async function createWorld(options: WorldOptions = {}): Promise<World> {
  const clock = createMemoryClock();
  const adapter = createMemoryAdapter({ clock });
  const people: Record<string, Person> = {};
  for (const label of options.people ?? ["A", "B", "C", "D"]) people[label] = await addPerson(adapter, label);
  const admins = (options.admins ?? ["A", "D"]).map((label) => {
    const person = people[label];
    if (person === undefined) throw new Error(`test setup: no person ${label}`);
    return person.userId;
  });
  const { config, secrets, env } = await createTestConfig({
    config: { admins: { userIds: admins }, ...options.config },
    ...(options.env === undefined ? {} : { env: options.env }),
  });

  const calls: StorageCall[] = [];
  const replaced: Partial<Record<OperationName, (...args: unknown[]) => Promise<unknown>>> = { ...options.replace };
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        const call: StorageCall = { operation, args, tx: [] };
        calls.push(call);
        const replacement = replaced[operation];
        if (replacement !== undefined) return replacement(...args);
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(countingTransaction(tx, call.tx), ...args));
      },
    ]),
  ) as unknown as Storage;

  const logLines: [string, ErrorCode | undefined][] = [];
  const auth = createAuth(config, secrets, {
    logger: (event, code) => {
      logLines.push([event, code]);
    },
    clock: () => clock.now(),
  });
  const signer: AccessTokenSigner = createAccessTokenSigner(config);
  const signingKey: SigningKeyEntry = await loadSigningKey(secrets);
  const responses: Response[] = [];
  const jar = createCookies(config);
  const macKey = await deriveRefreshMacKey(secrets.masterSecret());

  const world: World = {
    config,
    secrets,
    env,
    clock,
    adapter,
    storage,
    calls,
    logLines,
    handler: auth.handler,
    sendEmailChallenge: (challengeId, context) => auth.sendEmailChallenge(challengeId, context),
    people,
    responses,
    async token(userId, sessionId) {
      const signed = await signer.signAccessToken(signingKey, {
        userId,
        sessionId,
        displayName: "Admin Tester",
        avatarUrl: null,
        expiresAt: clock.now() + config.session.lifetimeSeconds * SECOND,
        jti: newJti(),
        issuedAtMs: clock.now(),
      });
      return signed.accessToken;
    },
    async browserCookies(person) {
      const refresh = await refreshToken(macKey, person.sessionId, 0, person.nonce);
      const uat = `${Math.floor(clock.now() / SECOND)}.${person.sessionId}`;
      const session = await world.token(person.userId, person.sessionId);
      return `${jar.names.session}=${session}; ${jar.names.refresh}=${refresh}; ${jar.names.uat}=${uat}`;
    },
    async send(path, sendOptions = {}) {
      const method = sendOptions.method ?? "GET";
      const headers = new Headers();
      const origin = sendOptions.origin === undefined ? (method === "POST" ? ORIGIN : null) : sendOptions.origin;
      if (origin !== null) headers.set("origin", origin);
      if (sendOptions.cookie !== undefined) headers.set("cookie", sendOptions.cookie);
      if (sendOptions.authorization !== undefined) headers.set("authorization", sendOptions.authorization);
      else if (sendOptions.as !== undefined) headers.set("authorization", `Bearer ${await world.token(sendOptions.as.userId, sendOptions.as.sessionId)}`);
      const init: RequestInit = { method, headers };
      if (sendOptions.body !== undefined) init.body = sendOptions.body;
      const response = await auth.handler(new Request(`${BASE}${path}`, init), {
        storage,
        connectionAddress: { source: "connection", address: "203.0.113.9" },
        ...(options.onInvitationCreated === undefined ? {} : { onInvitationCreated: options.onInvitationCreated }),
      });
      expectEveryResponseRules(response);
      // A copy whose body nobody reads, so a scan of every response can read them all afterwards.
      responses.push(response.clone());
      return response;
    },
    replace(operation, fn) {
      if (fn === undefined) delete replaced[operation];
      else replaced[operation] = fn;
    },
  };
  return world;
}

/**
 * Makes the recorded storage resolve each alias to the row of the id it stands for, as an adapter that accepts more
 * than one spelling of an id does (Convex's normalizeId): every operation runs its real flow on a transaction whose
 * get reads the aliased id. Nothing else changes; the stored row keeps its own id.
 */
export function resolveAliases(world: World, aliases: Readonly<Record<string, string>>): void {
  const aliased = (tx: Transaction): Transaction =>
    new Proxy(tx, {
      get(target, key) {
        if (key === "get") return (table: Parameters<Transaction["get"]>[0], id: string) => target.get(table, aliases[id] ?? id);
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  for (const operation of OPERATION_NAMES) {
    const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
    world.replace(operation, (...args) => world.adapter.transact((tx) => flow(aliased(tx), ...args)));
  }
}

/** The operations the routes called, by name. */
export function operations(world: World): OperationName[] {
  return world.calls.map((call) => call.operation);
}

/** A response as status, body and every header, for byte-for-byte comparisons. */
export async function capture(response: Response): Promise<string> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).sort();
  return JSON.stringify({ status: response.status, body: await response.clone().text(), headers });
}

/** The JSON refusal body for `code`, exactly. */
export async function expectRefusal(response: Response, status: number, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(await response.clone().text()).toBe(JSON.stringify({ error: code }));
}

/**
 * Every record and job but the bucket's own (the rate-limit counters, their sweep's guard and job): for "nothing was
 * written" checks around a request that was counted in a bucket.
 */
export function records(world: World): string {
  const tables = ["users", "accounts", "sessions", "authEvents"] as const;
  const guards = world.adapter.dump("cleanupJobs").filter((row) => row.key !== "ratelimit_sweep");
  const jobs = world.adapter.jobs.list().filter((pending) => pending.job.operation !== "sweepRateLimits");
  return JSON.stringify([tables.map((table) => world.adapter.dump(table)), guards, jobs]);
}

/** A JSON body for an admin POST. */
export function body(userId: string, sessionId?: string): string {
  return JSON.stringify(sessionId === undefined ? { userId } : { userId, sessionId });
}

/** A valid request for each admin path, aimed at `target` and one of their sessions. */
export function validRequest(path: AdminPath, target: Person): { path: string; method: string; body?: string } {
  switch (path) {
    case "/admin/users":
      return { path, method: "GET" };
    case "/admin/user":
    case "/admin/user/sessions":
      return { path: `${path}?userId=${encodeURIComponent(target.userId)}`, method: "GET" };
    case "/admin/events":
      return { path: `${path}?userId=${encodeURIComponent(target.userId)}`, method: "GET" };
    case "/admin/sessions/revoke":
      return { path, method: "POST", body: body(target.userId, target.sessionId) };
    default:
      return { path, method: "POST", body: body(target.userId) };
  }
}

/** The events the adapter holds about `userId`, oldest first, as the fields that matter here. */
export function eventsAbout(world: World, userId: string): { type: string; reason?: string; actorUserId?: string; sessionId?: string }[] {
  return world.adapter
    .dump("authEvents")
    .filter((event) => event.userId === userId)
    .map((event) => ({
      type: event.type,
      ...(event.reason === undefined ? {} : { reason: event.reason }),
      ...(event.actorUserId === undefined ? {} : { actorUserId: event.actorUserId }),
      ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    }));
}

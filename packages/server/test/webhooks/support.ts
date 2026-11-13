// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077 TST-0115 TST-0116
// Shared support for the webhook tests (TST-0115, TST-0116): a receiver on 127.0.0.1, on a port the OS picks, that
// records each request and answers as the test says, closed after its test; secrets made in memory; the server's
// webhooks over an adapter, its loop stopped after the test before the adapter closes; and the outbox read through a
// second connection.

import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Hooks, OperationContext, SignInProfile, Storage } from "@evo-auth/core/storage";
import { defaultStorageSettings } from "@evo-auth/core/testing";
import type { SqliteAdapter } from "../../src/storage/adapter.js";
import { createWebhooks, readWebhookEndpoints, type WebhookEventType, type Webhooks } from "../../src/webhooks/index.js";
import { closeAfter, secondConnection } from "../storage/support.js";

/** A new endpoint secret: whsec_ and the base64 of 32 random bytes. It lives only in the test's memory. */
export function newSecret(): string {
  return `whsec_${randomBytes(32).toString("base64")}`;
}

/** One request the receiver got: its headers, as Node lower-cases them, and its raw body. */
export interface Received {
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** How the receiver answers a request: a status, or "hang" (no answer), or "drop" (the connection closed unanswered). */
export type Answer = number | "hang" | "drop" | (() => Promise<number>);

export interface Receiver {
  readonly url: string;
  readonly received: Received[];
  /** The answer to the next requests; 200 until changed. */
  answer: Answer;
  /** Resolves once `count` requests have been received, or rejects after a few seconds. */
  waitFor(count: number): Promise<void>;
}

/** Starts a receiver on 127.0.0.1, closed with its connections after the test. */
export async function startReceiver(): Promise<Receiver> {
  const received: Received[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  const receiver: Receiver = {
    url: "",
    received,
    answer: 200,
    waitFor(count) {
      if (received.length >= count) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`test: ${received.length} of ${count} requests arrived`)), 5_000);
        waiters.push({ count, resolve: () => (clearTimeout(timer), resolve()) });
      });
    },
  };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string") headers[name] = value;
      received.push({ path: request.url ?? "", headers, body: Buffer.concat(chunks).toString("utf8") });
      for (const waiter of waiters.filter((w) => received.length >= w.count)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve();
      }
      const answer = receiver.answer;
      if (answer === "hang") return;
      if (answer === "drop") {
        request.socket.destroy();
        return;
      }
      void (typeof answer === "function" ? answer() : Promise.resolve(answer)).then((status) => {
        response.writeHead(status, status >= 300 && status < 400 ? { location: "/moved" } : {}).end();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closeAfter({
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
  const { port } = server.address() as AddressInfo;
  (receiver as { url: string }).url = `http://127.0.0.1:${port}/hook`;
  return receiver;
}

/** The server's webhooks over `adapter` for endpoints given as id, URL and secrets; the loop is stopped after the test. */
export function webhooksOver(
  adapter: SqliteAdapter,
  endpoints: readonly { readonly id: string; readonly url: string; readonly secret: string; readonly previous?: string; readonly events?: readonly WebhookEventType[] }[],
  hooks: Hooks = {},
  events: string[] = [],
  timeoutMs?: number,
): Webhooks {
  const env: Record<string, string> = {};
  for (const endpoint of endpoints) {
    env[`EVO_AUTH_WEBHOOK_${endpoint.id.toUpperCase()}_SECRET`] = endpoint.secret;
    if (endpoint.previous !== undefined) env[`EVO_AUTH_WEBHOOK_${endpoint.id.toUpperCase()}_SECRET_PREVIOUS`] = endpoint.previous;
  }
  const read = readWebhookEndpoints(
    endpoints.map(({ id, url, events }) => (events === undefined ? { id, url } : { id, url, events })),
    env,
  );
  const webhooks = createWebhooks({ storage: adapter, endpoints: read, hooks, logger: (event) => void events.push(event) }, timeoutMs === undefined ? {} : { timeoutMs });
  closeAfter({ close: () => webhooks.loop.stop() });
  return webhooks;
}

/** The operations' context with the webhooks' hooks and slot. */
export function webhookContext(webhooks: Webhooks): OperationContext {
  return { settings: defaultStorageSettings(), hooks: webhooks.hooks, ...(webhooks.webhookSlot === undefined ? {} : { webhookSlot: webhooks.webhookSlot }) };
}

export const GITHUB: SignInProfile = { provider: "github", providerUserId: "1001", login: "ada", displayName: "Ada", avatarUrl: null, email: "ada@example.com", emailVerified: true };
export const GOOGLE: SignInProfile = { provider: "google", providerUserId: "2002", login: "ada.l", displayName: "Ada L", avatarUrl: null, email: "ada.l@example.com", emailVerified: true };

let sessions = 0;

/** Signs in with `profile` and a new session; returns the user's and the session's ids. */
export async function signIn(storage: Storage, profile: SignInProfile = GITHUB): Promise<{ userId: string; sessionId: string }> {
  sessions += 1;
  const sessionId = `webhook-session-${sessions}`;
  const outcome = await storage.completeSignIn(profile, `subject-${profile.provider}-${profile.providerUserId}`, "Test Browser/1.0", null, sessionId, `hash-${sessionId}`);
  if (outcome.outcome !== "signed_in") throw new Error(`test: the sign-in answered ${outcome.outcome}`);
  return { userId: outcome.userId, sessionId };
}

/** A row of the outbox as another connection reads it. */
export interface DeliveryRow {
  readonly id: string;
  readonly endpointId: string;
  readonly type: string;
  readonly body: string;
  readonly firstAttemptAt: number | null;
  readonly nextAttemptAt: number;
  readonly attempts: number;
  readonly state: string;
}

/** The outbox in insertion order. */
export function deliveryRows(path: string): DeliveryRow[] {
  return secondConnection(path)
    .all(`SELECT "id", "endpointId", "type", "body", "firstAttemptAt", "nextAttemptAt", "attempts", "state" FROM "webhook_deliveries" ORDER BY "seq"`, [])
    .map((row) => ({ ...row }) as unknown as DeliveryRow);
}

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// The webhook endpoints and their secrets (ARC-0064, REQ-0118). The endpoints are createServer's webhooks option, a
// list of { id, url, events? }; an endpoint's events is the list of event types it receives, and without one it receives
// user.created, user.updated and user.deleted only; each endpoint's secret is read from the environment, EVO_AUTH_WEBHOOK_{ID}_SECRET, with
// EVO_AUTH_WEBHOOK_{ID}_SECRET_PREVIOUS beside it during a rotation. readWebhookEndpoints is the one place both are
// read, for the server and the command line alike. A command that only writes delivery rows reads the endpoints without
// their secrets, through readWebhookEndpointsUnsigned, which applies the same id and URL rules.
//
// The rules: an id follows the provider id pattern ^[a-z][a-z0-9]{1,31}$, is unique, and is upper-cased in its
// variable names; a URL is https, or http when its host is localhost, 127.0.0.1 or [::1]; a secret is whsec_ and the
// base64 of 32 bytes. Anything else refuses start with an error that names the endpoint (by id, or by its place in the
// list when the id itself is wrong) or the variable, and never a URL, an id that broke the pattern, or a secret.

import { Buffer } from "node:buffer";

/** The pattern of an endpoint id: the provider id pattern of core's configuration. */
export const WEBHOOK_ID_PATTERN = /^[a-z][a-z0-9]{1,31}$/;

/** Every event type a webhook carries (ARC-0064, ARC-0089). */
export const WEBHOOK_EVENT_TYPES = Object.freeze([
  "user.created",
  "user.updated",
  "user.deleted",
  "organization.created",
  "organization.updated",
  "organization.deleted",
  "organizationMembership.created",
  "organizationMembership.updated",
  "organizationMembership.deleted",
] as const);

/** The events a webhook carries. */
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/**
 * The types an endpoint without an events list receives: the three user events, as before the organisation events
 * existed, so a receiver built then, which refuses types it does not know, keeps working.
 */
export const DEFAULT_WEBHOOK_EVENT_TYPES: readonly WebhookEventType[] = Object.freeze(["user.created", "user.updated", "user.deleted"] as const);

const KNOWN_EVENT_TYPES: ReadonlySet<unknown> = new Set(WEBHOOK_EVENT_TYPES);
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ENDPOINT_KEYS: ReadonlySet<PropertyKey> = new Set(["id", "url", "events"]);
const SECRET_PREFIX = "whsec_";
const SECRET_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** One entry of createServer's webhooks option. */
export interface WebhookEndpointInput {
  readonly id: string;
  readonly url: string;
  /**
   * The event types this endpoint receives, each one of WEBHOOK_EVENT_TYPES and none twice. Left out, the endpoint
   * receives user.created, user.updated and user.deleted only.
   */
  readonly events?: readonly WebhookEventType[];
}

/** An endpoint ready to send to: its id, its URL, the events it takes and its signing keys. */
export interface WebhookEndpoint {
  readonly id: string;
  readonly url: string;
  /** The event types it receives: its events list, or the three user events when it has none. */
  readonly events: readonly WebhookEventType[];
  /**
   * The HMAC keys a delivery is signed with: the current secret's, then the previous secret's during a rotation. The
   * member is not enumerable, so a log line or JSON of an endpoint does not show it.
   */
  readonly keys: readonly Uint8Array[];
}

/** The names of an endpoint's two secret variables. */
export function webhookSecretVariables(id: string): { readonly secret: string; readonly previous: string } {
  const secret = `EVO_AUTH_WEBHOOK_${id.toUpperCase()}_SECRET`;
  return { secret, previous: `${secret}_PREVIOUS` };
}

/** The key a whsec_ secret holds, or null when the text is not whsec_ and the canonical base64 of 32 bytes. */
function secretKey(text: string): Uint8Array | null {
  if (!text.startsWith(SECRET_PREFIX)) return null;
  const encoded = text.slice(SECRET_PREFIX.length);
  if (!BASE64.test(encoded)) return null;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== SECRET_BYTES || key.toString("base64").replace(/=+$/, "") !== encoded.replace(/=+$/, "")) return null;
  return new Uint8Array(key);
}

/** The key in the variable `name`; a missing variable is null when `optional`, and refused otherwise. */
function readSecret(env: Readonly<Record<string, string | undefined>>, name: string, optional: boolean): Uint8Array | null {
  const value = env[name];
  if (value === undefined || value === "") {
    if (optional) return null;
    throw new Error(`webhooks: ${name} is not set; each webhook endpoint needs its secret`);
  }
  const key = secretKey(value);
  if (key === null) throw new Error(`webhooks: ${name} is not whsec_ followed by the base64 of ${SECRET_BYTES} bytes`);
  return key;
}

/** True when the URL may receive deliveries: https, or http on a loopback host. */
function allowedUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
}

/** The webhooks option as a list; left out, it is no endpoints. */
function entriesOf(webhooks: unknown): readonly unknown[] {
  if (webhooks === undefined) return [];
  if (!Array.isArray(webhooks)) throw new TypeError("webhooks: the option must be a list of { id, url, events? }");
  return webhooks;
}

/** An endpoint's events list: a non-empty list of known event type names, none twice. A name is never quoted. */
function readEvents(events: unknown, id: string): readonly WebhookEventType[] {
  const place = `webhook endpoint ${id}: events`;
  if (!Array.isArray(events) || events.length === 0) throw new TypeError(`${place} must be a list of one or more event type names`);
  const read: WebhookEventType[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const type: unknown = events[i];
    if (!KNOWN_EVENT_TYPES.has(type)) throw new TypeError(`${place}[${i}] is not a known event type`);
    if (read.includes(type as WebhookEventType)) throw new TypeError(`${place}[${i}] is listed more than once`);
    read.push(type as WebhookEventType);
  }
  return Object.freeze(read);
}

/** One entry of the option: its shape, its id, its URL and its events. `seen` holds the ids of the entries before it. */
function readEntry(entry: unknown, index: number, seen: Set<string>): WebhookEndpointInput {
  const place = `webhooks[${index}]`;
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError(`${place}: an endpoint must be { id, url }`);
  for (const key of Reflect.ownKeys(entry)) {
    if (!ENDPOINT_KEYS.has(key)) throw new TypeError(`${place}: an endpoint may hold only id, url and events`);
  }
  const { id, url, events } = entry as { readonly id?: unknown; readonly url?: unknown; readonly events?: unknown };
  if (typeof id !== "string" || !WEBHOOK_ID_PATTERN.test(id)) throw new TypeError(`${place}: the id must match ${WEBHOOK_ID_PATTERN.source}`);
  if (seen.has(id)) throw new TypeError(`webhook endpoint ${id}: the id is listed more than once`);
  seen.add(id);
  if (typeof url !== "string" || !allowedUrl(url)) {
    throw new TypeError(`webhook endpoint ${id}: the url must be https, or http on localhost, 127.0.0.1 or [::1]`);
  }
  return events === undefined ? { id, url } : { id, url, events: readEvents(events, id) };
}

/** The endpoint with its signing keys, held in a member that is not enumerable. */
function withKeys(input: WebhookEndpointInput, keys: readonly Uint8Array[]): WebhookEndpoint {
  const endpoint = { id: input.id, url: input.url, events: input.events ?? DEFAULT_WEBHOOK_EVENT_TYPES } as WebhookEndpoint;
  Object.defineProperty(endpoint, "keys", { value: Object.freeze(keys), enumerable: false });
  return Object.freeze(endpoint);
}

/**
 * Reads the webhooks option and the endpoints' secrets from `env` (the process environment unless given). Left out,
 * the option is no endpoints. Throws, before anything is sent or written, on the first endpoint or variable that
 * breaks a rule.
 */
export function readWebhookEndpoints(webhooks: unknown, env: Readonly<Record<string, string | undefined>> = process.env): readonly WebhookEndpoint[] {
  const seen = new Set<string>();
  const endpoints = entriesOf(webhooks).map((entry, index) => {
    const input = readEntry(entry, index, seen);
    const names = webhookSecretVariables(input.id);
    const current = readSecret(env, names.secret, false) as Uint8Array;
    const previous = readSecret(env, names.previous, true);
    return withKeys(input, previous === null ? [current] : [current, previous]);
  });
  return Object.freeze(endpoints);
}

/**
 * The endpoints of the webhooks option with every id and URL checked as readWebhookEndpoints checks them, and no secret
 * read, so each has an empty list of keys. It is for the command line, which writes the delivery rows a change calls for
 * and never sends one: a secret is needed only to sign a delivery, which only the running server does.
 */
export function readWebhookEndpointsUnsigned(webhooks: unknown): readonly WebhookEndpoint[] {
  const seen = new Set<string>();
  return Object.freeze(entriesOf(webhooks).map((entry, index) => withKeys(readEntry(entry, index, seen), [])));
}

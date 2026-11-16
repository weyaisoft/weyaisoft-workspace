// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0002 ARC-0064 IMP-0077
// The receiver's check of a signed webhook (REQ-0118, ARC-0064), in the Standard Webhooks format: verifyWebhook and the
// error it throws. Web Crypto and standard globals only (ARC-0002), so it runs in any backend. The work is done in a
// fixed order, and each step runs only when the one before it passed:
//   1. the arguments: one or more whsec_ secrets, the headers, the raw body, and `now` when given;
//   2. the three headers, each present once and well formed;
//   3. the timestamp, within five minutes of now either way;
//   4. HMAC-SHA256 over "{id}.{timestamp}.{body}" under every secret, compared in constant time with every v1 signature
//      in the header, every pair compared whichever matches;
//   5. only then the body, parsed as JSON and read into a typed event.
// A body is never parsed before its signature passes, so a forged body is refused as a signature failure whatever it
// holds. No message carries a secret, a signature, the body or a header's value.

import type { AuthApiMembership, AuthApiOrganization, AuthApiUser } from "../api/index.js";
import { base64urlDecode, base64urlEncode, isUint8Array, utf8, type Bytes } from "../crypto/encoding.js";
import { hmacSha256, importHmacKey, timingSafeEqual } from "../crypto/digest.js";
import type { Metadata } from "../storage/index.js";

/** How far a delivery's timestamp may be from now, either way, in milliseconds: five minutes (REQ-0118). */
const TOLERANCE_MS = 5 * 60 * 1000;

const SECRET_PREFIX = "whsec_";
/** The key lengths the Standard Webhooks specification allows for a symmetric secret: 24 to 64 bytes. */
const MIN_KEY_BYTES = 24;
const MAX_KEY_BYTES = 64;

const ID_HEADER = "webhook-id";
const TIMESTAMP_HEADER = "webhook-timestamp";
const SIGNATURE_HEADER = "webhook-signature";
const HEADER_NAMES = [ID_HEADER, TIMESTAMP_HEADER, SIGNATURE_HEADER] as const;
type HeaderName = (typeof HEADER_NAMES)[number];

/** A message id: visible ASCII with no full stop, which would make the signed string ambiguous. */
const MESSAGE_ID = /^[\x21-\x2d\x2f-\x7e]+$/;
/** A timestamp: whole seconds since the epoch, digits only. */
const TIMESTAMP = /^[0-9]+$/;
/** Standard base64, padded or not. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const INPUT_KEYS: ReadonlySet<string | symbol> = new Set(["secrets", "headers", "body", "now"]);

/** Why verifyWebhook refused, one code each. */
type WebhookErrorCode =
  /** The call itself is wrong: the input is not an object of secrets, headers, body and now, or one of them has the wrong type. */
  | "invalid_argument"
  /** The secrets list is empty, or one entry is not whsec_ and base64 for a key of 24 to 64 bytes. */
  | "invalid_secret"
  /** webhook-id, webhook-timestamp or webhook-signature is absent. */
  | "missing_header"
  /** A header is given twice, or webhook-id or webhook-signature is not in its form. */
  | "invalid_header"
  /** webhook-timestamp is not a whole number of seconds. */
  | "invalid_timestamp"
  /** webhook-timestamp is more than five minutes before or after now. */
  | "timestamp_out_of_range"
  /** No v1 signature in the header matches any listed secret. */
  | "no_matching_signature"
  /** The signature passed but the body is not UTF-8 JSON holding one of the nine events. */
  | "invalid_body";

/**
 * verifyWebhook's one refusal. `code` is one of the codes above; the message says why in words and names a header or a
 * secret's position in the list, never a secret, a signature, the body or a header's value.
 */
export class WebhookError extends Error {
  override readonly name = "WebhookError";
  readonly code: WebhookErrorCode;

  constructor(code: WebhookErrorCode, message: string) {
    super(message);
    this.code = code;
    for (const key of ["name", "message", "code"]) Object.defineProperty(this, key, { writable: false, configurable: false });
  }
}

/** What verifyWebhook takes: the endpoint's secrets, the request's headers and raw body, and the time. */
export interface SignedDeliveryInput {
  /** One or more secrets, each `whsec_` and the base64 of the key; any one of them may have signed the delivery. */
  readonly secrets: readonly string[];
  /** The request's headers: a Headers object, or a plain object of header name to text, names in any letter case. */
  readonly headers: Headers | Readonly<Record<string, string>>;
  /** The raw body exactly as received: text, compared as its UTF-8 bytes, or the bytes themselves. */
  readonly body: string | Uint8Array;
  /** The time in milliseconds since the epoch; Date.now() when left out. */
  readonly now?: number;
}

/**
 * A verified delivery's event: user.created and user.updated carry the user as the server API returns them, and
 * user.deleted carries the user's id. `timestamp` is the time of the change in milliseconds since the epoch.
 */
export type UserChangeEvent<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> =
  | {
      readonly type: "user.created" | "user.updated";
      readonly timestamp: number;
      readonly data: { readonly user: AuthApiUser<PublicMeta, PrivateMeta> };
    }
  | { readonly type: "user.deleted"; readonly timestamp: number; readonly data: { readonly id: string } };

/** An organisation as a webhook carries it: the server API's view without privateMetadata, which no payload holds. */
export type WebhookOrganization = Omit<AuthApiOrganization, "privateMetadata">;

/** A membership as a webhook carries it: organizationId, userId, role and the two times; for a deletion, as it was. */
export type WebhookMembership = Omit<AuthApiMembership, "displayName" | "avatarUrl">;

/**
 * A verified delivery of an organisation event, sent only to an endpoint whose events list names it: the organisation
 * created or updated, its id once deleted, and a membership created, updated (its role changed) or deleted. An
 * accepted invitation is `organizationMembership.created`; there are no invitation events. `timestamp` is the time of
 * the change in milliseconds since the epoch.
 */
export type OrganizationChangeEvent =
  | { readonly type: "organization.created" | "organization.updated"; readonly timestamp: number; readonly data: { readonly organization: WebhookOrganization } }
  | { readonly type: "organization.deleted"; readonly timestamp: number; readonly data: { readonly id: string } }
  | {
      readonly type: "organizationMembership.created" | "organizationMembership.updated" | "organizationMembership.deleted";
      readonly timestamp: number;
      readonly data: { readonly membership: WebhookMembership };
    };

/** Any event verifyWebhook returns: the three user events and the six organisation events. */
export type WebhookEvent<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> =
  | UserChangeEvent<PublicMeta, PrivateMeta>
  | OrganizationChangeEvent;

function refuse(code: WebhookErrorCode, message: string): never {
  throw new WebhookError(code, message);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A plain object: its prototype is Object.prototype or null. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isHeaders(value: unknown): value is Headers {
  return (
    (typeof Headers === "function" && value instanceof Headers) ||
    (isRecord(value) && Object.prototype.toString.call(value) === "[object Headers]" && typeof value.get === "function")
  );
}

/** Standard base64 (RFC 4648 section 4) to bytes, or null; padding, when present, must be exact. */
function base64Decode(text: string): Bytes | null {
  if (!BASE64.test(text)) return null;
  const unpadded = text.replace(/=+$/, "");
  if (unpadded.length !== text.length && text.length % 4 !== 0) return null;
  return base64urlDecode(unpadded.replace(/\+/g, "-").replace(/\//g, "_"));
}

/** Bytes to standard base64 with padding, the form a v1 signature takes. */
function base64Encode(bytes: Uint8Array): string {
  const text = base64urlEncode(bytes).replace(/-/g, "+").replace(/_/g, "/");
  return text + "=".repeat((4 - (text.length % 4)) % 4);
}

/** Reads the list once, by index, and imports each key; a bad entry is named by its position from 1. */
async function readSecrets(secrets: unknown): Promise<CryptoKey[]> {
  if (!Array.isArray(secrets)) return refuse("invalid_argument", "verifyWebhook: secrets must be a list of whsec_ secrets");
  const length = secrets.length;
  if (length === 0) return refuse("invalid_secret", "verifyWebhook: secrets must hold at least one secret");
  const keys: CryptoKey[] = [];
  for (let i = 0; i < length; i += 1) {
    const secret: unknown = secrets[i];
    const key =
      typeof secret === "string" && secret.startsWith(SECRET_PREFIX) ? base64Decode(secret.slice(SECRET_PREFIX.length)) : null;
    if (key === null || key.length < MIN_KEY_BYTES || key.length > MAX_KEY_BYTES) {
      refuse("invalid_secret", `verifyWebhook: secret ${i + 1} of ${length} is not whsec_ followed by the base64 of a key of ${MIN_KEY_BYTES} to ${MAX_KEY_BYTES} bytes`);
    }
    keys.push(await importHmacKey(key));
  }
  return keys;
}

/** The three headers' values, each read once, or undefined where absent. */
function readHeaders(headers: unknown): Record<HeaderName, string | undefined> {
  const found: Record<HeaderName, string | undefined> = { [ID_HEADER]: undefined, [TIMESTAMP_HEADER]: undefined, [SIGNATURE_HEADER]: undefined };
  if (isHeaders(headers)) {
    // A Headers object joins a repeated header into one value with ", ", which the form checks below refuse.
    for (const name of HEADER_NAMES) found[name] = headers.get(name) ?? undefined;
    return found;
  }
  if (!isPlainObject(headers)) return refuse("invalid_argument", "verifyWebhook: headers must be a Headers object or a plain object of header names to text");
  for (const key of Object.keys(headers)) {
    const name = key.toLowerCase() as HeaderName;
    if (!(HEADER_NAMES as readonly string[]).includes(name)) continue;
    if (found[name] !== undefined) refuse("invalid_header", `verifyWebhook: the ${name} header is given more than once`);
    const value: unknown = headers[key];
    if (typeof value !== "string") refuse("invalid_argument", `verifyWebhook: the ${name} header must be text`);
    found[name] = value;
  }
  return found;
}

/** The v1 signatures of the header, as text; other versions and entries in no version's form are left out. */
function v1Signatures(header: string): string[] {
  const signatures: string[] = [];
  for (const entry of header.split(" ")) {
    if (entry.startsWith("v1,")) signatures.push(entry.slice(3));
  }
  return signatures;
}

/** The raw body's bytes, a copy, for the signature; a string is its UTF-8 bytes. */
function bodyBytes(body: unknown): Bytes {
  if (typeof body === "string") return utf8(body);
  if (isUint8Array(body)) return new Uint8Array(body);
  return refuse("invalid_argument", "verifyWebhook: body must be the raw body as text or bytes");
}

function concat(head: Uint8Array, tail: Uint8Array): Bytes {
  const out = new Uint8Array(head.length + tail.length);
  out.set(head);
  out.set(tail, head.length);
  return out;
}

const BAD_BODY = "verifyWebhook: the body is not one of the user or organisation events a webhook carries";

function badBody(): never {
  return refuse("invalid_body", BAD_BODY);
}

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function readMetadata(value: unknown): Metadata {
  if (!isRecord(value)) return badBody();
  return value as Metadata;
}

/**
 * The user of a user.created or user.updated event, field by field: the members AuthApiUser names, and only those. A
 * delivery signed before usernames were added has no username member: it reads as null and is never refused (review 18
 * section 12 point 12), so a delivery queued before an upgrade still verifies after it.
 */
function readUser(value: unknown): AuthApiUser {
  if (!isRecord(value)) return badBody();
  const { id, displayName, avatarUrl, createdAt, updatedAt, bannedAt, deletedAt, revokedAllAt, publicMetadata, privateMetadata, email, username } = value;
  if (typeof id !== "string" || id.length === 0 || typeof displayName !== "string") return badBody();
  if (avatarUrl !== null && typeof avatarUrl !== "string") return badBody();
  if (!isTime(createdAt) || !isTime(updatedAt)) return badBody();
  for (const time of [bannedAt, deletedAt, revokedAllAt]) if (time !== undefined && !isTime(time)) badBody();
  if (email !== null && typeof email !== "string") return badBody();
  if (username !== undefined && username !== null && typeof username !== "string") return badBody();
  return {
    id,
    displayName,
    avatarUrl,
    createdAt,
    updatedAt,
    ...(bannedAt === undefined ? {} : { bannedAt: bannedAt as number }),
    ...(deletedAt === undefined ? {} : { deletedAt: deletedAt as number }),
    ...(revokedAllAt === undefined ? {} : { revokedAllAt: revokedAllAt as number }),
    publicMetadata: readMetadata(publicMetadata),
    privateMetadata: readMetadata(privateMetadata),
    email,
    username: typeof username === "string" ? username : null,
  };
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** The organisation of an organization.created or organization.updated event, field by field; no privateMetadata. */
function readOrganization(value: unknown): WebhookOrganization {
  if (!isRecord(value)) return badBody();
  const { id, name, slug, imageUrl, createdBy, createdAt, updatedAt, memberCount, publicMetadata } = value;
  if (!isText(id) || typeof name !== "string" || typeof slug !== "string" || !isText(createdBy)) return badBody();
  if (imageUrl !== null && typeof imageUrl !== "string") return badBody();
  if (!isTime(createdAt) || !isTime(updatedAt) || !isTime(memberCount)) return badBody();
  return { id, name, slug, imageUrl, createdBy, createdAt, updatedAt, memberCount, publicMetadata: readMetadata(publicMetadata) };
}

/** The membership of an organizationMembership event, field by field. */
function readMembership(value: unknown): WebhookMembership {
  if (!isRecord(value)) return badBody();
  const { organizationId, userId, role, createdAt, updatedAt } = value;
  if (!isText(organizationId) || !isText(userId) || !isText(role) || !isTime(createdAt) || !isTime(updatedAt)) return badBody();
  return { organizationId, userId, role, createdAt, updatedAt };
}

/** The parsed body as one of the nine events; members the events do not name are left out. */
function readEvent(text: string): WebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return badBody();
  }
  if (!isRecord(parsed) || !isTime(parsed.timestamp) || !isRecord(parsed.data)) return badBody();
  const { type, timestamp, data } = parsed;
  if (type === "user.created" || type === "user.updated") return { type, timestamp, data: { user: readUser(data.user) } };
  if (type === "user.deleted") {
    const id = data.id;
    if (typeof id !== "string" || id.length === 0) return badBody();
    return { type, timestamp, data: { id } };
  }
  if (type === "organization.created" || type === "organization.updated") return { type, timestamp, data: { organization: readOrganization(data.organization) } };
  if (type === "organization.deleted") {
    const id = data.id;
    if (!isText(id)) return badBody();
    return { type, timestamp, data: { id } };
  }
  if (type === "organizationMembership.created" || type === "organizationMembership.updated" || type === "organizationMembership.deleted") {
    return { type, timestamp, data: { membership: readMembership(data.membership) } };
  }
  return badBody();
}

/**
 * Checks a Standard Webhooks delivery and returns its event (REQ-0118, ARC-0064). Throws WebhookError when the
 * arguments or a secret are malformed, a header is missing or malformed, the timestamp is more than five minutes from
 * `now` either way (exactly five minutes passes), no v1 signature in webhook-signature is the base64 HMAC-SHA256 of
 * "{webhook-id}.{webhook-timestamp}.{body}" under any listed secret, or, after that passes, the body is not a
 * user.created, user.updated, user.deleted, organization.created, organization.updated, organization.deleted,
 * organizationMembership.created, organizationMembership.updated or organizationMembership.deleted event. Signatures
 * of another version, such as v1a, are skipped.
 */
export async function verifyWebhook(input: SignedDeliveryInput): Promise<WebhookEvent> {
  if (!isPlainObject(input)) return refuse("invalid_argument", "verifyWebhook: the input must be an object of secrets, headers, body and now");
  for (const key of Reflect.ownKeys(input)) {
    if (!INPUT_KEYS.has(key)) refuse("invalid_argument", "verifyWebhook: the input may hold only secrets, headers, body and now");
  }
  const { secrets, headers, body, now } = input as Record<string, unknown>;
  if (now !== undefined && (typeof now !== "number" || !Number.isFinite(now))) {
    refuse("invalid_argument", "verifyWebhook: now must be a number of milliseconds since the epoch, or left out");
  }
  const time = (now as number | undefined) ?? Date.now();
  const keys = await readSecrets(secrets);
  const payload = bodyBytes(body);

  // 2. The headers: present, once each, in their forms.
  const found = readHeaders(headers);
  for (const name of HEADER_NAMES) {
    if (found[name] === undefined) refuse("missing_header", `verifyWebhook: the ${name} header is missing`);
  }
  const id = found[ID_HEADER] as string;
  const timestamp = found[TIMESTAMP_HEADER] as string;
  const signatureHeader = found[SIGNATURE_HEADER] as string;
  if (!MESSAGE_ID.test(id)) refuse("invalid_header", `verifyWebhook: the ${ID_HEADER} header is not a message id`);
  // A signature list is entries separated by single spaces, and no entry holds ", ", which is how a Headers object
  // joins a repeated header; an empty list is no list.
  if (signatureHeader.trim() === "" || signatureHeader.includes(", ")) {
    refuse("invalid_header", `verifyWebhook: the ${SIGNATURE_HEADER} header is not a list of signatures`);
  }

  // 3. The timestamp.
  const seconds = TIMESTAMP.test(timestamp) ? Number(timestamp) : Number.NaN;
  if (!Number.isSafeInteger(seconds)) refuse("invalid_timestamp", `verifyWebhook: the ${TIMESTAMP_HEADER} header is not a whole number of seconds`);
  if (Math.abs(time - seconds * 1000) > TOLERANCE_MS) {
    refuse("timestamp_out_of_range", `verifyWebhook: the ${TIMESTAMP_HEADER} header is more than five minutes from now`);
  }

  // 4. The signature, over the header texts as received and the body's exact bytes. Every secret is compared with
  // every v1 signature and the results are combined only at the end, so the time taken does not say which matched.
  const signed = concat(utf8(`${id}.${timestamp}.`), payload);
  const given = v1Signatures(signatureHeader);
  let matched = false;
  for (const key of keys) {
    const expected = base64Encode(await hmacSha256(key, signed));
    for (const signature of given) {
      const equal = await timingSafeEqual(expected, signature);
      matched = matched || equal;
    }
  }
  if (!matched) refuse("no_matching_signature", "verifyWebhook: no signature matches any of the secrets");

  // 5. The body, only now.
  let text: string;
  if (typeof body === "string") text = body;
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(payload);
    } catch {
      return badBody();
    }
  }
  return readEvent(text);
}

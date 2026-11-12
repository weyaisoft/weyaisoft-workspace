// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0045 ARC-0012 IMP-0038
// Client address resolution of ARC-0012 (REQ-0045). resolveClientAddress decides whether a request may be served and
// turns its address into a keyed hash, the bucket key of the per-address rate limits. The mode is chosen by whether
// the caller passes a proxy secret, never by anything in the request.
//
// Proxy mode: the first thing done is the check of X-Evo-Proxy-Secret, before X-Evo-Client-IP is read, before any
// parsing and before any HMAC. The header must carry the proxy secret's bytes as canonical base64url without padding,
// which is what the app's proxy sends (REQ-0083); its text is compared with that encoding through timingSafeEqual, which
// compares SHA-256 digests in constant time. The header is never decoded, parsed, trimmed, logged or echoed; a missing
// header, an empty one or two values joined by the runtime take the same path as a wrong one. Then the address comes
// only from X-Evo-Client-IP and must be a strict IPv4 or IPv6 literal. Every cause gives the same proxy_refused.
//
// Connection-address mode (no proxy secret): the address comes only from the connectionAddress the adapter hands in,
// which states its source. No request header is read. A Convex development-metadata address is accepted only with
// cookies.devMode on. A missing, unparsable or unaccepted address gives the same unavailable refusal.
//
// The hash is HMAC-SHA-256, as base64url, of the canonical bytes of the normalised address (addressHashInput in
// literal.ts: 0x04 then the four IPv4 bytes, or 0x06 then the first eight IPv6 bytes), under the key the caller derives
// once with deriveClientAddressKey. This module never sees the master secret, reads no environment variable, touches no
// storage and logs nothing. A raw or normalised address is never returned and never put in an error.

import { hmacSha256, timingSafeEqual } from "../crypto/digest.js";
import { base64urlEncode, isUint8Array } from "../crypto/encoding.js";
import { MIN_MASTER_SECRET_BYTES } from "../crypto/keys.js";
import { AuthError } from "../errors/index.js";
import { addressHashInput, parseIpLiteral } from "./literal.js";

/** The header the app's proxy puts the proxy secret in. */
export const PROXY_SECRET_HEADER = "X-Evo-Proxy-Secret";
/** The header the app's proxy puts the client address in. */
export const CLIENT_IP_HEADER = "X-Evo-Client-IP";

/** The modes, as evo-auth check prints them. */
export const CLIENT_ADDRESS_MODES = Object.freeze(["proxy", "connection_address", "convex_dev_metadata"] as const);

export type ClientAddressMode = (typeof CLIENT_ADDRESS_MODES)[number];

/**
 * An address handed in by the adapter, with its source stated. A bare string is refused with a TypeError, so a
 * Convex development-metadata address can never pass as a connection address.
 *   - connection: the address of the network connection, from a runtime that has one.
 *   - convex_dev_metadata: the address convexClientAddress read from Convex request metadata, accepted only with
 *     cookies.devMode on.
 * address is the literal as the source gave it, or null when the source had none.
 */
export type ConnectionAddress =
  | { readonly source: "connection"; readonly address: string | null }
  | { readonly source: "convex_dev_metadata"; readonly address: string | null };

const SOURCES: ReadonlySet<unknown> = new Set(["connection", "convex_dev_metadata"]);

export interface ResolveClientAddressOptions {
  /** The client-address key from deriveClientAddressKey, derived once by the caller. */
  readonly key: CryptoKey;
  /** The bytes from proxySecret(), or null when EVO_AUTH_PROXY_SECRET is not set. Chooses the mode. */
  readonly proxySecret: Uint8Array | null;
  /** The adapter's address, used only when proxySecret is null; ignored in proxy mode. */
  readonly connectionAddress?: ConnectionAddress | null;
  /** cookies.devMode from the validated config. */
  readonly devMode: boolean;
}

/** What resolveClientAddress reads from a request: its headers, through get only. A Web Request qualifies. */
export interface RequestHeaders {
  readonly headers: Pick<Headers, "get">;
}

/** The address hash and the mode, or the refusal: proxy_refused in proxy mode, unavailable otherwise. */
export type ClientAddressResult =
  | { readonly ok: true; readonly addressHash: string; readonly mode: ClientAddressMode }
  | { readonly ok: false; readonly error: AuthError };

/** The caller's options, each read once and checked; only these copies are used afterwards. */
interface CheckedOptions {
  readonly key: CryptoKey;
  readonly proxySecret: Uint8Array | null;
  readonly devMode: boolean;
  readonly connectionAddress: ConnectionAddress | null;
}

// A wrong argument is a fault in the calling code, never something a request can cause, so it throws. Each option is
// read once, so a getter cannot pass the check with one value and be used with another.
function readArguments(request: RequestHeaders, options: ResolveClientAddressOptions): CheckedOptions {
  if (request === null || typeof request !== "object" || request.headers === null || typeof request.headers !== "object" || typeof request.headers.get !== "function") {
    throw new TypeError("resolveClientAddress: request must have a Headers object");
  }
  if (options === null || typeof options !== "object") throw new TypeError("resolveClientAddress: options must be an object");
  const { key, proxySecret, devMode, connectionAddress: given } = options;
  const keyParts = key as { type?: unknown; algorithm?: { name?: unknown; hash?: { name?: unknown } }; usages?: unknown } | null | undefined;
  if (
    keyParts === null ||
    typeof keyParts !== "object" ||
    keyParts.type !== "secret" ||
    keyParts.algorithm?.name !== "HMAC" ||
    keyParts.algorithm.hash?.name !== "SHA-256" ||
    !Array.isArray(keyParts.usages) ||
    !keyParts.usages.includes("sign")
  ) {
    throw new TypeError("resolveClientAddress: options.key must be the HMAC-SHA-256 key from deriveClientAddressKey");
  }
  if (proxySecret !== null && (!isUint8Array(proxySecret) || proxySecret.length < MIN_MASTER_SECRET_BYTES)) {
    throw new TypeError(`resolveClientAddress: options.proxySecret must be null or the proxySecret() bytes, at least ${MIN_MASTER_SECRET_BYTES} of them`);
  }
  if (typeof devMode !== "boolean") throw new TypeError("resolveClientAddress: options.devMode must be cookies.devMode");
  if (given === undefined || given === null) return { key, proxySecret, devMode, connectionAddress: null };
  const badAddress = "resolveClientAddress: options.connectionAddress must be null or {source, address} with source connection or convex_dev_metadata";
  if (typeof given !== "object") throw new TypeError(badAddress);
  const { source, address } = given as { readonly source: unknown; readonly address: unknown };
  if (!SOURCES.has(source)) throw new TypeError(badAddress);
  return { key, proxySecret, devMode, connectionAddress: { source, address } as ConnectionAddress };
}

async function hashOf(key: CryptoKey, address: Uint8Array): Promise<string> {
  return base64urlEncode(await hmacSha256(key, addressHashInput(address)));
}

// Proxy mode. Returns the hash, or null for every cause alike; the caller turns null into the one refusal.
async function proxyAddressHash(headers: Pick<Headers, "get">, key: CryptoKey, secret: Uint8Array): Promise<string | null> {
  const sent: unknown = headers.get(PROXY_SECRET_HEADER);
  // A missing or non-text value is compared as the empty string, so it takes the same path as a wrong one.
  if (!(await timingSafeEqual(typeof sent === "string" ? sent : "", base64urlEncode(secret)))) return null;
  const address = parseIpLiteral(headers.get(CLIENT_IP_HEADER));
  if (address === null) return null;
  return hashOf(key, address);
}

// Connection-address mode. Returns the hash and mode, or null for every cause alike.
async function connectionAddressHash(
  key: CryptoKey,
  given: ConnectionAddress | null,
  devMode: boolean,
): Promise<{ addressHash: string; mode: ClientAddressMode } | null> {
  if (given === null) return null;
  const { source, address } = given;
  if (source === "convex_dev_metadata" && !devMode) return null;
  const parsed = parseIpLiteral(address);
  if (parsed === null) return null;
  return { addressHash: await hashOf(key, parsed), mode: source === "connection" ? "connection_address" : "convex_dev_metadata" };
}

/**
 * Resolves the request's client address to its keyed hash and reports the mode. In proxy mode (options.proxySecret
 * set) the request must carry the right X-Evo-Proxy-Secret and a strict IPv4 or IPv6 literal in X-Evo-Client-IP, or
 * it gets proxy_refused, the same for every cause; options.connectionAddress is ignored. Without a proxy secret the
 * address comes only from options.connectionAddress, no header is read, and a missing or unparsable address, or a
 * Convex development-metadata address without devMode, gets unavailable. Each refusal is made in one place, so nothing
 * in it tells the causes apart. Nothing a request carries makes this throw; a wrong argument throws a TypeError.
 */
export async function resolveClientAddress(request: RequestHeaders, options: ResolveClientAddressOptions): Promise<ClientAddressResult> {
  const { key, proxySecret, devMode, connectionAddress } = readArguments(request, options);
  if (proxySecret !== null) {
    const addressHash = await proxyAddressHash(request.headers, key, proxySecret);
    if (addressHash === null) return Object.freeze({ ok: false, error: new AuthError("proxy_refused") });
    return Object.freeze({ ok: true, addressHash, mode: "proxy" });
  }
  const resolved = await connectionAddressHash(key, connectionAddress, devMode);
  if (resolved === null) return Object.freeze({ ok: false, error: new AuthError("unavailable") });
  return Object.freeze({ ok: true, ...resolved });
}

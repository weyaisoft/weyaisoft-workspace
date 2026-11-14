// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0013 REQ-0059 REQ-0092 ARC-0009 ARC-0040 IMP-0058
// What the built-in providers share (ARC-0009, ARC-0040): the one request rule every provider request follows, the
// endpoint URL rule, and the small argument and answer checks. A provider's endpoints are treated as hostile: a request
// refuses redirects, so a secret or a token is never sent on to another address; it has one 10-second timeout that
// covers the body read; a body is read through a bounded reader that refuses more than 1 MiB, so an endpoint cannot
// make core buffer an answer of any size; only an HTTP 200 answer whose body is a JSON object is used; and every other
// outcome is the same undefined, so nothing the endpoint said reaches a result, an error or a log line. Not exported
// from the package.

import { AuthError } from "../errors/index.js";
import type { ProviderFailure } from "./types.js";

/** Some provider APIs (GitHub's among them) refuse a request without a User-Agent. A fixed product name, with no version. */
export const USER_AGENT = "evo-auth";
/** The longest a provider request may take, the body read included, so a provider that hangs cannot hold a callback open. */
export const REQUEST_TIMEOUT_MS = 10_000;
/** The largest response body a provider request reads, in bytes (1 MiB). A larger one is refused. */
export const MAX_RESPONSE_BYTES = 1_048_576;

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** Whether a hostname, as URL.hostname writes it, is loopback: localhost, 127.0.0.0/8 or [::1]. */
export function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || LOOPBACK_V4.test(hostname);
}

/** A provider endpoint that passed the endpoint rule; loopbackHttp marks the http-on-loopback form. */
export type EndpointCheck = { readonly ok: true; readonly url: URL; readonly loopbackHttp: boolean } | { readonly ok: false };

/** True when the text holds whitespace, a C0 control character or DEL, which a URL parser would drop or change. */
function hasSpaceOrControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit <= 0x20 || unit === 0x7f) return true;
  }
  return /\s/.test(text);
}

/**
 * The endpoint rule (REQ-0092, ARC-0040): an absolute https URL, or an http URL on a loopback host, with no user name,
 * password, query or fragment, written with no whitespace or control character. A query is refused even when empty, so
 * the URL a provider sends to is exactly the configured one plus its own parameters. Whether a loopback http endpoint
 * is allowed is the configuration's decision (cookies.devMode); this rule only reports it.
 */
export function checkEndpoint(text: unknown): EndpointCheck {
  if (typeof text !== "string" || text.includes("?") || text.includes("#") || hasSpaceOrControl(text)) return { ok: false };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false };
  }
  if (url.username !== "" || url.password !== "") return { ok: false };
  if (url.protocol === "https:") return { ok: true, url, loopbackHttp: false };
  if (url.protocol === "http:" && isLoopbackHost(url.hostname)) return { ok: true, url, loopbackHttp: true };
  return { ok: false };
}

/** A caller bug, not a provider failure: the argument is missing or is not non-empty text. */
export function requireText(name: string, value: unknown): string {
  if (typeof value !== "string" || value === "") throw new TypeError(`${name} must be non-empty text`);
  return value;
}

export function requireObject(name: string, value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object") throw new TypeError(`${name} must be an object`);
  return value as Record<string, unknown>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The text of a member when it is non-empty text; anything else (GitHub sends null for a missing name) is absent. */
export function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The one refusal every provider failure becomes, carrying nothing from the exchange. */
export const oauthFailed = (): ProviderFailure => ({ ok: false, error: new AuthError("oauth_failed") });

/**
 * reauthenticate as a provider receives it: core always passes true or false, and a caller that leaves it out asks
 * for a plain sign-in. Anything else is a caller bug.
 */
export function readReauthenticate(value: unknown): boolean {
  if (value !== undefined && typeof value !== "boolean") throw new TypeError("authorizationUrl: reauthenticate must be true or false");
  return value === true;
}

const CONTENT_LENGTH = /^[0-9]+$/;

/**
 * The response body as text, read through a bounded reader: undefined when the Content-Length header announces more
 * than MAX_RESPONSE_BYTES, or when the body passes that many bytes while it is read. Either way the body is cancelled,
 * so no more of it is read. A body that is not well-formed UTF-8 is decoded with replacement characters, as
 * Response.text() does; the JSON parse that follows judges it.
 */
async function readBounded(response: Response): Promise<string | undefined> {
  const declared = response.headers.get("content-length");
  if (declared !== null && (!CONTENT_LENGTH.test(declared.trim()) || Number(declared.trim()) > MAX_RESPONSE_BYTES)) {
    await response.body?.cancel();
    return undefined;
  }
  const body = response.body;
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * One request that must answer HTTP 200 with a JSON object. Returns that object, or undefined for anything else:
 * another status, a body over MAX_RESPONSE_BYTES, a body that is not JSON or not an object, a redirect, a network
 * error or the timeout.
 */
export async function requestJsonObject(url: string, init: RequestInit): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (response.status !== 200) {
      await response.body?.cancel();
      return undefined;
    }
    const text = await readBounded(response);
    if (text === undefined) return undefined;
    const body: unknown = JSON.parse(text);
    return isRecord(body) ? body : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A token endpoint's answer read the one way the built-in providers accept it: an object with no error member, a
 * non-empty access_token and a token_type of bearer in any case. The access token, or undefined.
 */
export function bearerAccessToken(body: Record<string, unknown> | undefined): string | undefined {
  if (body === undefined || Object.prototype.hasOwnProperty.call(body, "error")) return undefined;
  const accessToken = optionalText(body["access_token"]);
  const tokenType = body["token_type"];
  if (accessToken === undefined || typeof tokenType !== "string" || tokenType.toLowerCase() !== "bearer") return undefined;
  return accessToken;
}

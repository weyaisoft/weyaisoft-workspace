// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0019 REQ-0021 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0056 REQ-0066 REQ-0069 ARC-0004 ARC-0026 IMP-0007
// The one refusal of the auth surface (ARC-0026, REQ-0018): an AuthError carries one of the fourteen reason codes
// from the table below and that code's fixed HTTP status. The table is the only list of codes; the error reference is generated from it.

/** One row of the reason-code table. `meaning` and `action` are the text of the generated error reference. */
export interface ErrorCodeDefinition {
  readonly code: string;
  readonly status: number;
  readonly meaning: string;
  readonly action: string;
}

export const ERROR_CODES = Object.freeze([
  Object.freeze({
    code: "invalid_request",
    status: 400,
    meaning: "The request was malformed or of a kind the endpoint does not accept, such as a prefetch of the handshake.",
    action: "Integrator: send the documented method, path and parameters. User: reload the page.",
  }),
  Object.freeze({
    code: "origin_refused",
    status: 403,
    meaning: "A POST carried a missing, null or unlisted Origin header, so it was refused as a possible cross-site request.",
    action: "Integrator: add the page's exact origin to allowedOrigins. User: use the site from its own address.",
  }),
  Object.freeze({
    code: "proxy_refused",
    status: 403,
    meaning: "Proxy mode is on and the request did not carry the right proxy secret or a valid client address.",
    action: "Integrator: send auth requests through the app's proxy with the same EVO_AUTH_PROXY_SECRET on both sides. User: reload the page; if it keeps failing, tell the site's owner.",
  }),
  Object.freeze({
    code: "rate_limited",
    status: 429,
    meaning: "A rate-limit bucket is full for this window.",
    action: "Wait for the number of seconds in Retry-After, then try again. Integrator: if real users reach the limit, raise that bucket's limit or windowSeconds in rateLimits, or find the client that retries too often.",
  }),
  Object.freeze({
    code: "oauth_failed",
    status: 400,
    meaning: "The sign-in with the provider could not be completed: the sign-in cookie was missing, expired or altered, the state did not match, or the provider refused.",
    action: "User: start the sign-in again. Integrator: check the provider's callback URL and credentials with evo-auth check.",
  }),
  Object.freeze({
    code: "invalid_refresh",
    status: 401,
    meaning: "No refresh token in the request matched the signed-in session.",
    action: "User: sign in again.",
  }),
  Object.freeze({
    code: "session_ended",
    status: 401,
    meaning: "The session has expired or was revoked.",
    action: "User: sign in again.",
  }),
  Object.freeze({
    code: "refresh_reuse",
    status: 401,
    meaning: "An old refresh token was used again, so the session was revoked in case the token was stolen.",
    action: "User: sign in again. Integrator: if this happens without theft, check for clients that retry refreshes outside the grace window.",
  }),
  Object.freeze({
    code: "unauthenticated",
    status: 401,
    meaning: "The request needs a valid access token and did not carry one.",
    action: "Integrator: send the access token as Authorization: Bearer. User: sign in.",
  }),
  Object.freeze({
    code: "not_found",
    status: 404,
    meaning: "The path does not exist, or the item asked for does not exist or is not yours.",
    action: "Integrator: check the path against the endpoint list. User: reload the page.",
  }),
  Object.freeze({
    code: "method_not_allowed",
    status: 405,
    meaning: "The path exists but does not answer this method, OPTIONS included because there is no CORS, and HEAD at the handshake. The Allow header lists the methods it answers.",
    action: "Integrator: use a method from the Allow header.",
  }),
  Object.freeze({
    code: "reverification_required",
    status: 403,
    meaning: "The action needs a recent sign-in with the provider, and the session's last one is too old.",
    action: "User: confirm with the provider again, then repeat the action.",
  }),
  Object.freeze({
    code: "signing_failed",
    status: 503,
    meaning: "A token could not be signed, for example because the active key is missing from the public key set; no cookie was set.",
    action: "Integrator: run evo-auth check and fix the keys. User: try again shortly.",
  }),
  Object.freeze({
    code: "unavailable",
    status: 503,
    meaning: "An unexpected error or a storage failure stopped the request.",
    action: "User: try again shortly. Integrator: check the server log for the logged event name.",
  }),
] as const satisfies readonly ErrorCodeDefinition[]);

export type ErrorCode = (typeof ERROR_CODES)[number]["code"];

const STATUS_BY_CODE: ReadonlyMap<string, number> = new Map(ERROR_CODES.map((row) => [row.code, row.status]));

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && STATUS_BY_CODE.has(value);
}

/** The challenge every 401 carries, as HTTP requires. */
export const WWW_AUTHENTICATE = 'Bearer realm="evo-auth"';

const HTTP_METHOD = /^[A-Z]+$/;

/** The longest window a rate-limit bucket can have (rateLimits.<name>.windowSeconds), so the longest Retry-After. */
const MAX_RETRY_AFTER_SECONDS = 86_400;

export interface AuthErrorOptions {
  /** rate_limited only, and required there: whole seconds until the window ends, 1 to 86,400; rendered as Retry-After. */
  readonly retryAfterSeconds?: number;
  /** method_not_allowed only, and required there: the route's methods, rendered as Allow. */
  readonly allow?: readonly string[];
}

/** Copies the allow list by index (length and each item read once), so the methods checked are the ones kept. */
function copyMethods(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length = value.length;
  if (length === 0) return undefined;
  const copy: string[] = [];
  for (let i = 0; i < length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) return undefined;
    const method: unknown = value[i];
    if (typeof method !== "string" || !HTTP_METHOD.test(method)) return undefined;
    copy.push(method);
  }
  return copy;
}

/** A Retry-After value: a whole number of seconds from 1 to 86,400. */
function isRetryAfter(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_RETRY_AFTER_SECONDS;
}

/**
 * The one refusal. Its message is the reason code alone, so it can never carry request input. Its fields are
 * read-only, and renderAuthError takes the status and headers from the code table, so changing a field after
 * construction cannot change the response. The instance is not frozen: a frozen Error breaks
 * Error.captureStackTrace and tools that tag errors.
 */
export class AuthError extends Error {
  override readonly name = "AuthError";
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;
  /** The route's methods for method_not_allowed; undefined for every other code. */
  readonly allow: readonly string[] | undefined;

  constructor(code: ErrorCode, options: AuthErrorOptions = {}) {
    const status = STATUS_BY_CODE.get(code);
    if (status === undefined) throw new TypeError("AuthError needs a reason code from the code table");
    let allow: readonly string[] | undefined;
    if (code === "method_not_allowed") {
      const methods = copyMethods(options.allow);
      if (methods === undefined) {
        throw new TypeError("method_not_allowed needs the route's methods as a list of upper-case method names");
      }
      allow = Object.freeze(methods);
    } else if (options.allow !== undefined) {
      throw new TypeError("only method_not_allowed carries the route's methods");
    }
    const retry = options.retryAfterSeconds;
    if (code === "rate_limited") {
      if (!isRetryAfter(retry)) throw new TypeError("rate_limited needs retryAfterSeconds, a whole number from 1 to 86400");
    } else if (retry !== undefined) {
      throw new TypeError("only rate_limited carries retryAfterSeconds");
    }
    super(code);
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retry;
    this.allow = allow;
    for (const key of ["name", "message", "code", "status", "retryAfterSeconds", "allow"]) {
      Object.defineProperty(this, key, { writable: false, configurable: false });
    }
  }
}

export function isAuthError(value: unknown): value is AuthError {
  return value instanceof AuthError;
}

export interface RenderErrorOptions {
  /** True for GET navigation routes, which redirect to signInUrl with error=code instead of answering JSON. */
  readonly navigation: boolean;
  /** The validated publicUrl; a relative signInUrl is resolved against its origin. */
  readonly publicUrl: string;
  /** The validated signInUrl. */
  readonly signInUrl: string;
}

/**
 * Renders an AuthError as {error: code} with the code's status, or for navigation routes as a 303 redirect to
 * signInUrl with error=code. A 401 carries WWW-Authenticate and a 405 carries Allow. method_not_allowed always
 * answers 405: a request with a method the route does not list is not a GET navigation. Nothing from the request
 * is used, so nothing is echoed.
 */
export function renderAuthError(error: AuthError, options: RenderErrorOptions): Response {
  // Each field is read once and passes the constructor's checks again, so a forged or changed object cannot send
  // a 405 without Allow or a 429 without a valid Retry-After. Anything that fails renders as unavailable.
  const given: unknown = error.code;
  let code: ErrorCode = isErrorCode(given) ? given : "unavailable";
  let allow: string[] | undefined;
  let retry: number | undefined;
  if (code === "method_not_allowed") {
    allow = copyMethods(error.allow);
    if (allow === undefined) code = "unavailable";
  } else if (code === "rate_limited") {
    const value: unknown = error.retryAfterSeconds;
    if (isRetryAfter(value)) retry = value;
    else code = "unavailable";
  }
  const status = STATUS_BY_CODE.get(code) ?? 503;
  const headers = new Headers();
  if (retry !== undefined) headers.set("Retry-After", String(retry));
  if (options.navigation && code !== "method_not_allowed") {
    const location = new URL(options.signInUrl, new URL(options.publicUrl).origin);
    location.searchParams.set("error", code);
    headers.set("Location", location.href);
    return new Response(null, { status: 303, headers });
  }
  headers.set("Content-Type", "application/json");
  if (status === 401) headers.set("WWW-Authenticate", WWW_AUTHENTICATE);
  if (allow !== undefined) headers.set("Allow", allow.join(", "));
  return new Response(JSON.stringify({ error: code }), { status, headers });
}

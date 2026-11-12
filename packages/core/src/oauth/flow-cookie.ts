// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0075 ARC-0035 IMP-0034
// The sealed sign-in cookie of ARC-0035 and ARC-0042 (REQ-0075, REQ-0093). Start stores nothing: sealFlow seals the
// attempt {state, codeVerifier, nonce, provider, redirect, intent, sessionId, exp} with seal() under the oauth-flow key
// and the oauth cookie's name, and writes it as {exp}.{IV and ciphertext in base64url}. openFlow reads the clear exp
// before any decoding or decryption, opens the value, checks the payload's shape, requires the sealed exp to equal the
// clear one and compares the state in constant time. Every refusal is the same oauth_failed error, so an attempt sealed
// without a nonce (by an earlier version, during a deploy) fails like an expired one.
// This module writes no cookie, reads no request, reads no clock or environment and touches no storage.

import { timingSafeEqual } from "../crypto/digest.js";
import { open, seal } from "../crypto/seal.js";
import { AuthError } from "../errors/index.js";

/**
 * The life of a sealed attempt in seconds. The cookie module writes the oauth cookie with the same Max-Age and
 * does not export its number, so it is declared here once.
 */
export const FLOW_LIFETIME_SECONDS = 600;

/**
 * The attempt's intents: a plain sign-in, reverification of the signed-in session (ARC-0037), or a link of another
 * provider account to the signed-in session's user (ARC-0042, ARC-0048).
 */
export const FLOW_INTENTS = Object.freeze(["signin", "reverify", "link"] as const);

export type FlowIntent = (typeof FLOW_INTENTS)[number];

/** What sealFlow and openFlow need, and nothing else. */
export interface FlowContext {
  /** The sign-in cookie key from deriveOAuthFlowKey, derived once by the caller. */
  readonly key: CryptoKey;
  /** The oauth cookie's full name as the cookie module builds it: createCookies(config).names.oauth. */
  readonly cookieName: string;
  /** The current time in milliseconds since the epoch, as Date.now() gives it. */
  readonly nowMs: number;
}

/** The attempt a start seals. sessionId is the signed-in session, and only for intent reverify or link. */
export interface FlowAttemptInput {
  readonly state: string;
  readonly codeVerifier: string;
  /** The OpenID Connect nonce made at this start (ARC-0042), sent by oidc() and compared with the id_token's. */
  readonly nonce: string;
  readonly provider: string;
  /** Already validated by start with validateRedirect; carried here as text. */
  readonly redirect: string;
  readonly intent: FlowIntent;
  readonly sessionId?: string | null;
}

/** The opened attempt: the eight sealed members. sessionId is a string exactly when intent is reverify or link. */
export interface FlowAttempt {
  readonly state: string;
  readonly codeVerifier: string;
  readonly nonce: string;
  readonly provider: string;
  readonly redirect: string;
  readonly intent: FlowIntent;
  readonly sessionId: string | null;
  /** When the attempt expires, in whole seconds since the epoch. */
  readonly exp: number;
}

/** openFlow's outcome: the attempt, or the one refusal (oauth_failed) whatever the cause. */
export type OpenFlowResult =
  | { readonly ok: true; readonly attempt: FlowAttempt }
  | { readonly ok: false; readonly error: AuthError };

const MEMBERS = ["state", "codeVerifier", "nonce", "provider", "redirect", "intent", "sessionId", "exp"] as const;
const TEXT_MEMBERS = ["state", "codeVerifier", "nonce", "provider", "redirect"] as const;
const INPUT_MEMBERS: ReadonlySet<string> = new Set(MEMBERS.filter((member) => member !== "exp"));

// The clear exp: decimal digits only, no sign, no leading zero, no space, at most 15 digits.
const CLEAR_EXP = /^(?:0|[1-9][0-9]{0,14})$/;

// A lone surrogate would become U+FFFD in UTF-8, so two different strings could compare equal as bytes.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !LONE_SURROGATE.test(value);
}

function isIntent(value: unknown): value is FlowIntent {
  return (FLOW_INTENTS as readonly unknown[]).includes(value);
}

/** True for the intents that carry the signed-in session's id. */
function namesSession(intent: FlowIntent): boolean {
  return intent === "reverify" || intent === "link";
}

// A wrong ctx is a fault in the calling code, never something a request can cause, so it throws.
function requireContext(ctx: FlowContext, what: string): void {
  if (ctx === null || typeof ctx !== "object") throw new TypeError(`${what}: ctx must be an object`);
  const algorithm = (ctx.key as { algorithm?: { name?: unknown; length?: unknown } } | null | undefined)?.algorithm;
  const usages: unknown = (ctx.key as { usages?: unknown } | null | undefined)?.usages;
  if (
    algorithm?.name !== "AES-GCM" ||
    algorithm.length !== 256 ||
    !Array.isArray(usages) ||
    !usages.includes("encrypt") ||
    !usages.includes("decrypt")
  ) {
    throw new TypeError(`${what}: ctx.key must be the AES-256-GCM key from deriveOAuthFlowKey`);
  }
  if (typeof ctx.cookieName !== "string" || ctx.cookieName.length === 0) {
    throw new TypeError(`${what}: ctx.cookieName must be the oauth cookie's name`);
  }
  if (typeof ctx.nowMs !== "number" || !Number.isFinite(ctx.nowMs) || ctx.nowMs < 0 || ctx.nowMs > Number.MAX_SAFE_INTEGER) {
    throw new TypeError(`${what}: ctx.nowMs must be the current time in milliseconds since the epoch`);
  }
}

function nowSeconds(ctx: FlowContext): number {
  return Math.floor(ctx.nowMs / 1000);
}

/**
 * Seals the attempt for the oauth cookie. exp is the time in ctx, rounded down to a second, plus 600. Refuses, with
 * a TypeError naming the member, an attempt that openFlow would refuse: a member that is missing, unknown or of the
 * wrong type, an intent that is not signin, reverify or link, or a sessionId given for a sign-in or missing for a
 * reverification or a link. The result is {exp}.{IV and ciphertext in base64url}.
 */
export async function sealFlow(ctx: FlowContext, attempt: FlowAttemptInput): Promise<string> {
  requireContext(ctx, "sealFlow");
  if (attempt === null || typeof attempt !== "object" || Array.isArray(attempt)) {
    throw new TypeError("sealFlow: the attempt must be an object");
  }
  for (const member of Object.keys(attempt)) {
    if (!INPUT_MEMBERS.has(member)) throw new TypeError(`sealFlow: the attempt has an unknown member ${JSON.stringify(member)}`);
  }
  for (const member of TEXT_MEMBERS) {
    if (!isText(attempt[member])) throw new TypeError(`sealFlow: attempt.${member} must be non-empty, well-formed text`);
  }
  if (!isIntent(attempt.intent)) throw new TypeError(`sealFlow: attempt.intent must be one of ${FLOW_INTENTS.join(", ")}`);
  let sessionId: string | null;
  if (namesSession(attempt.intent)) {
    if (!isText(attempt.sessionId)) throw new TypeError("sealFlow: attempt.sessionId must be non-empty text for reverify and link");
    sessionId = attempt.sessionId;
  } else {
    if (attempt.sessionId !== undefined && attempt.sessionId !== null) {
      throw new TypeError("sealFlow: attempt.sessionId is only set for reverify and link");
    }
    sessionId = null;
  }
  const exp = nowSeconds(ctx) + FLOW_LIFETIME_SECONDS;
  const payload = JSON.stringify({
    state: attempt.state,
    codeVerifier: attempt.codeVerifier,
    nonce: attempt.nonce,
    provider: attempt.provider,
    redirect: attempt.redirect,
    intent: attempt.intent,
    sessionId,
    exp,
  });
  return `${exp}.${await seal(ctx.key, ctx.cookieName, payload)}`;
}

// The payload as sealFlow writes it: a plain object with exactly the eight members, each of its type. One without a
// nonce is refused (ARC-0042).
function readPayload(text: string): FlowAttempt | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Object.getPrototypeOf(parsed) !== Object.prototype) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== MEMBERS.length || !MEMBERS.every((member) => Object.hasOwn(record, member))) return null;
  const { state, codeVerifier, nonce, provider, redirect, intent, sessionId, exp } = record;
  if (!isText(state) || !isText(codeVerifier) || !isText(nonce) || !isText(provider) || !isText(redirect)) return null;
  if (!isIntent(intent)) return null;
  if (namesSession(intent) ? !isText(sessionId) : sessionId !== null) return null;
  if (typeof exp !== "number" || !Number.isSafeInteger(exp)) return null;
  return Object.freeze({ state, codeVerifier, nonce, provider, redirect, intent, sessionId: sessionId as string | null, exp });
}

// Returns the attempt, or null for every cause alike; the caller turns null into the one refusal.
async function openChecked(ctx: FlowContext, value: unknown, queryState: unknown): Promise<FlowAttempt | null> {
  if (typeof value !== "string") return null;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  // The clear exp is judged before anything is decoded or decrypted.
  const clear = value.slice(0, dot);
  if (!CLEAR_EXP.test(clear)) return null;
  const clearExp = Number(clear);
  if (nowSeconds(ctx) >= clearExp) return null;
  const text = await open(ctx.key, ctx.cookieName, value.slice(dot + 1));
  if (text === null) return null;
  const attempt = readPayload(text);
  if (attempt === null || attempt.exp !== clearExp) return null;
  // The state is compared only after the value opened and its shape passed.
  if (!isText(queryState)) return null;
  return (await timingSafeEqual(attempt.state, queryState)) ? attempt : null;
}

/**
 * Opens the oauth cookie's value for the callback and checks it against the state in the callback's query. Returns
 * the attempt, or the one refusal (oauth_failed) for every cause: an expired, malformed, truncated or tampered value,
 * a value under another cookie name or key, a sealed exp that differs from the clear one, a payload of the wrong
 * shape (one without a nonce among them), or a query state that is missing, empty or different. An expired or malformed value is refused before it
 * is decoded. The refusal is made in one place, so nothing in it tells the causes apart; nothing is logged here.
 */
export async function openFlow(ctx: FlowContext, value: unknown, queryState: unknown): Promise<OpenFlowResult> {
  requireContext(ctx, "openFlow");
  const attempt = await openChecked(ctx, value, queryState);
  if (attempt === null) return Object.freeze({ ok: false, error: new AuthError("oauth_failed") });
  return Object.freeze({ ok: true, attempt });
}

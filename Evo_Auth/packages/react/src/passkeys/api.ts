// SPDX-License-Identifier: MIT
// The passkey routes under {basePath}/passkeys (ARC-0078, ARC-0079), each ceremony as one call: the options from the
// server, the browser's prompt (webauthn.ts), then the verify route with { credential } (and { name } when adding).
// Passkey sign-up (ARC-0130) adds three anonymous calls under /passkeys/sign-up: start, the proof of the address, and
// the passkey itself.
// Signed-in calls take their token from getToken() for themselves through the hooks' authedRequest and drop it when the
// call ends. A cancelled browser prompt sends nothing more; the challenge cookie simply expires.

import { type GetToken, authedRequest, isRecord } from "../hooks/request.js";
import { type AssertionJSON, createCredential, getAssertion } from "./webauthn.js";

/**
 * Why a passkey action did not happen. cancelled: the person closed the browser's prompt, or it timed out, and nothing
 * was sent. already_registered: this device already holds a passkey for the account. browser_failed: any other
 * browser error. reverification_required: the action needs a recent confirmation of identity first. passkey_name,
 * passkey_exists and passkey_limit: the server's plain refusals of a name, a passkey already registered and a user who
 * holds the most passkeys allowed. refused: any other answer, or none.
 */
export type PasskeyFailure =
  | "cancelled"
  | "already_registered"
  | "browser_failed"
  | "reverification_required"
  | "passkey_name"
  | "passkey_exists"
  | "passkey_limit"
  | "refused";

/** What a passkey action came to. `id` is the new passkey's id, given by an add only. */
export type PasskeyActionResult = { readonly ok: true; readonly id?: string } | { readonly ok: false; readonly error: PasskeyFailure };

const DONE: PasskeyActionResult = Object.freeze({ ok: true });
const fail = (error: PasskeyFailure): PasskeyActionResult => ({ ok: false, error });

const REASONS: ReadonlySet<string> = new Set(["passkey_name", "passkey_exists", "passkey_limit"]);

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/** The failure a refusal stands for: reverification_required, one of the three plain reasons, or refused. */
function refusalOf(answer: Answer | null): PasskeyFailure {
  if (answer === null || !isRecord(answer.body)) return "refused";
  const { error, reason } = answer.body;
  if (answer.status === 403 && error === "reverification_required") return "reverification_required";
  if (answer.status === 400 && error === "invalid_request" && typeof reason === "string" && REASONS.has(reason)) return reason as PasskeyFailure;
  return "refused";
}

async function signedIn(getToken: GetToken, url: string, json?: string): Promise<Answer | null> {
  try {
    return await authedRequest(getToken, url, "POST", json);
  } catch {
    return null;
  }
}

async function anonymous(url: string, json?: string): Promise<Answer | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: json === undefined ? {} : { "Content-Type": "application/json" },
      body: json,
      credentials: "same-origin",
      cache: "no-store",
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    return { status: response.status, body };
  } catch {
    return null;
  }
}

const browserFailure = (kind: "cancelled" | "exists" | "failed"): PasskeyFailure => (kind === "cancelled" ? "cancelled" : kind === "exists" ? "already_registered" : "browser_failed");

/**
 * Signs in with any passkey of this browser for the site: POST /passkeys/signin/options, the browser's prompt, then
 * POST /passkeys/signin/verify. On success the server has set the session cookies, as a provider sign-in does.
 */
export async function signInWithPasskey(basePath: string): Promise<PasskeyActionResult> {
  const options = await anonymous(`${basePath}/passkeys/signin/options`);
  if (options === null || options.status !== 200) return fail("refused");
  const ceremony = await getAssertion(options.body);
  if (ceremony.kind !== "ok") return fail(browserFailure(ceremony.kind));
  return (await verifyPasskeySignIn(basePath, ceremony.credential)) ? DONE : fail("refused");
}

/**
 * Autofill's options (ARC-0128, review 17 section 12 point 5): POST /passkeys/signin/options with { conditional: true },
 * which always answers the ordinary sign-in options and leaves a pending second step alone. The options, or null for
 * any other answer or none.
 */
export async function autofillOptions(basePath: string): Promise<unknown> {
  const answer = await anonymous(`${basePath}/passkeys/signin/options`, JSON.stringify({ conditional: true }));
  return answer !== null && answer.status === 200 && answer.body !== undefined ? answer.body : null;
}

/** POST /passkeys/signin/verify with { credential }: true when the server signed the person in and set the session cookies. */
export async function verifyPasskeySignIn(basePath: string, credential: AssertionJSON): Promise<boolean> {
  const verified = await anonymous(`${basePath}/passkeys/signin/verify`, JSON.stringify({ credential }));
  return verified !== null && verified.status === 200 && isRecord(verified.body) && typeof verified.body.accessToken === "string";
}

/**
 * Asks for the options to add a passkey without starting the browser: ok when the user may add one now, otherwise why
 * not (reverification_required, passkey_limit or refused). Nothing is written.
 */
export async function canAddPasskey(getToken: GetToken, basePath: string): Promise<PasskeyActionResult> {
  const answer = await signedIn(getToken, `${basePath}/passkeys/register/options`);
  return answer !== null && answer.status === 200 ? DONE : fail(refusalOf(answer));
}

/** Adds a passkey named `name`: POST /passkeys/register/options, the browser's prompt, then POST /passkeys/register/verify. */
export async function addPasskey(getToken: GetToken, basePath: string, name: string): Promise<PasskeyActionResult> {
  const options = await signedIn(getToken, `${basePath}/passkeys/register/options`);
  if (options === null || options.status !== 200) return fail(refusalOf(options));
  const ceremony = await createCredential(options.body);
  if (ceremony.kind !== "ok") return fail(browserFailure(ceremony.kind));
  const verified = await signedIn(getToken, `${basePath}/passkeys/register/verify`, JSON.stringify({ name, credential: ceremony.credential }));
  if (verified === null || verified.status !== 200) return fail(refusalOf(verified));
  return isRecord(verified.body) && typeof verified.body.id === "string" ? { ok: true, id: verified.body.id } : DONE;
}

/** Confirms the user's identity with one of their own passkeys: POST /passkeys/reverify/options, the prompt, /reverify/verify. */
export async function reverifyWithPasskey(getToken: GetToken, basePath: string): Promise<PasskeyActionResult> {
  const options = await signedIn(getToken, `${basePath}/passkeys/reverify/options`);
  if (options === null || options.status !== 200) return fail(refusalOf(options));
  const ceremony = await getAssertion(options.body);
  if (ceremony.kind !== "ok") return fail(browserFailure(ceremony.kind));
  const verified = await signedIn(getToken, `${basePath}/passkeys/reverify/verify`, JSON.stringify({ credential: ceremony.credential }));
  return verified !== null && verified.status === 200 ? DONE : fail(refusalOf(verified));
}

/** POST /passkeys/rename with { id, name }. */
export async function renamePasskey(getToken: GetToken, basePath: string, id: string, name: string): Promise<PasskeyActionResult> {
  const answer = await signedIn(getToken, `${basePath}/passkeys/rename`, JSON.stringify({ id, name }));
  return answer !== null && answer.status === 200 ? DONE : fail(refusalOf(answer));
}

/** POST /passkeys/remove with { id }. */
export async function removePasskey(getToken: GetToken, basePath: string, id: string): Promise<PasskeyActionResult> {
  const answer = await signedIn(getToken, `${basePath}/passkeys/remove`, JSON.stringify({ id }));
  return answer !== null && answer.status === 200 ? DONE : fail(refusalOf(answer));
}

// ---- passkey sign-up (ARC-0128, ARC-0130): three anonymous POSTs under {basePath}/passkeys/sign-up ----

/** The longest passkey name the server keeps, in characters (code points). */
export const MAX_PASSKEY_NAME = 64;

/**
 * The server's rule for a passkey's name (core's isPasskeyName): 1 to 64 characters, none of them a control character or
 * a lone surrogate. The sign-up card checks it before asking for options, so a refused name never leaves an orphan
 * passkey on the device (review 17 section 12 point 7).
 */
export function isPasskeyName(value: string): boolean {
  if (value.length === 0) return false;
  let count = 0;
  for (const character of value) {
    count += 1;
    if (count > MAX_PASSKEY_NAME) return false;
    const point = character.codePointAt(0) as number;
    if (point < 0x20 || (point >= 0x7f && point <= 0x9f) || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

/**
 * Why a step of passkey sign-up did not happen. email_address: the server does not take the text as an address.
 * rate_limited: too many asked for, with the wait in seconds. wrong_code, too_many_attempts and expired: the code's
 * refusals (expired also for a sign-up whose 5 minutes after the proof have passed, or whose row is gone).
 * other_browser: a live link opened in a browser that did not ask. dead_link: a link that is used, replaced or expired.
 * address_taken: the address got an account meanwhile. passkey_name: the server refused the name. cancelled: the person
 * closed the browser's prompt. failed: any other answer, a failed ceremony or none.
 */
export type PasskeySignUpFailure =
  | "email_address"
  | "rate_limited"
  | "wrong_code"
  | "too_many_attempts"
  | "expired"
  | "other_browser"
  | "dead_link"
  | "address_taken"
  | "passkey_name"
  | "cancelled"
  | "failed";

/** A step of passkey sign-up that did not happen; retryAfterSeconds comes with rate_limited only. */
export interface PasskeySignUpRefusal {
  readonly ok: false;
  readonly error: PasskeySignUpFailure;
  readonly retryAfterSeconds?: number;
}

export type PasskeySignUpResult = { readonly ok: true } | PasskeySignUpRefusal;

interface SignUpAnswer extends Answer {
  readonly retryAfter: number;
}

async function signUpPost(url: string, body: Record<string, unknown>): Promise<SignUpAnswer | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      parsed = undefined;
    }
    const wait = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
    return { status: response.status, body: parsed, retryAfter: Number.isFinite(wait) && wait > 0 ? wait : 60 };
  } catch {
    return null;
  }
}

const reasonOf = (answer: Answer): unknown => (answer.status === 400 && isRecord(answer.body) && answer.body.error === "invalid_request" ? answer.body.reason : undefined);
const failed = (error: PasskeySignUpFailure, retryAfterSeconds?: number): PasskeySignUpRefusal =>
  retryAfterSeconds === undefined ? { ok: false, error } : { ok: false, error, retryAfterSeconds };

/**
 * POST /passkeys/sign-up/start with { email }. The server answers the same for every address it takes, with or without
 * an account, and sets the cookie that ties the code and the link to this browser.
 */
export async function startPasskeySignUp(basePath: string, email: string): Promise<PasskeySignUpResult> {
  const answer = await signUpPost(`${basePath}/passkeys/sign-up/start`, { email });
  if (answer === null) return failed("failed");
  if (answer.status === 200 && isRecord(answer.body) && answer.body.sent === true) return { ok: true };
  if (reasonOf(answer) === "email_address") return failed("email_address");
  if (answer.status === 429) return failed("rate_limited", answer.retryAfter);
  return failed("failed");
}

/** What POST /passkeys/sign-up/options answered: the registration options, or why not. */
type OptionsResult = { readonly ok: true; readonly options: unknown } | PasskeySignUpRefusal;

/**
 * POST /passkeys/sign-up/options with { code }, { token } or {}: the proof of the address, or {} for fresh options on a
 * proved sign-up. A link's refusals are told apart from a code's: a link elsewhere is other_browser, and a used, replaced
 * or expired one is dead_link.
 */
async function signUpOptions(basePath: string, body: { readonly code: string } | { readonly token: string } | Record<string, never>): Promise<OptionsResult> {
  const answer = await signUpPost(`${basePath}/passkeys/sign-up/options`, body);
  if (answer === null) return failed("failed");
  if (answer.status === 200) return { ok: true, options: answer.body };
  const reason = reasonOf(answer);
  const link = "token" in body;
  if (reason === "email_other_browser") return failed("other_browser");
  if (link && (answer.status === 400 || answer.status === 404)) return failed("dead_link");
  if (reason === "wrong_code") return failed("wrong_code");
  if (reason === "too_many_attempts") return failed("too_many_attempts");
  if (answer.status === 429) return failed("rate_limited", answer.retryAfter);
  // challenge_expired, or the generic 404 of a lapsed email cookie or a row another start replaced.
  if (reason === "challenge_expired" || answer.status === 404) return failed("expired");
  return failed("failed");
}

/** Proves the address with the typed code (S2's Continue). ok: the card goes on to S3. */
export async function provePasskeySignUpCode(basePath: string, code: string): Promise<PasskeySignUpResult> {
  const result = await signUpOptions(basePath, { code });
  return result.ok ? { ok: true } : result;
}

/** Proves the address with an emailed link's token (the landing's Continue). ok: the card goes on to S3. */
export async function provePasskeySignUpLink(basePath: string, token: string): Promise<PasskeySignUpResult> {
  const result = await signUpOptions(basePath, { token });
  return result.ok ? { ok: true } : result;
}

/** One try at the passkey: fresh options with {}, the browser's prompt, then verify. */
async function createOnce(basePath: string, name: string): Promise<{ readonly ok: true } | (PasskeySignUpRefusal & { readonly uncounted?: boolean })> {
  const options = await signUpOptions(basePath, {});
  if (!options.ok) return options;
  const ceremony = await createCredential(options.options);
  if (ceremony.kind === "cancelled") return failed("cancelled");
  if (ceremony.kind !== "ok") return failed("failed");
  const verified = await signUpPost(`${basePath}/passkeys/sign-up/verify`, { name, credential: ceremony.credential });
  if (verified === null) return failed("failed");
  if (verified.status === 200 && isRecord(verified.body) && typeof verified.body.accessToken === "string") return { ok: true };
  const reason = reasonOf(verified);
  if (reason === "address_taken") return failed("address_taken");
  if (reason === "passkey_name") return failed("passkey_name");
  if (reason === "challenge_expired" || verified.status === 404) return failed("expired");
  if (reason === "passkey_failed") return { ok: false, error: "failed", uncounted: true };
  // passkey_exists shows S3's generic refusal (review 17 section 13 point 11), as does any other answer.
  return failed("failed");
}

/**
 * S3's "Create passkey": always fresh options with {} immediately before the browser's prompt (review 17 section 12
 * point 7), then POST /passkeys/sign-up/verify with { name, credential }. On success the server has set the session
 * cookies. After a passkey_failed (most often an expired passkey cookie, which costs nothing) it fetches fresh options
 * once more and tries again before it answers failed (section 13 point 2); a cancelled prompt in that second try is
 * still a cancel.
 */
export async function createPasskeyForSignUp(basePath: string, name: string): Promise<PasskeySignUpResult> {
  const first = await createOnce(basePath, name);
  if (first.ok) return first;
  if (first.uncounted !== true) return failed(first.error);
  const second = await createOnce(basePath, name);
  return second.ok ? second : failed(second.error);
}

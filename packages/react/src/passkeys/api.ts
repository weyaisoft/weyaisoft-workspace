// SPDX-License-Identifier: MIT
// The passkey routes under {basePath}/passkeys (ARC-0078, ARC-0079), each ceremony as one call: the options from the
// server, the browser's prompt (webauthn.ts), then the verify route with { credential } (and { name } when adding).
// Signed-in calls take their token from getToken() for themselves through the hooks' authedRequest and drop it when the
// call ends. A cancelled browser prompt sends nothing more; the challenge cookie simply expires.

import { type GetToken, authedRequest, isRecord } from "../hooks/request.js";
import { createCredential, getAssertion } from "./webauthn.js";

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
  const verified = await anonymous(`${basePath}/passkeys/signin/verify`, JSON.stringify({ credential: ceremony.credential }));
  return verified !== null && verified.status === 200 && isRecord(verified.body) && typeof verified.body.accessToken === "string" ? DONE : fail("refused");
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

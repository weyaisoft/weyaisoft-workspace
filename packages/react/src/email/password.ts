// SPDX-License-Identifier: MIT
// The email-and-password routes the signed-out screens call (review 15 sections 2 and 5, ARC-0103): sign-up, sign-in
// with a password, and the reset by an emailed code. Each is a POST with a JSON body and no session. The password goes
// in the request body only; nothing here logs, keeps or returns it.

import { isRecord } from "../hooks/request.js";
import { type PendingStep, pendingOf } from "../secondFactor/api.js";
import type { EmailRequestResult } from "./api.js";

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

async function post(url: string, body: Record<string, string>): Promise<Answer | null> {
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
    return { status: response.status, body: parsed };
  } catch {
    return null;
  }
}

/** The reason of a 400 invalid_request, or undefined for any other answer. */
export function reasonOf(answer: Answer | null): unknown {
  return answer !== null && answer.status === 400 && isRecord(answer.body) && answer.body.error === "invalid_request" ? answer.body.reason : undefined;
}

/** Why the server refused a new password: shorter than the minimum, longer than 128, or found in a data breach. */
export type PasswordRefusal = "password_too_short" | "password_too_long" | "password_breached";

const PASSWORD_REFUSALS: readonly unknown[] = ["password_too_short", "password_too_long", "password_breached"];

/** The password refusal a 400 carries, or null. */
export function passwordRefusalOf(answer: Answer | null): PasswordRefusal | null {
  const reason = reasonOf(answer);
  return PASSWORD_REFUSALS.includes(reason) ? (reason as PasswordRefusal) : null;
}

/** Why the server refused a chosen username at sign-up: the rule, or the reserved list (review 18 section 5). */
export type SignUpUsernameRefusal = "username_invalid" | "username_reserved";

export type SignUpResult = EmailRequestResult | { readonly ok: false; readonly error: PasswordRefusal | SignUpUsernameRefusal };

/**
 * POST /email/sign-up with { email, password }, and the chosen username when one is given (only while usernames are on).
 * The server answers the same for every address and every name it takes, and the email job sends either the code or, to
 * an address that already has an account, a notice instead. No answer says whether a name is taken.
 */
export async function signUpWithPassword(basePath: string, email: string, password: string, username?: string): Promise<SignUpResult> {
  const answer = await post(`${basePath}/email/sign-up`, username === undefined ? { email, password } : { email, password, username });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.sent === true) return { ok: true };
  const reason = reasonOf(answer);
  if (reason === "email_address") return { ok: false, error: "email_address" };
  if (reason === "username_invalid" || reason === "username_reserved") return { ok: false, error: reason };
  const refusal = passwordRefusalOf(answer);
  if (refusal !== null) return { ok: false, error: refusal };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/**
 * Why a password sign-in did not happen: refused, the one answer for an unknown address, a wrong password, a password
 * that is not set and one that is turned off; email_address, the text is not an address; rate_limited; failed.
 */
export type PasswordSignInFailure = "refused" | "email_address" | "rate_limited" | "failed";

/** ok with secondFactor: the password was right and a second step applies; no session yet. */
export type PasswordSignInResult = { readonly ok: true; readonly secondFactor?: PendingStep } | { readonly ok: false; readonly error: PasswordSignInFailure };

/** POST /email/sign-in/password with { email, password }. On success the server has set the session cookies. */
export async function signInWithPassword(basePath: string, email: string, password: string): Promise<PasswordSignInResult> {
  const answer = await post(`${basePath}/email/sign-in/password`, { email, password });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && typeof answer.body.accessToken === "string") return { ok: true };
  const pending = answer !== null && answer.status === 200 ? pendingOf(answer.body) : null;
  if (pending !== null) return { ok: true, secondFactor: pending };
  const reason = reasonOf(answer);
  if (reason === "invalid_credentials") return { ok: false, error: "refused" };
  if (reason === "email_address") return { ok: false, error: "email_address" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/**
 * POST /username/sign-in with { username, password } (ARC-0136): the same answers as the address's sign-in, refused for an
 * unknown name, a wrong password and a turned-off one alike. On success the server has set the session cookies.
 */
export async function signInWithUsername(basePath: string, username: string, password: string): Promise<PasswordSignInResult> {
  const answer = await post(`${basePath}/username/sign-in`, { username, password });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && typeof answer.body.accessToken === "string") return { ok: true };
  const pending = answer !== null && answer.status === 200 ? pendingOf(answer.body) : null;
  if (pending !== null) return { ok: true, secondFactor: pending };
  if (reasonOf(answer) === "invalid_credentials") return { ok: false, error: "refused" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/** POST /email/reset/request with { email }: the same answer for every address the server takes. */
export async function requestPasswordReset(basePath: string, email: string): Promise<EmailRequestResult> {
  const answer = await post(`${basePath}/email/reset/request`, { email });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.sent === true) return { ok: true };
  if (reasonOf(answer) === "email_address") return { ok: false, error: "email_address" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/**
 * Why a reset did not complete: refused, the server's one answer for a wrong, used, voided or expired code; a password
 * refusal, given only for a right code, which uses up one of the code's tries; rate_limited; failed.
 */
export type ResetFailure = "refused" | PasswordRefusal | "rate_limited" | "failed";

/** ok with secondFactor: the password is saved and a second step applies before the sign-in (review 16 section 14 point 12). */
export type ResetResult = { readonly ok: true; readonly secondFactor?: PendingStep } | { readonly ok: false; readonly error: ResetFailure };

/**
 * POST /email/reset/complete with { code, password }, in the browser that asked. On success the server has set the
 * session cookies of a new session and ended every other session of the user.
 */
export async function completePasswordReset(basePath: string, code: string, password: string): Promise<ResetResult> {
  const answer = await post(`${basePath}/email/reset/complete`, { code, password });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && typeof answer.body.accessToken === "string") return { ok: true };
  const pending = answer !== null && answer.status === 200 ? pendingOf(answer.body) : null;
  if (pending !== null) return { ok: true, secondFactor: pending };
  const refusal = passwordRefusalOf(answer);
  if (refusal !== null) return { ok: false, error: refusal };
  if (answer !== null && answer.status === 400) return { ok: false, error: "refused" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

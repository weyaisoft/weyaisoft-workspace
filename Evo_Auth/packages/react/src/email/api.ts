// SPDX-License-Identifier: MIT
// The email sign-in routes under {basePath}/email (review 15 sections 1 and 5), each one POST with a JSON body and no
// session: the request for a code and link, the code typed in this browser, and the link page's button. Every refusal of
// a code or a link is the same 400 invalid_request, so this module can only say "refused"; a link opened in a browser
// that did not ask is told apart by its reason, email_other_browser. The token a link carries goes in the request body
// only, and nothing here logs, keeps or returns it.

import { isRecord } from "../hooks/request.js";
import { type PendingStep, pendingOf } from "../secondFactor/api.js";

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

const reasonOf = (answer: Answer): unknown => (answer.status === 400 && isRecord(answer.body) && answer.body.error === "invalid_request" ? answer.body.reason : undefined);

/**
 * Why asking for a code did not happen: email_address, the server does not take the text as an address; rate_limited,
 * too many asked for from here or for this address; failed, any other answer or none.
 */
export type EmailRequestFailure = "email_address" | "rate_limited" | "failed";

export type EmailRequestResult = { readonly ok: true } | { readonly ok: false; readonly error: EmailRequestFailure };

/**
 * POST /email/sign-in/code with { email }. The server answers the same for every address it takes, with or without an
 * account, and sets the cookie that ties the code and the link to this browser.
 */
export async function requestEmailSignIn(basePath: string, email: string): Promise<EmailRequestResult> {
  const answer = await post(`${basePath}/email/sign-in/code`, { email });
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.sent === true) return { ok: true };
  if (answer !== null && reasonOf(answer) === "email_address") return { ok: false, error: "email_address" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/**
 * Why a code or a link did not sign the person in: refused, the server's one answer for a wrong, used, replaced, voided
 * or expired code or link; other_browser, a live link opened in a browser that did not ask (links only); failed, any
 * other answer or none, after which the same code or link may still work.
 */
export type EmailVerifyFailure = "refused" | "other_browser" | "failed";

/**
 * ok with secondFactor: the code or link was right and a second step applies (review 16 section 15 point 3); no session
 * yet, only the pending step this browser now holds. usernameTaken: a password sign-up's chosen name was taken at
 * completion, so the account was made without it (review 18 section 12 point 7); the page shows state U1.
 */
export type EmailVerifyResult =
  | { readonly ok: true; readonly secondFactor?: PendingStep; readonly usernameTaken?: true }
  | { readonly ok: false; readonly error: EmailVerifyFailure };

function verified(answer: Answer | null): EmailVerifyResult {
  if (answer === null) return { ok: false, error: "failed" };
  if (answer.status === 200 && isRecord(answer.body) && typeof answer.body.accessToken === "string") {
    return answer.body.usernameTaken === true ? { ok: true, usernameTaken: true } : { ok: true };
  }
  const pending = answer.status === 200 ? pendingOf(answer.body) : null;
  if (pending !== null) {
    // The flag rides inside the step answer (ARC-0137).
    const taken = isRecord(answer.body) && isRecord(answer.body.secondFactor) && answer.body.secondFactor.usernameTaken === true;
    return taken ? { ok: true, secondFactor: pending, usernameTaken: true } : { ok: true, secondFactor: pending };
  }
  if (reasonOf(answer) === "email_other_browser") return { ok: false, error: "other_browser" };
  if (answer.status === 400) return { ok: false, error: "refused" };
  return { ok: false, error: "failed" };
}

/** POST /email/verify with { code }. On success the server has set the session cookies, as a provider sign-in does. */
export async function verifyEmailCode(basePath: string, code: string): Promise<EmailVerifyResult> {
  return verified(await post(`${basePath}/email/verify`, { code }));
}

/** POST /email/verify-link with { token }: the link page's button, the only thing that sends the token. */
export async function verifyEmailLink(basePath: string, token: string): Promise<EmailVerifyResult> {
  return verified(await post(`${basePath}/email/verify-link`, { token }));
}

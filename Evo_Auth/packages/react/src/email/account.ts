// SPDX-License-Identifier: MIT
// The routes UserProfile calls for the signed-in user's name, address and password, and for confirming their identity by
// password or by an emailed code (review 15 section 5, ARC-0103). Each is a POST with the Bearer token, sent through
// authedRequest, which takes a token for the one call and drops it. A password goes in the request body only; nothing
// here logs, keeps or returns it.
//
// A reverification is used up when a change starts (review 15 section 5, the last part): /email/add and
// /email/password/change answer 403 reverification_required to a second change on the same confirmation, and the
// profile then asks the person to confirm again.

import { type Answer, type GetToken, authedRequest, isRecord } from "../hooks/request.js";
import { type PasswordRefusal, passwordRefusalOf, reasonOf } from "./password.js";

async function send(getToken: GetToken, url: string, body: Record<string, string>): Promise<Answer | null> {
  try {
    return await authedRequest(getToken, url, "POST", JSON.stringify(body));
  } catch {
    return null;
  }
}

const done = (answer: Answer | null): boolean => answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.done === true;
const sent = (answer: Answer | null): boolean => answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.sent === true;
const errorOf = (answer: Answer | null): unknown => (answer !== null && isRecord(answer.body) ? answer.body.error : undefined);
const needsReverify = (answer: Answer | null): boolean => answer !== null && answer.status === 403 && errorOf(answer) === "reverification_required";
const limited = (answer: Answer | null): boolean => answer !== null && answer.status === 429;

export type Outcome<E extends string> = { readonly ok: true } | { readonly ok: false; readonly error: E };

/** Why a name was refused: empty or longer than 128 units, or holding a control character or a lone surrogate. */
export type NameFailure = "name_length" | "name_characters" | "rate_limited" | "failed";

/** POST /account/name with { name }: no confirmation of identity, since the name is display data. */
export async function changeName(getToken: GetToken, basePath: string, name: string): Promise<Outcome<NameFailure>> {
  const answer = await send(getToken, `${basePath}/account/name`, { name });
  if (done(answer)) return { ok: true };
  const reason = reasonOf(answer);
  if (reason === "name_length" || reason === "name_characters") return { ok: false, error: reason };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

export type PasswordChangeFailure = "reverification_required" | PasswordRefusal | "rate_limited" | "failed";

/** POST /email/password/change with { password }: sets a first password, changes one, or replaces a turned-off one. */
export async function changePassword(getToken: GetToken, basePath: string, password: string): Promise<Outcome<PasswordChangeFailure>> {
  const answer = await send(getToken, `${basePath}/email/password/change`, { password });
  if (done(answer)) return { ok: true };
  if (needsReverify(answer)) return { ok: false, error: "reverification_required" };
  const refusal = passwordRefusalOf(answer);
  if (refusal !== null) return { ok: false, error: refusal };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

export type AddressStartFailure = "reverification_required" | "email_address" | "rate_limited" | "failed";

/** POST /email/add with { email }: sends a code to the new address and voids any earlier pending change. */
export async function startAddressChange(getToken: GetToken, basePath: string, email: string): Promise<Outcome<AddressStartFailure>> {
  const answer = await send(getToken, `${basePath}/email/add`, { email });
  if (sent(answer)) return { ok: true };
  if (needsReverify(answer)) return { ok: false, error: "reverification_required" };
  if (reasonOf(answer) === "email_address") return { ok: false, error: "email_address" };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

/** Why a code was not taken: refused, the one answer for a wrong, used, voided or expired code; rate_limited; failed. */
export type CodeFailure = "refused" | "rate_limited" | "failed";

/** POST /email/add/verify with { code }. email_taken: another user holds the address, said only after a right code. */
export async function verifyAddressChange(getToken: GetToken, basePath: string, code: string): Promise<Outcome<CodeFailure | "email_taken">> {
  const answer = await send(getToken, `${basePath}/email/add/verify`, { code });
  if (done(answer)) return { ok: true };
  if (reasonOf(answer) === "email_taken") return { ok: false, error: "email_taken" };
  if (answer !== null && answer.status === 400) return { ok: false, error: "refused" };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

/** POST /email/reverify/password with { password }: refused is the one answer for every cause, a turned-off password included. */
export async function reverifyWithPassword(getToken: GetToken, basePath: string, password: string): Promise<Outcome<CodeFailure>> {
  const answer = await send(getToken, `${basePath}/email/reverify/password`, { password });
  if (done(answer)) return { ok: true };
  if (reasonOf(answer) === "invalid_credentials") return { ok: false, error: "refused" };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

/** POST /email/reverify/code with {}: sends a code to the user's own address, bound to this session. */
export async function sendReverifyCode(getToken: GetToken, basePath: string): Promise<Outcome<"rate_limited" | "failed">> {
  const answer = await send(getToken, `${basePath}/email/reverify/code`, {});
  if (sent(answer)) return { ok: true };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

/** POST /email/reverify/verify with { code }: completes the confirm-identity code of this session, and nothing else. */
export async function verifyReverifyCode(getToken: GetToken, basePath: string, code: string): Promise<Outcome<CodeFailure>> {
  const answer = await send(getToken, `${basePath}/email/reverify/verify`, { code });
  if (done(answer)) return { ok: true };
  if (answer !== null && answer.status === 400) return { ok: false, error: "refused" };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

/** POST /account/unlink for the email account: removes the address, its password with it, and signs other devices out. */
export async function removeEmailAccount(getToken: GetToken, basePath: string, providerUserId: string): Promise<Outcome<"reverification_required" | "failed">> {
  const answer = await send(getToken, `${basePath}/account/unlink`, { provider: "email", providerUserId });
  if (answer !== null && answer.status === 200) return { ok: true };
  return { ok: false, error: needsReverify(answer) ? "reverification_required" : "failed" };
}

/** Why a username was not saved (ARC-0138): the server's reason, a change or removal needing a recent confirmation, or the bucket. */
export type UsernameFailure =
  | "reverification_required"
  | "username_invalid"
  | "username_reserved"
  | "username_taken"
  | "no_email_account"
  | "rate_limited"
  | "failed";

/**
 * POST /account/username with { username } or { username: null }: sets a first name, changes or removes a held one. A
 * change or removal needs a recent confirmation of identity, which the server asks for with 403 reverification_required;
 * the first name needs none. On success the answer is the name now held, or null.
 */
export async function changeUsername(getToken: GetToken, basePath: string, username: string | null): Promise<{ readonly ok: true; readonly username: string | null } | { readonly ok: false; readonly error: UsernameFailure }> {
  let answer: Answer | null;
  try {
    answer = await authedRequest(getToken, `${basePath}/account/username`, "POST", JSON.stringify({ username }));
  } catch {
    answer = null;
  }
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && (answer.body.username === null || typeof answer.body.username === "string")) {
    return { ok: true, username: answer.body.username };
  }
  if (needsReverify(answer)) return { ok: false, error: "reverification_required" };
  const reason = reasonOf(answer);
  if (reason === "username_invalid" || reason === "username_reserved" || reason === "username_taken" || reason === "no_email_account") return { ok: false, error: reason };
  return { ok: false, error: limited(answer) ? "rate_limited" : "failed" };
}

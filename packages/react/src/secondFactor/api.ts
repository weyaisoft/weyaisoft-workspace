// SPDX-License-Identifier: MIT
// The two-step sign-in routes as the screens call them (ARC-0123; review 16 sections 10 and 13 to 17). Each is a
// same-origin request that is never cached.
//
// At sign-in nobody is signed in yet: the pending step is named by the sealed __Host-evo_signin cookie the first factor
// set, which the browser sends by itself, so these calls carry no token. GET /signin/second-factor reads the step,
// POST /signin/second-factor/verify completes it with a code or a passkey, and /cancel ends it. Under
// secondFactor.required, the two set-up routes take the same cookie in place of a session.
//
// Signed in, the profile's calls take a token from getToken() for the one call (authedRequest) and drop it.
//
// Secrets: the authenticator's secret, its otpauth address and QR code, and the backup codes leave this module only in
// the value a call returns, for the screen that shows them; a code the person typed goes in the request body only.
// Nothing here logs, stores or puts any of them in an address.

import { type Answer, type GetToken, authedRequest, isRecord } from "../hooks/request.js";
import { getAssertion } from "../passkeys/webauthn.js";

/** The query marker a first factor that ends in a redirect adds to signInUrl (review 16 section 13 point 4). */
export const SECOND_STEP_PARAM = "evo_step";
export const SECOND_STEP_VALUE = "second_factor";

/** A way to pass the second step. */
export type SecondFactorMethod = "authenticator" | "backup_code" | "passkey";

/**
 * The pending step, as the first factor's JSON answer carries it in `secondFactor` and GET /signin/second-factor answers
 * it: verify, with the methods the person has, or set_up, with the authenticator only; when it ends; and whom it is for.
 */
export interface PendingStep {
  readonly step: "verify" | "set_up";
  readonly methods: readonly SecondFactorMethod[];
  readonly expiresAt: number;
  readonly account: string;
  /**
   * Set by the page, never read from the server: a password sign-up's chosen name that was taken at completion, so state
   * U1 shows once the step is passed (review 18 section 12 point 7); null when the name was taken but this browser cannot
   * recall it, so U1 shows without naming it (section 15 A3). It lives in the page's step handoff only.
   */
  readonly takenUsername?: string | null;
}

const METHODS: readonly unknown[] = ["authenticator", "backup_code", "passkey"];

/** The pending step a value describes, or null for anything that is not exactly that shape. */
export function readPendingStep(value: unknown): PendingStep | null {
  if (!isRecord(value)) return null;
  const { step, methods, expiresAt, account } = value;
  if (step !== "verify" && step !== "set_up") return null;
  if (!Array.isArray(methods) || methods.length === 0 || methods.length > METHODS.length) return null;
  if (!methods.every((method) => METHODS.includes(method)) || new Set(methods).size !== methods.length) return null;
  if (step === "set_up" && (methods.length !== 1 || methods[0] !== "authenticator")) return null;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  if (typeof account !== "string" || account === "") return null;
  return Object.freeze({ step, methods: Object.freeze([...(methods as SecondFactorMethod[])]), expiresAt, account });
}

/** The pending step a first factor's 200 answer carries, or null when it carries none. */
export function pendingOf(body: unknown): PendingStep | null {
  return isRecord(body) && body.secondFactor !== undefined ? readPendingStep(body.secondFactor) : null;
}

interface Reply extends Answer {
  /** Retry-After in whole seconds; 0 when the answer has none. */
  readonly retryAfter: number;
}

async function anonymous(url: string, method: "GET" | "POST", json?: string): Promise<Reply | null> {
  try {
    const init: RequestInit = json === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: json };
    const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store" });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    const header = response.headers.get("Retry-After");
    const seconds = header !== null && /^[0-9]{1,6}$/.test(header) ? Number(header) : 0;
    return { status: response.status, body, retryAfter: seconds };
  } catch {
    return null;
  }
}

/** A signed-in call with the token for this one request, or, with getToken null, the pending sign-in's cookie alone. */
async function call(getToken: GetToken | null, url: string, json?: string): Promise<Reply | null> {
  if (getToken === null) return anonymous(url, "POST", json);
  try {
    const answer = await authedRequest(getToken, url, "POST", json);
    return answer === null ? null : { ...answer, retryAfter: 0 };
  } catch {
    return null;
  }
}

const errorOf = (answer: Reply | null): unknown => (answer !== null && isRecord(answer.body) ? answer.body.error : undefined);
const reasonOf = (answer: Reply | null): unknown =>
  answer !== null && answer.status === 400 && isRecord(answer.body) && answer.body.error === "invalid_request" ? answer.body.reason : undefined;

// ---- the step at sign-in -------------------------------------------------------------------------------------------

/** GET /signin/second-factor: the step this browser's cookie names, or null for the generic 404 or any other answer. */
export async function readSecondStep(basePath: string): Promise<PendingStep | null> {
  const answer = await anonymous(`${basePath}/signin/second-factor`, "GET");
  return answer !== null && answer.status === 200 ? readPendingStep(answer.body) : null;
}

/**
 * Why the step did not complete. wrong_code: the code or passkey did not pass, and the step goes on. too_many_attempts
 * and challenge_expired: the step has ended (the fifth wrong try, or its ten minutes ran out). rate_limited: too many
 * failures for this person or from here; retryAfterSeconds says how long. gone: no pending step for this browser any
 * more. cancelled: the person closed the passkey prompt, and nothing was sent. failed: any other answer, or none.
 */
export type StepFailure = "wrong_code" | "too_many_attempts" | "challenge_expired" | "rate_limited" | "gone" | "cancelled" | "failed";

export type StepResult =
  | { readonly ok: true; readonly redirect: string | null }
  | { readonly ok: false; readonly error: StepFailure; readonly retryAfterSeconds: number };

const failed = (error: StepFailure, retryAfterSeconds = 0): StepResult => ({ ok: false, error, retryAfterSeconds });

function stepResult(answer: Reply | null): StepResult {
  if (answer === null) return failed("failed");
  if (answer.status === 200 && isRecord(answer.body) && typeof answer.body.accessToken === "string") {
    return { ok: true, redirect: typeof answer.body.redirect === "string" ? answer.body.redirect : null };
  }
  const reason = reasonOf(answer);
  if (reason === "wrong_code" || reason === "too_many_attempts" || reason === "challenge_expired") return failed(reason);
  if (answer.status === 429) return failed("rate_limited", answer.retryAfter);
  if (answer.status === 404) return failed("gone");
  return failed("failed");
}

/** POST /signin/second-factor/verify with { method, code }: an authenticator code or a backup code, as typed. */
export async function verifySecondStep(basePath: string, method: "authenticator" | "backup_code", code: string): Promise<StepResult> {
  return stepResult(await anonymous(`${basePath}/signin/second-factor/verify`, "POST", JSON.stringify({ method, code })));
}

/**
 * The passkey as the second step: the passkey options (which, while this browser has a step pending that offers a
 * passkey, are the step's own, allowing only the person's passkeys), the browser's prompt, then verify with
 * { method: "passkey", credential }. A cancelled prompt sends nothing more.
 */
export async function verifySecondStepWithPasskey(basePath: string): Promise<StepResult> {
  const options = await anonymous(`${basePath}/passkeys/signin/options`, "POST");
  if (options === null) return failed("failed");
  if (options.status === 429) return failed("rate_limited", options.retryAfter);
  if (options.status !== 200) return failed("failed");
  const ceremony = await getAssertion(options.body);
  if (ceremony.kind === "cancelled") return failed("cancelled");
  if (ceremony.kind !== "ok") return failed("failed");
  return stepResult(await anonymous(`${basePath}/signin/second-factor/verify`, "POST", JSON.stringify({ method: "passkey", credential: ceremony.credential })));
}

/** POST /signin/second-factor/cancel: ends this browser's pending step, if there is one. The answer is not needed. */
export async function cancelSecondStep(basePath: string): Promise<void> {
  await anonymous(`${basePath}/signin/second-factor/cancel`, "POST");
}

// ---- setting up an authenticator -------------------------------------------------------------------------------------

/** A new authenticator secret: the text to type, the otpauth address, its QR code, and what the app will show. */
export interface AuthenticatorSecret {
  /** Unpadded base32. */
  readonly secret: string;
  readonly uri: string;
  /** The QR code of the address as an SVG document, shown only as an image source. */
  readonly qrSvg: string;
  /** The issuer the authenticator app shows, from the address. */
  readonly issuer: string;
  /** The account the authenticator app shows, from the address. */
  readonly label: string;
}

const BASE32 = /^[A-Z2-7]{16,128}$/;

/** The issuer and the account the otpauth address names, read back as the authenticator app will show them. */
export function otpauthNames(uri: string): { readonly issuer: string; readonly label: string } | null {
  if (!uri.startsWith("otpauth://totp/")) return null;
  const rest = uri.slice("otpauth://totp/".length);
  const query = rest.indexOf("?");
  let path: string;
  try {
    path = decodeURIComponent(query < 0 ? rest : rest.slice(0, query));
  } catch {
    return null;
  }
  const colon = path.indexOf(":");
  if (colon <= 0) return null;
  return { issuer: path.slice(0, colon), label: path.slice(colon + 1) };
}

/**
 * Why a change to the second factor did not happen. reverification_required: a recent confirmation of identity is
 * needed first. wrong_code: the code did not match the new secret. challenge_expired: nothing is waiting to be
 * confirmed any more (more than an hour old, replaced by a later start, or, during sign-in, the step has ended).
 * not_found: no second factor to change. rate_limited. failed: any other answer, or none.
 */
export type ChangeFailure = "reverification_required" | "wrong_code" | "challenge_expired" | "not_found" | "rate_limited" | "failed";

export type ChangeResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ChangeFailure };

function changeFailure(answer: Reply | null): { readonly ok: false; readonly error: ChangeFailure } {
  const reason = reasonOf(answer);
  if (reason === "wrong_code" || reason === "challenge_expired") return { ok: false, error: reason };
  if (answer !== null && answer.status === 403 && errorOf(answer) === "reverification_required") return { ok: false, error: "reverification_required" };
  if (answer !== null && answer.status === 404) return { ok: false, error: "not_found" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

/**
 * POST /second-factor/totp/start: a new secret, waiting to be confirmed. getToken null sets up during sign-in, on the
 * pending cookie. With an authenticator already confirmed, the new one waits as its replacement.
 */
export async function startAuthenticator(getToken: GetToken | null, basePath: string): Promise<ChangeResult<AuthenticatorSecret>> {
  const answer = await call(getToken, `${basePath}/second-factor/totp/start`);
  if (answer === null || answer.status !== 200 || !isRecord(answer.body)) return changeFailure(answer);
  const { secret, uri, qrSvg } = answer.body;
  if (typeof secret !== "string" || !BASE32.test(secret) || typeof uri !== "string" || typeof qrSvg !== "string" || !qrSvg.startsWith("<svg")) return { ok: false, error: "failed" };
  const names = otpauthNames(uri);
  if (names === null) return { ok: false, error: "failed" };
  return { ok: true, value: { secret, uri, qrSvg, issuer: names.issuer, label: names.label } };
}

/** What a right code at confirm came to: the ten backup codes of a first set-up, or a replacement (codes kept). */
export interface Confirmed {
  /** The ten new codes, shown once; null for a replacement, which keeps the old ones. */
  readonly backupCodes: readonly string[] | null;
  /** During sign-in: where the sign-in was heading; null otherwise. */
  readonly redirect: string | null;
}

const CODE_SHAPE = /^[0-9A-Z]{5}-[0-9A-Z]{5}$/;

function readCodes(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every((code) => typeof code === "string" && CODE_SHAPE.test(code))) return null;
  return Object.freeze([...(value as string[])]);
}

/** POST /second-factor/totp/confirm with { code }. During sign-in a right code also signs the person in. */
export async function confirmAuthenticator(getToken: GetToken | null, basePath: string, code: string): Promise<ChangeResult<Confirmed>> {
  const answer = await call(getToken, `${basePath}/second-factor/totp/confirm`, JSON.stringify({ code }));
  if (answer === null || answer.status !== 200 || !isRecord(answer.body)) return changeFailure(answer);
  const body = answer.body;
  const redirect = typeof body.redirect === "string" ? body.redirect : null;
  if (body.replaced === true) return { ok: true, value: { backupCodes: null, redirect } };
  const codes = readCodes(body.backupCodes);
  if (body.enabled !== true || codes === null) return { ok: false, error: "failed" };
  return { ok: true, value: { backupCodes: codes, redirect } };
}

/** POST /second-factor/backup-codes/regenerate: ten new codes, shown once; the old ones stop working. */
export async function regenerateBackupCodes(getToken: GetToken, basePath: string): Promise<ChangeResult<readonly string[]>> {
  const answer = await call(getToken, `${basePath}/second-factor/backup-codes/regenerate`);
  if (answer === null || answer.status !== 200 || !isRecord(answer.body)) return changeFailure(answer);
  const codes = readCodes(answer.body.backupCodes);
  return codes === null ? { ok: false, error: "failed" } : { ok: true, value: codes };
}

/** POST /second-factor/remove: turns two-step sign-in off and signs the person's other devices out. */
export async function removeSecondFactor(getToken: GetToken, basePath: string): Promise<ChangeResult<true>> {
  const answer = await call(getToken, `${basePath}/second-factor/remove`);
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.done === true) return { ok: true, value: true };
  return changeFailure(answer);
}

// ---- confirming identity with a code ---------------------------------------------------------------------------------

/** Why a code did not confirm: refused (wrong, used or an earlier step), rate_limited, or failed. */
export type ReverifyFailure = "refused" | "rate_limited" | "failed";

/**
 * POST /second-factor/reverify with { method, code }. On success the answer's access token carries the new
 * confirmation time; `accessToken` is it, for the caller to hand to the provider.
 */
export async function reverifyWithSecondFactor(
  getToken: GetToken,
  basePath: string,
  method: "authenticator" | "backup_code",
  code: string,
): Promise<{ readonly ok: true; readonly accessToken: string | null } | { readonly ok: false; readonly error: ReverifyFailure }> {
  const answer = await call(getToken, `${basePath}/second-factor/reverify`, JSON.stringify({ method, code }));
  if (answer !== null && answer.status === 200 && isRecord(answer.body) && answer.body.done === true) {
    return { ok: true, accessToken: typeof answer.body.accessToken === "string" ? answer.body.accessToken : null };
  }
  if (reasonOf(answer) === "wrong_code") return { ok: false, error: "refused" };
  if (answer !== null && answer.status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "failed" };
}

// ---- showing what set-up gives ---------------------------------------------------------------------------------------

/** The secret in groups of four, as the set-up screen shows it. */
export function groupsOfFour(secret: string): readonly string[] {
  const groups: string[] = [];
  for (let i = 0; i < secret.length; i += 4) groups.push(secret.slice(i, i + 4));
  return groups;
}

/** The QR code as an image source: a data URI of the SVG, so the page's CSP (img-src data:) allows it and no markup is inserted. */
export function qrSource(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** The backup codes as the .txt file holds them. */
export function backupCodesFile(heading: string, note: string, codes: readonly string[]): string {
  return `${heading}\n${note}\n\n${codes.join("\n")}\n`;
}

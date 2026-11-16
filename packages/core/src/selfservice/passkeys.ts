// SPDX-License-Identifier: MIT
// The passkey routes of ARC-0078 (REQ-0128 to REQ-0131), under {basePath}/passkeys, in the table only while
// passkeys.enabled is true:
//
//   POST /passkeys/register/options   signed in   the options to add a passkey, and the challenge cookie
//   POST /passkeys/register/verify    signed in   { name, credential }: checks and stores the new passkey
//   POST /passkeys/signin/options     no session  the options to sign in, and the challenge cookie
//   POST /passkeys/signin/verify      no session  { credential }: checks the passkey and signs in
//   POST /passkeys/reverify/options   signed in   the options to confirm with one of the user's own passkeys
//   POST /passkeys/reverify/verify    signed in   { credential }: checks it and stamps the session's reverification
//   GET  /passkeys                    signed in   the caller's own passkeys
//   POST /passkeys/rename             signed in   { id, name }
//   POST /passkeys/remove             signed in   { id }, after a recent reverification, which it does not use up
//
// The fetch handler has already matched the method and path and, for a POST, refused a missing, null or unlisted
// Origin. A signed-in route then verifies the Bearer token and reads the session with checkSession, exactly as the other
// self-service routes do, and acts only on that caller's records.
//
// A ceremony (ARC-0075): the options route makes a 32-byte challenge, sends it in the options and keeps it only in the
// sealed passkey cookie, bound to the purpose and, for register and reverify, the caller's session. It writes nothing to
// storage and counts no bucket. Its verify route opens the cookie, checks the browser's response with verifyRegistration
// or verifyAssertion outside any transaction, against the origin of publicUrl and passkeys.rpId, and only then calls one
// storage operation with the verified facts. Every answer of a verify route clears the cookie, whatever its outcome, so
// a challenge is used at most once.
//
// Every failed check of a ceremony answers the same generic refusal, 400 invalid_request, whatever the cause: a missing,
// expired or foreign cookie, a malformed or mismatched response, an unknown passkey, a failed verification, a counter
// that went backwards, or a user storage refuses. The log names the cause by code only (passkey.<code>), never a value:
// no credential id, key, counter, challenge or user id. The plain refusals the person can act on carry a reason beside
// the code: passkey_name (a name that is not 1 to 64 characters without a control character), passkey_exists (a
// credential already registered, for anyone) and passkey_limit (the user already holds 20 passkeys).
//
// Buckets (ARC-0011): passkey_signin counts each POST /passkeys/signin/verify per client address, before anything else;
// GET /passkeys counts self_read per address, as GET /me does; register/verify, reverify/verify, rename and remove count
// self_service per session after the checks that need no storage, as the other self-service POSTs do.

import { answerReverified, callerRefresh } from "./reverified.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { type Bytes, base64urlDecode } from "../crypto/encoding.js";
import { boundUserAgent } from "../oauth/callback.js";
import { MAX_CREDENTIAL_ID_BYTES } from "../passkeys/authenticator-data.js";
import { type ChallengeContext, type PasskeyPurpose, credentialIdHash, openChallenge, sealChallenge } from "../passkeys/ceremony.js";
import { type KnownCredential, assertionOptions, registrationOptions } from "../passkeys/options.js";
import { type PasskeyExpectation, type PasskeyFailure, verifyAssertion, verifyRegistration } from "../passkeys/verify.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import { bucketKey } from "../ratelimit/index.js";
import { isUserIdText } from "../config/index.js";
import { PASSKEYS_PER_USER } from "../storage/flows/passkey.js";
import type { PasskeyEntry, Storage } from "../storage/index.js";
import type { PasskeyAssertion } from "../storage/operations.js";
import { isPasskeyName } from "../storage/records.js";
import type { Logger } from "../log/index.js";
import { openPending, peekBuckets, secondStepBuckets } from "./second-step.js";
import {
  type Caller,
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  checkCaller,
  countSelfRead,
  countSelfService,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  recentlyVerified,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operations the passkey routes call besides the ones every self-service route has. */
export const PASSKEY_STORAGE_OPERATIONS = Object.freeze([
  "listPasskeys",
  "getPasskeyByCredentialHash",
  "addPasskey",
  "passkeySignIn",
  "renamePasskey",
  "removePasskey",
  "reverifyWithPasskey",
] as const satisfies readonly (keyof Storage)[]);

export type PasskeyStorage = SelfServiceStorage & Pick<Storage, (typeof PASSKEY_STORAGE_OPERATIONS)[number]>;

/** What a passkey route takes besides the request: a self-service context and the ceremony's pieces. */
export interface PasskeyRouteContext extends SelfServiceContext {
  readonly storage: PasskeyStorage;
  /**
   * deriveSignInChallengeKey, while secondFactor.enabled is on: POST /passkeys/signin/options opens the pending sign-in
   * cookie with it and, for a live challenge that offers a passkey, makes the options of the second step (ARC-0078).
   */
  readonly signInKey?: CryptoKey;
  /** createCookies(config): the passkey cookie, the refresh candidates of a sign-in and signedOut. */
  readonly cookies: AuthCookieJar;
  /** deriveOAuthFlowKey(secrets.masterSecret()): the key the challenge is sealed with, under the passkey cookie's name. */
  readonly flowKey: CryptoKey;
  /** The signing pipeline's context for this request; sign-in issues its tokens through it. */
  readonly pipeline: PipelineContext;
}

/** The passkey routes, by the function each one runs. */
export const PASSKEY_ROUTES = Object.freeze([
  "passkeyRegisterOptions",
  "passkeyRegisterVerify",
  "passkeySignInOptions",
  "passkeySignInVerify",
  "passkeyReverifyOptions",
  "passkeyReverifyVerify",
  "passkeyList",
  "passkeyRename",
  "passkeyRemove",
] as const);

export type PasskeyRouteName = (typeof PASSKEY_ROUTES)[number];

/** The most bytes a passkey POST reads from its body: room for the largest attestation object, in base64url. */
export const MAX_PASSKEY_BODY_BYTES = 32_768;

/** The plain refusals a person can act on, sent beside invalid_request as `reason`. */
export type PasskeyRefusalReason = "passkey_name" | "passkey_exists" | "passkey_limit";

/** What the log may name as the cause of a failed ceremony, beside the verification codes. */
type CeremonyFailure =
  | PasskeyFailure
  | "challenge_refused"
  | "credential_mismatch"
  | "unknown_credential"
  | "counter_regressed"
  | "storage_refused"
  | "no_passkey";

interface PasskeyRun {
  readonly c: Context;
  readonly storage: PasskeyStorage;
  readonly cookies: AuthCookieJar;
  readonly flowKey: CryptoKey;
  readonly pipeline: PipelineContext;
  readonly signInKey: CryptoKey | null;
}

const TRANSPORT = /^[\x21-\x7e]{1,32}$/;
const MAX_TRANSPORTS = 8;
const CREDENTIAL_MEMBERS: ReadonlySet<string> = new Set(["id", "rawId", "type", "response", "authenticatorAttachment", "clientExtensionResults"]);
const REGISTRATION_RESPONSE_MEMBERS: ReadonlySet<string> = new Set([
  "clientDataJSON",
  "attestationObject",
  "transports",
  "authenticatorData",
  "publicKey",
  "publicKeyAlgorithm",
]);
const ASSERTION_RESPONSE_MEMBERS: ReadonlySet<string> = new Set(["clientDataJSON", "authenticatorData", "signature", "userHandle"]);
const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function fault(route: string, member: string, what: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${what}`);
}

/** Checks the self-service context with the passkey operations and the ceremony's pieces; a fault is a TypeError. */
function readPasskeyContext(request: unknown, ctx: PasskeyRouteContext, route: string): PasskeyRun {
  const c = readContext(request, ctx, route, PASSKEY_STORAGE_OPERATIONS);
  const cookies: unknown = ctx.cookies;
  const flowKey: unknown = ctx.flowKey;
  const pipeline: unknown = ctx.pipeline;
  for (const name of ["read", "passkey", "clearPasskey", "verifiedCandidates"] as const) {
    if (typeof (cookies as Record<string, unknown>)[name] !== "function") throw fault(route, `ctx.cookies.${name}`, "a function");
  }
  const passkeyName: unknown = (cookies as { readonly names?: { readonly passkey?: unknown } }).names?.passkey;
  if (typeof passkeyName !== "string" || passkeyName.length === 0) throw fault(route, "ctx.cookies.names", "the jar's cookie names");
  if (!(flowKey instanceof CryptoKey) || flowKey.algorithm.name !== "AES-GCM") throw fault(route, "ctx.flowKey", "the key from deriveOAuthFlowKey");
  if (pipeline === null || typeof pipeline !== "object") throw fault(route, "ctx.pipeline", "the signing pipeline's context");
  const signInKey: unknown = ctx.signInKey;
  if (signInKey !== undefined && !(signInKey instanceof CryptoKey && signInKey.algorithm.name === "AES-GCM")) {
    throw fault(route, "ctx.signInKey", "the key from deriveSignInChallengeKey");
  }
  if (signInKey !== undefined && typeof (c.storage as Partial<Storage>).readSignInChallenge !== "function") {
    throw fault(route, "ctx.storage.readSignInChallenge", "a function");
  }
  return {
    c,
    storage: c.storage as PasskeyStorage,
    cookies: cookies as AuthCookieJar,
    flowKey,
    pipeline: pipeline as PipelineContext,
    signInKey: (signInKey as CryptoKey | undefined) ?? null,
  };
}

function challengeContext(run: PasskeyRun): ChallengeContext {
  const nowMs: unknown = run.c.clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("passkeys: ctx.clock must return milliseconds");
  return { key: run.flowKey, cookieName: run.cookies.names.passkey, nowMs };
}

/** What every ceremony is checked against: the challenge from the cookie, publicUrl's origin exactly, and the rpId. */
function expectation(run: PasskeyRun, challenge: Bytes): PasskeyExpectation {
  return { challenge, origin: new URL(run.c.config.publicUrl).origin, rpId: run.c.config.passkeys.rpId };
}

/** The generic refusal of a ceremony, logged by the cause's code alone. */
function ceremonyRefused(run: PasskeyRun, cause: CeremonyFailure): Response {
  run.c.logger(`passkey.${cause}`, "invalid_request");
  return refuse(run.c, "invalid_request");
}

/** A plain refusal the person can act on: 400 invalid_request with a reason, logged by the reason alone. */
function refuseFor(run: PasskeyRun, reason: PasskeyRefusalReason): Response {
  run.c.logger(`passkey.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL },
  });
}

/** The answer of a verify route with the passkey cookie cleared, whatever the answer is. */
function cleared(run: PasskeyRun, response: Response): Response {
  response.headers.append("Set-Cookie", run.cookies.clearPasskey());
  return response;
}

/** The caller of a signed-in route: the Bearer token, then checkSession, each refusal the other routes' own. */
async function signedIn(run: PasskeyRun, request: Request): Promise<Caller | Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const caller = await checkCaller(run.c, claims);
  return caller ?? refuse(run.c, "session_ended");
}

/** The credentials the options name: each passkey's credential id and transports. */
function known(entries: readonly PasskeyEntry[]): KnownCredential[] {
  return entries.map((entry) => ({ credentialId: entry.credentialId, transports: entry.transports }));
}

/** Makes the ceremony's challenge and answers 200 with the options and the passkey cookie. */
async function issueOptions(run: PasskeyRun, purpose: PasskeyPurpose, sessionId: string | null, options: (challenge: Bytes) => unknown): Promise<Response> {
  const issued = await sealChallenge(challengeContext(run), purpose, sessionId);
  return success(options(issued.challenge), [run.cookies.passkey(issued.sealed)]);
}

// ---- the browser's response ----

/** The credential's id: id and rawId the same base64url text of 1 to 1,023 bytes, and type public-key. */
function readCredentialId(credential: Record<string, unknown>): { readonly text: string; readonly bytes: Bytes } | null {
  const { id, rawId, type } = credential;
  if (type !== "public-key" || typeof id !== "string" || id !== rawId) return null;
  const bytes = base64urlDecode(id);
  if (bytes === null || bytes.length === 0 || bytes.length > MAX_CREDENTIAL_ID_BYTES) return null;
  return { text: id, bytes };
}

/** True when every member of `record` is one of `allowed` and every one of `required` is there. */
function hasMembers(record: Record<string, unknown>, allowed: ReadonlySet<string>, required: readonly string[]): boolean {
  return Object.keys(record).every((member) => allowed.has(member)) && required.every((member) => Object.hasOwn(record, member));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The credential member of a body, as the browser's PublicKeyCredential written to JSON by hand: id and rawId, type,
 * response, and optionally authenticatorAttachment and clientExtensionResults, which are not read. `response` must hold
 * `required` as base64url text and may hold the other members `allowed` names.
 */
function readCredential(
  value: unknown,
  allowed: ReadonlySet<string>,
  required: readonly string[],
): { readonly id: { readonly text: string; readonly bytes: Bytes }; readonly response: Record<string, unknown>; readonly fields: Record<string, Bytes> } | null {
  if (!isRecord(value) || !hasMembers(value, CREDENTIAL_MEMBERS, ["id", "rawId", "type", "response"])) return null;
  const id = readCredentialId(value);
  const response = value.response;
  if (id === null || !isRecord(response) || !hasMembers(response, allowed, required)) return null;
  const fields: Record<string, Bytes> = {};
  for (const name of required) {
    const bytes = base64urlDecode(response[name]);
    if (bytes === null || bytes.length === 0) return null;
    fields[name] = bytes;
  }
  return { id, response, fields };
}

/** The transports the browser reported, passed through as stored: at most 8 words of printable ASCII; absent is none. */
function readTransports(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TRANSPORTS) return null;
  const copy: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "string" || !TRANSPORT.test(item)) return null;
    copy.push(item);
  }
  return copy;
}

export interface RegistrationBody {
  /** The name as sent; undefined when the body has none. */
  readonly name: unknown;
  readonly credentialId: { readonly text: string; readonly bytes: Bytes };
  readonly clientDataJSON: Bytes;
  readonly attestationObject: Bytes;
  readonly transports: readonly string[];
}

/** register/verify's body: { name, credential }, written once; the name is judged by the route. */
export async function readRegistrationBody(request: Request): Promise<RegistrationBody | null> {
  const body = await readJsonObject(request, MAX_PASSKEY_BODY_BYTES);
  if (body === null || !hasMembers(body.record, new Set(["name", "credential"]), ["credential"]) || !writtenOnce(body)) return null;
  const credential = readCredential(body.record.credential, REGISTRATION_RESPONSE_MEMBERS, ["clientDataJSON", "attestationObject"]);
  if (credential === null) return null;
  const transports = readTransports(credential.response.transports);
  if (transports === null) return null;
  return {
    name: body.record.name,
    credentialId: credential.id,
    clientDataJSON: credential.fields.clientDataJSON as Bytes,
    attestationObject: credential.fields.attestationObject as Bytes,
    transports,
  };
}

interface AssertionBody {
  readonly credentialId: { readonly text: string; readonly bytes: Bytes };
  readonly clientDataJSON: Bytes;
  readonly authenticatorData: Bytes;
  readonly signature: Bytes;
  /** The user handle as text, the user's id; null when the authenticator returned none. */
  readonly userHandle: string | null;
}

/** The user handle: absent or null is none; otherwise base64url of the UTF-8 bytes of a user id. */
function readUserHandle(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  const bytes = base64urlDecode(value);
  if (bytes === null || bytes.length === 0) return undefined;
  try {
    return fatalUtf8.decode(bytes);
  } catch {
    return undefined;
  }
}

/** signin/verify's and reverify/verify's body: { credential }, written once. */
async function readAssertionBody(request: Request): Promise<AssertionBody | null> {
  const body = await readJsonObject(request, MAX_PASSKEY_BODY_BYTES);
  if (body === null || !hasExactly(body.record, ["credential"]) || !writtenOnce(body)) return null;
  return readAssertionCredential(body.record.credential);
}

/** An assertion's credential member, as the browser wrote it; null for anything else. */
function readAssertionCredential(value: unknown): AssertionBody | null {
  const credential = readCredential(value, ASSERTION_RESPONSE_MEMBERS, ["clientDataJSON", "authenticatorData", "signature"]);
  if (credential === null) return null;
  const userHandle = readUserHandle(credential.response.userHandle);
  if (userHandle === undefined) return null;
  return {
    credentialId: credential.id,
    clientDataJSON: credential.fields.clientDataJSON as Bytes,
    authenticatorData: credential.fields.authenticatorData as Bytes,
    signature: credential.fields.signature as Bytes,
    userHandle,
  };
}

/**
 * Checks an assertion: the stored key read by the hash of the credential id the browser sent, then verifyAssertion
 * against it. The verified facts for storage, or the cause of the refusal.
 */
async function checkAssertion(run: PasskeyRun, body: AssertionBody, challenge: Bytes): Promise<PasskeyAssertion | CeremonyFailure> {
  const hash = await credentialIdHash(body.credentialId.bytes);
  const key = await run.storage.getPasskeyByCredentialHash(hash);
  if (key === null) return "unknown_credential";
  const verified = await verifyAssertion(
    { clientDataJSON: body.clientDataJSON, authenticatorData: body.authenticatorData, signature: body.signature },
    expectation(run, challenge),
    key,
  );
  if (!verified.ok) return verified.reason;
  return { credentialIdHash: hash, signCount: verified.signCount, backupEligible: verified.backupEligible, backedUp: verified.backedUp, userHandle: body.userHandle };
}

// ---- the routes ----

/**
 * POST {basePath}/passkeys/register/options: the options to add a passkey. The body is not read. The token and
 * checkSession (401), then a recent reverification (403 reverification_required), since adding uses one up; a user who
 * already holds 20 passkeys is the plain refusal passkey_limit. 200 with the creation options (the challenge, rp, the
 * user handle and names, ES256 and RS256, a discoverable credential with user verification required, attestation none,
 * and the user's passkeys in excludeCredentials) and the passkey cookie. Nothing is written and no bucket counted.
 */
async function registerOptions(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  if (!recentlyVerified(run.c, caller, "passkeyRegisterOptions")) return refuse(run.c, "reverification_required");
  const self = await run.storage.getSelf(caller.sessionId);
  if (self?.outcome !== "found" || self.user.id !== caller.userId) return refuse(run.c, "session_ended");
  const passkeys = await run.storage.listPasskeys(caller.userId);
  if (passkeys === null) return refuse(run.c, "session_ended");
  if (passkeys.length >= PASSKEYS_PER_USER) return refuseFor(run, "passkey_limit");
  const displayName = self.user.displayName;
  const login = self.accounts.find((account) => account.login.length > 0)?.login;
  const userName = login ?? (displayName.length > 0 ? displayName : caller.userId);
  return issueOptions(run, "register", caller.sessionId, (challenge) =>
    registrationOptions({
      challenge,
      rpId: run.c.config.passkeys.rpId,
      // The person's handle (ARC-0127): a passkey sign-up's, so every passkey of theirs is one account in a passkey
      // manager, or their id.
      userId: self.user.passkeyUserHandle ?? caller.userId,
      userName,
      displayName: displayName.length > 0 ? displayName : userName,
      exclude: known(passkeys),
    }),
  );
}

/**
 * POST {basePath}/passkeys/register/verify with { name, credential }. In order: the token and checkSession (401); the
 * body (400 invalid_request); the name, which must pass isPasskeyName (the plain refusal passkey_name; none is made up
 * when it is missing); a recent reverification (403); one self_service hit (429); the challenge cookie for register and
 * this session; verifyRegistration; the credential id in the verified authenticator data equal to the browser's id;
 * a credential already registered for anyone (passkey_exists); then addPasskey, which stores it and uses up the
 * reverification, or answers too_many (passkey_limit). 200 { id }. Every answer clears the passkey cookie.
 */
async function registerVerify(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readRegistrationBody(request);
  if (body === null) return ceremonyRefused(run, "malformed_input");
  if (!isPasskeyName(body.name)) return refuseFor(run, "passkey_name");
  const name = body.name;
  if (!recentlyVerified(run.c, caller, "passkeyRegisterVerify")) return refuse(run.c, "reverification_required");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;

  const challenge = await openChallenge(challengeContext(run), run.cookies.read(request.headers.get("cookie")).passkey, "register", caller.sessionId);
  if (challenge === null) return ceremonyRefused(run, "challenge_refused");
  const verified = await verifyRegistration({ clientDataJSON: body.clientDataJSON, attestationObject: body.attestationObject }, expectation(run, challenge));
  if (!verified.ok) return ceremonyRefused(run, verified.reason);
  // The id inside the signed authenticator data must be the one the browser reported (WebAuthn section 7.1).
  if (verified.credentialId !== body.credentialId.text) return ceremonyRefused(run, "credential_mismatch");

  const hash = await credentialIdHash(body.credentialId.bytes);
  if ((await run.storage.getPasskeyByCredentialHash(hash)) !== null) return refuseFor(run, "passkey_exists");
  const added = await run.storage.addPasskey(
    caller.sessionId,
    {
      credentialId: verified.credentialId,
      credentialIdHash: hash,
      publicKey: verified.publicKey,
      algorithm: verified.algorithm,
      signCount: verified.signCount,
      transports: body.transports,
      backupEligible: verified.backupEligible,
      backedUp: verified.backedUp,
      name,
    },
    run.c.config.reverification.maxAgeSeconds,
  );
  switch (added?.outcome) {
    case "added":
      run.c.logger("passkey.added");
      return success({ id: added.id });
    case "too_many":
      return refuseFor(run, "passkey_limit");
    case "refused":
      // The session ended, its reverification lapsed or the credential was stored a moment ago: nothing was written.
      return ceremonyRefused(run, "storage_refused");
    default:
      throw new Error("addPasskey gave an outcome the storage interface does not name");
  }
}

/** The most bytes signin/options reads from its body: {} or { "conditional": true } with room for whitespace. */
const MAX_SIGN_IN_OPTIONS_BODY_BYTES = 256;

/**
 * signin/options' body (ARC-0128, review 17 section 12 point 5 and section 13 point 4): no body, an empty one or {}
 * asks for the options as before; { conditional: true } is autofill's request. Anything else is null: another member, a
 * conditional that is not true, a repeated key, JSON that is not an object, or more than 256 bytes.
 */
async function readSignInOptionsBody(request: Request): Promise<{ readonly conditional: boolean } | null> {
  const stream = request.body;
  if (stream === null) return { conditional: false };
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!(value instanceof Uint8Array)) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    total += value.byteLength;
    if (total > MAX_SIGN_IN_OPTIONS_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  if (total === 0) return { conditional: false };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  let parsed: unknown;
  try {
    text = fatalUtf8.decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !writtenOnce({ text, record: parsed })) return null;
  if (hasExactly(parsed, [])) return { conditional: false };
  return hasExactly(parsed, ["conditional"]) && parsed.conditional === true ? { conditional: true } : null;
}

/**
 * POST {basePath}/passkeys/signin/options: the options to sign in with any discoverable passkey for this rpId. No
 * session; the body is none, {} or { conditional: true }, and any other body is the generic refusal with nothing else
 * read or cleared. 200 with the request options (the challenge, rpId, user verification required, no allowCredentials)
 * and the passkey cookie. Nothing is written and no bucket counted.
 *
 * { conditional: true } is autofill's request (review 17 section 12 point 5): it always gets these ordinary options and
 * leaves a pending sign-in cookie, and its row, alone, so a reload during a second step is not handed the step's options
 * and a second step in another tab is not cancelled.
 *
 * Otherwise, with a pending sign-in cookie that names a live challenge offering a passkey (ARC-0078, ARC-0117), the
 * options are the second step's instead: allowCredentials lists that user's passkeys alone, user verification is
 * required, and the challenge is sealed for the purpose second_factor and bound to the pending challenge's id. Both
 * second-factor buckets are peeked first, so while either is full this answers 429 with Retry-After and "Use a passkey"
 * is no way round the limit (review 16 section 14 point 8). A live challenge that offers no passkey, or is at its
 * set-up step, gives the ordinary options and keeps its cookie. A pending cookie whose row is not live (it does not
 * open, or its row is gone, expired, its user's sign-in refused, or bound to another browser) is cleared beside the
 * ordinary options (review 17 section 4 and section 13 point 4). A read whose outcome the storage interface does not
 * name throws, as the other readers of that operation do, so an adapter fault is never taken for "no pending step".
 */
async function signInOptions(run: PasskeyRun, request: Request): Promise<Response> {
  const body = await readSignInOptionsBody(request);
  if (body === null) return ceremonyRefused(run, "malformed_input");
  let stale = false;
  if (!body.conditional && run.signInKey !== null && run.cookies.read(request.headers.get("cookie")).signin !== null) {
    const opened = await openPending(run.signInKey, run.cookies, run.c.clock, request);
    const found = opened === null ? null : await (run.storage as PasskeyStorage & Pick<Storage, "readSignInChallenge">).readSignInChallenge(opened.challengeId, opened.bindingHash);
    if (opened !== null && found?.outcome === "found") {
      if (found.pending.step === "verify" && found.pending.methods.includes("passkey")) {
        const wait = await peekBuckets(run.storage, secondStepBuckets(run.c.config, found.pending.userId, run.c.addressHash));
        if (wait !== null) return refuse(run.c, "rate_limited", wait);
        const passkeys = await run.storage.listPasskeys(found.pending.userId);
        if (passkeys === null || passkeys.length === 0) return ceremonyRefused(run, "no_passkey");
        return issueOptions(run, "second_factor", opened.challengeId, (challenge) =>
          assertionOptions({ challenge, rpId: run.c.config.passkeys.rpId, allow: known(passkeys) }),
        );
      }
    } else {
      if (opened !== null && found?.outcome !== "mismatch" && found?.outcome !== "expired") throw new Error("readSignInChallenge gave an outcome the storage interface does not name");
      stale = true;
    }
  }
  const answer = await issueOptions(run, "signin", null, (challenge) => assertionOptions({ challenge, rpId: run.c.config.passkeys.rpId, allow: [] }));
  if (stale) answer.headers.append("Set-Cookie", run.cookies.clearSignin());
  return answer;
}

/** What the second step's passkey check needs (ARC-0117). */
export interface SecondStepPasskeyContext {
  readonly config: Context["config"];
  readonly storage: Partial<Pick<Storage, "getPasskeyByCredentialHash">>;
  readonly cookies: AuthCookieJar;
  readonly flowKey: CryptoKey;
  readonly clock: () => number;
  readonly logger: Logger;
}

/**
 * The second step's passkey (ARC-0117, REQ-0183): the browser's credential, checked against the passkey cookie's
 * challenge of purpose second_factor bound to `challengeId`, the stored key found by the credential's hash, and
 * verifyAssertion with user verification required, against publicUrl's origin and the rpId. The verified facts, which
 * storage then checks are the challenge's user's own, or null for any refusal: a response for another purpose or another
 * pending sign-in, a malformed one, an unknown passkey or a failed signature. Logged by the cause's code alone.
 */
export async function secondStepAssertion(ctx: SecondStepPasskeyContext, cookieHeader: string | null, credential: unknown, challengeId: string): Promise<PasskeyAssertion | null> {
  if (!ctx.config.passkeys.enabled || typeof ctx.storage.getPasskeyByCredentialHash !== "function") return null;
  const nowMs: unknown = ctx.clock();
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) throw new TypeError("passkeys: ctx.clock must return milliseconds");
  const challenge = await openChallenge({ key: ctx.flowKey, cookieName: ctx.cookies.names.passkey, nowMs }, ctx.cookies.read(cookieHeader).passkey, "second_factor", challengeId);
  const body = readAssertionCredential(credential);
  if (challenge === null || body === null) {
    ctx.logger(challenge === null ? "passkey.challenge_refused" : "passkey.malformed_input", "invalid_request");
    return null;
  }
  const hash = await credentialIdHash(body.credentialId.bytes);
  const key = await ctx.storage.getPasskeyByCredentialHash(hash);
  if (key === null) {
    ctx.logger("passkey.unknown_credential", "invalid_request");
    return null;
  }
  const verified = await verifyAssertion(
    { clientDataJSON: body.clientDataJSON, authenticatorData: body.authenticatorData, signature: body.signature },
    { challenge, origin: new URL(ctx.config.publicUrl).origin, rpId: ctx.config.passkeys.rpId },
    key,
  );
  if (!verified.ok) {
    ctx.logger(`passkey.${verified.reason}`, "invalid_request");
    return null;
  }
  return { credentialIdHash: hash, signCount: verified.signCount, backupEligible: verified.backupEligible, backedUp: verified.backedUp, userHandle: body.userHandle };
}

/**
 * POST {basePath}/passkeys/signin/verify with { credential }. One passkey_signin hit for the client address first (429).
 * Then the challenge cookie for signin, the body, the stored key read by the hash of the browser's credential id,
 * verifyAssertion, and the signing pipeline, which commits passkeySignIn (the user found by the credential only, the
 * user handle its owner, a banned or deleted user refused, the counter rule) and issues the tokens. 200 { accessToken,
 * expiresAt } with the session, refresh and uat cookies, as POST {basePath}/token answers; the session named in uat on
 * this browser, if any, is ended as at a provider sign-in. Every failure is the generic refusal and leaves whoever is
 * signed in on this browser signed in; 503 signing_failed or unavailable for a server-side failure. Every answer clears
 * the passkey cookie.
 */
async function signInVerify(run: PasskeyRun, request: Request): Promise<Response> {
  const { limit, windowSeconds } = run.c.config.rateLimits.passkey_signin;
  const hit = await run.storage.hitRateLimit(bucketKey("passkey_signin", run.c.addressHash), limit, windowSeconds);
  if (hit?.outcome === "rate_limited") return refuse(run.c, "rate_limited", hit.retryAfterSeconds);
  if (hit?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");

  const cookieHeader = request.headers.get("cookie");
  const challenge = await openChallenge(challengeContext(run), run.cookies.read(cookieHeader).passkey, "signin", null);
  if (challenge === null) return ceremonyRefused(run, "challenge_refused");
  const body = await readAssertionBody(request);
  if (body === null) return ceremonyRefused(run, "malformed_input");
  const assertion = await checkAssertion(run, body, challenge);
  if (typeof assertion === "string") return ceremonyRefused(run, assertion);

  const verified = await run.cookies.verifiedCandidates(cookieHeader, run.pipeline.macKey);
  const result = await issueSession(run.pipeline, {
    kind: "passkey_sign_in",
    assertion,
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced: verified.sessionId === null ? null : { sessionId: verified.sessionId, candidates: verified.candidates },
  });
  switch (result.kind) {
    case "issued":
      run.c.logger("passkey.signed_in");
      return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, result.setCookie);
    case "refused":
      return ceremonyRefused(run, result.reason === "counter_regressed" ? "counter_regressed" : "storage_refused");
    case "transient":
      return result.code === "rate_limited" ? refuse(run.c, "rate_limited", result.retryAfterSeconds) : refuse(run.c, result.code);
    default:
      // A sign-in has no terminal result; anything else sets no cookie.
      return refuse(run.c, "unavailable");
  }
}

/**
 * POST {basePath}/passkeys/reverify/options: the options to confirm with one of the caller's own passkeys. The token and
 * checkSession (401); a caller with no passkey is 400 invalid_request, since an empty list would let the browser offer
 * anyone's. 200 with the request options listing only the caller's passkeys in allowCredentials, user verification
 * required, and the passkey cookie bound to this session. Nothing is written and no bucket counted.
 */
async function reverifyOptions(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const passkeys = await run.storage.listPasskeys(caller.userId);
  if (passkeys === null) return refuse(run.c, "session_ended");
  if (passkeys.length === 0) return ceremonyRefused(run, "no_passkey");
  return issueOptions(run, "reverify", caller.sessionId, (challenge) =>
    assertionOptions({ challenge, rpId: run.c.config.passkeys.rpId, allow: known(passkeys) }),
  );
}

/**
 * POST {basePath}/passkeys/reverify/verify with { credential }. The token and checkSession (401), the body, one
 * self_service hit (429), the challenge cookie for reverify and this session, the stored key by the credential hash,
 * verifyAssertion, then reverifyWithPasskey, which requires the passkey to be the session user's (and a user handle,
 * when present, to be theirs), applies the counter rule and stamps lastVerifiedAt. 200 { done: true, accessToken,
 * expiresAt } with the rotation's cookies, the token carrying the new vat (reverified.ts; 401 invalid_refresh without a
 * refresh cookie of the caller's own session, checked before the challenge); every failure the generic refusal. Every
 * answer clears the passkey cookie.
 */
async function reverifyVerify(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readAssertionBody(request);
  if (body === null) return ceremonyRefused(run, "malformed_input");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const candidates = await callerRefresh(run.c, run, request, caller.sessionId);
  if (candidates instanceof Response) return candidates;

  const challenge = await openChallenge(challengeContext(run), run.cookies.read(request.headers.get("cookie")).passkey, "reverify", caller.sessionId);
  if (challenge === null) return ceremonyRefused(run, "challenge_refused");
  const assertion = await checkAssertion(run, body, challenge);
  if (typeof assertion === "string") return ceremonyRefused(run, assertion);
  const outcome = await run.storage.reverifyWithPasskey(caller.sessionId, assertion);
  switch (outcome?.outcome) {
    case "reverified":
      run.c.logger("passkey.reverified");
      return answerReverified(run.c, run, caller.sessionId, candidates);
    case "counter_regressed":
      return ceremonyRefused(run, "counter_regressed");
    case "refused":
      return ceremonyRefused(run, "storage_refused");
    default:
      throw new Error("reverifyWithPasskey gave an outcome the storage interface does not name");
  }
}

/**
 * GET {basePath}/passkeys: the caller's own passkeys, oldest first. 200 { passkeys: [{ id, name, createdAt, lastUsedAt,
 * synced }] }, lastUsedAt null until first used and synced the stored backedUp flag; never the credential id, the key or
 * the counter. Refusals as GET /me: 401 unauthenticated, 429 rate_limited (self_read per address), 401 session_ended.
 */
async function list(run: PasskeyRun, request: Request): Promise<Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const limited = await countSelfRead(run.c);
  if (limited !== null) return limited;
  const caller = await checkCaller(run.c, claims);
  if (caller === null) return refuse(run.c, "session_ended");
  const passkeys = await run.storage.listPasskeys(caller.userId);
  if (passkeys === null) return refuse(run.c, "session_ended");
  return success({ passkeys: passkeys.map(passkeyView) });
}

/** One passkey as the person sees it: the five fields, built one by one. */
export function passkeyView(entry: PasskeyEntry): { id: string; name: string; createdAt: number; lastUsedAt: number | null; synced: boolean } {
  return {
    id: entry.id,
    name: entry.name,
    createdAt: entry.createdAt,
    lastUsedAt: typeof entry.lastUsedAt === "number" ? entry.lastUsedAt : null,
    synced: entry.backedUp === true,
  };
}

/** rename's and remove's body: exactly `names`, written once, the id a row id (1 to 64 printable ASCII characters). */
async function readIdBody(request: Request, names: readonly string[]): Promise<Record<string, unknown> | null> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, names) || !writtenOnce(body) || !isUserIdText(body.record.id)) return null;
  return body.record;
}

/**
 * POST {basePath}/passkeys/rename with { id, name }. The token and checkSession (401), the body (400 invalid_request),
 * the name (the plain refusal passkey_name), one self_service hit (429), then renamePasskey for the caller's own row.
 * 200 { done: true }; a passkey that does not exist and another user's are the same 404 not_found.
 */
async function rename(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readIdBody(request, ["id", "name"]);
  if (body === null) return refuse(run.c, "invalid_request");
  if (!isPasskeyName(body.name)) return refuseFor(run, "passkey_name");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const outcome = await run.storage.renamePasskey(caller.userId, body.id as string, body.name);
  switch (outcome?.outcome) {
    case "renamed":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    default:
      throw new Error("renamePasskey gave an outcome the storage interface does not name");
  }
}

/**
 * POST {basePath}/passkeys/remove with { id }. The token and checkSession (401), the body (400 invalid_request), a
 * recent reverification (403 reverification_required), one self_service hit (429), then removePasskey with the caller's
 * session, which checks the reverification again and does not use it up. 200 { done: true }; another user's passkey
 * and a missing one are 404 not_found; the user's last way to sign in is 400 invalid_request.
 */
async function remove(run: PasskeyRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readIdBody(request, ["id"]);
  if (body === null) return refuse(run.c, "invalid_request");
  if (!recentlyVerified(run.c, caller, "passkeyRemove")) return refuse(run.c, "reverification_required");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const outcome = await run.storage.removePasskey({ sessionId: caller.sessionId, maxAgeSeconds: run.c.config.reverification.maxAgeSeconds }, body.id as string);
  switch (outcome?.outcome) {
    case "removed":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "last_method":
      return refuse(run.c, "invalid_request");
    case "refused":
      // The session ended or its reverification lapsed since the check above.
      return refuse(run.c, "reverification_required");
    default:
      throw new Error("removePasskey gave an outcome the storage interface does not name");
  }
}

const VERIFY_ROUTES: ReadonlySet<PasskeyRouteName> = new Set(["passkeyRegisterVerify", "passkeySignInVerify", "passkeyReverifyVerify"]);

/**
 * Runs one passkey route. A throw past the context check is 503 unavailable, as for every self-service route; a verify
 * route's answer, that one included, clears the passkey cookie.
 */
export async function handlePasskeys(route: PasskeyRouteName, request: Request, ctx: PasskeyRouteContext): Promise<Response> {
  if (!PASSKEY_ROUTES.includes(route)) throw fault("handlePasskeys", "route", "one of the passkey route names");
  const run = readPasskeyContext(request, ctx, route);
  const response = await guarded(run.c, async () => {
    switch (route) {
      case "passkeyRegisterOptions":
        return registerOptions(run, request);
      case "passkeyRegisterVerify":
        return registerVerify(run, request);
      case "passkeySignInOptions":
        return signInOptions(run, request);
      case "passkeySignInVerify":
        return signInVerify(run, request);
      case "passkeyReverifyOptions":
        return reverifyOptions(run, request);
      case "passkeyReverifyVerify":
        return reverifyVerify(run, request);
      case "passkeyList":
        return list(run, request);
      case "passkeyRename":
        return rename(run, request);
      case "passkeyRemove":
        return remove(run, request);
    }
  });
  return VERIFY_ROUTES.has(route) ? cleared(run, response) : response;
}

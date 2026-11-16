// SPDX-License-Identifier: MIT
// The flow family 'secondFactor' (ARC-0115; review 16 sections 3, 4, 7 and 13 to 15): a user's authenticator and backup
// codes, one row per (userId, kind) in secondFactors. A flow never seals, opens, matches or hashes: the route handler,
// which alone holds the keys derived from EVO_AUTH_SECOND_FACTOR_KEY (and its previous value while it is rotated), gives
// storage sealed texts, the step a code matched and the stored text it matched, and nothing else. Replay and single use
// are decided here, each in one operation: acceptTotpStep refuses a step at or before the last one accepted and writes
// the new one, and consumeBackupCode removes the sealed code it accepts, so two requests carrying one code cannot both
// pass. The text a route sends is one it has just read and matched a code against, so when it is no longer stored
// another write changed the row in between, and the operation answers `changed` with nothing written (review 20 Q2);
// `refused` stays for a replayed step, a missing or unconfirmed factor, a banned or deleted user and a pending secret over
// an hour old. A reseal passed beside a step or a code is written only while the three sealed fields still equal what the
// route read, and is dropped otherwise (Q8).
//
// - readSecondFactor gives the route handler the row, sealed secrets and sealed codes included, to open and match.
// - resealSecondFactor and readSecondFactorPage are the reseal's compare-and-set and page read (ARC-0145).
// - startSecondFactor stores a new sealed secret: unconfirmed when the user has no confirmed authenticator (replacing an
//   earlier unconfirmed one), or as the pending replacement of a confirmed one, which keeps working until the new one is
//   confirmed (section 15 point 1). A session's start needs a recent verification and uses it up.
// - confirmSecondFactor confirms the secret the code matched: the first authenticator, with its backup codes, records
//   second_factor_enabled; a replacement swaps the pending secret in, keeps confirmedAt and the backup codes, and records
//   second_factor_replaced. A secret more than an hour old is refused.
// - acceptTotpStep, consumeBackupCode: the one-time uses above; a used backup code records backup_code_used.
// - regenerateBackupCodes replaces the hashes, using a recent verification up, and records backup_codes_regenerated.
// - removeSecondFactor deletes the row, ends the user's other sessions (all of them for an admin or the command line)
//   with credential_removed and records second_factor_removed, with the admin as actor when there is one. The person's
//   own removal needs a recent verification and keeps it.
// - sweepSecondFactors removes unconfirmed rows an hour old behind the cleanupJobs record `second_factors_sweep`.
//
// The notices (section 13 point 3, section 14 points 13 to 17, section 15): an operation that makes a change the person
// is told of writes, in the same operation and only when `notify` is true (email.sender is set) and the user has an email
// account, an emailChallenges row whose purpose names the notice and its wording, holding no code and no link, and
// schedules the email job with its id, as recordPasswordFailure starts the password_disabled notice. A notice row voids
// no other. A second-factor change calls no webhook slot: the factor is not in the user payload.
//
// Every time is tx.now(). Nothing logs, and no error quotes a value: no secret, sealed secret, hash or id.

import type {
  AcceptTotpStepOutcome,
  ConfirmSecondFactorOutcome,
  ConsumeBackupCodeOutcome,
  RegenerateBackupCodesOutcome,
  RemoveSecondFactorOutcome,
  ResealSecondFactorOutcome,
  SecondFactorPage,
  SecondFactorRemover,
  SecondFactorReseal,
  SecondFactorRow,
  SecondFactorSealedTexts,
  SecondFactorStarter,
  SecondFactorView,
  StartSecondFactorOutcome,
  SweepOutcome,
} from "../operations.js";
import type { EmailChallengePurpose, SecondFactorDoc, SessionDoc, UserDoc } from "../records.js";
import type { SecondFactorPolicy, Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { EMAIL_NOTICE_LIFETIME_MS, EMAIL_PROVIDER, ensureEmailChallengeSweep } from "./email.js";
import { sessionIsLive } from "./match.js";
import { recentlyVerified, requireMaxAge } from "./passkey.js";
import { cancelPendingSignIns, revokeForRemovedCredential } from "./revoke.js";

/** The one kind of second factor a row holds today: an authenticator app's codes. */
export const SECOND_FACTOR_KIND = "totp";
/** How long an unconfirmed authenticator, or a pending replacement, may wait for its confirmation (ARC-0115). */
export const SECOND_FACTOR_PENDING_MS = 3_600_000;
/** The backup codes in a set (ARC-0114): a confirmation and a regeneration each store exactly this many hashes. */
export const BACKUP_CODE_HASH_COUNT = 10;
/** The key of the singleton cleanupJobs record that holds the id of the pending sweep of unconfirmed authenticators. */
export const SECOND_FACTOR_SWEEP_GUARD_KEY = "second_factors_sweep";
/** The most unconfirmed rows one sweep run deletes. */
export const SECOND_FACTOR_SWEEP_BATCH_SIZE = 1000;
/** The most of a user's accounts a flow reads to find its email account: one per provider, far above any real config. */
const USER_ACCOUNTS_LIMIT = 100;

/** A sealed secret: base64url text, as sealSecret writes it (74 characters for a 20-byte secret). */
const SEALED = /^[A-Za-z0-9_-]{16,512}$/;
/**
 * A sealed backup code (ARC-0114, review 20 section 2): seal(key, "evo-auth backup code", base64url(SHA-256(code))), 12
 * bytes of IV, 43 characters and 16 bytes of tag, exactly 95 base64url characters. The one pattern every list of codes
 * taken is checked by (confirm, regenerate, a reseal's next and the set-up proof).
 */
export const SEALED_BACKUP_CODE = /^[A-Za-z0-9_-]{95}$/;
/**
 * The most rows one page read of secondFactors returns (ARC-0145; review 20 section 14 M3): under the 8,192 entries a
 * Convex function may return in one array, so every adapter can give what the shared contract promises.
 */
export const SECOND_FACTOR_PAGE_LIMIT = 8_000;

const REFUSED = Object.freeze({ outcome: "refused" } as const);
const CHANGED = Object.freeze({ outcome: "changed" } as const);
const NOT_LIVE = Object.freeze({ outcome: "not_live" } as const);
const NOT_FOUND = Object.freeze({ outcome: "not_found" } as const);
const REVERIFICATION_REQUIRED = Object.freeze({ outcome: "reverification_required" } as const);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireString(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

function requireSealed(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !SEALED.test(value)) throw fault(caller, name, "a sealed secret in base64url");
  return value;
}

/** A sealed backup code of exactly 95 base64url characters (SEALED_BACKUP_CODE). */
export function requireSealedCode(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !SEALED_BACKUP_CODE.test(value)) throw fault(caller, name, "a sealed backup code in base64url (95 characters)");
  return value;
}

function requireStep(value: unknown, caller: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fault(caller, "step", "a whole number from 0");
  return value;
}

function requireBoolean(value: unknown, caller: string, name: string): boolean {
  if (typeof value !== "boolean") throw fault(caller, name, "true or false");
  return value;
}

/** Exactly BACKUP_CODE_HASH_COUNT distinct sealed codes, copied by index so the list checked is the list stored. */
export function requireSealedCodes(value: unknown, caller: string, name: string): string[] {
  const rule = `a list of ${BACKUP_CODE_HASH_COUNT} distinct sealed backup codes`;
  if (!Array.isArray(value) || value.length !== BACKUP_CODE_HASH_COUNT) throw fault(caller, name, rule);
  const copy: string[] = [];
  for (let i = 0; i < BACKUP_CODE_HASH_COUNT; i += 1) copy.push(requireSealedCode(value[i], caller, name));
  if (new Set(copy).size !== copy.length) throw fault(caller, name, rule);
  return copy;
}

/**
 * A row's three sealed fields, each member read once and the list copied by index. `next` texts are written, so each of
 * their codes must be a sealed code of 95 characters; `expected` texts are only compared, so any sealed text is taken.
 */
function readTexts(value: unknown, caller: string, name: string, written: boolean): SecondFactorSealedTexts {
  if (value === null || typeof value !== "object") throw fault(caller, name, "{ secretSealed, pendingSecretSealed, backupCodeHashes }");
  const source = value as Record<string, unknown>;
  const secretSealed = requireSealed(source.secretSealed, caller, `${name}.secretSealed`);
  const pending = source.pendingSecretSealed;
  const pendingSecretSealed = pending === null ? null : requireSealed(pending, caller, `${name}.pendingSecretSealed`);
  const codes = source.backupCodeHashes;
  if (!Array.isArray(codes) || codes.length > BACKUP_CODE_HASH_COUNT) throw fault(caller, `${name}.backupCodeHashes`, `a list of at most ${BACKUP_CODE_HASH_COUNT} sealed codes`);
  const copy: string[] = [];
  for (let i = 0; i < codes.length; i += 1) {
    copy.push(written ? requireSealedCode(codes[i], caller, `${name}.backupCodeHashes`) : requireSealed(codes[i], caller, `${name}.backupCodeHashes`));
  }
  return { secretSealed, pendingSecretSealed, backupCodeHashes: copy };
}

/**
 * A reseal (review 20 Q8), or null: `expected` and `next` read, with as many codes in `next` as in `expected` and a
 * pending secret in both or in neither, so `next` is `expected` value for value.
 */
function readReseal(value: unknown, caller: string): SecondFactorReseal | null {
  if (value === null) return null;
  if (typeof value !== "object") throw fault(caller, "reseal", "null or { expected, next }");
  const source = value as Record<string, unknown>;
  const expected = readTexts(source.expected, caller, "reseal.expected", false);
  const next = readTexts(source.next, caller, "reseal.next", true);
  if (expected.backupCodeHashes.length !== next.backupCodeHashes.length || (expected.pendingSecretSealed === null) !== (next.pendingSecretSealed === null)) {
    throw fault(caller, "reseal.next", "the expected values, each sealed again");
  }
  return { expected, next };
}

/** The row's three sealed fields as stored. */
function textsOf(row: SecondFactorDoc): SecondFactorSealedTexts {
  return { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed ?? null, backupCodeHashes: row.backupCodeHashes };
}

/** True while the row's three sealed fields still equal `expected`, exactly and in order (the reseal's condition). */
function stillAsRead(row: SecondFactorDoc, expected: SecondFactorSealedTexts): boolean {
  const stored = textsOf(row);
  return (
    stored.secretSealed === expected.secretSealed &&
    stored.pendingSecretSealed === expected.pendingSecretSealed &&
    stored.backupCodeHashes.length === expected.backupCodeHashes.length &&
    stored.backupCodeHashes.every((code, index) => code === expected.backupCodeHashes[index])
  );
}

/** The patch that writes `next` over the three sealed fields. */
function resealPatch(next: SecondFactorSealedTexts): { secretSealed: string; pendingSecretSealed: string | undefined; backupCodeHashes: string[] } {
  return { secretSealed: next.secretSealed, pendingSecretSealed: next.pendingSecretSealed ?? undefined, backupCodeHashes: [...next.backupCodeHashes] };
}

/** The index of the stored entry whose text is `sealedCode`, every entry compared whichever matches; -1 for none. */
function indexOfCode(stored: readonly string[], sealedCode: string): number {
  let found = -1;
  stored.forEach((each, index) => {
    if (sameHash(each, sealedCode) && found < 0) found = index;
  });
  return found;
}

/** True for a user who may sign in: the row exists and is neither banned nor deleted. */
function usable(user: UserDoc | null): user is UserDoc {
  return user !== null && user.bannedAt === undefined && user.deletedAt === undefined;
}

/** Compares two hashes of the same length without stopping at the first difference. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** The live session with that id and its usable user, or null. */
async function liveSession(tx: Transaction, sessionId: string): Promise<{ readonly session: SessionDoc; readonly user: UserDoc } | null> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return null;
  const user = await tx.get("users", session.userId);
  if (!usable(user) || !sessionIsLive(user, session, tx.now())) return null;
  return { session, user };
}

/** The user's authenticator row, confirmed or not, or undefined. */
async function factorOf(tx: Transaction, userId: string): Promise<SecondFactorDoc | undefined> {
  const [row] = await tx.query("secondFactors", "by_userId_kind", { eq: [userId, SECOND_FACTOR_KIND], limit: 1 });
  return row;
}

/**
 * The settings the second step's decision reads (ARC-0117), from the operation's settings; an operation that signs in or
 * confirms identity refuses to run without them, so neither can skip the setting.
 */
export function policyOf(tx: Transaction, caller: string): SecondFactorPolicy {
  const policy = (tx.settings as { readonly secondFactor?: unknown }).secondFactor;
  if (policy === null || typeof policy !== "object") throw fault(caller, "settings.secondFactor", "{ enabled, required, passkeys }");
  const { enabled, required, passkeys } = policy as Record<string, unknown>;
  if (typeof enabled !== "boolean" || typeof required !== "boolean" || typeof passkeys !== "boolean") {
    throw fault(caller, "settings.secondFactor", "{ enabled, required, passkeys } of booleans");
  }
  return { enabled, required, passkeys };
}

/**
 * True when the user confirms identity only by a passkey, an authenticator code or a backup code (ARC-0120): while
 * secondFactor.enabled is on, a user with a confirmed authenticator. An unconfirmed set-up is not one, and a pending
 * replacement does not change the answer. With the setting off a leftover factor restricts nothing and its row is not
 * read (review 16 section 17 point 13): a password alone signs that person in, so a password, a provider or an emailed
 * code confirms them as anyone. The row stays, so the restriction is back when the setting is turned on again. The
 * reverify family reads it in the operation that would stamp.
 */
export async function confirmsOnlyBySecondFactor(tx: Transaction, userId: string, caller: string): Promise<boolean> {
  if (!policyOf(tx, caller).enabled) return false;
  const row = await factorOf(tx, userId);
  return row !== undefined && row.confirmedAt !== undefined;
}

/** True while `since` is no more than SECOND_FACTOR_PENDING_MS before now. */
function stillPending(since: number | undefined, now: number): boolean {
  return typeof since === "number" && now - since >= 0 && now - since <= SECOND_FACTOR_PENDING_MS;
}

/** The second-factor notices, by the purpose of their emailChallenges row. */
type NoticePurpose = Extract<
  EmailChallengePurpose,
  | "second_factor_enabled"
  | "second_factor_removed"
  | "second_factor_removed_by_admin"
  | "backup_code_used"
  | "authenticator_replaced"
  | "backup_codes_regenerated"
>;

/**
 * Starts a second-factor notice inside the operation that made the change (ARC-0094, ARC-0119): when the user has an
 * email account, a row of the notice's purpose for its address, with no code, no link and an empty binding, so no proof
 * matches it, lasting EMAIL_NOTICE_LIFETIME_MS (7 days, review 16 section 16 point 3), and the email job scheduled with
 * its id. Nothing when the user has no email account. It voids no earlier row: each change is told of.
 */
async function startNotice(tx: Transaction, userId: string, purpose: NoticePurpose, codesLeft?: number): Promise<void> {
  const held = await tx.query("accounts", "by_userId", { eq: [userId], limit: USER_ACCOUNTS_LIMIT });
  const account = held.find((each) => each.provider === EMAIL_PROVIDER);
  if (account === undefined) return;
  const challengeId = await tx.insert("emailChallenges", {
    purpose,
    emailLower: account.providerUserId,
    userId,
    attempts: 0,
    binding: "",
    ...(codesLeft === undefined ? {} : { codesLeft }),
    expiresAt: tx.now() + EMAIL_NOTICE_LIFETIME_MS,
  });
  await tx.schedule(0, { operation: "sendEmailChallenge", challengeId });
  await ensureEmailChallengeSweep(tx);
}

/** What every view shows of a user's second factor (ARC-0122): whether one is on, the codes left and, when on, enabledAt. */
export async function secondFactorView(tx: Transaction, userId: string): Promise<SecondFactorView> {
  const row = await factorOf(tx, userId);
  if (row === undefined || row.confirmedAt === undefined) return { authenticator: false, backupCodesRemaining: 0 };
  return { authenticator: true, backupCodesRemaining: row.backupCodeHashes.length, enabledAt: row.confirmedAt };
}

/** The user's authenticator row for the route handler, or null for none or a missing or deleted user. */
export async function readSecondFactor(tx: Transaction, userId: string): Promise<SecondFactorRow | null> {
  const id = requireString(userId, "readSecondFactor", "userId");
  const user = await tx.get("users", id);
  if (user === null || user.deletedAt !== undefined) return null;
  const row = await factorOf(tx, user._id);
  if (row === undefined) return null;
  return {
    secretSealed: row.secretSealed,
    confirmed: row.confirmedAt !== undefined,
    lastUsedStep: row.lastUsedStep,
    backupCodesRemaining: row.backupCodeHashes.length,
    backupCodeHashes: [...row.backupCodeHashes],
    createdAt: row.createdAt,
    ...(row.confirmedAt === undefined ? {} : { confirmedAt: row.confirmedAt }),
    ...(row.pendingSecretSealed === undefined ? {} : { pendingSecretSealed: row.pendingSecretSealed }),
    ...(row.pendingCreatedAt === undefined ? {} : { pendingCreatedAt: row.pendingCreatedAt }),
  };
}

/** The starter, each member read once. */
function readStarter(starter: unknown, caller: string): SecondFactorStarter {
  if (starter === null || typeof starter !== "object") throw fault(caller, "starter", "{ sessionId, maxAgeSeconds } or { userId }");
  const source = starter as Record<string, unknown>;
  if ("sessionId" in source) {
    return { sessionId: requireString(source.sessionId, caller, "starter.sessionId"), maxAgeSeconds: requireMaxAge(source.maxAgeSeconds, caller) };
  }
  return { userId: requireString(source.userId, caller, "starter.userId") };
}

/**
 * Starts an authenticator's set-up, or its replacement (ARC-0115; review 16 section 13 point 6, section 15 point 1), as
 * one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session must be live and its lastVerifiedAt recent (maxAgeSeconds), otherwise `not_live` or
 *    `reverification_required` with nothing written; the verification is used up here, so a second change needs a new
 *    one. A start for a user (set-up during sign-in) needs a usable user and checks no verification, and may not replace
 *    a confirmed authenticator, which needs one: `reverification_required`.
 * 3. With a confirmed authenticator, the new secret becomes the pending replacement, overwriting an earlier one, and the
 *    working secret, its last step, confirmedAt and the backup codes stay as they are: `started`, replacing.
 * 4. Otherwise any earlier unconfirmed row is deleted and the new one inserted, unconfirmed, with no step and no hashes,
 *    and the sweep is started: `started`.
 */
export async function startSecondFactor(tx: Transaction, starter: SecondFactorStarter, secretSealed: string): Promise<StartSecondFactorOutcome> {
  const caller = "startSecondFactor";
  const by = readStarter(starter, caller);
  const sealed = requireSealed(secretSealed, caller, "secretSealed");
  const now = tx.now();
  let userId: string;
  let session: SessionDoc | null = null;
  if ("sessionId" in by) {
    const live = await liveSession(tx, by.sessionId);
    if (live === null) return NOT_LIVE;
    if (!recentlyVerified(live.session.lastVerifiedAt, now, by.maxAgeSeconds)) return REVERIFICATION_REQUIRED;
    userId = live.user._id;
    session = live.session;
  } else {
    const user = await tx.get("users", by.userId);
    if (!usable(user)) return NOT_LIVE;
    userId = user._id;
  }
  const row = await factorOf(tx, userId);
  if (row !== undefined && row.confirmedAt !== undefined && session === null) return REVERIFICATION_REQUIRED;
  if (session !== null) await tx.patch("sessions", session._id, { lastVerifiedAt: undefined });
  if (row !== undefined && row.confirmedAt !== undefined) {
    await tx.patch("secondFactors", row._id, { pendingSecretSealed: sealed, pendingCreatedAt: now });
    return { outcome: "started", replacing: true };
  }
  if (row !== undefined) await tx.delete("secondFactors", row._id);
  await tx.insert("secondFactors", { userId, kind: SECOND_FACTOR_KIND, secretSealed: sealed, lastUsedStep: null, backupCodeHashes: [], createdAt: now });
  await ensureSecondFactorSweep(tx);
  return { outcome: "started", replacing: false };
}

/**
 * Confirms the waiting secret (ARC-0115; review 16 section 14 point 17, section 15 point 1; review 20 Q2, Q9 and section
 * 11 R1), as one operation. `matchedSealed` is the stored text the route matched the code against; `currentSealed` is
 * that secret sealed under the current key (the same text when it was already under it), which is what is stored.
 * 1. Argument checks; a fault is a TypeError naming the argument. `backupCodes` is the ten sealed codes for a first
 *    confirmation and null for a replacement.
 * 2. A missing, banned or deleted user, or no row: `refused`.
 * 3. An unconfirmed row: backup codes must be given (`refused`); its secret must still be `matchedSealed` (`changed`
 *    otherwise: a later start or a reseal replaced it), made no more than an hour ago (`refused`). Then secretSealed is
 *    `currentSealed`, confirmedAt is now, lastUsedStep the step the code matched and the codes stored;
 *    second_factor_enabled is recorded and, with `notify`, its notice started: `enabled`.
 * 4. A confirmed row: no backup codes may be given (`refused`); its pending replacement must still be `matchedSealed`
 *    (`changed` otherwise, a second confirm of one secret included), started no more than an hour ago (`refused`). Then
 *    `currentSealed` becomes the working secret, the pending pair is cleared and lastUsedStep is the step the code
 *    matched; confirmedAt (enabledAt) and the backup codes stay; second_factor_replaced is recorded and, with `notify`,
 *    second_factor_changed's notice for a replaced authenticator started: `replaced`.
 * Nothing is written on `changed` or `refused`.
 */
export async function confirmSecondFactor(
  tx: Transaction,
  userId: string,
  matchedSealed: string,
  currentSealed: string,
  step: number,
  backupCodes: readonly string[] | null,
  notify: boolean,
): Promise<ConfirmSecondFactorOutcome> {
  const caller = "confirmSecondFactor";
  const id = requireString(userId, caller, "userId");
  const matchedText = requireSealed(matchedSealed, caller, "matchedSealed");
  const stored = requireSealed(currentSealed, caller, "currentSealed");
  const matched = requireStep(step, caller);
  const codes = backupCodes === null ? null : requireSealedCodes(backupCodes, caller, "backupCodes");
  const sends = requireBoolean(notify, caller, "notify");
  const user = await tx.get("users", id);
  if (!usable(user)) return REFUSED;
  const row = await factorOf(tx, user._id);
  if (row === undefined) return REFUSED;
  const now = tx.now();
  if (row.confirmedAt === undefined) {
    if (codes === null) return REFUSED;
    if (row.secretSealed !== matchedText) return CHANGED;
    if (!stillPending(row.createdAt, now)) return REFUSED;
    await tx.patch("secondFactors", row._id, { secretSealed: stored, confirmedAt: now, lastUsedStep: matched, backupCodeHashes: codes });
    await recordEvent(tx, { type: "second_factor_enabled", userId: user._id });
    if (sends) await startNotice(tx, user._id, "second_factor_enabled");
    return { outcome: "enabled" };
  }
  if (codes !== null) return REFUSED;
  if (row.pendingSecretSealed !== matchedText) return CHANGED;
  if (!stillPending(row.pendingCreatedAt, now)) return REFUSED;
  await tx.patch("secondFactors", row._id, { secretSealed: stored, lastUsedStep: matched, pendingSecretSealed: undefined, pendingCreatedAt: undefined });
  await cancelPendingSignIns(tx, user._id);
  await recordEvent(tx, { type: "second_factor_replaced", userId: user._id });
  if (sends) await startNotice(tx, user._id, "authenticator_replaced");
  return { outcome: "replaced" };
}

/**
 * Accepts the step an authenticator code matched (ARC-0112, ARC-0115; review 20 Q2, Q8 and section 11 R1), as one
 * operation, so a replayed code and two requests carrying one code are refused:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. No row, or an unconfirmed one: `refused`.
 * 3. The working secret is no longer `matchedSealed`, the text the route matched the code against (a replacement or a
 *    reseal in between): `changed`.
 * 4. `step` at or before lastUsedStep: `refused`.
 * 5. lastUsedStep becomes `step`; in the same write the reseal's `next` replaces the three sealed fields while they all
 *    still equal its `expected`, and is dropped otherwise, the step passing either way: `accepted`.
 * Nothing is written on `changed` or `refused`.
 */
export async function acceptTotpStep(tx: Transaction, userId: string, matchedSealed: string, step: number, reseal: SecondFactorReseal | null): Promise<AcceptTotpStepOutcome> {
  const caller = "acceptTotpStep";
  const id = requireString(userId, caller, "userId");
  const sealed = requireSealed(matchedSealed, caller, "matchedSealed");
  const matched = requireStep(step, caller);
  const again = readReseal(reseal, caller);
  const row = await factorOf(tx, id);
  if (row === undefined || row.confirmedAt === undefined) return REFUSED;
  if (row.secretSealed !== sealed) return CHANGED;
  if (row.lastUsedStep !== null && matched <= row.lastUsedStep) return REFUSED;
  const resealed = again !== null && stillAsRead(row, again.expected) ? resealPatch(again.next) : {};
  await tx.patch("secondFactors", row._id, { ...resealed, lastUsedStep: matched });
  return { outcome: "accepted" };
}

/**
 * Uses up one backup code (ARC-0114, ARC-0115; review 16 section 13 point 21, section 15 point 5; review 20 Q2 and Q8), as
 * one operation, so of two requests with one code exactly one passes:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A missing, banned or deleted user, or no confirmed authenticator: `refused`.
 * 3. `matchedSealedCode`, the stored sealed code the route matched, is no longer in the list (used in another tab, or
 *    resealed): `changed`. Every stored entry is compared, whichever matches.
 * 4. The entry is removed; while the three sealed fields all still equal the reseal's `expected`, its `next` is written
 *    instead, less the same entry, and the reseal is dropped otherwise. backup_code_used is recorded and, with `notify`,
 *    its notice is started carrying the number of codes left now: `used`.
 * Nothing is written on `changed` or `refused`. The same at the second step and when confirming identity.
 */
export async function consumeBackupCode(tx: Transaction, userId: string, matchedSealedCode: string, notify: boolean, reseal: SecondFactorReseal | null): Promise<ConsumeBackupCodeOutcome> {
  const caller = "consumeBackupCode";
  const id = requireString(userId, caller, "userId");
  const given = requireSealed(matchedSealedCode, caller, "matchedSealedCode");
  const sends = requireBoolean(notify, caller, "notify");
  const again = readReseal(reseal, caller);
  const user = await tx.get("users", id);
  if (!usable(user)) return REFUSED;
  const row = await factorOf(tx, user._id);
  if (row === undefined || row.confirmedAt === undefined) return REFUSED;
  const found = indexOfCode(row.backupCodeHashes, given);
  if (found < 0) return CHANGED;
  const resealed = again !== null && stillAsRead(row, again.expected) ? resealPatch(again.next) : null;
  const left = (resealed?.backupCodeHashes ?? row.backupCodeHashes).filter((_, index) => index !== found);
  await tx.patch("secondFactors", row._id, { ...resealed, backupCodeHashes: left });
  await recordEvent(tx, { type: "backup_code_used", userId: user._id });
  if (sends) await startNotice(tx, user._id, "backup_code_used", left.length);
  return { outcome: "used", remaining: left.length };
}

/**
 * Replaces the backup codes (ARC-0114, ARC-0115), as one operation, so of two regenerations sent together on one
 * verification exactly one is made:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session must be live (`not_live`), its user must have a confirmed authenticator (`not_found`) and its
 *    lastVerifiedAt must be recent (`reverification_required`); nothing is written on any of these.
 * 3. The verification is used up, the ten hashes replace the old ones, backup_codes_regenerated is recorded and, with
 *    `notify`, second_factor_changed's notice for new backup codes is started: `regenerated`.
 */
export async function regenerateBackupCodes(
  tx: Transaction,
  sessionId: string,
  hashes: readonly string[],
  maxAgeSeconds: number,
  notify: boolean,
): Promise<RegenerateBackupCodesOutcome> {
  const caller = "regenerateBackupCodes";
  const id = requireString(sessionId, caller, "sessionId");
  const fresh = requireSealedCodes(hashes, caller, "hashes");
  const maxAge = requireMaxAge(maxAgeSeconds, caller);
  const sends = requireBoolean(notify, caller, "notify");
  const live = await liveSession(tx, id);
  if (live === null) return NOT_LIVE;
  const row = await factorOf(tx, live.user._id);
  if (row === undefined || row.confirmedAt === undefined) return NOT_FOUND;
  if (!recentlyVerified(live.session.lastVerifiedAt, tx.now(), maxAge)) return REVERIFICATION_REQUIRED;
  await tx.patch("sessions", live.session._id, { lastVerifiedAt: undefined });
  await tx.patch("secondFactors", row._id, { backupCodeHashes: fresh });
  await recordEvent(tx, { type: "backup_codes_regenerated", userId: live.user._id });
  if (sends) await startNotice(tx, live.user._id, "backup_codes_regenerated");
  return { outcome: "regenerated" };
}

/** The remover, each member read once. */
function readRemover(remover: unknown, caller: string): SecondFactorRemover {
  if (remover === null || typeof remover !== "object") throw fault(caller, "remover", "{ sessionId, maxAgeSeconds } or { userId, actorUserId }");
  const source = remover as Record<string, unknown>;
  if ("sessionId" in source) {
    return { sessionId: requireString(source.sessionId, caller, "remover.sessionId"), maxAgeSeconds: requireMaxAge(source.maxAgeSeconds, caller) };
  }
  const actorUserId = source.actorUserId;
  return {
    userId: requireString(source.userId, caller, "remover.userId"),
    actorUserId: actorUserId === null ? null : requireString(actorUserId, caller, "remover.actorUserId"),
  };
}

/**
 * Removes a user's second factor (ARC-0115, ARC-0119; REQ-0185, REQ-0186), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The person's own removal: the session must be live (`not_live`) and recently verified (`reverification_required`),
 *    and the verification is kept. An admin's or the command line's: the user must exist and not be deleted
 *    (`not_found`). Either way the user must have a confirmed authenticator (`not_found`). Nothing is written on these.
 * 3. The row is deleted, its pending replacement with it; with `notify`, second_factor_removed's notice is started in the
 *    person's own wording or an administrator's; the user's other sessions end with credential_removed, the caller's
 *    spared on their own removal and none on an admin's or the command line's; second_factor_removed is recorded, with
 *    the admin as actorUserId when there is one: `removed`. No webhook: the factor is not in the user payload.
 */
export async function removeSecondFactor(tx: Transaction, remover: SecondFactorRemover, notify: boolean): Promise<RemoveSecondFactorOutcome> {
  const caller = "removeSecondFactor";
  const by = readRemover(remover, caller);
  const sends = requireBoolean(notify, caller, "notify");
  let userId: string;
  let spared: SessionDoc | null = null;
  let actorUserId: string | undefined;
  if ("sessionId" in by) {
    const live = await liveSession(tx, by.sessionId);
    if (live === null) return NOT_LIVE;
    if (!recentlyVerified(live.session.lastVerifiedAt, tx.now(), by.maxAgeSeconds)) return REVERIFICATION_REQUIRED;
    userId = live.user._id;
    spared = live.session;
  } else {
    const user = await tx.get("users", by.userId);
    if (user === null || user.deletedAt !== undefined) return NOT_FOUND;
    userId = user._id;
    actorUserId = by.actorUserId ?? undefined;
  }
  const row = await factorOf(tx, userId);
  if (row === undefined || row.confirmedAt === undefined) return NOT_FOUND;
  await tx.delete("secondFactors", row._id);
  if (sends) await startNotice(tx, userId, spared === null ? "second_factor_removed_by_admin" : "second_factor_removed");
  await revokeForRemovedCredential(tx, userId, spared, actorUserId);
  await recordEvent(tx, { type: "second_factor_removed", userId }, actorUserId);
  return { outcome: "removed" };
}

/**
 * The reseal's compare-and-set (ARC-0115, ARC-0145; review 20 section 2 as section 10 replaces it), as one operation: the
 * user's row of `kind` is read, and while its secretSealed, pendingSecretSealed and backupCodeHashes all still equal
 * `expected`, exactly and in order, `next` is written over them: `resealed`. Otherwise, a missing row included, nothing is
 * written: `changed`, so a reseal never brings back a backup code used in between nor undoes a replacement. Nothing is
 * opened or sealed here, and nothing else on the row changes.
 */
export async function resealSecondFactor(
  tx: Transaction,
  userId: string,
  kind: string,
  expected: SecondFactorSealedTexts,
  next: SecondFactorSealedTexts,
): Promise<ResealSecondFactorOutcome> {
  const caller = "resealSecondFactor";
  const id = requireString(userId, caller, "userId");
  if (kind !== SECOND_FACTOR_KIND) throw fault(caller, "kind", SECOND_FACTOR_KIND);
  const reseal = readReseal({ expected, next }, caller) as SecondFactorReseal;
  const row = await factorOf(tx, id);
  if (row === undefined || !stillAsRead(row, reseal.expected)) return CHANGED;
  await tx.patch("secondFactors", row._id, resealPatch(reseal.next));
  return { outcome: "resealed" };
}

/** The cursor of a page read: the last row's creation time and id, so a cursor row deleted in between costs nothing. */
function pageCursor(row: SecondFactorDoc): string {
  return `${row._creationTime}|${row._id}`;
}

/**
 * The reseal's page read (ARC-0145): at most `limit` secondFactors rows in creation order after the cursor `after` (null
 * for the first page), each with its user, its kind and its three sealed fields, and the cursor of the next page or null
 * after the last. When the cursor's row was deleted in between, the page starts at its creation time, so a row is
 * never skipped (one created at the same moment may be read twice, which a reseal makes no change for). Read only.
 */
export async function readSecondFactorPage(tx: Transaction, after: string | null, limit: number): Promise<SecondFactorPage> {
  const caller = "readSecondFactorPage";
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SECOND_FACTOR_PAGE_LIMIT) throw fault(caller, "limit", `a whole number from 1 to ${SECOND_FACTOR_PAGE_LIMIT}`);
  let range: { limit: number; after?: string; gte?: number } = { limit: limit + 1 };
  if (after !== null) {
    const parts = typeof after === "string" ? /^(\d+(?:\.\d+)?)\|(.+)$/.exec(after) : null;
    if (parts === null) throw fault(caller, "after", "null or the next cursor of an earlier page");
    const cursorRow = await tx.get("secondFactors", parts[2] as string);
    range = cursorRow === null ? { gte: Number(parts[1]), limit: limit + 1 } : { after: cursorRow._id, limit: limit + 1 };
  }
  const found = await tx.query("secondFactors", "by_creationTime", range);
  const rows = found.slice(0, limit);
  const last = rows[rows.length - 1];
  return {
    rows: rows.map((row) => ({ userId: row.userId, kind: row.kind, ...textsOf(row), backupCodeHashes: [...row.backupCodeHashes] })),
    next: found.length > limit && last !== undefined ? pageCursor(last) : null,
  };
}

/**
 * Makes sure one sweep of unconfirmed authenticators is pending (ARC-0036's pattern): when the guard names a job that has
 * not run nothing is written; otherwise a sweep is scheduled for when the row just written turns an hour old.
 */
async function ensureSecondFactorSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SECOND_FACTOR_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(SECOND_FACTOR_PENDING_MS, { operation: "sweepSecondFactors" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: SECOND_FACTOR_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the sweep (ARC-0115): deletes at most SECOND_FACTOR_SWEEP_BATCH_SIZE unconfirmed rows made an hour ago or
 * earlier, found through secondFactors.by_confirmedAt_createdAt with confirmedAt absent, so a confirmed row is never read
 * or touched and a pending replacement stays with its row. After a full batch the next run is scheduled at once (`more`);
 * otherwise, while an unconfirmed row remains, for when the oldest turns an hour old; with none left the guard record is
 * cleared.
 */
export async function sweepSecondFactors(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("secondFactors", "by_confirmedAt_createdAt", {
    eq: [undefined],
    lte: now - SECOND_FACTOR_PENDING_MS,
    limit: SECOND_FACTOR_SWEEP_BATCH_SIZE,
  });
  for (const row of expired) await tx.delete("secondFactors", row._id);
  const full = expired.length === SECOND_FACTOR_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SECOND_FACTOR_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else {
    const [oldest] = await tx.query("secondFactors", "by_confirmedAt_createdAt", { eq: [undefined], limit: 1 });
    if (oldest !== undefined) delayMs = Math.max(0, oldest.createdAt + SECOND_FACTOR_PENDING_MS - now);
  }

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepSecondFactors" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: SECOND_FACTOR_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}

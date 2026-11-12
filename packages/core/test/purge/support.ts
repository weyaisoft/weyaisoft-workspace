// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// Shared support for the session sweep tests (TST-0076): an in-memory adapter on a fake clock with a short session
// lifetime and the minimum retention, sign-ins through completeSignIn, refresh candidates made only by verifyRefresh
// with a MAC key derived here from random bytes, and a transaction whose settings are changed for one operation, the
// way a deployment changes authEvents.retentionSeconds between operations. No key, secret or token is written down.

import { deriveRefreshMacKey, newNonce, newSessionId, nonceHash, randomBytes, refreshToken, verifyRefresh } from "../../src/crypto/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import type { SessionDoc, SignInProfile, StorageSettings, Transaction, VerifiedCandidate } from "../../src/storage/index.js";
import { type MemoryAdapter, createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";

export const SECOND = 1000;
export const DAY = 86_400 * SECOND;
/** session.lifetimeSeconds in these tests: one hour. */
export const LIFETIME_SECONDS = 3_600;
/** authEvents.retentionSeconds in these tests: one day, the setting's minimum. */
export const RETENTION_SECONDS = 86_400;
export const LIFETIME = LIFETIME_SECONDS * SECOND;
export const RETENTION = RETENTION_SECONDS * SECOND;
/** 2026-03-01T00:00:00Z. */
export const START = Date.UTC(2026, 2, 1);

export function makeAdapter(settings: Partial<StorageSettings> = {}): MemoryAdapter {
  return createMemoryAdapter({
    clock: createMemoryClock(START),
    settings: { sessionLifetimeSeconds: LIFETIME_SECONDS, authEventsRetentionSeconds: RETENTION_SECONDS, refreshReuseGraceSeconds: 0, ...settings },
  });
}

let key: Promise<CryptoKey> | undefined;
export function macKey(): Promise<CryptoKey> {
  key ??= deriveRefreshMacKey(randomBytes(32));
  return key;
}

/** A refresh token a browser holds: its generation and nonce. */
export interface Held {
  readonly generation: number;
  readonly nonce: string;
}

/** The candidate for {sessionId}.{generation}.{nonce}, made the only way one can be: by verifyRefresh. */
export async function candidate(sessionId: string, held: Held): Promise<VerifiedCandidate> {
  const mac = await macKey();
  const value = await verifyRefresh(mac, await refreshToken(mac, sessionId, held.generation, held.nonce), sessionId);
  if (value === null) throw new Error("test: verifyRefresh refused a token the test just made");
  return value;
}

export function profile(): SignInProfile {
  return { provider: "github", providerUserId: `purge-${newNonce()}`, login: "purge-user", displayName: "Purge User", avatarUrl: null };
}

/** A signed-in browser: its session, its user, its profile and the tokens it holds. */
export interface Browser {
  readonly sessionId: string;
  readonly userId: string;
  readonly who: SignInProfile;
  /** The token the browser holds now. */
  current: Held;
  /** The token the last rotation replaced, when there was one. */
  previous: Held | null;
}

/** Signs in through completeSignIn; `replaced` names the browser whose session the new sign-in replaces. */
export async function signIn(adapter: MemoryAdapter, who: SignInProfile = profile(), replaced: Browser | null = null): Promise<Browser> {
  const sessionId = newSessionId();
  const nonce = newNonce();
  const replacing = replaced === null ? null : { sessionId: replaced.sessionId, candidates: [await candidate(replaced.sessionId, replaced.current)] };
  const result = await adapter.completeSignIn(who, await accountSubject(who.provider, who.providerUserId), "Purge Browser/1.0", replacing, sessionId, await nonceHash(nonce));
  if (result.outcome !== "signed_in") throw new Error(`test: sign-in gave ${result.outcome}`);
  return { sessionId, userId: result.userId, who, current: { generation: 0, nonce }, previous: null };
}

/** Rotates the browser's token through exchangeRefresh and keeps the new one. */
export async function rotate(adapter: MemoryAdapter, browser: Browser): Promise<string> {
  const nonce = newNonce();
  const result = await adapter.exchangeRefresh(browser.sessionId, [await candidate(browser.sessionId, browser.current)], await nonceHash(nonce));
  if (result.outcome === "rotated") {
    browser.previous = browser.current;
    browser.current = { generation: result.generation, nonce };
  }
  return result.outcome;
}

export function row(adapter: MemoryAdapter, sessionId: string): SessionDoc | undefined {
  return adapter.dump("sessions").find((session) => session.sessionId === sessionId);
}

export function requireRow(adapter: MemoryAdapter, sessionId: string): SessionDoc {
  const found = row(adapter, sessionId);
  if (found === undefined) throw new Error("test: no session row has that id");
  return found;
}

/** The transaction with some settings replaced, as a deployment's next operation sees a changed setting. */
export function withSettings(tx: Transaction, overrides: Partial<StorageSettings>): Transaction {
  return new Proxy(tx, {
    get(target, prop) {
      if (prop === "settings") return { ...target.settings, ...overrides };
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The cleanupJobs records that guard the session sweep. */
export function sessionGuards(adapter: MemoryAdapter) {
  return adapter.dump("cleanupJobs").filter((guard) => guard.key === "sessions_sweep");
}

/** The pending session sweep jobs. */
export function sessionSweepJobs(adapter: MemoryAdapter) {
  return adapter.jobs.list().filter((pending) => pending.job.operation === "sweepSessions");
}

/** Runs every job due by now, earliest first, and returns how many ran. */
export async function runDueJobs(adapter: MemoryAdapter): Promise<number> {
  let ran = 0;
  while ((adapter.jobs.list()[0]?.runAt ?? Number.POSITIVE_INFINITY) <= adapter.clock.now()) {
    await adapter.jobs.runNext();
    ran += 1;
  }
  return ran;
}

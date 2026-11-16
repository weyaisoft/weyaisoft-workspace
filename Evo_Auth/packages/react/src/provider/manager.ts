// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// The token manager of ARC-0017: the browser half of the session. It holds the access token in this object only,
// refreshes it through POST {basePath}/token before it expires, and makes sure two tabs never spend the same refresh
// token at once. Nothing here runs before start(), so the provider can render on a server and hydrate unchanged.
//
// Rules it keeps:
// - The token lives in memory. It is never written to localStorage, sessionStorage, a cookie, the URL, history.state,
//   a global or a log line.
// - One refresh across tabs: inside navigator.locks.request("evo-auth-refresh") a tab first takes any fresher token
//   another tab has broadcast, and only then posts. Without Web Locks each tab keeps one flight of its own and relies
//   on the server's grace window for the previous refresh token.
// - A tab adopts a broadcast token only if its sub and sid equal the tab's own, or the tab is signed out and the
//   session named in uat has changed (REQ-0027). Any other message is ignored.
// - A tab holding a token adopts the token from its own POST {basePath}/token only when the sub is the same; the sid
//   may differ. A different sub is discarded and the tab goes signed out locally, without broadcasting, retrying or
//   changing cookies, and identityChanged becomes true for the life of the provider. From then on the tab never
//   adopts a token for any sub but the one it held, so it never changes user without a page load. A token of the
//   held session with an earlier exp than the held one is not adopted: a route answered a later one meanwhile.
// - Each token gets one deadline on this tab's clock, from its exp moved by the tab's learnt clock offset and capped at
//   one token life from receipt (token.ts). A clock that disagrees with the server's cannot make every token look due,
//   and a broadcast delivered late is not live past its real expiry. Which of two tokens is fresher is decided by exp
//   alone, since both are on the server's clock.
// - A 401 is terminal: signed out, broadcast, never retried. A network error and every other status is transient:
//   retried with backoff only while the current token is still valid (REQ-0090), never sooner than a Retry-After.
// - POST {basePath}/organizations/active rotates the refresh token as POST {basePath}/token does, so it runs inside the
//   same cross-tab lock, and the token it answers is adopted and broadcast like a refreshed one (ARC-0090, REQ-0141).
// - Whenever the tab settles signed out it removes the reverification markers from the address, as it removes the
//   loop-guard marker. A signed-in page's UserProfile or UserButton consumes them; left on a signed-out page they would
//   open the delete confirmation for whoever signs in next in that tab.

import { forgetAddress } from "../email/address.js";
import { REVERIFY_MARKERS, searchWithoutMarker, uatSession } from "./browser.js";
import type { Start } from "./config.js";
import { type HeldToken, type TokenOrganization, decodeAccessToken, readClaims, timeToken } from "./token.js";
import type { AuthUser, GetTokenOptions, PublicConfig, SetActiveOutcome } from "./types.js";

/** The Web Locks name every tab of the origin refreshes under. */
export const LOCK_NAME = "evo-auth-refresh";

/**
 * The BroadcastChannel name. The channel carries the access token itself, which is acceptable because a
 * BroadcastChannel delivers only to documents and workers of the same origin (and storage partition) that are open at
 * that moment, and stores nothing. Any script able to listen on it already runs in the origin and could call getToken()
 * or POST {basePath}/token itself, so the channel gives no one a token they could not already get.
 */
export const CHANNEL_NAME = "evo-auth";

/** A new token, sent after a successful refresh. */
export interface TokenMessage {
  readonly type: "token";
  readonly accessToken: string;
}

/** A session ended, sent after a sign-out or a 401. Only a tab holding that session acts on it. */
export interface SignedOutMessage {
  readonly type: "signed-out";
  readonly sessionId: string;
}

/** The auth state the provider renders from. */
export interface AuthSnapshot {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly userId: string | null;
  readonly sessionId: string | null;
  readonly user: AuthUser | null;
  /** True once a refresh answered with another user's token and the tab discarded it; stays true until a page load. */
  readonly identityChanged: boolean;
  /** The active organisation from the held token's o claim; null when signed out or when none is active. */
  readonly organization: TokenOrganization | null;
  /** The held token's vat claim in seconds; null when signed out or when it carries none. */
  readonly verifiedAt: number | null;
  /**
   * True once this tab's own signOut() has had its 200, or its account deletion has, and is about to navigate to
   * afterSignOutUrl; it stays true until the page unloads. False on every other way into signed out: a broadcast from another tab, a 401, an identity
   * change, a sign-out that failed and "Sign out everywhere", which settles in place.
   */
  readonly signingOut: boolean;
}


// Refresh this long before a token's deadline, and treat a token this close to it as due for refresh.
const WINDOW_MS = 30_000;
// The least time between two refreshes the timer starts. Every token the server can issue lives at least 60 seconds,
// so a timer refresh normally comes at least 30 seconds after the last one and this never delays it. It stops any
// remaining way to a zero-delay loop, such as a token whose life is under 30 seconds: that token is refreshed at most
// once per floor while it stays usable, rather than as fast as the network answers.
const TIMER_FLOOR_MS = 5_000;
// Seconds between transient retries; the last value repeats.
const BACKOFF_SECONDS: readonly number[] = [1, 2, 4, 8, 16, 30];
const MAX_RETRY_AFTER = 86_400;
// setTimeout's largest delay; a longer one would fire at once.
const MAX_DELAY_MS = 2_147_483_647;

// What one attempt ended in: null when nothing more is to be done (success, a token adopted, a terminal refusal, a
// cancelled attempt), or a transient failure with the Retry-After seconds it gave (0 when none).
type Outcome = { readonly retryAfter: number } | null;

type Parsed = { readonly type: "token"; readonly token: HeldToken } | { readonly type: "signed-out"; readonly sessionId: string };

const DONE: SetActiveOutcome = Object.freeze({ ok: true });
const REFUSED: SetActiveOutcome = Object.freeze({ ok: false, error: "refused" });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A channel message of exactly one of the two shapes, with a token that decodes; null for anything else. receivedAt is
 * this tab's clock when the message arrived and offset its current clock offset.
 */
function parseMessage(data: unknown, receivedAt: number, offset: number): Parsed | null {
  if (!isRecord(data) || Object.keys(data).length !== 2) return null;
  if (data.type === "token") {
    const token = decodeAccessToken(data.accessToken, receivedAt, offset);
    return token === null ? null : { type: "token", token };
  }
  if (data.type === "signed-out" && typeof data.sessionId === "string" && data.sessionId !== "") {
    return { type: "signed-out", sessionId: data.sessionId };
  }
  return null;
}

/** Retry-After in whole seconds from 1 to 86,400; 0 for a missing header or any other form, which is ignored. */
function retryAfterSeconds(header: string | null): number {
  if (header === null || !/^[0-9]+$/.test(header)) return 0;
  const seconds = Number(header);
  return seconds >= 1 && seconds <= MAX_RETRY_AFTER ? seconds : 0;
}

/**
 * Reads a body the tab has no use for to its end. A browser counts a fetch whose body nobody reads as still loading,
 * so a refused refresh would otherwise stay open for the page (the relayed 401 on the Convex stack).
 */
function discardBody(response: Response): void {
  void response.arrayBuffer().catch(() => undefined);
}

function clampDelay(ms: number): number {
  return Math.min(Math.max(ms, 0), MAX_DELAY_MS);
}

function webLocks(): LockManager | null {
  if (typeof navigator === "undefined") return null;
  const locks = (navigator as { readonly locks?: LockManager | null }).locks;
  return locks !== undefined && locks !== null && typeof locks.request === "function" ? locks : null;
}

function sameOrganization(a: TokenOrganization | null, b: TokenOrganization | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.slug === b.slug && a.role === b.role;
}

function sameUser(a: AuthUser | null, b: AuthUser | null): boolean {
  if (a === null || b === null) return a === b;
  return a.id === b.id && a.name === b.name && a.picture === b.picture;
}

export class TokenManager {
  readonly config: PublicConfig;
  readonly #initialSnapshot: AuthSnapshot;
  #snapshot: AuthSnapshot;
  readonly #listeners = new Set<() => void>();

  #token: HeldToken | null;
  // The tab's own user and session. Kept when the token expires, so a sibling's refresh of the same session can
  // still be adopted; cleared by a 401 or a sign-out.
  #identity: { readonly sub: string; readonly sid: string } | null;
  #loaded: boolean;
  // The start-up POST is owed: with no initialState, or a signed-out one, when uat names a session at mount.
  #startupPending: boolean;
  // The session uat named when the tab last became signed out: what "the session named in uat has changed" compares
  // the current uat with.
  #signedOutUat: string | null = null;
  #latestBroadcast: HeldToken | null = null;
  // Set when a refresh answered with another user's token: the sub the tab held then. Never cleared, so from then on
  // only a token for that sub can be adopted.
  #lockedSub: string | null = null;
  // The browser clock minus the server clock, in milliseconds: 0 until the tab's own POST {basePath}/token succeeds,
  // then receivedAt - iat * 1000 from each successful one. A broadcast or initialState never sets it: their delay
  // since minting is unknown. A token's deadline is computed once, when it arrives, and never recomputed.
  #offset = 0;
  #identityChanged = false;
  // Set on each path where this tab itself navigates to afterSignOutUrl: signOut(), after its 200 and before the
  // signed-out snapshot is published, and markSigningOut() (UserProfile's account deletion). Never cleared, because
  // each path ends in that navigation (review 19 section 16 R3).
  #signingOut = false;

  #running = false;
  // Bumped whenever refresh work is cancelled (unmount, sign-out, 401, expiry), so a late response changes nothing.
  #epoch = 0;
  // Set while a refresh run is active; its identity tells a finished run from a newer one.
  #run: object | null = null;
  #attempt: Promise<void> | null = null;
  #attemptWaiters: (() => void)[] = [];
  #retryBlockedUntil = 0;
  #lastTimerRefresh = Number.NEGATIVE_INFINITY;
  #refreshTimer: ReturnType<typeof setTimeout> | undefined;
  #expiryTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #sleeps = new Map<ReturnType<typeof setTimeout>, () => void>();
  #channel: BroadcastChannel | null = null;

  #settled!: Promise<void>;
  #resolveSettled!: () => void;
  #settledDone = false;

  constructor(config: PublicConfig, start: Start) {
    this.config = config;
    this.#token = start.kind === "signed-in" ? start.token : null;
    this.#identity = this.#token === null ? null : { sub: this.#token.sub, sid: this.#token.sid };
    this.#loaded = start.kind !== "none";
    this.#startupPending = start.kind !== "signed-in";
    this.#resetSettled();
    if (this.#loaded) this.#settle();
    this.#initialSnapshot = this.#compute();
    this.#snapshot = this.#initialSnapshot;
  }

  // ---- React store -------------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSnapshot = (): AuthSnapshot => this.#snapshot;

  /** The state the server rendered, from initialState alone, so hydration matches. */
  getServerSnapshot = (): AuthSnapshot => this.#initialSnapshot;

  // ---- lifecycle ---------------------------------------------------------------------------------------------------

  /** Mount: strip the marker, listen, then schedule or run the start-up refresh. */
  start = (): void => {
    if (this.#running) return;
    this.#running = true;
    if (!this.#loaded && this.#settledDone) this.#resetSettled();
    this.#removeMarker();
    if (typeof BroadcastChannel === "function") {
      this.#channel = new BroadcastChannel(CHANNEL_NAME);
      this.#channel.addEventListener("message", this.#onMessage);
    }
    document.addEventListener("visibilitychange", this.#onVisibility);

    if (this.#token !== null) {
      this.#schedule();
      return;
    }
    if (!this.#startupPending) {
      this.#removeReverifyMarkers();
      return;
    }
    const session = this.#readUat();
    this.#signedOutUat = session;
    if (session === null) {
      this.#startupPending = false;
      this.#markLoaded();
      this.#removeReverifyMarkers();
      return;
    }
    this.#request(true);
  };

  /** Unmount: every timer, listener and the channel go, and a response arriving later changes nothing. */
  stop = (): void => {
    if (!this.#running) return;
    this.#running = false;
    this.#cancelWork();
    document.removeEventListener("visibilitychange", this.#onVisibility);
    if (this.#channel !== null) {
      this.#channel.removeEventListener("message", this.#onMessage);
      this.#channel.close();
      this.#channel = null;
    }
    this.#settle();
  };

  // ---- public operations -------------------------------------------------------------------------------------------

  /**
   * The current token, or null when signed out. Within 30 seconds of expiry it waits for the refresh attempt in
   * flight; force starts a refresh through the same lock and waits for its attempt. A transient failure resolves with
   * the still-valid current token, never a rejection. Signed out, force refreshes only when uat names a session other
   * than the one it named when the tab became signed out, the rule a broadcast token is adopted by: a sign-in finished
   * on this page without a page load, such as state U1 after sign-up (review 18 section 15 P5). Otherwise it is null
   * with no request.
   */
  getToken = async (options?: GetTokenOptions): Promise<string | null> => {
    if (options !== undefined && !isRecord(options)) throw new TypeError("getToken: options must be an object such as { force: true }");
    const force: unknown = options?.force;
    if (force !== undefined && typeof force !== "boolean") throw new TypeError("getToken: options.force must be true or false");
    if (!this.#loaded) await this.#settled;
    const token = this.#token;
    if (token === null) {
      if (force !== true || !this.#newSessionWhileSignedOut()) return null;
      this.#request(true);
      if (this.#run !== null) await this.#nextAttempt();
      return this.#currentValue();
    }
    if (force === true) {
      this.#request(true);
      if (this.#run !== null) await this.#nextAttempt();
    } else if (token.deadline - Date.now() <= WINDOW_MS) {
      this.#request(false);
      if (this.#attempt !== null) await this.#attempt;
    }
    return this.#currentValue();
  };

  /**
   * POST {basePath}/signout. On 200: forget the address an email sign-in kept, clear the token, broadcast the sign-out
   * and navigate to afterSignOutUrl. On any
   * other outcome the cookies are still set and the next page load would sign the user back in, so the state is kept
   * and the promise rejects for the caller to show an error.
   */
  signOut = async (): Promise<void> => {
    const sessionId = this.#identity?.sid ?? (this.#running ? this.#readUat() : null);
    let response: Response;
    try {
      response = await fetch(`${this.config.basePath}/signout`, { method: "POST", credentials: "same-origin" });
    } catch {
      throw new Error("signOut: the request did not reach the server, so nothing was signed out");
    }
    discardBody(response);
    if (response.status !== 200) throw new Error(`signOut: the server answered ${response.status}, so nothing was signed out`);
    // The address an email sign-in kept for the link's page does not outlive the session on a shared computer.
    forgetAddress();
    if (!this.#running) return;
    // Set before #signOutLocally publishes, so the first snapshot that shows signed out already says this tab is
    // leaving for afterSignOutUrl and a framework's refresh component leaves the navigation alone (ARC-0151).
    this.#signingOut = true;
    this.#signOutLocally(sessionId, true);
    window.location.assign(this.config.afterSignOutUrl);
  };

  /**
   * Sets signingOut and publishes, for a screen of this package that is about to sign this tab out and navigate to
   * afterSignOutUrl itself: UserProfile calls it after a delete's 200 and before the forced refresh that signs the tab
   * out, so the signed-out snapshot already carries the flag (review 19 section 16 R3).
   */
  markSigningOut = (): void => {
    if (this.#signingOut) return;
    this.#signingOut = true;
    this.#publish();
  };

  /**
   * POST {basePath}/organizations/active with { organizationId } (null for none), inside the refresh lock because it
   * rotates the refresh token. On 200 the answered token is adopted and broadcast as a refreshed one is, so every tab of
   * this session follows. A 401 (the access token expired on the way) gets one more attempt with a forced refresh.
   */
  setActiveOrganization = async (organizationId: string | null): Promise<SetActiveOutcome> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.getToken(attempt === 0 ? undefined : { force: true });
      if (token === null || !this.#running) return REFUSED;
      const epoch = this.#epoch;
      const body = (): Promise<SetActiveOutcome | "unauthenticated"> => this.#postActive(token, organizationId, epoch);
      const locks = webLocks();
      let outcome: SetActiveOutcome | "unauthenticated";
      try {
        outcome = locks === null ? await body() : await locks.request(LOCK_NAME, body);
      } catch {
        return REFUSED;
      }
      if (outcome !== "unauthenticated") return outcome;
    }
    return REFUSED;
  };

  async #postActive(bearer: string, organizationId: string | null, epoch: number): Promise<SetActiveOutcome | "unauthenticated"> {
    let response: Response;
    try {
      response = await fetch(`${this.config.basePath}/organizations/active`, {
        method: "POST",
        headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId }),
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      return REFUSED;
    }
    const receivedAt = Date.now();
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    if (epoch !== this.#epoch) return REFUSED;
    const code = isRecord(body) ? body.error : undefined;
    if (response.status === 401 && code === "unauthenticated") return "unauthenticated";
    if (response.status === 404) return Object.freeze({ ok: false, error: "not_found" });
    if (response.status === 429) return Object.freeze({ ok: false, error: "rate_limited" });
    if (response.status !== 200) return REFUSED;
    const claims = readClaims(isRecord(body) ? body.accessToken : undefined);
    const held = this.#token;
    if (claims === null || held === null) return REFUSED;
    this.#offset = receivedAt - claims.iat * 1000;
    const token = timeToken(claims, receivedAt, this.#offset);
    if (token.sub !== held.sub) {
      this.#discardOtherUser(held.sub);
      return REFUSED;
    }
    this.#adopt(token);
    this.#broadcast({ type: "token", accessToken: token.value });
    return DONE;
  }

  /**
   * Adopts the access token a route answered after rotating this session's refresh token (the reverify routes, review
   * 16 section 17 point 7), so the confirmation's vat is held without a second refresh. Only a token for the session
   * this tab holds, and no older than the held one, is taken; it is broadcast as a refreshed one is. False when it is
   * not taken, and the caller then refreshes as before.
   */
  acceptAnswered = (accessToken: unknown): boolean => {
    if (!this.#running) return false;
    const receivedAt = Date.now();
    const claims = readClaims(accessToken);
    const held = this.#token;
    if (claims === null || held === null) return false;
    const offset = receivedAt - claims.iat * 1000;
    const token = timeToken(claims, receivedAt, offset);
    if (token.sub !== held.sub || token.sid !== held.sid || token.exp < held.exp) return false;
    this.#offset = offset;
    this.#adopt(token);
    this.#broadcast({ type: "token", accessToken: token.value });
    return true;
  };

  // ---- refresh -----------------------------------------------------------------------------------------------------

  /** Starts a refresh run unless one is running, the provider is stopped or a Retry-After wait is still open. */
  #request(force: boolean): void {
    if (!this.#running || this.#run !== null || Date.now() < this.#retryBlockedUntil) return;
    // Marked active before the loop starts, so a request made from inside its first attempt joins it.
    const run = {};
    this.#run = run;
    const finish = (): void => {
      if (this.#run === run) {
        this.#run = null;
        // Re-arm from the token now held, so a refresh that came due while the run was active is not lost.
        if (this.#token !== null) this.#schedule();
      }
      this.#flushAttemptWaiters();
    };
    this.#loop(force, this.#epoch).then(finish, finish);
  }

  /** One run: attempts with backoff while the current token is valid, until success, refusal or cancellation. */
  async #loop(force: boolean, epoch: number): Promise<void> {
    const baseExp = this.#token === null ? null : this.#token.exp;
    for (let step = 0; ; step++) {
      const outcome = await this.#attemptOnce(force, baseExp, epoch);
      if (epoch !== this.#epoch) return;
      this.#startupPending = false;
      if (outcome === null) return;
      const token = this.#token;
      // The start-up POST with no token held: one try, then signed out with uat left alone.
      if (token === null) {
        this.#markLoaded();
        this.#removeReverifyMarkers();
        return;
      }
      const now = Date.now();
      const expiresAt = token.deadline;
      if (now >= expiresAt) {
        this.#expire();
        return;
      }
      const delay = Math.max(BACKOFF_SECONDS[Math.min(step, BACKOFF_SECONDS.length - 1)] as number, outcome.retryAfter) * 1000;
      this.#retryBlockedUntil = now + delay;
      // No valid token at the retry time: stop; the expiry timer signs the tab out at the deadline.
      if (now + delay >= expiresAt) return;
      if (!(await this.#sleep(delay)) || epoch !== this.#epoch) return;
    }
  }

  /** One attempt, inside the cross-tab lock when Web Locks exist. */
  async #attemptOnce(force: boolean, baseExp: number | null, epoch: number): Promise<Outcome> {
    const body = async (): Promise<Outcome> => {
      if (epoch !== this.#epoch) return null;
      const latest = this.#latestBroadcast;
      if (latest !== null && this.#mayAdopt(latest)) this.#adopt(latest);
      const token = this.#token;
      // A fresher token arrived while waiting (or the tab signed out): nothing to post.
      if (baseExp === null ? token !== null : token === null || token.exp > baseExp) return null;
      if (!force && token !== null && token.deadline - Date.now() > WINDOW_MS) return null;
      return this.#post(epoch);
    };
    const locks = webLocks();
    const attempt = locks === null ? body() : (async () => locks.request(LOCK_NAME, body))();
    const settled = attempt.then(
      () => undefined,
      () => undefined,
    );
    this.#attempt = settled;
    try {
      return await attempt;
    } catch {
      return { retryAfter: 0 };
    } finally {
      if (this.#attempt === settled) this.#attempt = null;
      this.#flushAttemptWaiters();
    }
  }

  /** POST {basePath}/token with same-origin credentials, no body and no custom header. */
  async #post(epoch: number): Promise<Outcome> {
    const sessionId = this.#identity?.sid ?? this.#readUat();
    let response: Response;
    try {
      response = await fetch(`${this.config.basePath}/token`, { method: "POST", credentials: "same-origin" });
    } catch {
      return { retryAfter: 0 };
    }
    // The token is timed from here: when this tab received the response.
    const receivedAt = Date.now();
    if (epoch !== this.#epoch) {
      discardBody(response);
      return null;
    }
    if (response.status === 401) {
      discardBody(response);
      this.#signOutLocally(sessionId, true);
      return null;
    }
    if (response.status !== 200) {
      discardBody(response);
      return { retryAfter: retryAfterSeconds(response.headers.get("retry-after")) };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { retryAfter: 0 };
    }
    if (epoch !== this.#epoch) return null;
    const claims = readClaims(isRecord(body) ? body.accessToken : undefined);
    if (claims === null) return { retryAfter: 0 };
    // The server minted this token at iat and the tab received it now: the offset, learnt from every successful own
    // POST (also one whose token is then discarded). The token's two deadline terms are then equal.
    this.#offset = receivedAt - claims.iat * 1000;
    const token = timeToken(claims, receivedAt, this.#offset);
    // A tab holding a token keeps its user: the same sub with a new sid is adopted, another sub is discarded. A
    // signed-out tab adopts whatever comes back, unless it already discarded another user's token.
    const held = this.#token;
    const keep = held !== null ? held.sub : this.#lockedSub;
    if (keep !== null && token.sub !== keep) {
      this.#discardOtherUser(keep);
      return null;
    }
    // A route answered a later token for this session while the refresh was out (acceptAnswered): it is kept, so an
    // answer that arrives last but was minted first cannot take back the confirmation the later one carries.
    if (held !== null && token.sid === held.sid && token.exp < held.exp) return null;
    this.#adopt(token);
    this.#broadcast({ type: "token", accessToken: token.value });
    return null;
  }

  /**
   * The adoption rule of REQ-0027, applied to a decoded token from another tab. A token whose deadline has passed is
   * never adopted, so it cannot cancel or delay this tab's own refresh. Fresher means a later exp; on a tie the held
   * token stays.
   */
  #mayAdopt(candidate: HeldToken): boolean {
    if (candidate.deadline <= Date.now()) return false;
    if (this.#lockedSub !== null && candidate.sub !== this.#lockedSub) return false;
    const own = this.#identity;
    if (own !== null && candidate.sub === own.sub && candidate.sid === own.sid) {
      return this.#token === null || candidate.exp > this.#token.exp;
    }
    if (this.#token !== null) return false;
    // Signed out: adopt only when uat now names a session other than the one it named when the tab became signed
    // out, and the token belongs to that session.
    const session = this.#readUat();
    return session !== null && session !== this.#signedOutUat && candidate.sid === session;
  }

  /** Signed out, uat names a session other than the one it named when the tab became signed out; never after a discard. */
  #newSessionWhileSignedOut(): boolean {
    if (this.#lockedSub !== null) return false;
    const session = this.#readUat();
    return session !== null && session !== this.#signedOutUat;
  }

  #adopt(token: HeldToken): void {
    this.#token = token;
    this.#identity = { sub: token.sub, sid: token.sid };
    this.#retryBlockedUntil = 0;
    this.#schedule();
    this.#markLoaded();
  }

  /**
   * A refresh 30 seconds before the deadline (at once inside that window), never sooner than the floor after the last
   * refresh the timer started, and a check at the deadline itself.
   */
  #schedule(): void {
    this.#clearTimers();
    const token = this.#token;
    if (!this.#running || token === null) return;
    const now = Date.now();
    const untilDeadline = token.deadline - now;
    const refreshIn = Math.max(untilDeadline - WINDOW_MS, this.#lastTimerRefresh + TIMER_FLOOR_MS - now);
    this.#expiryTimer = setTimeout(() => {
      this.#expiryTimer = undefined;
      this.#expireIfStale();
    }, clampDelay(untilDeadline));
    // While a run is active its end re-arms the schedule, so a due refresh waits for it.
    if (refreshIn <= 0 && this.#run === null) {
      this.#timerRefresh();
      return;
    }
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = undefined;
      this.#timerRefresh();
    }, clampDelay(refreshIn));
  }

  #timerRefresh(): void {
    this.#lastTimerRefresh = Date.now();
    this.#request(false);
  }

  #expireIfStale(): void {
    const token = this.#token;
    if (token !== null && Date.now() >= token.deadline && this.#attempt === null) this.#expire();
  }

  /** The token expired with no successful refresh: signed out, uat untouched, no broadcast, no further POST. */
  #expire(): void {
    this.#cancelWork();
    this.#token = null;
    this.#signedOutUat = this.#readUat();
    this.#publish();
    this.#removeReverifyMarkers();
  }

  /**
   * The tab's own refresh answered with another user's token: the token is dropped, the tab goes signed out locally
   * and identityChanged becomes true. Nothing is broadcast or retried and no cookie changes. The tab keeps the user
   * and session it had, so a token for them can still be adopted.
   */
  #discardOtherUser(sub: string): void {
    this.#cancelWork();
    this.#token = null;
    this.#lockedSub ??= sub;
    this.#identityChanged = true;
    this.#signedOutUat = this.#readUat();
    this.#publish();
    this.#removeReverifyMarkers();
  }

  /** A 401, a sign-out, or a sign-out broadcast for this tab's session. */
  #signOutLocally(sessionId: string | null, broadcast: boolean): void {
    this.#cancelWork();
    this.#token = null;
    this.#identity = null;
    this.#startupPending = false;
    this.#signedOutUat = this.#readUat();
    this.#markLoaded();
    this.#removeReverifyMarkers();
    if (broadcast && sessionId !== null) this.#broadcast({ type: "signed-out", sessionId });
  }

  #cancelWork(): void {
    this.#epoch++;
    this.#run = null;
    this.#attempt = null;
    this.#retryBlockedUntil = 0;
    this.#clearTimers();
    for (const [timer, wake] of this.#sleeps) {
      clearTimeout(timer);
      wake();
    }
    this.#sleeps.clear();
    this.#flushAttemptWaiters();
  }

  #clearTimers(): void {
    if (this.#refreshTimer !== undefined) clearTimeout(this.#refreshTimer);
    if (this.#expiryTimer !== undefined) clearTimeout(this.#expiryTimer);
    this.#refreshTimer = undefined;
    this.#expiryTimer = undefined;
  }

  /** Resolves true after ms, or false at once when the work is cancelled. */
  #sleep(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#sleeps.delete(timer);
        resolve(true);
      }, ms);
      this.#sleeps.set(timer, () => resolve(false));
    });
  }

  /** Resolves when the attempt in progress ends, or the run's next attempt does, or the run ends. */
  #nextAttempt(): Promise<void> {
    return new Promise((resolve) => this.#attemptWaiters.push(resolve));
  }

  #flushAttemptWaiters(): void {
    const waiters = this.#attemptWaiters;
    this.#attemptWaiters = [];
    for (const wake of waiters) wake();
  }

  // ---- browser events ----------------------------------------------------------------------------------------------

  #onMessage = (event: MessageEvent): void => {
    if (!this.#running) return;
    // A broadcast token is timed as arriving now with the offset learnt so far; its exp term keeps a late delivery
    // from counting as live past the token's real expiry.
    const message = parseMessage(event.data, Date.now(), this.#offset);
    if (message === null) return;
    if (message.type === "token") {
      const latest = this.#latestBroadcast;
      if (latest === null || message.token.exp > latest.exp) this.#latestBroadcast = message.token;
      if (this.#mayAdopt(message.token)) this.#adopt(message.token);
      return;
    }
    // Another tab signed out or was refused: drop the token without a request. No navigation, because that tab's
    // user acted there, navigating would discard work in this one, and any same-origin script can post on the channel.
    if (this.#identity !== null && this.#identity.sid === message.sessionId) this.#signOutLocally(null, false);
  };

  #onVisibility = (): void => {
    const token = this.#token;
    if (!this.#running || token === null || document.visibilityState !== "visible") return;
    // Timers may have been throttled while hidden: refresh now if due, otherwise re-arm them.
    if (token.deadline - Date.now() <= WINDOW_MS) this.#request(false);
    else this.#schedule();
  };

  // ---- helpers -----------------------------------------------------------------------------------------------------

  #broadcast(message: TokenMessage | SignedOutMessage): void {
    try {
      this.#channel?.postMessage(message);
    } catch {
      // A closed channel: other tabs refresh on their own schedule.
    }
  }

  #readUat(): string | null {
    return uatSession(document.cookie, this.config.uatCookieName);
  }

  /** Removes the loop-guard marker from the address bar, keeping the path, other parameters, fragment and state. */
  #removeMarker(): void {
    this.#removeFromAddress([this.config.loopGuardParam]);
  }

  /** The tab has settled signed out: the reverification markers go from the address bar the same way. */
  #removeReverifyMarkers(): void {
    if (this.#running) this.#removeFromAddress(REVERIFY_MARKERS);
  }

  /** One replaceState with no navigation, and none at all when the address carries none of params. */
  #removeFromAddress(params: readonly string[]): void {
    const { pathname, search, hash } = window.location;
    const kept = searchWithoutMarker(search, ...params);
    if (kept !== null) window.history.replaceState(window.history.state, "", `${pathname}${kept}${hash}`);
  }

  #currentValue(): string | null {
    const token = this.#token;
    return token !== null && token.deadline > Date.now() ? token.value : null;
  }

  #resetSettled(): void {
    this.#settledDone = false;
    this.#settled = new Promise<void>((resolve) => {
      this.#resolveSettled = resolve;
    });
  }

  #settle(): void {
    this.#settledDone = true;
    this.#resolveSettled();
  }

  #markLoaded(): void {
    this.#loaded = true;
    this.#publish();
    this.#settle();
  }

  #compute(): AuthSnapshot {
    const token = this.#token;
    if (token !== null) {
      const user: AuthUser = Object.freeze({ id: token.sub, name: token.name, picture: token.picture });
      return Object.freeze({
        isLoaded: true,
        isSignedIn: true,
        userId: token.sub,
        sessionId: token.sid,
        user,
        identityChanged: this.#identityChanged,
        organization: token.organization,
        verifiedAt: token.verifiedAt,
        signingOut: this.#signingOut,
      });
    }
    return Object.freeze({
      isLoaded: this.#loaded,
      isSignedIn: false,
      userId: null,
      sessionId: null,
      user: null,
      identityChanged: this.#identityChanged,
      organization: null,
      verifiedAt: null,
      signingOut: this.#signingOut,
    });
  }

  #publish(): void {
    const next = this.#compute();
    const prev = this.#snapshot;
    if (
      prev.isLoaded === next.isLoaded &&
      prev.isSignedIn === next.isSignedIn &&
      prev.userId === next.userId &&
      prev.sessionId === next.sessionId &&
      prev.identityChanged === next.identityChanged &&
      sameUser(prev.user, next.user) &&
      sameOrganization(prev.organization, next.organization) &&
      prev.verifiedAt === next.verifiedAt &&
      prev.signingOut === next.signingOut
    ) {
      return;
    }
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}

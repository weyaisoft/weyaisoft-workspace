// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0008 REQ-0010 REQ-0042 REQ-0052 REQ-0081 ARC-0032 IMP-0031
// The cookie writer and reader of ARC-0032: the one module that builds every Set-Cookie header and reads every
// auth cookie. Names, basePath and the development cookie mode come only from the validated config, whose
// validator already limits basePath and the prefix to characters that are safe inside a cookie attribute. The passkey
// cookie (ARC-0075) holds one ceremony's sealed challenge under its own name, so it never stands in for the oauth one.

import type { AuthConfig } from "../config/index.js";
import { type VerifiedCandidate, verifyRefresh } from "../crypto/refresh.js";

/** The cookie names, from cookies.prefix and the development cookie mode. */
export interface CookieNames {
  readonly session: string;
  readonly refresh: string;
  readonly uat: string;
  readonly oauth: string;
  /** The passkey ceremony's sealed challenge (ARC-0075). */
  readonly passkey: string;
  /** The email challenge's sealed id, binding and bucket subject (ARC-0095): the browser that asked for a code. */
  readonly email: string;
  /** The pending sign-in's sealed challenge id and binding (ARC-0116): the browser that passed the first factor. */
  readonly signin: string;
}

/** What sign-in, the handshake and POST {basePath}/token write: session, refresh and uat together. */
export interface SignedInCookieValues {
  /** The access token (JWT) for the session cookie. */
  readonly accessToken: string;
  /** The access token's remaining life in whole seconds: the session cookie's Max-Age. */
  readonly accessTokenMaxAge: number;
  /** The refresh token {sid}.{gen}.{nonce}.{mac} for the refresh cookie. */
  readonly refreshToken: string;
  /** The session's remaining life in whole seconds: the refresh and uat cookies' Max-Age. */
  readonly sessionMaxAge: number;
  /** The session id written into uat: exactly 22 base64url characters (REQ-0020). */
  readonly sessionId: string;
  /** When the user signed in, in whole seconds since the epoch, written into uat. */
  readonly signedInSeconds: number;
}

/**
 * The auth cookies of one Cookie header. session, uat, oauth and passkey are null when absent or when their name
 * appears more than once byte for byte; refresh holds every refresh value in header order.
 */
export interface ReadCookies {
  readonly session: string | null;
  readonly uat: string | null;
  readonly oauth: string | null;
  readonly passkey: string | null;
  /** The email cookie (ARC-0095). */
  readonly email: string | null;
  /** The pending sign-in cookie (ARC-0116). */
  readonly signin: string | null;
  readonly refresh: readonly string[];
}

/**
 * The refresh values whose text before the first dot equals the session id in uat, in header order. With uat 0
 * or malformed, sessionId is null and there are none.
 */
export interface RefreshCandidates {
  readonly sessionId: string | null;
  readonly candidates: readonly string[];
}

/**
 * The handler part of the matcher (REQ-0081 H1 to H5). An empty candidates list is the route's nothing-matched
 * outcome: no storage call and no bucket. Otherwise route code passes sessionId and candidates, in order, to the
 * route's storage operation. sessionId is non-null exactly when candidates is non-empty, so route code never holds a
 * session id that came from uat alone.
 */
export interface VerifiedRefresh {
  readonly sessionId: string | null;
  readonly candidates: readonly VerifiedCandidate[];
}

/** The writer and reader bound to one validated config. */
export interface AuthCookieJar {
  readonly names: CookieNames;
  /** Three Set-Cookie headers: session, refresh and uat {signedInSeconds}.{sessionId}. */
  signedIn(values: SignedInCookieValues): readonly string[];
  /** The callback's four Set-Cookie headers: the three of signedIn and the cleared oauth cookie. */
  callback(values: SignedInCookieValues): readonly string[];
  /**
   * Sign-out, matched or not, and terminal failures: clears the session cookie, expires the product's own
   * host-only refresh cookie (Path={basePath}, no Domain) and sets uat to 0 for the configured session lifetime.
   */
  signedOut(): readonly string[];
  /** The oauth cookie holding the sealed sign-in attempt, Max-Age 600. */
  oauth(sealedAttempt: string): string;
  /** The cleared oauth cookie. */
  clearOAuth(): string;
  /** The passkey cookie holding one ceremony's sealed challenge, Max-Age 120 (ARC-0075). */
  passkey(sealedChallenge: string): string;
  /** The cleared passkey cookie. */
  clearPasskey(): string;
  /**
   * The form_post cookie's name (review 15 section 3): {prefix}_formuser, with __Host- outside development cookie mode.
   * It is not one of `names`, which lists the session and sign-in cookies.
   */
  readonly formUserName: string;
  /** The form_post cookie holding a provider's sealed posted user field for one callback, Max-Age 60. */
  formUser(sealed: string): string;
  /** The cleared form_post cookie. */
  clearFormUser(): string;
  /** The form_post cookie's value in a Cookie header: null when absent or when its name appears more than once. */
  readFormUser(header: string | null | undefined): string | null;
  /** Whether a Cookie header names the form_post cookie at all, once or more, so a response can clear it. */
  carriesFormUser(header: string | null | undefined): boolean;
  /** The email cookie holding one challenge's sealed id, binding and bucket subject, Max-Age 600 (ARC-0095). */
  email(sealedChallenge: string): string;
  /** The cleared email cookie. */
  clearEmail(): string;
  /** The pending sign-in cookie holding a challenge's sealed id and binding, Max-Age 600 (ARC-0116). */
  signin(sealedChallenge: string): string;
  /** The cleared pending sign-in cookie. */
  clearSignin(): string;
  /** Reads the auth cookies of a Cookie header (null or absent: no cookies). */
  read(header: string | null | undefined): ReadCookies;
  /** The refresh values carrying the session id in uat, with no storage lookup (REQ-0081 H1, H2). */
  refreshCandidates(header: string | null | undefined): RefreshCandidates;
  /**
   * Verifies each candidate in memory with verifyRefresh and the session id in uat, with no cap, keeping valid
   * ones in header order and dropping exact duplicates at their later positions (REQ-0081 H3). When none verifies,
   * or uat is 0 or malformed, it returns sessionId null with an empty list: sessionId is non-null exactly when
   * candidates is non-empty.
   */
  verifiedCandidates(header: string | null | undefined, macKey: CryptoKey): Promise<VerifiedRefresh>;
}

/** The loop-guard marker: the query parameter the handshake sets on its redirect back, {prefix}_hs=1. */
export interface LoopGuardMarker {
  readonly name: string;
  readonly value: "1";
}

/**
 * The loop-guard marker for a validated config: name {prefix}_hs (evo_hs by default), value "1". The handshake sets
 * it on the redirect it answers with, and getAuth renders a request that carries it signed out.
 */
export function loopGuardMarker(config: Pick<AuthConfig, "cookies">): LoopGuardMarker {
  return Object.freeze({ name: `${config.cookies.prefix}_hs`, value: "1" });
}

/**
 * One row of the cookie table: a cookie this module writes, with what decides its name and attributes. The name is the
 * name prefix (__Host- or __Secure-, none in the development cookie mode), then cookies.prefix, then the suffix. Path is
 * "/" or the config's basePath. The table is the one source of the cookies' names and attributes: the writer below builds
 * every cookie from it, and the release's wire snapshot reads it (review 21, Q18).
 */
export interface CookieRow {
  /** The cookie's key: a member of CookieNames, or formuser for the form_post cookie. */
  readonly key: string;
  /** What follows cookies.prefix in the name. */
  readonly suffix: string;
  /** The name prefix outside the development cookie mode: host is __Host-, secure is __Secure-. */
  readonly namePrefix: "host" | "secure";
  /** The Path attribute: "/" or the config's basePath. */
  readonly path: "/" | "basePath";
  readonly httpOnly: boolean;
  readonly sameSite: "Lax";
}

function cookieRow(key: string, suffix: string, namePrefix: CookieRow["namePrefix"], path: CookieRow["path"], httpOnly: boolean): CookieRow {
  return Object.freeze({ key, suffix, namePrefix, path, httpOnly, sameSite: "Lax" });
}

/** Every cookie this module writes. No row has a Domain: there is no Domain field, so no cookie can carry Domain. */
export const COOKIE_TABLE: readonly CookieRow[] = Object.freeze([
  cookieRow("session", "_session", "host", "/", true),
  cookieRow("refresh", "_refresh", "secure", "basePath", true),
  cookieRow("uat", "_uat", "host", "/", false),
  cookieRow("oauth", "_oauth", "host", "/", true),
  cookieRow("passkey", "_passkey", "host", "/", true),
  cookieRow("formuser", "_formuser", "host", "/", true),
  cookieRow("email", "_email", "host", "/", true),
  cookieRow("signin", "_signin", "host", "/", true),
]);

// The attributes one cookie is written with, from its row of COOKIE_TABLE.
interface CookieSpec {
  readonly name: string;
  readonly path: string;
  readonly httpOnly: boolean;
  readonly sameSite: CookieRow["sameSite"];
}

const OAUTH_MAX_AGE = 600;
/** The passkey cookie's life: the challenge's own, PASSKEY_CHALLENGE_LIFETIME_SECONDS in the passkeys module. */
const PASSKEY_MAX_AGE = 120;
/** The form_post cookie's life: long enough for the 303 from the POST callback to reach the GET one, and no longer. */
export const FORM_USER_MAX_AGE = 60;
/** The email cookie's life: the challenge's own, 10 minutes (review 15 section 1). */
const EMAIL_MAX_AGE = 600;
/** The pending sign-in cookie's life: the challenge's own, 10 minutes (ARC-0116). */
const SIGNIN_MAX_AGE = 600;

// RFC 6265 cookie-octet: visible ASCII except double quote, comma, semicolon and backslash. Anything else in a
// value is refused rather than encoded, so a bug upstream cannot add an attribute.
const COOKIE_VALUE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]+$/;
const SESSION_ID = /^[A-Za-z0-9_-]{22}$/;
// {signedInSeconds}.{sessionId}: a positive decimal time with no sign or leading zero, one dot, and a 22-character id.
const UAT = /^([1-9][0-9]*)\.([A-Za-z0-9_-]{22})$/;
const SIGNED_OUT = "0";

function requireValue(value: unknown, what: string): string {
  if (typeof value !== "string" || !COOKIE_VALUE.test(value)) {
    throw new TypeError(`cookies: ${what} must be a non-empty string of legal cookie-value characters`);
  }
  return value;
}

function requireMaxAge(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`cookies: ${what} must be a whole number of seconds of at least 1`);
  }
  return value;
}

function uatValue(sessionId: unknown, signedInSeconds: unknown): string {
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) {
    throw new TypeError("cookies: sessionId must be 22 base64url characters");
  }
  // At least 1, so the writer never writes a value parseUat refuses.
  if (typeof signedInSeconds !== "number" || !Number.isSafeInteger(signedInSeconds) || signedInSeconds < 1) {
    throw new TypeError("cookies: signedInSeconds must be a whole number of seconds of at least 1");
  }
  return `${signedInSeconds}.${sessionId}`;
}

/**
 * The one reader of a uat value in core (ARC-0032): the session id when the value is exactly
 * {signedInSeconds}.{sessionId}, with signedInSeconds a positive decimal with no sign or leading zero within the safe
 * integers and a session id of 22 base64url characters; null for 0, for an absent value and for anything else, 0.{id}
 * included, so a malformed uat counts as an absent one. Exported from this module, not from the package root.
 */
export function parseUat(value: string | null): string | null {
  if (typeof value !== "string") return null;
  const match = UAT.exec(value);
  if (match === null || !Number.isSafeInteger(Number(match[1]))) return null;
  return match[2] as string;
}

// Trims ASCII space and tab only, nothing else a browser or parser might call whitespace.
function trimSpaceTab(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && (text[start] === " " || text[start] === "\t")) start++;
  while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
  return text.slice(start, end);
}

/** Binds the cookie writer and reader to the validated config's cookies.prefix, devMode and basePath. */
export function createCookies(config: AuthConfig): AuthCookieJar {
  const { prefix } = config.cookies;
  // Only the boolean true selects the development cookie mode; any other value gives production names and Secure.
  const devMode = config.cookies.devMode === true;
  const secure = !devMode;

  // A cookie's spec from its row of COOKIE_TABLE.
  const specOf = (key: string): CookieSpec => {
    const row = COOKIE_TABLE.find((one) => one.key === key);
    if (row === undefined) throw new TypeError(`cookies: the cookie table has no row ${key}`);
    const namePrefix = devMode ? "" : row.namePrefix === "host" ? "__Host-" : "__Secure-";
    return Object.freeze({
      name: `${namePrefix}${prefix}${row.suffix}`,
      path: row.path === "basePath" ? config.basePath : "/",
      httpOnly: row.httpOnly,
      sameSite: row.sameSite,
    });
  };
  const session = specOf("session");
  const refresh = specOf("refresh");
  const uat = specOf("uat");
  const oauthSpec = specOf("oauth");
  const passkeySpec = specOf("passkey");
  const formUserSpec = specOf("formuser");
  const emailSpec = specOf("email");
  const signinSpec = specOf("signin");

  const names: CookieNames = Object.freeze({
    session: session.name,
    refresh: refresh.name,
    uat: uat.name,
    oauth: oauthSpec.name,
    passkey: passkeySpec.name,
    email: emailSpec.name,
    signin: signinSpec.name,
  });

  /** The values a Cookie header gives the form_post cookie, in header order, compared by name as read() compares. */
  function formUserValues(header: string | null | undefined): string[] {
    const found: string[] = [];
    if (typeof header !== "string") return found;
    for (const pair of header.split(";")) {
      const eq = pair.indexOf("=");
      if (eq >= 0 && trimSpaceTab(pair.slice(0, eq)) === formUserSpec.name) found.push(trimSpaceTab(pair.slice(eq + 1)));
    }
    return found;
  }

  // Values reaching here are checked or built by this module; clearing writes an empty value.
  function write(spec: CookieSpec, value: string, maxAge: number): string {
    let header = `${spec.name}=${value}; Max-Age=${maxAge}; Path=${spec.path}`;
    if (secure) header += "; Secure";
    if (spec.httpOnly) header += "; HttpOnly";
    return `${header}; SameSite=${spec.sameSite}`;
  }

  // Clearing repeats the cookie's name, Path and prefix rules with Max-Age=0.
  const clear = (spec: CookieSpec): string => write(spec, "", 0);

  function signedIn(values: SignedInCookieValues): readonly string[] {
    if (values === null || typeof values !== "object") throw new TypeError("cookies: the signed-in values must be an object");
    const accessToken = requireValue(values.accessToken, "accessToken");
    const accessTokenMaxAge = requireMaxAge(values.accessTokenMaxAge, "accessTokenMaxAge");
    const refreshToken = requireValue(values.refreshToken, "refreshToken");
    const sessionMaxAge = requireMaxAge(values.sessionMaxAge, "sessionMaxAge");
    const signedInUat = uatValue(values.sessionId, values.signedInSeconds);
    return Object.freeze([
      write(session, accessToken, accessTokenMaxAge),
      write(refresh, refreshToken, sessionMaxAge),
      write(uat, signedInUat, sessionMaxAge),
    ]);
  }

  function read(header: string | null | undefined): ReadCookies {
    const counts = new Map<string, number>();
    const values = new Map<string, string>();
    const refreshValues: string[] = [];
    if (typeof header === "string") {
      for (const pair of header.split(";")) {
        const eq = pair.indexOf("=");
        if (eq < 0) continue;
        // Names compare byte for byte after trimming ASCII space and tab, so a lookalike such as a name led by
        // U+00A0, U+FEFF or U+2000 matches nothing and does not make the real name count as a duplicate.
        const name = trimSpaceTab(pair.slice(0, eq));
        const value = trimSpaceTab(pair.slice(eq + 1));
        if (name === names.refresh) {
          refreshValues.push(value);
        } else if (name === names.session || name === names.uat || name === names.oauth || name === names.passkey || name === names.email || name === names.signin) {
          counts.set(name, (counts.get(name) ?? 0) + 1);
          values.set(name, value);
        }
      }
    }
    const single = (name: string): string | null => (counts.get(name) === 1 ? (values.get(name) as string) : null);
    return Object.freeze({
      session: single(names.session),
      uat: single(names.uat),
      oauth: single(names.oauth),
      passkey: single(names.passkey),
      email: single(names.email),
      signin: single(names.signin),
      refresh: Object.freeze(refreshValues),
    });
  }

  function refreshCandidates(header: string | null | undefined): RefreshCandidates {
    const cookies = read(header);
    const sessionId = parseUat(cookies.uat);
    if (sessionId === null) return Object.freeze({ sessionId: null, candidates: Object.freeze([]) });
    // A value with no dot has no text before a first dot, so it is set aside with the other sessions' values.
    const candidates = cookies.refresh.filter((value) => {
      const dot = value.indexOf(".");
      return dot >= 0 && value.slice(0, dot) === sessionId;
    });
    return Object.freeze({ sessionId, candidates: Object.freeze(candidates) });
  }

  async function verifiedCandidates(header: string | null | undefined, macKey: CryptoKey): Promise<VerifiedRefresh> {
    const { sessionId, candidates } = refreshCandidates(header);
    if (sessionId === null) return Object.freeze({ sessionId: null, candidates: Object.freeze([]) });
    // A verified token's text is fixed by its sid, generation, nonce and one-spelling MAC, so equal candidates
    // are exactly the identical values; a Set keeps each value's first position.
    const unique = [...new Set(candidates)];
    const results = await Promise.all(unique.map((value) => verifyRefresh(macKey, value, sessionId)));
    const verified = results.filter((candidate): candidate is VerifiedCandidate => candidate !== null);
    if (verified.length === 0) return Object.freeze({ sessionId: null, candidates: Object.freeze([]) });
    return Object.freeze({ sessionId, candidates: Object.freeze(verified) });
  }

  return Object.freeze({
    names,
    signedIn,
    callback: (values: SignedInCookieValues): readonly string[] => Object.freeze([...signedIn(values), clear(oauthSpec)]),
    signedOut: (): readonly string[] =>
      Object.freeze([clear(session), clear(refresh), write(uat, SIGNED_OUT, config.session.lifetimeSeconds)]),
    oauth: (sealedAttempt: string): string => write(oauthSpec, requireValue(sealedAttempt, "the sealed attempt"), OAUTH_MAX_AGE),
    clearOAuth: (): string => clear(oauthSpec),
    passkey: (sealedChallenge: string): string => write(passkeySpec, requireValue(sealedChallenge, "the sealed challenge"), PASSKEY_MAX_AGE),
    clearPasskey: (): string => clear(passkeySpec),
    formUserName: formUserSpec.name,
    formUser: (sealed: string): string => write(formUserSpec, requireValue(sealed, "the sealed posted user"), FORM_USER_MAX_AGE),
    clearFormUser: (): string => clear(formUserSpec),
    readFormUser: (header: string | null | undefined): string | null => {
      const values = formUserValues(header);
      return values.length === 1 ? (values[0] as string) : null;
    },
    carriesFormUser: (header: string | null | undefined): boolean => formUserValues(header).length > 0,
    email: (sealedChallenge: string): string => write(emailSpec, requireValue(sealedChallenge, "the sealed challenge"), EMAIL_MAX_AGE),
    clearEmail: (): string => clear(emailSpec),
    signin: (sealedChallenge: string): string => write(signinSpec, requireValue(sealedChallenge, "the sealed challenge"), SIGNIN_MAX_AGE),
    clearSignin: (): string => clear(signinSpec),
    read,
    refreshCandidates,
    verifiedCandidates,
  });
}

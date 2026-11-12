// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0043 REQ-0072 REQ-0080 REQ-0081 REQ-0090 ARC-0027 IMP-0026
// The handshake endpoint of ARC-0027: GET {basePath}/handshake?redirect=<relative path>. getAuth sends a browser here
// when its access token has expired and uat still names a session; the handshake rotates the refresh token through
// the signing pipeline and answers with a 307 back to the page, with the loop-guard marker set in the redirect's query
// so the page renders signed out rather than coming here again. It is the one GET that rotates a refresh token, so:
// only GET is handshaken, a prefetch is refused before any cookie is read, every response carries the cache headers,
// the redirect stays on the site, and one navigation gets at most one handshake (REQ-0043, REQ-0080, REQ-0090).

import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import { type AuthCookieJar, type VerifiedRefresh, loopGuardMarker } from "../cookies/index.js";
import { AuthError, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import { type IssueResult, type PipelineContext, issueSession } from "../pipeline/index.js";
import { validateRedirect } from "../redirect/index.js";
import { isAuthSecrets } from "../secrets/index.js";

/**
 * What the handshake is given with each request: pieces the auth factory has already built. config, cookies and
 * macKey must be the same objects the pipeline context holds, so the cookies read here and the cookies the pipeline
 * writes come from one configuration. The handshake logs through pipeline.logger.
 */
export interface HandshakeContext {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  /** createCookies(config). */
  readonly cookies: AuthCookieJar;
  /** The refresh MAC key, deriveRefreshMacKey(secrets.masterSecret()). */
  readonly macKey: CryptoKey;
  /** The signing pipeline's context, passed to issueSession unchanged. */
  readonly pipeline: PipelineContext;
}

interface Context {
  readonly config: AuthConfig;
  readonly cookies: AuthCookieJar;
  readonly macKey: CryptoKey;
  readonly pipeline: PipelineContext;
  readonly logger: Logger;
}

/** Whole seconds, 1 to 86,400: the Retry-After values the error module accepts. */
const MAX_RETRY_AFTER_SECONDS = 86_400;

function fault(member: string, rule: string): TypeError {
  return new TypeError(`handshake: ${member} must be ${rule}`);
}

/**
 * Reads each member of ctx once and checks it, the pipeline context included: every member a rotation needs, so a
 * wiring mistake throws at the call rather than turning every handshake into a signed-out redirect. A fault is a bug
 * in the calling code, a TypeError naming the member.
 */
function readContext(ctx: HandshakeContext): Context {
  if (ctx === null || typeof ctx !== "object") throw fault("ctx", "an object");
  const config: unknown = ctx.config;
  const cookies: unknown = ctx.cookies;
  const macKey: unknown = ctx.macKey;
  const pipeline: unknown = ctx.pipeline;

  if (!isValidatedConfig(config)) throw fault("ctx.config", "the object validateConfig returned");
  if (cookies === null || typeof cookies !== "object") throw fault("ctx.cookies", "the jar createCookies returned");
  for (const name of ["verifiedCandidates", "signedOut", "signedIn"]) {
    if (typeof (cookies as Record<string, unknown>)[name] !== "function") throw fault(`ctx.cookies.${name}`, "a function");
  }
  if (!(macKey instanceof CryptoKey) || macKey.algorithm.name !== "HMAC") throw fault("ctx.macKey", "the refresh MAC key");
  if (pipeline === null || typeof pipeline !== "object") throw fault("ctx.pipeline", "the signing pipeline's context");
  const shared = pipeline as Record<string, unknown>;
  if (shared.config !== config) throw fault("ctx.pipeline.config", "the same object as ctx.config");
  if (shared.cookies !== cookies) throw fault("ctx.pipeline.cookies", "the same object as ctx.cookies");
  if (shared.macKey !== macKey) throw fault("ctx.pipeline.macKey", "the same object as ctx.macKey");
  const secrets: unknown = shared.secrets;
  const storage: unknown = shared.storage;
  const logger: unknown = shared.logger;
  const clock: unknown = shared.clock;
  const refreshToken: unknown = shared.refreshToken;
  const signer: unknown = shared.signer;
  if (!isAuthSecrets(secrets)) throw fault("ctx.pipeline.secrets", "the auth-role object from fromEnv");
  if (storage === null || typeof storage !== "object") throw fault("ctx.pipeline.storage", "a storage adapter");
  if (typeof (storage as Record<string, unknown>).exchangeRefresh !== "function") {
    throw fault("ctx.pipeline.storage.exchangeRefresh", "a function");
  }
  if (typeof logger !== "function") throw fault("ctx.pipeline.logger", "a function");
  if (typeof clock !== "function") throw fault("ctx.pipeline.clock", "a function");
  if (refreshToken !== undefined && typeof refreshToken !== "function") throw fault("ctx.pipeline.refreshToken", "a function");
  if (signer !== undefined) {
    if (signer === null || typeof signer !== "object") throw fault("ctx.pipeline.signer", "an access-token signer");
    if (typeof (signer as Record<string, unknown>).signAccessToken !== "function") {
      throw fault("ctx.pipeline.signer.signAccessToken", "a function");
    }
  }
  return {
    config,
    cookies: cookies as AuthCookieJar,
    macKey,
    pipeline: pipeline as PipelineContext,
    logger: logger as Logger,
  };
}

/** A prefetch: a Sec-Purpose or Purpose header whose value contains prefetch, in any case (the test getAuth uses). */
function isPrefetch(headers: Headers): boolean {
  for (const name of ["sec-purpose", "purpose"]) {
    if (headers.get(name)?.toLowerCase().includes("prefetch")) return true;
  }
  return false;
}

/**
 * Handles one request to GET {basePath}/handshake?redirect=. In this order: the method (anything but GET gets 405
 * with Allow: GET), then the prefetch refusal (400 invalid_request), both before any cookie is read; the cache headers
 * are on every response, those two included. Then the redirect, then the cookies, and every other response is a 307
 * to the marked redirect:
 * - issued: the new session, refresh and uat cookies;
 * - terminal (nothing matched, a newer generation, session_ended, refresh_reuse): the signed-out cookies, which clear
 *   the session cookie, expire the product's own host-only refresh cookie and set uat to 0;
 * - transient (rate limited, storage unavailable, signing failed): no cookie, and Retry-After when rate limited.
 * With no candidate whose MAC verifies it makes no storage call and runs no pipeline: the terminal outcome. It reads
 * no Sec-Fetch-Mode, Accept, Accept-Language or User-Agent header and echoes nothing from the request but the
 * validated redirect. A fault in ctx, the pipeline context included, is a TypeError thrown before any response and
 * before any cookie is read. Once ctx is sound nothing escapes as an error: a throw from the cookie reader or from
 * inside the pipeline is the transient outcome, so the loop guard holds on every path.
 */
export async function handshake(request: Request, ctx: HandshakeContext): Promise<Response> {
  if (!(request instanceof Request)) throw new TypeError("handshake: request must be a standard Request");
  const { config, cookies, macKey, pipeline, logger } = readContext(ctx);

  // The cache headers come first, so no response below can leave without them.
  const headers = new Headers({ "Cache-Control": "private, no-store", Vary: "Cookie" });

  const refuse = (error: AuthError): Response => {
    const rendered = renderAuthError(error, { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
    for (const [name, value] of rendered.headers) headers.set(name, value);
    return new Response(rendered.body, { status: rendered.status, headers });
  };

  // Only GET is handshaken: a 307 keeps the method, and the handshake rotates a token (REQ-0043). HEAD included.
  if (request.method !== "GET") return refuse(new AuthError("method_not_allowed", { allow: ["GET"] }));
  // A prefetch never rotates: refused before any cookie is read, with no Set-Cookie and no storage call (REQ-0090).
  if (isPrefetch(request.headers)) return refuse(new AuthError("invalid_request"));

  headers.set("Location", markedRedirect(request.url, config));

  // A throw here comes from a soundly built context: transient, no cookie, and the marked redirect follows.
  const failed = (): IssueResult => {
    logger("handshake.failed", "unavailable");
    return { kind: "transient", code: "unavailable", setCookie: [] };
  };

  let verified: VerifiedRefresh | null;
  try {
    verified = await cookies.verifiedCandidates(request.headers.get("cookie"), macKey);
  } catch {
    verified = null;
  }

  let result: IssueResult | { readonly kind: "none" };
  if (verified === null) {
    result = failed();
  } else if (verified.sessionId === null || verified.candidates.length === 0) {
    // No candidate whose MAC verifies (uat 0 or malformed, no refresh value, or junk only): nothing matched, with no
    // storage call and no bucket counted (REQ-0081 H4).
    result = { kind: "none" };
  } else {
    try {
      result = await issueSession(pipeline, { kind: "rotation", sessionId: verified.sessionId, candidates: verified.candidates });
    } catch {
      // readContext has checked every member a rotation needs, so the only throw left is one the pipeline passes
      // through from inside itself: an error from the key loader that is neither a KeysError nor a SecretsError.
      result = failed();
    }
  }

  switch (result.kind) {
    case "none":
      logger("handshake.nothing_matched", "invalid_refresh");
      for (const line of cookies.signedOut()) headers.append("Set-Cookie", line);
      break;
    case "issued":
    case "terminal":
      for (const line of result.setCookie) headers.append("Set-Cookie", line);
      break;
    case "transient":
      if (result.code === "rate_limited") setRetryAfter(headers, result.retryAfterSeconds, logger);
      break;
    default:
      // A rotation has no other result; anything else sets no cookie, like a transient failure.
      logger("handshake.failed", "unavailable");
  }
  return new Response(null, { status: 307, headers });
}

/** Sets Retry-After when the value is whole seconds from 1 to 86,400; otherwise logs and leaves it out. */
function setRetryAfter(headers: Headers, seconds: unknown, logger: Logger): void {
  if (typeof seconds === "number" && Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_RETRY_AFTER_SECONDS) {
    headers.set("Retry-After", String(seconds));
  } else {
    logger("handshake.failed", "rate_limited");
  }
}

/**
 * The Location of every 307: the redirect query parameter when validateRedirect keeps it as a relative path (the
 * rule getAuth applies before it sends a browser here), else afterSignInUrl, with the marker set through the URL API
 * so it lands in the query even when the target carries a fragment, replacing any earlier marker parameter. The
 * result is always a path on this site with its query and fragment, never a host.
 */
function markedRedirect(requestUrl: string, config: AuthConfig): string {
  const marker = loopGuardMarker(config);
  const site = new URL(config.publicUrl).origin;

  /** The target with the marker set, as a path relative to the site; null when it is not on this site. */
  function mark(target: string): string | null {
    const url = new URL(target, site);
    if (url.origin !== site) return null;
    url.searchParams.set(marker.name, marker.value);
    const location = url.pathname + url.search + url.hash;
    // Dot segments can collapse an accepted path such as /.//host into //host, which a browser reads as another
    // host; such a target is refused.
    return location.startsWith("//") ? null : location;
  }

  // Exactly one redirect parameter; none, or more than one, falls back.
  const given = new URL(requestUrl).searchParams.getAll("redirect");
  const checked = given.length === 1 ? validateRedirect(given[0], { config, relativeOnly: true }) : null;
  const fromRequest = checked === null || checked.fellBack ? null : mark(checked.target);
  // afterSignInUrl may be an absolute URL on an allowed origin: on this site it is used as a path; on another origin,
  // or if it cannot be marked, the site's root is the target.
  return fromRequest ?? mark(config.afterSignInUrl) ?? (mark("/") as string);
}

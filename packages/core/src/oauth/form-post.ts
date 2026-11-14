// SPDX-License-Identifier: MIT
// POST {basePath}/{provider}/callback (review 15 section 3): the callback of a provider that asks its service for
// response_mode=form_post (usesFormPost), which only Apple's preset does. The service's page makes the browser POST
// the code and state here, cross-site, so the Lax oauth cookie is not sent and nothing could be checked against it.
// This route therefore decides nothing: it answers with a 303 to the GET callback carrying the posted code, state and
// error in the query, and the browser's top-level GET carries the oauth cookie, so the GET callback checks the state,
// the PKCE verifier, the nonce and everything else exactly as for any other provider.
//
// The service's user field (Apple sends the name there once, on the first sign-in) cannot travel in that query, so it
// is sealed under the oauth-flow key, bound to this cookie's name, the provider and the posted state, into a host-only
// cookie that lives 60 seconds, set on the 303. The GET callback opens it only after the state has passed, uses it only
// when its provider and state are that attempt's, and clears it on every answer.
//
// A cross-site POST here is harmless: it reads no cookie and touches no storage, and what it causes is a top-level GET
// of the callback with the query the attacker chose, which any link can already cause; that GET is refused unless the
// state matches the browser's own sealed attempt. A planted user field is used only by the attempt whose state it
// names, and it is display text. The handler skips its Origin check for this route alone, since the service's page is
// on another origin.
//
// No log line carries a code, a state or a field; nothing here reads a header other than Content-Type and Cookie.

import { timingSafeEqual } from "../crypto/digest.js";
import { open, seal } from "../crypto/seal.js";
import { FORM_USER_MAX_AGE } from "../cookies/index.js";
import type { FlowAttempt } from "./flow-cookie.js";
import { type OAuthRouteContext, type RouteContext, callbackUrl, readRouteContext, redirect, requireRequest } from "./start.js";

/** The largest form body the POST callback reads, in bytes; a larger one is read as an empty form. */
export const MAX_FORM_POST_BYTES = 16_384;
/** The longest user field kept, in characters; a longer one is dropped, not refused. */
export const MAX_POSTED_USER_LENGTH = 2048;

const FORM_TYPE = "application/x-www-form-urlencoded";
/** The parameters the 303 carries to the GET callback, each only when posted exactly once. */
const HANDED_OVER = ["code", "state", "error"] as const;
const CLEAR_EXP = /^(?:0|[1-9][0-9]{0,14})$/;

/** The form body, read as a stream and abandoned past MAX_FORM_POST_BYTES; an empty form for anything else. */
async function readForm(request: Request): Promise<URLSearchParams> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  const stream = request.body;
  if (type !== FORM_TYPE || stream === null) return new URLSearchParams();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FORM_POST_BYTES) {
      await reader.cancel().catch(() => undefined);
      return new URLSearchParams();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new URLSearchParams(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return new URLSearchParams();
  }
}

/** One value of a form field: the only one, non-empty, or undefined when it is absent, empty or repeated. */
function single(form: URLSearchParams, name: string): string | undefined {
  const values = form.getAll(name);
  return values.length === 1 && values[0] !== "" ? values[0] : undefined;
}

const nowSeconds = (route: RouteContext): number => Math.floor(route.clock() / 1000);

/**
 * The POST callback: a 303 to the GET callback with the posted code, state and error, and, when the form also carried
 * a user field and a state, the sealed form_post cookie. Every response carries Cache-Control: no-store.
 */
export async function formPostCallback(request: Request, ctx: OAuthRouteContext): Promise<Response> {
  const route = readRouteContext(ctx, "formPostCallback", []);
  requireRequest(request, "formPostCallback");
  const form = await readForm(request);
  const target = new URL(callbackUrl(route.config, route.provider));
  for (const name of HANDED_OVER) {
    const value = single(form, name);
    if (value !== undefined) target.searchParams.set(name, value);
  }
  const state = single(form, "state");
  const user = single(form, "user");
  const setCookie: string[] = [];
  if (state !== undefined && user !== undefined && user.length <= MAX_POSTED_USER_LENGTH) {
    const exp = nowSeconds(route) + FORM_USER_MAX_AGE;
    const payload = JSON.stringify({ provider: route.provider.id, state, user, exp });
    setCookie.push(route.cookies.formUser(`${exp}.${await seal(route.flowKey, route.cookies.formUserName, payload)}`));
  }
  return redirect(303, target.href, setCookie);
}

/**
 * The posted user field for an attempt whose state already passed: the text, when the request carries exactly one
 * form_post cookie that opens under its own name, has not expired, and names this attempt's provider and state; null
 * otherwise. Never throws for anything the request holds.
 */
export async function postedUserFor(route: RouteContext, request: Request, attempt: FlowAttempt): Promise<string | null> {
  const value = route.cookies.readFormUser(request.headers.get("cookie"));
  if (value === null) return null;
  const dot = value.indexOf(".");
  if (dot < 0 || !CLEAR_EXP.test(value.slice(0, dot))) return null;
  const clearExp = Number(value.slice(0, dot));
  if (nowSeconds(route) >= clearExp) return null;
  const text = await open(route.flowKey, route.cookies.formUserName, value.slice(dot + 1));
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object") return null;
  const { provider, state, user, exp } = parsed as Record<string, unknown>;
  if (exp !== clearExp || provider !== attempt.provider || provider !== route.provider.id) return null;
  if (typeof state !== "string" || typeof user !== "string" || !(await timingSafeEqual(state, attempt.state))) return null;
  return user;
}

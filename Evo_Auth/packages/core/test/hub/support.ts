// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0108 REQ-0111 REQ-0112 REQ-0113 TST-0100 TST-0101 TST-0103
// Shared support for the hub's route tests: a hub world (the handler tests' world with hub mode on, an appId that is not
// an origin and two allowed clients), an authorize request built from its parameters, a token request, the hub's
// session made through its own sign-in, and a fetch that answers the hub's published URLs from the world's handler,
// so an app-side evoHub() provider can talk to the hub in this process. Every response of a hub path is checked here
// for frame-ancestors 'none' and for the absence of any CORS header.

import { expect, vi } from "vitest";
import { codeChallengeS256, newCodeVerifier, newNonce, newState } from "../../src/crypto/index.js";
import { refusedPage } from "../../src/hub/page.js";
import { type Browser, ORIGIN, type World, type WorldOptions, authorize, createWorld, request } from "../handler/support.js";

export const CLIENT = "https://notes.example.net";
export const REDIRECT = `${CLIENT}/auth/evo/callback`;
export const OTHER_CLIENT = "https://tasks.example.net";
export const OTHER_REDIRECT = `${OTHER_CLIENT}/auth/evo/callback`;
export const HUB_APP_ID = "evo-hub";
export const AUTHORIZE = "/oidc/authorize";
export const TOKEN = "/oidc/token";
export const DISCOVERY = "/.well-known/openid-configuration";

/** The handler tests' world in hub mode: appId evo-hub, the two clients above and loopback allowed. */
export function hubWorld(options: WorldOptions = {}): Promise<World> {
  return createWorld({
    ...options,
    config: { appId: HUB_APP_ID, hub: { enabled: true, allowedClients: [REDIRECT, OTHER_REDIRECT, "http://localhost/auth/evo/callback"] }, ...options.config },
  });
}

/** One authorize attempt as an app makes it: its state, nonce and PKCE verifier, and the parameters it sends. */
export interface Attempt {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly params: Record<string, string>;
}

export async function newAttempt(overrides: Record<string, string | null> = {}): Promise<Attempt> {
  const state = newState();
  const nonce = newNonce();
  const verifier = newCodeVerifier();
  const params: Record<string, string> = {
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: REDIRECT,
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: await codeChallengeS256(verifier),
    code_challenge_method: "S256",
  };
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) delete params[name];
    else params[name] = value;
  }
  return { state, nonce, verifier, params };
}

export function authorizePath(attempt: Attempt, extra = ""): string {
  return `${AUTHORIZE}?${new URLSearchParams(attempt.params).toString()}${extra}`;
}

/** The whole policy the hub's two pages are sent with: their stylesheet's hash and frame-ancestors 'none' last. */
const PAGE_POLICY = /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]{43}='; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/;

/**
 * The rules every response on a hub path follows (ARC-0051): frame-ancestors 'none', either as the bare directive or as
 * the last directive of the hub pages' whole policy; no-referrer; no CORS header.
 */
export function expectHubHeaders(response: Response): void {
  const policy = response.headers.get("content-security-policy") ?? "";
  expect(policy === "frame-ancestors 'none'" || PAGE_POLICY.test(policy), policy).toBe(true);
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  for (const name of response.headers.keys()) expect(name.startsWith("access-control-"), name).toBe(false);
}

/** Sends a request on a hub path through the browser and checks the hub's headers on the answer. */
export async function sendHub(browser: Browser, url: string, options: Parameters<Browser["send"]>[1] = {}): Promise<Response> {
  const response = await browser.send(url, options);
  expectHubHeaders(response);
  return response;
}

/** The Location of a redirect, as a URL resolved against the hub's origin. */
export function locationOf(response: Response): URL {
  const location = response.headers.get("location");
  if (location === null) throw new Error("test: the response has no Location");
  return new URL(location, ORIGIN);
}

/** The refusal shown on the hub: a 303 to the hub's signInUrl with this error, never to the client. */
export function expectShownOnHub(world: World, response: Response, error: string): void {
  expect(response.status).toBe(303);
  const location = locationOf(response);
  expect(location.origin).toBe(new URL(world.config.publicUrl).origin);
  expect(location.pathname).toBe(world.config.signInUrl);
  expect([...location.searchParams]).toEqual([["error", error]]);
}

/**
 * The refused-site page (ARC-0055): a 400 HTML document with no-store, exactly the hub's refused page, whatever the
 * request held; never a redirect.
 */
export async function expectRefusedPage(world: World, response: Response): Promise<string> {
  expect(response.status).toBe(400);
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(response.headers.get("location")).toBeNull();
  const body = await response.text();
  expect(body).toBe(await refusedPage(world.config.publicUrl));
  return body;
}

/** The refusal sent to the client: a 303 to the redirect_uri with error=invalid_request and the state, when given. */
export function expectSentToClient(response: Response, redirectUri: string, state: string | undefined): void {
  expect(response.status).toBe(303);
  const location = locationOf(response);
  expect(location.origin + location.pathname).toBe(redirectUri);
  expect([...location.searchParams]).toEqual(state === undefined ? [["error", "invalid_request"]] : [["error", "invalid_request"], ["state", state]]);
}

/** The token route's refusal caused by the code (review 14 section 17.3): 400 with {"error":"invalid_grant"}, exactly. */
export async function expectInvalidGrant(response: Response): Promise<void> {
  expect(response.status).toBe(400);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.clone().text()).toBe(JSON.stringify({ error: "invalid_grant" }));
}

/** Follows a redirect on the hub with the browser: a relative Location resolves against the hub's origin. */
export function follow(browser: Browser, response: Response): Promise<Response> {
  return browser.send(locationOf(response).href);
}

/**
 * Runs the hub's sign-in from an authorize answer that sent the browser to it: start, the fake GitHub, the callback;
 * returns the callback's answer, a 303 back to the authorize request when the sign-in succeeded.
 */
export async function signInFrom(browser: Browser, toStart: Response): Promise<Response> {
  expect(toStart.status).toBe(302);
  const started = await follow(browser, toStart);
  expect(started.status).toBe(302);
  const back = await authorize(started.headers.get("location") as string);
  return browser.send(back);
}

/** Authorizes with a hub session already in the browser and returns the code the 303 to redirect_uri carries. */
export async function codeFor(browser: Browser, attempt: Attempt): Promise<string> {
  const response = await sendHub(browser, authorizePath(attempt));
  expect(response.status).toBe(303);
  const location = locationOf(response);
  expect(location.origin + location.pathname).toBe(attempt.params["redirect_uri"]);
  expect(location.searchParams.get("state")).toBe(attempt.state);
  const code = location.searchParams.get("code");
  if (code === null) throw new Error("test: the authorize answer carries no code");
  return code;
}

/** The token request an app's server sends: a form body, no Origin unless one is given, no cookie. */
export function tokenRequest(world: World, form: Record<string, string>, options: { readonly origin?: string | null } = {}): Request {
  return request(world, TOKEN, {
    method: "POST",
    origin: options.origin ?? null,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
}

/** The form of a good exchange for a code and an attempt, with any member replaced. */
export function goodForm(code: string, attempt: Attempt, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    grant_type: "authorization_code",
    code,
    redirect_uri: attempt.params["redirect_uri"] as string,
    client_id: attempt.params["client_id"] as string,
    code_verifier: attempt.verifier,
    ...overrides,
  };
}

/** Sends a token request through the handler and checks the hub's headers on the answer. */
export async function exchange(world: World, form: Record<string, string>, options: { readonly origin?: string | null } = {}): Promise<Response> {
  const response = await world.handle(tokenRequest(world, form, options));
  expectHubHeaders(response);
  return response;
}

/**
 * Answers fetches of the hub's own URLs (under its publicUrl) from the world's handler, from no Origin and the world's
 * address, as an app's server reaches the hub; the loopback fake GitHub is reached as before, and every other URL is
 * refused. Undone by vi.unstubAllGlobals.
 */
export function routeFetchToHub(world: World): void {
  const original = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const forwarded = new Request(input, init);
    // The fake GitHub on the loopback address is reached as before.
    if (forwarded.url.startsWith("http://127.0.0.1:")) return original(input, init);
    if (!forwarded.url.startsWith(`${world.config.publicUrl}/`)) throw new Error("test: only the hub answers here");
    const headers = new Headers(forwarded.headers);
    headers.delete("origin");
    for (const [name, value] of Object.entries(world.proxyHeaders)) headers.set(name, value);
    const body = forwarded.method === "GET" ? undefined : await forwarded.text();
    return world.handle(new Request(forwarded.url, { method: forwarded.method, headers, ...(body === undefined ? {} : { body }) }));
  });
}

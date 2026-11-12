// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0059 ARC-0009 IMP-0011
// The GitHub provider (ARC-0009, REQ-0013): the authorization code flow with PKCE S256 and no scope, so only the
// public profile is read. It holds the client secret and the access token for the length of one call. It keeps no
// state between calls, logs nothing, and imports no storage, log or cookie module. Every failure the provider or the
// network can cause, a timeout included, is returned as the one oauth_failed error, which carries no code, verifier,
// secret, token or response text. Requests refuse redirects, so the secret and the token are never sent on to another
// address.

import { AuthError } from "../errors/index.js";
import type {
  AuthorizationUrlInput,
  ExchangeCodeInput,
  ExchangeCodeResult,
  FetchProfileResult,
  OAuth2Provider,
  ProviderProfile,
  ProviderTokens,
} from "./types.js";

const DEFAULT_LOGIN_BASE = "https://github.com";
const DEFAULT_API_BASE = "https://api.github.com";
const AUTHORIZE_PATH = "/login/oauth/authorize";
const TOKEN_PATH = "/login/oauth/access_token";
const USER_PATH = "/user";
/** GitHub's API refuses a request without a User-Agent. A fixed product name, with no version. */
const USER_AGENT = "evo-auth";
/** The longest a provider request may take, the body read included, so a provider that hangs cannot hold a callback open. */
const REQUEST_TIMEOUT_MS = 10_000;
const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** The two origins a provider talks to. Only the testing entry takes them from a caller; both are required there. */
export interface GithubOrigins {
  /** Serves /login/oauth/*. */
  readonly loginBase: string;
  /** Serves /user. */
  readonly apiBase: string;
}

/**
 * An endpoint base is an absolute URL with no path beyond "/", no query, fragment or user name, and either https or
 * http on a loopback host, so a typing mistake cannot send the client secret over plain HTTP to another machine.
 * Returns the origin; throws a TypeError that names the option and never its value.
 */
function endpointBase(caller: string, option: keyof GithubOrigins, text: unknown): string {
  const refuse = (): never => {
    throw new TypeError(
      `${caller}(): ${option} must be an absolute https URL, or http on a loopback host, with no path, query, fragment or user name`,
    );
  };
  if (typeof text !== "string" || text.includes("?") || text.includes("#")) return refuse();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refuse();
  }
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]" || LOOPBACK_V4.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return refuse();
  if (url.pathname !== "/" || url.username !== "" || url.password !== "") return refuse();
  return url.origin;
}

/** A caller bug, not a provider failure: the argument is missing or is not non-empty text. */
function requireText(name: string, value: unknown): string {
  if (typeof value !== "string" || value === "") throw new TypeError(`${name} must be non-empty text`);
  return value;
}

function requireObject(name: string, value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object") throw new TypeError(`${name} must be an object`);
  return value as Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The text of a member when it is non-empty text; anything else (GitHub sends null for a missing name) is absent. */
function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

const refuse = (): { readonly ok: false; readonly error: AuthError } => ({ ok: false, error: new AuthError("oauth_failed") });

/**
 * One request that must answer HTTP 200 with a JSON object. Returns that object, or undefined for anything else:
 * another status, a body that is not JSON or not an object, a redirect, a network error or the timeout.
 */
async function requestJsonObject(url: string, init: RequestInit): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (response.status !== 200) {
      await response.body?.cancel();
      return undefined;
    }
    const body: unknown = JSON.parse(await response.text());
    return isRecord(body) ? body : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds a GitHub provider against the given origins. Both are required and checked here, for the caller named in the
 * error. Shared by github() and the testing entry's githubForTesting() so the two cannot drift.
 */
export function githubAt(caller: string, origins: unknown): OAuth2Provider {
  const given = requireObject(`${caller}(): options`, origins);
  return buildGithub(endpointBase(caller, "loginBase", given["loginBase"]), endpointBase(caller, "apiBase", given["apiBase"]));
}

/** Builds the provider for GitHub itself. It takes no argument: its two origins are fixed, so a config cannot point sign-in elsewhere. */
export function github(): OAuth2Provider {
  return buildGithub(DEFAULT_LOGIN_BASE, DEFAULT_API_BASE);
}

/** Each call returns a new plain object whose only members are the six of the interface. */
function buildGithub(loginBase: string, apiBase: string): OAuth2Provider {

  const authorizationUrl = (input: AuthorizationUrlInput): string => {
    const args = requireObject("authorizationUrl: input", input);
    const url = new URL(AUTHORIZE_PATH, loginBase);
    url.searchParams.set("client_id", requireText("authorizationUrl: clientId", args["clientId"]));
    url.searchParams.set("redirect_uri", requireText("authorizationUrl: redirectUri", args["redirectUri"]));
    url.searchParams.set("state", requireText("authorizationUrl: state", args["state"]));
    url.searchParams.set("code_challenge", requireText("authorizationUrl: codeChallenge", args["codeChallenge"]));
    url.searchParams.set("code_challenge_method", "S256");
    // GitHub's way of asking again is its account chooser (REQ-0013). Core always passes true or false; a caller that
    // leaves it out asks for a plain sign-in.
    const reauthenticate = args["reauthenticate"];
    if (reauthenticate !== undefined && typeof reauthenticate !== "boolean") {
      throw new TypeError("authorizationUrl: reauthenticate must be true or false");
    }
    if (reauthenticate === true) url.searchParams.set("prompt", "select_account");
    return url.href;
  };

  const exchangeCode = async (input: ExchangeCodeInput): Promise<ExchangeCodeResult> => {
    const args = requireObject("exchangeCode: input", input);
    const credentials = requireObject("exchangeCode: credentials", args["credentials"]);
    const clientId = requireText("exchangeCode: credentials.clientId", credentials["clientId"]);
    const clientSecret = requireText("exchangeCode: credentials.clientSecret", credentials["clientSecret"]);
    const redirectUri = requireText("exchangeCode: redirectUri", args["redirectUri"]);
    const codeVerifier = requireText("exchangeCode: codeVerifier", args["codeVerifier"]);
    // The code comes from the callback's query string, which anyone can send: a missing or empty one is a refused
    // sign-in, not a caller bug, and no request is made for it.
    const code = args["code"];
    if (typeof code !== "string" || code === "") return refuse();
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });
    const body = await requestJsonObject(new URL(TOKEN_PATH, loginBase).href, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT },
      body: form,
    });
    if (body === undefined || Object.prototype.hasOwnProperty.call(body, "error")) return refuse();
    const accessToken = optionalText(body["access_token"]);
    const tokenType = body["token_type"];
    if (accessToken === undefined || typeof tokenType !== "string" || tokenType.toLowerCase() !== "bearer") return refuse();
    return { ok: true, tokens: Object.freeze({ accessToken }) };
  };

  const fetchProfile = async (tokens: ProviderTokens): Promise<FetchProfileResult> => {
    const accessToken = requireText("fetchProfile: tokens.accessToken", requireObject("fetchProfile: tokens", tokens)["accessToken"]);
    const body = await requestJsonObject(new URL(USER_PATH, apiBase).href, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.github+json", "User-Agent": USER_AGENT },
    });
    if (body === undefined) return refuse();
    const id = body["id"];
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return refuse();
    const login = optionalText(body["login"]);
    const name = optionalText(body["name"]);
    const avatarUrl = optionalText(body["avatar_url"]);
    const profile: ProviderProfile = {
      providerUserId: String(id),
      ...(login === undefined ? {} : { login }),
      ...(name === undefined ? {} : { name }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
    };
    return { ok: true, profile: Object.freeze(profile) };
  };

  return Object.freeze({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl, exchangeCode, fetchProfile });
}

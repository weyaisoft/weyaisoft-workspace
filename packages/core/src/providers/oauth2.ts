// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0094 ARC-0009 ARC-0040 ARC-0043 IMP-0058
// oauth2() (ARC-0040, REQ-0092): a provider for any service that speaks the OAuth 2 authorization code flow with PKCE
// S256 and has a user-info endpoint, made from configuration. Its three endpoints are explicit and nothing is fetched
// when it is made. Its options are checked at the call: each fault is a TypeError naming the option and never its
// value. The client secret reaches it only through exchangeCode's credentials and goes only to the token endpoint, by
// the one method tokenAuth names. The endpoints are treated as hostile: every request follows the shared rule of
// request.ts (no redirect followed, one 10-second timeout, only a 200 JSON object used), and every failure is the one
// oauth_failed, carrying nothing an endpoint said. It sends no reauthentication parameter, so a reverification through
// it proves control of the provider session only. It logs nothing and keeps no state between calls.

import { PROVIDER_ID_PATTERN } from "../config/definition.js";
import {
  USER_AGENT,
  bearerAccessToken,
  checkEndpoint,
  isRecord,
  oauthFailed,
  optionalText,
  readReauthenticate,
  requestJsonObject,
  requireObject,
  requireText,
} from "./request.js";
import type {
  AuthorizationUrlInput,
  ExchangeCodeInput,
  ExchangeCodeResult,
  FetchProfileResult,
  OAuth2Provider,
  ProviderProfile,
  ProviderTokens,
} from "./types.js";

/** Where each profile field is read from in the user-info answer: a claim path, identifiers joined by dots. */
export interface OAuth2ProfileMapping {
  /** Required. The claim must be text of 1 to 255 characters, used as it is, or a safe integer, written as decimal text. */
  readonly providerUserId: string;
  readonly login?: string;
  readonly name?: string;
  readonly avatarUrl?: string;
}

/** How the client authenticates at the token endpoint: HTTP Basic (the default), or client_id and client_secret in the body. */
export type OAuth2TokenAuth = "client_secret_basic" | "client_secret_post";

export interface OAuth2Options {
  /** A lower-case letter, then 1 to 31 lower-case letters or digits. Names the callback path and the credential variables. */
  readonly id: string;
  /** The text on the sign-in button. */
  readonly label: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly userinfoEndpoint: string;
  /** Sent space-joined as scope; left out when empty, which is the default. */
  readonly scopes?: readonly string[];
  readonly tokenAuth?: OAuth2TokenAuth;
  readonly profile: OAuth2ProfileMapping;
}

const OPTIONS = ["id", "label", "authorizationEndpoint", "tokenEndpoint", "userinfoEndpoint", "scopes", "tokenAuth", "profile"] as const;
const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "userinfoEndpoint"] as const;
const PROFILE_FIELDS = ["providerUserId", "login", "name", "avatarUrl"] as const;
const TOKEN_AUTH: readonly string[] = ["client_secret_basic", "client_secret_post"];
/** RFC 6749 section 3.3: a scope token is one or more of %x21, %x23-5B and %x5D-7E, so it holds no space. */
const SCOPE_TOKEN = /^[\x21\x23-\x5b\x5d-\x7e]+$/;
const CLAIM_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
/** An option key is named in an error only when it looks like one; anything else is described, not printed. */
const NAMEABLE_KEY = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const MAX_PROVIDER_USER_ID_LENGTH = 255;

const fault = (option: string, rule: string): TypeError => new TypeError(`oauth2(): ${option} ${rule}`);

/** A plain object's own data members, read once; throws for anything else. */
function readPlain(option: string, value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) throw fault(option, "must be an object");
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw fault(option, "must be a plain object");
  const record = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw fault(option, NAMEABLE_KEY.test(key) ? `has ${key}, which is not an option` : "has a member that is not an option");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !("value" in descriptor)) throw fault(`${option}.${key}`, "must be a data property");
    record[key] = descriptor.value;
  }
  return record;
}

function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

function endpointOption(option: string, value: unknown): string {
  if (!checkEndpoint(value).ok) {
    throw fault(option, "must be an absolute https URL, or http on a loopback host, with no user name, password, query or fragment");
  }
  return value as string;
}

function scopesOption(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw fault("scopes", "must be a list of scope names");
  const scopes: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const scope: unknown = Object.prototype.hasOwnProperty.call(value, i) ? value[i] : undefined;
    if (typeof scope !== "string" || !SCOPE_TOKEN.test(scope)) {
      throw fault(`scopes[${i}]`, "must be a scope name: one or more printable characters with no space, quote or backslash");
    }
    scopes.push(scope);
  }
  return scopes;
}

function claimPath(option: string, value: unknown): readonly string[] {
  if (typeof value !== "string" || !CLAIM_PATH.test(value)) {
    throw fault(option, "must be a claim path: identifiers (a letter or _, then letters, digits or _) joined by dots");
  }
  return value.split(".");
}

/** The value at a claim path, read through own members only; undefined when any step is missing or not an object. */
function readClaim(body: Record<string, unknown>, path: readonly string[]): unknown {
  let node: unknown = body;
  for (const segment of path) {
    if (!isRecord(node) || !Object.prototype.hasOwnProperty.call(node, segment)) return undefined;
    node = node[segment];
  }
  return node;
}

/** providerUserId as core stores it: text of 1 to 255 characters as it is, a safe integer as decimal text, else undefined. */
function providerUserIdOf(value: unknown): string | undefined {
  if (typeof value === "string") return value !== "" && value.length <= MAX_PROVIDER_USER_ID_LENGTH ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

/** application/x-www-form-urlencoded, which RFC 6749 section 2.3.1 applies to the client id and secret before Basic. */
const formEncode = (value: string): string => new URLSearchParams([["", value]]).toString().slice(1);

/** Builds a provider from configuration. Throws a TypeError naming the first bad option, never its value. */
export function oauth2(options: OAuth2Options): OAuth2Provider {
  const given = readPlain("options", options, OPTIONS);
  const id = given["id"];
  if (typeof id !== "string" || !PROVIDER_ID_PATTERN.test(id)) {
    throw fault("id", "must be a lower-case letter followed by 1 to 31 lower-case letters or digits");
  }
  const label = given["label"];
  if (typeof label !== "string" || label === "" || hasControl(label)) throw fault("label", "must be non-empty text with no control character");
  const [authorizationEndpoint, tokenEndpoint, userinfoEndpoint] = ENDPOINTS.map((name) => endpointOption(name, given[name])) as [
    string,
    string,
    string,
  ];
  const scopes = scopesOption(given["scopes"]);
  const tokenAuth = given["tokenAuth"] ?? "client_secret_basic";
  if (typeof tokenAuth !== "string" || !TOKEN_AUTH.includes(tokenAuth)) throw fault("tokenAuth", "must be client_secret_basic or client_secret_post");
  const mapping = readPlain("profile", given["profile"], PROFILE_FIELDS);
  if (mapping["providerUserId"] === undefined) throw fault("profile.providerUserId", "is required");
  const paths: Partial<Record<(typeof PROFILE_FIELDS)[number], readonly string[]>> = {};
  for (const field of PROFILE_FIELDS) {
    if (mapping[field] !== undefined) paths[field] = claimPath(`profile.${field}`, mapping[field]);
  }
  const userIdPath = paths.providerUserId as readonly string[];
  const scope = scopes.join(" ");
  const basic = tokenAuth === "client_secret_basic";

  const authorizationUrl = (input: AuthorizationUrlInput): string => {
    const args = requireObject("authorizationUrl: input", input);
    const url = new URL(authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", requireText("authorizationUrl: clientId", args["clientId"]));
    url.searchParams.set("redirect_uri", requireText("authorizationUrl: redirectUri", args["redirectUri"]));
    if (scope !== "") url.searchParams.set("scope", scope);
    url.searchParams.set("state", requireText("authorizationUrl: state", args["state"]));
    url.searchParams.set("code_challenge", requireText("authorizationUrl: codeChallenge", args["codeChallenge"]));
    url.searchParams.set("code_challenge_method", "S256");
    // Plain OAuth 2 has no standard way to ask the user to sign in again, so nothing is sent (ARC-0040).
    readReauthenticate(args["reauthenticate"]);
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
    if (typeof code !== "string" || code === "") return oauthFailed();
    const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier });
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    };
    // The secret goes by exactly one method: the Authorization header, or the body, never both.
    if (basic) {
      headers["Authorization"] = `Basic ${btoa(`${formEncode(clientId)}:${formEncode(clientSecret)}`)}`;
    } else {
      form.set("client_id", clientId);
      form.set("client_secret", clientSecret);
    }
    const accessToken = bearerAccessToken(await requestJsonObject(tokenEndpoint, { method: "POST", headers, body: form }));
    if (accessToken === undefined) return oauthFailed();
    return { ok: true, tokens: Object.freeze({ accessToken }) };
  };

  const fetchProfile = async (tokens: ProviderTokens): Promise<FetchProfileResult> => {
    const accessToken = requireText("fetchProfile: tokens.accessToken", requireObject("fetchProfile: tokens", tokens)["accessToken"]);
    const body = await requestJsonObject(userinfoEndpoint, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "User-Agent": USER_AGENT },
    });
    if (body === undefined) return oauthFailed();
    const providerUserId = providerUserIdOf(readClaim(body, userIdPath));
    if (providerUserId === undefined) return oauthFailed();
    const profile: { providerUserId: string; login?: string; name?: string; avatarUrl?: string } = { providerUserId };
    for (const field of ["login", "name", "avatarUrl"] as const) {
      const path = paths[field];
      const text = path === undefined ? undefined : optionalText(readClaim(body, path));
      if (text !== undefined) profile[field] = text;
    }
    return { ok: true, profile: Object.freeze(profile as ProviderProfile) };
  };

  return Object.freeze({
    id,
    kind: "oauth2",
    label,
    authorizationUrl,
    exchangeCode,
    fetchProfile,
    endpoints: Object.freeze([authorizationEndpoint, tokenEndpoint, userinfoEndpoint]),
  });
}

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
// Review 15 section 3 adds two options: authorizationParams, fixed extra authorize parameters that may not name one
// core sets, and a profile template for login, name and avatarUrl that builds the field from several claims (an avatar
// address from an id and a hash). The account id, the email and its verified flag stay single claims.

import { basicAuthorization, optionChecks, readClaim } from "./options.js";
import {
  USER_AGENT,
  bearerAccessToken,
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
  ProviderIcon,
  ProviderProfile,
  ProviderTokens,
} from "./types.js";

/**
 * A profile field made from several claims (review 15 section 3): text in which each `{claim.path}` is replaced by
 * that claim of the user-info answer, such as https://cdn.example/avatars/{id}/{avatar}.png. A claim counts when it is
 * non-empty text or a safe integer; when any named claim is missing, the field is left out. In avatarUrl each value is
 * percent-encoded, so it stays one piece of the address; in login and name it goes in as it is.
 */
export interface OAuth2ProfileTemplate {
  readonly template: string;
}

/**
 * Where each profile field is read from in the user-info answer: a claim path, identifiers joined by dots. login, name
 * and avatarUrl may instead be a template that builds the field from several claims.
 */
export interface OAuth2ProfileMapping {
  /** Required. The claim must be text of 1 to 255 characters, used as it is, or a safe integer, written as decimal text. */
  readonly providerUserId: string;
  readonly login?: string | OAuth2ProfileTemplate;
  readonly name?: string | OAuth2ProfileTemplate;
  readonly avatarUrl?: string | OAuth2ProfileTemplate;
  /** Display data only (REQ-0095): never used to find, link or deduplicate a user. */
  readonly email?: string;
  /**
   * The claim saying the provider verified the email; it counts only when its value is the boolean true. A claim path
   * only: the constant true is refused.
   */
  readonly emailVerified?: string;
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
  /**
   * Fixed extra parameters added to every authorize request. A name core sets itself (response_type, client_id,
   * redirect_uri, scope, state, the PKCE pair, nonce, prompt, max_age, hd, response_mode), request or request_uri is
   * refused. Values are non-empty text of at most 2,048 characters.
   */
  readonly authorizationParams?: Readonly<Record<string, string>>;
}

const OPTIONS = [
  "id",
  "label",
  "authorizationEndpoint",
  "tokenEndpoint",
  "userinfoEndpoint",
  "scopes",
  "tokenAuth",
  "profile",
  "authorizationParams",
] as const;
const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "userinfoEndpoint"] as const;
const PROFILE_FIELDS = ["providerUserId", "login", "name", "avatarUrl", "email", "emailVerified"] as const;
const TEXT_FIELDS = ["login", "name", "avatarUrl", "email"] as const;
const TOKEN_AUTH: readonly string[] = ["client_secret_basic", "client_secret_post"];
const MAX_PROVIDER_USER_ID_LENGTH = 255;

const checks = optionChecks("oauth2");

/** providerUserId as core stores it: text of 1 to 255 characters as it is, a safe integer as decimal text, else undefined. */
function providerUserIdOf(value: unknown): string | undefined {
  if (typeof value === "string") return value !== "" && value.length <= MAX_PROVIDER_USER_ID_LENGTH ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

/** The fields a template may build: display data only, never the account id, the email or its verified flag. */
const TEMPLATE_FIELDS: readonly string[] = ["login", "name", "avatarUrl"];
/** The longest template, in characters. */
const MAX_TEMPLATE_LENGTH = 512;

/** A template split into its literal text and the claim paths between braces, in order. */
type TemplatePart = { readonly text: string } | { readonly path: readonly string[] };

/** Splits and checks a template: at least one {claim.path}, no other brace, no control character. */
function parseTemplate(option: string, value: unknown): readonly TemplatePart[] {
  const record = checks.readPlain(option, value, ["template"]);
  const template = record["template"];
  const rule = `must be text of at most ${MAX_TEMPLATE_LENGTH} characters holding at least one {claim.path}, with no other brace and no control character`;
  const hasControl = (text: string): boolean => [...text].some((char) => char <= "\u001f" || char === "\u007f");
  if (typeof template !== "string" || template.length > MAX_TEMPLATE_LENGTH || hasControl(template)) throw checks.fault(`${option}.template`, rule);
  const parts: TemplatePart[] = [];
  let rest = template;
  while (rest !== "") {
    const open = rest.indexOf("{");
    const close = rest.indexOf("}");
    if (open < 0) {
      if (close >= 0) throw checks.fault(`${option}.template`, rule);
      parts.push(Object.freeze({ text: rest }));
      break;
    }
    if (close < open || rest.slice(0, open).includes("}")) throw checks.fault(`${option}.template`, rule);
    if (open > 0) parts.push(Object.freeze({ text: rest.slice(0, open) }));
    parts.push(Object.freeze({ path: checks.claimPath(`${option}.template`, rest.slice(open + 1, close)) }));
    rest = rest.slice(close + 1);
  }
  if (!parts.some((part) => "path" in part)) throw checks.fault(`${option}.template`, rule);
  return Object.freeze(parts);
}

/** A claim's value as a template puts it in: non-empty text, or a safe integer as decimal text; else undefined. */
function templateValue(value: unknown): string | undefined {
  if (typeof value === "string") return value !== "" ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

/** The template filled from the answer, each value percent-encoded when `encode`; undefined when a claim is missing. */
function fillTemplate(parts: readonly TemplatePart[], body: Readonly<Record<string, unknown>>, encode: boolean): string | undefined {
  let out = "";
  for (const part of parts) {
    if ("text" in part) {
      out += part.text;
      continue;
    }
    const value = templateValue(readClaim(body, part.path));
    if (value === undefined) return undefined;
    out += encode ? encodeURIComponent(value) : value;
  }
  return out;
}

/**
 * What only a preset inside this package can add to oauth2() (review 15 section 3): fixed query parameters on the
 * user-info request, for a service whose profile call must name its fields (Facebook's Graph `fields`, X's
 * `user.fields`), which the endpoint rule keeps out of the configured address; and the provider's mark. Not an option of
 * oauth2(), so an app cannot reach it.
 */
export interface OAuth2PresetRules {
  readonly userinfoQuery: readonly (readonly [string, string])[];
  readonly icon: ProviderIcon | null;
}

/**
 * The three addresses of a named preset. A preset's own factory passes the service's real ones; the provider tests pass
 * a fake's. Each follows the endpoint rule (no query), so a preset's user-info query is a rule, not part of the address.
 */
export interface OAuth2PresetEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly userinfoEndpoint: string;
}

/** The four presets take no option: a TypeError naming the factory and the member for any object passed, as github() does. */
export function noPresetOptions(caller: string, options: unknown): void {
  if (options !== undefined) optionChecks(caller).readPlain("options", options, []);
}

const PLAIN_RULES: OAuth2PresetRules = Object.freeze({ userinfoQuery: Object.freeze([]), icon: null });

/** Builds a provider from configuration. Throws a TypeError naming the first bad option, never its value. */
export function oauth2(options: OAuth2Options): OAuth2Provider {
  return buildOauth2(checks.readPlain("options", options, OPTIONS), PLAIN_RULES);
}

/**
 * Builds a named OAuth 2 preset (discord(), facebook(), x(), spotify()): the same provider oauth2() builds from the
 * given settings, which go through the same checks, plus the preset's rules. Private to this package: not exported
 * from the provider module's index or the package.
 */
export function oauth2Preset(settings: OAuth2Options, rules: OAuth2PresetRules): OAuth2Provider {
  return buildOauth2(checks.readPlain("options", settings, OPTIONS), rules);
}

function buildOauth2(given: Record<string, unknown>, rules: OAuth2PresetRules): OAuth2Provider {
  const id = checks.id(given["id"]);
  const label = checks.label(given["label"]);
  const [authorizationEndpoint, tokenEndpoint, userinfoEndpoint] = ENDPOINTS.map((name) => checks.endpoint(name, given[name])) as [
    string,
    string,
    string,
  ];
  const scopes = checks.scopes(given["scopes"], []);
  const tokenAuth = given["tokenAuth"] ?? "client_secret_basic";
  if (typeof tokenAuth !== "string" || !TOKEN_AUTH.includes(tokenAuth)) throw checks.fault("tokenAuth", "must be client_secret_basic or client_secret_post");
  const mapping = checks.readPlain("profile", given["profile"], PROFILE_FIELDS);
  if (mapping["providerUserId"] === undefined) throw checks.fault("profile.providerUserId", "is required");
  const paths: Partial<Record<(typeof PROFILE_FIELDS)[number], readonly string[]>> = {};
  const templates: Partial<Record<(typeof PROFILE_FIELDS)[number], readonly TemplatePart[]>> = {};
  for (const field of PROFILE_FIELDS) {
    const entry = mapping[field];
    if (entry === undefined) continue;
    if (typeof entry === "object" && entry !== null && TEMPLATE_FIELDS.includes(field)) {
      templates[field] = parseTemplate(`profile.${field}`, entry);
      continue;
    }
    paths[field] = field === "emailVerified" ? checks.emailVerifiedPath(`profile.${field}`, entry) : checks.claimPath(`profile.${field}`, entry);
  }
  const extraParams = checks.authorizationParams(given["authorizationParams"]);
  const userIdPath = paths.providerUserId as readonly string[];
  const scope = scopes.join(" ");
  const basic = tokenAuth === "client_secret_basic";
  // A preset's fixed query goes on the user-info address; without one the configured address is used as it was written.
  const userinfoUrl = rules.userinfoQuery.length === 0 ? userinfoEndpoint : withQuery(userinfoEndpoint, rules.userinfoQuery);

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
    // Fixed extras, none of them a parameter set here: authorizationParams refuses those names.
    for (const [name, value] of extraParams) url.searchParams.set(name, value);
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
      headers["Authorization"] = basicAuthorization(clientId, clientSecret);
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
    const body = await requestJsonObject(userinfoUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "User-Agent": USER_AGENT },
    });
    if (body === undefined) return oauthFailed();
    const providerUserId = providerUserIdOf(readClaim(body, userIdPath));
    if (providerUserId === undefined) return oauthFailed();
    const profile: { providerUserId: string; login?: string; name?: string; avatarUrl?: string; email?: string; emailVerified?: boolean } = {
      providerUserId,
    };
    for (const field of TEXT_FIELDS) {
      const path = paths[field];
      const template = templates[field];
      const text =
        template !== undefined
          ? optionalText(fillTemplate(template, body, field === "avatarUrl"))
          : path === undefined
            ? undefined
            : optionalText(readClaim(body, path));
      if (text !== undefined) profile[field] = text;
    }
    // Only the boolean true counts: the text "true", 1 and anything else are false (ARC-0044).
    if (paths.emailVerified !== undefined) profile.emailVerified = readClaim(body, paths.emailVerified) === true;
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
    ...(rules.icon === null ? {} : { icon: rules.icon }),
  });
}

/** The address with the pairs added to its query, in order. */
function withQuery(address: string, pairs: readonly (readonly [string, string])[]): string {
  const url = new URL(address);
  for (const [name, value] of pairs) url.searchParams.set(name, value);
  return url.href;
}

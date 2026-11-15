// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0040 ARC-0041 ARC-0042 ARC-0043 IMP-0059
// oidc() (ARC-0040, REQ-0092): a provider for any OpenID Connect service, made from configuration. Its issuer and
// endpoints are explicit and nothing is discovered when it is made or when it runs; evo-auth check compares them with
// the issuer's discovery document. The authorize request is the oauth2() one plus the nonce core sealed in the sign-in
// cookie, and a reverification adds prompt=login and max_age=0 (REQ-0097). The client authenticates at the token
// endpoint by HTTP Basic (client_secret_basic, tokenAuth "basic") or in the form body (client_secret_post, tokenAuth
// "post"), and the token response must carry an id_token,
// which fetchProfile checks with verifyIdToken (ARC-0041) before anything of it is read. The account id is always the
// id_token's sub; with a user-info endpoint configured, its sub must equal the id_token's and its fields take
// priority. Every request follows the shared rule of request.ts, every failure is the one oauth_failed carrying
// nothing an endpoint said, and nothing is logged or kept between calls.
//
// evoHub() (ARC-0054, REQ-0107) is the one preset over oidc(): the shared sign-in server's fixed endpoints under its
// publicUrl, and a token exchange as a public client (tokenAuth "none": client_id in the body, no secret and no
// Authorization header). oidc() refuses tokenAuth "none" from its options, so app code cannot ask for it. The builder
// that can make it is private to this module and evoHub() is its only caller with "none", so an exchange without a
// secret exists only inside a provider evoHub() made, bound to the hub's own token endpoint by its closure. Copying or
// spreading that provider copies its functions, and with them only that same exchange to that same endpoint. Which
// providers evoHub() made is kept in a module-private WeakMap keyed by their fetchProfile, so the credentials
// exemption (isEvoHubProvider) is decided by function identity, which no option, id or copied property can forge.
//
// google() (ARC-0072, in google.ts) is made by the same private builder through oidcPreset(), which takes three rules
// no option of oidc() can set: further accepted issuer forms, prompt=select_account in place of prompt=login and
// max_age=0 for a reverification, and a hosted domain the id_token's hd claim must equal. oidcPreset()
// authenticates with client_secret_basic unless the preset asks for post, and it is exported from this module only, not from the provider module's
// index or the package, so only a preset inside the package reaches the rules. They live in the closures of the
// provider's functions, bound to the preset's own endpoints: a copy of the provider carries them only to those.
//
// Review 15 section 3 adds what the named presets need. Two are options of oidc() itself, because any service may
// need them and neither loosens a check: tokenAuth "post", and authorizationParams, fixed extra authorize parameters
// that may not name one core sets. Four are rules only oidcPreset() takes, because each either widens what is accepted
// or runs code: an issuer template, which accepts iss equal to the template with the token's own claim put in
// (Microsoft's per-tenant issuer); a clientSecret function that computes the secret for each exchange from the
// credentials and core's clock (Apple's signed secret); response_mode=form_post, whose provider core gives a POST
// callback that only hands over to the GET one (usesFormPost below); and postedUserName, which reads a display name from
// the form_post callback's unsigned user field when neither the user-info answer nor the id_token gave one. The six
// presets of IMP-0106 add four more preset-only rules: acceptClaims, a check on the verified claims that can only
// refuse (Microsoft's tenant rule); emailNeverVerified (Microsoft's unverified email claim); secretVariable, which
// names the variable a computed secret is made from (Apple's EVO_AUTH_APPLE_PRIVATE_KEY, secretVariableOf below); and
// tokenAuthDocumentedAt, the provider's own page that settled its tokenAuth, with which evo-auth check accepts a
// discovery document that lists no token endpoint auth methods (LinkedIn's). An app's own oidc() keeps the strict
// reading: an absent list means client_secret_basic only.

import type { ProviderCredentials } from "../secrets/index.js";
import { type IssuerTemplate, verifyIdToken } from "./id-token.js";
import { type OptionChecks, basicAuthorization, optionChecks, readClaim } from "./options.js";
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
  FetchProfileContext,
  FetchProfileResult,
  OidcProvider,
  ProviderIcon,
  ProviderProfile,
  ProviderTokens,
} from "./types.js";

/**
 * Where a profile field is read from, a claim path (identifiers joined by dots), in the user-info answer first when a
 * user-info endpoint is configured and then in the id_token. The account id is always the id_token's sub.
 */
export interface OidcProfileMapping {
  /** preferred_username by default. */
  readonly login?: string;
  /** name by default. */
  readonly name?: string;
  /** picture by default. */
  readonly avatarUrl?: string;
  /** email by default. Display data only (REQ-0095): never used to find, link or deduplicate a user. */
  readonly email?: string;
  /**
   * email_verified by default; it counts only when its value is the boolean true. A claim path only: the constant true
   * is refused.
   */
  readonly emailVerified?: string;
}

export interface OidcOptions {
  /** A lower-case letter, then 1 to 31 lower-case letters or digits. Names the callback path and the credential variables. */
  readonly id: string;
  /** The text on the sign-in button. */
  readonly label: string;
  /** The issuer the id_token's iss must equal exactly; evo-auth check reads {issuer}/.well-known/openid-configuration. */
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint?: string;
  /** Sent space-joined as scope; must include openid. openid, profile and email by default. */
  readonly scopes?: readonly string[];
  readonly profile?: OidcProfileMapping;
  /**
   * How the client authenticates at the token endpoint. "basic", the default, is client_secret_basic: the id and secret
   * in the Authorization header. "post" is client_secret_post: both in the form body, for a service that accepts only
   * that. "none", an exchange without a client secret, is refused: only the evoHub() preset makes it.
   */
  readonly tokenAuth?: OidcTokenAuth;
  /**
   * Fixed extra parameters added to every authorize request, such as a claims request. A name core sets itself
   * (response_type, client_id, redirect_uri, scope, state, the PKCE pair, nonce, prompt, max_age, hd, response_mode),
   * request or request_uri is refused. Values are non-empty text of at most 2,048 characters.
   */
  readonly authorizationParams?: Readonly<Record<string, string>>;
}

/**
 * "basic": client_secret_basic. "post": client_secret_post. "none": a public client with no secret, which only
 * evoHub() makes.
 */
export type OidcTokenAuth = "basic" | "post" | "none";

/** The issuer and endpoints an oidc() provider was made with, by option name, as evo-auth check compares them. */
export interface OidcSettings {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint: string | null;
  /** How the provider authenticates at the token endpoint: "none" only for a provider evoHub() made. */
  readonly tokenAuth: OidcTokenAuth;
  /**
   * A named provider's issuer template, such as https://login.microsoftonline.com/{tid}/v2.0; absent for any other
   * provider. evo-auth check accepts a discovery document whose issuer is this template with a placeholder or a value in
   * place of the claim.
   */
  readonly issuerTemplate?: string;
  /**
   * A named provider's own page that settled its tokenAuth (linkedin()); absent for any other provider. evo-auth check
   * then accepts a discovery document with no token_endpoint_auth_methods_supported, and says so.
   */
  readonly tokenAuthDocumentedAt?: string;
}

const OPTIONS = [
  "id",
  "label",
  "issuer",
  "authorizationEndpoint",
  "tokenEndpoint",
  "jwksUri",
  "userinfoEndpoint",
  "scopes",
  "profile",
  "tokenAuth",
  "authorizationParams",
] as const;
const PROFILE_FIELDS = ["login", "name", "avatarUrl", "email", "emailVerified"] as const;
const TEXT_FIELDS = ["login", "name", "avatarUrl"] as const;
const DEFAULT_SCOPES: readonly string[] = Object.freeze(["openid", "profile", "email"]);
const DEFAULT_CLAIMS: Readonly<Record<(typeof PROFILE_FIELDS)[number], readonly string[]>> = {
  login: ["preferred_username"],
  name: ["name"],
  avatarUrl: ["picture"],
  email: ["email"],
  emailVerified: ["email_verified"],
};

const checks = optionChecks("oidc");

/**
 * Each oidc() provider's settings, keyed by its fetchProfile function: validateConfig copies a provider into a new
 * object but keeps its functions by reference, so evo-auth check finds the settings of a validated provider here.
 */
const SETTINGS = new WeakMap<object, OidcSettings>();

/**
 * The mark oidc() puts on each fetchProfile it makes, under a key every copy of this package shares, so evo-auth
 * check can tell a provider another copy's oidc() made (marked, settings not readable here) from one the app wrote
 * itself (not marked). It is a hint for check only: it grants nothing, and no sign-in path reads it. It sits on
 * fetchProfile because validateConfig keeps that function by reference; a provider whose fetchProfile is replaced
 * loses it.
 */
const OIDC_MARK = Symbol.for("evo-auth.oidc");

/** Whether the provider's fetchProfile carries the mark of some copy's oidc(). */
export function oidcMarked(provider: unknown): boolean {
  const fetchProfile: unknown = isRecord(provider) ? provider["fetchProfile"] : undefined;
  return typeof fetchProfile === "function" && Object.hasOwn(fetchProfile, OIDC_MARK);
}

/** The settings of a provider oidc() made, or null for any other provider. */
export function oidcSettingsOf(provider: unknown): OidcSettings | null {
  const fetchProfile: unknown = isRecord(provider) ? provider["fetchProfile"] : undefined;
  return typeof fetchProfile === "function" ? (SETTINGS.get(fetchProfile) ?? null) : null;
}

const isWholeSeconds = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The context as core passes it; anything else is a caller bug and throws a TypeError naming the member. */
function readContext(context: unknown): FetchProfileContext {
  const given = requireObject("fetchProfile: context", context);
  const clientId = requireText("fetchProfile: context.clientId", given["clientId"]);
  const nonce = requireText("fetchProfile: context.nonce", given["nonce"]);
  const nowSeconds = given["nowSeconds"];
  const clockSkewSeconds = given["clockSkewSeconds"];
  const reauthenticatedAfter = given["reauthenticatedAfter"];
  if (!isWholeSeconds(nowSeconds)) throw new TypeError("fetchProfile: context.nowSeconds must be whole seconds since the epoch");
  if (!isWholeSeconds(clockSkewSeconds)) throw new TypeError("fetchProfile: context.clockSkewSeconds must be a whole number of seconds");
  if (reauthenticatedAfter !== null && !isWholeSeconds(reauthenticatedAfter)) {
    throw new TypeError("fetchProfile: context.reauthenticatedAfter must be whole seconds since the epoch, or null");
  }
  const postedUser = given["postedUser"];
  if (postedUser !== undefined && typeof postedUser !== "string") throw new TypeError("fetchProfile: context.postedUser must be text when present");
  return { clientId, nonce, nowSeconds, clockSkewSeconds, reauthenticatedAfter, ...(postedUser === undefined ? {} : { postedUser }) };
}

/**
 * What a preset inside this package may set beyond oidc()'s options (ARC-0072). Never read from an option: oidc()
 * passes the plain rules, and only oidcPreset() passes others.
 */
export interface OidcPresetRules {
  /** Further exact values the id_token's iss may take beside the issuer. */
  readonly otherIssuers: readonly string[];
  /** What a reverification sends: prompt=login and max_age=0, or prompt=select_account alone. */
  readonly reauthenticate: "login" | "select_account";
  /** When not null, sent as hd on the authorize request, and the id_token's hd claim must equal it exactly. */
  readonly hostedDomain: string | null;
  /** When true, every authorize request that is not a reverification sends prompt=select_account (google()). */
  readonly selectAccount: boolean;
  /** The preset's official mark as the provider's icon member (google()), or null for none. */
  readonly icon: ProviderIcon | null;
  /**
   * When set, iss may also equal the template with `{claim}` replaced by the token's own claim of that name, when that
   * value is 1 to 128 letters, digits, _ or - (microsoft(): https://login.microsoftonline.com/{tid}/v2.0).
   */
  readonly issuerTemplate?: IssuerTemplate | null;
  /**
   * When set, computes the client secret for each exchange from the credentials and core's clock in whole seconds
   * (apple(): an ES256-signed JWT), sent by the provider's tokenAuth in place of credentials.clientSecret.
   */
  readonly clientSecret?: ((credentials: ProviderCredentials, nowSeconds: number) => Promise<string>) | null;
  /** "form_post": the authorize request asks for response_mode=form_post, and core accepts a POST on the callback. */
  readonly responseMode?: "query" | "form_post";
  /**
   * With form_post only: the display name read from the callback's posted user field, parsed as a JSON object, used
   * only when neither the user-info answer nor the id_token gave a name (apple(), which sends the name once).
   */
  readonly postedUserName?: ((user: Readonly<Record<string, unknown>>) => string | undefined) | null;
  /**
   * When set, a check on the id_token's claims after every other check passed; false refuses the sign-in with the one
   * oauth_failed (microsoft(): the tenant rule on tid).
   */
  readonly acceptClaims?: ((claims: Readonly<Record<string, unknown>>) => boolean) | null;
  /** When true, the email is always stored as not verified, whatever the service says (microsoft()). */
  readonly emailNeverVerified?: boolean;
  /**
   * The last part of the variable that holds the provider's secret, in place of CLIENT_SECRET: PRIVATE_KEY makes
   * EVO_AUTH_{ID}_PRIVATE_KEY (apple(), whose secret is computed from that key). Only with clientSecret.
   */
  readonly secretVariable?: "PRIVATE_KEY" | null;
  /**
   * The address of the provider's own page that settled its tokenAuth, for a provider whose discovery document lists
   * no token endpoint auth methods (linkedin()). evo-auth check accepts such a document for this provider only.
   */
  readonly tokenAuthDocumentedAt?: string | null;
}

/** The rules every oidc() and evoHub() provider has. */
const PLAIN_RULES: OidcPresetRules = Object.freeze({
  otherIssuers: Object.freeze([]),
  reauthenticate: "login",
  hostedDomain: null,
  selectAccount: false,
  icon: null,
});

/** Builds an OpenID Connect provider from configuration. Throws a TypeError naming the first bad option, never its value. */
export function oidc(options: OidcOptions): OidcProvider {
  const given = checks.readPlain("options", options, OPTIONS);
  return buildOidc(checks, given, readTokenAuth(checks, given["tokenAuth"]), PLAIN_RULES);
}

/**
 * The token auth an oidc() or preset option asks for: "basic" when absent, or "post". "none" is refused whatever else
 * the options say: an exchange without a client secret is evoHub()'s alone.
 */
function readTokenAuth(optionChecks: OptionChecks, value: unknown): "basic" | "post" {
  if (value === undefined || value === "basic") return "basic";
  if (value === "post") return "post";
  if (value === "none") throw optionChecks.fault("tokenAuth", "must be basic; a token exchange without a client secret is made only by evoHub()");
  throw optionChecks.fault("tokenAuth", "must be basic or post");
}

/**
 * The provider a preset inside this package makes (ARC-0072): oidc() over options already read into `given`, with
 * the tokenAuth they name (client_secret_basic unless "post") and the preset's rules. Not exported from the provider
 * module's index or the package.
 */
export function oidcPreset(presetChecks: OptionChecks, given: Record<string, unknown>, rules: OidcPresetRules): OidcProvider {
  return buildOidc(presetChecks, given, readTokenAuth(presetChecks, given["tokenAuth"]), rules);
}

/**
 * The authorizationUrl function of every provider a preset made with response_mode=form_post. The handler accepts a
 * POST on a provider's callback only when its authorizationUrl is one of these (usesFormPost), so a provider that asks
 * its service for a form_post answer is the only one with that route, and no option, id or member can add it.
 */
const FORM_POST = new WeakSet<object>();

/**
 * Whether the provider asks its service for response_mode=form_post: kind oidc and an authorizationUrl a form_post
 * preset of this copy made. Only such a provider gets the POST callback.
 */
export function usesFormPost(provider: unknown): boolean {
  if (!isRecord(provider) || provider["kind"] !== "oidc") return false;
  const authorizationUrl = provider["authorizationUrl"];
  return typeof authorizationUrl === "function" && FORM_POST.has(authorizationUrl);
}

/**
 * The last part of the secret variable of each provider a preset made with a computed secret read from a variable of
 * its own (apple(): PRIVATE_KEY), keyed by its exchangeCode, the function that reads it. validateConfig keeps that
 * function by reference, so the secrets loader and evo-auth check find it for a validated provider; nothing an app
 * sets on a provider object reaches it.
 */
const SECRET_VARIABLES = new WeakMap<object, string>();

/**
 * The last part of the variable that holds the provider's secret: PRIVATE_KEY for a provider apple() made, and
 * CLIENT_SECRET, the naming rule's, for every other provider.
 */
export function secretVariableOf(provider: unknown): string {
  const exchangeCode: unknown = isRecord(provider) ? provider["exchangeCode"] : undefined;
  return (typeof exchangeCode === "function" ? SECRET_VARIABLES.get(exchangeCode) : undefined) ?? "CLIENT_SECRET";
}

/** A claim name an issuer template may name: an identifier. */
const TEMPLATE_CLAIM = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A preset's issuer template, checked: the claim named once in it, and the result an endpoint whatever value goes in. */
function checkedTemplate(presetChecks: OptionChecks, template: IssuerTemplate): IssuerTemplate {
  const { claim } = template;
  const text = template.template;
  if (typeof claim !== "string" || !TEMPLATE_CLAIM.test(claim) || typeof text !== "string") throw presetChecks.fault("issuerTemplate", "must name a claim");
  const placeholder = `{${claim}}`;
  const at = text.indexOf(placeholder);
  if (at < 0 || text.indexOf(placeholder, at + 1) >= 0) throw presetChecks.fault("issuerTemplate", "must hold the claim's placeholder exactly once");
  presetChecks.endpoint("issuerTemplate", text.replace(placeholder, "x"));
  return Object.freeze({ template: text, claim });
}

/** The display name a preset reads from the posted user field, or undefined when it is not a JSON object or has none. */
function postedName(read: (user: Readonly<Record<string, unknown>>) => string | undefined, posted: string | undefined): string | undefined {
  if (posted === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(posted);
  } catch {
    return undefined;
  }
  return isRecord(parsed) ? optionalText(read(Object.freeze({ ...parsed }))) : undefined;
}

/**
 * The provider for options already read into `given`, authenticating at the token endpoint by `tokenAuth`, with the
 * given rules. Private to this module: oidc() passes "basic" and the plain rules, oidcPreset() "basic" and a preset's
 * rules, and evoHub() is the one caller that passes "none".
 */
function buildOidc(checks: OptionChecks, given: Record<string, unknown>, tokenAuth: OidcTokenAuth, rules: OidcPresetRules): OidcProvider {
  const id = checks.id(given["id"]);
  const label = checks.label(given["label"]);
  const issuer = checks.endpoint("issuer", given["issuer"]);
  const authorizationEndpoint = checks.endpoint("authorizationEndpoint", given["authorizationEndpoint"]);
  const tokenEndpoint = checks.endpoint("tokenEndpoint", given["tokenEndpoint"]);
  const jwksUri = checks.endpoint("jwksUri", given["jwksUri"]);
  const userinfoEndpoint = given["userinfoEndpoint"] === undefined ? null : checks.endpoint("userinfoEndpoint", given["userinfoEndpoint"]);
  const scopes = checks.scopes(given["scopes"], DEFAULT_SCOPES);
  if (!scopes.includes("openid")) throw checks.fault("scopes", "must include openid");
  const mapping = given["profile"] === undefined ? Object.create(null) : checks.readPlain("profile", given["profile"], PROFILE_FIELDS);
  const paths: Record<(typeof PROFILE_FIELDS)[number], readonly string[]> = { ...DEFAULT_CLAIMS };
  for (const field of PROFILE_FIELDS) {
    if (mapping[field] === undefined) continue;
    paths[field] =
      field === "emailVerified" ? checks.emailVerifiedPath(`profile.${field}`, mapping[field]) : checks.claimPath(`profile.${field}`, mapping[field]);
  }
  const extraParams = checks.authorizationParams(given["authorizationParams"]);
  const scope = scopes.join(" ");
  const otherIssuers = Object.freeze([...rules.otherIssuers]);
  const { reauthenticate, hostedDomain, selectAccount } = rules;
  const issuerTemplate = rules.issuerTemplate == null ? undefined : checkedTemplate(checks, rules.issuerTemplate);
  const computeSecret = rules.clientSecret ?? null;
  const formPost = rules.responseMode === "form_post";
  const readPostedName = rules.postedUserName ?? null;
  const acceptClaims = rules.acceptClaims ?? null;
  const emailNeverVerified = rules.emailNeverVerified === true;
  const secretVariable = rules.secretVariable ?? null;
  const tokenAuthDocumentedAt = rules.tokenAuthDocumentedAt ?? null;
  // Rules a preset can only get wrong in code, never through a request: a public client has no secret to compute, a
  // posted user field exists only with form_post, and a secret variable of its own only feeds a computed secret.
  if (computeSecret !== null && tokenAuth === "none") throw new TypeError("oidcPreset: a computed client secret needs tokenAuth basic or post");
  if (readPostedName !== null && !formPost) throw new TypeError("oidcPreset: postedUserName needs responseMode form_post");
  if (secretVariable !== null && computeSecret === null) throw new TypeError("oidcPreset: secretVariable needs clientSecret");

  const authorizationUrl = (input: AuthorizationUrlInput): string => {
    const args = requireObject("authorizationUrl: input", input);
    const url = new URL(authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", requireText("authorizationUrl: clientId", args["clientId"]));
    url.searchParams.set("redirect_uri", requireText("authorizationUrl: redirectUri", args["redirectUri"]));
    url.searchParams.set("scope", scope);
    url.searchParams.set("state", requireText("authorizationUrl: state", args["state"]));
    url.searchParams.set("code_challenge", requireText("authorizationUrl: codeChallenge", args["codeChallenge"]));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("nonce", requireText("authorizationUrl: nonce", args["nonce"]));
    // The service answers with a POST to the callback, which core hands over to the GET callback (review 15 section 3).
    if (formPost) url.searchParams.set("response_mode", "form_post");
    // Fixed extras, none of them a parameter set here: authorizationParams refuses those names.
    for (const [name, value] of extraParams) url.searchParams.set(name, value);
    // A hint for the service's account chooser only; the hd claim is what fetchProfile checks (ARC-0072).
    if (hostedDomain !== null) url.searchParams.set("hd", hostedDomain);
    if (readReauthenticate(args["reauthenticate"])) {
      if (reauthenticate === "select_account") {
        // A service that documents no prompt=login (Google): its account chooser, as github() asks (ARC-0072).
        url.searchParams.set("prompt", "select_account");
      } else {
        // OpenID Connect's way of asking for a fresh login: prompt=login, and max_age=0 so auth_time can show it (REQ-0097).
        url.searchParams.set("prompt", "login");
        url.searchParams.set("max_age", "0");
      }
    } else if (selectAccount) {
      // Every sign-in shows the service's account chooser, so the user picks the account (review 14 section 15.4).
      url.searchParams.set("prompt", "select_account");
    }
    return url.href;
  };

  const exchangeCode = async (input: ExchangeCodeInput): Promise<ExchangeCodeResult> => {
    const args = requireObject("exchangeCode: input", input);
    const credentials = requireObject("exchangeCode: credentials", args["credentials"]);
    const clientId = requireText("exchangeCode: credentials.clientId", credentials["clientId"]);
    // A public client never reads a secret, so none can be sent, whatever the credentials hold. A preset that computes
    // its secret makes it now, from the credentials and core's clock, for this exchange only.
    let clientSecret: string | null = null;
    if (tokenAuth !== "none") {
      if (computeSecret === null) {
        clientSecret = requireText("exchangeCode: credentials.clientSecret", credentials["clientSecret"]);
      } else {
        const nowSeconds = args["nowSeconds"];
        if (!isWholeSeconds(nowSeconds)) throw new TypeError("exchangeCode: nowSeconds must be whole seconds since the epoch");
        const computed = await computeSecret(credentials as unknown as ProviderCredentials, nowSeconds);
        clientSecret = requireText("exchangeCode: the computed client secret", computed);
      }
    }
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
    if (clientSecret !== null && tokenAuth === "basic") {
      // client_secret_basic: the secret goes in this header and nowhere else.
      headers["Authorization"] = basicAuthorization(clientId, clientSecret);
    } else if (clientSecret !== null) {
      // client_secret_post: the id and secret in the body, and no Authorization header.
      form.set("client_id", clientId);
      form.set("client_secret", clientSecret);
    } else {
      // A public client (RFC 6749 section 2.3.1; OpenID Connect Core section 9, "none"): client_id in the body, no
      // Authorization header and no secret. PKCE S256 and the id_token checks bind the code to this attempt.
      form.set("client_id", clientId);
    }
    const body = await requestJsonObject(tokenEndpoint, { method: "POST", headers, body: form });
    const accessToken = bearerAccessToken(body);
    const idToken = body === undefined ? undefined : optionalText(body["id_token"]);
    if (accessToken === undefined || idToken === undefined) return oauthFailed();
    return { ok: true, tokens: Object.freeze({ accessToken, idToken }) };
  };

  const fetchProfile = async (tokens: ProviderTokens, context: FetchProfileContext): Promise<FetchProfileResult> => {
    const given = requireObject("fetchProfile: tokens", tokens);
    const accessToken = requireText("fetchProfile: tokens.accessToken", given["accessToken"]);
    const { clientId, nonce, nowSeconds, clockSkewSeconds, reauthenticatedAfter, postedUser } = readContext(context);
    const idToken = given["idToken"];
    if (typeof idToken !== "string" || idToken === "") return oauthFailed();
    const verified = await verifyIdToken(idToken, {
      issuer,
      otherIssuers,
      ...(issuerTemplate === undefined ? {} : { issuerTemplate }),
      clientId,
      jwksUri,
      nonce,
      nowSeconds,
      skewSeconds: clockSkewSeconds,
      reauthenticatedAfter,
    });
    if (!verified.ok) return oauthFailed();
    const claims = verified.claims;
    // The hosted domain is the signed hd claim, exactly; an absent claim is refused, and the email's domain is never
    // read for it (ARC-0072).
    if (hostedDomain !== null && readClaim(claims, ["hd"]) !== hostedDomain) return oauthFailed();
    // A preset's own rule on the signed claims, such as microsoft()'s tenant rule; it only ever refuses more.
    if (acceptClaims !== null && acceptClaims(claims) !== true) return oauthFailed();
    const providerUserId = claims["sub"] as string;

    let userinfo: Record<string, unknown> | undefined;
    if (userinfoEndpoint !== null) {
      userinfo = await requestJsonObject(userinfoEndpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", "User-Agent": USER_AGENT },
      });
      // OpenID Connect Core section 5.3.2: the user-info sub must be the id_token's, or the answer is not used.
      if (userinfo === undefined || !Object.hasOwn(userinfo, "sub") || userinfo["sub"] !== providerUserId) return oauthFailed();
    }

    const profile: { providerUserId: string; login?: string; name?: string; avatarUrl?: string; email?: string; emailVerified?: boolean } = {
      providerUserId,
    };
    for (const field of TEXT_FIELDS) {
      const path = paths[field];
      const value = (userinfo === undefined ? undefined : optionalText(readClaim(userinfo, path))) ?? optionalText(readClaim(claims, path));
      if (value !== undefined) profile[field] = value;
    }
    // A form_post preset's name from the posted user field, only when no signed or fetched answer gave one. It is the
    // user's own unsigned word, and only ever a display name.
    if (profile.name === undefined && readPostedName !== null) {
      const name = postedName(readPostedName, postedUser);
      if (name !== undefined) profile.name = name;
    }
    // The email and its verified flag come from the same answer, so a flag never vouches for another answer's email:
    // the user-info answer when it has an email, else the id_token. Only the boolean true counts (ARC-0044).
    const emailSource = userinfo !== undefined && optionalText(readClaim(userinfo, paths.email)) !== undefined ? userinfo : claims;
    const email = optionalText(readClaim(emailSource, paths.email));
    if (email !== undefined) {
      profile.email = email;
      profile.emailVerified = !emailNeverVerified && readClaim(emailSource, paths.emailVerified) === true;
    }
    return { ok: true, profile: Object.freeze(profile as ProviderProfile) };
  };

  if (formPost) FORM_POST.add(authorizationUrl);
  if (secretVariable !== null) SECRET_VARIABLES.set(exchangeCode, secretVariable);
  SETTINGS.set(
    fetchProfile,
    Object.freeze({
      issuer,
      authorizationEndpoint,
      tokenEndpoint,
      jwksUri,
      userinfoEndpoint,
      tokenAuth,
      ...(issuerTemplate === undefined ? {} : { issuerTemplate: issuerTemplate.template }),
      ...(tokenAuthDocumentedAt === null ? {} : { tokenAuthDocumentedAt }),
    }),
  );
  Object.defineProperty(fetchProfile, OIDC_MARK, { value: true });

  return Object.freeze({
    id,
    kind: "oidc",
    label,
    authorizationUrl,
    exchangeCode,
    fetchProfile,
    endpoints: Object.freeze(
      userinfoEndpoint === null
        ? [issuer, authorizationEndpoint, tokenEndpoint, jwksUri]
        : [issuer, authorizationEndpoint, tokenEndpoint, jwksUri, userinfoEndpoint],
    ),
    ...(rules.icon === null ? {} : { icon: rules.icon }),
  });
}

/** The options of evoHub(). */
export interface EvoHubOptions {
  /** The shared sign-in server's publicUrl: its origin followed by its basePath, such as https://auth.example.com/auth. */
  readonly url: string;
  /** A lower-case letter, then 1 to 31 lower-case letters or digits; evo by default. Names the callback path. */
  readonly id?: string;
  /** The text on the sign-in button, Evo by default, so the button reads "Sign in with Evo". */
  readonly label?: string;
}

/** The provider id evoHub() uses unless given one. */
export const EVO_HUB_DEFAULT_ID = "evo";
/** The label evoHub() uses unless given one. */
export const EVO_HUB_DEFAULT_LABEL = "Evo";
/** The hub's fixed endpoint paths under its publicUrl (ARC-0054). */
export const EVO_HUB_PATHS = Object.freeze({ authorize: "/oidc/authorize", token: "/oidc/token", jwks: "/.well-known/jwks.json" });

const HUB_OPTIONS = ["url", "id", "label"] as const;
const hubChecks = optionChecks("evoHub");

/**
 * Why text is not a hub's publicUrl, or undefined when it is one: an absolute https URL, or http on a loopback host,
 * with no user name, password, query, fragment or whitespace; a path (the hub's basePath) other than "/" and with no
 * trailing slash; written as a URL parser writes it back (lower-case scheme and host, no default port, no dot
 * segment). The reason never holds the text. evoHub() and evo-auth init --hub both use it.
 */
export function hubUrlProblem(text: unknown): string | undefined {
  const endpoint = checkEndpoint(text);
  if (!endpoint.ok) return "must be an absolute https URL, or http on a loopback host, with no user name, password, query or fragment";
  const { url } = endpoint;
  if (url.pathname === "/" || url.pathname.endsWith("/")) {
    return "must be the hub's publicUrl: its origin followed by its basePath (such as /auth), with no trailing slash";
  }
  if (text !== url.origin + url.pathname) {
    return "must be written in its normal form: lower-case scheme and host, no default port, no dot segments, the origin followed by the path";
  }
  return undefined;
}

/** What one evoHub() call made, keyed by its provider's fetchProfile: the id and the other two functions. */
interface HubRecord {
  readonly id: string;
  readonly authorizationUrl: unknown;
  readonly exchangeCode: unknown;
}

const HUB_PROVIDERS = new WeakMap<object, HubRecord>();

/**
 * Whether the provider is one evoHub() of this copy made (ARC-0054): kind oidc, and its id and its three functions
 * those of one evoHub() call, which validateConfig keeps by reference. A provider an app wrote, an oidc() provider
 * given the hub's endpoints or the id evo, and a provider holding only some of the preset's functions are not. The
 * test is function identity against a module-private map, so nothing an app can set, spread or copy makes it true for
 * a provider other than one whose exchange goes, without a secret, to the hub's own token endpoint.
 */
export function isEvoHubProvider(provider: unknown): boolean {
  if (!isRecord(provider) || provider["kind"] !== "oidc") return false;
  const fetchProfile = provider["fetchProfile"];
  if (typeof fetchProfile !== "function") return false;
  const made = HUB_PROVIDERS.get(fetchProfile);
  return (
    made !== undefined &&
    provider["id"] === made.id &&
    provider["authorizationUrl"] === made.authorizationUrl &&
    provider["exchangeCode"] === made.exchangeCode
  );
}

/**
 * The provider for the shared sign-in server (ARC-0054, REQ-0107): oidc() over the hub's issuer, its publicUrl, with
 * the endpoints at fixed paths under it, no user-info endpoint, the scopes openid, profile and email, PKCE S256 and
 * the nonce always, every id_token check of oidc(), and a token exchange without a client secret. The client id is
 * this app's own origin, which the handler gives it from publicUrl; no EVO_AUTH_* variable is read for it. Nothing is
 * fetched when it is made. Throws a TypeError naming the first bad option, never its value.
 */
export function evoHub(options: EvoHubOptions): OidcProvider {
  const given = hubChecks.readPlain("options", options, HUB_OPTIONS);
  const problem = hubUrlProblem(given["url"]);
  if (problem !== undefined) throw hubChecks.fault("url", problem);
  const url = given["url"] as string;
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = given["id"] ?? EVO_HUB_DEFAULT_ID;
  settings["label"] = given["label"] ?? EVO_HUB_DEFAULT_LABEL;
  settings["issuer"] = url;
  settings["authorizationEndpoint"] = url + EVO_HUB_PATHS.authorize;
  settings["tokenEndpoint"] = url + EVO_HUB_PATHS.token;
  settings["jwksUri"] = url + EVO_HUB_PATHS.jwks;
  const provider = buildOidc(hubChecks, settings, "none", PLAIN_RULES);
  HUB_PROVIDERS.set(
    provider.fetchProfile,
    Object.freeze({ id: provider.id, authorizationUrl: provider.authorizationUrl, exchangeCode: provider.exchangeCode }),
  );
  return provider;
}

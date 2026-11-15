// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0059 ARC-0009 IMP-0011
// The provider interface (ARC-0009, ARC-0040, REQ-0059, REQ-0092), exported from the package root as Provider. A
// provider is a plain object with the six members the configuration validator requires: an id, a kind, a label, and
// the three functions of the authorization code flow, and optionally endpoints, the list of URLs it talks to, and
// icon, the picture on its sign-in tile, both of which the validator checks. Core names no provider; what a provider needs beyond these members lives in its own
// closure. An app may write its own provider object: core keeps the state, the PKCE verifier, the nonce,
// the sealed sign-in cookie and the session whatever the provider does, and treats a function that throws, rejects or
// returns anything other than the result shapes below as the one oauth_failed refusal.

import type { AuthError } from "../errors/index.js";
import type { ProviderCredentials } from "../secrets/index.js";

/** What authorizationUrl takes. The client id is public; the client secret is never passed here. */
export interface AuthorizationUrlInput {
  readonly clientId: string;
  readonly state: string;
  /** The S256 code challenge of the attempt's code verifier. */
  readonly codeChallenge: string;
  readonly redirectUri: string;
  /**
   * The attempt's nonce: 32 random bytes in base64url, made by core at every start and sealed in the sign-in cookie
   * (ARC-0042). oidc() sends it as the nonce parameter; a provider that is not OIDC ignores it.
   */
  readonly nonce: string;
  /**
   * True for a reverification (REQ-0013, REQ-0097): the provider asks the user to confirm the account again, in its own
   * way. github() and google() send prompt=select_account, oidc() prompt=login and max_age=0; oauth2() sends nothing.
   */
  readonly reauthenticate: boolean;
}

/** What exchangeCode takes. redirectUri must equal the authorize request's, and is always sent. */
export interface ExchangeCodeInput {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  /** The provider's own client id and secret: the object `providerCredentials(id)` returns for its id. */
  readonly credentials: ProviderCredentials;
  /**
   * The current time in whole seconds since the epoch, from core's clock; the callback always passes it. A provider
   * that computes its client secret for each exchange (review 15 section 3) signs with it; any other ignores it.
   */
  readonly nowSeconds?: number;
}

/**
 * What the token endpoint gave: the access token, and the id_token when the provider is OIDC. Both are held only for
 * the profile read and never stored; each is non-empty text.
 */
export interface ProviderTokens {
  readonly accessToken: string;
  readonly idToken?: string;
}

/**
 * What core passes fetchProfile beside the tokens (ARC-0040): what an OIDC provider needs to check the id_token. A
 * provider that is not OIDC ignores it.
 */
export interface FetchProfileContext {
  /** The provider's client id, the audience the id_token must name. */
  readonly clientId: string;
  /** The nonce sealed in the sign-in cookie at start, which the id_token must carry. */
  readonly nonce: string;
  /** The current time in whole seconds since the epoch. */
  readonly nowSeconds: number;
  /** The clock skew allowed, in whole seconds: the config's clockSkewSeconds. */
  readonly clockSkewSeconds: number;
  /**
   * For a reverification, when it started, in whole seconds since the epoch; null for any other sign-in. An id_token
   * whose auth_time is earlier than this minus the skew is refused.
   */
  readonly reauthenticatedAfter: number | null;
  /**
   * The `user` form field a provider using response_mode=form_post sent to the callback (review 15 section 3), as the
   * text it posted, present only when that POST belonged to this very attempt (its state and provider). It is
   * unsigned, so a provider may read display data from it and nothing else. Absent for every other sign-in.
   */
  readonly postedUser?: string;
}

/** The refusal every provider failure becomes: one oauth_failed AuthError, carrying nothing from the exchange. */
export interface ProviderFailure {
  readonly ok: false;
  readonly error: AuthError;
}

export type ExchangeCodeResult = { readonly ok: true; readonly tokens: ProviderTokens } | ProviderFailure;

/**
 * What a provider says about the account. providerUserId is the provider's stable account id, 1 to 255 characters of
 * text; login, name and avatarUrl are text, present only when the provider sent them. The callback bounds and filters
 * them before anything is stored.
 */
export interface ProviderProfile {
  readonly providerUserId: string;
  readonly login?: string;
  readonly name?: string;
  readonly avatarUrl?: string;
  /**
   * The account's email address, for display only (REQ-0095): no decision about identity or access reads it, and an
   * account is found by providerUserId alone. The callback keeps it only when it is text of at most 254 characters with
   * no control character.
   */
  readonly email?: string;
  /** Whether the provider says it verified email. Stored as true only for the boolean true; anything else is false. */
  readonly emailVerified?: boolean;
}

export type FetchProfileResult = { readonly ok: true; readonly profile: ProviderProfile } | ProviderFailure;

/**
 * A sign-in provider (ARC-0040): what `github()` returns, or an object the app writes itself and lists in
 * config.providers. validateConfig checks the members and copies them into a new frozen object.
 */
export interface Provider {
  /** A lower-case letter, then 1 to 31 lower-case letters or digits. Names the callback path and the credential variables. */
  readonly id: string;
  readonly kind: "oauth2" | "oidc";
  /** The text on the provider's sign-in button, such as "GitHub". The one source of that text: core has no override. */
  readonly label: string;
  /** The provider's authorize URL for this attempt, as absolute URL text. Synchronous. */
  readonly authorizationUrl: (input: AuthorizationUrlInput) => string;
  readonly exchangeCode: (input: ExchangeCodeInput) => Promise<ExchangeCodeResult>;
  readonly fetchProfile: (tokens: ProviderTokens, context: FetchProfileContext) => Promise<FetchProfileResult>;
  /**
   * The URLs the provider sends requests or the browser to, when it says. oauth2() sets it. validateConfig holds each
   * one to the endpoint rule (absolute https, or http on a loopback host only with cookies.devMode; no user name,
   * password, query or fragment) and keeps a frozen copy.
   */
  readonly endpoints?: readonly string[];
  /**
   * The picture on the provider's sign-in tile, in place of its first letter (review 14 section 15.1). github() and
   * google() set their official marks; any other provider shows the letter unless the app adds this member. Each value
   * is a data:image/svg+xml or data:image/png URI of at most 8192 characters, which validateConfig checks. It is only
   * ever an image source, never markup written into a page.
   */
  readonly icon?: ProviderIcon;
}

/**
 * A provider's tile picture: `light` for a light page, `dark` for a dark one, which falls back to `light`. Each is a
 * data:image/svg+xml or data:image/png URI of at most 8192 characters with no space, control or non-ASCII character
 * (percent-encode SVG markup, or use base64). A data URI keeps the image inside the page: the shared sign-in server's
 * page allows images only from data: addresses, and a sign-in page then asks the network for nothing. Every tile weighs
 * the same (review 14 section 15.5), and `shape` alone says how the picture is drawn, never its image format.
 */
export interface ProviderIcon {
  readonly light: string;
  readonly dark?: string;
  /**
   * How the tile draws the picture (review 15 section 5), one of three values:
   * - "mark", the default: a small mark drawn at a letter's size, centred on a plain tile with an outline, as GitHub's.
   * - "square": artwork that brings its own square inside a margin of 6/56 of its width on each side, as Apple's
   *   logo-only files are made. The picture is drawn at 56/44 of the tile's size, offset by -6/44 on each axis, so the
   *   square fills the tile exactly and the margin falls outside it; the tile masks it to its corner radius and draws its
   *   outline over it. apple() sets it.
   * - "full": the picture is the whole tile, drawn edge to edge exactly as it is, with no mask, inset or outline of the
   *   tile's own, as Google's sign-in square. google() sets it.
   * It changes only how the tile is drawn, so an app with its own artwork may set it.
   */
  readonly shape?: "mark" | "square" | "full";
}

/** A provider of kind oauth2, such as the one github() returns. */
export type OAuth2Provider = Provider & { readonly kind: "oauth2" };

/** A provider of kind oidc, such as the one oidc() returns. */
export type OidcProvider = Provider & { readonly kind: "oidc" };

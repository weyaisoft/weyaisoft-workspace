// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0059 ARC-0009 IMP-0011
// The provider interface (ARC-0009, ARC-0040, REQ-0059, REQ-0092), exported from the package root as Provider. A
// provider is a plain object with the six members the configuration validator requires: an id, a kind, a label, and
// the three functions of the authorization code flow, and optionally a seventh, endpoints, the list of URLs it talks
// to, which the validator checks. Core names no provider; what a provider needs beyond these members lives in its own
// closure. An app may write its own provider object: core keeps the state, the PKCE verifier,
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
   * True for a reverification (REQ-0013): the provider asks the user to confirm the account again, in its own way.
   * github() sends prompt=select_account; a provider with no such parameter ignores it.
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
}

/** The provider's access token, held only for the profile read and never stored. Non-empty text. */
export interface ProviderTokens {
  readonly accessToken: string;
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
  readonly fetchProfile: (tokens: ProviderTokens) => Promise<FetchProfileResult>;
  /**
   * The URLs the provider sends requests or the browser to, when it says. oauth2() sets it. validateConfig holds each
   * one to the endpoint rule (absolute https, or http on a loopback host only with cookies.devMode; no user name,
   * password, query or fragment) and keeps a frozen copy.
   */
  readonly endpoints?: readonly string[];
}

/** A provider of kind oauth2, such as the one github() returns. */
export type OAuth2Provider = Provider & { readonly kind: "oauth2" };

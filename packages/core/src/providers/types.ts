// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0059 ARC-0009 IMP-0011
// The provider interface (ARC-0009, REQ-0059). A provider is a plain object with exactly the six members the
// configuration validator reads: an id, a kind, a label, and the three functions of the authorization code flow. Core names
// no provider; what a provider needs beyond these members lives in its own closure. The functions never throw for
// anything the provider or the network can do: a failure is `{ ok: false, error }` with the one oauth_failed error.

import type { AuthError } from "../errors/index.js";
import type { ProviderCredentials } from "../secrets/index.js";

/** What authorizationUrl takes. The client id is public; the client secret is never passed here. */
export interface AuthorizationUrlInput {
  readonly clientId: string;
  readonly state: string;
  /** The S256 code challenge of the attempt's code verifier. */
  readonly codeChallenge: string;
  readonly redirectUri: string;
  /** Present for a reverification, which asks the provider to show its account chooser (REQ-0013). */
  readonly prompt?: "select_account";
}

/** What exchangeCode takes. redirectUri must equal the authorize request's, and is always sent. */
export interface ExchangeCodeInput {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  /** The object `providerCredentials(id)` returns. */
  readonly credentials: ProviderCredentials;
}

/** The provider's access token, held only for the profile read and never stored. */
export interface ProviderTokens {
  readonly accessToken: string;
}

/** The refusal every provider failure becomes: one oauth_failed AuthError, carrying nothing from the exchange. */
export interface ProviderFailure {
  readonly ok: false;
  readonly error: AuthError;
}

export type ExchangeCodeResult = { readonly ok: true; readonly tokens: ProviderTokens } | ProviderFailure;

/** What a provider says about the account. login, name and avatarUrl are present only when the provider sent them. */
export interface ProviderProfile {
  /** The provider's stable account id as text. */
  readonly providerUserId: string;
  readonly login?: string;
  readonly name?: string;
  readonly avatarUrl?: string;
}

export type FetchProfileResult = { readonly ok: true; readonly profile: ProviderProfile } | ProviderFailure;

/** An OAuth 2 authorization-code provider. Assignable to the configuration's ConfigProvider. */
export interface OAuth2Provider {
  readonly id: string;
  readonly kind: "oauth2";
  /** The text on the provider's sign-in button, such as "GitHub". The one source of that text: core has no override. */
  readonly label: string;
  readonly authorizationUrl: (input: AuthorizationUrlInput) => string;
  readonly exchangeCode: (input: ExchangeCodeInput) => Promise<ExchangeCodeResult>;
  readonly fetchProfile: (tokens: ProviderTokens) => Promise<FetchProfileResult>;
}

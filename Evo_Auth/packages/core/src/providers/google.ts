// SPDX-License-Identifier: MIT
// google() (ARC-0072, REQ-0127): sign-in with Google, an oidc() provider with Google's settings written out. The
// issuer is https://accounts.google.com, the authorize, token and JWKS endpoints are those Google's discovery document
// gives, nothing is discovered when it is made or when it runs, and evo-auth check compares them with that document as
// for any oidc() provider. The scopes are openid, profile and email, the client authenticates by client_secret_basic
// (Google requires the secret even with PKCE), and the credentials come from EVO_AUTH_GOOGLE_CLIENT_ID and
// EVO_AUTH_GOOGLE_CLIENT_SECRET by the naming rule. There is no user-info endpoint: the profile is read from the
// verified id_token. Every id_token check of oidc() applies: signature, issuer, audience, azp, expiry, issue time, sub
// and nonce.
//
// It differs from a plain oidc() provider in four ways, through rules only a preset inside this package can pass
// (oidcPreset in oidc.ts):
//   1. A reverification sends prompt=select_account alone, as github() does: Google documents only none, consent and
//      select_account for prompt, and no max_age. So it confirms which Google account the user holds, not that they
//      signed in again. Google sends auth_time only when it is asked for, so the id_token check passes without it.
//   2. The id_token's iss may be https://accounts.google.com or accounts.google.com, the two forms Google documents.
//   3. Google sends no preferred_username, so login is mapped to the email claim. Like every login it is display data:
//      nothing finds, matches or links a user by it.
//   4. With hostedDomain, the authorize request carries hd (a hint for Google's account chooser only), and an id_token
//      whose hd claim is absent or not exactly that domain is refused. The email's domain is never read for this.
//   5. Every authorize request sends prompt=select_account, so a browser signed in to Google does not sign the user in
//      as that account unasked; selectAccount: false keeps it for reverification only (review 14 section 15.4).
//   6. It carries icon, Google's official G (review 14 section 15.1).

import { GOOGLE_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The options of google(). */
export interface GoogleOptions {
  /**
   * A Google Workspace or Cloud organisation's domain, such as example.com, in lower case. Only accounts whose id_token
   * carries exactly this hd claim sign in.
   */
  readonly hostedDomain?: string;
  /**
   * Whether every sign-in shows Google's account chooser, so the user chooses which Google account to use. On by
   * default; false lets a user signed in to Google through without a question. Reverification asks either way.
   */
  readonly selectAccount?: boolean;
}

/** The endpoints google() talks to, by oidc() option name. */
export interface GoogleEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

/** Google's issuer, as its discovery document gives it. */
export const GOOGLE_ISSUER = "https://accounts.google.com";
/** The other form of the issuer Google documents for its id_tokens. */
const GOOGLE_ISSUER_WITHOUT_SCHEME = "accounts.google.com";

/** Google's endpoints, as its discovery document gives them. */
export const GOOGLE_ENDPOINTS: GoogleEndpoints = Object.freeze({
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
});

const OPTIONS = ["hostedDomain", "selectAccount"] as const;
const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri"] as const;

/** A lower-case DNS name of two or more labels, each 1 to 63 letters, digits or inner hyphens; 253 characters at most. */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Builds the Google provider against the given endpoints, for the caller named in errors, keeping Google's issuer
 * forms and every other rule. google() passes Google's own endpoints; the provider tests pass a fake's. Not exported
 * from the provider module's index or the package.
 */
export function googleAt(caller: string, endpoints: GoogleEndpoints, options: unknown): OidcProvider {
  const checks = optionChecks(caller);
  const given = options === undefined ? Object.create(null) : checks.readPlain("options", options, OPTIONS);
  const at = checks.readPlain("endpoints", endpoints, ENDPOINTS);
  const hostedDomain = given["hostedDomain"];
  if (hostedDomain !== undefined && (typeof hostedDomain !== "string" || !DOMAIN.test(hostedDomain))) {
    throw checks.fault("hostedDomain", "must be a domain name in lower case, such as example.com");
  }
  const selectAccount = given["selectAccount"];
  if (selectAccount !== undefined && typeof selectAccount !== "boolean") throw checks.fault("selectAccount", "must be true or false");
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "google";
  settings["label"] = "Google";
  settings["issuer"] = GOOGLE_ISSUER;
  settings["authorizationEndpoint"] = at["authorizationEndpoint"];
  settings["tokenEndpoint"] = at["tokenEndpoint"];
  settings["jwksUri"] = at["jwksUri"];
  settings["scopes"] = ["openid", "profile", "email"];
  settings["profile"] = { login: "email" };
  return oidcPreset(checks, settings, {
    otherIssuers: [GOOGLE_ISSUER_WITHOUT_SCHEME],
    reauthenticate: "select_account",
    hostedDomain: typeof hostedDomain === "string" ? hostedDomain : null,
    selectAccount: selectAccount !== false,
    icon: GOOGLE_ICON,
  });
}

/**
 * The provider for Google. Its endpoints are fixed, so a config cannot point it elsewhere. Throws a TypeError naming
 * the option, never its value, for an option it does not take, a hostedDomain that is not a lower-case domain name or
 * a selectAccount that is not a boolean.
 */
export function google(options?: GoogleOptions): OidcProvider {
  return googleAt("google", GOOGLE_ENDPOINTS, options);
}

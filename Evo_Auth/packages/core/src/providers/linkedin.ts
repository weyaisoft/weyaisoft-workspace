// SPDX-License-Identifier: MIT
// linkedin() (ARC-0107, REQ-0173): Sign In with LinkedIn using OpenID Connect, an oidc() provider with LinkedIn's
// settings written out. The issuer is https://www.linkedin.com/oauth, and the authorize, token, JWKS and user-info
// endpoints are those of LinkedIn's discovery document (https://www.linkedin.com/oauth/.well-known/openid-configuration,
// read 2026-11-14). Nothing is discovered at run time; evo-auth check compares them with the document. The scopes are
// openid, profile and email.
//
// The document names no token endpoint authentication method, so it was settled from LinkedIn's own page
// (https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow, step 3, read 2026-11-14):
// the code is exchanged by a form POST carrying client_id and client_secret in the body, both required, and HTTP Basic
// is not described. So linkedin() authenticates by client_secret_post, and evo-auth check accepts the document's missing
// list for it, naming that page (tokenAuthDocumentedAt). LinkedIn's page on its id_token
// (https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) lists only
// iss, sub, aud, iat and exp in it and documents name, picture, email and email_verified in the user-info answer, so
// linkedin() asks the user-info endpoint, whose sub must equal the id_token's. LinkedIn has no username claim, so
// login is the email. The credentials come from EVO_AUTH_LINKEDIN_CLIENT_ID and EVO_AUTH_LINKEDIN_CLIENT_SECRET.
// It carries LinkedIn's official [in] logo, the PNG resampled to 64 px (LINKEDIN_ICON in logos.ts).

import { LINKEDIN_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The endpoints linkedin() talks to, by oidc() option name. */
export interface LinkedinEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint: string;
}

/** LinkedIn's issuer, as its discovery document gives it. */
export const LINKEDIN_ISSUER = "https://www.linkedin.com/oauth";

/** LinkedIn's endpoints, as its discovery document gives them. */
export const LINKEDIN_ENDPOINTS: LinkedinEndpoints = Object.freeze({
  authorizationEndpoint: "https://www.linkedin.com/oauth/v2/authorization",
  tokenEndpoint: "https://www.linkedin.com/oauth/v2/accessToken",
  jwksUri: "https://www.linkedin.com/oauth/openid/jwks",
  userinfoEndpoint: "https://api.linkedin.com/v2/userinfo",
});

/** LinkedIn's page that describes its token exchange, from which linkedin()'s client_secret_post was settled. */
export const LINKEDIN_TOKEN_AUTH_PAGE = "https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow";

const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri", "userinfoEndpoint"] as const;

/**
 * Builds the LinkedIn provider against the given endpoints, for the caller named in errors, keeping LinkedIn's issuer
 * and every other rule. linkedin() passes LinkedIn's own endpoints; the provider tests pass a fake's. Not exported from
 * the provider module's index or the package.
 */
export function linkedinAt(caller: string, endpoints: LinkedinEndpoints): OidcProvider {
  const checks = optionChecks(caller);
  const at = checks.readPlain("endpoints", endpoints, ENDPOINTS);
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "linkedin";
  settings["label"] = "LinkedIn";
  settings["issuer"] = LINKEDIN_ISSUER;
  for (const name of ENDPOINTS) settings[name] = at[name];
  settings["scopes"] = ["openid", "profile", "email"];
  settings["profile"] = { login: "email" };
  settings["tokenAuth"] = "post";
  return oidcPreset(checks, settings, {
    otherIssuers: [],
    reauthenticate: "login",
    hostedDomain: null,
    selectAccount: false,
    icon: LINKEDIN_ICON,
    tokenAuthDocumentedAt: LINKEDIN_TOKEN_AUTH_PAGE,
  });
}

/** The provider for LinkedIn. It takes no options: its endpoints are fixed, so a config cannot point it elsewhere. */
export function linkedin(): OidcProvider {
  return linkedinAt("linkedin", LINKEDIN_ENDPOINTS);
}

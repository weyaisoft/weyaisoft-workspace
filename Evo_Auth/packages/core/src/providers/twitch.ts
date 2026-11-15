// SPDX-License-Identifier: MIT
// twitch() (ARC-0107, REQ-0173): sign-in with Twitch, an oidc() provider with Twitch's settings written out. The
// issuer is https://id.twitch.tv/oauth2, and the authorize, token and JWKS endpoints are those of Twitch's discovery
// document (https://id.twitch.tv/oauth2/.well-known/openid-configuration, read 2026-11-14), which lists
// client_secret_post as the only token endpoint authentication method, so twitch() posts its secret in the body.
// Nothing is discovered at run time; evo-auth check compares them with the document.
//
// Twitch's id_token carries only aud, azp, exp, iat, iss, sub and the nonce unless more claims are asked for through
// the claims authorize parameter (https://dev.twitch.tv/docs/authentication/getting-tokens-oidc/, read 2026-11-14), so
// every authorize request carries a fixed claims parameter asking for email, email_verified, picture and
// preferred_username in the id_token, and the scopes are openid and user:read:email, which Twitch requires for the
// email claims. Twitch has no name claim: preferred_username is the user's display name, so it is both the login and
// the name. Twitch leaves email null unless it is verified. The profile comes from the verified id_token, with no
// user-info request. The credentials come from EVO_AUTH_TWITCH_CLIENT_ID and EVO_AUTH_TWITCH_CLIENT_SECRET. It
// carries Twitch's Glitch (logos.ts).

import { TWITCH_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The endpoints twitch() talks to, by oidc() option name. */
export interface TwitchEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

/** Twitch's issuer, as its discovery document gives it. */
export const TWITCH_ISSUER = "https://id.twitch.tv/oauth2";

/** Twitch's endpoints, as its discovery document gives them. */
export const TWITCH_ENDPOINTS: TwitchEndpoints = Object.freeze({
  authorizationEndpoint: "https://id.twitch.tv/oauth2/authorize",
  tokenEndpoint: "https://id.twitch.tv/oauth2/token",
  jwksUri: "https://id.twitch.tv/oauth2/keys",
});

/** The claims parameter every authorize request carries: the profile claims, in the id_token. */
export const TWITCH_CLAIMS = JSON.stringify({ id_token: { email: null, email_verified: null, picture: null, preferred_username: null } });

const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri"] as const;

/**
 * Builds the Twitch provider against the given endpoints, for the caller named in errors, keeping Twitch's issuer and
 * every other rule. twitch() passes Twitch's own endpoints; the provider tests pass a fake's. Not exported from the
 * provider module's index or the package.
 */
export function twitchAt(caller: string, endpoints: TwitchEndpoints): OidcProvider {
  const checks = optionChecks(caller);
  const at = checks.readPlain("endpoints", endpoints, ENDPOINTS);
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "twitch";
  settings["label"] = "Twitch";
  settings["issuer"] = TWITCH_ISSUER;
  for (const name of ENDPOINTS) settings[name] = at[name];
  settings["scopes"] = ["openid", "user:read:email"];
  settings["profile"] = { login: "preferred_username", name: "preferred_username" };
  settings["tokenAuth"] = "post";
  settings["authorizationParams"] = { claims: TWITCH_CLAIMS };
  return oidcPreset(checks, settings, { otherIssuers: [], reauthenticate: "login", hostedDomain: null, selectAccount: false, icon: TWITCH_ICON });
}

/** The provider for Twitch. It takes no options: its endpoints are fixed, so a config cannot point it elsewhere. */
export function twitch(): OidcProvider {
  return twitchAt("twitch", TWITCH_ENDPOINTS);
}

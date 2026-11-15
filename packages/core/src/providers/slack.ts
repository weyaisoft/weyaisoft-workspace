// SPDX-License-Identifier: MIT
// slack() (ARC-0107, REQ-0173): Sign in with Slack, an oidc() provider with Slack's settings written out. The issuer
// is https://slack.com, and the authorize, token, JWKS and user-info endpoints are those of Slack's discovery document
// (https://slack.com/.well-known/openid-configuration, read 2026-11-14). Nothing is discovered at run time; evo-auth
// check compares them with the document. The scopes are openid, profile and email, and the client authenticates by
// client_secret_basic, which the document lists beside client_secret_post.
//
// The document lists only sub, auth_time and iss as claims, so the profile was settled from Slack's own pages
// (https://docs.slack.dev/authentication/sign-in-with-slack/ and
// https://docs.slack.dev/reference/methods/openid.connect.userInfo, read 2026-11-14): the id_token carries email,
// email_verified, name, given_name and family_name but no picture, and the user-info answer carries those and picture.
// So slack() asks the user-info endpoint, whose sub must equal the id_token's, and reads name, picture, email and
// email_verified from it first. Slack has no username claim, so login is the email, display data like every login. The
// credentials come from EVO_AUTH_SLACK_CLIENT_ID and EVO_AUTH_SLACK_CLIENT_SECRET. Its button carries Slack's mark (SLACK_ICON in logos.ts).
//
// The account is found by sub alone, as for every provider. Slack's users.identity page
// (https://docs.slack.dev/reference/methods/users.identity/, the page about sign-in) says: "User IDs are now globally
// unique. Unless you are in an Enterprise organization, the same user on two unrelated workspaces will have different
// user IDs." The team id is not part of the key: Slack's user object page says it may change at any time, and a key
// that changes would orphan the account. In an Enterprise organisation one person keeps one id across its workspaces,
// so they have one account.

import { SLACK_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The endpoints slack() talks to, by oidc() option name. */
export interface SlackEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint: string;
}

/** Slack's issuer, as its discovery document gives it. */
export const SLACK_ISSUER = "https://slack.com";

/** Slack's endpoints, as its discovery document gives them. */
export const SLACK_ENDPOINTS: SlackEndpoints = Object.freeze({
  authorizationEndpoint: "https://slack.com/openid/connect/authorize",
  tokenEndpoint: "https://slack.com/api/openid.connect.token",
  jwksUri: "https://slack.com/openid/connect/keys",
  userinfoEndpoint: "https://slack.com/api/openid.connect.userInfo",
});

const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri", "userinfoEndpoint"] as const;

/**
 * Builds the Slack provider against the given endpoints, for the caller named in errors, keeping Slack's issuer and
 * every other rule. slack() passes Slack's own endpoints; the provider tests pass a fake's. Not exported from the
 * provider module's index or the package.
 */
export function slackAt(caller: string, endpoints: SlackEndpoints): OidcProvider {
  const checks = optionChecks(caller);
  const at = checks.readPlain("endpoints", endpoints, ENDPOINTS);
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "slack";
  settings["label"] = "Slack";
  settings["issuer"] = SLACK_ISSUER;
  for (const name of ENDPOINTS) settings[name] = at[name];
  settings["scopes"] = ["openid", "profile", "email"];
  settings["profile"] = { login: "email" };
  return oidcPreset(checks, settings, { otherIssuers: [], reauthenticate: "login", hostedDomain: null, selectAccount: false, icon: SLACK_ICON });
}

/** The provider for Slack. It takes no options: its endpoints are fixed, so a config cannot point it elsewhere. */
export function slack(): OidcProvider {
  return slackAt("slack", SLACK_ENDPOINTS);
}

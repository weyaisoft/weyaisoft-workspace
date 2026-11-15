// SPDX-License-Identifier: MIT
// gitlab() (ARC-0107, REQ-0173): sign-in with GitLab, an oidc() provider with GitLab's settings written out. The issuer
// is https://gitlab.com unless the issuer option names a self-managed GitLab, and the authorize, token and JWKS
// endpoints are the issuer followed by GitLab's fixed paths, as GitLab's discovery document gives them
// (https://gitlab.com/.well-known/openid-configuration, read 2026-11-14): /oauth/authorize, /oauth/token and
// /oauth/discovery/keys. Nothing is discovered at run time; evo-auth check compares them with the document. The scopes
// are openid, profile and email, the client authenticates by client_secret_basic, which the document lists, and the
// profile comes from the verified id_token, which carries name, preferred_username (the GitLab username), picture,
// email and email_verified (https://docs.gitlab.com/integration/openid_connect_provider/, read 2026-11-14), so no
// user-info request is made. The credentials come from EVO_AUTH_GITLAB_CLIENT_ID and EVO_AUTH_GITLAB_CLIENT_SECRET.
// Its button carries GitLab's tanuki (GITLAB_ICON in logos.ts).

import { GITLAB_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The options of gitlab(). */
export interface GitlabOptions {
  /**
   * The address of a self-managed GitLab, such as https://gitlab.example.com, with any relative path it is served under
   * and no trailing slash: the issuer its discovery document gives. https://gitlab.com by default.
   */
  readonly issuer?: string;
}

/** GitLab.com's issuer, as its discovery document gives it. */
export const GITLAB_ISSUER = "https://gitlab.com";
/** GitLab's endpoint paths under its issuer. */
export const GITLAB_PATHS = Object.freeze({ authorizePath: "/oauth/authorize", tokenPath: "/oauth/token", jwksPath: "/oauth/discovery/keys" });

const OPTIONS = ["issuer"] as const;

/**
 * The provider for GitLab.com, or for the self-managed GitLab the issuer option names. Throws a TypeError naming the
 * option, never its value, for an option it does not take or an issuer that is not an https address (http only on a
 * loopback host) with no query, fragment or trailing slash.
 */
export function gitlab(options?: GitlabOptions): OidcProvider {
  const checks = optionChecks("gitlab");
  const given = options === undefined ? Object.create(null) : checks.readPlain("options", options, OPTIONS);
  const issuer = given["issuer"] === undefined ? GITLAB_ISSUER : checks.endpoint("issuer", given["issuer"]);
  if (issuer.endsWith("/")) throw checks.fault("issuer", "must not end with a slash: give it as its discovery document does");
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "gitlab";
  settings["label"] = "GitLab";
  settings["issuer"] = issuer;
  settings["authorizationEndpoint"] = issuer + GITLAB_PATHS.authorizePath;
  settings["tokenEndpoint"] = issuer + GITLAB_PATHS.tokenPath;
  settings["jwksUri"] = issuer + GITLAB_PATHS.jwksPath;
  settings["scopes"] = ["openid", "profile", "email"];
  return oidcPreset(checks, settings, { otherIssuers: [], reauthenticate: "login", hostedDomain: null, selectAccount: false, icon: GITLAB_ICON });
}

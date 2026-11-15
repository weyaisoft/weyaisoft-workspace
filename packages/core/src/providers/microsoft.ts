// SPDX-License-Identifier: MIT
// microsoft() (ARC-0107, REQ-0173): Sign in with Microsoft, through the Microsoft identity platform's v2.0 endpoints,
// an oidc() provider with Microsoft's settings written out. The tenant option picks who may sign in: common (the
// default: work, school and personal accounts), organizations (work and school accounts only), consumers (personal
// Microsoft accounts only) or one organisation's tenant id. The authorize, token and JWKS endpoints are those of that
// tenant's discovery document (https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration, read
// 2026-11-14 for common, organizations and consumers), and the issuer the provider is configured with is
// https://login.microsoftonline.com/{tenant}/v2.0, where that document lives. Nothing is discovered at run time;
// evo-auth check compares the endpoints with the document and accepts its issuer when it is the template below with
// Microsoft's {tenantid} placeholder or one tenant's id in it. The scopes are openid, profile and email, the client
// authenticates by client_secret_basic, which the document lists, and the profile comes from the verified id_token.
// The credentials come from EVO_AUTH_MICROSOFT_CLIENT_ID and EVO_AUTH_MICROSOFT_CLIENT_SECRET.
//
// Its rules beyond oidc() (review 15 section 3, and section 5 point 2):
//   1. The id_token's iss must be https://login.microsoftonline.com/{tid}/v2.0 with the token's own tid claim, an
//      issuer template; its tid must be a tenant id (lower-case 8-4-4-4-12 hexadecimal).
//   2. The tid must fit the tenant option. consumers requires 9188040d-6c67-4c5b-b112-36a304b66dad, the tenant of
//      personal Microsoft accounts (Microsoft's ID token claims reference,
//      https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference, under tid and iss, read
//      2026-11-14; the consumers discovery document gives that tenant's issuer too); organizations refuses that id;
//      common accepts any; a fixed tenant id requires that id.
//   3. The email claim is not verified by Microsoft (the same reference: "This value isn't guaranteed to be correct"),
//      so the email is always stored as not verified.
//   4. It carries Microsoft's logo (logos.ts).
// The account is found by (microsoft, sub) only; Microsoft's sub is unique to the app, the tenant and the user.

import { MICROSOFT_ICON } from "./logos.js";
import { oidcPreset } from "./oidc.js";
import { optionChecks } from "./options.js";
import type { OidcProvider } from "./types.js";

/** The options of microsoft(). */
export interface MicrosoftOptions {
  /**
   * Who may sign in: "common" (the default) for work, school and personal accounts, "organizations" for work and school
   * accounts only, "consumers" for personal Microsoft accounts only, or one organisation's tenant id, a GUID in lower
   * case, for that organisation's accounts only.
   */
  readonly tenant?: string;
}

/** The tenant of personal Microsoft accounts, as Microsoft's ID token claims reference gives it. */
export const MICROSOFT_CONSUMERS_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
/** The host of the Microsoft identity platform. */
const LOGIN = "https://login.microsoftonline.com";
/** The id_token's issuer, with the token's own tid put in. */
export const MICROSOFT_ISSUER_TEMPLATE = `${LOGIN}/{tid}/v2.0`;

/** A tenant id: a GUID, lower case, as tid carries it. */
const TENANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The endpoints microsoft() talks to for one tenant, by oidc() option name. */
export interface MicrosoftEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}

/** The endpoints of a tenant's discovery document. */
export function microsoftEndpoints(tenant: string): MicrosoftEndpoints {
  return Object.freeze({
    authorizationEndpoint: `${LOGIN}/${tenant}/oauth2/v2.0/authorize`,
    tokenEndpoint: `${LOGIN}/${tenant}/oauth2/v2.0/token`,
    jwksUri: `${LOGIN}/${tenant}/discovery/v2.0/keys`,
  });
}

const OPTIONS = ["tenant"] as const;
const ENDPOINTS = ["authorizationEndpoint", "tokenEndpoint", "jwksUri"] as const;

/** Whether a token's tid fits the tenant option (review 15 section 5 point 2). */
function tenantAccepts(tenant: string, tid: string): boolean {
  if (tenant === "common") return true;
  if (tenant === "consumers") return tid === MICROSOFT_CONSUMERS_TENANT;
  if (tenant === "organizations") return tid !== MICROSOFT_CONSUMERS_TENANT;
  return tid === tenant;
}

/**
 * Builds the Microsoft provider for the given options against the endpoints `endpointsFor` gives for its tenant, for
 * the caller named in errors, keeping Microsoft's issuer template and every other rule. microsoft() passes Microsoft's
 * own endpoints; the provider tests pass a fake's. Not exported from the provider module's index or the package.
 */
export function microsoftAt(caller: string, endpointsFor: (tenant: string) => MicrosoftEndpoints, options: unknown): OidcProvider {
  const checks = optionChecks(caller);
  const given = options === undefined ? Object.create(null) : checks.readPlain("options", options, OPTIONS);
  const tenant = given["tenant"] ?? "common";
  if (typeof tenant !== "string" || !(tenant === "common" || tenant === "organizations" || tenant === "consumers" || TENANT_ID.test(tenant))) {
    throw checks.fault("tenant", "must be common, organizations, consumers or a tenant id (a GUID in lower case)");
  }
  const at = checks.readPlain("endpoints", endpointsFor(tenant), ENDPOINTS);
  const settings = Object.create(null) as Record<string, unknown>;
  settings["id"] = "microsoft";
  settings["label"] = "Microsoft";
  settings["issuer"] = `${LOGIN}/${tenant}/v2.0`;
  for (const name of ENDPOINTS) settings[name] = at[name];
  settings["scopes"] = ["openid", "profile", "email"];
  return oidcPreset(checks, settings, {
    otherIssuers: [],
    reauthenticate: "login",
    hostedDomain: null,
    selectAccount: false,
    icon: MICROSOFT_ICON,
    issuerTemplate: { template: MICROSOFT_ISSUER_TEMPLATE, claim: "tid" },
    // The iss check above accepts the configured issuer too; this holds every token to the template with its own tid,
    // a real tenant id, and the tenant rule.
    acceptClaims: (claims) => {
      const tid = claims["tid"];
      if (typeof tid !== "string" || !TENANT_ID.test(tid)) return false;
      return claims["iss"] === MICROSOFT_ISSUER_TEMPLATE.replace("{tid}", tid) && tenantAccepts(tenant, tid);
    },
    emailNeverVerified: true,
  });
}

/**
 * The provider for Microsoft accounts. Its endpoints are fixed for the tenant, so a config cannot point it elsewhere.
 * Throws a TypeError naming the option, never its value, for an option it does not take or a tenant that is not
 * common, organizations, consumers or a tenant id.
 */
export function microsoft(options?: MicrosoftOptions): OidcProvider {
  return microsoftAt("microsoft", microsoftEndpoints, options);
}

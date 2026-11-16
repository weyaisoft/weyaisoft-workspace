// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0017 REQ-0018 REQ-0033 REQ-0044 REQ-0057 REQ-0081 REQ-0090 ARC-0010 ARC-0026 IMP-0013
// The route table of ARC-0010 and the exact path match in front of it. A path is matched only under basePath and only
// as the request URL's parser wrote it: no trailing slash, no doubled slash, no percent-encoded segment and no other
// letter case reaches a route, and a route that reads no query refuses a path that carries one. The provider routes
// exist only for a provider id the config lists, compared exactly, and hand the route the config's own provider
// object. The nine admin paths (ARC-0046) exist only when the caller says the admins list is not empty, the hub's
// three paths (ARC-0051) only when it says hub mode is on, and the nine passkey paths (ARC-0078) only when it says
// passkeys are on, with the admin's passkey removal only when both admins and passkeys are, and the organisation paths
// (ARC-0085) only when it says organisations are on, with the admin's organisation paths (ARC-0086) only when both
// admins and organisations are; otherwise they are a path the table does not list, for every method. Passkey and
// organisation paths take every id in the JSON body or the query, never in the path. Nothing here reads a header.

import type { AdminRouteName } from "../admin/index.js";
import type { ConfigProvider } from "../config/index.js";
import { usesFormPost } from "../providers/oidc.js";
import type { PasswordRouteName } from "../email/password-routes.js";
import type { EmailRouteName } from "../email/routes.js";
import type { OrganizationRouteName } from "../selfservice/organizations.js";
import type { PasskeyRouteName } from "../selfservice/passkeys.js";
import type { PasskeySignUpRouteName } from "../selfservice/passkey-sign-up.js";
import type { SecondFactorRouteName } from "../selfservice/second-factor.js";
import type { SecondStepRouteName } from "../selfservice/second-step.js";

/** The routes, by the function each one runs. */
export type RouteName =
  | "start"
  | "callback"
  | "handshake"
  | "token"
  | "signout"
  | "me"
  | "sessions"
  | "revoke"
  | "revokeAll"
  | "delete"
  | "unlink"
  | "accountName"
  | "accountUsername"
  | "link"
  | "jwks"
  | "hubAuthorize"
  | "hubToken"
  | "hubDiscovery"
  | "organizationActive"
  | "secondFactorReverify"
  | AdminRouteName
  | PasskeyRouteName
  | PasskeySignUpRouteName
  | OrganizationRouteName
  | EmailRouteName
  | PasswordRouteName
  | SecondFactorRouteName
  | SecondStepRouteName;

/** One path of the table: the route it runs, its methods (the Allow header of a 405) and whether it reads a query. */
export interface RouteEntry {
  readonly name: RouteName;
  readonly methods: readonly string[];
  readonly query: boolean;
}

const GET = Object.freeze(["GET"]);
const POST = Object.freeze(["POST"]);

function entry(name: RouteName, methods: readonly string[], query: boolean): RouteEntry {
  return Object.freeze({ name, methods, query });
}

/** The fixed paths, each relative to basePath. HEAD and OPTIONS are in no entry: there is no CORS. */
const FIXED: ReadonlyMap<string, RouteEntry> = new Map([
  ["/handshake", entry("handshake", GET, true)],
  ["/token", entry("token", POST, false)],
  ["/signout", entry("signout", POST, false)],
  ["/me", entry("me", GET, false)],
  ["/sessions", entry("sessions", GET, false)],
  ["/sessions/revoke", entry("revoke", POST, false)],
  ["/sessions/revoke-all", entry("revokeAll", POST, false)],
  ["/account/delete", entry("delete", POST, false)],
  ["/account/unlink", entry("unlink", POST, false)],
  ["/account/name", entry("accountName", POST, false)],
  ["/.well-known/jwks.json", entry("jwks", GET, false)],
]);

/** The admin paths, each relative to basePath: the GETs read their query, the POSTs a JSON body and no query. */
const ADMIN: ReadonlyMap<string, RouteEntry> = new Map([
  ["/admin/users", entry("adminUsers", GET, true)],
  ["/admin/user", entry("adminUser", GET, true)],
  ["/admin/user/sessions", entry("adminUserSessions", GET, true)],
  ["/admin/events", entry("adminEvents", GET, true)],
  ["/admin/user/ban", entry("adminBan", POST, false)],
  ["/admin/user/unban", entry("adminUnban", POST, false)],
  ["/admin/user/delete", entry("adminDelete", POST, false)],
  ["/admin/sessions/revoke", entry("adminRevoke", POST, false)],
  ["/admin/sessions/revoke-all", entry("adminRevokeAll", POST, false)],
]);

/**
 * The second factor's self-service paths (ARC-0119), relative to basePath: listed only while secondFactor.enabled is
 * on. All POST, the confirm with a JSON body, none with a query.
 */
const SECOND_FACTOR: ReadonlyMap<string, RouteEntry> = new Map([
  ["/second-factor/totp/start", entry("secondFactorStart", POST, false)],
  ["/second-factor/totp/confirm", entry("secondFactorConfirm", POST, false)],
  ["/second-factor/backup-codes/regenerate", entry("secondFactorRegenerate", POST, false)],
  ["/second-factor/remove", entry("secondFactorRemove", POST, false)],
  // Confirming identity with an authenticator or backup code (ARC-0120), with a JSON body.
  ["/second-factor/reverify", entry("secondFactorReverify", POST, false)],
]);

/**
 * The second step at sign-in (ARC-0117), relative to basePath: listed only while secondFactor.enabled is on. The read is
 * a GET with no query; verify and cancel are POSTs with a JSON body (cancel reads none) and no query. None takes a
 * session: each opens the pending sign-in cookie.
 */
const SECOND_STEP: ReadonlyMap<string, RouteEntry> = new Map([
  ["/signin/second-factor", entry("secondStepRead", GET, false)],
  ["/signin/second-factor/verify", entry("secondStepVerify", POST, false)],
  ["/signin/second-factor/cancel", entry("secondStepCancel", POST, false)],
]);

/** The admin's removal of a second factor, relative to basePath: listed only when the admin paths and the second factor's are. */
const ADMIN_SECOND_FACTOR: ReadonlyMap<string, RouteEntry> = new Map([["/admin/user/second-factor/remove", entry("adminRemoveSecondFactor", POST, false)]]);

/** The admin's username clear, relative to basePath: listed only when the admin paths and the username paths both are. */
const ADMIN_USERNAMES: ReadonlyMap<string, RouteEntry> = new Map([["/admin/user/username", entry("adminUsername", POST, false)]]);

/** The admin's passkey removal, relative to basePath: listed only when the admin paths and the passkey paths both are. */
const ADMIN_PASSKEYS: ReadonlyMap<string, RouteEntry> = new Map([["/admin/user/passkeys/remove", entry("adminRemovePasskey", POST, false)]]);

/**
 * The passkey paths (ARC-0078), each relative to basePath: the ceremonies' options and verify POSTs, the list, rename
 * and remove. None reads a query.
 */
const PASSKEYS: ReadonlyMap<string, RouteEntry> = new Map([
  ["/passkeys/register/options", entry("passkeyRegisterOptions", POST, false)],
  ["/passkeys/register/verify", entry("passkeyRegisterVerify", POST, false)],
  ["/passkeys/signin/options", entry("passkeySignInOptions", POST, false)],
  ["/passkeys/signin/verify", entry("passkeySignInVerify", POST, false)],
  ["/passkeys/reverify/options", entry("passkeyReverifyOptions", POST, false)],
  ["/passkeys/reverify/verify", entry("passkeyReverifyVerify", POST, false)],
  ["/passkeys", entry("passkeyList", GET, false)],
  ["/passkeys/rename", entry("passkeyRename", POST, false)],
  ["/passkeys/remove", entry("passkeyRemove", POST, false)],
]);

/**
 * Passkey sign-up's paths (ARC-0128), relative to basePath: listed only while passkeys.signUp is on, otherwise the
 * generic 404 of a feature that is off. All POST, with a JSON body and no query.
 */
const PASSKEY_SIGN_UP: ReadonlyMap<string, RouteEntry> = new Map([
  ["/passkeys/sign-up/start", entry("passkeySignUpStart", POST, false)],
  ["/passkeys/sign-up/options", entry("passkeySignUpOptions", POST, false)],
  ["/passkeys/sign-up/verify", entry("passkeySignUpVerify", POST, false)],
]);

/**
 * The organisation paths (ARC-0083, ARC-0085), each relative to basePath: /organizations lists (GET) and creates (POST);
 * the other GETs read organizationId (and, for members, cursor) from their query; the POSTs, /organizations/active
 * among them, read a JSON body and no query. The invitation preview and accept (ARC-0084) take the token in the body,
 * never in the path or the query.
 */
const ORGANIZATIONS: ReadonlyMap<string, RouteEntry> = new Map([
  ["/organizations", entry("organizations", Object.freeze(["GET", "POST"]), false)],
  ["/organizations/detail", entry("organizationDetail", GET, true)],
  ["/organizations/update", entry("organizationUpdate", POST, false)],
  ["/organizations/delete", entry("organizationDelete", POST, false)],
  ["/organizations/members", entry("organizationMembers", GET, true)],
  ["/organizations/members/role", entry("organizationSetRole", POST, false)],
  ["/organizations/members/remove", entry("organizationRemoveMember", POST, false)],
  ["/organizations/leave", entry("organizationLeave", POST, false)],
  ["/organizations/active", entry("organizationActive", POST, false)],
  ["/organizations/invitations", entry("organizationInvitations", GET, true)],
  ["/organizations/invitations/create", entry("organizationInvitationCreate", POST, false)],
  ["/organizations/invitations/revoke", entry("organizationInvitationRevoke", POST, false)],
  ["/invitations/preview", entry("invitationPreview", POST, false)],
  ["/invitations/accept", entry("invitationAccept", POST, false)],
]);

/**
 * The admin's organisation paths (ARC-0086), relative to basePath: listed only when the admin paths and the
 * organisation paths both are. The GETs read their query, the POSTs a JSON body and no query.
 */
const ADMIN_ORGANIZATIONS: ReadonlyMap<string, RouteEntry> = new Map([
  ["/admin/organizations", entry("adminOrganizations", GET, true)],
  ["/admin/organization", entry("adminOrganization", GET, true)],
  ["/admin/organization/update", entry("adminOrganizationUpdate", POST, false)],
  ["/admin/organization/delete", entry("adminOrganizationDelete", POST, false)],
  ["/admin/organization/members/add", entry("adminOrganizationAddMember", POST, false)],
  ["/admin/organization/members/role", entry("adminOrganizationSetRole", POST, false)],
  ["/admin/organization/members/remove", entry("adminOrganizationRemoveMember", POST, false)],
  ["/admin/organization/invitations/create", entry("adminOrganizationCreateInvitation", POST, false)],
  ["/admin/organization/invitations/revoke", entry("adminOrganizationRevokeInvitation", POST, false)],
]);

/**
 * The hub's paths (ARC-0051), each relative to basePath: authorize, a navigation that reads its query; token, a POST
 * with a form body and no query; and the discovery document.
 */
const HUB: ReadonlyMap<string, RouteEntry> = new Map([
  ["/oidc/authorize", entry("hubAuthorize", GET, true)],
  ["/oidc/token", entry("hubToken", POST, false)],
  ["/.well-known/openid-configuration", entry("hubDiscovery", GET, false)],
]);

/**
 * The three paths under /{provider}: start and callback, GET navigations that read their query (redirect, intent, code,
 * state), and link, the same-origin POST that starts a link (ARC-0048) with a JSON body and no query.
 */
const PROVIDER_ROUTES: ReadonlyMap<string, RouteEntry> = new Map([
  ["start", entry("start", GET, true)],
  ["callback", entry("callback", GET, true)],
  ["link", entry("link", POST, false)],
]);

/**
 * The callback of a provider that asks its service for response_mode=form_post (review 15 section 3): the same GET,
 * and a POST that only hands over to it. Every other provider's callback stays GET only.
 */
const FORM_POST_CALLBACK: RouteEntry = entry("callback", Object.freeze(["GET", "POST"]), true);

/**
 * The email paths (ARC-0097, ARC-0103), relative to basePath: the request for a code and link, listed while either
 * emailAuth.code or emailAuth.link is true; the code's verify while emailAuth.code is, or while a password sign-up's code
 * needs it (emailAuth.password and emailAuth.signUp), since it takes sign-in codes only; the link's verify while
 * emailAuth.link is. Adding or changing an address (/email/add and its verify) and the code that confirms a signed-in
 * person's identity, sent and completed (/email/reverify/code and /email/reverify/verify: review 15 section 5, the five
 * points found while the screens of gap 1 were drawn, point 1, and the third security review, point 2) are listed while
 * any email sign-in setting is true, password, code or link, so a provider-only user can add an address to sign in by
 * code (review 15 section 5, the twelve readings, point 3). The other password paths, /email/reverify/password among them, are listed while emailAuth.password is true, and /email/sign-up only while emailAuth.signUp is true
 * too; otherwise it is a path the table does not list, the generic 404 of a feature that is off (review 15 section 5).
 * All POST, with a JSON body and no query.
 */
const EMAIL_SEND: ReadonlyMap<string, RouteEntry> = new Map([["/email/sign-in/code", entry("emailSignInCode", POST, false)]]);
const EMAIL_CODE: ReadonlyMap<string, RouteEntry> = new Map([["/email/verify", entry("emailVerify", POST, false)]]);
const EMAIL_LINK: ReadonlyMap<string, RouteEntry> = new Map([["/email/verify-link", entry("emailVerifyLink", POST, false)]]);
const EMAIL_PASSWORD: ReadonlyMap<string, RouteEntry> = new Map([
  ["/email/sign-in/password", entry("emailSignInPassword", POST, false)],
  ["/email/reset/request", entry("emailResetRequest", POST, false)],
  ["/email/reset/complete", entry("emailResetComplete", POST, false)],
  ["/email/password/change", entry("emailPasswordChange", POST, false)],
  ["/email/reverify/password", entry("emailReverifyPassword", POST, false)],
]);
const EMAIL_ADD: ReadonlyMap<string, RouteEntry> = new Map([
  ["/email/add", entry("emailAdd", POST, false)],
  ["/email/add/verify", entry("emailAddVerify", POST, false)],
  ["/email/reverify/code", entry("emailReverifyCode", POST, false)],
  ["/email/reverify/verify", entry("emailReverifyVerify", POST, false)],
]);
const EMAIL_SIGN_UP: ReadonlyMap<string, RouteEntry> = new Map([["/email/sign-up", entry("emailSignUp", POST, false)]]);

/**
 * The username paths (review 18 section 5, ARC-0136, ARC-0138), relative to basePath: listed only while
 * usernames.enabled is true (which needs emailAuth.password), otherwise the generic 404 of a feature that is off. Both
 * POST, with a JSON body and no query.
 */
const USERNAMES: ReadonlyMap<string, RouteEntry> = new Map([
  ["/username/sign-in", entry("usernameSignIn", POST, false)],
  ["/account/username", entry("accountUsername", POST, false)],
]);

/** Which email paths the table lists: emailAuth.code, emailAuth.link, emailAuth.password and emailAuth.signUp. */
export interface EmailRoutes {
  readonly code: boolean;
  readonly link: boolean;
  readonly password?: boolean;
  readonly signUp?: boolean;
}

const NO_EMAIL_ROUTES: EmailRoutes = Object.freeze({ code: false, link: false, password: false, signUp: false });

/** What matchPath is told is on: each switch lists a group of paths. */
interface RouteSwitches {
  readonly admin: boolean;
  readonly hub: boolean;
  readonly passkeys: boolean;
  readonly organizations: boolean;
  readonly email: EmailRoutes;
  readonly secondFactor: boolean;
  readonly passkeySignUp: boolean;
  readonly usernames: boolean;
}

/** One group of fixed paths, the switches that list it, and those switches in words. */
interface RouteGroup {
  readonly paths: ReadonlyMap<string, RouteEntry>;
  readonly listed: (on: RouteSwitches) => boolean;
  readonly listedWhen: string;
}

function group(paths: ReadonlyMap<string, RouteEntry>, listedWhen: string, listed: (on: RouteSwitches) => boolean): RouteGroup {
  return Object.freeze({ paths, listed, listedWhen });
}

const sendsEmail = (on: RouteSwitches): boolean => on.email.code || on.email.link;
const passwordSignUp = (on: RouteSwitches): boolean => on.email.password === true && on.email.signUp === true;

/**
 * The route table (ARC-0010): every fixed path, in groups, with the switches that list each group. matchPath matches
 * against these groups and nothing else, and routeTable() lists them, so the table is the one source of the routes
 * (review 21, Q18). No path is in two groups.
 */
const ROUTE_GROUPS: readonly RouteGroup[] = Object.freeze([
  group(FIXED, "always", () => true),
  group(ADMIN, "admins", (on) => on.admin),
  group(HUB, "hub", (on) => on.hub),
  group(PASSKEYS, "passkeys", (on) => on.passkeys),
  group(ADMIN_PASSKEYS, "admins and passkeys", (on) => on.admin && on.passkeys),
  group(ORGANIZATIONS, "organizations", (on) => on.organizations),
  group(ADMIN_ORGANIZATIONS, "admins and organizations", (on) => on.admin && on.organizations),
  group(EMAIL_SEND, "emailAuth.code or emailAuth.link", sendsEmail),
  group(EMAIL_CODE, "emailAuth.code, or emailAuth.password and emailAuth.signUp", (on) => on.email.code || passwordSignUp(on)),
  group(EMAIL_LINK, "emailAuth.link", (on) => on.email.link),
  group(EMAIL_PASSWORD, "emailAuth.password", (on) => on.email.password === true),
  group(EMAIL_ADD, "emailAuth.code, emailAuth.link or emailAuth.password", (on) => sendsEmail(on) || on.email.password === true),
  group(EMAIL_SIGN_UP, "emailAuth.password and emailAuth.signUp", passwordSignUp),
  group(SECOND_FACTOR, "secondFactor", (on) => on.secondFactor),
  group(SECOND_STEP, "secondFactor", (on) => on.secondFactor),
  group(ADMIN_SECOND_FACTOR, "admins and secondFactor", (on) => on.admin && on.secondFactor),
  group(PASSKEY_SIGN_UP, "passkeys.signUp", (on) => on.passkeySignUp),
  group(USERNAMES, "usernames", (on) => on.usernames),
  group(ADMIN_USERNAMES, "admins and usernames", (on) => on.admin && on.usernames),
]);

/** One row of routeTable(): a path relative to basePath, the route it runs, its methods, its query and when it is listed. */
export interface RouteRow {
  readonly path: string;
  readonly name: RouteName;
  readonly methods: readonly string[];
  readonly query: boolean;
  readonly listedWhen: string;
}

/**
 * Every path the table can match, relative to basePath: the fixed paths of each group, then the three provider paths
 * under /{provider} and the form_post callback. The release's wire snapshot reads this (review 21, Q18).
 */
export function routeTable(): readonly RouteRow[] {
  const rows: RouteRow[] = [];
  const add = (path: string, route: RouteEntry, listedWhen: string): void => {
    rows.push(Object.freeze({ path, name: route.name, methods: route.methods, query: route.query, listedWhen }));
  };
  for (const one of ROUTE_GROUPS) for (const [path, route] of one.paths) add(path, route, one.listedWhen);
  for (const [action, route] of PROVIDER_ROUTES) add(`/{provider}/${action}`, route, "a provider the config lists");
  add("/{provider}/callback", FORM_POST_CALLBACK, "a provider that uses response_mode=form_post");
  return Object.freeze(rows);
}

/** The path's route and, for a provider route, the config's provider object; or no route at all. */
export type PathMatch =
  | { readonly found: true; readonly route: RouteEntry; readonly provider: ConfigProvider | null }
  | { readonly found: false };

const NOT_FOUND: PathMatch = Object.freeze({ found: false });

/**
 * Matches the request URL's path against the table under `basePath`. A path outside basePath, basePath itself, a path
 * the table does not list, a provider segment that is not exactly one of `providers`' ids, and a query on a route
 * that reads none are all the same not found. The admin paths are listed only when `adminRoutes` is true, which the
 * handler passes when admins.userIds is not empty, the hub's only when `hubRoutes` is true, which it passes when
 * hub.enabled is true, the passkey paths only when `passkeyRoutes` is true, which it passes when passkeys.enabled
 * is true, and the organisation paths only when `organizationRoutes` is true, which it passes when
 * organizations.enabled is true, and the second factor's paths only when `secondFactorRoutes` is true, which it passes
 * when secondFactor.enabled is true, and passkey sign-up's paths only when `passkeySignUpRoutes` is true, which it
 * passes when passkeys.signUp is true, and the username paths only when `usernameRoutes` is true, which it passes when
 * usernames.enabled is true.
 */
export function matchPath(
  url: URL,
  basePath: string,
  providers: readonly ConfigProvider[],
  adminRoutes = false,
  hubRoutes = false,
  passkeyRoutes = false,
  organizationRoutes = false,
  emailRoutes: EmailRoutes = NO_EMAIL_ROUTES,
  secondFactorRoutes = false,
  passkeySignUpRoutes = false,
  usernameRoutes = false,
): PathMatch {
  const { pathname } = url;
  if (!pathname.startsWith(`${basePath}/`)) return NOT_FOUND;
  const rest = pathname.slice(basePath.length);

  const on: RouteSwitches = {
    admin: adminRoutes,
    hub: hubRoutes,
    passkeys: passkeyRoutes,
    organizations: organizationRoutes,
    email: emailRoutes,
    secondFactor: secondFactorRoutes,
    passkeySignUp: passkeySignUpRoutes,
    usernames: usernameRoutes,
  };
  let route: RouteEntry | undefined;
  for (const group of ROUTE_GROUPS) {
    if (!group.listed(on)) continue;
    route = group.paths.get(rest);
    if (route !== undefined) break;
  }
  let provider: ConfigProvider | null = null;
  if (route === undefined) {
    const parts = rest.split("/");
    // "", the provider segment and the action: exactly two segments after basePath.
    if (parts.length !== 3) return NOT_FOUND;
    route = PROVIDER_ROUTES.get(parts[2] as string);
    if (route === undefined) return NOT_FOUND;
    const id = parts[1] as string;
    provider = providers.find((listed) => listed.id === id) ?? null;
    if (provider === null) return NOT_FOUND;
    if (route.name === "callback" && usesFormPost(provider)) route = FORM_POST_CALLBACK;
  }
  if (!route.query && url.search !== "") return NOT_FOUND;
  return Object.freeze({ found: true, route, provider });
}

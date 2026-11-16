// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0019 REQ-0021 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0056 REQ-0066 REQ-0069 ARC-0004 ARC-0026 IMP-0007
// The one configuration definition (ARC-0004): every setting and every EVO_AUTH_* name with type, default, limits
// and doc text. The validator, the defaults, evo-auth check and the generated reference all read these tables.
// There is no secret field: secrets are environment variables (REQ-0033, REQ-0056), listed in ENV_VARIABLES. A
// provider's two credential variables follow one naming rule (ARC-0043): the table documents the pattern once and
// providerCredentialNames(id) makes each provider's names.

/** How the validator checks a setting. `type` is what the reference shows. */
export type SettingType = "string" | "boolean" | "integer" | "string[]" | "Provider[]" | "Record<string, Role>" | "EmailSender" | "EmailTemplates";

export type SettingFormat =
  | "publicUrl"
  | "basePath"
  | "appId"
  | "appName"
  | "cookiePrefix"
  | "redirectTarget"
  | "origin"
  | "userId"
  | "hubClient"
  | "rpId"
  | "roleKey"
  | "organizationCreation"
  | "username";

/**
 * basePath, and therefore the path of publicUrl: one or more segments of unreserved URL characters (RFC 3986), no
 * trailing slash and no percent-encoding. It is the refresh cookie's Path (REQ-0042), so nothing in it can end the
 * attribute.
 */
export const BASE_PATH_PATTERN = /^(\/[A-Za-z0-9._~-]+)+$/;

/**
 * A default computed from the validated publicUrl, a fresh empty list, a fresh copy of DEFAULT_ORGANIZATION_ROLES, or
 * null for a setting with no value until it is given.
 */
export type DerivedDefault = "publicUrlOrigin" | "publicUrlOriginList" | "publicUrlHostname" | "emptyList" | "defaultRoles" | "none";

/**
 * The longest user id, in characters: the storage contract's id rule (ARC-0005), so an admins.userIds entry is an id an
 * adapter can produce.
 */
export const MAX_USER_ID_LENGTH = 64;

/** A user id as admins.userIds and the admin routes accept it: 1 to 64 printable ASCII characters, U+0021 to U+007E. */
export function isUserIdText(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_USER_ID_LENGTH) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x21 || unit > 0x7e) return false;
  }
  return true;
}

export interface SettingDefinition {
  /** Dotted path of the setting in the config object. */
  readonly name: string;
  readonly type: SettingType;
  /** For strings and string lists: the format each value must have. */
  readonly format?: SettingFormat;
  /** True when the setting has no default and must be given. */
  readonly required: boolean;
  /** The literal default, when there is one. */
  readonly default?: string | number | boolean;
  /** A default computed from publicUrl. */
  readonly derivedDefault?: DerivedDefault;
  /** Inclusive bounds for integers. */
  readonly min?: number;
  readonly max?: number;
  /** The default and the limits in words, for the reference and for error messages. */
  readonly defaultText: string;
  readonly limitsText: string;
  readonly doc: string;
  /** Planning items that state the setting. */
  readonly sources: readonly string[];
}

/**
 * The twenty-one rate-limit buckets and their defaults (ARC-0011, REQ-0019, ARC-0051, ARC-0078, ARC-0082, ARC-0097, ARC-0101, ARC-0118). Each name is the setting
 * rateLimits.<name>.{limit, windowSeconds} and the prefix of the bucket's storage keys.
 */
export interface RateLimitBucketDefinition {
  readonly bucket: string;
  readonly limit: number;
  readonly windowSeconds: number;
  readonly doc: string;
}

export const RATE_LIMIT_BUCKETS = Object.freeze([
  Object.freeze({
    bucket: "redirect_fallback_site",
    limit: 100,
    windowSeconds: 600,
    doc: "Redirect-fallback warning events across the whole site (key `redirect_fallback_site:all`). Hit before the per-address bucket; above it the fallback still happens and only the event is skipped.",
  }),
  Object.freeze({
    bucket: "redirect_fallback",
    limit: 1,
    windowSeconds: 600,
    doc: "Redirect-fallback warning events per client address, counted only when the site-wide bucket admits.",
  }),
  Object.freeze({
    bucket: "callback_refusal",
    limit: 20,
    windowSeconds: 600,
    doc: "Refused sign-in callbacks per client address, counted only when the request is refused after the sign-in cookie opened, so successful sign-ins never count.",
  }),
  Object.freeze({
    bucket: "sign_in_account",
    limit: 10,
    windowSeconds: 600,
    doc: "Successful sign-ins per provider account, counted once the account is known.",
  }),
  Object.freeze({
    bucket: "session_refresh",
    limit: 60,
    windowSeconds: 600,
    doc: "Refresh-token exchanges per session at the handshake and `POST {basePath}/token`, counted after reuse is checked, so a tripped limit never hides a reuse.",
  }),
  Object.freeze({
    bucket: "self_read",
    limit: 300,
    windowSeconds: 600,
    doc: "`GET {basePath}/me` and `GET {basePath}/sessions` carrying a Bearer token, per client address.",
  }),
  Object.freeze({
    bucket: "self_service",
    limit: 30,
    windowSeconds: 600,
    doc: "Self-service POSTs (session revoke, sign out everywhere, account delete) per session.",
  }),
  Object.freeze({
    bucket: "admin_read",
    limit: 300,
    windowSeconds: 600,
    doc: "Admin GET routes under `{basePath}/admin/` per session, counted once the caller has passed the admin check.",
  }),
  Object.freeze({
    bucket: "admin_write",
    limit: 30,
    windowSeconds: 600,
    doc: "Admin POST routes under `{basePath}/admin/` (ban, unban, delete, session revoke, revoke all) per session, counted once the caller has passed the admin check.",
  }),
  Object.freeze({
    bucket: "authorize",
    limit: 20,
    windowSeconds: 600,
    doc: "Refused requests to the hub's `GET {basePath}/oidc/authorize` per client address, in hub mode only. Only a refusal counts, so a sign-in through the hub never does.",
  }),
  Object.freeze({
    bucket: "token",
    limit: 20,
    windowSeconds: 600,
    doc: "Refused requests to the hub's `POST {basePath}/oidc/token` per client (the app's origin) and client address, in hub mode only; a request whose client the allowed-sites rule refuses counts per client address alone. Only a refusal counts, so a code exchanged correctly never does.",
  }),
  Object.freeze({
    bucket: "passkey_signin",
    limit: 20,
    windowSeconds: 600,
    doc: "Passkey sign-in completions (`POST {basePath}/passkeys/signin/verify`) per client address, each one counted before the passkey is checked, so a run of guesses from one address is stopped; only while `passkeys.enabled` is true.",
  }),
  Object.freeze({
    bucket: "organization_create",
    limit: 10,
    windowSeconds: 600,
    doc: "Organisations a signed-in user creates, per user, counted once a creation succeeds. The server API's creations are not counted.",
  }),
  Object.freeze({
    bucket: "email_send",
    limit: 10,
    windowSeconds: 3_600,
    doc: "Emails asked for per client address: each `POST {basePath}/email/sign-in/code` and each invitation sent to an address, counted before anything is written or sent; only while an email setting is on.",
  }),
  Object.freeze({
    bucket: "email_recipient",
    limit: 5,
    windowSeconds: 3_600,
    doc: "Emails asked for per recipient (the normalised address, kept only as a hash), whichever client asks, counted with `email_send`, so no one can flood an inbox through the app.",
  }),
  Object.freeze({
    bucket: "password_sign_in_account",
    limit: 10,
    windowSeconds: 900,
    doc: "Failed password sign-ins per identifier typed, whichever client tries: per address at `POST {basePath}/email/sign-in/password`, and per username at `POST {basePath}/username/sign-in` while `usernames.enabled` is true, each kept only as a hash, so a full bucket for a username never changes the answers for the account's address, or the reverse; the 100 failures in a row that turn a password off are counted on the password whichever way in. Only failures count, so signing in never does. Only while `emailAuth.password` is true.",
  }),
  Object.freeze({
    bucket: "password_sign_in_address",
    limit: 30,
    windowSeconds: 900,
    doc: "Failed password sign-ins per client address, across every address tried; only failures count. Only while `emailAuth.password` is true.",
  }),
  Object.freeze({
    bucket: "email_sign_up",
    limit: 10,
    windowSeconds: 3_600,
    doc: "Sign-ups per client address: password sign-ups (`POST {basePath}/email/sign-up`) and passkey sign-ups (`POST {basePath}/passkeys/sign-up/start`), counted before anything is written or sent. Only while `emailAuth.password` and `emailAuth.signUp` are both true, or `passkeys.signUp` is true.",
  }),
  Object.freeze({
    bucket: "second_factor_user",
    limit: 10,
    windowSeconds: 900,
    doc: "Wrong second-step codes per user, across sign-in steps: authenticator codes, backup codes and refused passkey responses at the second step, and wrong codes that confirm identity for a user with a second factor. Only failures count; while it is full a right code is refused too. Only while `secondFactor.enabled` is true.",
  }),
  Object.freeze({
    bucket: "username_change",
    limit: 10,
    windowSeconds: 86_400,
    doc: "Username changes per user (`POST {basePath}/account/username`): every attempt counts, refused ones included, so a signed-in person can try at most 10 names a day. Only while `usernames.enabled` is true.",
  }),
  Object.freeze({
    bucket: "second_factor_address",
    limit: 30,
    windowSeconds: 900,
    doc: "Wrong second-step codes per client address, across every user tried; only failures count. Only while `secondFactor.enabled` is true.",
  }),
] as const satisfies readonly RateLimitBucketDefinition[]);

export type RateLimitBucket = (typeof RATE_LIMIT_BUCKETS)[number]["bucket"];

const DAY = 86_400;

/** A role as organizations.roles holds it (ARC-0082): a label for people and the permissions it grants. */
export interface OrganizationRole {
  readonly label: string;
  readonly permissions: readonly string[];
}

/** The most permissions one role holds. */
export const MAX_ROLE_PERMISSIONS = 32;
/** The longest app permission, in characters. */
export const MAX_APP_PERMISSION_LENGTH = 48;
/** The longest role label, in characters (code points). */
export const MAX_ROLE_LABEL_LENGTH = 64;
/** The longest appName, in characters (code points). */
export const MAX_APP_NAME_LENGTH = 64;

/**
 * The default organizations.roles (ARC-0082): admin holds the five system permissions, member may read the
 * memberships. A fresh copy is made for each validated config.
 */
export const DEFAULT_ORGANIZATION_ROLES: { readonly [role: string]: OrganizationRole } = Object.freeze({
  admin: Object.freeze({
    label: "Admin",
    permissions: Object.freeze(["org:profile:manage", "org:profile:delete", "org:memberships:read", "org:memberships:manage", "org:invitations:manage"]),
  }),
  member: Object.freeze({ label: "Member", permissions: Object.freeze(["org:memberships:read"]) }),
});

/** organizations.creation's values. */
export const ORGANIZATION_CREATION_MODES = Object.freeze(["anyone", "admins"] as const);

/**
 * The format of every redirectTarget setting in words: the redirect module's rule (checkRedirectTarget, ARC-0033)
 * plus the allowedRedirectOrigins check, so a value that validates is one validateRedirect keeps and a legal
 * Location header.
 */
const REDIRECT_TARGET_LIMITS =
  "a relative path starting with exactly one / (not // or /\\), with no backslash, only visible ASCII characters (U+0021 to U+007E; percent-encode any other character) and no . or .. segment before any ? or #, plain or written with %2e or %2E, or an absolute http or https URL with no user name or password, written exactly as a URL parser writes it back (lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded; a bare origin may leave out the final /), whose origin is in allowedRedirectOrigins; no spaces, other whitespace or control characters; at most 2,048 characters";

function rateLimitSettings(): SettingDefinition[] {
  return RATE_LIMIT_BUCKETS.flatMap((b): SettingDefinition[] => [
    {
      name: `rateLimits.${b.bucket}.limit`,
      type: "integer",
      required: false,
      default: b.limit,
      min: 1,
      max: 1_000_000,
      defaultText: String(b.limit),
      limitsText: "a whole number from 1 to 1000000",
      doc: `Requests allowed per window in the \`${b.bucket}\` bucket. ${b.doc}`,
      sources: ["ARC-0004", "ARC-0011", "REQ-0019", "REQ-0055"],
    },
    {
      name: `rateLimits.${b.bucket}.windowSeconds`,
      type: "integer",
      required: false,
      default: b.windowSeconds,
      min: 1,
      max: DAY,
      defaultText: String(b.windowSeconds),
      limitsText: "a whole number from 1 to 86400 (1 day)",
      doc: `Length in seconds of the fixed window of the \`${b.bucket}\` bucket; \`rateLimits.${b.bucket}.limit\` says what the bucket counts.`,
      sources: ["ARC-0004", "ARC-0011", "REQ-0019", "REQ-0055"],
    },
  ]);
}

const SETTING_LIST: readonly SettingDefinition[] = [
  {
    name: "publicUrl",
    type: "string",
    format: "publicUrl",
    required: true,
    defaultText: "none (required)",
    limitsText:
      "an absolute http or https URL in its normal form (lower-case scheme and host, no default port, no dot segments) with no query, fragment or user name, whose path equals basePath; http needs cookies.devMode; at most 256 characters",
    doc: "The absolute URL the browser uses for the auth endpoints: the origin plus `basePath`, for example `https://app.example.com/auth`. Used exactly as the token issuer (`iss`), the base of each provider callback (`{publicUrl}/{id}/callback`) and the JWKS location (`{publicUrl}/.well-known/jwks.json`), so it must be written exactly as a URL parser would write it back: the origin followed by the path and nothing else.",
    sources: ["ARC-0004", "REQ-0046", "REQ-0055"],
  },
  {
    name: "basePath",
    type: "string",
    format: "basePath",
    required: false,
    default: "/auth",
    defaultText: "/auth",
    limitsText:
      "one or more /segments of letters, digits and . _ ~ - (the pattern ^(/[A-Za-z0-9._~-]+)+$), with no trailing /, no percent-encoding and no . or .. segment",
    doc: "The path under which the auth endpoints are served; the refresh cookie's `Path`. Only unreserved URL characters are allowed, so the value can be written into the cookie's `Path` attribute unchanged and cannot add another attribute such as `Domain` or `SameSite`.",
    sources: ["ARC-0004", "REQ-0055", "REQ-0042"],
  },
  {
    name: "appId",
    type: "string",
    format: "appId",
    required: false,
    derivedDefault: "publicUrlOrigin",
    defaultText: "the origin of publicUrl",
    limitsText: "a non-empty string of at most 256 characters with no control characters",
    doc: "The audience (`aud`) written into and checked on every access token.",
    sources: ["ARC-0004", "REQ-0055", "REQ-0010"],
  },
  {
    name: "appName",
    type: "string",
    format: "appName",
    required: false,
    derivedDefault: "none",
    defaultText: "none (the host name of publicUrl is shown)",
    limitsText: "text of 1 to 64 characters with no control character",
    doc: "The app's name as people see it: in the header, heading, subject and button of every email Evo Auth sends, and in the title of the page a sign-in link opens (\"Sign in to {appName}\"). The browser receives it in `publicConfig`. While it is unset the host name of `publicUrl` is shown instead, such as `app.example.com`.",
    sources: ["REQ-0159", "REQ-0163"],
  },
  {
    name: "cookies.prefix",
    type: "string",
    format: "cookiePrefix",
    required: false,
    default: "evo",
    defaultText: "evo",
    limitsText: "lower-case letters and digits, at least one",
    doc: "The prefix of every cookie name, for example `__Host-evo_session`.",
    sources: ["ARC-0004", "REQ-0042", "REQ-0055"],
  },
  {
    name: "cookies.devMode",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true only when publicUrl is http on a loopback host (localhost, 127.0.0.0/8 or [::1])",
    doc: "Development cookie mode: drops the `__Host-` and `__Secure-` prefixes and the `Secure` flag so cookies work on `http://localhost`. Never for production.",
    sources: ["ARC-0004", "REQ-0042", "REQ-0055"],
  },
  {
    name: "allowedOrigins",
    type: "string[]",
    format: "origin",
    required: false,
    derivedDefault: "publicUrlOriginList",
    defaultText: "[the origin of publicUrl]",
    limitsText: "exact http or https origins (scheme, host and port only), no wildcards",
    doc: "Origins whose POST requests are accepted; the CSRF check. Separate from `allowedRedirectOrigins`.",
    sources: ["ARC-0004", "REQ-0017", "REQ-0055"],
  },
  {
    name: "allowedRedirectOrigins",
    type: "string[]",
    format: "origin",
    required: false,
    derivedDefault: "publicUrlOriginList",
    defaultText: "[the origin of publicUrl]",
    limitsText: "exact http or https origins (scheme, host and port only), no wildcards or patterns",
    doc: "Origins an absolute redirect may point to after sign-in. Any other redirect falls back to `afterSignInUrl`.",
    sources: ["ARC-0004", "REQ-0016", "REQ-0055"],
  },
  {
    name: "afterSignInUrl",
    type: "string",
    format: "redirectTarget",
    required: false,
    default: "/",
    defaultText: "/",
    limitsText: REDIRECT_TARGET_LIMITS,
    doc: "Where the browser goes after sign-in when no valid redirect was given.",
    sources: ["ARC-0004", "REQ-0016", "REQ-0055"],
  },
  {
    name: "afterSignOutUrl",
    type: "string",
    format: "redirectTarget",
    required: false,
    default: "/",
    defaultText: "/",
    limitsText: REDIRECT_TARGET_LIMITS,
    doc: "Where the browser goes after sign-out.",
    sources: ["ARC-0004", "REQ-0016", "REQ-0055"],
  },
  {
    name: "signInUrl",
    type: "string",
    format: "redirectTarget",
    required: false,
    default: "/sign-in",
    defaultText: "/sign-in",
    limitsText: REDIRECT_TARGET_LIMITS,
    doc: "The app's sign-in page. Failed navigation requests redirect here with `error=<code>`.",
    sources: ["ARC-0004", "ARC-0026", "REQ-0016", "REQ-0055"],
  },
  {
    name: "session.lifetimeSeconds",
    type: "integer",
    required: false,
    default: 30 * DAY,
    min: 3_600,
    max: 400 * DAY,
    defaultText: "2592000 (30 days)",
    limitsText: "a whole number from 3600 to 34560000 (1 hour to 400 days, the browsers' cookie limit)",
    doc: "How long a session lasts from sign-in; the refresh cookie's lifetime.",
    sources: ["ARC-0004", "REQ-0055", "REQ-0042"],
  },
  {
    name: "accessToken.lifetimeSeconds",
    type: "integer",
    required: false,
    default: 300,
    min: 60,
    max: 900,
    defaultText: "300 (5 minutes)",
    limitsText: "a whole number from 60 to 900 (1 to 15 minutes)",
    doc: "How long an access token (JWT) is valid.",
    sources: ["ARC-0004", "REQ-0055", "REQ-0010"],
  },
  {
    name: "clockSkewSeconds",
    type: "integer",
    required: false,
    default: 5,
    min: 0,
    max: 60,
    defaultText: "5",
    limitsText: "a whole number from 0 to 60",
    doc: "Clock skew allowed when checking a token's `exp` and `nbf`.",
    sources: ["ARC-0004", "REQ-0069", "REQ-0055"],
  },
  {
    name: "refresh.reuseGraceSeconds",
    type: "integer",
    required: false,
    default: 30,
    min: 0,
    max: 60,
    defaultText: "30",
    limitsText: "a whole number from 0 to 60",
    doc: "How long the immediately previous refresh token may be exchanged again, for concurrent reloads and lost responses. 0 turns the window off: then a lost response, a double reload or restored tabs each end the session and cost a sign-in.",
    sources: ["ARC-0004", "REQ-0066", "REQ-0055"],
  },
  {
    name: "reverification.maxAgeSeconds",
    type: "integer",
    required: false,
    default: 600,
    min: 60,
    max: 3_600,
    defaultText: "600 (10 minutes)",
    limitsText: "a whole number from 60 to 3600 (1 minute to 1 hour)",
    doc: "How recent the session's last provider confirmation must be for account deletion.",
    sources: ["ARC-0004", "ARC-0037", "REQ-0055"],
  },
  ...rateLimitSettings(),
  {
    name: "authEvents.retentionSeconds",
    type: "integer",
    required: false,
    default: 90 * DAY,
    min: DAY,
    max: 400 * DAY,
    defaultText: "7776000 (90 days)",
    limitsText: "a whole number from 86400 to 34560000 (1 to 400 days)",
    doc: "How long an auth event row is kept: each row's `expiresAt` is set when it is written, to its time plus this value, and a batched sweep removes expired rows. Changing the setting rewrites neither the auth event rows already written nor the `purgeAt` of session rows already written; they keep the values set when they were written.",
    sources: ["ARC-0004", "ARC-0014", "REQ-0021", "REQ-0055"],
  },
  {
    name: "admins.userIds",
    type: "string[]",
    format: "userId",
    required: false,
    derivedDefault: "emptyList",
    defaultText: "[] (no admins: every admin route answers 404)",
    limitsText: "a list of user ids, each of 1 to 64 printable ASCII characters (U+0021 to U+007E)",
    doc: "The user ids of the admins, checked on the server on every request to the admin routes under `{basePath}/admin/`. With the list empty those routes do not exist and answer 404 for every method; a user whose id is not listed gets the same 404. Admin status is never read from a token, and the list never reaches the browser. Changing it needs a deploy. A signed-in user can read their own id as `user.id` in the answer of `GET {basePath}/me`.",
    sources: ["ARC-0004", "ARC-0046", "REQ-0098"],
  },
  {
    name: "hub.enabled",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText:
      "true or false; true needs an appId that is not a URL origin, such as my-hub, and a publicUrl whose host does not end in a dot",
    doc: "Hub mode: this deployment also becomes a small OpenID provider that other Evo Auth apps sign in through, so each sign-in provider is set up once. Off by default, and with it off nothing changes. With it on, `appId` must be set to a name that is not a URL origin, so the hub's own access tokens and the id_tokens it gives apps never share an audience, and the host of `publicUrl` must not end in a dot, so the hub's own origin has one spelling. With more than one provider in `providers`, a person signing in at the hub picks one on the hub's sign-in page. It adds the routes `GET {basePath}/oidc/authorize`, `POST {basePath}/oidc/token` and `GET {basePath}/.well-known/openid-configuration`.",
    sources: ["ARC-0050", "REQ-0105", "REQ-0112"],
  },
  {
    name: "hub.allowedClients",
    type: "string[]",
    format: "hubClient",
    required: false,
    derivedDefault: "emptyList",
    defaultText: "[] (no site may use the hub)",
    limitsText:
      "a list of entries, each an exact callback address written as a URL parser writes it back, with a path other than / and no query, fragment, user information or dot at the end of the host: on an https origin or an http origin on localhost or 127.0.0.1; https://*.<parent>/<path> where <parent> is the host of publicUrl without its first label, publicUrl is https and <parent> has two labels or more, and the star stands for exactly one label (no port); or http://localhost/<path> or http://127.0.0.1/<path>, which match that host on any port. An origin alone is refused",
    doc: "The sites that may sign in through the hub, by the exact callback address the hub sends each one's code to. An app's client id is its own origin and it has no secret; its entry here is its callback address, `{publicUrl}/{provider id}/callback`, such as `https://notes.example.com/auth/evo/callback` for an app using `evoHub()` with its default id, which `evo-auth check` on the app prints. The hub accepts a sign-in request only from a client an entry matches, sends its code only to that entry's address exactly (no other path, no added query, no trailing slash), and never accepts its own origin, whatever the list says. A wildcard may cover only the hub's own parent domain: for a hub at `https://auth.example.com`, `https://*.example.com/auth/evo/callback` is accepted and matches `https://notes.example.com/auth/evo/callback`, and every other site is listed exactly. Use a wildcard only for a domain you own: on a shared hosting name, such as a hub at `https://my-hub.vercel.app` listing `https://*.vercel.app`, it lets every app anyone hosts there sign in through the hub, and `evo-auth check` warns about every wildcard. Empty by default, which refuses every site: without the list any site could use the hub's provider apps to sign people in and receive their identity. Read only when `hub.enabled` is true.",
    sources: ["ARC-0050", "REQ-0106", "REQ-0112"],
  },
  {
    name: "passkeys.enabled",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false",
    doc: "Passkeys: a signed-in user can add a passkey (WebAuthn) from their profile, then sign in or confirm their identity with it. Off by default, and with it off nothing changes. A passkey is added to an existing account after a recent confirmation, like linking a provider account, unless `passkeys.signUp` is on, when a new person can also sign up with an email address and a passkey. A user's accounts and passkeys count together as their ways to sign in, so the last one cannot be removed, by the user or by an admin.",
    sources: ["ARC-0073", "REQ-0128"],
  },
  {
    name: "passkeys.signUp",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false",
    doc: "Passkey sign-up: a new person can sign up with an email address and a passkey, and never sets a password. The address is proved first by an emailed code, or a link while `emailAuth.link` is on, and the account is created only in the step that stores the passkey, so a half-finished sign-up leaves no account behind. Adds `POST {basePath}/passkeys/sign-up/start`, `/passkeys/sign-up/options` and `/passkeys/sign-up/verify`. Needs `passkeys.enabled`, `emailAuth.signUp` (so one switch still stops every kind of sign-up), `email.sender`, and at least one of `emailAuth.code`, `emailAuth.link` and `emailAuth.password`, so a person who signed up this way has a way back by email if the passkey is lost. Off by default.",
    sources: ["ARC-0125", "REQ-0193"],
  },
  {
    name: "passkeys.rpId",
    type: "string",
    format: "rpId",
    required: false,
    derivedDefault: "publicUrlHostname",
    defaultText: "the host name of publicUrl",
    limitsText:
      "a lower-case host name that equals the host name of publicUrl or is a parent domain of it (a suffix after a dot) with at least two labels; a parent domain only when the host of publicUrl is a name, not an IP address; at most 253 characters",
    doc: "The relying party id passkeys are bound to. The browser lets a passkey be used only on this host name and the ones under it, so set it to a parent domain, such as `example.com` for a `publicUrl` at `https://auth.example.com/auth`, only when passkeys made here must also work on its other subdomains. Changing it later makes every passkey already added unusable. Checked at start-up whenever it is set, and used only when `passkeys.enabled` is true.",
    sources: ["ARC-0073", "REQ-0128"],
  },
  {
    name: "organizations.enabled",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs organizations.invitationUrl",
    doc: "Organisations: groups of the app's users, each member with a role from `organizations.roles`. Off by default, and with it off nothing changes. Every organisation keeps at least one member whose role holds `org:memberships:manage`, so a change of role, a removal or a leaving that would leave none is refused, whoever asks.",
    sources: ["ARC-0082", "REQ-0137"],
  },
  {
    name: "organizations.roles",
    type: "Record<string, Role>",
    required: false,
    derivedDefault: "defaultRoles",
    defaultText:
      "{ admin: { label: \"Admin\", permissions: the five system permissions }, member: { label: \"Member\", permissions: [\"org:memberships:read\"] } }",
    limitsText:
      "an object mapping each role key (a lower-case letter, then lower-case letters, digits, - and _, at most 32 characters) to { label, permissions }: a label of 1 to 64 characters with no control character, and a list of at most 32 different permissions, each one of the five system permissions (org:profile:manage, org:profile:delete, org:memberships:read, org:memberships:manage, org:invitations:manage) or an app permission feature:action in lower-case letters, digits, - and _, each part starting with a letter, neither part org, at most 48 characters; at least one role",
    doc: "The roles a member of an organisation can have and what each may do. Core checks the five system permissions; an app checks its own `feature:action` permissions. Roles live here, not in the database, so a change takes effect at the next deploy: a membership whose role is no longer listed holds no permissions until it is given another, and `evo-auth-server check` reports such memberships. Both `evo-auth check` and `evo-auth-server check` print a fingerprint of the roles, so two configs, such as the issuer's and a verifier's, can be compared by it. While organisations are on, each role's key and label reach the browser in `publicConfig`, so labels are public: a signed-out visitor can see them. Permissions are never sent there.",
    sources: ["ARC-0082", "REQ-0139"],
  },
  {
    name: "organizations.creatorRole",
    type: "string",
    format: "roleKey",
    required: false,
    default: "admin",
    defaultText: "admin",
    limitsText: "a key of organizations.roles whose role holds org:memberships:manage",
    doc: "The role the user who creates an organisation is given. It must hold `org:memberships:manage`, so every organisation starts with a member who can manage its members.",
    sources: ["ARC-0082", "REQ-0138"],
  },
  {
    name: "organizations.creation",
    type: "string",
    format: "organizationCreation",
    required: false,
    default: "anyone",
    defaultText: "anyone",
    limitsText: "anyone or admins",
    doc: "Who may create an organisation: `anyone` signed in, or `admins`, the users in `admins.userIds`. The server API may create one for any user either way. Creations are counted per user in the `organization_create` rate-limit bucket.",
    sources: ["ARC-0082", "REQ-0138"],
  },
  {
    name: "organizations.invitationUrl",
    type: "string",
    format: "redirectTarget",
    required: false,
    derivedDefault: "none",
    defaultText: "none (required while organizations.enabled is true)",
    limitsText: REDIRECT_TARGET_LIMITS,
    doc: "The page of the app where a person opens an invitation link to join an organisation: an invitation's link is this address with the invitation token added. Required while `organizations.enabled` is true.",
    sources: ["ARC-0082", "REQ-0143"],
  },
  {
    name: "email.sender",
    type: "EmailSender",
    required: false,
    derivedDefault: "none",
    defaultText: "none (no email is sent)",
    limitsText: "a function (message, { signal, deadline }) => Promise<void>, or on Convex a reference to one of the app's actions, such as internal.email.send; required while any emailAuth setting is true",
    doc: "Sends the email Evo Auth writes: sign-in codes and links, the codes of sign-up, password reset and adding an address, the note to an address that already has an account, and invitations sent to an address. Core never sends mail itself and holds no mail account or key: the sender keeps those in its own closure. On Convex give a reference to one of the app's actions, which is run with `ctx.runAction` and passed the message as its arguments. A code or link is sent by the email job after the route that asks for it, such as `POST {basePath}/email/sign-in/code`, has answered, never during the request, so how long the answer takes cannot tell which addresses have accounts: the job decides whether the address gets a message, saves the hashes of what it sends, then calls the sender. On the Node server the job runs in the server's job runner; on Convex it is the app's own action, set up with two lines: `export const emailJob = createEmailJob(components.evoauth, { config })` in a file such as `convex/auth.ts`, and `registerRoutes(http, components.evoauth, { config, emailJob: internal.auth.emailJob })`. An invitation sent to an address is sent in the request, after the invitation is saved. An error the sender throws is logged as `email.send_failed` and is not retried, and the answer to the request does not change. A send is waited for at most 30 seconds: then the `signal` the sender was given is aborted and the send is logged as `email.send_failed`, with no retry, so a mail service that hangs holds up nothing behind it. A sender function is given `signal`, as on the Node server, and may pass it to its `fetch`. On Convex the app's sender action cannot be given a signal or be cancelled, so this is a limit of the Convex adapter: the action is passed `deadline` instead, the time in milliseconds since the epoch at which Evo Auth stops waiting, from which it can set its own request timeout. On Convex the email job runs at most once, so a storage failure inside it is not retried and that one message is lost; the person asks for a new code. The message holds `type`, `to`, `subject`, `text`, `html`, and `code`, `url` and `expiresAt` when it has them: the code and the link sign someone in, so the sender must not log them. The one sender that may is `devConsoleSender()`, for local development: it sends nothing and writes each message's code and link to the auth side's log, so a first sign-up needs no mail account. `validateConfig` refuses it unless `cookies.devMode` is on, and each send refuses unless the host says the auth side is local: `evo-auth-server` once `listen()` has bound a loopback address (never a handler the app mounts and serves with only `start()`), and the Convex adapter when the deployment's `CONVEX_CLOUD_URL` is on a loopback host (a local backend), since a cloud deployment made by `npx convex dev` runs the same config with devMode on. A host says so through the optional `localAuthSide` member of `auth.handler`'s and `auth.sendEmailChallenge`'s context. A refused send is logged as `email.send_failed`, with no code.",
    sources: ["ARC-0094", "REQ-0158"],
  },
  {
    name: "email.templates",
    type: "EmailTemplates",
    required: false,
    derivedDefault: "none",
    defaultText: "none (the built-in templates)",
    limitsText:
      "an object whose keys are message types (sign_in, sign_up, verify_address, reset_password, existing_account_notice, password_disabled, reverify, invitation), each an object of up to three functions subject, text and html, each taking the message's details and returning text",
    doc: "Replaces parts of the built-in messages: each function given replaces the part of the same name for that type and leaves the others. Every message keeps a plain-text part (empty text falls back to the built-in text) and the code never goes in the subject (a subject holding it falls back to the built-in subject). An html function must escape what it puts in the HTML.",
    sources: ["ARC-0094", "REQ-0159"],
  },
  {
    name: "emailAuth.code",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs email.sender",
    doc: "Sign-in by a 6-digit code sent by email, typed in the browser that asked for it. The code lasts 10 minutes, works once, and 5 wrong tries void it. Signing in by an emailed code is not NIST-grade (NIST SP 800-63B-4 does not allow email for out-of-band authentication); it is offered because most sign-in products offer it and anyone with the mailbox can already reset a password. Adds `POST {basePath}/email/sign-in/code` and `POST {basePath}/email/verify`.",
    sources: ["ARC-0095", "ARC-0097", "REQ-0160"],
  },
  {
    name: "emailAuth.link",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs email.sender",
    doc: "Sign-in by a link sent by email, to the app's `signInUrl` with `?evo_email_link=` and a token. It completes only in the browser that asked for it, and only when the page's button is pressed, so a mail scanner that opens links cannot use it up. It lasts 10 minutes and works once; with `emailAuth.code` on, the same message carries both. Adds `POST {basePath}/email/sign-in/code` and `POST {basePath}/email/verify-link`.",
    sources: ["ARC-0095", "ARC-0097", "REQ-0160"],
  },
  {
    name: "emailAuth.signUp",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs email.sender",
    doc: "Whether an email code or link may make a new account. Off: only an address that already has an email account gets a message, and an unknown address gets the same answer and no email. On: the code or link for an unknown address makes the user and the email account when it is used. Either way no account exists until the address is proven, and an email account is never joined to another account because the address matches.",
    sources: ["ARC-0099", "REQ-0165"],
  },
  {
    name: "emailAuth.password",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs email.sender and the EVO_AUTH_PASSWORD_PEPPER variable",
    doc: "Sign-in by email address and password. Passwords are hashed with PBKDF2-HMAC-SHA256 at 600,000 iterations and a pepper, `EVO_AUTH_PASSWORD_PEPPER`, which `evo-auth init` writes, with or without `--server`; if the pepper leaks, replacing it means every user resets their password. Adds `POST {basePath}/email/sign-in/password`, the reset by email (`POST {basePath}/email/reset/request` and `POST {basePath}/email/reset/complete`), setting or changing the password of a signed-in user (`POST {basePath}/email/password/change`), adding an address to a signed-in user (`POST {basePath}/email/add` and `POST {basePath}/email/add/verify`), and, with `emailAuth.signUp` on, `POST {basePath}/email/sign-up`, which makes nothing until the emailed code is used. 10 failed sign-ins in 15 minutes stop sign-in for the address for a while, and 100 in a row turn the password off until it is reset by email.",
    sources: ["ARC-0098", "ARC-0099", "ARC-0100", "ARC-0101", "ARC-0103", "REQ-0164"],
  },
  {
    name: "password.minLength",
    type: "integer",
    required: false,
    default: 15,
    min: 8,
    max: 128,
    defaultText: "15",
    limitsText: "a whole number from 8 to 128",
    doc: "The fewest characters a password may have, each Unicode code point counting as one; the most is 128. NIST SP 800-63B-4 asks for 15 when the password is the only factor and allows 8 when it is one of several. There are no composition rules. Applies only while `emailAuth.password` is true.",
    sources: ["ARC-0098", "ARC-0101", "REQ-0167"],
  },
  {
    name: "password.breachCheck",
    type: "boolean",
    required: false,
    default: true,
    defaultText: "true",
    limitsText: "true or false",
    doc: "Refuses a new password that appears in Have I Been Pwned's Pwned Passwords list. Only the first 5 hex characters of the password's SHA-1 leave the server, with padding asked for, and the service needs no account. When it cannot be reached the check is skipped and `password.breach_check_unavailable` is logged. Applies only while `emailAuth.password` is true.",
    sources: ["ARC-0098", "ARC-0101", "REQ-0167"],
  },
  {
    name: "usernames.enabled",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs emailAuth.password",
    doc: "Sign-in by username: a person with an email account may choose a username on their account page and sign in with it and their password where they would type their address. A username is a second name for the email account's password, not a new secret: 3 to 30 letters, digits, dots, dashes or underscores, lower-cased, starting and ending with a letter or digit, never all digits and never holding `@`, so one sign-in field takes either an address or a username. Adds `POST {basePath}/username/sign-in` and `POST {basePath}/account/username`, and `GET {basePath}/me` carries the name. `POST {basePath}/email/sign-up` takes an optional `username`, set when the code or link is verified if no one holds it by then; no answer before that says whether it is taken. Usernames are public: anyone willing to make accounts can learn which names are taken, and anyone who sees a username can use up that person's password to its 100-failure ceiling, which a reset by email clears. Off: both routes answer the generic 404, a sign-up that carries `username` is refused, and names already chosen stay stored and come back into force when it is turned on again. Needs `emailAuth.password`.",
    sources: ["ARC-0134", "ARC-0136", "ARC-0137", "ARC-0138", "REQ-0200", "REQ-0202"],
  },
  {
    name: "usernames.reserved",
    type: "string[]",
    format: "username",
    required: false,
    derivedDefault: "emptyList",
    defaultText: "[] (the built-in list only)",
    limitsText: "a list of at most 200 names, each passing the username rule",
    doc: "Names no one may choose, added to the built-in list: admin, administrator, root, system, support, help, security, staff, moderator, owner, api, auth, login, signin, signup, logout, settings, account, www, mail, null and undefined. Names are compared lower-cased with dots, dashes and underscores removed, so `ad.min` is reserved too. The list applies to new choices only: a name someone already holds stays theirs.",
    sources: ["ARC-0134", "REQ-0200"],
  },
  {
    name: "secondFactor.enabled",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs the EVO_AUTH_SECOND_FACTOR_KEY variable",
    doc: "Two-step sign-in: a signed-in user may turn on a second step for themselves, a 6-digit code from an authenticator app, with ten single-use backup codes for when the app is lost. Adds `POST {basePath}/second-factor/totp/start` and `/second-factor/totp/confirm` (turn it on, or replace the authenticator), `/second-factor/backup-codes/regenerate`, `/second-factor/remove`, and, with admins listed, `POST {basePath}/admin/user/second-factor/remove` for a person who has lost both. At sign-in, a user who has one gets no session from the first factor: it answers the pending step (JSON routes answer `secondFactor`; a provider's callback goes to `signInUrl` with `?evo_step=second_factor`) and `GET {basePath}/signin/second-factor`, `POST {basePath}/signin/second-factor/verify` (an authenticator code, a backup code or, with `passkeys.enabled`, a passkey) and `POST {basePath}/signin/second-factor/cancel` complete or end it within 10 minutes and 5 wrong attempts. A passkey sign-in is never asked for a second step. Each change needs a recent confirmation of identity, and a notice email goes to the user's email account when `email.sender` is set. The secrets are sealed under `EVO_AUTH_SECOND_FACTOR_KEY`. Off: the routes answer the generic 404 and a second factor already set up is not asked for; `evo-auth-server check` warns while users still have one.",
    sources: ["ARC-0111", "ARC-0119", "ARC-0122", "REQ-0179", "REQ-0188"],
  },
  {
    name: "secondFactor.required",
    type: "boolean",
    required: false,
    default: false,
    defaultText: "false",
    limitsText: "true or false; true needs secondFactor.enabled",
    doc: "Every user must have a second factor: one who has none is taken through setting up an authenticator during sign-in, before they get a session; a passkey also counts. A user may still turn their own second factor off, and is then taken through set-up at their next sign-in. NIST SP 800-63B-4 allows `password.minLength` 8 only when a second factor is required; the minimum does not change by itself.",
    sources: ["ARC-0111", "REQ-0179"],
  },
  {
    name: "providers",
    type: "Provider[]",
    required: true,
    defaultText: "none (required)",
    limitsText:
      "a list of plain provider objects whose own data members are a unique id (a lower-case letter, then 1 to 31 lower-case letters or digits), kind oauth2 or oidc, a label (non-empty text with no control character), the functions authorizationUrl, exchangeCode and fetchProfile, and optionally endpoints, a list of absolute https URLs with no user name, password, query or fragment (http on a loopback host needs cookies.devMode), and icon, { light, dark?, shape? }, light and dark each a data:image/svg+xml or data:image/png URI of at most 8192 characters and shape mark, square or full",
    doc: "The enabled sign-in providers, for example `[github()]`, or a provider object the app writes itself. Each provider's client id and secret are the variables `EVO_AUTH_{ID}_CLIENT_ID` and `EVO_AUTH_{ID}_CLIENT_SECRET`, with its id in upper case.",
    sources: ["ARC-0004", "ARC-0009", "ARC-0040", "ARC-0043", "REQ-0055", "REQ-0092", "REQ-0094"],
  },
];

export const SETTINGS: readonly SettingDefinition[] = Object.freeze(
  SETTING_LIST.map((setting) => Object.freeze({ ...setting, sources: Object.freeze([...setting.sources]) })),
);

/**
 * The members a provider object may have (ARC-0009, ARC-0040): the six it must have, and endpoints, the list of URLs
 * it talks to, and icon, the picture on its sign-in tile, which it may have. Any other member is refused, so no secret
 * can ride along.
 */
export const PROVIDER_MEMBERS = Object.freeze(["id", "kind", "label", "authorizationUrl", "exchangeCode", "fetchProfile", "endpoints", "icon"] as const);
export const PROVIDER_FUNCTIONS = Object.freeze(["authorizationUrl", "exchangeCode", "fetchProfile"] as const);
export const PROVIDER_KINDS = Object.freeze(["oauth2", "oidc"] as const);

/**
 * A provider id (ARC-0043): a lower-case letter, then 1 to 31 lower-case letters or digits. The id names the callback
 * path and, upper-cased, the provider's two credential variables, so it holds nothing a variable name cannot.
 */
export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9]{1,31}$/;

/** The two variables that hold one provider's client id and secret. */
export interface ProviderCredentialNames {
  readonly clientId: string;
  readonly clientSecret: string;
}

/**
 * The credential variables of the provider `id` (ARC-0043): EVO_AUTH_{ID}_CLIENT_ID and EVO_AUTH_{ID}_CLIENT_SECRET,
 * with the id upper-cased. The one place these names are made. A provider that computes its secret from a key of its
 * own names the secret's last part instead (apple(): PRIVATE_KEY, so EVO_AUTH_APPLE_PRIVATE_KEY). Throws a TypeError,
 * naming no value, for an id outside PROVIDER_ID_PATTERN or a secret part other than CLIENT_SECRET or PRIVATE_KEY.
 */
export function providerCredentialNames(id: string, secretPart: string = "CLIENT_SECRET"): ProviderCredentialNames {
  if (typeof id !== "string" || !PROVIDER_ID_PATTERN.test(id)) {
    throw new TypeError("providerCredentialNames: id must be a lower-case letter followed by 1 to 31 lower-case letters or digits");
  }
  if (secretPart !== "CLIENT_SECRET" && secretPart !== "PRIVATE_KEY") {
    throw new TypeError("providerCredentialNames: the secret part must be CLIENT_SECRET or PRIVATE_KEY");
  }
  const upper = id.toUpperCase();
  return Object.freeze({ clientId: `EVO_AUTH_${upper}_CLIENT_ID`, clientSecret: `EVO_AUTH_${upper}_${secretPart}` });
}

/** The roles fromEnv reads for (ARC-0031). */
export type EnvRole = "render" | "proxy" | "auth";

export interface EnvVariableDefinition {
  readonly name: string;
  /** Roles that read the variable. Empty for a variable the command line owns. */
  readonly roles: readonly EnvRole[];
  /** Roles that refuse to start without it. A provider's variables are required only when it is enabled. */
  readonly requiredIn: readonly EnvRole[];
  /**
   * Set when the evo-auth command line writes the variable and the library never reads it: no role reads it, none
   * requires it, and it does not belong in .env.example.
   */
  readonly ownedBy?: "command-line";
  /**
   * Set on the two rows that document the provider credential pattern (ARC-0043): "{id}", standing for each configured
   * provider's id. The name of such a row is the pattern, not a variable; providerCredentialNames makes the real names.
   */
  readonly provider?: "{id}";
  readonly secret: boolean;
  readonly purpose: string;
  /** The strength or format rule; null when the planning records state none. */
  readonly strength: string | null;
  readonly sources: readonly string[];
}

/** The names of the two pattern rows, as the reference shows them. */
export const PROVIDER_CLIENT_ID_PATTERN = "EVO_AUTH_{ID}_CLIENT_ID";
export const PROVIDER_CLIENT_SECRET_PATTERN = "EVO_AUTH_{ID}_CLIENT_SECRET";

export const ENV_VARIABLES: readonly EnvVariableDefinition[] = Object.freeze(
  (
    [
      {
        name: "EVO_AUTH_SECRET",
        roles: ["auth"],
        requiredIn: ["auth"],
        secret: true,
        purpose:
          "The master secret. Its decoded bytes are the HKDF input for every internal key: the client-address HMAC key, the sign-in cookie key and the refresh MAC key.",
        strength: "base64url text without padding that decodes to at least 32 bytes; generate 32 random bytes",
        sources: ["REQ-0056", "ARC-0031", "REQ-0033"],
      },
      {
        name: "EVO_AUTH_PROXY_SECRET",
        roles: ["proxy", "auth"],
        requiredIn: ["proxy"],
        secret: true,
        purpose:
          "Shared by the auth deployment and the app's proxy only. When set on the auth side, every request must carry it in `X-Evo-Proxy-Secret` and the client address is read only from `X-Evo-Client-IP`. The proxy role requires it. The auth role reads it when it is set and does not refuse to start without it, but on Convex, outside the development cookie mode, every auth route answers unavailable until it is set.",
        strength:
          "base64url text without padding that decodes to at least 32 bytes, the rule of EVO_AUTH_SECRET, and it must differ from EVO_AUTH_SECRET; fromEnv refuses it otherwise",
        sources: ["REQ-0056", "REQ-0045", "ARC-0031", "ARC-0012"],
      },
      {
        name: "EVO_AUTH_PASSWORD_PEPPER",
        roles: ["auth"],
        requiredIn: [],
        secret: true,
        purpose:
          "The pepper of every password hash: an HMAC-SHA256 over the PBKDF2 output is keyed by it, so a copy of the database alone cannot be used to guess passwords. Required while `emailAuth.password` is true; createAuth refuses to start without it. It is its own variable, not derived from EVO_AUTH_SECRET, which can be replaced. If it leaks, replacing it means every user resets their password.",
        strength:
          "base64url text without padding that decodes to at least 32 bytes, the rule of EVO_AUTH_SECRET, and it must differ from EVO_AUTH_SECRET; generate 32 random bytes",
        sources: ["REQ-0166", "ARC-0098", "ARC-0100", "ARC-0031"],
      },
      {
        name: "EVO_AUTH_SECOND_FACTOR_KEY",
        roles: ["auth"],
        requiredIn: [],
        secret: true,
        purpose:
          "The key every authenticator secret and every backup code is sealed under, through an HKDF label of its own. Required while `secondFactor.enabled` is true; createAuth refuses to start without it, and with the setting off nothing reads it. It is its own variable, not derived from EVO_AUTH_SECRET, so replacing the master secret does not lock anyone out. To replace this key without locking anyone out, set EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS to its old value first and run the reseal (docs/rotating-secrets.md).",
        strength:
          "base64url text without padding that decodes to at least 32 bytes, the rule of EVO_AUTH_SECRET, and it must differ from EVO_AUTH_SECRET and from EVO_AUTH_PASSWORD_PEPPER; generate 32 random bytes",
        sources: ["REQ-0179", "ARC-0111", "ARC-0031"],
      },
      {
        name: "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS",
        roles: ["auth"],
        requiredIn: [],
        secret: true,
        purpose:
          "The second-factor key being replaced, set only while the key is rotated: authenticator secrets and backup codes sealed under it still open, each successful use moves that user's values to EVO_AUTH_SECOND_FACTOR_KEY, and the reseal moves the rest. Read only while `secondFactor.enabled` is true, and by the reseal whatever the setting. Remove it once the reseal reports 0 and 0; `evo-auth check` and `evo-auth-server check` warn while it is set.",
        strength:
          "the rule of EVO_AUTH_SECOND_FACTOR_KEY: base64url text without padding that decodes to at least 32 bytes, different from EVO_AUTH_SECRET and from EVO_AUTH_PASSWORD_PEPPER; it may equal EVO_AUTH_SECOND_FACTOR_KEY while the rotation starts",
        sources: ["REQ-0210", "ARC-0111", "ARC-0031"],
      },
      {
        name: "EVO_AUTH_SIGNING_KEY",
        roles: ["auth"],
        requiredIn: ["auth"],
        secret: true,
        purpose: "The active private signing key for access tokens. Its `kid` is recomputed as the RFC 7638 thumbprint.",
        strength: "an ES256 (P-256) private key as a JWK whose public part is in EVO_AUTH_PUBLIC_KEYS",
        sources: ["REQ-0011", "ARC-0007", "ARC-0031"],
      },
      {
        name: "EVO_AUTH_STAGED_SIGNING_KEY",
        roles: [],
        requiredIn: [],
        ownedBy: "command-line",
        secret: true,
        purpose:
          "The private key `evo-auth keys rotate` stages, until `evo-auth keys activate <kid>` makes it `EVO_AUTH_SIGNING_KEY`. After activation it holds the previous signing key, so the printed rollback command works until that key's `removeAfter`. No library role reads it, and it is never sent to a deployment.",
        strength: null,
        sources: ["ARC-0004", "ARC-0023", "ARC-0031"],
      },
      {
        name: "EVO_AUTH_PUBLIC_KEYS",
        roles: ["render", "auth"],
        requiredIn: ["render", "auth"],
        secret: false,
        purpose:
          "The public key set: the active key plus any retiring ones, each retiring key with a removeAfter time. Published at `{publicUrl}/.well-known/jwks.json`.",
        strength: "a JSON list of ES256 (P-256) public JWKs that contains the active key",
        sources: ["REQ-0011", "ARC-0007", "ARC-0031"],
      },
      {
        name: PROVIDER_CLIENT_ID_PATTERN,
        roles: ["auth"],
        requiredIn: ["auth"],
        provider: "{id}",
        secret: false,
        purpose:
          "The client id of the OAuth app registered with one provider. `{ID}` is the provider's id in upper case, so `github()` reads `EVO_AUTH_GITHUB_CLIENT_ID` and a provider with id `acme` reads `EVO_AUTH_ACME_CLIENT_ID`. Required for each provider in `providers`, read only for those.",
        strength: null,
        sources: ["REQ-0056", "REQ-0094", "ARC-0009", "ARC-0031", "ARC-0043"],
      },
      {
        name: PROVIDER_CLIENT_SECRET_PATTERN,
        roles: ["auth"],
        requiredIn: ["auth"],
        provider: "{id}",
        secret: true,
        purpose:
          "The client secret of the OAuth app registered with one provider. `{ID}` is the provider's id in upper case, so `github()` reads `EVO_AUTH_GITHUB_CLIENT_SECRET` and a provider with id `acme` reads `EVO_AUTH_ACME_CLIENT_SECRET`. Required for each provider in `providers`, read only for those.",
        strength: null,
        sources: ["REQ-0056", "REQ-0094", "ARC-0009", "ARC-0031", "ARC-0043"],
      },
    ] satisfies EnvVariableDefinition[]
  ).map((variable) =>
    Object.freeze({
      ...variable,
      roles: Object.freeze([...variable.roles]),
      requiredIn: Object.freeze([...variable.requiredIn]),
      sources: Object.freeze([...variable.sources]),
    }),
  ),
);

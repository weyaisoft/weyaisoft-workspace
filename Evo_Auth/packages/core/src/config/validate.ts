// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0019 REQ-0021 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0056 REQ-0066 REQ-0069 ARC-0004 ARC-0026 IMP-0007
// The hand-written start-up validator (ARC-0004, REQ-0055). It reads only the definition table, refuses unknown
// keys, wrong types and out-of-range values, and names the setting and what is wrong, never the value. The result
// is a new, deeply frozen object; the caller's object is not changed.
import {
  BASE_PATH_PATTERN,
  DEFAULT_ORGANIZATION_ROLES,
  MAX_APP_NAME_LENGTH,
  MAX_APP_PERMISSION_LENGTH,
  MAX_ROLE_LABEL_LENGTH,
  MAX_ROLE_PERMISSIONS,
  ORGANIZATION_CREATION_MODES,
  PROVIDER_FUNCTIONS,
  PROVIDER_ID_PATTERN,
  PROVIDER_KINDS,
  PROVIDER_MEMBERS,
  SETTINGS,
  isUserIdText,
  type OrganizationRole,
  type RateLimitBucket,
  type SettingDefinition,
} from "./definition.js";
import { isDevConsoleSender } from "../email/dev-console.js";
import { EMAIL_MESSAGE_TYPES, EMAIL_TEMPLATE_PARTS, type EmailSender, type EmailTemplate, type EmailTemplates } from "../email/message.js";
import { hubWildcardDomain, isOriginOnlyEntry, parseClientEntry } from "../hub/clients.js";
import { checkIcon } from "../providers/icon.js";
import { checkEndpoint } from "../providers/request.js";
import type { Provider } from "../providers/types.js";
import { checkRedirectTarget } from "../redirect/target.js";
import { ROLE_KEY_PATTERN, SYSTEM_PERMISSIONS } from "../storage/records.js";
import { MAX_RESERVED_USERNAMES, isUsername, normalizeUsername } from "../usernames/rule.js";

const USERNAME_RULE =
  "must pass the username rule: 3 to 30 of a-z, 0-9, dot, dash and underscore, starting and ending with a letter or digit, no two of dot, dash and underscore side by side, and not all digits";

/**
 * email.sender as the configuration holds it (ARC-0094): the app's function, or on Convex a reference to one of the app's
 * actions, an object core never calls, which registerRoutes runs with ctx.runAction.
 */
export type EmailSenderSetting = EmailSender | object;

/** A provider as the configuration holds it: the public Provider type (ARC-0040), under the name config exports. */
export type ConfigProvider = Provider;

export interface RateLimitInput {
  readonly limit?: number;
  readonly windowSeconds?: number;
}

/**
 * The object the developer writes and passes to createAuth. The logger is not part of it: it is createAuth's
 * optional third argument (ARC-0004), so a logger key here is refused as an unknown key.
 */
export interface AuthConfigInput {
  readonly publicUrl: string;
  readonly basePath?: string;
  readonly appId?: string;
  readonly appName?: string;
  readonly cookies?: { readonly prefix?: string; readonly devMode?: boolean };
  readonly allowedOrigins?: readonly string[];
  readonly allowedRedirectOrigins?: readonly string[];
  readonly afterSignInUrl?: string;
  readonly afterSignOutUrl?: string;
  readonly signInUrl?: string;
  readonly session?: { readonly lifetimeSeconds?: number };
  readonly accessToken?: { readonly lifetimeSeconds?: number };
  readonly clockSkewSeconds?: number;
  readonly refresh?: { readonly reuseGraceSeconds?: number };
  readonly reverification?: { readonly maxAgeSeconds?: number };
  readonly rateLimits?: { readonly [B in RateLimitBucket]?: RateLimitInput };
  readonly authEvents?: { readonly retentionSeconds?: number };
  readonly admins?: { readonly userIds?: readonly string[] };
  readonly hub?: { readonly enabled?: boolean; readonly allowedClients?: readonly string[] };
  readonly passkeys?: { readonly enabled?: boolean; readonly signUp?: boolean; readonly rpId?: string };
  readonly organizations?: {
    readonly enabled?: boolean;
    readonly roles?: { readonly [role: string]: OrganizationRole };
    readonly creatorRole?: string;
    readonly creation?: "anyone" | "admins";
    readonly invitationUrl?: string;
  };
  readonly email?: { readonly sender?: EmailSenderSetting; readonly templates?: EmailTemplates };
  readonly emailAuth?: { readonly password?: boolean; readonly code?: boolean; readonly link?: boolean; readonly signUp?: boolean };
  readonly password?: { readonly minLength?: number; readonly breachCheck?: boolean };
  readonly usernames?: { readonly enabled?: boolean; readonly reserved?: readonly string[] };
  readonly secondFactor?: { readonly enabled?: boolean; readonly required?: boolean };
  readonly providers: readonly ConfigProvider[];
}

/** The validated, frozen configuration with every default filled in. It has no secret field. */
export interface AuthConfig {
  readonly publicUrl: string;
  readonly basePath: string;
  readonly appId: string;
  /** The app's name in emails and on the link landing; null until given, when the host name of publicUrl is shown. */
  readonly appName: string | null;
  readonly cookies: { readonly prefix: string; readonly devMode: boolean };
  readonly allowedOrigins: readonly string[];
  readonly allowedRedirectOrigins: readonly string[];
  readonly afterSignInUrl: string;
  readonly afterSignOutUrl: string;
  readonly signInUrl: string;
  readonly session: { readonly lifetimeSeconds: number };
  readonly accessToken: { readonly lifetimeSeconds: number };
  readonly clockSkewSeconds: number;
  readonly refresh: { readonly reuseGraceSeconds: number };
  readonly reverification: { readonly maxAgeSeconds: number };
  readonly rateLimits: { readonly [B in RateLimitBucket]: { readonly limit: number; readonly windowSeconds: number } };
  readonly authEvents: { readonly retentionSeconds: number };
  readonly admins: { readonly userIds: readonly string[] };
  readonly hub: { readonly enabled: boolean; readonly allowedClients: readonly string[] };
  /**
   * Passkeys (ARC-0073): off by default; rpId is always set, to publicUrl's host name unless the config gave one. signUp
   * (ARC-0125) lets a new person sign up with an email address and a passkey; off by default.
   */
  readonly passkeys: { readonly enabled: boolean; readonly signUp: boolean; readonly rpId: string };
  /**
   * Organisations (ARC-0082): off by default. `roles` holds each role key with its label and permissions;
   * `invitationUrl` is null until it is given, and must be given while organisations are on.
   */
  readonly organizations: {
    readonly enabled: boolean;
    readonly roles: { readonly [role: string]: OrganizationRole };
    readonly creatorRole: string;
    readonly creation: "anyone" | "admins";
    readonly invitationUrl: string | null;
  };
  /** Email (ARC-0094): the app's sender and template overrides, each null until given. */
  readonly email: { readonly sender: EmailSenderSetting | null; readonly templates: EmailTemplates | null };
  /**
   * Sign-in by email password, code and link, and whether they may make an account (ARC-0095, ARC-0098, ARC-0099): each
   * off by default.
   */
  readonly emailAuth: { readonly password: boolean; readonly code: boolean; readonly link: boolean; readonly signUp: boolean };
  /** The password rules (ARC-0098, ARC-0101), read only while emailAuth.password is true. */
  readonly password: { readonly minLength: number; readonly breachCheck: boolean };
  /**
   * Sign-in by username (ARC-0134, review 18 section 2): off by default, and needs emailAuth.password. `reserved` holds
   * the names usernames.reserved adds to the built-in list, each passing the username rule; empty by default.
   */
  readonly usernames: { readonly enabled: boolean; readonly reserved: readonly string[] };
  /**
   * Two-step sign-in (ARC-0111, REQ-0179): `enabled` lets users turn on a second factor; `required` makes everyone have
   * one, and needs `enabled`. Both off by default.
   */
  readonly secondFactor: { readonly enabled: boolean; readonly required: boolean };
  readonly providers: readonly ConfigProvider[];
}

export interface ConfigIssue {
  /** The setting's dotted name, with [index] for list items. */
  readonly setting: string;
  /** What is wrong, in words that never include the value. */
  readonly problem: string;
}

export type ConfigCheck =
  | { readonly ok: true; readonly config: AuthConfig }
  | { readonly ok: false; readonly issues: readonly ConfigIssue[] };

/** Thrown by validateConfig. Its message and issues name settings and problems only. */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(`Invalid evo-auth configuration: ${issues.map((i) => `${i.setting}: ${i.problem}`).join("; ")}`);
    this.issues = Object.freeze(issues.map((i) => Object.freeze({ ...i })));
  }
}

const LEAVES: ReadonlyMap<string, SettingDefinition> = new Map(SETTINGS.map((s) => [s.name, s]));
const GROUPS: ReadonlySet<string> = new Set(
  SETTINGS.flatMap((s) => {
    const parts = s.name.split(".");
    return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("."));
  }),
);

const SAFE_KEY = /^[A-Za-z0-9_$-]{1,64}$/;
const COOKIE_PREFIX = /^[a-z0-9]+$/;
const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const PATH_BASE = "http://base.invalid";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Copies an array by index into a new plain array, reading length and each item once, so the values checked are
 * the values stored (a custom iterator or a getter cannot hand over different ones). A hole makes it undefined.
 */
function copyList(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const length = value.length;
  const copy: unknown[] = [];
  for (let i = 0; i < length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) return undefined;
    copy.push(value[i]);
  }
  return copy;
}

/** True when the text holds a C0 control character or DEL. */
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

/** An unknown key is named only when it looks like a setting name; anything else is described, not printed. */
function displayKey(key: string): string {
  return SAFE_KEY.test(key) ? key : "(unreadable key)";
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/** True when the text parses as a URL with an origin of scheme, host and port, such as http or https gives. */
function isUrlOrigin(value: string): boolean {
  const url = parseUrl(value);
  return url !== undefined && url.origin !== "null";
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || LOOPBACK_V4.test(hostname);
}

type Problem = string | undefined;

function checkInteger(setting: SettingDefinition, value: unknown): Problem {
  if (typeof value !== "number") return `must be a number: ${setting.limitsText}`;
  if (!Number.isInteger(value)) return `must be a whole number: ${setting.limitsText}`;
  if ((setting.min !== undefined && value < setting.min) || (setting.max !== undefined && value > setting.max)) {
    return `is out of range: must be ${setting.limitsText}`;
  }
  return undefined;
}

/**
 * The longest publicUrl and appId, in characters. With a 64-character user id and the largest name and picture the
 * claim rules allow, the session cookie's Set-Cookie header then stays under 4,096 bytes (REQ-0010).
 */
const MAX_URL_OR_AUDIENCE_LENGTH = 256;
const TOO_LONG = `must be at most ${MAX_URL_OR_AUDIENCE_LENGTH} characters`;

function checkPublicUrl(value: string): Problem {
  if (value.length > MAX_URL_OR_AUDIENCE_LENGTH) return TOO_LONG;
  if (value.trim() !== value || hasControl(value) || /\s/.test(value)) {
    return "must not contain spaces or control characters";
  }
  const url = parseUrl(value);
  if (url === undefined) return "must be an absolute URL";
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must use https (or http with cookies.devMode)";
  if (value.includes("?")) return "must not have a query";
  if (value.includes("#")) return "must not have a fragment";
  if (url.username !== "" || url.password !== "") return "must not contain a user name or password";
  // A bare origin (the likeliest mistake) parses with the path "/".
  if (url.pathname === "/") return "its path must equal basePath";
  // Stored and used exactly as typed (iss, callback base, JWKS location), so it must already be the parsed form.
  if (value !== url.origin + url.pathname) {
    return "must be written in its normal form: lower-case scheme and host, no default port, no dot segments, the origin followed by the path";
  }
  if (!isBasePath(url.pathname)) return `its path must be ${BASE_PATH_RULE}`;
  return undefined;
}

const BASE_PATH_RULE =
  "one or more /segments of letters, digits and . _ ~ -, with no trailing /, no percent-encoding and no . or .. segment";

/** The allow-list, then the parsed form, so a . or .. segment (which the allow-list's characters permit) is refused. */
function isBasePath(value: string): boolean {
  return BASE_PATH_PATTERN.test(value) && new URL(value, PATH_BASE).pathname === value;
}

function checkBasePath(value: string): Problem {
  return isBasePath(value) ? undefined : `must be ${BASE_PATH_RULE}`;
}

function checkOrigin(value: string): Problem {
  if (value.includes("*")) return "must be an exact origin, not a wildcard or pattern";
  const url = parseUrl(value);
  if (url === undefined || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return "must be an exact http or https origin";
  }
  if (url.origin !== value) return "must be an exact origin (scheme, host and port only) with no path, query or trailing /";
  return undefined;
}

/**
 * The redirect module's rule for the text of a target (REQ-0016, ARC-0033), so every accepted value is one
 * validateRedirect would keep and a legal Location header. A relative path must also stay on this site; an absolute
 * target's origin is checked against allowedRedirectOrigins later, once that list is resolved.
 */
function checkRedirectSetting(value: string): Problem {
  const check = checkRedirectTarget(value);
  if (!check.ok) return check.problem;
  if (check.origin === undefined && new URL(value, PATH_BASE).origin !== PATH_BASE) return "must be a path on this site";
  return undefined;
}

function checkString(setting: SettingDefinition, value: string): Problem {
  switch (setting.format) {
    case "publicUrl":
      return checkPublicUrl(value);
    case "basePath":
      return checkBasePath(value);
    case "appId":
      return value === "" || value.length > MAX_URL_OR_AUDIENCE_LENGTH || hasControl(value) ? `must be ${setting.limitsText}` : undefined;
    case "appName":
      return isLabelText(value, MAX_APP_NAME_LENGTH) ? undefined : `must be ${setting.limitsText}`;
    case "cookiePrefix":
      return COOKIE_PREFIX.test(value) ? undefined : `must be ${setting.limitsText}`;
    case "redirectTarget":
      return checkRedirectSetting(value);
    case "origin":
      return checkOrigin(value);
    case "userId":
      return isUserIdText(value) ? undefined : "must be a user id of 1 to 64 printable ASCII characters (U+0021 to U+007E)";
    case "hubClient":
      if (parseClientEntry(value) !== undefined) return undefined;
      return isOriginOnlyEntry(value) ? HUB_CLIENT_ORIGIN_ONLY : HUB_CLIENT_RULE;
    case "rpId":
      return isHostName(value) ? undefined : RP_ID_RULE;
    case "roleKey":
      return ROLE_KEY_PATTERN.test(value) ? undefined : ROLE_KEY_RULE;
    case "organizationCreation":
      return (ORGANIZATION_CREATION_MODES as readonly string[]).includes(value) ? undefined : `must be ${setting.limitsText}`;
    case "username":
      return isUsername(normalizeUsername(value)) ? undefined : USERNAME_RULE;
    default:
      return undefined;
  }
}

/** A lower-case DNS name: labels of letters, digits and inner hyphens, at most 63 characters each, 253 in all. */
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

function isHostName(value: string): boolean {
  return HOST_NAME.test(value);
}

const RP_ID_RULE = "must be a lower-case host name: labels of letters, digits and hyphens separated by dots, at most 253 characters";

/** True when the host of a parsed URL is an IP address: an IPv6 literal or a dotted IPv4 address. */
function isIpHost(hostname: string): boolean {
  return hostname.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

/** One entry of hub.allowedClients in words (ARC-0050, review 14 section 16.3). */
const HUB_CLIENT_RULE =
  "must be an exact callback address, written as a URL parser writes it back, with a path and no query, fragment or user information: on an https origin or an http origin on localhost or 127.0.0.1, such as https://app.example.com/auth/evo/callback; https://*.<domain>/<path> with the star as the whole first label and no port; or http://localhost/<path> or http://127.0.0.1/<path>, which match that host on any port";

/** An origin-only entry of hub.allowedClients, the form before review 14 section 16.3, in words that quote no value. */
const HUB_CLIENT_ORIGIN_ONLY =
  "is a site's origin alone, and the hub now needs the exact callback address it sends codes to: the site's publicUrl followed by /<provider id>/callback, such as https://app.example.com/auth/evo/callback for an app using evoHub() with its default id; evo-auth check on that app prints it";

/** Where a wildcard entry may point, in words that quote no setting's value. */
const HUB_WILDCARD_RULE =
  "may use a wildcard only over the hub's own parent domain, the host of publicUrl without its first label, and only when publicUrl is https on a host whose parent has two labels or more (for a hub at https://auth.example.com, https://*.example.com/auth/evo/callback); list any other site by its exact callback address";

const ROLE_KEY_RULE = "must be a role key: a lower-case letter, then lower-case letters, digits, - and _, at most 32 characters";
const ROLE_LABEL_RULE = `must be text of 1 to ${MAX_ROLE_LABEL_LENGTH} characters with no control character`;
const PERMISSIONS_RULE = `must be a list of at most ${MAX_ROLE_PERMISSIONS} different permissions`;
const PERMISSION_RULE = `must be one of the five system permissions or an app permission feature:action of at most ${MAX_APP_PERMISSION_LENGTH} characters, each part a lower-case letter followed by lower-case letters, digits, - and _, and neither part org`;
/** An app permission (ARC-0082): feature:action, each part a lower-case letter then lower-case letters, digits, - and _. */
const APP_PERMISSION = /^([a-z][a-z0-9_-]*):([a-z][a-z0-9_-]*)$/;
const SYSTEM_PERMISSION_SET: ReadonlySet<string> = new Set(SYSTEM_PERMISSIONS);

/** True for a permission a role may hold: a system permission, or an app permission whose parts are not org. */
function isPermission(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (SYSTEM_PERMISSION_SET.has(value)) return true;
  if (value.length > MAX_APP_PERMISSION_LENGTH) return false;
  const parts = APP_PERMISSION.exec(value);
  return parts !== null && parts[1] !== "org" && parts[2] !== "org";
}

/** True for text of 1 to `max` code points with no control character (C0, DEL or C1) and no unpaired surrogate. */
function isLabelText(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  let count = 0;
  for (const character of value) {
    count += 1;
    const point = character.codePointAt(0) as number;
    if (count > max || point < 0x20 || (point >= 0x7f && point <= 0x9f) || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

/** True for a role label: 1 to 64 code points with no control character and no unpaired surrogate. */
function isRoleLabel(value: unknown): value is string {
  return isLabelText(value, MAX_ROLE_LABEL_LENGTH);
}

/** A fresh, unfrozen copy of the roles, built with defineProperty so no key reaches a prototype setter. */
function copyRoles(roles: { readonly [role: string]: OrganizationRole }): Record<string, OrganizationRole> {
  const copy: Record<string, OrganizationRole> = {};
  for (const key of Object.keys(roles)) {
    const role = roles[key] as OrganizationRole;
    Object.defineProperty(copy, key, { value: { label: role.label, permissions: [...role.permissions] }, enumerable: true, writable: true, configurable: true });
  }
  return copy;
}

/**
 * organizations.roles (ARC-0082): a plain object of at least one role, each key a role key and each value a plain
 * object of exactly label and permissions, its own data properties. Returns a new object holding new role objects, or
 * INVALID with every problem named by the role's key, which the grammar keeps to safe characters.
 */
function checkRoles(setting: SettingDefinition, value: unknown, issues: ConfigIssue[]): unknown {
  const record = readProvider(value);
  if (record === undefined) {
    issues.push({ setting: setting.name, problem: "must be a plain object mapping role keys to { label, permissions }" });
    return INVALID;
  }
  const before = issues.length;
  const keys = Object.keys(record);
  if (keys.length === 0) issues.push({ setting: setting.name, problem: "must hold at least one role" });
  const roles: Record<string, OrganizationRole> = {};
  for (const key of keys) {
    if (!ROLE_KEY_PATTERN.test(key)) {
      issues.push({ setting: `${setting.name}.${displayKey(key)}`, problem: ROLE_KEY_RULE });
      continue;
    }
    const at = `${setting.name}.${key}`;
    const role = readProvider(record[key]);
    if (role === undefined) {
      issues.push({ setting: at, problem: "must be a plain object holding label and permissions as data properties" });
      continue;
    }
    for (const member of Object.keys(role)) {
      if (member !== "label" && member !== "permissions") issues.push({ setting: `${at}.${displayKey(member)}`, problem: "is not a member of a role" });
    }
    const label = role["label"];
    if (!isRoleLabel(label)) issues.push({ setting: `${at}.label`, problem: ROLE_LABEL_RULE });
    const permissions = copyList(role["permissions"]);
    if (permissions === undefined || permissions.length > MAX_ROLE_PERMISSIONS || new Set(permissions).size !== permissions.length) {
      issues.push({ setting: `${at}.permissions`, problem: PERMISSIONS_RULE });
    } else {
      permissions.forEach((permission, index) => {
        if (!isPermission(permission)) issues.push({ setting: `${at}.permissions[${index}]`, problem: PERMISSION_RULE });
      });
    }
    if (isRoleLabel(label) && permissions !== undefined) {
      Object.defineProperty(roles, key, { value: { label, permissions: permissions as string[] }, enumerable: true, writable: true, configurable: true });
    }
  }
  return issues.length === before ? roles : INVALID;
}

/**
 * email.templates (ARC-0094): a plain object whose keys are message types, each a plain object of up to three functions
 * named subject, text and html, own data properties. Returns a new object of new template objects (functions by
 * reference), or INVALID with every problem named by the type and part.
 */
function checkTemplates(setting: SettingDefinition, value: unknown, issues: ConfigIssue[]): unknown {
  const record = readProvider(value);
  if (record === undefined) {
    issues.push({ setting: setting.name, problem: "must be a plain object mapping message types to { subject, text, html }" });
    return INVALID;
  }
  const before = issues.length;
  const templates: Record<string, EmailTemplate> = {};
  for (const type of Object.keys(record)) {
    if (!(EMAIL_MESSAGE_TYPES as readonly string[]).includes(type)) {
      issues.push({ setting: `${setting.name}.${displayKey(type)}`, problem: `is not a message type: one of ${EMAIL_MESSAGE_TYPES.join(", ")}` });
      continue;
    }
    const template = readProvider(record[type]);
    if (template === undefined) {
      issues.push({ setting: `${setting.name}.${type}`, problem: "must be a plain object holding subject, text and html functions as data properties" });
      continue;
    }
    const copy: Record<string, unknown> = {};
    for (const part of Object.keys(template)) {
      if (!(EMAIL_TEMPLATE_PARTS as readonly string[]).includes(part)) issues.push({ setting: `${setting.name}.${type}.${displayKey(part)}`, problem: "is not a part of a template: subject, text or html" });
      else if (typeof template[part] !== "function") issues.push({ setting: `${setting.name}.${type}.${part}`, problem: "must be a function" });
      else copy[part] = template[part];
    }
    Object.defineProperty(templates, type, { value: copy, enumerable: true, writable: true, configurable: true });
  }
  return issues.length === before ? templates : INVALID;
}

/** What checkLeaf returns for a value it refused. */
const INVALID: unique symbol = Symbol("invalid");

const NOT_PLAIN_PROVIDER = "must be a plain object whose members are own data properties, such as a provider factory returns";
const ENDPOINTS_RULE = "must be a list of absolute https URLs, or http URLs on a loopback host, with no user name, password, query or fragment";

/**
 * A provider's endpoints member (ARC-0040), when it has one: a new frozen list holding each URL, every one passing the
 * endpoint rule. Undefined when the list or any item breaks the rule. Whether loopback http is allowed is checked once
 * cookies.devMode is resolved.
 */
function copyEndpoints(value: unknown): readonly string[] | undefined {
  const list = copyList(value);
  if (list === undefined || !list.every((item) => checkEndpoint(item).ok)) return undefined;
  return Object.freeze(list as string[]);
}

/** Whether a checked provider copy lists an http endpoint on a loopback host. */
function hasLoopbackHttpEndpoint(provider: Record<string, unknown>): boolean {
  const endpoints = provider["endpoints"];
  return Array.isArray(endpoints) && endpoints.some((item) => {
    const check = checkEndpoint(item);
    return check.ok && check.loopbackHttp;
  });
}
const PROVIDER_ID_RULE = "must be a lower-case letter followed by 1 to 31 lower-case letters or digits";

/**
 * Reads a provider's members once, from own data properties of a plain object. A class instance or a getter is
 * refused: either could hand back a different value after validation. Undefined when refused. The record has no
 * prototype, so an own "__proto__" key is collected as a plain key (and refused as not a member) instead of
 * reaching the prototype setter.
 */
function readProvider(provider: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(provider)) return undefined;
  const record = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(provider)) {
    const descriptor = Object.getOwnPropertyDescriptor(provider, key);
    if (descriptor === undefined || !("value" in descriptor)) return undefined;
    record[key] = descriptor.value;
  }
  return record;
}

/**
 * Checks the provider list (ARC-0004, ARC-0040): every provider's generic shape, whichever way it was made, since an
 * object the app writes itself passes through no factory. Each refusal names the provider by its place in the list,
 * and by its id once the id is valid, which the grammar keeps to letters and digits. Returns a new list of new frozen
 * provider objects (functions by reference).
 */
function checkProviders(value: unknown, issues: ConfigIssue[]): unknown {
  const list = copyList(value);
  if (list === undefined) {
    issues.push({ setting: "providers", problem: "must be a list of provider objects" });
    return INVALID;
  }
  const before = issues.length;
  const firstAt = new Map<string, string>();
  const copies: Record<string, unknown>[] = [];
  list.forEach((provider: unknown, index) => {
    const at = `providers[${index}]`;
    const record = readProvider(provider);
    if (record === undefined) {
      issues.push({ setting: at, problem: NOT_PLAIN_PROVIDER });
      return;
    }
    const id = record["id"];
    const validId = typeof id === "string" && PROVIDER_ID_PATTERN.test(id);
    const named = validId ? ` (provider ${id})` : "";
    const refuse = (member: string, problem: string): void => {
      issues.push({ setting: `${at}${member}`, problem: `${problem}${named}` });
    };
    for (const key of Object.keys(record)) {
      if (!(PROVIDER_MEMBERS as readonly string[]).includes(key)) refuse(`.${displayKey(key)}`, "is not a provider member");
    }
    if (!validId) {
      refuse(".id", PROVIDER_ID_RULE);
    } else {
      const first = firstAt.get(id);
      if (first !== undefined) refuse(".id", `is already used by ${first}`);
      else firstAt.set(id, at);
    }
    if (!(PROVIDER_KINDS as readonly unknown[]).includes(record["kind"])) refuse(".kind", `must be ${PROVIDER_KINDS.join(" or ")}`);
    const label = record["label"];
    if (typeof label !== "string" || label === "" || hasControl(label)) {
      refuse(".label", "must be non-empty text with no control character");
    }
    for (const member of PROVIDER_FUNCTIONS) {
      if (typeof record[member] !== "function") refuse(`.${member}`, "must be a function");
    }
    // The list is copied, so freezing the config never freezes the app's own array, and a later change to it changes nothing.
    const copy: Record<string, unknown> = { ...record };
    if (Object.prototype.hasOwnProperty.call(record, "endpoints")) {
      const endpoints = copyEndpoints(record["endpoints"]);
      if (endpoints === undefined) refuse(".endpoints", ENDPOINTS_RULE);
      else copy["endpoints"] = endpoints;
    }
    // An icon is only ever an image source (review 14 section 15.1); undefined reads as no icon, so a spread can drop one.
    if (record["icon"] === undefined) {
      delete copy["icon"];
    } else {
      const icon = checkIcon(record["icon"]);
      if (icon.ok) copy["icon"] = icon.icon;
      else refuse(icon.member, icon.problem);
    }
    copies.push(Object.freeze(copy));
  });
  return issues.length === before ? copies : INVALID;
}

/** Checks one given value against its definition. Returns the value to store (a copy for lists), or INVALID. */
function checkLeaf(setting: SettingDefinition, value: unknown, issues: ConfigIssue[]): unknown {
  const fail = (problem: string, at = setting.name): typeof INVALID => {
    issues.push({ setting: at, problem });
    return INVALID;
  };
  switch (setting.type) {
    case "integer": {
      const problem = checkInteger(setting, value);
      return problem === undefined ? value : fail(problem);
    }
    case "boolean":
      return typeof value === "boolean" ? value : fail("must be true or false");
    case "string": {
      if (typeof value !== "string") return fail("must be a string");
      const problem = checkString(setting, value);
      return problem === undefined ? value : fail(problem);
    }
    case "string[]": {
      const list = copyList(value);
      if (list === undefined) return fail("must be a list of strings");
      let ok = true;
      list.forEach((item: unknown, index) => {
        const at = `${setting.name}[${index}]`;
        const problem = typeof item === "string" ? checkString(setting, item) : "must be a string";
        if (problem !== undefined) {
          fail(problem, at);
          ok = false;
        }
      });
      return ok ? list : INVALID;
    }
    case "Provider[]":
      return checkProviders(value, issues);
    case "Record<string, Role>":
      return checkRoles(setting, value, issues);
    case "EmailSender":
      // A function, or an object such as a Convex function reference; core calls only a function.
      return typeof value === "function" || (value !== null && typeof value === "object" && !Array.isArray(value)) ? value : fail(`must be ${setting.limitsText}`);
    case "EmailTemplates":
      return checkTemplates(setting, value, issues);
  }
}

/** Walks the input against the definition, collecting given values and refusing unknown keys. */
function walk(input: Record<string, unknown>, prefix: string, given: Map<string, unknown>, issues: ConfigIssue[]): void {
  for (const key of Object.keys(input)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    const value = input[key];
    const leaf = LEAVES.get(path);
    if (leaf !== undefined) {
      // A setting whose default is no value holds null until it is given, so a validated config checked again reads
      // its null as not given.
      if (value !== undefined && !(value === null && leaf.derivedDefault === "none")) given.set(path, value);
    } else if (GROUPS.has(path)) {
      if (value === undefined) continue;
      if (isPlainObject(value)) walk(value, path, given, issues);
      else issues.push({ setting: path, problem: "must be an object" });
    } else {
      const shown = prefix === "" ? displayKey(key) : `${prefix}.${displayKey(key)}`;
      issues.push({ setting: shown, problem: "is not a setting" });
    }
  }
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let node = target;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    if (isPlainObject(next)) node = next;
    else {
      const created: Record<string, unknown> = {};
      node[part] = created;
      node = created;
    }
  }
  node[parts[parts.length - 1] as string] = value;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

/**
 * Every config object checkConfig returned (validateConfig returns the same objects). Private to this module, so
 * there is no brand a caller can copy: a hand-built object, a spread, a JSON copy or a Proxy is a different object.
 */
const VALIDATED = new WeakSet<object>();

/**
 * True only for an object validateConfig or checkConfig returned (ARC-0004). Reads no member of the value, so a
 * getter or a Proxy trap on it never runs.
 */
export function isValidatedConfig(value: unknown): value is AuthConfig {
  return typeof value === "object" && value !== null && VALIDATED.has(value);
}

/** Validates without throwing, for evo-auth check: every problem is listed. */
export function checkConfig(input: unknown): ConfigCheck {
  const issues: ConfigIssue[] = [];
  if (!isPlainObject(input)) {
    return { ok: false, issues: [{ setting: "config", problem: "must be a plain object" }] };
  }
  const given = new Map<string, unknown>();
  walk(input, "", given, issues);

  const valid = new Map<string, unknown>();
  for (const setting of SETTINGS) {
    if (!given.has(setting.name)) {
      if (setting.required) issues.push({ setting: setting.name, problem: "is required" });
      continue;
    }
    const checked = checkLeaf(setting, given.get(setting.name), issues);
    if (checked !== INVALID) valid.set(setting.name, checked);
  }

  const resolved = new Map<string, unknown>();
  const publicUrlValue = valid.get("publicUrl");
  const publicUrl = typeof publicUrlValue === "string" ? new URL(publicUrlValue) : undefined;
  for (const setting of SETTINGS) {
    if (valid.has(setting.name)) resolved.set(setting.name, valid.get(setting.name));
    else if (given.has(setting.name)) continue;
    else if (setting.default !== undefined) resolved.set(setting.name, setting.default);
    else if (setting.derivedDefault === "emptyList") resolved.set(setting.name, []);
    else if (setting.derivedDefault === "defaultRoles") resolved.set(setting.name, copyRoles(DEFAULT_ORGANIZATION_ROLES));
    else if (setting.derivedDefault === "none") resolved.set(setting.name, null);
    else if (setting.derivedDefault === "publicUrlHostname" && publicUrl !== undefined) resolved.set(setting.name, publicUrl.hostname);
    else if (setting.derivedDefault !== undefined && publicUrl !== undefined) {
      resolved.set(
        setting.name,
        setting.derivedDefault === "publicUrlOrigin" ? publicUrl.origin : [publicUrl.origin],
      );
    }
  }

  // Rules across settings, checked only when the settings involved are themselves valid.
  const basePath = resolved.get("basePath");
  const devMode = resolved.get("cookies.devMode");
  if (publicUrl !== undefined) {
    if (typeof basePath === "string" && publicUrl.pathname !== basePath) {
      issues.push({ setting: "publicUrl", problem: "its path must equal basePath" });
    }
    if (publicUrl.protocol === "http:" && devMode === false) {
      issues.push({ setting: "publicUrl", problem: "uses http, which is allowed only with cookies.devMode" });
    }
  }
  if (devMode === true && publicUrl !== undefined) {
    if (publicUrl.protocol !== "http:" || !isLoopbackHost(publicUrl.hostname)) {
      issues.push({
        setting: "cookies.devMode",
        problem: "needs publicUrl to be http on a loopback host (localhost, 127.0.0.0/8 or [::1])",
      });
    }
  }
  // The development sender writes codes to the log, so it is refused outside the development cookie mode (review 21 Q4).
  if (isDevConsoleSender(resolved.get("email.sender")) && devMode !== true) {
    issues.push({ setting: "email.sender", problem: "is devConsoleSender(), which is for local development only and needs cookies.devMode" });
  }
  // A provider endpoint over plain http on a loopback host is for local development only (REQ-0092).
  const providers = resolved.get("providers");
  if (devMode === false && Array.isArray(providers)) {
    providers.forEach((provider: Record<string, unknown>, index) => {
      if (hasLoopbackHttpEndpoint(provider)) {
        issues.push({
          setting: `providers[${index}].endpoints`,
          problem: `uses http on a loopback host, which is allowed only with cookies.devMode (provider ${String(provider["id"])})`,
        });
      }
    });
  }
  const redirectOrigins = resolved.get("allowedRedirectOrigins");
  if (Array.isArray(redirectOrigins)) {
    for (const name of ["afterSignInUrl", "afterSignOutUrl", "signInUrl", "organizations.invitationUrl"]) {
      const target = resolved.get(name);
      if (typeof target === "string" && !target.startsWith("/")) {
        if (!redirectOrigins.includes(new URL(target).origin)) {
          issues.push({ setting: name, problem: "is an absolute URL whose origin is not in allowedRedirectOrigins" });
        }
      }
    }
  }

  // A wildcard client may cover only the hub's own parent domain (ARC-0050): the host of publicUrl without its first
  // label, and only for an https hub whose host has a parent of two labels or more. Any other site is listed exactly.
  const allowedClients = resolved.get("hub.allowedClients");
  if (publicUrl !== undefined && Array.isArray(allowedClients)) {
    const own = hubWildcardDomain(publicUrl.href);
    allowedClients.forEach((text: unknown, index) => {
      const entry = parseClientEntry(text);
      if (entry?.kind === "wildcard" && entry.domain !== own) {
        issues.push({ setting: `hub.allowedClients[${index}]`, problem: HUB_WILDCARD_RULE });
      }
    });
  }

  // Hub mode (ARC-0050). It serves any number of providers: with more than one, a person signing in at the hub picks
  // one on the hub's sign-in page (ARC-0055). Its appId, the audience of its own access tokens, must not be an origin, because the id_tokens it gives apps carry a client's
  // origin as their audience, and the two must never meet; appId defaults to the origin of publicUrl, so a hub sets it.
  // Its publicUrl's host must not end in a dot: the client rule compares a client with the hub's own origin exactly,
  // and a dotted spelling of that origin would let the undotted one through (review 12 section 10).
  if (resolved.get("hub.enabled") === true) {
    if (publicUrl !== undefined && publicUrl.hostname.endsWith(".")) {
      issues.push({ setting: "publicUrl", problem: "must not have a host ending in a dot while hub.enabled is true; write the host without the final dot" });
    }
    const appId = resolved.get("appId");
    if (typeof appId === "string" && isUrlOrigin(appId)) {
      issues.push({ setting: "appId", problem: "must not be a URL origin while hub.enabled is true; set it to a name such as my-hub" });
    }
  }

  // The relying party id (ARC-0073): publicUrl's host name or a parent domain of it, a suffix after a dot. A parent
  // needs two labels or more, so a bare top-level name is never the id, and the host must be a name: a suffix of an IP
  // address is no domain. A given id is checked whether or not passkeys are on, so turning them on later cannot fail.
  const rpId = valid.get("passkeys.rpId");
  if (publicUrl !== undefined && typeof rpId === "string") {
    const host = publicUrl.hostname;
    const parent = rpId !== host && host.endsWith(`.${rpId}`) && rpId.includes(".") && !isIpHost(host);
    if (rpId !== host && !parent) {
      issues.push({ setting: "passkeys.rpId", problem: "must equal the host name of publicUrl or be a parent domain of it with at least two labels" });
    }
  }

  // Organisations (ARC-0082): the creator's role must be one of the roles, and invitation links need a page to open,
  // whichever of the two is given.
  const roles = resolved.get("organizations.roles");
  const creatorRole = resolved.get("organizations.creatorRole");
  if (isPlainObject(roles) && typeof creatorRole === "string") {
    if (!Object.prototype.hasOwnProperty.call(roles, creatorRole)) {
      issues.push({ setting: "organizations.creatorRole", problem: "must be a key of organizations.roles" });
    } else if (!(roles[creatorRole] as OrganizationRole).permissions.includes("org:memberships:manage")) {
      // Every organisation keeps a member who can manage its members, from the moment it is created.
      issues.push({ setting: "organizations.creatorRole", problem: "must name a role that holds org:memberships:manage" });
    }
  }
  // Email sign-in needs a sender (ARC-0094): a setting that would send a code with nothing to send it is refused.
  if (resolved.get("email.sender") === null) {
    for (const name of ["emailAuth.password", "emailAuth.code", "emailAuth.link", "emailAuth.signUp"]) {
      if (resolved.get(name) === true) issues.push({ setting: name, problem: "needs email.sender, the function that sends the email" });
    }
  }
  // Passkey sign-up (ARC-0125): only while passkeys are on, sign-up is on (one switch stops every kind of sign-up), a
  // sender can prove the address, and at least one email method is on, so a person made this way has a way back by email
  // if the passkey is lost.
  if (resolved.get("passkeys.signUp") === true) {
    if (resolved.get("passkeys.enabled") !== true) issues.push({ setting: "passkeys.signUp", problem: "needs passkeys.enabled set to true" });
    if (resolved.get("emailAuth.signUp") !== true) issues.push({ setting: "passkeys.signUp", problem: "needs emailAuth.signUp set to true" });
    if (resolved.get("email.sender") === null) issues.push({ setting: "passkeys.signUp", problem: "needs email.sender, the function that sends the email" });
    if (!["emailAuth.code", "emailAuth.link", "emailAuth.password"].some((name) => resolved.get(name) === true)) {
      issues.push({
        setting: "passkeys.signUp",
        problem: "needs at least one of emailAuth.code, emailAuth.link and emailAuth.password set to true, so a person who signs up with a passkey has a way back by email",
      });
    }
  }
  // Two-step sign-in (ARC-0111): requiring a second factor that users may not set up would lock everyone out.
  if (resolved.get("secondFactor.required") === true && resolved.get("secondFactor.enabled") !== true) {
    issues.push({ setting: "secondFactor.required", problem: "needs secondFactor.enabled set to true" });
  }
  // Usernames (ARC-0134, review 18 section 2): a username is a second name for an email account's password, so without
  // passwords it signs nothing in; and the reserved list has a ceiling.
  if (resolved.get("usernames.enabled") === true && resolved.get("emailAuth.password") !== true) {
    issues.push({ setting: "usernames.enabled", problem: "needs emailAuth.password set to true, since a username signs in with the email account's password" });
  }
  const reservedNames = resolved.get("usernames.reserved");
  if (Array.isArray(reservedNames) && reservedNames.length > MAX_RESERVED_USERNAMES) {
    issues.push({ setting: "usernames.reserved", problem: `must list at most ${MAX_RESERVED_USERNAMES} names` });
  }
  if (resolved.get("organizations.enabled") === true && resolved.get("organizations.invitationUrl") === null) {
    issues.push({ setting: "organizations.invitationUrl", problem: "is required while organizations.enabled is true" });
  }

  if (issues.length > 0) return { ok: false, issues };

  const config: Record<string, unknown> = {};
  for (const setting of SETTINGS) {
    const value = resolved.get(setting.name);
    // Lists are already new arrays (copied by index before checking) or fresh defaults; stored as they are.
    setPath(config, setting.name, value);
  }
  VALIDATED.add(deepFreeze(config));
  return { ok: true, config: config as unknown as AuthConfig };
}

/** Validates at start-up and throws one ConfigError that names every bad setting, never a value. */
export function validateConfig(input: unknown): AuthConfig {
  const result = checkConfig(input);
  if (!result.ok) throw new ConfigError(result.issues);
  return result.config;
}

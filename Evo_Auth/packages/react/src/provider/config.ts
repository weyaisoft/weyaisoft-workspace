// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// The provider's checks of its two data props, run once when it mounts. A refusal is a TypeError that names the
// field and never its value. The formats are the ones core produces: basePath as core's validator allows it, the uat
// cookie and marker names as core derives them from cookies.prefix, and provider ids as core's provider factories make
// them.

import { type HeldToken, decodeAccessToken } from "./token.js";
import type { PublicConfig, PublicEmailAuth, PublicOrganizations, PublicPassword, PublicProvider, PublicProviderIcon, PublicRole, PublicSecondFactor } from "./types.js";

const BASE_PATH = /^(\/[A-Za-z0-9._~-]+)+$/;
const ROLE_KEY = /^[a-z][a-z0-9_-]{0,31}$/;
const UAT_NAME = /^(__Host-)?[a-z0-9]+_uat$/;
const MARKER = /^[a-z0-9]+_hs$/;
const PROVIDER_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATH_BASE = "http://base.invalid";
/** A provider icon value, as core's validator accepts it: a PNG or SVG data URI of printable ASCII, at most 8192 long. */
const ICON_URI = /^data:image\/(?:svg\+xml|png)[;,][\x21-\x7e]*$/;
const ICON_MAX_LENGTH = 8192;

/** True when text holds a control character, U+0000 to U+001F or U+007F. */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** The app's name as core's validator accepts it: 1 to 64 code points, no control character, no unpaired surrogate. */
function isAppName(value: unknown): value is string {
  if (typeof value !== "string" || value === "") return false;
  let count = 0;
  for (const character of value) {
    count += 1;
    const point = character.codePointAt(0) as number;
    if (count > 64 || point < 0x20 || (point >= 0x7f && point <= 0x9f) || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

function refuse(field: string, rule: string): never {
  throw new TypeError(`AuthProvider: publicConfig.${field} ${rule}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBasePath(value: unknown): value is string {
  return typeof value === "string" && BASE_PATH.test(value) && new URL(value, PATH_BASE).pathname === value;
}

/** A path on this site (one leading /, not //) or an absolute http or https URL. */
function isTarget(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || hasControl(value)) return false;
  if (value.startsWith("/")) return new URL(value, PATH_BASE).origin === PATH_BASE;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const isIconUri = (value: unknown): value is string => typeof value === "string" && value.length <= ICON_MAX_LENGTH && ICON_URI.test(value) && value.includes(",");

/**
 * A provider entry's icon: absent stays absent; light, and dark when given, must be icon URIs or the entry is refused.
 * shape is kept when it is "mark", "square" or "full" and dropped otherwise (read as "mark"), and other members are
 * ignored, so an older browser bundle accepts a newer server's icon.
 */
function checkIcon(field: string, value: unknown): PublicProviderIcon | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !isIconUri(value.light) || (value.dark !== undefined && !isIconUri(value.dark))) {
    refuse(`${field}.icon`, "must be { light, dark? }, each a data:image/svg+xml or data:image/png URI of at most 8192 characters");
  }
  const icon: { light: string; dark?: string; shape?: "mark" | "square" | "full" } = { light: value.light };
  if (value.dark !== undefined) icon.dark = value.dark as string;
  if (value.shape === "mark" || value.shape === "square" || value.shape === "full") icon.shape = value.shape;
  return Object.freeze(icon);
}

function checkProviders(value: unknown): readonly PublicProvider[] {
  if (!Array.isArray(value)) refuse("providers", "must be an array of { id, label }");
  return Object.freeze(
    value.map((entry: unknown, index): PublicProvider => {
      const field = `providers[${index}]`;
      if (!isRecord(entry)) refuse(field, "must be an object { id, label }");
      if (typeof entry.id !== "string" || !PROVIDER_ID.test(entry.id)) refuse(`${field}.id`, "must be a provider id of lowercase letters, digits and single hyphens");
      if (typeof entry.label !== "string" || entry.label === "" || hasControl(entry.label)) refuse(`${field}.label`, "must be non-empty text");
      const icon = checkIcon(field, entry.icon);
      return Object.freeze(icon === undefined ? { id: entry.id, label: entry.label } : { id: entry.id, label: entry.label, icon });
    }),
  );
}

/**
 * Checks the publicConfig prop and returns a frozen copy of its known fields, refusing any missing or malformed one.
 * A field this package does not know, at the top level or in a provider entry, is ignored and left out of the copy,
 * so a newer server's publicConfig still works with an older package (REQ-0125, ARC-0070).
 */
export function checkPublicConfig(value: unknown): PublicConfig {
  if (!isRecord(value)) throw new TypeError("AuthProvider: publicConfig must be an object");
  const { basePath, signInUrl, afterSignOutUrl, uatCookieName, loopGuardParam } = value;
  if (!isBasePath(basePath)) refuse("basePath", "must be one or more /segments with no trailing /, as the server config has it");
  if (!isTarget(signInUrl)) refuse("signInUrl", "must be a path on this site or an absolute http or https URL");
  if (!isTarget(afterSignOutUrl)) refuse("afterSignOutUrl", "must be a path on this site or an absolute http or https URL");
  if (typeof uatCookieName !== "string" || !UAT_NAME.test(uatCookieName)) refuse("uatCookieName", "must be the uat cookie name, {prefix}_uat or __Host-{prefix}_uat");
  if (typeof loopGuardParam !== "string" || !MARKER.test(loopGuardParam)) refuse("loopGuardParam", "must be the marker parameter name, {prefix}_hs");
  const providers = checkProviders(value.providers);
  // An older server sends no passkeys field, which reads as off (ARC-0070, ARC-0073).
  const passkeys = value.passkeys;
  if (passkeys !== undefined && typeof passkeys !== "boolean") refuse("passkeys", "must be true or false");
  // An older server sends no passkeySignUp field, which reads as off (ARC-0125).
  const passkeySignUp = value.passkeySignUp;
  if (passkeySignUp !== undefined && typeof passkeySignUp !== "boolean") refuse("passkeySignUp", "must be true or false");
  // An older server sends no usernames field, which reads as off (ARC-0134).
  const usernames = value.usernames;
  if (usernames !== undefined && typeof usernames !== "boolean") refuse("usernames", "must be true or false");
  const organizations = checkOrganizations(value.organizations);
  const emailAuth = checkEmailAuth(value.emailAuth);
  const password = checkPassword(value.password);
  // An older server sends no emailDelivery field, which reads as no email sent (review 15 section 5).
  const emailDelivery = value.emailDelivery;
  if (emailDelivery !== undefined && typeof emailDelivery !== "boolean") refuse("emailDelivery", "must be true or false");
  // An older server sends no appName field, and a server without the setting sends null: both read as unset.
  const appName = value.appName;
  if (appName !== undefined && appName !== null && !isAppName(appName)) refuse("appName", "must be null or text of 1 to 64 characters with no control character");
  // Sent only while two-step sign-in is on; absent reads as off (ARC-0123).
  const secondFactor = checkSecondFactor(value.secondFactor);
  return Object.freeze({
    basePath,
    signInUrl,
    afterSignOutUrl,
    uatCookieName,
    loopGuardParam,
    providers,
    passkeys: passkeys === true,
    passkeySignUp: passkeySignUp === true,
    usernames: usernames === true,
    organizations,
    emailAuth,
    ...(password === undefined ? {} : { password }),
    emailDelivery: emailDelivery === true,
    appName: appName ?? null,
    ...(secondFactor === undefined ? {} : { secondFactor }),
  });
}

const EMAIL_AUTH_OFF: PublicEmailAuth = Object.freeze({ password: false, code: false, link: false, signUp: false });

/**
 * publicConfig.emailAuth: { password, code, link, signUp }, each true or false. An older server sends none, which reads as every
 * one off; a member a newer server leaves out reads as off too, and members it adds are ignored, as elsewhere.
 */
function checkEmailAuth(value: unknown): PublicEmailAuth {
  if (value === undefined) return EMAIL_AUTH_OFF;
  if (!isRecord(value)) refuse("emailAuth", "must be an object { password, code, link, signUp }");
  const read = (name: "password" | "code" | "link" | "signUp"): boolean => {
    const member = value[name];
    if (member !== undefined && typeof member !== "boolean") refuse(`emailAuth.${name}`, "must be true or false");
    return member === true;
  };
  return Object.freeze({ password: read("password"), code: read("code"), link: read("link"), signUp: read("signUp") });
}

/**
 * publicConfig.password: { minLength, breachCheck }, minLength a whole number from 8 to 128 (the config's own bounds) and
 * breachCheck true or false. Absent stays absent (passwords off, or an older server); a malformed value is refused.
 */
function checkPassword(value: unknown): PublicPassword | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) refuse("password", "must be an object { minLength, breachCheck }");
  const { minLength, breachCheck } = value;
  if (typeof minLength !== "number" || !Number.isInteger(minLength) || minLength < 8 || minLength > 128) refuse("password.minLength", "must be a whole number from 8 to 128");
  if (typeof breachCheck !== "boolean") refuse("password.breachCheck", "must be true or false");
  return Object.freeze({ minLength, breachCheck });
}

/**
 * publicConfig.secondFactor: { enabled, required }, each true or false. The server sends it only while enabled is true;
 * absent, or enabled false, reads as off and is left out of the copy. required without enabled is refused, as core's
 * validator refuses it. Members a newer server adds are ignored, as elsewhere.
 */
function checkSecondFactor(value: unknown): PublicSecondFactor | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) refuse("secondFactor", "must be an object { enabled, required }");
  const { enabled, required } = value;
  if (typeof enabled !== "boolean") refuse("secondFactor.enabled", "must be true or false");
  if (typeof required !== "boolean") refuse("secondFactor.required", "must be true or false");
  if (required && !enabled) refuse("secondFactor.required", "must be false while secondFactor.enabled is false");
  return enabled ? Object.freeze({ enabled: true, required }) : undefined;
}

const ORGANIZATIONS_OFF: PublicOrganizations = Object.freeze({ enabled: false, roles: Object.freeze([]) });

/**
 * publicConfig.organizations: { enabled, roles: [{ key, label }] }. An older server sends none, which reads as off
 * (ARC-0090); while it is off the roles are dropped. Members a newer server adds are ignored, as elsewhere.
 */
function checkOrganizations(value: unknown): PublicOrganizations {
  if (value === undefined) return ORGANIZATIONS_OFF;
  if (!isRecord(value)) refuse("organizations", "must be an object { enabled, roles }");
  if (typeof value.enabled !== "boolean") refuse("organizations.enabled", "must be true or false");
  if (!value.enabled) return ORGANIZATIONS_OFF;
  if (!Array.isArray(value.roles)) refuse("organizations.roles", "must be an array of { key, label }");
  const roles = value.roles.map((entry: unknown, index): PublicRole => {
    const field = `organizations.roles[${index}]`;
    if (!isRecord(entry)) refuse(field, "must be an object { key, label }");
    if (typeof entry.key !== "string" || !ROLE_KEY.test(entry.key)) refuse(`${field}.key`, "must be a role key of lowercase letters, digits, - and _, starting with a letter");
    if (typeof entry.label !== "string" || entry.label === "" || hasControl(entry.label)) refuse(`${field}.label`, "must be non-empty text");
    return Object.freeze({ key: entry.key, label: entry.label });
  });
  return Object.freeze({ enabled: true, roles: Object.freeze(roles) });
}

/** How the provider starts: from a held token, signed out, or (with no initialState) not yet known. */
export type Start = { readonly kind: "signed-in"; readonly token: HeldToken } | { readonly kind: "signed-out" } | { readonly kind: "none" };

/**
 * Checks the initialState prop. A signed-in state's accessToken must decode with sub, sid, iat and exp; identity and
 * expiry come from it. The page cannot know when the server minted it, so it is timed as arriving now with no offset
 * known: its deadline is exp on the browser's clock, but never later than now plus its life. A clock that runs ahead
 * costs one early refresh, which teaches the tab its offset; one that runs behind can leave the token in use past its
 * real expiry by at most its age at page load. A handshake state, which the app should have answered with its
 * redirect, starts as signed out.
 */
export function checkInitialState(value: unknown): Start {
  if (value === undefined) return { kind: "none" };
  if (!isRecord(value)) throw new TypeError("AuthProvider: initialState must be the object getAuth returns, or left out");
  switch (value.state) {
    case "signed-in": {
      const token = decodeAccessToken(value.accessToken, Date.now(), 0);
      if (token === null) throw new TypeError("AuthProvider: initialState.accessToken must be an access token whose payload carries sub, sid, iat and exp");
      return { kind: "signed-in", token };
    }
    case "signed-out":
    case "handshake":
      return { kind: "signed-out" };
    default:
      throw new TypeError("AuthProvider: initialState.state must be signed-in, signed-out or handshake");
  }
}

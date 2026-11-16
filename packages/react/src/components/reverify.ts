// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// The round trip of reverification before a pending action (ARC-0018, ARC-0037, REQ-0028). The page sends the browser
// to {basePath}/{provider}/start?intent=reverify with a redirect back to itself carrying the evo_reverified marker, and
// evo_profile=menu when the profile was open in UserButton's dialog. Back on the page the marker can at most reopen a
// confirmation; the action itself always waits for another click, so no address alone performs one. That click guards
// against a stray link, not against a script running on the page, which can send the request itself.
//
// Every pending action in the product is carried the same way. Before it leaves, the screen stores the signed-in user's
// id, the action and a random nonce in this tab's sessionStorage under its own fixed key, and the marker carries only
// the nonce. Back on the page, the confirmation opens only when the marker's nonce matches the stored entry exactly, the
// entry has not expired and it is the signed-in user's; the entry is deleted once read and the marker removed, matched or
// not. A link someone else made therefore matches nothing and opens nothing. UserProfile's values are profile-{nonce}
// (deleting the account, connecting or disconnecting the account at a provider, or adding or removing a passkey) and
// AdminPanel's are admin-{nonce}
// (ban, unban and delete of another user), so each screen opens only its own confirmation.
//
// A link's own return carries evo_connect={provider}, which the profile adds to the redirect it gives the link start,
// and evo_linked=1, which the server adds. Both are display-only: the "Connected" line names the account GET /me lists as
// the most recently linked, never anything the address names.

import { isRelativeRedirect } from "../controls/redirect.js";
import type { PublicConfig } from "../provider/index.js";

export const REVERIFIED_PARAM = "evo_reverified";
export const PROFILE_PARAM = "evo_profile";
/** The provider a link was started for, in the redirect the profile gives the link start. */
export const CONNECT_PARAM = "evo_connect";
/** Added by the server to a completed link's return. */
export const LINKED_PARAM = "evo_linked";

export interface Markers {
  /** The first evo_reverified value, or null when there is none. */
  readonly reverified: string | null;
  /** The first evo_profile value, or null when there is none. */
  readonly profile: string | null;
  /** The first evo_connect value, or null when there is none. */
  readonly connect: string | null;
  /** The first evo_linked value, or null when there is none. */
  readonly linked: string | null;
  /** The query without any of the markers, other parameters kept as written: "" or text starting with "?". */
  readonly rest: string;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
}

/** The markers in a query string, read as URLSearchParams would, and the query with every copy of each removed. */
export function readMarkers(search: string): Markers {
  const query = search.startsWith("?") ? search.slice(1) : search;
  let reverified: string | null = null;
  let profile: string | null = null;
  let connect: string | null = null;
  let linked: string | null = null;
  const kept: string[] = [];
  for (const segment of query === "" ? [] : query.split("&")) {
    const equals = segment.indexOf("=");
    const name = decode(equals < 0 ? segment : segment.slice(0, equals));
    const value = equals < 0 ? "" : decode(segment.slice(equals + 1));
    if (name === REVERIFIED_PARAM) reverified ??= value;
    else if (name === PROFILE_PARAM) profile ??= value;
    else if (name === CONNECT_PARAM) connect ??= value;
    else if (name === LINKED_PARAM) linked ??= value;
    else kept.push(segment);
  }
  return { reverified, profile, connect, linked, rest: kept.length === 0 ? "" : `?${kept.join("&")}` };
}

/**
 * The redirect back to this page with evo_reverified set to `pending` (encoded), and evo_profile=menu when inMenu: its
 * path and query with any earlier markers removed, or null when that is not a relative path the redirect rule accepts.
 */
export function returnPathWith(pathname: string, search: string, pending: string, inMenu: boolean): string | null {
  const { rest } = readMarkers(search);
  const markers = `${REVERIFIED_PARAM}=${encodeURIComponent(pending)}${inMenu ? `&${PROFILE_PARAM}=menu` : ""}`;
  const value = `${pathname}${rest === "" ? "?" : `${rest}&`}${markers}`;
  return isRelativeRedirect(value) ? value : null;
}

/**
 * The redirect the profile gives the link start: this page's path and query with evo_connect set to the provider,
 * evo_profile=menu when the profile was open in UserButton's dialog, and every other marker removed, or null when that
 * is not a relative path the redirect rule accepts. The server adds
 * evo_linked=1 when the link completes.
 */
export function connectPath(pathname: string, search: string, provider: string, inMenu = false): string | null {
  const { rest } = readMarkers(search);
  const value = `${pathname}${rest === "" ? "?" : `${rest}&`}${CONNECT_PARAM}=${encodeURIComponent(provider)}${inMenu ? `&${PROFILE_PARAM}=menu` : ""}`;
  return isRelativeRedirect(value) ? value : null;
}

/**
 * The provider to reverify with: the first linked account whose provider id is exactly the id of a provider in the
 * public config, or null when there is none. Only a configured id ever reaches a URL.
 */
export function reverifyProvider(accounts: readonly { readonly provider: string }[] | undefined, config: Pick<PublicConfig, "providers">): string | null {
  for (const account of accounts ?? []) {
    if (config.providers.some((provider) => provider.id === account.provider)) return account.provider;
  }
  return null;
}

/**
 * The reverification start for a provider, coming back to redirect; null when the provider is not one the public config
 * lists, so no caller can put another id in the address.
 */
export function reverifyUrl(config: Pick<PublicConfig, "basePath" | "providers">, provider: string, redirect: string): string | null {
  if (!config.providers.some((listed) => listed.id === provider)) return null;
  return `${config.basePath}/${encodeURIComponent(provider)}/start?intent=reverify&redirect=${encodeURIComponent(redirect)}`;
}

/** True when the address carries any of the markers. */
export function hasMarkers(): boolean {
  const { reverified, profile, connect, linked } = readMarkers(window.location.search);
  return reverified !== null || profile !== null || connect !== null || linked !== null;
}

/** Removes the markers from the address bar, keeping the path, the other parameters, the fragment and the history state. */
export function removeMarkers(): void {
  const { pathname, search, hash } = window.location;
  const { rest } = readMarkers(search);
  window.history.replaceState(window.history.state, "", `${pathname}${rest}${hash}`);
}

// ---- a pending action kept in this tab across the round trip ----------------------------------------------------------

/** How long a stored pending action stays good: a fixed ten minutes, enough for a provider's sign-in page. */
export const PENDING_LIFETIME_MS = 600_000;

/** The shape of a nonce: 16 random bytes in base64url, 22 characters. */
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** 16 bytes from crypto.getRandomValues, in base64url without padding. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** This tab's sessionStorage, or null when the browser refuses it. */
function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Stores fields under key in this tab's sessionStorage with a new nonce and an expiry PENDING_LIFETIME_MS from now, and
 * returns the nonce for the return marker. When the storage refuses, nothing is stored and the nonce is still returned:
 * the round trip goes ahead and its return then matches nothing.
 */
export function storePending(key: string, fields: Readonly<Record<string, string>>, now: number = Date.now()): string {
  const nonce = newNonce();
  try {
    tabStorage()?.setItem(key, JSON.stringify({ ...fields, nonce, expiresAt: now + PENDING_LIFETIME_MS }));
  } catch {
    // Nothing stored: the return opens nothing, and the action is clicked again.
  }
  return nonce;
}

/**
 * The fields of the entry under key when its nonce is exactly `nonce`, it has not expired and its expiry is no further
 * off than PENDING_LIFETIME_MS; otherwise null, as for an entry that is missing or does not parse. Reads only: it
 * deletes nothing, so a render may call it twice. The caller checks the fields' shape.
 */
export function readStoredPending(key: string, nonce: string, now: number = Date.now()): Readonly<Record<string, unknown>> | null {
  let raw: string | null;
  try {
    raw = tabStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  let entry: unknown;
  try {
    entry = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.nonce !== "string" || !NONCE_PATTERN.test(record.nonce) || record.nonce !== nonce) return null;
  if (typeof record.expiresAt !== "number" || !(record.expiresAt > now) || record.expiresAt > now + PENDING_LIFETIME_MS) return null;
  return record;
}

/** Deletes the entry under key, if the storage allows. */
export function forgetPending(key: string): void {
  try {
    tabStorage()?.removeItem(key);
  } catch {
    // Nothing to delete where nothing could be stored.
  }
}

/** readStoredPending, then forgetPending: the entry is gone afterwards, matched or not. */
export function takePending(key: string, nonce: string, now: number = Date.now()): Readonly<Record<string, unknown>> | null {
  const entry = readStoredPending(key, nonce, now);
  forgetPending(key);
  return entry;
}

// ---- UserProfile's pending action ---------------------------------------------------------------------------------------

/** The sessionStorage key of the profile's pending action: the only thing the profile stores. */
export const PROFILE_PENDING_KEY = "evo-auth:profile-pending";

/** The profile's return marker: profile- and the nonce. */
const PROFILE_MARKER = /^profile-([A-Za-z0-9_-]{22})$/;

/** The fields of the profile's stored entry, exactly. */
const PROFILE_ENTRY_KEYS = ["action", "expiresAt", "me", "nonce"];

/**
 * A pending action of the profile: deleting the account, connecting or disconnecting the account at a provider, adding
 * a passkey, removing one by its id, changing or removing the email address, setting or changing the password, or
 * changing or removing the username.
 */
export type ProfileAction =
  | { readonly kind: "delete" }
  | { readonly kind: "link" | "unlink"; readonly provider: string }
  | { readonly kind: "passkey-add" }
  | { readonly kind: "passkey-remove"; readonly id: string }
  | { readonly kind: "email-change" }
  | { readonly kind: "email-remove" }
  | { readonly kind: "password-change" }
  | { readonly kind: "two-step-setup" }
  | { readonly kind: "username-change" }
  | { readonly kind: "username-remove" };

/** The action as stored: delete, link.{provider}, unlink.{provider}, passkey-add or passkey-remove.{id}. */
function actionName(action: ProfileAction): string {
  switch (action.kind) {
    case "delete":
    case "passkey-add":
    case "email-change":
    case "email-remove":
    case "password-change":
    case "two-step-setup":
    case "username-change":
    case "username-remove":
      return action.kind;
    case "passkey-remove":
      return `passkey-remove.${action.id}`;
    default:
      return `${action.kind}.${action.provider}`;
  }
}

/** A passkey's id as the routes take one: 1 to 64 printable ASCII characters. */
const PASSKEY_ID = /^[\x21-\x7e]{1,64}$/;

/**
 * The action a stored name stands for, or null for any other value. The provider id and the passkey id are checked by
 * the caller against what the profile lists.
 */
function actionOf(name: unknown): ProfileAction | null {
  if (name === "delete") return { kind: "delete" };
  if (name === "passkey-add") return { kind: "passkey-add" };
  if (
    name === "email-change" ||
    name === "email-remove" ||
    name === "password-change" ||
    name === "two-step-setup" ||
    name === "username-change" ||
    name === "username-remove"
  ) {
    return { kind: name };
  }
  if (typeof name === "string" && name.startsWith("passkey-remove.")) {
    const id = name.slice("passkey-remove.".length);
    return PASSKEY_ID.test(id) ? { kind: "passkey-remove", id } : null;
  }
  if (typeof name !== "string") return null;
  const dot = name.indexOf(".");
  const kind = name.slice(0, dot);
  const provider = name.slice(dot + 1);
  if (dot < 0 || (kind !== "link" && kind !== "unlink") || provider === "") return null;
  return { kind, provider };
}

/**
 * Stores the profile's pending action for this tab and returns the evo_reverified value for the way back, which carries
 * only the nonce. When the storage refuses, nothing is stored and the return opens nothing.
 */
export function rememberProfileAction(me: string, action: ProfileAction): string {
  return `profile-${storePending(PROFILE_PENDING_KEY, { me, action: actionName(action) })}`;
}

/**
 * Whether an evo_reverified value is the profile's, so that it is removed from the address on load: profile- in any
 * shape, and the values earlier versions put in the address (delete, link.{provider} and unlink.{provider}), which now
 * open nothing.
 */
export function isProfileMarker(value: string | null): value is string {
  return value !== null && (value.startsWith("profile-") || value === "delete" || value.startsWith("link.") || value.startsWith("unlink."));
}

/**
 * The pending action a return marker stands for: the stored entry's action when the marker's nonce matches it exactly,
 * it has not expired, it is `me`'s and it has exactly the fields the profile writes; otherwise null. Reads only: the
 * caller deletes the entry with forgetPending, matched or not.
 */
export function readProfileReturn(value: string, me: string): ProfileAction | null {
  const nonce = PROFILE_MARKER.exec(value)?.[1];
  if (nonce === undefined) return null;
  const entry = readStoredPending(PROFILE_PENDING_KEY, nonce);
  if (entry === null) return null;
  if (Object.keys(entry).sort().join() !== PROFILE_ENTRY_KEYS.join()) return null;
  if (typeof entry.me !== "string" || entry.me === "" || entry.me !== me) return null;
  return actionOf(entry.action);
}

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// The round trip of reverification before account deletion (ARC-0018, ARC-0037, REQ-0028). The page sends the browser to
// {basePath}/{provider}/start?intent=reverify with a redirect back to itself carrying two markers: evo_reverified=delete,
// and evo_profile=menu when the profile was open in UserButton's dialog. Back on the page the markers only reopen the
// confirmation; the delete itself always waits for another click, so no address alone deletes an account. That click
// guards against a stray link, not against a script running on the page, which can send the delete itself.
//
// Connecting and disconnecting an account (ARC-0048) use the same round trip with evo_reverified=link.{provider} or
// unlink.{provider}: the return reopens that confirmation and nothing is sent before another click. A link's own return
// carries evo_connect={provider}, which the profile adds to the redirect it gives the link start, and evo_linked=1, which
// the server adds, so the profile can show which account was connected.

import { isRelativeRedirect } from "../controls/redirect.js";
import type { PublicConfig } from "../provider/index.js";

export const REVERIFIED_PARAM = "evo_reverified";
export const PROFILE_PARAM = "evo_profile";
/** The provider a link was started for, in the redirect the profile gives the link start. */
export const CONNECT_PARAM = "evo_connect";
/** Added by the server to a completed link's return. */
export const LINKED_PARAM = "evo_linked";

/** A confirmation reverification can return to: deleting the account, or connecting or disconnecting one. */
export type ReverifiedAction = "delete" | `link.${string}` | `unlink.${string}`;

/** The connect or disconnect a marker names, or null for any other value. The provider id is checked by the caller. */
export function accountAction(marker: string | null): { readonly kind: "link" | "unlink"; readonly provider: string } | null {
  if (marker === null) return null;
  const dot = marker.indexOf(".");
  const kind = marker.slice(0, dot);
  const provider = marker.slice(dot + 1);
  if (dot < 0 || (kind !== "link" && kind !== "unlink") || provider === "") return null;
  return { kind, provider };
}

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
 * The redirect back to this page: its path and query with the markers set, or null when that is not a relative path
 * the redirect rule accepts.
 */
export function returnPath(pathname: string, search: string, inMenu: boolean, action: ReverifiedAction = "delete"): string | null {
  const { rest } = readMarkers(search);
  const markers = `${REVERIFIED_PARAM}=${encodeURIComponent(action)}${inMenu ? `&${PROFILE_PARAM}=menu` : ""}`;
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

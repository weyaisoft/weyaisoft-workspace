// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0112 ARC-0050 IMP-0066
// The hub's client rule (ARC-0050, REQ-0106, REQ-0112): which sites may sign in through the hub. A client is an origin;
// hub.allowedClients lists the sites the hub accepts, each entry one of three forms, and checkClient decides a request's
// client_id and redirect_uri against that list before any storage call. The entry grammar lives here, beside the matching,
// so the validator and the rule read one definition. Nothing here returns, logs or throws any part of its input.

import { isValidatedConfig, type AuthConfig } from "../config/validate.js";

/** The longest redirect_uri the hub accepts, in characters (ARC-0050). */
export const MAX_REDIRECT_URI_LENGTH = 2_048;

/** The two loopback hosts a client may use plain http on, and the loopback entries that match them on any port. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);
const WILDCARD_PREFIX = "https://*.";

/** One entry of hub.allowedClients, parsed. */
export type ClientEntry =
  | { readonly kind: "exact"; readonly origin: string }
  | { readonly kind: "wildcard"; readonly domain: string }
  | { readonly kind: "loopback"; readonly hostname: string };

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/**
 * Parses one entry of hub.allowedClients, or returns undefined for any entry outside the grammar of ARC-0050:
 * - an exact origin written as the URL parser writes it back: https, or http only on localhost or 127.0.0.1; a port only
 *   when it is not the default; nothing after the origin;
 * - https://*.<domain>, where the star is the whole first label and the only star, with no port and nothing after;
 * - exactly http://localhost or http://127.0.0.1, which match that host over http on any port.
 * A host ending in a dot is refused in every form, so each origin has one spelling (review 12 section 10).
 */
export function parseClientEntry(entry: unknown): ClientEntry | undefined {
  if (typeof entry !== "string") return undefined;
  if (entry === "http://localhost" || entry === "http://127.0.0.1") {
    return { kind: "loopback", hostname: entry.slice("http://".length) };
  }
  if (entry.startsWith(WILDCARD_PREFIX)) {
    const domain = entry.slice(WILDCARD_PREFIX.length);
    if (domain === "" || domain.includes("*")) return undefined;
    // The domain is checked by writing one label in place of the star: the result must be a bare https origin with no
    // port, written as the parser writes it back, whose host is that label followed by the domain.
    const sample = `https://a.${domain}`;
    const url = parseUrl(sample);
    if (url === undefined || url.origin !== sample || url.port !== "" || url.hostname !== `a.${domain}`) return undefined;
    if (domain.endsWith(".")) return undefined;
    return { kind: "wildcard", domain };
  }
  if (entry.includes("*")) return undefined;
  const url = parseUrl(entry);
  if (url === undefined || url.origin !== entry || url.hostname.endsWith(".")) return undefined;
  if (url.protocol === "https:") return { kind: "exact", origin: entry };
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) return { kind: "exact", origin: entry };
  return undefined;
}

/** An IPv4 address as the URL parser writes one back, or any IPv6 address, which it writes in brackets. */
const IP_HOST = /^(\d{1,3}\.){3}\d{1,3}$|^\[/;

/**
 * The one domain a wildcard entry may cover for this hub (ARC-0050): the host of publicUrl with its first label removed,
 * as the URL parser writes hosts (lower case, no trailing dot). Undefined when the hub has no such parent: publicUrl is
 * not https, its host is an IP address or a single label (localhost among them), or the parent would be a single label,
 * so a hub at example.com cannot cover every .com site. No public-suffix list is read: a hub directly under a public
 * suffix, such as myhub.co.uk, has co.uk as its parent.
 */
export function hubWildcardDomain(publicUrl: string): string | undefined {
  let url: URL;
  try {
    url = new URL(publicUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:") return undefined;
  const host = url.hostname.endsWith(".") ? url.hostname.slice(0, -1) : url.hostname;
  if (IP_HOST.test(host)) return undefined;
  const labels = host.split(".");
  if (labels.length < 3 || labels.some((label) => label === "")) return undefined;
  return labels.slice(1).join(".");
}

/** Whether a client origin, already checked to be a bare origin, is matched by one parsed entry. */
function matches(entry: ClientEntry, client: URL): boolean {
  switch (entry.kind) {
    case "exact":
      return client.origin === entry.origin;
    case "loopback":
      return client.protocol === "http:" && client.hostname === entry.hostname;
    case "wildcard": {
      if (client.protocol !== "https:" || client.port !== "") return false;
      const suffix = `.${entry.domain}`;
      if (!client.hostname.endsWith(suffix)) return false;
      const label = client.hostname.slice(0, -suffix.length);
      return label !== "" && !label.includes(".");
    }
  }
}

/** Visible ASCII only (U+0021 to U+007E): no space, control character or non-ASCII character. */
function isVisibleAscii(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x21 || unit > 0x7e) return false;
  }
  return true;
}

/**
 * checkClient's answer. `refused` says which of the two values failed the rule, as a fixed word, and never carries
 * either value.
 */
export type ClientCheck = { readonly ok: true } | { readonly ok: false; readonly refused: "client_id" | "redirect_uri" };

const REFUSE_CLIENT: ClientCheck = Object.freeze({ ok: false, refused: "client_id" });
const REFUSE_REDIRECT: ClientCheck = Object.freeze({ ok: false, refused: "redirect_uri" });
const ACCEPT: ClientCheck = Object.freeze({ ok: true });

/**
 * The client rule (ARC-0050): decides an authorize or token request's client_id and redirect_uri. client_id must be a
 * bare origin, equal to the origin the URL parser gives for it (no path, query, fragment, user information or default
 * port) and whose host does not end in a dot (one spelling per origin, so the own-origin and list checks stay exact),
 * https unless its host is localhost or 127.0.0.1, never the hub's own origin (the origin of publicUrl), whatever
 * hub.allowedClients says, and matched by an entry of hub.allowedClients. redirect_uri must be at most 2,048 visible
 * ASCII characters and parse as an absolute URL with no fragment and no user information, whose origin equals client_id.
 * With hub.enabled false every client is refused. A config validateConfig did not return is a fault of the calling
 * code and throws a TypeError; any other input is answered, never thrown.
 */
export function checkClient(config: AuthConfig, clientId: unknown, redirectUri: unknown): ClientCheck {
  if (!isValidatedConfig(config)) throw new TypeError("checkClient: config must be the object validateConfig returned");
  if (!config.hub.enabled) return REFUSE_CLIENT;

  if (typeof clientId !== "string") return REFUSE_CLIENT;
  const client = parseUrl(clientId);
  if (client === undefined || client.origin !== clientId || client.hostname.endsWith(".")) return REFUSE_CLIENT;
  if (client.protocol !== "https:" && !(client.protocol === "http:" && LOOPBACK_HOSTS.has(client.hostname))) return REFUSE_CLIENT;
  if (clientId === new URL(config.publicUrl).origin) return REFUSE_CLIENT;
  const listed = config.hub.allowedClients.some((text) => {
    const entry = parseClientEntry(text);
    return entry !== undefined && matches(entry, client);
  });
  if (!listed) return REFUSE_CLIENT;

  if (typeof redirectUri !== "string" || redirectUri.length > MAX_REDIRECT_URI_LENGTH || !isVisibleAscii(redirectUri)) {
    return REFUSE_REDIRECT;
  }
  if (redirectUri.includes("#")) return REFUSE_REDIRECT;
  const redirect = parseUrl(redirectUri);
  if (redirect === undefined || redirect.username !== "" || redirect.password !== "") return REFUSE_REDIRECT;
  if (redirect.origin !== clientId) return REFUSE_REDIRECT;
  return ACCEPT;
}

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0112 ARC-0050 IMP-0066
// The hub's client rule (ARC-0050, REQ-0106, REQ-0112, review 14 section 16.3): which sites may sign in through the hub,
// and where it may send their codes. A client is an origin; hub.allowedClients lists the exact callback addresses the hub
// sends codes to, each entry one of three forms, and checkClient decides a request's client_id and redirect_uri against
// that list before any storage call. The entry grammar lives here, beside the matching,
// so the validator and the rule read one definition. Nothing here returns, logs or throws any part of its input.

import { isValidatedConfig, type AuthConfig } from "../config/validate.js";

/** The longest redirect_uri the hub accepts, in characters (ARC-0050). */
export const MAX_REDIRECT_URI_LENGTH = 2_048;

/** The two loopback hosts a client may use plain http on, and the loopback entries that match them on any port. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);
const WILDCARD_PREFIX = "https://*.";

/**
 * One entry of hub.allowedClients, parsed: the origin part (an exact origin, a wildcard's domain or a loopback host) and
 * the exact path of the callback address, which starts with a slash and is never the slash alone.
 */
export type ClientEntry =
  | { readonly kind: "exact"; readonly origin: string; readonly path: string }
  | { readonly kind: "wildcard"; readonly domain: string; readonly path: string }
  | { readonly kind: "loopback"; readonly hostname: string; readonly path: string };

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/**
 * The path of an entry's callback address, or undefined unless the URL parser writes the whole entry back unchanged as
 * an absolute URL with a path other than "/", no query (not even a bare "?"), no fragment and no user information, on a
 * host that does not end in a dot. Written back unchanged means one spelling per address: a lower-case host, no default
 * port, no "." or ".." segment, and every character the parser would percent-encode already encoded.
 */
function callbackPath(entry: string, url: URL | undefined): string | undefined {
  if (url === undefined || url.href !== entry || entry.includes("?") || entry.includes("#")) return undefined;
  if (url.username !== "" || url.password !== "" || url.hostname.endsWith(".")) return undefined;
  if (url.pathname === "/" || !url.pathname.startsWith("/")) return undefined;
  return url.pathname;
}

/**
 * Parses one entry of hub.allowedClients, or returns undefined for any entry outside the grammar of ARC-0050 as review
 * 14 section 16.3 rules it. Each entry is an exact callback address, written as the URL parser writes it back, with a
 * path other than "/" and no query, fragment or user information:
 * - on an https origin, or on an http origin on localhost or 127.0.0.1 with its port written;
 * - https://*.<domain><path>, where the star is the whole first label and the only star, with no port;
 * - http://localhost<path> or http://127.0.0.1<path> with no port, which match that host over http on any port.
 * A host ending in a dot is refused in every form, so each origin has one spelling (review 12 section 10). An entry that
 * is a site's origin alone is refused; isOriginOnlyEntry tells that case apart for the validator's message.
 */
export function parseClientEntry(entry: unknown): ClientEntry | undefined {
  if (typeof entry !== "string") return undefined;
  if (entry.startsWith(WILDCARD_PREFIX)) {
    const rest = entry.slice(WILDCARD_PREFIX.length);
    const slash = rest.indexOf("/");
    if (rest.includes("*") || slash <= 0) return undefined;
    const domain = rest.slice(0, slash);
    // The domain is checked by writing one label in place of the star: the result must be an https callback address
    // with no port, written as the parser writes it back, whose host is that label followed by the domain.
    const sample = `https://a.${rest}`;
    const url = parseUrl(sample);
    const path = callbackPath(sample, url);
    if (path === undefined || url === undefined || url.port !== "" || url.hostname !== `a.${domain}`) return undefined;
    return { kind: "wildcard", domain, path };
  }
  if (entry.includes("*")) return undefined;
  const url = parseUrl(entry);
  const path = callbackPath(entry, url);
  if (path === undefined || url === undefined) return undefined;
  if (url.protocol === "https:") return { kind: "exact", origin: url.origin, path };
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname)) {
    return url.port === "" ? { kind: "loopback", hostname: url.hostname, path } : { kind: "exact", origin: url.origin, path };
  }
  return undefined;
}

/**
 * Whether an entry is a site's origin alone, as hub.allowedClients was written before review 14 section 16.3: an http or
 * https origin or a wildcard origin, with or without a trailing slash, and nothing after it. parseClientEntry refuses
 * every such entry; this only lets the validator name the form needed.
 */
export function isOriginOnlyEntry(entry: unknown): boolean {
  if (typeof entry !== "string" || entry.includes("?") || entry.includes("#")) return false;
  const text = entry.startsWith(WILDCARD_PREFIX) ? `https://a.${entry.slice(WILDCARD_PREFIX.length)}` : entry;
  const url = parseUrl(text);
  if (url === undefined || (url.protocol !== "https:" && url.protocol !== "http:")) return false;
  return url.pathname === "/" && (text === url.origin || text === url.href);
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

/**
 * The exact callback address one parsed entry allows for a client origin, already checked to be a bare origin, or
 * undefined when the entry does not match that origin. A wildcard's star stands for one label of the client's host and
 * a loopback entry for the client's port, so the address is then the client's origin followed by the entry's path.
 */
function addressFor(entry: ClientEntry, client: URL): string | undefined {
  switch (entry.kind) {
    case "exact":
      return client.origin === entry.origin ? `${entry.origin}${entry.path}` : undefined;
    case "loopback":
      return client.protocol === "http:" && client.hostname === entry.hostname ? `${client.origin}${entry.path}` : undefined;
    case "wildcard": {
      if (client.protocol !== "https:" || client.port !== "") return undefined;
      const suffix = `.${entry.domain}`;
      if (!client.hostname.endsWith(suffix)) return undefined;
      const label = client.hostname.slice(0, -suffix.length);
      return label !== "" && !label.includes(".") ? `https://${client.hostname}${entry.path}` : undefined;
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
 * ASCII characters and parse as an absolute URL with no fragment and no user information, whose origin equals client_id,
 * and it must equal, byte for byte, the callback address of an entry that matches client_id, with a wildcard's host or a
 * loopback entry's port taken from client_id (review 14 section 16.3): no other path, no query, no trailing slash and no
 * other spelling of the same address.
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
  const addresses = config.hub.allowedClients.flatMap((text) => {
    const entry = parseClientEntry(text);
    const address = entry === undefined ? undefined : addressFor(entry, client);
    return address === undefined ? [] : [address];
  });
  if (addresses.length === 0) return REFUSE_CLIENT;

  if (typeof redirectUri !== "string" || redirectUri.length > MAX_REDIRECT_URI_LENGTH || !isVisibleAscii(redirectUri)) {
    return REFUSE_REDIRECT;
  }
  if (redirectUri.includes("#")) return REFUSE_REDIRECT;
  const redirect = parseUrl(redirectUri);
  if (redirect === undefined || redirect.username !== "" || redirect.password !== "") return REFUSE_REDIRECT;
  if (redirect.origin !== clientId) return REFUSE_REDIRECT;
  if (!addresses.includes(redirectUri)) return REFUSE_REDIRECT;
  return ACCEPT;
}

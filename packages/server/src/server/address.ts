// SPDX-License-Identifier: MIT
// trace: REQ-0119 ARC-0065 IMP-0076
// The client address the server hands core (ARC-0065, REQ-0119). With the proxy secret set, core reads the address only
// from createAuthProxy's headers, so nothing is handed in. Otherwise it is the peer address of the connection, or,
// when the peer is one of trustedProxies, the rightmost X-Forwarded-For entry: the one that proxy wrote itself. An
// entry further left was written by whoever sent the request to the proxy and proves nothing.
//
// trustedProxies entries and the peer are compared as normalised IP literals: an IPv4-mapped IPv6 address is its IPv4
// address, and IPv6 is written in its one canonical form, so ::ffff:127.0.0.1 and 127.0.0.1 are one address. The
// address handed to core is the text as received; core parses it strictly and refuses anything that is not a literal.

import { isIP } from "node:net";
import type { ConnectionAddress } from "@evo-auth/core";

const MAPPED_IPV4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/;

/**
 * The canonical text of an IPv4 or IPv6 literal, or null when `text` is not exactly one. IPv4 is dotted decimal with
 * no leading zero; IPv6 is lower-case and compressed as the URL standard writes it, and an IPv4-mapped one becomes its
 * IPv4 address. A zone id (%eth0), brackets, a port or a prefix length make it not a literal.
 */
export function normaliseIp(text: unknown): string | null {
  if (typeof text !== "string" || text.includes("%")) return null;
  const family = isIP(text);
  if (family === 4) return text;
  if (family !== 6) return null;
  const canonical = new URL(`http://[${text}]/`).hostname.slice(1, -1);
  const mapped = MAPPED_IPV4.exec(canonical);
  if (mapped === null) return canonical;
  const high = Number.parseInt(mapped[1] as string, 16);
  const low = Number.parseInt(mapped[2] as string, 16);
  return `${high >>> 8}.${high & 0xff}.${low >>> 8}.${low & 0xff}`;
}

/** Reads trustedProxies: absent is empty; each entry must be an IP literal, or start is refused naming the setting. */
export function readTrustedProxies(value: unknown): ReadonlySet<string> {
  if (value === undefined) return new Set();
  if (!Array.isArray(value)) throw new TypeError("createServer: trustedProxies must be a list of IP addresses");
  const trusted = new Set<string>();
  for (const entry of value as unknown[]) {
    const normalised = normaliseIp(entry);
    if (normalised === null) throw new TypeError("createServer: every trustedProxies entry must be an IPv4 or IPv6 address, written without a port, prefix length or zone");
    trusted.add(normalised);
  }
  return trusted;
}

/** The rightmost entry of X-Forwarded-For, trimmed, or null when the header is absent or its last entry is empty. */
function rightmostForwardedFor(headers: Headers): string | null {
  const value = headers.get("x-forwarded-for");
  if (value === null) return null;
  const last = value.slice(value.lastIndexOf(",") + 1).trim();
  return last === "" ? null : last;
}

/**
 * The connection address for core, in connection-address mode. Without a peer address there is none, and core refuses
 * the request as unavailable. A peer in `trusted` gives the rightmost X-Forwarded-For entry, or no address at all when
 * that proxy sent none, so a request through a listed proxy is never counted as the proxy's own.
 */
export function connectionAddress(headers: Headers, peer: string | undefined, trusted: ReadonlySet<string>): ConnectionAddress | undefined {
  if (peer === undefined) return undefined;
  const normalised = normaliseIp(peer);
  if (normalised !== null && trusted.has(normalised)) return { source: "connection", address: rightmostForwardedFor(headers) };
  return { source: "connection", address: peer };
}

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0045 ARC-0012 IMP-0038
// The strict address-literal parser of ARC-0012. Core has no runtime dependency and node:net is not on every runtime,
// so the parser is written here. It accepts exactly:
//   - IPv4 as four decimal octets 0 to 255 separated by dots, with no leading zero (0 alone is allowed), and no octal,
//     hex, short (1.2.3) or trailing-dot form;
//   - IPv6 in the text forms of RFC 4291 section 2.2: eight groups of one to four hex digits (either case) separated by
//     colons, at most one :: standing for one or more zero groups, and optionally a strict IPv4 address in place of
//     the last two groups.
// Anything else is refused: brackets, a port, a zone id (%eth0), a prefix length (/64), surrounding or inner space,
// a list, or any other character. Nothing here throws on input; every refusal is null.

/** The longest literal accepted: ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255 is 45 characters. */
const MAX_LITERAL_LENGTH = 45;

const IPV4 = /^(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])){3}$/;
const HEX_GROUP = /^[0-9A-Fa-f]{1,4}$/;

/** The four bytes of a strict IPv4 literal, or null. */
function parseIpv4(text: string): Uint8Array | null {
  if (!IPV4.test(text)) return null;
  return Uint8Array.from(text.split("."), Number);
}

/**
 * The groups of one side of a ::, as 16-bit values, or null. An empty side has no groups. When the side ends the
 * address, its last part may be a strict IPv4 address, which counts as two groups.
 */
function parseGroups(side: string, endsAddress: boolean): number[] | null {
  if (side === "") return [];
  const parts = side.split(":");
  const groups: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (HEX_GROUP.test(part)) {
      groups.push(Number.parseInt(part, 16));
    } else if (endsAddress && i === parts.length - 1) {
      const v4 = parseIpv4(part);
      if (v4 === null) return null;
      groups.push((v4[0]! << 8) | v4[1]!, (v4[2]! << 8) | v4[3]!);
    } else {
      return null;
    }
  }
  return groups;
}

/** The sixteen bytes of an RFC 4291 text-form IPv6 literal, or null. */
function parseIpv6(text: string): Uint8Array | null {
  const gap = text.indexOf("::");
  let groups: number[];
  if (gap < 0) {
    const all = parseGroups(text, true);
    if (all === null || all.length !== 8) return null;
    groups = all;
  } else {
    if (text.indexOf("::", gap + 1) >= 0) return null;
    const head = parseGroups(text.slice(0, gap), false);
    const tail = parseGroups(text.slice(gap + 2), true);
    // :: stands for at least one zero group, so at most seven groups are written.
    if (head === null || tail === null || head.length + tail.length > 7) return null;
    groups = [...head, ...Array.from({ length: 8 - head.length - tail.length }, () => 0), ...tail];
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[2 * i] = groups[i]! >>> 8;
    bytes[2 * i + 1] = groups[i]! & 0xff;
  }
  return bytes;
}

/**
 * Parses a strict IPv4 or IPv6 literal. Returns its 4 bytes (IPv4) or 16 bytes (IPv6), or null for anything that
 * is not exactly one such literal, including a value that is not a string.
 */
export function parseIpLiteral(text: unknown): Uint8Array | null {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_LITERAL_LENGTH) return null;
  return text.includes(":") ? parseIpv6(text) : parseIpv4(text);
}

/** The tag byte that starts the HMAC input of an IPv4 address. */
export const IPV4_TAG = 0x04;
/** The tag byte that starts the HMAC input of an IPv6 /64 prefix. */
export const IPV6_PREFIX_TAG = 0x06;

/**
 * The canonical HMAC input for a parsed address, after normalisation:
 *   - IPv4 a.b.c.d, and an IPv4-mapped IPv6 address ::ffff:a.b.c.d in any spelling of its 128 bits, give the five
 *     bytes 0x04 a b c d;
 *   - any other IPv6 address gives the nine bytes 0x06 followed by its first eight bytes (its /64 prefix); the last
 *     64 bits are dropped.
 * The tag byte and the length differ, so an IPv4 address never gives the same input as an IPv6 prefix, and each
 * normalised address has exactly one input.
 */
export function addressHashInput(address: Uint8Array): Uint8Array {
  if (address.length === 4) return Uint8Array.of(IPV4_TAG, ...address);
  if (address.length !== 16) throw new TypeError("addressHashInput: expected 4 or 16 address bytes");
  let mapped = address[10] === 0xff && address[11] === 0xff;
  for (let i = 0; mapped && i < 10; i++) mapped = address[i] === 0;
  if (mapped) return Uint8Array.of(IPV4_TAG, ...address.subarray(12));
  return Uint8Array.of(IPV6_PREFIX_TAG, ...address.subarray(0, 8));
}

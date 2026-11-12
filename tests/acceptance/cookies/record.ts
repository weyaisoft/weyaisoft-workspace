// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// What the cookie probe records for each planted cookie (TST-0072): how it was planted, what the browser stored, and
// what it sent, classified from the raw bytes of the Cookie header the probe server received. Planted values are
// unique within a case, so a sent pair is matched to its planted cookie by value whatever name the browser sent it
// under, and the name it was sent under is recorded byte for byte.

import { randomBytes } from "node:crypto";

export type PlantMethod = "cookie API" | "document.cookie" | "Set-Cookie from the sibling host";
export type Outcome = "stored and sent" | "stored and not sent" | "refused";

export interface Plant {
  /** What the cookie is, for the record. */
  readonly label: string;
  /** The name exactly as planted; "" for the nameless cookie. */
  readonly name: string;
  readonly value: string;
  readonly path: string;
  /** The Domain attribute, when the cookie carries one. */
  readonly domain: string | null;
  readonly secure: boolean;
  readonly how: PlantMethod;
  /** True when the name is byte for byte the product's cookie name (a duplicate rather than a lookalike). */
  readonly exactProductName: boolean;
}

/** A cookie as Playwright's context.cookies() lists it. */
export interface StoredCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: string;
}

/** One name=value pair of a Cookie header, split as the product's reader splits it. */
export interface HeaderPair {
  readonly name: string;
  readonly value: string;
  /** The pair's bytes as received, escaped (see escapeBytes). */
  readonly raw: string;
  /** The name's bytes as received, escaped. */
  readonly rawName: string;
  readonly nameBytes: Uint8Array;
}

export interface PlantRecord {
  readonly label: string;
  readonly how: PlantMethod;
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly domain: string | null;
  readonly outcome: Outcome;
  /** How the browser listed it, or null when it is not listed. */
  readonly storedAs: { name: string; domain: string; path: string; secure: boolean; httpOnly: boolean; sameSite: string } | null;
  /**
   * For each pair that carried it: the name it was sent under, as escaped bytes; when the pair's value is not the
   * planted value (the nameless cookie, split at its first "="), the whole pair.
   */
  readonly sentAs: readonly string[];
  /** Why planting it threw, when it did. */
  readonly plantError?: string;
}

/** Printable ASCII stays as it is; every other byte, and the backslash, is written as \xHH. */
export function escapeBytes(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte >= 0x20 && byte <= 0x7e && byte !== 0x5c ? String.fromCharCode(byte) : `\\x${byte.toString(16).padStart(2, "0")}`;
  }
  return out;
}

const utf8 = new TextDecoder("utf-8");

function trimSpaceTab(bytes: Uint8Array): Uint8Array {
  let start = 0;
  let end = bytes.length;
  while (start < end && (bytes[start] === 0x20 || bytes[start] === 0x09)) start++;
  while (end > start && (bytes[end - 1] === 0x20 || bytes[end - 1] === 0x09)) end--;
  return bytes.subarray(start, end);
}

/** Splits header bytes on ";", each pair at its first "=", trimming only ASCII space and tab, as the reader does. */
export function headerPairs(bytes: Uint8Array): HeaderPair[] {
  const pairs: HeaderPair[] = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x3b) continue;
    const pair = bytes.subarray(start, i);
    start = i + 1;
    if (trimSpaceTab(pair).length === 0) continue;
    const eq = pair.indexOf(0x3d);
    const nameBytes = eq < 0 ? new Uint8Array() : trimSpaceTab(pair.subarray(0, eq));
    const valueBytes = eq < 0 ? trimSpaceTab(pair) : trimSpaceTab(pair.subarray(eq + 1));
    pairs.push({
      name: utf8.decode(nameBytes),
      value: utf8.decode(valueBytes),
      raw: escapeBytes(trimSpaceTab(pair)),
      rawName: escapeBytes(nameBytes),
      nameBytes,
    });
  }
  return pairs;
}

/** True when the pair carries this planted cookie: by its unique value, or, for the nameless cookie, its whole text. */
function carries(plant: Plant, pair: HeaderPair): boolean {
  if (pair.value === plant.value) return true;
  return plant.name === "" && `${pair.name}=${pair.value}` === plant.value;
}

function listedAs(plant: Plant, cookie: StoredCookie): boolean {
  if (cookie.value === plant.value) return true;
  return plant.name === "" && `${cookie.name}=${cookie.value}` === plant.value;
}

export function classify(plant: Plant, stored: readonly StoredCookie[], pairs: readonly HeaderPair[], plantError?: string): PlantRecord {
  const listed = stored.find((cookie) => listedAs(plant, cookie)) ?? null;
  const sentAs = pairs.filter((pair) => carries(plant, pair)).map((pair) => (pair.value === plant.value ? pair.rawName : pair.raw));
  const outcome: Outcome = sentAs.length > 0 ? "stored and sent" : listed !== null ? "stored and not sent" : "refused";
  return {
    label: plant.label,
    how: plant.how,
    name: plant.name,
    value: plant.value,
    path: plant.path,
    domain: plant.domain,
    outcome,
    storedAs:
      listed === null
        ? null
        : { name: listed.name, domain: listed.domain, path: listed.path, secure: listed.secure, httpOnly: listed.httpOnly, sameSite: listed.sameSite },
    sentAs,
    ...(plantError === undefined ? {} : { plantError }),
  };
}

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** The raw pairs whose name is byte for byte `name` and whose value is not `allowedValue`. */
export function foreignValuesUnderName(pairs: readonly HeaderPair[], name: string, allowedValue: string): string[] {
  const nameBytes = ascii(name);
  return pairs.filter((pair) => sameBytes(pair.nameBytes, nameBytes) && pair.value !== allowedValue).map((pair) => pair.raw);
}

/** A junk refresh value carrying the session id: the token's four fields with a random nonce and a random MAC. */
export function junkRefresh(sessionId: string): string {
  return `${sessionId}.0.${randomBytes(32).toString("base64url")}.${randomBytes(32).toString("base64url")}`;
}

/** The Set-Cookie or document.cookie text of a planted cookie. */
export function cookieLine(plant: Plant): string {
  let line = `${plant.name === "" ? "" : plant.name}=${plant.value}; Path=${plant.path}`;
  if (plant.domain !== null) line += `; Domain=${plant.domain}`;
  if (plant.secure) line += "; Secure";
  return `${line}; SameSite=Lax`;
}

/**
 * JSON with every planted-cookie entry on one line and every character outside printable ASCII written as \uXXXX,
 * so lookalike names are visible in the file.
 */
export function formatRecord(record: unknown): string {
  const inline: string[] = [];
  const text = JSON.stringify(
    record,
    (key, value: unknown) => {
      if (key === "planted" && Array.isArray(value)) {
        return value.map((entry) => {
          inline.push(JSON.stringify(entry));
          return `\u0000${inline.length - 1}\u0000`;
        });
      }
      return value;
    },
    2,
  ).replace(/"\\u0000(\d+)\\u0000"/g, (_, index: string) => inline[Number(index)] as string);
  return `${text.replace(/[^\x20-\x7e\n]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

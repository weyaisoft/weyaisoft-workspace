// A software authenticator for the passkey tests: it builds clientDataJSON, authenticator data, COSE keys, attestation
// objects and DER signatures the way a real authenticator and browser do. Key pairs are generated here and their
// private keys stay in memory.

import { base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { sha256 } from "../../src/crypto/digest.js";

export type Encodable = number | string | Uint8Array | Encodable[] | Map<number | string, Encodable>;

function head(major: number, value: number): number[] {
  if (value < 24) return [(major << 5) | value];
  if (value < 0x100) return [(major << 5) | 24, value];
  if (value < 0x10000) return [(major << 5) | 25, value >> 8, value & 0xff];
  if (value < 0x1_0000_0000) return [(major << 5) | 26, (value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
  throw new RangeError("head: value too large for this encoder");
}

/** A CBOR encoder for the shapes WebAuthn uses, in insertion order. */
export function cbor(value: Encodable): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  const write = (v: Encodable): void => {
    if (typeof v === "number") out.push(...(v >= 0 ? head(0, v) : head(1, -1 - v)));
    else if (typeof v === "string") {
      const b = utf8(v);
      out.push(...head(3, b.length), ...b);
    } else if (v instanceof Uint8Array) out.push(...head(2, v.length), ...v);
    else if (Array.isArray(v)) {
      out.push(...head(4, v.length));
      v.forEach(write);
    } else {
      out.push(...head(5, v.size));
      for (const [k, item] of v) {
        write(k);
        write(item);
      }
    }
  };
  write(value);
  return Uint8Array.from(out);
}

export function hex(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/\s+/g, "");
  return Uint8Array.from(clean.match(/../g) ?? [], (b) => parseInt(b, 16));
}

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function derInteger(value: Uint8Array): Uint8Array {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start++;
  const body = value.subarray(start);
  return (body[0]! & 0x80) !== 0 ? concat(Uint8Array.of(0x02, body.length + 1, 0), body) : concat(Uint8Array.of(0x02, body.length), body);
}

/** The DER form of a raw 64-byte R || S signature, as an authenticator sends it. */
export function rawToDer(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = concat(derInteger(raw.subarray(0, 32)), derInteger(raw.subarray(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

export const UP = 0x01;
export const UV = 0x04;
export const BE = 0x08;
export const BS = 0x10;
export const AT = 0x40;
export const ED = 0x80;

export interface Authenticator {
  readonly algorithm: -7 | -257;
  readonly credentialId: Uint8Array<ArrayBuffer>;
  /** The COSE public key bytes. */
  readonly cose: Uint8Array<ArrayBuffer>;
  /** Signs as the authenticator would: DER for ES256, plain for RS256. */
  sign(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>;
}

function bytesOf(b64url: string | undefined): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob((b64url ?? "").replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

export function es256Cose(jwk: JsonWebKey): Uint8Array<ArrayBuffer> {
  return cbor(new Map<number, Encodable>([[1, 2], [3, -7], [-1, 1], [-2, bytesOf(jwk.x)], [-3, bytesOf(jwk.y)]]));
}

export function rs256Cose(jwk: JsonWebKey): Uint8Array<ArrayBuffer> {
  return cbor(new Map<number, Encodable>([[1, 3], [3, -257], [-1, bytesOf(jwk.n)], [-2, bytesOf(jwk.e)]]));
}

export async function newEs256Authenticator(): Promise<Authenticator> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    algorithm: -7,
    credentialId: crypto.getRandomValues(new Uint8Array(16)),
    cose: es256Cose(jwk),
    sign: async (data) => rawToDer(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, data))),
  };
}

export async function newRs256Authenticator(modulusLength = 2048): Promise<Authenticator> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    algorithm: -257,
    credentialId: crypto.getRandomValues(new Uint8Array(32)),
    cose: rs256Cose(jwk),
    sign: async (data) => new Uint8Array(await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, pair.privateKey, data)),
  };
}

export interface ClientDataOptions {
  readonly type: string;
  readonly challenge: Uint8Array;
  readonly origin: string;
  readonly crossOrigin?: unknown;
  readonly extra?: Record<string, unknown>;
}

export function clientData(options: ClientDataOptions): Uint8Array<ArrayBuffer> {
  const data: Record<string, unknown> = { type: options.type, challenge: base64urlEncode(options.challenge), origin: options.origin };
  if ("crossOrigin" in options) data.crossOrigin = options.crossOrigin;
  return utf8(JSON.stringify({ ...data, ...options.extra }));
}

export interface AuthDataOptions {
  readonly rpId: string;
  readonly flags: number;
  readonly signCount?: number;
  readonly attested?: { readonly credentialId: Uint8Array; readonly cose: Uint8Array };
  readonly extensions?: Uint8Array;
}

export async function authData(options: AuthDataOptions): Promise<Uint8Array<ArrayBuffer>> {
  const count = options.signCount ?? 0;
  const parts: Uint8Array[] = [
    await sha256(options.rpId),
    Uint8Array.of(options.flags, (count >>> 24) & 0xff, (count >> 16) & 0xff, (count >> 8) & 0xff, count & 0xff),
  ];
  if (options.attested !== undefined) {
    const id = options.attested.credentialId;
    parts.push(new Uint8Array(16), Uint8Array.of(id.length >> 8, id.length & 0xff), id, options.attested.cose);
  }
  if (options.extensions !== undefined) parts.push(options.extensions);
  return concat(...parts);
}

export function attestationObject(authenticatorData: Uint8Array): Uint8Array<ArrayBuffer> {
  return cbor(new Map<string, Encodable>([["fmt", "none"], ["attStmt", new Map()], ["authData", authenticatorData]]));
}

// SPDX-License-Identifier: MIT
// The browser half of a passkey ceremony (ARC-0079): the one place the package touches navigator.credentials. The
// server sends its options as JSON with every byte string in base64url; they are turned into the binary options the
// browser takes, and the browser's credential back into JSON, by hand. PublicKeyCredential.parseCreationOptionsFromJSON,
// parseRequestOptionsFromJSON and toJSON are never called, because WebKit lacks them (docs/spikes/webauthn.md).
//
// The credential sent to the server holds exactly the members the routes read: id, rawId, type and response, where the
// response is clientDataJSON, attestationObject and, when the browser reports them, transports for a registration, and
// clientDataJSON, authenticatorData, signature and, when present, userHandle for an assertion.
//
// What the browser's call can end in (review 14 section 8): a credential; "cancelled" for NotAllowedError,
// which also covers a timeout and "no passkey on this device", so the caller returns quietly and sends nothing;
// "exists" for InvalidStateError while adding, which means the device already holds a passkey for the account; and
// "failed" for anything else, which the caller shows as a refusal.

/** The base64url alphabet's value of each character code; -1 for a character outside it. */
const DECODE = (() => {
  const table = new Int16Array(128).fill(-1);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i;
  return table;
})();
const ENCODE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The bytes of unpadded base64url text, or null when the text is not base64url. */
export function base64urlToBytes(text: string): Uint8Array<ArrayBuffer> | null {
  if (text.length % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const value = code < 128 ? (DECODE[code] as number) : -1;
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

/** Unpadded base64url text of the bytes of a buffer or a view. */
export function bytesToBase64url(source: ArrayBuffer | ArrayBufferView): string {
  const bytes = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
  let text = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8) | (bytes[i + 2] as number);
    text += ENCODE[n >> 18] + (ENCODE[(n >> 12) & 63] as string) + (ENCODE[(n >> 6) & 63] as string) + (ENCODE[n & 63] as string);
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] as number) << 16;
    text += (ENCODE[n >> 18] as string) + (ENCODE[(n >> 12) & 63] as string);
  } else if (rest === 2) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] as number) << 8);
    text += (ENCODE[n >> 18] as string) + (ENCODE[(n >> 12) & 63] as string) + (ENCODE[(n >> 6) & 63] as string);
  }
  return text;
}

/**
 * True when this browser can run a passkey ceremony: it has PublicKeyCredential and navigator.credentials with create
 * and get. Read in the browser only, after mount, so a server render and the first browser render agree.
 */
export function passkeysSupported(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (typeof (window as { PublicKeyCredential?: unknown }).PublicKeyCredential !== "function") return false;
  const credentials = (navigator as { credentials?: CredentialsContainer | null }).credentials;
  return credentials !== undefined && credentials !== null && typeof credentials.create === "function" && typeof credentials.get === "function";
}

/** True for an ArrayBuffer, also one made in another realm (a frame), which instanceof would miss. */
function isBuffer(value: unknown): value is ArrayBuffer {
  return value instanceof ArrayBuffer || Object.prototype.toString.call(value) === "[object ArrayBuffer]";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The credential list of excludeCredentials or allowCredentials with each id as bytes; null when malformed. */
function descriptors(value: unknown): PublicKeyCredentialDescriptor[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out: PublicKeyCredentialDescriptor[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || entry.type !== "public-key" || typeof entry.id !== "string") return null;
    const id = base64urlToBytes(entry.id);
    if (id === null) return null;
    const transports = Array.isArray(entry.transports) ? (entry.transports as unknown[]).filter((item): item is AuthenticatorTransport => typeof item === "string") : undefined;
    out.push(transports === undefined ? { type: "public-key", id } : { type: "public-key", id, transports });
  }
  return out;
}

/** The creation options of POST /passkeys/register/options as the browser takes them; null when malformed. */
export function creationOptions(json: unknown): PublicKeyCredentialCreationOptions | null {
  if (!isRecord(json) || typeof json.challenge !== "string" || !isRecord(json.rp) || !isRecord(json.user)) return null;
  const { rp, user } = json;
  if (typeof rp.id !== "string" || typeof rp.name !== "string") return null;
  if (typeof user.id !== "string" || typeof user.name !== "string" || typeof user.displayName !== "string") return null;
  const challenge = base64urlToBytes(json.challenge);
  const userId = base64urlToBytes(user.id);
  const exclude = descriptors(json.excludeCredentials);
  if (challenge === null || userId === null || exclude === null || !Array.isArray(json.pubKeyCredParams)) return null;
  const params: PublicKeyCredentialParameters[] = [];
  for (const entry of json.pubKeyCredParams as unknown[]) {
    if (!isRecord(entry) || entry.type !== "public-key" || typeof entry.alg !== "number") return null;
    params.push({ type: "public-key", alg: entry.alg });
  }
  const options: PublicKeyCredentialCreationOptions = {
    challenge,
    rp: { id: rp.id, name: rp.name },
    user: { id: userId, name: user.name, displayName: user.displayName },
    pubKeyCredParams: params,
    excludeCredentials: exclude,
  };
  if (typeof json.timeout === "number") options.timeout = json.timeout;
  if (typeof json.attestation === "string") options.attestation = json.attestation as AttestationConveyancePreference;
  if (isRecord(json.authenticatorSelection)) {
    const selection = json.authenticatorSelection;
    options.authenticatorSelection = {
      ...(typeof selection.residentKey === "string" ? { residentKey: selection.residentKey as ResidentKeyRequirement } : {}),
      ...(typeof selection.requireResidentKey === "boolean" ? { requireResidentKey: selection.requireResidentKey } : {}),
      ...(typeof selection.userVerification === "string" ? { userVerification: selection.userVerification as UserVerificationRequirement } : {}),
    };
  }
  return options;
}

/** The request options of POST /passkeys/signin/options or /reverify/options as the browser takes them; null when malformed. */
export function requestOptions(json: unknown): PublicKeyCredentialRequestOptions | null {
  if (!isRecord(json) || typeof json.challenge !== "string") return null;
  const challenge = base64urlToBytes(json.challenge);
  const allow = descriptors(json.allowCredentials);
  if (challenge === null || allow === null) return null;
  const options: PublicKeyCredentialRequestOptions = { challenge, allowCredentials: allow };
  if (typeof json.rpId === "string") options.rpId = json.rpId;
  if (typeof json.timeout === "number") options.timeout = json.timeout;
  if (typeof json.userVerification === "string") options.userVerification = json.userVerification as UserVerificationRequirement;
  return options;
}

/** A registration credential as the register/verify route reads it. */
export interface RegistrationJSON {
  readonly id: string;
  readonly rawId: string;
  readonly type: "public-key";
  readonly response: { readonly clientDataJSON: string; readonly attestationObject: string; readonly transports?: readonly string[] };
}

/** An assertion credential as the signin/verify and reverify/verify routes read it. */
export interface AssertionJSON {
  readonly id: string;
  readonly rawId: string;
  readonly type: "public-key";
  readonly response: { readonly clientDataJSON: string; readonly authenticatorData: string; readonly signature: string; readonly userHandle?: string };
}

/** What a browser call ended in. */
export type Ceremony<T> = { readonly kind: "ok"; readonly credential: T } | { readonly kind: "cancelled" } | { readonly kind: "exists" } | { readonly kind: "failed" };

function browserError(error: unknown, adding: boolean): Ceremony<never> {
  const name = error !== null && typeof error === "object" && "name" in error ? (error as { name: unknown }).name : undefined;
  if (name === "NotAllowedError") return { kind: "cancelled" };
  if (adding && name === "InvalidStateError") return { kind: "exists" };
  return { kind: "failed" };
}

/** The credential's id, rawId and type, or null when the browser gave something else. */
function base(credential: Credential | null): { id: string; rawId: string; response: AuthenticatorResponse } | null {
  if (credential === null || credential.type !== "public-key") return null;
  const key = credential as PublicKeyCredential;
  if (!isBuffer(key.rawId) || key.response === null || typeof key.response !== "object") return null;
  const rawId = bytesToBase64url(key.rawId);
  return { id: rawId, rawId, response: key.response };
}

/** Runs navigator.credentials.create with the register options and writes the new credential as JSON. */
export async function createCredential(json: unknown): Promise<Ceremony<RegistrationJSON>> {
  const publicKey = creationOptions(json);
  if (publicKey === null || !passkeysSupported()) return { kind: "failed" };
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (error) {
    return browserError(error, true);
  }
  const head = base(credential);
  if (head === null) return { kind: "failed" };
  const response = head.response as AuthenticatorAttestationResponse;
  if (!isBuffer(response.attestationObject) || !isBuffer(response.clientDataJSON)) return { kind: "failed" };
  let transports: string[] | undefined;
  if (typeof response.getTransports === "function") {
    try {
      transports = response.getTransports().filter((item) => typeof item === "string");
    } catch {
      transports = undefined;
    }
  }
  return {
    kind: "ok",
    credential: {
      id: head.id,
      rawId: head.rawId,
      type: "public-key",
      response: {
        clientDataJSON: bytesToBase64url(response.clientDataJSON),
        attestationObject: bytesToBase64url(response.attestationObject),
        ...(transports === undefined ? {} : { transports }),
      },
    },
  };
}

/**
 * Runs navigator.credentials.get with the sign-in or reverify options and writes the assertion as JSON. Autofill
 * (autofill.ts) passes mediation "conditional" and its AbortSignal, and drops the answer of a request it aborted.
 */
export async function getAssertion(
  json: unknown,
  request: { readonly mediation?: "conditional"; readonly signal?: AbortSignal } = {},
): Promise<Ceremony<AssertionJSON>> {
  const publicKey = requestOptions(json);
  if (publicKey === null || !passkeysSupported()) return { kind: "failed" };
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey,
      ...(request.mediation === undefined ? {} : { mediation: request.mediation }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    });
  } catch (error) {
    return browserError(error, false);
  }
  const head = base(credential);
  if (head === null) return { kind: "failed" };
  const response = head.response as AuthenticatorAssertionResponse;
  if (!isBuffer(response.authenticatorData) || !isBuffer(response.signature) || !isBuffer(response.clientDataJSON)) return { kind: "failed" };
  const handle = isBuffer(response.userHandle) && response.userHandle.byteLength > 0 ? bytesToBase64url(response.userHandle) : undefined;
  return {
    kind: "ok",
    credential: {
      id: head.id,
      rawId: head.rawId,
      type: "public-key",
      response: {
        clientDataJSON: bytesToBase64url(response.clientDataJSON),
        authenticatorData: bytesToBase64url(response.authenticatorData),
        signature: bytesToBase64url(response.signature),
        ...(handle === undefined ? {} : { userHandle: handle }),
      },
    },
  };
}

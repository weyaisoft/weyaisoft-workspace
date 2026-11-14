// TST-0127: a fake of the browser's passkey API. PublicKeyCredential is a constructor whose JSON helpers record any
// call, so a test can prove the package never uses them; navigator.credentials.create and get answer from queues the
// test fills with a credential, a DOMException by name, or a promise it settles later. Every options object the
// package passes is recorded, so a test can read the bytes it decoded.

import { vi } from "vitest";

export const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
export const raw = (values: readonly number[]): ArrayBuffer => new Uint8Array(values).buffer as ArrayBuffer;
export const list = (buffer: BufferSource | undefined): number[] =>
  buffer === undefined ? [] : [...(buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength))];

/** A credential id with bytes that need the base64url alphabet's - and _: [251, 255, 191] is "-_-_" in base64url. */
export const CREDENTIAL_ID = [251, 255, 191, 1, 2, 3];
export const CREDENTIAL_ID_TEXT = "-_-_AQID";

export function registration(id: readonly number[] = CREDENTIAL_ID): unknown {
  return {
    type: "public-key",
    id: "ignored-by-the-package",
    rawId: raw(id),
    response: { clientDataJSON: bytes('{"type":"webauthn.create"}'), attestationObject: raw([163, 99, 102, 109, 116]), getTransports: () => ["internal", "hybrid"] },
    toJSON: () => fake.calls.push("credential.toJSON"),
  };
}

export function assertion(id: readonly number[] = CREDENTIAL_ID, userHandle: ArrayBuffer | null = bytes("user_a")): unknown {
  return {
    type: "public-key",
    id: "ignored-by-the-package",
    rawId: raw(id),
    response: { clientDataJSON: bytes('{"type":"webauthn.get"}'), authenticatorData: raw([73, 150, 13, 229]), signature: raw([48, 69, 2, 33]), userHandle },
    toJSON: () => fake.calls.push("credential.toJSON"),
  };
}

type Answer = unknown | { readonly throws: string } | Promise<unknown>;

export const fake = {
  /** The helper calls that must never happen, by name. */
  calls: [] as string[],
  createOptions: [] as PublicKeyCredentialCreationOptions[],
  getOptions: [] as PublicKeyCredentialRequestOptions[],
  creates: [] as Answer[],
  gets: [] as Answer[],
};

/** A DOMException the browser would throw, by name. */
export const throws = (name: string): { readonly throws: string } => ({ throws: name });

/** An answer the test settles later. */
export function held(): { readonly promise: Promise<unknown>; resolve(value: unknown): void; reject(name: string): void } {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((ok, no) => {
    resolve = ok;
    reject = no;
  });
  return { promise, resolve, reject: (name) => reject(new DOMException("held", name)) };
}

async function answer(queue: Answer[], what: string): Promise<unknown> {
  const next = queue.shift();
  if (next === undefined) throw new Error(`no ${what} answer queued`);
  if (next !== null && typeof next === "object" && "throws" in next) throw new DOMException("refused", (next as { throws: string }).throws);
  return next;
}

/** Empties the queues and the records; installComponents calls it before each test and removes the fake after. */
export function resetWebAuthn(): void {
  fake.calls = [];
  fake.createOptions = [];
  fake.getOptions = [];
  fake.creates = [];
  fake.gets = [];
}

export function supportPasskeys(): void {
  const PublicKeyCredential = function PublicKeyCredential(): void {} as unknown as Record<string, unknown>;
  PublicKeyCredential.parseCreationOptionsFromJSON = () => fake.calls.push("parseCreationOptionsFromJSON");
  PublicKeyCredential.parseRequestOptionsFromJSON = () => fake.calls.push("parseRequestOptionsFromJSON");
  vi.stubGlobal("PublicKeyCredential", PublicKeyCredential);
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: {
      create: async (options: CredentialCreationOptions) => {
        fake.createOptions.push(options.publicKey as PublicKeyCredentialCreationOptions);
        return answer(fake.creates, "create");
      },
      get: async (options: CredentialRequestOptions) => {
        fake.getOptions.push(options.publicKey as PublicKeyCredentialRequestOptions);
        return answer(fake.gets, "get");
      },
    },
  });
}

/** A browser with no passkey support: neither PublicKeyCredential nor navigator.credentials. */
export function removePasskeys(): void {
  delete (window as { PublicKeyCredential?: unknown }).PublicKeyCredential;
  delete (navigator as { credentials?: unknown }).credentials;
}

// ---- the server's options, as core makes them --------------------------------------------------------------------

export const REGISTER_OPTIONS = {
  challenge: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  rp: { id: "localhost", name: "localhost" },
  user: { id: "dXNlcl9h", name: "ada-lovelace", displayName: "Ada Lovelace" },
  pubKeyCredParams: [
    { type: "public-key", alg: -7 },
    { type: "public-key", alg: -257 },
  ],
  timeout: 120_000,
  attestation: "none",
  authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
  excludeCredentials: [{ type: "public-key", id: "AQID", transports: ["internal"] }],
};

export const SIGN_IN_OPTIONS = {
  challenge: "_-8",
  rpId: "localhost",
  timeout: 120_000,
  userVerification: "required",
  allowCredentials: [],
};

export const REVERIFY_OPTIONS = { ...SIGN_IN_OPTIONS, challenge: "BAUG", allowCredentials: [{ type: "public-key", id: "-_-_AQID", transports: [] }] };

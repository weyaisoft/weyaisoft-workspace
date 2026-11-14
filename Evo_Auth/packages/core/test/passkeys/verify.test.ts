// TST-0124: verifyRegistration and verifyAssertion accept real registrations and sign-ins captured from Chromium,
// Firefox and WebKit, and ES256 and RS256 ceremonies built here as an authenticator would; and refuse, each with the
// one generic refusal and a reason code that carries no value, a wrong type, challenge or origin, crossOrigin true, a
// wrong rpId, a missing user-present or user-verified flag, a tampered signature, a signature by another key, an
// unsupported key or algorithm, malformed CBOR and authenticator data, and oversized inputs.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { MAX_AUTHENTICATOR_DATA_BYTES, MAX_CREDENTIAL_ID_BYTES, parseAuthenticatorData } from "../../src/passkeys/authenticator-data.js";
import {
  type AssertionResponse,
  MAX_ATTESTATION_OBJECT_BYTES,
  MAX_CLIENT_DATA_BYTES,
  MAX_SIGNATURE_BYTES,
  PASSKEY_FAILURES,
  type PasskeyExpectation,
  type RegistrationResponse,
  verifyAssertion,
  verifyRegistration,
} from "../../src/passkeys/verify.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { sha256 } from "../../src/crypto/digest.js";
import {
  AT,
  type Authenticator,
  BE,
  BS,
  ED,
  type Encodable,
  UP,
  UV,
  attestationObject,
  authData,
  cbor,
  clientData,
  concat,
  newEs256Authenticator,
  newRs256Authenticator,
} from "./authenticator.js";

const ORIGIN = "https://app.example.com";
const RP_ID = "example.com";

function b64(text: string): Uint8Array<ArrayBuffer> {
  const bytes = base64urlDecode(text);
  if (bytes === null) throw new Error("fixture is not base64url");
  return bytes;
}

function expectation(challenge: Uint8Array, changes: Partial<PasskeyExpectation> = {}): PasskeyExpectation {
  return { challenge, origin: ORIGIN, rpId: RP_ID, ...changes };
}

interface RegistrationOptions {
  readonly type?: string;
  readonly challenge?: Uint8Array;
  readonly origin?: string;
  readonly crossOrigin?: unknown;
  readonly rpId?: string;
  readonly flags?: number;
  readonly signCount?: number;
  readonly cose?: Uint8Array;
}

async function register(authenticator: Authenticator, challenge: Uint8Array, options: RegistrationOptions = {}): Promise<RegistrationResponse> {
  const data = await authData({
    rpId: options.rpId ?? RP_ID,
    flags: options.flags ?? UP | UV | AT,
    signCount: options.signCount ?? 0,
    attested: { credentialId: authenticator.credentialId, cose: options.cose ?? authenticator.cose },
  });
  return {
    clientDataJSON: clientData({
      type: options.type ?? "webauthn.create",
      challenge: options.challenge ?? challenge,
      origin: options.origin ?? ORIGIN,
      ...("crossOrigin" in options ? { crossOrigin: options.crossOrigin } : { crossOrigin: false }),
    }),
    attestationObject: attestationObject(data),
  };
}

async function assert(
  authenticator: Authenticator,
  challenge: Uint8Array,
  options: RegistrationOptions & { readonly signer?: Authenticator } = {},
): Promise<AssertionResponse> {
  const authenticatorData = await authData({ rpId: options.rpId ?? RP_ID, flags: options.flags ?? UP | UV, signCount: options.signCount ?? 7 });
  const clientDataJSON = clientData({
    type: options.type ?? "webauthn.get",
    challenge: options.challenge ?? challenge,
    origin: options.origin ?? ORIGIN,
    ...("crossOrigin" in options ? { crossOrigin: options.crossOrigin } : {}),
  });
  const signature = await (options.signer ?? authenticator).sign(concat(authenticatorData, await sha256(clientDataJSON)));
  return { clientDataJSON, authenticatorData, signature };
}

function storedKeyOf(authenticator: Authenticator) {
  return { publicKey: base64urlEncode(authenticator.cose), algorithm: authenticator.algorithm };
}

function newChallenge(): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(32));
}

describe("real credentials captured from three browsers", () => {
  for (const browser of ["chromium", "firefox", "webkit"]) {
    it(`verifies the ${browser} registration and then its sign-in with the returned key`, async () => {
      const capture = JSON.parse(readFileSync(new URL(`./fixtures/capture-${browser}.json`, import.meta.url), "utf8"));
      const reg = capture.registration;
      const registration = await verifyRegistration(
        { clientDataJSON: b64(reg.clientDataJSON), attestationObject: b64(reg.attestationObject) },
        { challenge: b64(reg.challenge), origin: capture.origin, rpId: "localhost" },
      );
      expect(registration).toMatchObject({ ok: true, credentialId: reg.id, algorithm: -7, signCount: 0, backupEligible: false, backedUp: false });
      if (!registration.ok) return;

      const asr = capture.assertion;
      const response = { clientDataJSON: b64(asr.clientDataJSON), authenticatorData: b64(asr.authenticatorData), signature: b64(asr.signature) };
      const expected = { challenge: b64(asr.challenge), origin: capture.origin, rpId: "localhost" };
      const stored = { publicKey: registration.publicKey, algorithm: registration.algorithm };
      expect(await verifyAssertion(response, expected, stored)).toEqual({ ok: true, signCount: 1, backupEligible: false, backedUp: false });

      // The same sign-in against another challenge, origin or rpId is refused.
      expect(await verifyAssertion(response, { ...expected, challenge: b64(reg.challenge) }, stored)).toEqual({ ok: false, reason: "wrong_challenge" });
      expect(await verifyAssertion(response, { ...expected, origin: "http://localhost" }, stored)).toEqual({ ok: false, reason: "wrong_origin" });
      expect(await verifyAssertion(response, { ...expected, rpId: "example.com" }, stored)).toEqual({ ok: false, reason: "wrong_rp_id" });
    });
  }
});

for (const [name, make] of [
  ["ES256", newEs256Authenticator],
  ["RS256", () => newRs256Authenticator()],
] as const) {
  describe(`${name} ceremonies built in the test`, () => {
    it("registers, then signs in with the stored key", async () => {
      const authenticator = await make();
      const challenge = newChallenge();
      const registration = await verifyRegistration(await register(authenticator, challenge), expectation(challenge));
      expect(registration).toEqual({
        ok: true,
        credentialId: base64urlEncode(authenticator.credentialId),
        publicKey: base64urlEncode(authenticator.cose),
        algorithm: authenticator.algorithm,
        signCount: 0,
        backupEligible: false,
        backedUp: false,
      });
      if (!registration.ok) return;

      const signIn = newChallenge();
      const stored = { publicKey: registration.publicKey, algorithm: registration.algorithm };
      expect(await verifyAssertion(await assert(authenticator, signIn), expectation(signIn), stored)).toEqual({
        ok: true,
        signCount: 7,
        backupEligible: false,
        backedUp: false,
      });
    });

    it("returns the backup flags and the counter as the authenticator sent them", async () => {
      const authenticator = await make();
      const challenge = newChallenge();
      const synced = await verifyRegistration(await register(authenticator, challenge, { flags: UP | UV | AT | BE | BS, signCount: 5 }), expectation(challenge));
      expect(synced).toMatchObject({ ok: true, signCount: 5, backupEligible: true, backedUp: true });
      const response = await assert(authenticator, challenge, { flags: UP | UV | BE, signCount: 0xffffffff });
      expect(await verifyAssertion(response, expectation(challenge), storedKeyOf(authenticator))).toEqual({
        ok: true,
        signCount: 0xffffffff,
        backupEligible: true,
        backedUp: false,
      });
    });

    it("refuses a registration the server must refuse by itself", async () => {
      const authenticator = await make();
      const challenge = newChallenge();
      const cases: [RegistrationOptions, string][] = [
        [{ type: "webauthn.get" }, "wrong_type"],
        [{ challenge: newChallenge() }, "wrong_challenge"],
        [{ origin: "https://evil.example.com" }, "wrong_origin"],
        [{ origin: `${ORIGIN}/` }, "wrong_origin"],
        [{ crossOrigin: true }, "cross_origin"],
        [{ rpId: "evil.example.com" }, "wrong_rp_id"],
        [{ flags: UV | AT }, "user_not_present"],
        [{ flags: UP | AT }, "user_not_verified"],
      ];
      for (const [options, reason] of cases) {
        expect(await verifyRegistration(await register(authenticator, challenge, options), expectation(challenge))).toEqual({ ok: false, reason });
      }
    });

    it("refuses a sign-in the server must refuse by itself", async () => {
      const authenticator = await make();
      const other = await make();
      const challenge = newChallenge();
      const stored = storedKeyOf(authenticator);
      const cases: [Parameters<typeof assert>[2], string][] = [
        [{ type: "webauthn.create" }, "wrong_type"],
        [{ challenge: newChallenge() }, "wrong_challenge"],
        [{ origin: "https://evil.example.com" }, "wrong_origin"],
        [{ crossOrigin: true }, "cross_origin"],
        [{ rpId: "evil.example.com" }, "wrong_rp_id"],
        [{ flags: UV }, "user_not_present"],
        [{ flags: UP }, "user_not_verified"],
        [{ signer: other }, "bad_signature"],
      ];
      for (const [options, reason] of cases) {
        expect(await verifyAssertion(await assert(authenticator, challenge, options), expectation(challenge), stored)).toEqual({ ok: false, reason });
      }

      // Every bit of the signature counts.
      const good = await assert(authenticator, challenge);
      for (const index of [0, good.signature.length >> 1, good.signature.length - 1]) {
        const signature = new Uint8Array(good.signature);
        signature[index]! ^= 0x01;
        expect(await verifyAssertion({ ...good, signature }, expectation(challenge), stored)).toEqual({ ok: false, reason: "bad_signature" });
      }
      // So does every byte it covers.
      const authenticatorData = new Uint8Array(good.authenticatorData);
      authenticatorData[36]! ^= 0x01;
      expect(await verifyAssertion({ ...good, authenticatorData }, expectation(challenge), stored)).toEqual({ ok: false, reason: "bad_signature" });
      const clientDataJSON = utf8(new TextDecoder().decode(good.clientDataJSON).replace("}", ',"extra":1}'));
      expect(await verifyAssertion({ ...good, clientDataJSON }, expectation(challenge), stored)).toEqual({ ok: false, reason: "bad_signature" });

      // The key of another passkey, or this key under the other algorithm, is refused.
      expect(await verifyAssertion(good, expectation(challenge), storedKeyOf(other))).toEqual({ ok: false, reason: "bad_signature" });
      expect(await verifyAssertion(good, expectation(challenge), { ...stored, algorithm: stored.algorithm === -7 ? -257 : -7 })).toEqual({
        ok: false,
        reason: "invalid_stored_key",
      });
    });
  });
}

describe("client data", () => {
  it("ignores members it does not read, such as topOrigin", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const response = await register(authenticator, challenge);
    const clientDataJSON = clientData({
      type: "webauthn.create",
      challenge,
      origin: ORIGIN,
      extra: { topOrigin: "https://other.example.com", other_keys_can_be_added_here: "x" },
    });
    expect(await verifyRegistration({ ...response, clientDataJSON }, expectation(challenge))).toMatchObject({ ok: true });
  });

  it("refuses crossOrigin unless it is absent or false, and client data that is not a UTF-8 JSON object", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const response = await register(authenticator, challenge);
    const withClient = (clientDataJSON: Uint8Array) => verifyRegistration({ ...response, clientDataJSON }, expectation(challenge));
    const base = { type: "webauthn.create", challenge, origin: ORIGIN };

    expect(await withClient(clientData(base))).toMatchObject({ ok: true });
    expect(await withClient(clientData({ ...base, crossOrigin: "true" }))).toEqual({ ok: false, reason: "cross_origin" });
    expect(await withClient(clientData({ ...base, crossOrigin: 1 }))).toEqual({ ok: false, reason: "cross_origin" });
    expect(await withClient(utf8("[]"))).toEqual({ ok: false, reason: "malformed_client_data" });
    expect(await withClient(utf8("not json"))).toEqual({ ok: false, reason: "malformed_client_data" });
    expect(await withClient(concat(Uint8Array.of(0xef, 0xbb, 0xbf), clientData(base)))).toEqual({ ok: false, reason: "malformed_client_data" });
    expect(await withClient(concat(clientData(base).subarray(0, 10), Uint8Array.of(0xff), clientData(base).subarray(10)))).toEqual({
      ok: false,
      reason: "malformed_client_data",
    });
    // A padded or otherwise non-canonical challenge is a different challenge.
    const padded = utf8(JSON.stringify({ ...base, challenge: `${base64urlEncode(challenge)}=` }));
    expect(await withClient(padded)).toEqual({ ok: false, reason: "wrong_challenge" });
  });
});

describe("unsupported keys and malformed structures", () => {
  it("refuses a registration whose key is of another type or algorithm, or off the curve", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const x = new Uint8Array(32).fill(1);
    const keys: Map<number, Encodable>[] = [
      new Map<number, Encodable>([[1, 1], [3, -8], [-1, 6], [-2, x]]), // Ed25519
      new Map<number, Encodable>([[1, 2], [3, -35], [-1, 2], [-2, new Uint8Array(48)], [-3, new Uint8Array(48)]]), // ES384
      new Map<number, Encodable>([[1, 2], [3, -7], [-1, 1], [-2, x], [-3, x]]), // not on the curve
    ];
    for (const key of keys) {
      expect(await verifyRegistration(await register(authenticator, challenge, { cose: cbor(key) }), expectation(challenge))).toEqual({
        ok: false,
        reason: "unsupported_key",
      });
    }
  });

  it("refuses attestation objects that are not well-formed CBOR of the expected shape", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const good = await register(authenticator, challenge);
    const data = await authData({ rpId: RP_ID, flags: UP | UV | AT, attested: { credentialId: authenticator.credentialId, cose: authenticator.cose } });
    const objects: [Uint8Array, string][] = [
      [concat(good.attestationObject, Uint8Array.of(0)), "malformed_attestation"], // trailing byte
      [concat(Uint8Array.of(0xbf), good.attestationObject.subarray(1), Uint8Array.of(0xff)), "malformed_attestation"], // indefinite map
      [cbor([1, 2]), "malformed_attestation"],
      [cbor(new Map<string, Encodable>([["fmt", "none"], ["authData", data]])), "malformed_attestation"],
      [cbor(new Map<string, Encodable>([["fmt", "none"], ["attStmt", new Map()], ["authData", "text"]])), "malformed_attestation"],
      [concat(Uint8Array.of(0xa4), cbor("fmt"), cbor("none"), cbor("attStmt"), cbor(new Map()), cbor("authData"), cbor(data), cbor("fmt"), cbor("packed")), "malformed_attestation"], // fmt twice
      [attestationObject(data.subarray(0, data.length - 1)), "malformed_authenticator_data"], // COSE key cut short
      [attestationObject(concat(data, Uint8Array.of(0))), "malformed_authenticator_data"], // a byte after the key
      [attestationObject(data.subarray(0, 37)), "malformed_authenticator_data"], // AT set, no credential data
    ];
    for (const [attestation, reason] of objects) {
      expect(await verifyRegistration({ ...good, attestationObject: attestation }, expectation(challenge))).toEqual({ ok: false, reason });
    }

    // Registration authenticator data without AT carries no key.
    const noKey = await authData({ rpId: RP_ID, flags: UP | UV });
    expect(await verifyRegistration({ ...good, attestationObject: attestationObject(noKey) }, expectation(challenge))).toEqual({
      ok: false,
      reason: "malformed_authenticator_data",
    });
  });

  it("refuses sign-in authenticator data that carries a credential or bytes after it", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const good = await assert(authenticator, challenge);
    for (const authenticatorData of [concat(good.authenticatorData, Uint8Array.of(0)), good.authenticatorData.subarray(0, 36)]) {
      expect(await verifyAssertion({ ...good, authenticatorData }, expectation(challenge), storedKeyOf(authenticator))).toEqual({
        ok: false,
        reason: "malformed_authenticator_data",
      });
    }
    const attested = await authData({ rpId: RP_ID, flags: UP | UV | AT, attested: { credentialId: authenticator.credentialId, cose: authenticator.cose } });
    expect(await verifyAssertion({ ...good, authenticatorData: attested }, expectation(challenge), storedKeyOf(authenticator))).toEqual({
      ok: false,
      reason: "malformed_authenticator_data",
    });
  });

  it("refuses a stored key that does not decode or import", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const good = await assert(authenticator, challenge);
    for (const stored of [
      { publicKey: "not base64url!", algorithm: -7 },
      { publicKey: base64urlEncode(cbor(new Map([[1, 1]]))), algorithm: -7 },
      { publicKey: base64urlEncode(authenticator.cose), algorithm: -8 },
      null,
    ]) {
      expect(await verifyAssertion(good, expectation(challenge), stored as never)).toEqual({ ok: false, reason: "invalid_stored_key" });
    }
  });

  it("refuses an ES256 signature that is raw rather than DER", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const good = await assert(authenticator, challenge);
    expect(await verifyAssertion({ ...good, signature: new Uint8Array(64) }, expectation(challenge), storedKeyOf(authenticator))).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("authenticator data", () => {
  it("parses the flags, the counter, the credential and the extensions that follow it", async () => {
    const authenticator = await newEs256Authenticator();
    const extensions = cbor(new Map<string, Encodable>([["credProtect", 2]]));
    const data = await authData({
      rpId: RP_ID,
      flags: UP | UV | BE | AT | ED,
      signCount: 0x01020304,
      attested: { credentialId: authenticator.credentialId, cose: authenticator.cose },
      extensions,
    });
    const parsed = parseAuthenticatorData(data);
    expect(parsed?.rpIdHash).toEqual(await sha256(RP_ID));
    expect(parsed?.flags).toEqual({ userPresent: true, userVerified: true, backupEligible: true, backedUp: false });
    expect(parsed?.signCount).toBe(0x01020304);
    expect(parsed?.attested?.credentialId).toEqual(authenticator.credentialId);
    expect(parsed?.attested?.publicKeyBytes).toEqual(authenticator.cose);

    // ED set: the extensions must be one map taking exactly what is left.
    const flagsOnly = async (flags: number, tail: Uint8Array = new Uint8Array(0)) => concat(await authData({ rpId: RP_ID, flags }), tail);
    expect(parseAuthenticatorData(await flagsOnly(UP | ED, extensions))).not.toBeNull();
    expect(parseAuthenticatorData(await flagsOnly(UP | ED))).toBeNull();
    expect(parseAuthenticatorData(await flagsOnly(UP | ED, cbor([1])))).toBeNull();
    expect(parseAuthenticatorData(await flagsOnly(UP | ED, concat(extensions, Uint8Array.of(0))))).toBeNull();
    expect(parseAuthenticatorData(await flagsOnly(UP, extensions))).toBeNull();
    // Backed up but not backup-eligible is not a valid state.
    expect(parseAuthenticatorData(await flagsOnly(UP | BS))).toBeNull();
  });

  it("refuses a credential id that is empty, over the limit or longer than the data", async () => {
    const authenticator = await newEs256Authenticator();
    const build = (credentialId: Uint8Array) => authData({ rpId: RP_ID, flags: UP | UV | AT, attested: { credentialId, cose: authenticator.cose } });
    expect(parseAuthenticatorData(await build(new Uint8Array(MAX_CREDENTIAL_ID_BYTES)))).not.toBeNull();
    expect(parseAuthenticatorData(await build(new Uint8Array(0)))).toBeNull();
    expect(parseAuthenticatorData(await build(new Uint8Array(MAX_CREDENTIAL_ID_BYTES + 1)))).toBeNull();
    const data = await build(new Uint8Array(16));
    data[54] = 0xff; // the low byte of the id length: 255, more than is left
    expect(parseAuthenticatorData(data)).toBeNull();
  });
});

describe("sizes", () => {
  it("refuses each input over its cap before any other check", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const reg = await register(authenticator, challenge);
    const asr = await assert(authenticator, challenge);
    const stored = storedKeyOf(authenticator);
    const oversized = { ok: false, reason: "oversized" };

    expect(await verifyRegistration({ ...reg, clientDataJSON: new Uint8Array(MAX_CLIENT_DATA_BYTES + 1) }, expectation(challenge))).toEqual(oversized);
    expect(await verifyRegistration({ ...reg, attestationObject: new Uint8Array(MAX_ATTESTATION_OBJECT_BYTES + 1) }, expectation(challenge))).toEqual(oversized);
    const bigAuthData = await authData({
      rpId: RP_ID,
      flags: UP | UV | AT | ED,
      attested: { credentialId: authenticator.credentialId, cose: authenticator.cose },
      extensions: cbor(new Map<string, Encodable>([["pad", new Uint8Array(MAX_AUTHENTICATOR_DATA_BYTES)]])),
    });
    expect(await verifyRegistration({ ...reg, attestationObject: attestationObject(bigAuthData) }, expectation(challenge))).toEqual(oversized);

    expect(await verifyAssertion({ ...asr, clientDataJSON: new Uint8Array(MAX_CLIENT_DATA_BYTES + 1) }, expectation(challenge), stored)).toEqual(oversized);
    expect(await verifyAssertion({ ...asr, authenticatorData: new Uint8Array(MAX_AUTHENTICATOR_DATA_BYTES + 1) }, expectation(challenge), stored)).toEqual(oversized);
    expect(await verifyAssertion({ ...asr, signature: new Uint8Array(MAX_SIGNATURE_BYTES + 1) }, expectation(challenge), stored)).toEqual(oversized);
  });
});

describe("the refusal", () => {
  it("is a value for anything a caller hands in, never a throw, and names no value", async () => {
    const authenticator = await newEs256Authenticator();
    const challenge = newChallenge();
    const reg = await register(authenticator, challenge);
    const asr = await assert(authenticator, challenge);
    const stored = storedKeyOf(authenticator);

    expect(await verifyRegistration(null as never, expectation(challenge))).toEqual({ ok: false, reason: "malformed_input" });
    expect(await verifyRegistration({ ...reg, clientDataJSON: "x" } as never, expectation(challenge))).toEqual({ ok: false, reason: "malformed_input" });
    expect(await verifyAssertion({ ...asr, signature: [1, 2] } as never, expectation(challenge), stored)).toEqual({ ok: false, reason: "malformed_input" });
    for (const bad of [null, {}, { ...expectation(challenge), challenge: new Uint8Array(0) }, { ...expectation(challenge), origin: 1 }, { ...expectation(challenge), rpId: "" }]) {
      expect(await verifyRegistration(reg, bad as never)).toEqual({ ok: false, reason: "invalid_expectation" });
      expect(await verifyAssertion(asr, bad as never, stored)).toEqual({ ok: false, reason: "invalid_expectation" });
    }

    // A refusal holds the reason code alone, one of the fixed list.
    const refusal = await verifyAssertion(asr, expectation(newChallenge()), stored);
    expect(Object.keys(refusal).sort()).toEqual(["ok", "reason"]);
    expect(PASSKEY_FAILURES).toContain((refusal as { reason: string }).reason);
    expect(Object.isFrozen(refusal)).toBe(true);
  });
});

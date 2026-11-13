// SPDX-License-Identifier: MIT
// The options the browser's navigator.credentials call takes (ARC-0073, review 14 section 3), in the JSON form, with
// every byte string in base64url, for the React side to convert by hand. Registration asks for a discoverable credential
// with user verification required, attestation none, the algorithms ES256 and RS256, and the user's existing passkeys
// in excludeCredentials so one device is not registered twice. Sign-in lists no credential, so the browser offers the
// discoverable ones. Reverification lists only the user's own. The user handle is the user's id as UTF-8 bytes.
// Transports are passed through as stored and decide nothing.

import { base64urlEncode, utf8 } from "../crypto/encoding.js";
import { PASSKEY_CHALLENGE_LIFETIME_SECONDS } from "./ceremony.js";
import { COSE_ES256, COSE_RS256 } from "./cose.js";

/** One credential named in excludeCredentials or allowCredentials. */
export interface CredentialDescriptorJSON {
  readonly type: "public-key";
  /** The credential id in base64url. */
  readonly id: string;
  readonly transports: readonly string[];
}

export interface RegistrationOptionsJSON {
  readonly challenge: string;
  readonly rp: { readonly id: string; readonly name: string };
  readonly user: { readonly id: string; readonly name: string; readonly displayName: string };
  readonly pubKeyCredParams: readonly { readonly type: "public-key"; readonly alg: number }[];
  readonly timeout: number;
  readonly attestation: "none";
  readonly authenticatorSelection: {
    readonly residentKey: "required";
    readonly requireResidentKey: true;
    readonly userVerification: "required";
  };
  readonly excludeCredentials: readonly CredentialDescriptorJSON[];
}

export interface AssertionOptionsJSON {
  readonly challenge: string;
  readonly rpId: string;
  readonly timeout: number;
  readonly userVerification: "required";
  readonly allowCredentials: readonly CredentialDescriptorJSON[];
}

/** A stored passkey as the options name it: its credential id in base64url and its transports. */
export interface KnownCredential {
  readonly credentialId: string;
  readonly transports: readonly string[];
}

/** The browser's timeout in milliseconds: the challenge's life, so the prompt never outlives the cookie. */
const TIMEOUT_MS = PASSKEY_CHALLENGE_LIFETIME_SECONDS * 1000;

function descriptors(credentials: readonly KnownCredential[]): CredentialDescriptorJSON[] {
  return credentials.map((credential) => ({ type: "public-key", id: credential.credentialId, transports: [...credential.transports] }));
}

/**
 * The options for adding a passkey. `userId` becomes the user handle; `userName` and `displayName` are what the
 * authenticator shows for the account; `exclude` is the user's existing passkeys.
 */
export function registrationOptions(input: {
  readonly challenge: Uint8Array;
  readonly rpId: string;
  readonly userId: string;
  readonly userName: string;
  readonly displayName: string;
  readonly exclude: readonly KnownCredential[];
}): RegistrationOptionsJSON {
  return {
    challenge: base64urlEncode(input.challenge),
    rp: { id: input.rpId, name: input.rpId },
    user: { id: base64urlEncode(utf8(input.userId)), name: input.userName, displayName: input.displayName },
    pubKeyCredParams: [
      { type: "public-key", alg: COSE_ES256 },
      { type: "public-key", alg: COSE_RS256 },
    ],
    timeout: TIMEOUT_MS,
    attestation: "none",
    authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
    excludeCredentials: descriptors(input.exclude),
  };
}

/** The options for a sign-in (`allow` empty: any discoverable credential) or a reverification (`allow` the user's own). */
export function assertionOptions(input: { readonly challenge: Uint8Array; readonly rpId: string; readonly allow: readonly KnownCredential[] }): AssertionOptionsJSON {
  return {
    challenge: base64urlEncode(input.challenge),
    rpId: input.rpId,
    timeout: TIMEOUT_MS,
    userVerification: "required",
    allowCredentials: descriptors(input.allow),
  };
}

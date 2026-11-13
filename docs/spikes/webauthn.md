<!-- trace: BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 BRN-0097 BRN-0098 BRN-0099 REQ-0128 REQ-0129 IMP-0083 -->
# Passkey spike: verification in the Convex runtime, and a virtual authenticator in three browsers

Run on 2026-11-13 on Windows 11 by a spike agent, in its own worktree at master `eba9580`. Throwaway code was under `temp/spike-passkeys/` and is not committed. No Convex account, login or cloud deployment was used; the key pairs were made in the test scripts and their private keys stayed in memory. This page records the agent's account of what its scripts printed; the lead did not run them again.

It answers the two facts review 14 (`.design/evo-auth-spec-review-14.md` section 3) marked unproven.

**Verdict: both hold.** Passkey verification can stay in Convex's default runtime, and the three-browser suite can drive passkeys, with the limits listed below.

## Versions

| Item | Version |
|---|---|
| node | v26.3.0 |
| Convex command line | 1.49.0 |
| Convex local backend | `precompiled-2026-10-22-1447815`, fetched by `pnpm local-backend:fetch`, hash matching the pin |
| @playwright/test | 1.65.0 (Chromium 158.0.8127.18, Firefox 159.0, WebKit 27.2, Playwright's Windows build) |

## 1. WebCrypto in a Convex HTTP action

The backend was started by the repository's local-backend harness, a throwaway app deployed, and an HTTP action called. The run reported no `process` and no `navigator`, so it was the Convex runtime and not a `"use node"` action.

| Call | Result |
|---|---|
| ECDSA P-256 public key imported from JWK, SHA-256 signature in raw `r||s` form | Works: a good signature true, a tampered one false, a wrong message false. Raw-point and SPKI imports also work. |
| The same with a DER signature passed as raw | `false`, with no error |
| RSA 2048 public key from JWK for RSASSA-PKCS1-v1_5 with SHA-256 | Works, with the same three results. A JWK holding only `kty`, `n` and `e`, which is what a COSE key gives, is enough. |
| SHA-256 digest | Works; equal to Node's, and right for empty input |
| Ed25519 import and verify | Work. Not needed. The name `EdDSA` is refused. |

Node v26.3.0 gave the same results for all four.

## 2. Playwright's virtual authenticator

The API is `browserContext.credentials`:

- `install()`, called before the page touches `navigator.credentials`;
- `create(rpId, { id, userHandle, privateKey, publicKey, signCount })`, with the keys as PKCS#8 and SPKI;
- `get({ rpId?, id? })`, which returns the keys and the current counter;
- `delete(id)`.

It is not a browser's authenticator. Playwright replaces `navigator.credentials.create` and `get` in the page with its own JavaScript, so the three engines behave the same. Registration and sign-in ran headless in all three, on `http://localhost` served from 127.0.0.1.

What it does:

- A discoverable credential signs in with an empty `allowCredentials`, and the user handle comes back.
- The counter is 0 at registration and then 1, 2, 3. Seeding `signCount: 100` reports 101. Creating the same id again with a lower `signCount` makes it go backwards. `4294967295` wraps, so the next assertion reports 0.
- A seeded RSA credential signs 256-byte RSASSA-PKCS1-v1_5 SHA-256 assertions, which Node verified in all three engines.

What it does not do:

- A page registration is always ES256 (-7), also when the page offers only RS256 (-257). The format is always `none`. `pubKeyCredParams`, `userVerification` and `attestation` are ignored; `residentKey` only decides whether the credential is discoverable.
- The flags are always `0x45` at registration and `0x05` at sign-in: user present and user verified, never backup-eligible or backed-up. The transport is always `["internal"]` and the attachment `"platform"`.
- It accepts a registration for `rp.id: "example.com"` from a localhost page. A real browser throws.
- It shows no chooser: with several credentials for one rpId it picks the first registered.
- `clientDataJSON` holds `type`, `challenge`, `origin` and `crossOrigin: false`, and no `topOrigin`.

On a plain page without the authenticator:

| | Chromium | Firefox | WebKit 27.2 |
|---|---|---|---|
| `PublicKeyCredential.parseCreationOptionsFromJSON` | yes | yes | no |
| `PublicKeyCredential.parseRequestOptionsFromJSON` | yes | yes | no |
| `PublicKeyCredential.prototype.toJSON` | yes | yes | no |
| `navigator.credentials` | yes | yes | `undefined` until `install()` |

`PublicKeyCredential` itself exists in all three.

## 3. Verifying a captured registration and assertion by hand

One registration and one assertion from each engine were verified in Node with a hand-written decoder:

- The attestation object is `{ fmt: "none", attStmt: {}, authData }`, 178 bytes. `authData` is 148 bytes: flags `0x45`, a 16-byte credential id, an all-zero AAGUID, and nothing after the COSE key.
- The COSE key is `{ 1: 2, 3: -7, -1: 1, -2: x, -3: y }`, with 32-byte `x` and `y`.
- `rpIdHash` equals SHA-256 of `localhost`, and the challenge and origin in `clientDataJSON` match.
- The signature verifies over `authData || SHA-256(clientDataJSON)`, after the ECDSA signature is converted from DER to raw `r||s`.
- The CBOR decoder took 43 lines and the conversion 19, with no 64-bit or indefinite lengths, a depth limit of 8, a string limit of 64 KiB and 64 items per array or map.
- DER signatures vary in length. Over 20,000 signatures the length was 69, 70, 71 or 72 bytes (38, 4,967, 9,900 and 5,095 times): an integer can carry a leading zero byte or be shorter than 32 bytes, so the conversion pads and strips. None of the 20,000 converted signatures failed to verify.

## What the passkey tasks do because of this

1. Verification stays in Convex's default runtime. The base64url, CBOR and DER code uses WebCrypto and plain JavaScript only.
2. Keys are imported as JWK built from the COSE key, for both algorithms. An ECDSA signature is converted from DER to raw first: DER passed as raw gives a silent `false`.
3. The decoder refuses indefinite lengths, duplicate keys and trailing bytes, handles negative integer keys, and returns how many bytes it consumed.
4. RS256 is tested in core with a real RSA assertion, and in the browser suite by seeding an RSA credential and writing its public key into storage directly, because a page cannot register one.
5. The refusal of a passkey made for another rpId is the server's `rpIdHash` check, tested by seeding a credential for another rpId.
6. Counter regression is tested by signing in a few times and then creating the same id again with a lower counter. The counter-0 path is tested by seeding `4294967295`.
7. The refusal of an assertion without user verification, and the label "synced" against "this device only", cannot be exercised through the virtual authenticator. They are core tests, and the owner's own check on a real authenticator.
8. React detects on `navigator.credentials` as well as `PublicKeyCredential`, converts base64url by hand and does not rely on `toJSON`.

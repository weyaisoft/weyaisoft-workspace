// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// Values for the component cases, made in the test: random session ids and nonces, and nonce hashes computed here the
// way the product computes them (SHA-256, base64url). A candidate here is the plain {generation, nonceHash} value the
// HTTP action hands the component after it verified the token's MAC; the cases test storage, not MAC checking, so
// they make that value directly.

import type { SignInProfile, VerifiedCandidate } from "@evo-auth/core/storage";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 16 random bytes as 22 base64url characters, as a session id is made. */
export function randomSessionId(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(16)));
}

/** 32 random bytes as base64url, as a refresh nonce is made. */
export function randomNonce(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashOf(nonce: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nonce))));
}

/** The verified candidate of a token with this generation and nonce. */
export async function candidateFor(generation: number, nonce: string): Promise<VerifiedCandidate> {
  return { generation, nonceHash: await hashOf(nonce) } as unknown as VerifiedCandidate;
}

let people = 0;
export function newProfile(label = "person"): SignInProfile {
  people += 1;
  return {
    provider: "github",
    providerUserId: `${label}-${people}-${randomNonce().slice(0, 8)}`,
    login: `${label}-${people}`,
    displayName: `Person ${people}`,
    avatarUrl: `https://avatars.example.com/${label}-${people}.png`,
  };
}

/** The account subject a caller hashes before sign-in: SHA-256 of provider:providerUserId, base64url. */
export function subjectOf(profile: SignInProfile): Promise<string> {
  return hashOf(`${profile.provider}:${profile.providerUserId}`);
}

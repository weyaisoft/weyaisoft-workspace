// The passkey ceremony's sealed challenge (ARC-0075) and the credential hash. Keys are made here and stay in memory.

import { describe, expect, it } from "vitest";
import { sha256 } from "../../src/crypto/digest.js";
import { base64urlEncode } from "../../src/crypto/encoding.js";
import { deriveOAuthFlowKey } from "../../src/crypto/keys.js";
import { randomBytes } from "../../src/crypto/random.js";
import { sealFlow, openRerun } from "../../src/oauth/flow-cookie.js";
import { type ChallengeContext, PASSKEY_CHALLENGE_LIFETIME_SECONDS, credentialIdHash, openChallenge, sealChallenge } from "../../src/passkeys/ceremony.js";

const NOW = 1_790_000_000_000;
const SESSION = "AAAAAAAAAAAAAAAAAAAAAA";

async function context(nowMs = NOW, cookieName = "__Host-evo_passkey"): Promise<ChallengeContext> {
  return { key: await deriveOAuthFlowKey(randomBytes(32)), cookieName, nowMs };
}

describe("the sealed challenge", () => {
  it("opens to the 32 bytes it was made with, for its purpose and session, until 120 seconds have passed", async () => {
    const ctx = await context();
    const { challenge, sealed } = await sealChallenge(ctx, "register", SESSION);
    expect(challenge).toHaveLength(32);
    expect(sealed.split(".")[0]).toBe(String(Math.floor(NOW / 1000) + PASSKEY_CHALLENGE_LIFETIME_SECONDS));
    expect(await openChallenge(ctx, sealed, "register", SESSION)).toEqual(challenge);
    expect(await openChallenge({ ...ctx, nowMs: NOW + 119_999 }, sealed, "register", SESSION)).toEqual(challenge);
    expect(await openChallenge({ ...ctx, nowMs: NOW + 120_000 }, sealed, "register", SESSION)).toBeNull();
  });

  it("makes a new challenge every time", async () => {
    const ctx = await context();
    const a = await sealChallenge(ctx, "signin", null);
    const b = await sealChallenge(ctx, "signin", null);
    expect(base64urlEncode(a.challenge)).not.toBe(base64urlEncode(b.challenge));
  });

  it("refuses another purpose, another session, a missing or tampered value, and a changed clear exp", async () => {
    const ctx = await context();
    const { sealed } = await sealChallenge(ctx, "reverify", SESSION);
    expect(await openChallenge(ctx, sealed, "register", SESSION)).toBeNull();
    expect(await openChallenge(ctx, sealed, "reverify", "BBBBBBBBBBBBBBBBBBBBBB")).toBeNull();
    expect(await openChallenge(ctx, null, "reverify", SESSION)).toBeNull();
    expect(await openChallenge(ctx, `${sealed.slice(0, -2)}AA`, "reverify", SESSION)).toBeNull();
    const [exp, body] = sealed.split(".") as [string, string];
    expect(await openChallenge(ctx, `${Number(exp) + 100}.${body}`, "reverify", SESSION)).toBeNull();
    const signin = await sealChallenge(ctx, "signin", null);
    expect(await openChallenge(ctx, signin.sealed, "signin", null)).not.toBeNull();
    expect(await openChallenge(ctx, signin.sealed, "reverify", SESSION)).toBeNull();
  });

  it("never opens as the oauth cookie or a pending rerun, nor they as it, even under the same key", async () => {
    const ctx = await context();
    const flow = { key: ctx.key, cookieName: "__Host-evo_oauth", nowMs: NOW };
    const { sealed } = await sealChallenge(ctx, "signin", null);
    expect(await openRerun(flow, sealed)).toBeNull();
    const attempt = await sealFlow(flow, { state: "s", codeVerifier: "v", nonce: "n", provider: "github", redirect: "/", intent: "signin" });
    expect(await openChallenge(ctx, attempt, "signin", null)).toBeNull();
    expect(await openChallenge({ ...ctx, cookieName: "__Host-evo_oauth" }, sealed, "signin", null)).toBeNull();
  });

  it("treats a wrong context or binding as a fault in the calling code", async () => {
    const ctx = await context();
    await expect(sealChallenge(ctx, "signin", SESSION)).rejects.toThrow(TypeError);
    await expect(sealChallenge(ctx, "register", null)).rejects.toThrow(TypeError);
    await expect(sealChallenge({ ...ctx, cookieName: "" }, "signin", null)).rejects.toThrow(TypeError);
  });
});

describe("credentialIdHash", () => {
  it("is the SHA-256 of the id's bytes in base64url", async () => {
    const id = randomBytes(16);
    expect(await credentialIdHash(id)).toBe(base64urlEncode(await sha256(id)));
    expect(await credentialIdHash(id)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

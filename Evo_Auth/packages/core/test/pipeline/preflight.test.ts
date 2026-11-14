// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0072 TST-0043
// TST-0043's preflight cases: a removed, a malformed and an unpublished private key each fail with signing_failed
// before any state changes, for a rotation and for a sign-in. fromEnv refuses a removed key, a key that is not an
// ES256 private JWK and a key whose public part is not in the public set at the call, so in a running app those three
// never reach the pipeline: the first two checks below prove that. A key whose d does not belong to its x and y passes
// fromEnv and fails on first use, so the malformed case runs on the real loader. To reach the loader's own
// refusals of a removed and an unpublished key, which stay as the invariant itself (ARC-0007), this file replaces the
// key loader with one that throws the loader's own error kinds, SecretsError and the KeysError of
// requireActiveKidPublished.

import { describe, expect, it, vi } from "vitest";
import { exportPrivateJwk, exportPublicJwk, jwkThumbprint } from "../../src/crypto/index.js";
import { type IssueOperation, issueSession } from "../../src/pipeline/index.js";
import { SecretsError } from "../../src/secrets/index.js";
import { createTestConfig } from "../../test-support/index.js";
import { PROFILE, type World, createWorld, rotation, signIn, signInOp, snapshot } from "./support.js";

const loader = vi.hoisted(() => ({ mode: "real" as "real" | "removed" | "unpublished", publishedKids: [] as string[] }));

vi.mock("../../src/keys/load.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/keys/load.js")>();
  const secrets = await import("../../src/secrets/index.js");
  return {
    ...real,
    loadSigningKey: async (given: Parameters<typeof real.loadSigningKey>[0]) => {
      if (loader.mode === "removed") {
        throw new secrets.SecretsError([{ variable: "EVO_AUTH_SIGNING_KEY", problem: "is not set" }]);
      }
      if (loader.mode === "unpublished") {
        // The real check over recomputed kids, against a public set that lacks the active key.
        real.requireActiveKidPublished((await given.signingKey()).kid, loader.publishedKids);
      }
      return real.loadSigningKey(given);
    },
  };
});

async function otherPair(): Promise<{ privateJwk: Record<string, string>; publicJwk: Record<string, string>; kid: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicJwk = { ...(await exportPublicJwk(pair.publicKey)) };
  return { privateJwk: { ...(await exportPrivateJwk(pair.privateKey)) }, publicJwk, kid: await jwkThumbprint(publicJwk) };
}

/** Runs one operation and checks signing_failed with no Set-Cookie, no storage call and nothing written. */
async function expectPreflightFailure(w: World, op: IssueOperation): Promise<void> {
  const before = snapshot(w);
  const result = await issueSession(w.ctx(), op);
  expect(result).toEqual({ kind: "transient", code: "signing_failed", setCookie: [] });
  expect(w.calls).toEqual([]);
  expect(snapshot(w)).toBe(before);
  expect(w.logLines).toEqual([["pipeline.preflight_failed", "signing_failed"]]);
}

async function bothPaths(make: () => Promise<World>): Promise<void> {
  const rotating = await make();
  const browser = await signIn(rotating);
  await expectPreflightFailure(rotating, await rotation(rotating, browser.uat, [browser.first.value]));
  const signingIn = await make();
  await expectPreflightFailure(signingIn, signInOp());
}

describe("the preflight (TST-0043)", () => {
  it("the private key removed fails with signing_failed before any state changes", async () => {
    // At start-up fromEnv refuses it, naming the variable.
    await expect(createTestConfig({ env: { EVO_AUTH_SIGNING_KEY: undefined } })).rejects.toThrow(SecretsError);
    loader.mode = "removed";
    try {
      await bothPaths(() => createWorld());
    } finally {
      loader.mode = "real";
    }
  });

  it("the private key malformed fails with signing_failed before any state changes", async () => {
    // Not an ES256 private JWK: fromEnv refuses it at the call.
    await expect(createTestConfig({ env: { EVO_AUTH_SIGNING_KEY: "{}" } })).rejects.toThrow(SecretsError);
    // A d that does not belong to the published x and y passes fromEnv and fails on first use, on the real loader.
    const { signingJwk } = await createTestConfig();
    const other = await otherPair();
    const env = { EVO_AUTH_SIGNING_KEY: JSON.stringify({ ...signingJwk, d: other.privateJwk.d }) };
    await bothPaths(() => createWorld({ env }));
  });

  it("a private key whose thumbprint is absent from the public set fails with signing_failed before any state changes", async () => {
    const other = await otherPair();
    // At start-up fromEnv refuses a signing key whose public part is not in the public set.
    await expect(createTestConfig({ env: { EVO_AUTH_PUBLIC_KEYS: JSON.stringify([other.publicJwk]) } })).rejects.toThrow(SecretsError);
    loader.mode = "unpublished";
    loader.publishedKids = [other.kid];
    try {
      await bothPaths(() => createWorld());
    } finally {
      loader.mode = "real";
    }
  });

  it("a profile whose account subject cannot be made fails with signing_failed before any state changes", async () => {
    const w = await createWorld();
    await expectPreflightFailure(w, signInOp({ ...PROFILE, providerUserId: "" }));
  });

  it("the real loader with a published key lets the commit run", async () => {
    const w = await createWorld();
    const result = await issueSession(w.ctx(), signInOp());
    expect(result.kind).toBe("issued");
    expect(w.calls.map((call) => call.operation)).toEqual(["completeSignIn"]);
  });
});

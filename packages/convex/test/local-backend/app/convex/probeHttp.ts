// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The HTTP actions the local-backend cases call. They run core's own functions where the auth routes run: HKDF,
// AES-256-GCM sealing with the cookie name as additional data, the refresh MAC over a non-extractable HMAC key, ECDSA
// signing and access-token signing; and the runtime features the GitHub provider relies on. Each reads the throwaway
// environment through fromEnv and answers with results, never with a key or a secret.

import { httpAction } from "./_generated/server.js";
import { components } from "./_generated/api.js";
import { fromEnv, type SecretsEnv } from "@evo-auth/core";
import {
  base64urlDecode,
  base64urlEncode,
  deriveOAuthFlowKey,
  deriveRefreshMacKey,
  newJti,
  newNonce,
  newSessionId,
  nonceHash,
  open,
  refreshMac,
  seal,
  signEs256,
} from "../../../../../core/dist/crypto/index.js";
import { mintIdToken } from "../../../../../core/dist/hub/index.js";
import { accountSubject } from "../../../../../core/dist/ratelimit/index.js";
import { createAccessTokenSigner } from "../../../../../core/dist/tokens/sign.js";
import { storageSettings } from "../../../../dist/client/component.js";
import { HUB_CLIENT, devConfig, hubConfig } from "../shared/configs.js";
import { ecdsaAttempts } from "./probes.js";

declare const process: { readonly env: SecretsEnv };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** One character of a base64url value changed, so the value is still well-formed but no longer the one sealed. */
function changedOneCharacter(value: string): string {
  const at = Math.floor(value.length / 2);
  const swapped = value[at] === "A" ? "B" : "A";
  return value.slice(0, at) + swapped + value.slice(at + 1);
}

interface CryptoProbeInput {
  readonly name: string;
  readonly otherName: string;
  readonly payload: string;
  readonly nodeSealed: string;
  readonly sid: string;
  readonly gen: number;
  readonly nonce: string;
}

export const cryptoProbe = httpAction(async (_ctx, request) => {
  const input = (await request.json()) as CryptoProbeInput;
  const master = fromEnv(process.env, "auth").masterSecret();
  try {
    const flowKey = await deriveOAuthFlowKey(master);
    const sealed = await seal(flowKey, input.name, input.payload);
    const macKey = await deriveRefreshMacKey(master);
    return json({
      ecdsa: await ecdsaAttempts(),
      roundTrip: (await open(flowKey, input.name, sealed)) === input.payload,
      otherNameOpens: (await open(flowKey, input.otherName, sealed)) !== null,
      changedOpens: (await open(flowKey, input.name, changedOneCharacter(sealed))) !== null,
      truncatedOpens: (await open(flowKey, input.name, sealed.slice(0, -4))) !== null,
      nodeSealedOpens: (await open(flowKey, input.name, input.nodeSealed)) === input.payload,
      sealed,
      macKey: { extractable: macKey.extractable, algorithm: macKey.algorithm.name, hash: (macKey.algorithm as HmacKeyAlgorithm).hash.name },
      mac: await refreshMac(macKey, input.sid, input.gen, input.nonce),
    });
  } finally {
    master.fill(0);
  }
});

const signer = createAccessTokenSigner(devConfig);

interface TokenProbeInput {
  readonly userId: string;
  readonly sessionId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** The session's last verification in milliseconds, written as vat (ARC-0121); absent for none. */
  readonly lastVerifiedAt?: number;
}

export const tokenProbe = httpAction(async (_ctx, request) => {
  const input = (await request.json()) as TokenProbeInput;
  const signingKey = await fromEnv(process.env, "auth").signingKey();
  const now = Date.now();
  const { accessToken } = await signer.signAccessToken(signingKey, { ...input, expiresAt: now + 3_600_000, jti: newJti(), issuedAtMs: now });
  return json({ accessToken });
});

const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

async function attempt(run: () => Promise<Response>): Promise<string> {
  try {
    const response = await run();
    await response.body?.cancel();
    return `answered ${response.status}`;
  } catch (error) {
    return `refused: ${error instanceof Error ? error.name : typeof error}`;
  }
}

export const fetchProbe = httpAction(async (_ctx, request) => {
  const base = new URL(request.url).searchParams.get("base") ?? "";
  if (!LOOPBACK_BASE.test(base)) return json({ error: "base must be http://127.0.0.1:<port>" }, 400);
  const started = Date.now();
  const timeout = await attempt(() => fetch(`${base}/slow`, { signal: AbortSignal.timeout(500) }));
  const timeoutMs = Date.now() - started;
  const redirect = await attempt(() => fetch(`${base}/redirect`, { redirect: "error" }));
  const plain = await attempt(() => fetch(`${base}/ok`));
  return json({ timeout, timeoutMs, redirect, plain });
});

export const cookiesProbe = httpAction(async () => {
  const headers = new Headers({ "Content-Type": "text/plain" });
  headers.append("Set-Cookie", "first=1; Path=/; HttpOnly");
  headers.append("Set-Cookie", "second=2; Path=/; SameSite=Lax");
  return new Response("two cookies", { status: 200, headers });
});

let requestsSeen = 0;

export const stateProbe = httpAction(async () => {
  requestsSeen += 1;
  return json({ requestsSeen });
});

export const envKeysProbe = httpAction(async () => json({ keys: Object.keys(process.env) }));

const hubSigner = createAccessTokenSigner(hubConfig);

const encodeJson = (value: object): string => base64urlEncode(new TextEncoder().encode(JSON.stringify(value)));

/**
 * TST-0107: signs in a user on the hub's own deployment through the component, as a sign-in callback does, so the session
 * is live; then, with the deployment's signing key, signs that session's access token and mints the hub's id_token for
 * a client with mintIdToken, as the token route does (ARC-0053: aud the client's origin, no sid). The control is the
 * same token with aud the hub's own appId, which mintIdToken refuses to write, signed the same way here: it shows what
 * the audience alone decides. It answers with the tokens and the session's state.
 */
export const hubTokensProbe = httpAction(async (ctx) => {
  const sessionId = newSessionId();
  const profile = { provider: "github", providerUserId: `hub-${newNonce()}`, login: "hub-user", displayName: "Hub User", avatarUrl: null };
  const signedIn = (await ctx.runMutation(components.evoauth.mutations.completeSignIn, {
    settings: storageSettings(hubConfig),
    hooks: {},
    profile,
    accountSubject: await accountSubject(profile.provider, profile.providerUserId),
    userAgent: "local-backend",
    replaced: null,
    newSessionId: sessionId,
    newNonceHash: await nonceHash(newNonce()),
  })) as { outcome: string; userId: string; expiresAt: number; createdAt: number };
  if (signedIn.outcome !== "signed_in") return json({ error: `sign-in answered ${signedIn.outcome}` }, 500);
  const live = (await ctx.runQuery(components.evoauth.queries.checkSession, { sessionId })) as { outcome: string };

  const signingKey = await fromEnv(process.env, "auth").signingKey();
  const now = Date.now();
  const { accessToken } = await hubSigner.signAccessToken(signingKey, {
    userId: signedIn.userId,
    sessionId,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    expiresAt: signedIn.expiresAt,
    jti: newJti(),
    issuedAtMs: now,
  });
  const idToken = await mintIdToken(hubConfig, signingKey, {
    clientId: HUB_CLIENT,
    userId: signedIn.userId,
    nonce: newNonce(),
    authTime: signedIn.createdAt,
    user: { displayName: profile.displayName, avatarUrl: profile.avatarUrl, login: profile.login },
    issuedAtMs: now,
  });
  const [header, payload] = idToken.split(".") as [string, string, string];
  const claims = JSON.parse(new TextDecoder().decode(base64urlDecode(payload) as Uint8Array)) as Record<string, unknown>;
  const controlInput = `${header}.${encodeJson({ ...claims, aud: hubConfig.appId })}`;
  const idTokenForAppId = `${controlInput}.${base64urlEncode(await signEs256(signingKey.key, controlInput))}`;
  return json({
    userId: signedIn.userId,
    sessionId,
    live: live.outcome,
    accessToken,
    idToken,
    idTokenForAppId,
    claimNames: Object.keys(claims),
  });
});

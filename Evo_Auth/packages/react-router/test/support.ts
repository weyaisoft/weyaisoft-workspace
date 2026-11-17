// SPDX-License-Identifier: MIT
// Shared set-up for the package's tests. The config createEvoAuth takes is made by the built @evo-auth/core, as an app
// makes it, because createEvoAuth refuses any object its own validateConfig did not return. Access tokens are signed by
// core's own signer from its source, with keys generated here, so they are real ES256 tokens the built verifier checks.
// Every secret is made here and is obviously fake; nothing is read from the real environment.

import { type AuthConfig, type AuthConfigInput, github, validateConfig } from "@evo-auth/core";

import { createCookies } from "../../core/src/cookies/index.js";
import { base64urlEncode } from "../../core/src/crypto/encoding.js";
import { newJti, newSessionId, randomBytes } from "../../core/src/crypto/random.js";
import { loadSigningKey } from "../../core/src/keys/index.js";
import { createAccessTokenSigner } from "../../core/src/tokens/sign.js";
import { createTestConfig } from "../../core/test-support/index.js";

/** The app's origin; publicUrl is this plus /auth. */
export const APP = "https://app.example.com";

export interface World {
  /** What the built validateConfig returned. */
  readonly config: AuthConfig;
  /** The variables fromEnv reads for the render and proxy roles. */
  readonly env: Readonly<Record<string, string>>;
  readonly names: { readonly session: string; readonly uat: string; readonly refresh: string };
  /** A signed access token for a session; expired: issued an hour ago with the 300-second lifetime. */
  token(options?: { readonly expired?: boolean; readonly sessionId?: string }): Promise<string>;
  /** A uat value naming a session. */
  uat(sessionId?: string): string;
}

const DAY_MS = 86_400_000;

/** A config, its secrets and a token signer. Members of `input` are laid over the config input. */
export async function createWorld(input: Partial<AuthConfigInput> = {}): Promise<World> {
  const test = await createTestConfig({ config: input });
  const config = validateConfig({ publicUrl: `${APP}/auth`, providers: [github()], ...input });
  const signingKey = await loadSigningKey(test.secrets);
  const signer = createAccessTokenSigner(test.config);
  const env = Object.freeze({
    EVO_AUTH_PUBLIC_KEYS: test.env.EVO_AUTH_PUBLIC_KEYS as string,
    EVO_AUTH_PROXY_SECRET: base64urlEncode(randomBytes(32)),
  });
  return {
    config,
    env,
    names: createCookies(test.config).names,
    async token({ expired = false, sessionId = newSessionId() } = {}) {
      const issuedAtMs = expired ? Date.now() - 3_600_000 : Date.now();
      const signed = await signer.signAccessToken(signingKey, {
        userId: "user_0123456789",
        sessionId,
        displayName: "Ada Lovelace",
        avatarUrl: null,
        expiresAt: Date.now() + 30 * DAY_MS,
        jti: newJti(),
        issuedAtMs,
      });
      return signed.accessToken;
    },
    uat(sessionId = newSessionId()) {
      return `1700000000.${sessionId}`;
    },
  };
}

/** A Cookie header from name and value pairs. */
export function cookieHeader(pairs: readonly (readonly [string, string])[]): string {
  return pairs.map(([name, value]) => `${name}=${value}`).join("; ");
}

/** Document navigation headers as a browser sends them. */
export const NAVIGATION: Readonly<Record<string, string>> = Object.freeze({ "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" });

/** A client-side navigation's data request, as React Router's single fetch sends it. */
export const PAGE_FETCH: Readonly<Record<string, string>> = Object.freeze({ "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin" });

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// The fake GitHub for the Convex client tests, in process: no server is started. It is a provider object with the five
// members the config validator reads, standing where github() would. authorize() plays the provider's authorize page:
// it records the code challenge and redirect_uri and sends the browser back with a code and the state. exchangeCode,
// the token endpoint, refuses a wrong client id or secret, a code it did not issue or already spent, a redirect_uri that
// differs from the authorize request's, and a verifier whose S256 is not the challenge. fetchProfile answers only an
// access token it issued. Every client secret, code, verifier and provider access token it sees is kept in `secrets`,
// for the scan that none of them reaches a component function.

import { AuthError, type ConfigProvider } from "@evo-auth/core";
import { base64url, randomText } from "./encoding.js";

export interface FakeUser {
  readonly id: number;
  readonly login: string;
  readonly name: string;
  readonly avatarUrl: string;
}

export interface FakeGithub {
  readonly provider: ConfigProvider;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Every secret value the fake issued or was sent. */
  readonly secrets: string[];
  /** Each redirect_uri an authorize request named, in order. */
  readonly redirectUris: string[];
  /** The provider's authorize step: returns the callback path and query the browser is sent back to. */
  authorize(location: string): string;
}

export const ADA: FakeUser = { id: 4242, login: "ada", name: "Ada Lovelace", avatarUrl: "https://avatars.example.com/ada.png" };

async function s256(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

export function createFakeGithub(user: FakeUser = ADA): FakeGithub {
  const clientId = "fake-github-client";
  const clientSecret = randomText(24);
  const grants = new Map<string, { readonly challenge: string; readonly redirectUri: string }>();
  const accessTokens = new Set<string>();
  const secrets: string[] = [clientSecret];
  const redirectUris: string[] = [];
  const refused = { ok: false as const, error: new AuthError("oauth_failed") };

  const provider = {
    id: "github",
    kind: "oauth2" as const,
    label: "GitHub",
    authorizationUrl(input: { clientId: string; state: string; codeChallenge: string; redirectUri: string; prompt?: string }): string {
      const url = new URL("https://github.test/login/oauth/authorize");
      url.searchParams.set("client_id", input.clientId);
      url.searchParams.set("redirect_uri", input.redirectUri);
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", input.codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      if (input.prompt !== undefined) url.searchParams.set("prompt", input.prompt);
      return url.href;
    },
    async exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; credentials: { clientId: string; clientSecret: string } }) {
      const grant = grants.get(input.code);
      grants.delete(input.code);
      secrets.push(input.codeVerifier);
      if (input.credentials.clientId !== clientId || input.credentials.clientSecret !== clientSecret) return refused;
      if (grant === undefined || grant.redirectUri !== input.redirectUri) return refused;
      if ((await s256(input.codeVerifier)) !== grant.challenge) return refused;
      const accessToken = randomText(32);
      accessTokens.add(accessToken);
      secrets.push(accessToken);
      return { ok: true as const, tokens: { accessToken } };
    },
    async fetchProfile(tokens: { accessToken: string }) {
      if (!accessTokens.has(tokens.accessToken)) return refused;
      return { ok: true as const, profile: { providerUserId: String(user.id), login: user.login, name: user.name, avatarUrl: user.avatarUrl } };
    },
  };

  return {
    provider: provider as ConfigProvider,
    clientId,
    clientSecret,
    secrets,
    redirectUris,
    authorize(location: string): string {
      const url = new URL(location);
      const redirectUri = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      const challenge = url.searchParams.get("code_challenge");
      if (url.searchParams.get("client_id") !== clientId || redirectUri === null || state === null || challenge === null) {
        throw new Error("fake GitHub: the authorize request is missing a parameter");
      }
      const code = randomText(16);
      grants.set(code, { challenge, redirectUri });
      secrets.push(code);
      redirectUris.push(redirectUri);
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", state);
      return `${back.pathname}${back.search}`;
    },
  };
}

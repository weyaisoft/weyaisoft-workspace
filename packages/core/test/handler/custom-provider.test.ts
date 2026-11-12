// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0094 TST-0081
// TST-0081, the flow part: an app's own provider object of type Provider, with id acme, signs in through auth.handler
// against a local stub of its service, and each of its three functions that throws, rejects or returns the wrong shape
// ends the attempt with oauth_failed, no session and one log line that names the event and nothing the provider said.
// createAuth refuses acme configured without its two variables, naming them and neither value; github() still asks
// GitHub for its account chooser on a reverify start. Every credential is generated here.

import { describe, expect, it } from "vitest";
import { createAuth } from "../../src/create-auth.js";
import { base64urlEncode, codeChallengeS256, randomBytes } from "../../src/crypto/index.js";
import { AuthError } from "../../src/errors/index.js";
import type { Provider } from "../../src/providers/index.js";
import { SecretsError } from "../../src/secrets/index.js";
import { createTestConfig } from "../../test-support/index.js";
import { BASE, Browser, type World, createWorld, signInThrough } from "./support.js";

const ACME_ID = "EVO_AUTH_ACME_CLIENT_ID";
const ACME_SECRET = "EVO_AUTH_ACME_CLIENT_SECRET";
/** Text a broken provider puts in what it throws or returns; it must never reach a response or a log line. */
const SENTINEL = `zq-provider-said-${base64urlEncode(randomBytes(9))}`;

type Member = "authorizationUrl" | "exchangeCode" | "fetchProfile";
type Fault = "throws" | "rejects" | "returns the wrong shape";

/** What each member does when it is broken in each way. */
const BROKEN: Record<Member, Record<Fault, () => unknown>> = {
  authorizationUrl: {
    throws: () => {
      throw new Error(SENTINEL);
    },
    rejects: () => Promise.reject(new Error(SENTINEL)),
    "returns the wrong shape": () => ({ href: `https://${SENTINEL}.example/authorize` }),
  },
  exchangeCode: {
    throws: () => {
      throw new Error(SENTINEL);
    },
    rejects: () => Promise.reject(new Error(SENTINEL)),
    "returns the wrong shape": () => Promise.resolve({ ok: true, tokens: { accessToken: 42 }, note: SENTINEL }),
  },
  fetchProfile: {
    throws: () => {
      throw new Error(SENTINEL);
    },
    rejects: () => Promise.reject(new Error(SENTINEL)),
    "returns the wrong shape": () => Promise.resolve({ ok: true, profile: { login: SENTINEL } }),
  },
};

interface AcmeStub {
  readonly provider: Provider;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The stub service's authorize step: records the grant and returns where it sends the browser back. */
  authorize(location: string): string;
  /** Breaks one member, or none. Read on every call, so it works on the copy validateConfig keeps. */
  fault: { readonly member: Member; readonly fault: Fault } | null;
}

/**
 * A provider object an app could write for a service called Acme, with an in-memory stand-in for that service: the
 * authorize step hands out a code bound to the S256 challenge and the redirect URI, the token step checks the client
 * credentials, the code, the redirect URI and the verifier, and the profile step answers for the token it issued.
 */
function acmeStub(): AcmeStub {
  const clientId = `acme-client-${base64urlEncode(randomBytes(6))}`;
  const clientSecret = base64urlEncode(randomBytes(24));
  const grants = new Map<string, { readonly challenge: string; readonly redirectUri: string }>();
  const tokens = new Set<string>();
  const failed = { ok: false as const, error: new AuthError("oauth_failed") };

  const stub: AcmeStub = {
    clientId,
    clientSecret,
    fault: null,
    provider: {
      id: "acme",
      kind: "oauth2",
      label: "Acme",
      authorizationUrl: (input) => {
        if (stub.fault?.member === "authorizationUrl") return BROKEN.authorizationUrl[stub.fault.fault]() as string;
        const url = new URL("https://id.acme.test/authorize");
        url.searchParams.set("client_id", input.clientId);
        url.searchParams.set("redirect_uri", input.redirectUri);
        url.searchParams.set("state", input.state);
        url.searchParams.set("code_challenge", input.codeChallenge);
        if (input.reauthenticate) url.searchParams.set("prompt", "login");
        return url.href;
      },
      exchangeCode: async (input) => {
        if (stub.fault?.member === "exchangeCode") return (await BROKEN.exchangeCode[stub.fault.fault]()) as never;
        const grant = grants.get(input.code);
        grants.delete(input.code);
        if (grant === undefined || grant.redirectUri !== input.redirectUri) return failed;
        if (input.credentials.clientId !== clientId || input.credentials.clientSecret !== clientSecret) return failed;
        if ((await codeChallengeS256(input.codeVerifier)) !== grant.challenge) return failed;
        const accessToken = base64urlEncode(randomBytes(24));
        tokens.add(accessToken);
        return { ok: true, tokens: { accessToken } };
      },
      fetchProfile: async (given) => {
        if (stub.fault?.member === "fetchProfile") return (await BROKEN.fetchProfile[stub.fault.fault]()) as never;
        if (!tokens.has(given.accessToken)) return failed;
        return { ok: true, profile: { providerUserId: "acme-user-7", login: "wile", name: "Wile E. Coyote" } };
      },
    },
    authorize(location: string): string {
      const url = new URL(location);
      if (url.searchParams.get("client_id") !== clientId) throw new Error("test: the authorize URL has another client id");
      const code = base64urlEncode(randomBytes(12));
      const redirectUri = url.searchParams.get("redirect_uri") as string;
      grants.set(code, { challenge: url.searchParams.get("code_challenge") as string, redirectUri });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") as string);
      return back.href;
    },
  };
  return stub;
}

async function acmeWorld(): Promise<{ world: World; stub: AcmeStub }> {
  const stub = acmeStub();
  const world = await createWorld({ config: { providers: [stub.provider] }, env: { [ACME_ID]: stub.clientId, [ACME_SECRET]: stub.clientSecret } });
  return { world, stub };
}

/** The refusal a GET route answers: a 303 to signInUrl carrying error=oauth_failed. */
function expectOauthFailed(response: Response): void {
  expect(response.status).toBe(303);
  expect(new URL(response.headers.get("location") as string, BASE).searchParams.get("error")).toBe("oauth_failed");
}

/** No session, no user and no account were made, and no session, refresh or uat cookie was set. */
function expectNoSession(world: World, response: Response): void {
  expect(world.adapter.dump("sessions")).toEqual([]);
  expect(world.adapter.dump("users")).toEqual([]);
  expect(world.adapter.dump("accounts")).toEqual([]);
  const names = [world.cookies.names.session, world.cookies.names.refresh, world.cookies.names.uat];
  for (const line of response.headers.getSetCookie()) expect(names.some((name) => line.startsWith(`${name}=`))).toBe(false);
}

/** Nothing the provider said is in the response or the log lines. */
function expectNothingFromProvider(world: World, response: Response): void {
  const text = JSON.stringify([response.status, [...response.headers], world.logLines]);
  expect(text).not.toContain(SENTINEL);
}

describe("TST-0081 an app's own provider object", () => {
  it("signs in with a stand-in Provider object with id acme against a local stub of its service", async () => {
    const { world, stub } = await acmeWorld();
    const browser = new Browser(world);
    const started = await browser.send("/acme/start?redirect=%2Fhome");
    expect(started.status).toBe(302);
    const location = new URL(started.headers.get("location") as string);
    expect(location.origin).toBe("https://id.acme.test");
    expect(location.searchParams.get("redirect_uri")).toBe(`${BASE}/acme/callback`);
    expect(location.searchParams.has("prompt")).toBe(false);

    const signedIn = await browser.send(stub.authorize(location.href));
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("location")).toBe("/home");
    expect(signedIn.headers.getSetCookie()).toHaveLength(4);
    expect(world.adapter.dump("sessions")).toHaveLength(1);
    expect(world.adapter.dump("accounts").map((account) => [account.provider, account.providerUserId])).toEqual([["acme", "acme-user-7"]]);
    expect(world.logLines.filter(([event]) => event === "oauth.provider_failed")).toEqual([]);
    const me = await browser.send("/me", { bearer: browser.accessToken() });
    expect(((await me.json()) as { user: { displayName: string } }).user.displayName).toBe("Wile E. Coyote");
  });

  const faults: Fault[] = ["throws", "rejects", "returns the wrong shape"];

  it.each(faults)("an authorizationUrl that %s gives oauth_failed with no cookie, no session and a log line naming the event only", async (fault) => {
    const { world, stub } = await acmeWorld();
    stub.fault = { member: "authorizationUrl", fault };
    const response = await new Browser(world).send("/acme/start");
    expectOauthFailed(response);
    expect(response.headers.getSetCookie()).toEqual([]);
    expectNoSession(world, response);
    expect(world.logLines).toEqual([["oauth.provider_failed", "oauth_failed"]]);
    expectNothingFromProvider(world, response);
  });

  for (const member of ["exchangeCode", "fetchProfile"] as const) {
    it.each(faults)(`an ${member} that %s gives oauth_failed with no session and a log line naming the event only`, async (fault) => {
      const { world, stub } = await acmeWorld();
      const browser = new Browser(world);
      const started = await browser.send("/acme/start");
      expect(started.status).toBe(302);
      stub.fault = { member, fault };
      const response = await browser.send(stub.authorize(started.headers.get("location") as string));
      expectOauthFailed(response);
      // Only the sign-in cookie is cleared.
      expect(response.headers.getSetCookie()).toEqual([world.cookies.clearOAuth()]);
      expectNoSession(world, response);
      expect(world.logLines).toEqual([["oauth.provider_failed", "oauth_failed"]]);
      expectNothingFromProvider(world, response);
    });
  }

  it("asks acme to reauthenticate on a reverify start, and github() still sends prompt=select_account", async () => {
    const { world, stub } = await acmeWorld();
    const browser = new Browser(world);
    await browser.send(stub.authorize((await browser.send("/acme/start")).headers.get("location") as string));
    const acmeReverify = await browser.send("/acme/start?intent=reverify");
    expect(acmeReverify.status).toBe(302);
    expect(new URL(acmeReverify.headers.get("location") as string).searchParams.get("prompt")).toBe("login");

    const githubWorld = await createWorld();
    const { browser: githubBrowser } = await signInThrough(githubWorld);
    const githubReverify = await githubBrowser.send("/github/start?intent=reverify");
    expect(githubReverify.status).toBe(302);
    expect(new URL(githubReverify.headers.get("location") as string).searchParams.get("prompt")).toBe("select_account");
  });
});

describe("TST-0081 createAuth and a configured provider's two variables", () => {
  const acme = acmeStub().provider;

  function refusalOf(build: () => unknown): SecretsError {
    try {
      build();
    } catch (error) {
      expect(error).toBeInstanceOf(SecretsError);
      return error as SecretsError;
    }
    throw new Error("expected createAuth to refuse");
  }

  it("refuses acme configured with both variables missing, naming both and neither value", async () => {
    const { config, secrets, env } = await createTestConfig({ config: { providers: [acme] } });
    const refusal = refusalOf(() => createAuth(config, secrets));
    expect(refusal.issues.map((issue) => issue.variable)).toEqual([ACME_ID, ACME_SECRET]);
    expect(refusal.message).toContain(`provider acme is enabled in the config, so ${ACME_ID} and ${ACME_SECRET} must both be set`);
    for (const value of Object.values(env)) expect(refusal.message).not.toContain(value);
  });

  it("refuses acme configured with one variable missing, naming that one and neither value", async () => {
    const clientId = `acme-client-${base64urlEncode(randomBytes(6))}`;
    const { config, secrets } = await createTestConfig({ config: { providers: [acme] }, env: { [ACME_ID]: clientId } });
    const refusal = refusalOf(() => createAuth(config, secrets));
    expect(refusal.issues).toEqual([{ variable: ACME_SECRET, problem: "is not set" }]);
    expect(`${refusal.message} ${refusal.stack ?? ""}`).not.toContain(clientId);
  });

  it("refuses every configured provider at once, github beside acme", async () => {
    const { config, secrets } = await createTestConfig({
      config: { providers: [acme, (await createTestConfig()).config.providers[0]!] },
      env: { EVO_AUTH_GITHUB_CLIENT_ID: undefined, EVO_AUTH_GITHUB_CLIENT_SECRET: undefined },
    });
    const refusal = refusalOf(() => createAuth(config, secrets));
    expect(refusal.issues.map((issue) => issue.variable)).toEqual([ACME_ID, ACME_SECRET, "EVO_AUTH_GITHUB_CLIENT_ID", "EVO_AUTH_GITHUB_CLIENT_SECRET"]);
  });

  it("starts with acme's two variables set", async () => {
    const stub = acmeStub();
    const { config, secrets } = await createTestConfig({ config: { providers: [stub.provider] }, env: { [ACME_ID]: stub.clientId, [ACME_SECRET]: stub.clientSecret } });
    expect(typeof createAuth(config, secrets).handler).toBe("function");
  });
});

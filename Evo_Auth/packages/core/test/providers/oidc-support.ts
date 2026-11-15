// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0040 ARC-0041 ARC-0042 TST-0083 TST-0084
// Shared support for the oidc() tests (TST-0083, TST-0084): a world that runs createAuth's handler over the in-memory
// adapter, with oidc() pointed at a fake OIDC provider on loopback http (so cookies.devMode and a loopback publicUrl),
// and a browser that is a small cookie jar applying Set-Cookie lines. The fake and core read one memory clock. Keys,
// secrets and client credentials are generated per run; nothing here prints a token, a code, a nonce or a cookie.

import { type AuthConfig, type AuthConfigInput } from "../../src/config/index.js";
import { createCookies } from "../../src/cookies/index.js";
import { createAuth } from "../../src/create-auth.js";
import { deriveOAuthFlowKey } from "../../src/crypto/index.js";
import { type FlowAttempt, openFlow } from "../../src/oauth/flow-cookie.js";
import { type OidcOptions, oidc } from "../../src/providers/oidc.js";
import type { Provider } from "../../src/providers/types.js";
import type { AuthSecrets } from "../../src/secrets/index.js";
import { OPERATION_NAMES, type Storage, type Transaction, flows } from "../../src/storage/index.js";
import { type MemoryAdapter, type MemoryClock, createMemoryAdapter, createMemoryClock } from "../../src/testing/index.js";
import type { FakeOidc, FakeOidcUrls } from "../../test-support/fake-oidc.js";
import { createTestConfig } from "../../test-support/test-config.js";

export const PUBLIC_URL = "http://localhost:3000/auth";
export const PROVIDER_ID = "acme";

/** The clock the fake and the world read: one per test file, set back at each world's start. */
export const sharedClock: MemoryClock = createMemoryClock();
export const clockMs = (): number => sharedClock.now();

/** oidc() configured for the fake's issuer and endpoints. */
export function oidcForFake(urls: FakeOidcUrls, overrides: Partial<OidcOptions> = {}): Provider {
  return oidc({
    id: PROVIDER_ID,
    label: "Acme ID",
    issuer: urls.issuer,
    authorizationEndpoint: urls.authorizationEndpoint,
    tokenEndpoint: urls.tokenEndpoint,
    jwksUri: urls.jwksUri,
    userinfoEndpoint: urls.userinfoEndpoint,
    ...overrides,
  });
}

export interface OidcWorld {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly adapter: MemoryAdapter;
  readonly jar: Map<string, string>;
  readonly logLines: unknown[];
  readonly cookieNames: { readonly oauth: string; readonly session: string; readonly refresh: string; readonly uat: string };
  /** Sends a GET through the handler with the jar's cookies, and applies the response's Set-Cookie lines. */
  send(url: string): Promise<Response>;
  /**
   * Sends a form POST through the handler as a page on `origin` would (review 15 section 3's form_post), with the jar's
   * cookies, and applies the response's Set-Cookie lines.
   */
  post(url: string, form: URLSearchParams, origin: string): Promise<Response>;
  /** The attempt sealed in the jar's oauth cookie, opened with the deployment's key and the given state. */
  sealedAttempt(state: string): Promise<FlowAttempt | null>;
}

/** Applies Set-Cookie lines to a jar, as a browser would. */
function apply(jar: Map<string, string>, response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const pair = line.slice(0, line.indexOf(";"));
    const eq = pair.indexOf("=");
    if (/; Max-Age=0(;|$)/.test(line)) jar.delete(pair.slice(0, eq));
    else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
}

/**
 * A world whose config lists the given providers, with the fake's credentials under the acme names; `env` is laid over
 * them (another provider's credentials, or acme's from another fake).
 */
export async function createOidcWorld(
  fake: Pick<FakeOidc, "clientId" | "clientSecret">,
  providers: readonly Provider[],
  config: Partial<AuthConfigInput> = {},
  env: Readonly<Record<string, string>> = {},
): Promise<OidcWorld> {
  const { config: validated, secrets } = await createTestConfig({
    config: { publicUrl: PUBLIC_URL, cookies: { devMode: true }, providers: [...providers], ...config },
    env: { EVO_AUTH_ACME_CLIENT_ID: fake.clientId, EVO_AUTH_ACME_CLIENT_SECRET: fake.clientSecret, ...env },
  });
  const adapter = createMemoryAdapter({
    clock: sharedClock,
    settings: {
      sessionLifetimeSeconds: validated.session.lifetimeSeconds,
      refreshReuseGraceSeconds: validated.refresh.reuseGraceSeconds,
      authEventsRetentionSeconds: validated.authEvents.retentionSeconds,
      signInAccountLimit: validated.rateLimits.sign_in_account,
      sessionRefreshLimit: validated.rateLimits.session_refresh,
      secondFactor: { enabled: validated.secondFactor.enabled, required: validated.secondFactor.required, passkeys: validated.passkeys.enabled },
    },
  });
  const storage = Object.fromEntries(
    OPERATION_NAMES.map((operation) => [
      operation,
      (...args: unknown[]) => {
        const flow = flows[operation] as unknown as (tx: Transaction, ...rest: unknown[]) => Promise<unknown>;
        return adapter.transact((tx) => flow(tx, ...args));
      },
    ]),
  ) as unknown as Storage;
  const logLines: unknown[] = [];
  const auth = createAuth(validated, secrets, { logger: (...line) => void logLines.push(line), clock: clockMs });
  const jar = new Map<string, string>();
  const cookieNames = createCookies(validated).names;
  const flowKey = await deriveOAuthFlowKey(secrets.masterSecret());
  return {
    config: validated,
    secrets,
    adapter,
    jar,
    logLines,
    cookieNames,
    async send(url) {
      const headers = new Headers({ "user-agent": "Test Browser/1.0" });
      if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
      const response = await auth.handler(new Request(url, { headers }), { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } });
      apply(jar, response);
      return response;
    },
    async post(url, form, origin) {
      const headers = new Headers({ "user-agent": "Test Browser/1.0", origin, "content-type": "application/x-www-form-urlencoded" });
      if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
      const request = new Request(url, { method: "POST", headers, body: form.toString() });
      const response = await auth.handler(request, { storage, connectionAddress: { source: "connection", address: "127.0.0.1" } });
      apply(jar, response);
      return response;
    },
    async sealedAttempt(state) {
      const opened = await openFlow({ key: flowKey, cookieName: cookieNames.oauth, nowMs: clockMs() }, jar.get(cookieNames.oauth), state);
      return opened.ok ? opened.attempt : null;
    },
  };
}

/** What one round trip through start, the fake's authorize endpoint and the callback gave. */
export interface RoundTrip {
  readonly authorizeUrl: URL;
  /** The attempt sealed at start, read before the callback cleared it. */
  readonly sealed: FlowAttempt | null;
  readonly callback: Response;
  /** The callback's Set-Cookie lines. */
  readonly setCookie: readonly string[];
}

/** Runs start (with the query given) for the provider, its fake's authorize step and the callback. */
export async function roundTrip(world: OidcWorld, query = "", providerId = PROVIDER_ID): Promise<RoundTrip> {
  const started = await world.send(`${PUBLIC_URL}/${providerId}/start${query}`);
  if (started.status !== 302) throw new Error(`start answered ${started.status}`);
  const authorizeUrl = new URL(started.headers.get("location") as string);
  const sealed = await world.sealedAttempt(authorizeUrl.searchParams.get("state") ?? "");
  const atFake = await fetch(authorizeUrl, { redirect: "manual" });
  const back = atFake.headers.get("location");
  if (atFake.status !== 302 || back === null) throw new Error(`the fake's authorize step answered ${atFake.status}`);
  const callback = await world.send(back);
  return { authorizeUrl, sealed, callback, setCookie: callback.headers.getSetCookie() };
}

/** The form a fake service's form_post page holds: where it posts, and its hidden fields. */
export function readFormPostPage(html: string): { readonly action: string; readonly fields: URLSearchParams } {
  const unescape = (text: string): string => text.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const action = /<form method="post" action="([^"]*)">/.exec(html)?.[1];
  if (action === undefined) throw new Error("the page holds no form_post form");
  const fields = new URLSearchParams();
  for (const match of html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) fields.append(match[1] as string, unescape(match[2] as string));
  return { action: unescape(action), fields };
}

/** Whether a callback response is the one refusal: a 303 to the sign-in page with error=oauth_failed. */
export function isOauthFailedRefusal(response: Response): boolean {
  const location = response.headers.get("location");
  if (response.status !== 303 || location === null) return false;
  const url = new URL(location, PUBLIC_URL);
  return url.pathname === "/sign-in" && url.searchParams.get("error") === "oauth_failed";
}

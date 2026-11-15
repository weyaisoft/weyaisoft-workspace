// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0072 REQ-0115 REQ-0119 TST-0111 TST-0112
// A world for the tests that go through core's handler: createAuth from core's public entry over the SQLite adapter on
// a new file, with an app's own provider object (Provider) whose service is an in-memory stand-in, so a sign-in
// completes with no network. Keys, the master secret and the client secret are generated here, in memory; nothing
// here prints a token, a cookie value or a secret.

import { AuthError, createAuth, fromEnv, validateConfig, type Provider, type Storage } from "@evo-auth/core";
import type { StorageSettings } from "@evo-auth/core/storage";
import type { SqliteAdapter } from "../../src/storage/adapter.js";
import { freshPath, openAdapter } from "./support.js";

export const ORIGIN = "https://app.example.com";
export const BASE = `${ORIGIN}/auth`;

const random = (bytes: number): string => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");

/** A provider called acme with an in-memory service: authorize hands out a code, the token step checks it. */
function acme(clientId: string, clientSecret: string) {
  const codes = new Set<string>();
  const tokens = new Set<string>();
  const failed = { ok: false as const, error: new AuthError("oauth_failed") };
  const provider: Provider = {
    id: "acme",
    kind: "oauth2",
    label: "Acme",
    authorizationUrl: (input) => {
      const url = new URL("https://id.acme.test/authorize");
      url.searchParams.set("redirect_uri", input.redirectUri);
      url.searchParams.set("state", input.state);
      return url.href;
    },
    exchangeCode: async (input) => {
      if (!codes.delete(input.code) || input.credentials.clientId !== clientId || input.credentials.clientSecret !== clientSecret) return failed;
      const accessToken = random(24);
      tokens.add(accessToken);
      return { ok: true, tokens: { accessToken } };
    },
    fetchProfile: async (given) => {
      if (!tokens.has(given.accessToken)) return failed;
      return { ok: true, profile: { providerUserId: "acme-user-1", login: "tester", name: "Server Tester" } };
    },
  };
  /** The service's authorize step: where it sends the browser back. */
  const authorize = (location: string): string => {
    const url = new URL(location);
    const code = random(12);
    codes.add(code);
    const back = new URL(url.searchParams.get("redirect_uri") as string);
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state") as string);
    return back.href;
  };
  return { provider, authorize };
}

export interface World {
  readonly path: string;
  readonly adapter: SqliteAdapter;
  readonly storage: Storage;
  readonly logLines: (readonly [string, string | undefined])[];
  handle(request: Request): Promise<Response>;
  authorize(location: string): string;
}

export async function createWorld(options: { readonly storage?: (storage: Storage) => Storage } = {}): Promise<World> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const clientId = `acme-${random(6)}`;
  const clientSecret = random(24);
  const service = acme(clientId, clientSecret);
  const config = validateConfig({ publicUrl: BASE, providers: [service.provider], refresh: { reuseGraceSeconds: 30 } });
  const secrets = fromEnv(
    {
      EVO_AUTH_SECRET: random(32),
      EVO_AUTH_SIGNING_KEY: JSON.stringify({ kty, crv, x, y, d }),
      EVO_AUTH_PUBLIC_KEYS: JSON.stringify([{ kty, crv, x, y }]),
      EVO_AUTH_ACME_CLIENT_ID: clientId,
      EVO_AUTH_ACME_CLIENT_SECRET: clientSecret,
    },
    "auth",
  );
  const settings: StorageSettings = {
    sessionLifetimeSeconds: config.session.lifetimeSeconds,
    refreshReuseGraceSeconds: config.refresh.reuseGraceSeconds,
    authEventsRetentionSeconds: config.authEvents.retentionSeconds,
    signInAccountLimit: config.rateLimits.sign_in_account,
    sessionRefreshLimit: config.rateLimits.session_refresh,
    secondFactor: { enabled: config.secondFactor.enabled, required: config.secondFactor.required, passkeys: config.passkeys.enabled },
  };
  const path = freshPath();
  const adapter = openAdapter({ now: () => Date.now() }, path);
  const operations = adapter.operations({ settings, hooks: {} });
  const storage = options.storage === undefined ? operations : options.storage(operations);
  const logLines: (readonly [string, string | undefined])[] = [];
  const auth = createAuth(config, secrets, {
    logger: (event, code) => {
      logLines.push([event, code]);
    },
  });
  return {
    path,
    adapter,
    storage,
    logLines,
    handle: (request) => auth.handler(request, { storage, connectionAddress: { source: "connection", address: "203.0.113.7" } }),
    authorize: service.authorize,
  };
}

/** A browser: the cookies it holds, sent with each request. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(readonly world: World) {}

  async send(path: string, method: "GET" | "POST" = "GET"): Promise<Response> {
    const headers = new Headers({ "user-agent": "Server Test/1.0" });
    if (method === "POST") headers.set("origin", ORIGIN);
    if (this.jar.size > 0) headers.set("cookie", [...this.jar].map(([name, value]) => `${name}=${value}`).join("; "));
    const response = await this.world.handle(new Request(path.startsWith("http") ? path : `${BASE}${path}`, { method, headers }));
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(";")[0] as string;
      const at = pair.indexOf("=");
      if (/; Max-Age=0(;|$)/.test(line)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  /** The session id the uat cookie names: uat is `<sign-in time in seconds>.<session id>`. */
  sessionId(): string {
    for (const value of this.jar.values()) {
      const match = /^[1-9][0-9]*\.([A-Za-z0-9_-]{22})$/.exec(value);
      if (match !== null) return match[1] as string;
    }
    throw new Error("test: the browser holds no uat cookie");
  }

  /** start, the service's authorize step and the callback, through the handler. */
  async signIn(): Promise<Response> {
    const started = await this.send("/acme/start");
    if (started.status !== 302) throw new Error(`test: start answered ${started.status}`);
    return this.send(this.world.authorize(started.headers.get("location") as string));
  }
}

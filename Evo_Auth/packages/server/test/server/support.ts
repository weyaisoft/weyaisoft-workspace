// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0115 REQ-0119 TST-0117
// Shared support for the server's tests: a fake provider in process, a generated environment and validated config, a
// server over a fresh SQLite file closed after its test, a plain HTTP client that opens a new connection for every
// request, a browser that keeps the cookies it is sent, and the rate-limit rows read through a second connection.
// Keys and secrets are generated here per file; nothing here prints a token, a cookie value or a secret.

import { request as httpRequest } from "node:http";
import { AuthError, fromEnv, validateConfig, type AuthConfig, type AuthConfigInput, type AuthSecrets, type ConfigProvider } from "@evo-auth/core";
import type { Hooks } from "@evo-auth/core/storage";
import { createServer, createSqliteStorage, type AuthServer, type ServerOptions } from "../../src/index.js";
import { closeAfter, freshPath, secondConnection } from "../storage/support.js";

export const ORIGIN = "https://app.example.com";
export const PUBLIC_URL = `${ORIGIN}/auth`;

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function randomText(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

// ---- the fake provider ----

export interface FakeProvider {
  readonly provider: ConfigProvider;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The provider's authorize page: returns the callback path and query the browser is sent back to. */
  authorize(location: string): string;
}

/**
 * A provider object standing where github() would, answered in process. authorize() records the code challenge and
 * redirect_uri and sends the browser back with a code and the state; exchangeCode refuses wrong credentials, a code it
 * did not issue, a different redirect_uri and a verifier whose S256 is not the challenge; fetchProfile answers only an
 * access token it issued.
 */
export function createFakeProvider(): FakeProvider {
  const clientId = "fake-github-client";
  const clientSecret = randomText(24);
  const grants = new Map<string, { readonly challenge: string; readonly redirectUri: string }>();
  const accessTokens = new Set<string>();
  const refused = { ok: false as const, error: new AuthError("oauth_failed") };
  const s256 = async (verifier: string) => base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

  const provider = {
    id: "github",
    kind: "oauth2" as const,
    label: "GitHub",
    authorizationUrl(input: { clientId: string; state: string; codeChallenge: string; redirectUri: string }): string {
      const url = new URL("https://github.test/login/oauth/authorize");
      url.searchParams.set("client_id", input.clientId);
      url.searchParams.set("redirect_uri", input.redirectUri);
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", input.codeChallenge);
      return url.href;
    },
    async exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; credentials: { clientId: string; clientSecret: string } }) {
      const grant = grants.get(input.code);
      grants.delete(input.code);
      if (input.credentials.clientId !== clientId || input.credentials.clientSecret !== clientSecret) return refused;
      if (grant === undefined || grant.redirectUri !== input.redirectUri) return refused;
      if ((await s256(input.codeVerifier)) !== grant.challenge) return refused;
      const accessToken = randomText(32);
      accessTokens.add(accessToken);
      return { ok: true as const, tokens: { accessToken } };
    },
    async fetchProfile(tokens: { accessToken: string }) {
      if (!accessTokens.has(tokens.accessToken)) return refused;
      return { ok: true as const, profile: { providerUserId: "4242", login: "ada", name: "Ada Lovelace", avatarUrl: "https://avatars.example.com/ada.png" } };
    },
  };

  return {
    provider: provider as ConfigProvider,
    clientId,
    clientSecret,
    authorize(location: string): string {
      const url = new URL(location);
      const redirectUri = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      const challenge = url.searchParams.get("code_challenge");
      if (url.searchParams.get("client_id") !== clientId || redirectUri === null || state === null || challenge === null) {
        throw new Error("fake provider: the authorize request is missing a parameter");
      }
      const code = randomText(16);
      grants.set(code, { challenge, redirectUri });
      const back = new URL(redirectUri);
      back.searchParams.set("code", code);
      back.searchParams.set("state", state);
      return `${back.pathname}${back.search}`;
    },
  };
}

// ---- environment and config ----

let keyPair: Promise<{ signing: Record<string, string>; publicJwk: Record<string, string> }> | undefined;

/** One P-256 key pair per test file. */
function keys(): Promise<{ signing: Record<string, string>; publicJwk: Record<string, string> }> {
  keyPair ??= (async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as Record<string, string>;
    const publicJwk = { kty: jwk["kty"] as string, crv: jwk["crv"] as string, x: jwk["x"] as string, y: jwk["y"] as string };
    return { signing: { ...publicJwk, d: jwk["d"] as string }, publicJwk };
  })();
  return keyPair;
}

export interface Setup {
  readonly fake: FakeProvider;
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  /** The proxy secret as createAuthProxy sends it, when the setup has one. */
  readonly proxySecret: string | undefined;
}

export interface SetupOptions {
  readonly proxy?: boolean;
  readonly config?: Partial<AuthConfigInput>;
  /** Variables laid over the generated environment. */
  readonly env?: Readonly<Record<string, string>>;
}

/** A generated environment, its secrets and a validated production config with the fake provider. */
export async function makeSetup(options: SetupOptions = {}): Promise<Setup> {
  const fake = createFakeProvider();
  const { signing, publicJwk } = await keys();
  const env: Record<string, string> = {
    EVO_AUTH_SECRET: randomText(32),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(signing),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk]),
    EVO_AUTH_GITHUB_CLIENT_ID: fake.clientId,
    EVO_AUTH_GITHUB_CLIENT_SECRET: fake.clientSecret,
  };
  const proxySecret = options.proxy === true ? randomText(32) : undefined;
  if (proxySecret !== undefined) env["EVO_AUTH_PROXY_SECRET"] = proxySecret;
  Object.assign(env, options.env);
  const config = validateConfig({ publicUrl: PUBLIC_URL, providers: [fake.provider], ...options.config });
  return { fake, config, secrets: fromEnv(env, "auth"), proxySecret };
}

export interface ServerUnderTest {
  readonly server: AuthServer;
  readonly path: string;
}

/** A server over the database file at `path` (a new one by default), closed after the test. */
export function serverOver(setup: Setup, options: Partial<Omit<ServerOptions, "config" | "secrets" | "storage">> & { readonly hooks?: Hooks } = {}, path: string = freshPath()): ServerUnderTest {
  const storage = createSqliteStorage({ path });
  let server: AuthServer;
  try {
    server = createServer({ config: setup.config, secrets: setup.secrets, storage, listen: { port: 0 }, logger: () => undefined, ...options });
  } catch (error) {
    void storage.close();
    throw error;
  }
  closeAfter(server);
  return { server, path };
}

// ---- HTTP ----

export interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly setCookie: readonly string[];
  readonly body: string;
}

export interface SendOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
  readonly body?: string;
}

/** Sends one request to 127.0.0.1:`port` on a connection of its own, closed after the reply. */
export function send(port: number, path: string, options: SendOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers as Record<string, string | string[]> | undefined, agent: false }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => (body += chunk));
      incoming.on("end", () => {
        const setCookie = incoming.headers["set-cookie"] ?? [];
        resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, setCookie, body });
      });
      incoming.on("error", reject);
    });
    outgoing.on("error", reject);
    outgoing.end(options.body);
  });
}

/** A browser behind a proxy on this host: it keeps its cookies and sends the X-Forwarded-For the proxy would add. */
export class Browser {
  readonly jar = new Map<string, string>();
  constructor(
    readonly port: number,
    readonly forwardedFor: string = "203.0.113.7",
  ) {}

  /** The cookie whose name ends with `suffix` (session, refresh, uat or the oauth cookie). */
  cookie(suffix: string): string | undefined {
    for (const [name, value] of this.jar) if (name.endsWith(suffix)) return value;
    return undefined;
  }

  async send(path: string, options: { readonly method?: string; readonly bearer?: string; readonly body?: string } = {}): Promise<Reply> {
    const method = options.method ?? "GET";
    const headers: Record<string, string> = { "user-agent": "Test Browser/1.0", "x-forwarded-for": this.forwardedFor };
    if (method === "POST") headers["origin"] = ORIGIN;
    if (this.jar.size > 0) headers["cookie"] = [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
    if (options.bearer !== undefined) headers["authorization"] = `Bearer ${options.bearer}`;
    const reply = await send(this.port, path, { method, headers, ...(options.body === undefined ? {} : { body: options.body }) });
    for (const line of reply.setCookie) {
      const pair = line.split(";")[0] as string;
      const eq = pair.indexOf("=");
      if (/; Max-Age=0(;|$)/.test(line)) this.jar.delete(pair.slice(0, eq));
      else this.jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return reply;
  }
}

// ---- rate-limit rows ----

/** Every rate-limit row of the file: its key and its stored document. */
export function rateLimitRows(path: string): Map<string, string> {
  return new Map(secondConnection(path).all(`SELECT "key", "doc" FROM "rateLimits"`, []).map((row) => [row["key"] as string, row["doc"] as string]));
}

/** The keys of the rate-limit rows `act` added or changed. */
export async function bucketsTouched(path: string, act: () => Promise<unknown>): Promise<string[]> {
  const before = rateLimitRows(path);
  await act();
  return [...rateLimitRows(path)].filter(([key, doc]) => before.get(key) !== doc).map(([key]) => key).sort();
}

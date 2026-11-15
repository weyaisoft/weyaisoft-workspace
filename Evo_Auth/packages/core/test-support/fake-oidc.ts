// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0049 IMP-0059
// A fake OpenID Connect provider for core tests and the acceptance stack (ARC-0049), beside the fake GitHub and built
// the same way: an in-process node:http server on 127.0.0.1, a free port, no dependency and no child process. It
// serves the discovery document, a JWKS of WebCrypto-generated keys (two RS256 keys and one ES256 key, each with its
// kid), an authorize endpoint that answers at once with a code for the current user, a token endpoint that checks the
// client credentials, the single-use code, the redirect_uri and the PKCE verifier and returns an access token and an
// id_token, and a user-info endpoint. Switches make the next id_token wrong in one way each (ARC-0049, TST-0083), and
// make the next token, user-info or JWKS request fail. Test support only: nothing under src imports it, it is not
// shipped, and it logs nothing. Every key and secret it holds is generated when it is made.
//
// Set to tokenAuth "none" it plays the shared sign-in server as an app sees it (ARC-0054): the hub's endpoint layout
// under a base path (issuer {origin}{basePath}, {basePath}/oidc/authorize, {basePath}/oidc/token and
// {basePath}/.well-known/jwks.json, no user-info endpoint in its discovery document), a client id that is the app's
// origin, a redirect_uri that must be on that origin, and a token endpoint that takes a public client only: client_id
// in the body, and any client secret or Authorization header refused as invalid_client.
//
// Set to layout "gitlab" it serves GitLab's paths under its issuer (/oauth/authorize, /oauth/token,
// /oauth/discovery/keys, /oauth/userinfo), so gitlab() pointed at the fake's issuer as a self-managed GitLab finds every
// endpoint by GitLab's own rule (IMP-0106). setUserinfoClaims lays claims over the user-info answer, as setIdTokenClaims
// does for the id_token, for a service whose profile is in the user-info answer only (Slack's picture, LinkedIn's
// profile).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { base64urlEncode, utf8 } from "../src/crypto/encoding.js";
import { sha256, timingSafeEqual } from "../src/crypto/digest.js";
import { randomBytes } from "../src/crypto/random.js";

/** The user the authorize endpoint signs in: the id_token's and the user-info answer's claims. */
export interface FakeOidcUser {
  readonly sub: string;
  readonly preferred_username: string;
  readonly name: string;
  readonly picture: string | null;
}

/** The two algorithms the fake signs with. */
export type FakeOidcAlg = "RS256" | "ES256";

/**
 * The ways the next id_token can be wrong. no_kid is not a fault: it signs with the second RSA key (or the EC key for
 * ES256) and leaves kid out, so a verifier must find the key by type. short_rsa_key signs with a 1024-bit RSA key that
 * the next JWKS answer adds to the set under its own kid; enc_key signs as usual and the next JWKS answer marks that
 * key use "enc". Both tokens are otherwise good and verify with the key they name.
 */
export type IdTokenFault =
  | "wrong_iss"
  | "wrong_aud"
  | "second_aud_without_azp"
  | "wrong_nonce"
  | "expired"
  | "iat_future"
  | "alg_none"
  | "hs256"
  | "unknown_kid"
  | "bad_signature"
  | "long_sub"
  | "no_id_token"
  | "no_kid"
  | "short_rsa_key"
  | "enc_key"
  | "missing_auth_time"
  | "old_auth_time";

export type FakeOidcStep = "token" | "userinfo" | "jwks";

/** The failures each step can be told to produce on its next request. */
export interface FakeOidcFailureKinds {
  /** error: an OAuth error answer; server_error: HTTP 500; not_json: an HTML 200; redirect: a 307; hang: no answer. */
  readonly token: "error" | "server_error" | "not_json" | "redirect" | "hang";
  /** unauthorized: 401; no_id: an answer without sub; other_sub: a sub that differs from the id_token's. */
  readonly userinfo: "unauthorized" | "server_error" | "no_id" | "other_sub" | "redirect" | "hang";
  readonly jwks: "server_error" | "not_json" | "redirect" | "hang";
}

/** What one authorize request carried, as the fake read it. */
export interface FakeOidcAuthorizeRequest {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly responseType: string | null;
  readonly scope: string | null;
  readonly nonce: string | null;
  readonly prompt: string | null;
  readonly maxAge: string | null;
}

export type FakeOidcClientAuth = "post" | "basic" | "both" | "none";

/** The addresses of the running fake, as oidc() takes them. */
export interface FakeOidcUrls {
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
  readonly userinfoEndpoint: string;
  readonly discoveryUrl: string;
}

export interface FakeOidcOptions {
  readonly clientId?: string;
  readonly clientSecret?: string;
  /**
   * "secret" (the default): the client authenticates with its secret, by Basic or in the body. "none": the hub's
   * layout under hubBasePath and a public client, as the module comment describes.
   */
  readonly tokenAuth?: "secret" | "none";
  /** The hub's basePath for tokenAuth "none"; /auth by default. */
  readonly hubBasePath?: string;
  readonly user?: Partial<FakeOidcUser>;
  readonly alg?: FakeOidcAlg;
  /** The current time in milliseconds since the epoch, for every time claim; Date.now by default. */
  readonly clock?: () => number;
  /**
   * With "post", the token endpoint takes client_secret_post only and refuses Basic as invalid_client, and the discovery
   * document lists only client_secret_post (review 15 section 3: Apple and Twitch). Either by default.
   */
  readonly clientAuthMethod?: "basic_or_post" | "post";
  /**
   * Checks the presented client secret in place of comparing it with clientSecret, for a client secret computed per
   * exchange (Apple's signed JWT). Given the secret, the presented client id and the fake's clock in seconds.
   */
  readonly checkClientSecret?: (secret: string, clientId: string, nowSeconds: number) => Promise<boolean>;
  /** "gitlab": GitLab's endpoint paths under the issuer, as the module comment describes. The usual paths by default. */
  readonly layout?: "gitlab";
}

export interface FakeOidc {
  start(): Promise<FakeOidcUrls>;
  /** Stops listening and closes every open connection. Safe to call twice or before start. */
  stop(): Promise<void>;
  readonly urls: FakeOidcUrls;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Changes members of the user from now on. */
  setUser(user: Partial<FakeOidcUser>): void;
  /** The algorithm id_tokens are signed with from now on. */
  setAlg(alg: FakeOidcAlg): void;
  /** Claims laid over every id_token from now on (auth_time, for one); a member set to undefined is left out. */
  setIdTokenClaims(claims: Readonly<Record<string, unknown>>): void;
  /** Claims laid over every user-info answer from now on; a member set to undefined is left out. */
  setUserinfoClaims(claims: Readonly<Record<string, unknown>>): void;
  /** Makes the next id_token wrong in the given way. Calls queue. */
  nextIdToken(fault: IdTokenFault): void;
  /** Makes the next request to a step fail. Calls queue; a failing request is answered before any check. */
  failNext<S extends FakeOidcStep>(step: S, kind: FakeOidcFailureKinds[S]): void;
  /** Members laid over the discovery document from now on; a member set to undefined is left out. */
  setDiscovery(members: Readonly<Record<string, unknown>>): void;
  /** Every authorize request that passed validation, oldest first. */
  readonly authorizeRequests: readonly FakeOidcAuthorizeRequest[];
  /** The whole query of every authorize request that passed validation, oldest first. */
  readonly authorizeQueries: readonly URLSearchParams[];
  /**
   * The user field an authorize request with response_mode=form_post posts beside the code and state, or null for none
   * (Apple sends it on the first sign-in only).
   */
  setFormPostUser(user: string | null): void;
  /** The client authentication of each token request that reached the credential check, oldest first. */
  readonly clientAuths: readonly FakeOidcClientAuth[];
  /** The method and path of every request received, oldest first. */
  readonly requests: readonly { readonly method: string; readonly path: string }[];
  /** The public JWK of the first RSA key exactly as the JWKS serves it, the secret of the hs256 fault's HMAC. */
  readonly rsaPublicJwk: Readonly<Record<string, unknown>>;
}

/** The client id the fake uses unless told otherwise. */
export const FAKE_OIDC_CLIENT_ID = "fake-oidc-client-id";
/** Where a redirect failure points; a request there means a client followed the redirect. */
export const FAKE_OIDC_REDIRECT_TARGET_PATH = "/redirected";
/** The token endpoint's path, the one address the client secret may go to. */
export const FAKE_OIDC_TOKEN_PATH = "/oauth/token";
const AUTHORIZE_PATH = "/oauth/authorize";
const JWKS_PATH = "/oauth/jwks";
const USERINFO_PATH = "/oauth/userinfo";
const DISCOVERY_PATH = "/.well-known/openid-configuration";

/** The paths the fake serves, by its layout. */
interface FakeOidcPaths {
  readonly base: string;
  readonly authorize: string;
  readonly token: string;
  readonly jwks: string;
  readonly userinfo: string;
  readonly discovery: string;
}

const SECRET_LAYOUT: FakeOidcPaths = {
  base: "",
  authorize: AUTHORIZE_PATH,
  token: FAKE_OIDC_TOKEN_PATH,
  jwks: JWKS_PATH,
  userinfo: USERINFO_PATH,
  discovery: DISCOVERY_PATH,
};

/** GitLab's layout under its issuer (IMP-0106). */
const GITLAB_LAYOUT: FakeOidcPaths = {
  base: "",
  authorize: "/oauth/authorize",
  token: FAKE_OIDC_TOKEN_PATH,
  jwks: "/oauth/discovery/keys",
  userinfo: "/oauth/userinfo",
  discovery: DISCOVERY_PATH,
};

/** The hub's layout under its basePath (ARC-0054); the user-info path is served but not advertised. */
function hubLayout(base: string): FakeOidcPaths {
  return {
    base,
    authorize: `${base}/oidc/authorize`,
    token: `${base}/oidc/token`,
    jwks: `${base}/.well-known/jwks.json`,
    userinfo: `${base}/oidc/userinfo`,
    discovery: `${base}${DISCOVERY_PATH}`,
  };
}
/** How long an id_token the fake issues lives. */
const ID_TOKEN_SECONDS = 300;
const REQUIRED_AUTHORIZE = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"] as const;

const random = (bytes: number): string => base64urlEncode(randomBytes(bytes));
const json = (value: unknown): string => base64urlEncode(utf8(JSON.stringify(value)));

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function send(response: ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, { "content-type": contentType, "cache-control": "no-store" });
  response.end(body);
}

const sendJson = (response: ServerResponse, status: number, body: unknown): void =>
  send(response, status, "application/json; charset=utf-8", JSON.stringify(body));

function basicCredentials(header: string | undefined): { id: string; secret: string } | null {
  if (header === undefined || !header.startsWith("Basic ")) return null;
  let decoded: string;
  try {
    decoded = atob(header.slice("Basic ".length));
  } catch {
    return null;
  }
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  const formDecode = (text: string): string => new URLSearchParams(`v=${text}`).get("v") ?? "";
  return { id: formDecode(decoded.slice(0, colon)), secret: formDecode(decoded.slice(colon + 1)) };
}

async function same(a: string | null, b: string): Promise<boolean> {
  return a !== null && (await timingSafeEqual(a, b));
}

interface SigningKey {
  readonly kid: string;
  readonly alg: FakeOidcAlg;
  readonly privateKey: CryptoKey;
  readonly publicJwk: Readonly<Record<string, unknown>>;
}

async function rsaKey(kid: string, modulusLength = 2048): Promise<SigningKey> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const { n, e } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, alg: "RS256", privateKey: pair.privateKey, publicJwk: Object.freeze({ kty: "RSA", n, e, kid, alg: "RS256", use: "sig" }) };
}

async function ecKey(kid: string): Promise<SigningKey> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, alg: "ES256", privateKey: pair.privateKey, publicJwk: Object.freeze({ kty: "EC", crv: "P-256", x, y, kid, alg: "ES256", use: "sig" }) };
}

async function signWith(key: SigningKey, input: string): Promise<Uint8Array> {
  const algorithm = key.alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5" } : { name: "ECDSA", hash: "SHA-256" };
  return new Uint8Array(await crypto.subtle.sign(algorithm, key.privateKey, utf8(input)));
}

interface StoredCode {
  readonly request: FakeOidcAuthorizeRequest;
  /** When the user signed in at the authorize endpoint, in seconds: the id_token's auth_time. */
  readonly authTime: number;
  used: boolean;
}

/** A fake OpenID Connect provider; call start() before use and stop() after. */
export function createFakeOidc(options: FakeOidcOptions = {}): FakeOidc {
  const clientId = options.clientId ?? FAKE_OIDC_CLIENT_ID;
  const clientSecret = options.clientSecret ?? random(32);
  const publicClient = options.tokenAuth === "none";
  const paths = publicClient ? hubLayout(options.hubBasePath ?? "/auth") : options.layout === "gitlab" ? GITLAB_LAYOUT : SECRET_LAYOUT;
  const clock = options.clock ?? Date.now;
  let user: FakeOidcUser = { sub: "oidc-user-1", preferred_username: "grace", name: "Grace Hopper", picture: null, ...options.user };
  let alg: FakeOidcAlg = options.alg ?? "RS256";
  let claimOverlay: Readonly<Record<string, unknown>> = {};
  let userinfoOverlay: Readonly<Record<string, unknown>> = {};
  let discoveryOverlay: Readonly<Record<string, unknown>> = {};
  const idTokenFaults: IdTokenFault[] = [];
  const failures: Record<FakeOidcStep, string[]> = { token: [], userinfo: [], jwks: [] };
  const codes = new Map<string, StoredCode>();
  const tokens = new Map<string, FakeOidcUser>();
  const authorizeLog: FakeOidcAuthorizeRequest[] = [];
  const authorizeQueryLog: URLSearchParams[] = [];
  const postOnly = options.clientAuthMethod === "post";
  let formPostUser: string | null = null;
  const clientAuthLog: FakeOidcClientAuth[] = [];
  const received: { method: string; path: string }[] = [];
  const sockets = new Set<Socket>();
  let keys: { rsaA: SigningKey; rsaB: SigningKey; ec: SigningKey } | undefined;
  /** The keys the next JWKS answer serves instead of the usual set, when a fault set them. */
  let nextJwksKeys: readonly Readonly<Record<string, unknown>>[] | undefined;
  let server: Server | undefined;
  let urls: FakeOidcUrls | undefined;

  const nowSeconds = (): number => Math.floor(clock() / 1000);
  const takeFailure = (step: FakeOidcStep): string | undefined => failures[step].shift();
  const required = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`createFakeOidc: start the fake before ${what}`);
    return value;
  };

  /** The discovery document: what oidc() is configured with, with the overlay laid over it. */
  function discovery(): Record<string, unknown> {
    const at = required(urls, "reading its discovery document");
    const document: Record<string, unknown> = {
      issuer: at.issuer,
      authorization_endpoint: at.authorizationEndpoint,
      token_endpoint: at.tokenEndpoint,
      jwks_uri: at.jwksUri,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256", "ES256"],
      token_endpoint_auth_methods_supported: [publicClient ? "none" : postOnly ? "client_secret_post" : "client_secret_basic"],
      code_challenge_methods_supported: ["S256"],
    };
    // The hub has no user-info endpoint: its claims travel in the id_token.
    if (!publicClient) document["userinfo_endpoint"] = at.userinfoEndpoint;
    for (const [name, value] of Object.entries(discoveryOverlay)) {
      if (value === undefined) delete document[name];
      else document[name] = value;
    }
    return document;
  }

  /** The id_token for a code: the user's claims, the overlay, and the next fault if one is queued. */
  async function idToken(stored: StoredCode, subject: FakeOidcUser, fault: IdTokenFault | undefined): Promise<string> {
    const { rsaA, rsaB, ec } = required(keys, "issuing a token");
    const at = required(urls, "issuing a token");
    const now = nowSeconds();
    const claims: Record<string, unknown> = {
      iss: at.issuer,
      sub: subject.sub,
      aud: clientId,
      exp: now + ID_TOKEN_SECONDS,
      iat: now,
      auth_time: stored.authTime,
      nonce: stored.request.nonce ?? undefined,
      preferred_username: subject.preferred_username,
      name: subject.name,
      ...(subject.picture === null ? {} : { picture: subject.picture }),
    };
    for (const [name, value] of Object.entries(claimOverlay)) claims[name] = value;
    let key = alg === "RS256" ? rsaA : ec;
    let header: Record<string, unknown> = { alg, typ: "JWT", kid: key.kid };
    switch (fault) {
      case "wrong_iss":
        claims["iss"] = `${at.issuer}/elsewhere`;
        break;
      case "wrong_aud":
        claims["aud"] = "another-client";
        break;
      case "second_aud_without_azp":
        claims["aud"] = [clientId, "another-client"];
        delete claims["azp"];
        break;
      case "wrong_nonce":
        claims["nonce"] = random(32);
        break;
      case "expired":
        claims["iat"] = now - 2 * ID_TOKEN_SECONDS;
        claims["exp"] = now - ID_TOKEN_SECONDS;
        break;
      case "iat_future":
        claims["iat"] = now + ID_TOKEN_SECONDS;
        claims["exp"] = now + 2 * ID_TOKEN_SECONDS;
        break;
      case "long_sub":
        claims["sub"] = "s".repeat(256);
        break;
      case "missing_auth_time":
        delete claims["auth_time"];
        break;
      case "old_auth_time":
        claims["auth_time"] = now - 3600;
        break;
      case "no_kid":
        key = alg === "RS256" ? rsaB : ec;
        header = { alg, typ: "JWT" };
        break;
      case "unknown_kid":
        header = { ...header, kid: "not-in-the-set" };
        break;
      case "short_rsa_key":
        key = await rsaKey("rsa-short", 1024);
        header = { alg: "RS256", typ: "JWT", kid: key.kid };
        nextJwksKeys = [rsaA.publicJwk, rsaB.publicJwk, ec.publicJwk, key.publicJwk];
        break;
      case "enc_key":
        nextJwksKeys = [rsaA, rsaB, ec].map((each) => (each === key ? { ...each.publicJwk, use: "enc" } : each.publicJwk));
        break;
      default:
        break;
    }
    for (const [name, value] of Object.entries(claims)) if (value === undefined) delete claims[name];
    if (fault === "alg_none") return `${json({ alg: "none", typ: "JWT" })}.${json(claims)}.`;
    if (fault === "hs256") {
      // The algorithm-confusion token: HS256, naming the RSA key, with that public key as the HMAC secret.
      const input = `${json({ alg: "HS256", typ: "JWT", kid: rsaA.kid })}.${json(claims)}`;
      const secret = await crypto.subtle.importKey("raw", utf8(JSON.stringify(rsaA.publicJwk)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return `${input}.${base64urlEncode(new Uint8Array(await crypto.subtle.sign("HMAC", secret, utf8(input))))}`;
    }
    const input = `${json(header)}.${json(claims)}`;
    const signature = await signWith(key, input);
    if (fault === "bad_signature") signature[signature.length - 1] = (signature[signature.length - 1] ?? 0) ^ 0x01;
    return `${input}.${base64urlEncode(signature)}`;
  }

  function authorize(url: URL, response: ServerResponse): void {
    const params = url.searchParams;
    for (const name of REQUIRED_AUTHORIZE) {
      if (!params.get(name)) return send(response, 400, "text/plain; charset=utf-8", `the authorize request is missing ${name}`);
    }
    const request: FakeOidcAuthorizeRequest = {
      clientId: params.get("client_id") as string,
      redirectUri: params.get("redirect_uri") as string,
      state: params.get("state") as string,
      codeChallenge: params.get("code_challenge") as string,
      codeChallengeMethod: params.get("code_challenge_method") as string,
      responseType: params.get("response_type"),
      scope: params.get("scope"),
      nonce: params.get("nonce"),
      prompt: params.get("prompt"),
      maxAge: params.get("max_age"),
    };
    if (request.clientId !== clientId) return send(response, 400, "text/plain; charset=utf-8", "the client_id is not known");
    if (request.codeChallengeMethod !== "S256") return send(response, 400, "text/plain; charset=utf-8", "code_challenge_method must be S256");
    let target: URL;
    try {
      target = new URL(request.redirectUri);
    } catch {
      return send(response, 400, "text/plain; charset=utf-8", "the redirect_uri is not a URL");
    }
    // The hub's rule: the client id is an origin and the redirect must be on it.
    if (publicClient && target.origin !== clientId) return send(response, 400, "text/plain; charset=utf-8", "the redirect_uri is not on the client's origin");
    authorizeLog.push(request);
    authorizeQueryLog.push(new URLSearchParams(params));
    const code = random(24);
    codes.set(code, { request, authTime: nowSeconds(), used: false });
    if (params.get("response_mode") === "form_post") {
      // The service's page that makes the browser POST the answer to the redirect_uri, as Apple's does.
      const fields: [string, string][] = [
        ["code", code],
        ["state", request.state],
      ];
      if (formPostUser !== null) fields.push(["user", formPostUser]);
      const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const inputs = fields.map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`).join("");
      return send(response, 200, "text/html; charset=utf-8", `<form method="post" action="${escape(request.redirectUri)}">${inputs}</form>`);
    }
    target.searchParams.set("code", code);
    target.searchParams.set("state", request.state);
    response.writeHead(302, { location: target.toString(), "cache-control": "no-store" });
    response.end();
  }

  function redirectAway(response: ServerResponse): void {
    response.writeHead(307, { location: FAKE_OIDC_REDIRECT_TARGET_PATH, "cache-control": "no-store" });
    response.end();
  }

  async function token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readBody(request);
    const refuse = (error: string): void => sendJson(response, 400, { error });
    const failure = takeFailure("token");
    if (failure === "server_error") return send(response, 500, "text/plain; charset=utf-8", "internal error");
    if (failure === "not_json") return send(response, 200, "text/html; charset=utf-8", "<html><body>not json</body></html>");
    if (failure === "error") return refuse("server_error");
    if (failure === "redirect") return redirectAway(response);
    if (failure === "hang") return;

    const form = new URLSearchParams(body);
    const stored = codes.get(form.get("code") ?? "");
    const fresh = stored !== undefined && !stored.used;
    if (stored !== undefined) stored.used = true;
    const basic = basicCredentials(request.headers.authorization);
    const inBody = form.has("client_secret");
    const clientAuth: FakeOidcClientAuth = basic !== null && inBody ? "both" : basic !== null ? "basic" : inBody ? "post" : "none";
    clientAuthLog.push(clientAuth);
    if (publicClient) {
      // A public client: client_id in the body, and no secret and no Authorization header of any kind.
      const anyAuthorization = request.headers.authorization !== undefined;
      if (clientAuth !== "none" || anyAuthorization || !(await same(form.get("client_id"), clientId))) return refuse("invalid_client");
    } else {
      const presentedId = basic !== null ? basic.id : form.get("client_id");
      const presentedSecret = basic !== null ? basic.secret : form.get("client_secret");
      const idOk = await same(presentedId, clientId);
      const secretOk =
        options.checkClientSecret === undefined
          ? await same(presentedSecret, clientSecret)
          : presentedSecret !== null && (await options.checkClientSecret(presentedSecret, presentedId ?? "", nowSeconds()));
      if (clientAuth === "both" || clientAuth === "none" || !idOk || !secretOk) return refuse("invalid_client");
      if (postOnly && clientAuth !== "post") return refuse("invalid_client");
    }
    if (form.get("grant_type") !== "authorization_code" || stored === undefined || !fresh) return refuse("invalid_grant");
    if (form.get("redirect_uri") !== stored.request.redirectUri) return refuse("invalid_grant");
    const verifier = form.get("code_verifier");
    const challenge = verifier === null ? null : base64urlEncode(await sha256(verifier));
    if (!(await same(challenge, stored.request.codeChallenge))) return refuse("invalid_grant");

    const subject = user;
    const accessToken = `fake_oidc_access_${random(24)}`;
    tokens.set(accessToken, subject);
    const fault = idTokenFaults.shift();
    const answer: Record<string, unknown> = { access_token: accessToken, token_type: "Bearer", expires_in: 3600 };
    if (fault !== "no_id_token") answer["id_token"] = await idToken(stored, subject, fault);
    sendJson(response, 200, answer);
  }

  function userinfo(request: IncomingMessage, response: ServerResponse): void {
    const failure = takeFailure("userinfo");
    if (failure === "unauthorized") return sendJson(response, 401, { error: "invalid_token" });
    if (failure === "server_error") return send(response, 500, "text/plain; charset=utf-8", "internal error");
    if (failure === "redirect") return redirectAway(response);
    if (failure === "hang") return;
    const header = String(request.headers.authorization ?? "");
    const subject = tokens.get(header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "");
    if (subject === undefined) return sendJson(response, 401, { error: "invalid_token" });
    const answer: Record<string, unknown> = {
      sub: subject.sub,
      preferred_username: subject.preferred_username,
      name: subject.name,
      ...(subject.picture === null ? {} : { picture: subject.picture }),
    };
    for (const [name, value] of Object.entries(userinfoOverlay)) {
      if (value === undefined) delete answer[name];
      else answer[name] = value;
    }
    if (failure === "no_id") delete answer["sub"];
    if (failure === "other_sub") answer["sub"] = `${subject.sub}-other`;
    sendJson(response, 200, answer);
  }

  function jwks(response: ServerResponse): void {
    const failure = takeFailure("jwks");
    if (failure === "server_error") return send(response, 500, "text/plain; charset=utf-8", "internal error");
    if (failure === "not_json") return send(response, 200, "text/html; charset=utf-8", "<html><body>not json</body></html>");
    if (failure === "redirect") return redirectAway(response);
    if (failure === "hang") return;
    const { rsaA, rsaB, ec } = required(keys, "serving its keys");
    const served = nextJwksKeys ?? [rsaA.publicJwk, rsaB.publicJwk, ec.publicJwk];
    nextJwksKeys = undefined;
    sendJson(response, 200, { keys: served });
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    received.push({ method: request.method ?? "", path: url.pathname });
    if (url.pathname === FAKE_OIDC_REDIRECT_TARGET_PATH) return sendJson(response, 200, { redirected: true });
    if (request.method === "GET" && url.pathname === paths.discovery) return sendJson(response, 200, discovery());
    if (request.method === "GET" && url.pathname === paths.authorize) return authorize(url, response);
    if (request.method === "POST" && url.pathname === paths.token) return token(request, response);
    if (request.method === "GET" && url.pathname === paths.userinfo) return userinfo(request, response);
    if (request.method === "GET" && url.pathname === paths.jwks) return jwks(response);
    send(response, 404, "text/plain; charset=utf-8", "not found");
  }

  return {
    async start() {
      if (server !== undefined) throw new Error("createFakeOidc: start was called twice");
      keys = { rsaA: await rsaKey("rsa-1"), rsaB: await rsaKey("rsa-2"), ec: await ecKey("ec-1") };
      const listening = createServer((request, response) => {
        handle(request, response).catch(() => {
          if (!response.headersSent) send(response, 500, "text/plain; charset=utf-8", "internal error");
          else response.destroy();
        });
      });
      listening.unref();
      listening.on("connection", (socket: Socket) => {
        socket.unref();
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
      });
      server = listening;
      await new Promise<void>((resolve, reject) => {
        listening.once("error", reject);
        listening.listen(0, "127.0.0.1", resolve);
      });
      const address = listening.address();
      if (address === null || typeof address === "string") throw new Error("createFakeOidc: the server has no port");
      const origin = `http://127.0.0.1:${address.port}`;
      urls = Object.freeze({
        issuer: `${origin}${paths.base}`,
        authorizationEndpoint: `${origin}${paths.authorize}`,
        tokenEndpoint: `${origin}${paths.token}`,
        jwksUri: `${origin}${paths.jwks}`,
        userinfoEndpoint: `${origin}${paths.userinfo}`,
        discoveryUrl: `${origin}${paths.discovery}`,
      });
      return urls;
    },
    async stop() {
      const closing = server;
      server = undefined;
      urls = undefined;
      if (closing === undefined) return;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      if (closing.listening) await new Promise<void>((resolve) => closing.close(() => resolve()));
    },
    get urls() {
      return required(urls, "reading its urls");
    },
    clientId,
    clientSecret,
    setUser(next) {
      user = { ...user, ...next };
    },
    setAlg(next) {
      alg = next;
    },
    setIdTokenClaims(claims) {
      claimOverlay = { ...claims };
    },
    setUserinfoClaims(claims) {
      userinfoOverlay = { ...claims };
    },
    nextIdToken(fault) {
      idTokenFaults.push(fault);
    },
    failNext(step, kind) {
      failures[step].push(kind);
    },
    setDiscovery(members) {
      discoveryOverlay = { ...members };
    },
    get authorizeRequests() {
      return authorizeLog;
    },
    get authorizeQueries() {
      return authorizeQueryLog;
    },
    setFormPostUser(next) {
      formPostUser = next;
    },
    get clientAuths() {
      return clientAuthLog;
    },
    get requests() {
      return received;
    },
    get rsaPublicJwk() {
      return required(keys, "reading its keys").rsaA.publicJwk;
    },
  };
}

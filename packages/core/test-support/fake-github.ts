// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// A fake GitHub for core tests (ARC-0025): an in-process node:http server on 127.0.0.1, a free port, no dependency and
// no child process. It serves what the GitHub provider calls: GET /login/oauth/authorize, POST /login/oauth/access_token
// and GET /user. The token endpoint checks the client secret, the single-use code, the redirect_uri (it must equal the
// authorize request's) and the PKCE verifier, and refuses in GitHub's shape: HTTP 200 with error and error_description.
// The client may authenticate in the form body (client_secret_post, what GitHub's own provider does) or with HTTP Basic
// (client_secret_basic), and must use exactly one of the two; the fake records which one each token request used, so
// the provider conformance suite (ARC-0049) can run oauth2() against it either way. It also records the method and
// path of every request it receives, and nothing else of them.
// Test support only: nothing under src imports it and it is not shipped. It logs nothing, and no code or token it
// issues appears in a response's error text.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { base64urlEncode } from "../src/crypto/encoding.js";
import { sha256, timingSafeEqual } from "../src/crypto/digest.js";
import { randomBytes } from "../src/crypto/random.js";

/** The profile GET /user returns. name and avatar_url may be null. */
export interface FakeGithubProfile {
  readonly id: number;
  readonly login: string;
  readonly name: string | null;
  readonly avatar_url: string | null;
}

/**
 * A named OAuth 2 service whose quirk the fake reproduces (review 15 section 3), set with the `quirk` option. The paths
 * stay GitHub's; a test hands the preset those addresses.
 * - discord: the profile answer is whatever the test lays over it with setExtraClaims alone (no GitHub members), so it can
 *   hold Discord's id, username, global_name, avatar hash, email and verified.
 * - facebook: the token request must carry the client secret in the body, never HTTP Basic (Graph takes it as a parameter);
 *   the profile answer, again the test's own, holds email and picture only when the `fields` query names them.
 * - x: the token request must authenticate by HTTP Basic and the body is refused for a secret in the form (X rejects
 *   client_secret_post); the profile answer, the test's own, holds data.profile_image_url only when `user.fields` names it.
 * - spotify: the token request must authenticate by HTTP Basic; the profile answer is the test's own, holding Spotify's
 *   account_id (the immutable identifier), id (the login), display_name, email and images.
 */
export type FakePresetQuirk = "discord" | "facebook" | "x" | "spotify";

export interface FakeGithubOptions {
  /** The service whose quirk to reproduce; GitHub's own behaviour when left out. */
  readonly quirk?: FakePresetQuirk;
  /** The OAuth app's client id; a fixed fake value by default. */
  readonly clientId?: string;
  /** The OAuth app's client secret; a fresh random value by default (read it back from the handle). */
  readonly clientSecret?: string;
  /** Members of the profile GET /user returns. */
  readonly profile?: Partial<FakeGithubProfile>;
}

/** The base URLs of the running fake. The login base serves /login/oauth/*, the API base serves /user. */
export interface FakeGithubUrls {
  readonly loginBase: string;
  readonly apiBase: string;
}

/** What one authorize request carried, as the fake read it. */
export interface AuthorizeRequest {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  /** The prompt parameter, or null when the request had none (reverification sends select_account). */
  readonly prompt: string | null;
  /** The scope parameter, or null when the request had none. */
  readonly scope: string | null;
  /** The response_type parameter, or null when the request had none. */
  readonly responseType: string | null;
}

/** How a token request authenticated the client: in the form body, with HTTP Basic, with both, or with neither. */
export type FakeClientAuth = "post" | "basic" | "both" | "none";

/** What one token request carried, as the fake read it. Holds no secret, code or verifier. */
export interface TokenRequest {
  readonly clientAuth: FakeClientAuth;
  /** The grant_type field, or null when the form had none. */
  readonly grantType: string | null;
}

/** The method and path of one request the fake received. */
export interface ReceivedRequest {
  readonly method: string;
  readonly path: string;
}

export type FakeGithubStep = "authorize" | "token" | "user";

/** The failures each step can be told to produce. */
export interface FakeGithubFailureKinds {
  /** Redirects to redirect_uri with error=access_denied and the state. */
  readonly authorize: "access_denied";
  /**
   * error: GitHub's refusal shape; server_error: HTTP 500; not_json: HTTP 200 with a body that is not JSON; redirect: a
   * 307 to REDIRECT_TARGET_PATH, which answers a good token; hang: no answer until the fake stops.
   */
  readonly token: "error" | "server_error" | "not_json" | "redirect" | "hang";
  /**
   * unauthorized: HTTP 401; server_error: HTTP 500; no_id: HTTP 200 with a profile that has no id; redirect: a 307 to
   * REDIRECT_TARGET_PATH, which answers the profile; hang: no answer until the fake stops.
   */
  readonly user: "unauthorized" | "server_error" | "no_id" | "redirect" | "hang";
}

export interface FakeGithub {
  /** Starts listening on 127.0.0.1, port 0, and resolves with the base URLs. Throws if already started. */
  start(): Promise<FakeGithubUrls>;
  /** Stops listening and closes every open connection. Safe to call twice or before start. */
  stop(): Promise<void>;
  /** The base URLs; throws before start. */
  readonly urls: FakeGithubUrls;
  readonly clientId: string;
  readonly clientSecret: string;
  /**
   * Makes the next call to a step fail in the given way. Calls queue: two calls make the next two requests fail. A
   * failing request is answered before any check and changes no state, so a code the failed request carried stays
   * usable.
   */
  failNext<S extends FakeGithubStep>(step: S, kind: FakeGithubFailureKinds[S]): void;
  /** Changes members of the profile GET /user returns from now on. */
  setProfile(profile: Partial<FakeGithubProfile>): void;
  /**
   * Members laid over the profile GET /user returns from now on, of any JSON value, so a test can send claims GitHub
   * never sends (a nested object, an id that is text). Replaces the previous set; an empty object clears it.
   */
  setExtraClaims(claims: Readonly<Record<string, unknown>>): void;
  /** Every authorize request that passed validation, oldest first. */
  readonly authorizeRequests: readonly AuthorizeRequest[];
  /** Every token request that reached the credential check, oldest first. */
  readonly tokenRequests: readonly TokenRequest[];
  /** The method and path of every request received, oldest first. */
  readonly requests: readonly ReceivedRequest[];
  /** The query of every profile request that was answered with a profile, oldest first. */
  readonly userQueries: readonly URLSearchParams[];
}

interface StoredCode {
  readonly request: AuthorizeRequest;
  used: boolean;
}

/** The client id the fake uses unless told otherwise; createTestConfig puts the same value in the test env. */
export const FAKE_GITHUB_CLIENT_ID = "fake-github-client-id";
const AUTHORIZE_PATH = "/login/oauth/authorize";
const TOKEN_PATH = "/login/oauth/access_token";
const USER_PATH = "/user";
/** Where the redirect failure switch sends a request: a path that answers as the endpoint would have. */
export const REDIRECT_TARGET_PATH = "/redirected";
const REQUIRED_AUTHORIZE = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method"] as const;

const random = (bytes: number): string => base64urlEncode(randomBytes(bytes));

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

/** The client id and secret of an HTTP Basic header (RFC 6749 section 2.3.1: each form-encoded), or null. */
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

/** Compares two strings in constant time through core's own comparison. */
async function same(a: string | null, b: string): Promise<boolean> {
  return a !== null && (await timingSafeEqual(a, b));
}

/** A fake GitHub; call start() before use and stop() after. */
export function createFakeGithub(options: FakeGithubOptions = {}): FakeGithub {
  const clientId = options.clientId ?? FAKE_GITHUB_CLIENT_ID;
  const clientSecret = options.clientSecret ?? random(32);
  let profile: FakeGithubProfile = { id: 4242, login: "ada", name: "Ada Lovelace", avatar_url: null, ...options.profile };
  let extraClaims: Readonly<Record<string, unknown>> = {};
  const tokenLog: TokenRequest[] = [];
  const received: ReceivedRequest[] = [];
  const codes = new Map<string, StoredCode>();
  const tokens = new Set<string>();
  const requests: AuthorizeRequest[] = [];
  const failures: Record<FakeGithubStep, string[]> = { authorize: [], token: [], user: [] };
  const userQueryLog: URLSearchParams[] = [];
  const quirk = options.quirk;
  const sockets = new Set<Socket>();
  let server: Server | undefined;
  let urls: FakeGithubUrls | undefined;

  const takeFailure = (step: FakeGithubStep): string | undefined => failures[step].shift();

  function authorize(url: URL, response: ServerResponse): void {
    const params = url.searchParams;
    for (const name of REQUIRED_AUTHORIZE) {
      if (!params.get(name)) return send(response, 400, "text/plain; charset=utf-8", `the authorize request is missing ${name}`);
    }
    // Each one was checked non-empty above.
    const id = params.get("client_id") as string;
    const redirectUri = params.get("redirect_uri") as string;
    const state = params.get("state") as string;
    const codeChallenge = params.get("code_challenge") as string;
    const method = params.get("code_challenge_method") as string;
    if (id !== clientId) return send(response, 400, "text/plain; charset=utf-8", "the client_id is not known");
    if (method !== "S256") return send(response, 400, "text/plain; charset=utf-8", "code_challenge_method must be S256");
    let target: URL;
    try {
      target = new URL(redirectUri);
    } catch {
      return send(response, 400, "text/plain; charset=utf-8", "the redirect_uri is not a URL");
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return send(response, 400, "text/plain; charset=utf-8", "the redirect_uri must be an http or https URL");
    }
    const request: AuthorizeRequest = {
      clientId: id,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod: method,
      prompt: params.get("prompt"),
      scope: params.get("scope"),
      responseType: params.get("response_type"),
    };
    requests.push(request);
    if (takeFailure("authorize") !== undefined) {
      target.searchParams.set("error", "access_denied");
    } else {
      const code = random(24);
      codes.set(code, { request, used: false });
      target.searchParams.set("code", code);
    }
    target.searchParams.set("state", state);
    response.writeHead(302, { location: target.toString(), "cache-control": "no-store" });
    response.end();
  }

  async function token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const wantsJson = String(request.headers.accept ?? "").includes("application/json");
    const body = await readBody(request);
    const reply = (status: number, fields: Record<string, string>): void =>
      wantsJson
        ? sendJson(response, status, fields)
        : send(response, status, "application/x-www-form-urlencoded", new URLSearchParams(fields).toString());
    const refuse = (error: string, description: string): void => reply(200, { error, error_description: description });

    const failure = takeFailure("token");
    if (failure === "server_error") return send(response, 500, "text/plain; charset=utf-8", "internal error");
    if (failure === "not_json") return send(response, 200, "text/html; charset=utf-8", "<html><body>not json</body></html>");
    if (failure === "error") return refuse("server_error", "the fake GitHub was told to fail this exchange");
    if (failure === "redirect") return redirectAway(response);
    if (failure === "hang") return;

    const form = new URLSearchParams(body);
    const stored = codes.get(form.get("code") ?? "");
    // A code is spent on its first use, right or wrong.
    const fresh = stored !== undefined && !stored.used;
    if (stored !== undefined) stored.used = true;

    // Exactly one client authentication method (RFC 6749 section 2.3): the body's pair or the Basic header.
    const basic = basicCredentials(request.headers.authorization);
    const inBody = form.has("client_secret");
    const clientAuth: FakeClientAuth = basic !== null && inBody ? "both" : basic !== null ? "basic" : inBody ? "post" : "none";
    tokenLog.push({ clientAuth, grantType: form.get("grant_type") });
    const presentedId = basic !== null ? basic.id : form.get("client_id");
    const presentedSecret = basic !== null ? basic.secret : form.get("client_secret");
    const idOk = await same(presentedId, clientId);
    const secretOk = await same(presentedSecret, clientSecret);
    if (clientAuth === "both" || clientAuth === "none" || !idOk || !secretOk) {
      return refuse("incorrect_client_credentials", "The client_id and/or client_secret passed are incorrect.");
    }
    // A service that takes one method only refuses the other, as X refuses client_secret_post and Graph refuses Basic.
    const only = quirk === "x" || quirk === "spotify" ? "basic" : quirk === "facebook" ? "post" : null;
    if (only !== null && clientAuth !== only) return refuse("invalid_client", `the fake ${quirk} takes client authentication by ${only} only`);
    if (stored === undefined || !fresh) return refuse("bad_verification_code", "The code passed is incorrect or expired.");
    if (form.get("redirect_uri") !== stored.request.redirectUri) {
      return refuse("redirect_uri_mismatch", "The redirect_uri MUST match the authorize request's redirect_uri.");
    }
    const verifier = form.get("code_verifier");
    const challenge = verifier === null ? null : base64urlEncode(await sha256(verifier));
    if (!(await same(challenge, stored.request.codeChallenge))) {
      return refuse("bad_verification_code", "The code_verifier does not match the code_challenge.");
    }
    const accessToken = `fake_access_${random(24)}`;
    tokens.add(accessToken);
    reply(200, { access_token: accessToken, token_type: "bearer", scope: stored.request.scope ?? "" });
  }

  /** A 307 to REDIRECT_TARGET_PATH, which keeps the method and body if the client follows it. */
  function redirectAway(response: ServerResponse): void {
    response.writeHead(307, { location: REDIRECT_TARGET_PATH, "cache-control": "no-store" });
    response.end();
  }

  /** The names a comma-separated query parameter lists. */
  const listed = (query: URLSearchParams, name: string): string[] => (query.get(name) ?? "").split(",").filter((item) => item !== "");

  /**
   * The /user answer: the profile with the extra claims laid over it. A quirk's answer is the extra claims alone, cut to
   * what the request's fields parameter names where the service only sends what it is asked for.
   */
  function userBody(query: URLSearchParams = new URLSearchParams()): Record<string, unknown> {
    if (quirk === undefined) return { ...profile, ...extraClaims };
    const body = structuredClone(extraClaims) as Record<string, unknown>;
    if (quirk === "facebook") {
      const fields = listed(query, "fields");
      for (const name of Object.keys(body)) if (name !== "id" && name !== "name" && !fields.includes(name)) delete body[name];
    }
    if (quirk === "x" && !listed(query, "user.fields").includes("profile_image_url")) {
      const data = body["data"];
      if (typeof data === "object" && data !== null) delete (data as Record<string, unknown>)["profile_image_url"];
    }
    return body;
  }

  function user(request: IncomingMessage, response: ServerResponse, query: URLSearchParams): void {
    const failure = takeFailure("user");
    if (failure === "unauthorized") return sendJson(response, 401, { message: "Bad credentials" });
    if (failure === "server_error") return send(response, 500, "text/plain; charset=utf-8", "internal error");
    if (failure === "no_id") {
      const { id: _id, ...rest } = userBody();
      return sendJson(response, 200, rest);
    }
    if (failure === "redirect") return redirectAway(response);
    if (failure === "hang") return;
    const header = String(request.headers.authorization ?? "");
    const presented = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (!tokens.has(presented)) return sendJson(response, 401, { message: "Bad credentials" });
    userQueryLog.push(query);
    sendJson(response, 200, userBody(query));
  }

  /** The redirect target answers as the endpoint would have, so a client that followed the redirect would succeed. */
  function redirected(request: IncomingMessage, response: ServerResponse): void {
    if (request.method === "POST") {
      const accessToken = `fake_access_${random(24)}`;
      tokens.add(accessToken);
      return sendJson(response, 200, { access_token: accessToken, token_type: "bearer", scope: "" });
    }
    sendJson(response, 200, userBody());
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    received.push({ method: request.method ?? "", path: url.pathname });
    if (url.pathname === REDIRECT_TARGET_PATH) return redirected(request, response);
    if (request.method === "GET" && url.pathname === AUTHORIZE_PATH) return authorize(url, response);
    if (request.method === "POST" && url.pathname === TOKEN_PATH) return token(request, response);
    if (request.method === "GET" && url.pathname === USER_PATH) return user(request, response, url.searchParams);
    send(response, 404, "text/plain; charset=utf-8", "not found");
  }

  return {
    async start() {
      if (server !== undefined) throw new Error("createFakeGithub: start was called twice");
      const listening = createServer((request, response) => {
        handle(request, response).catch(() => {
          if (!response.headersSent) send(response, 500, "text/plain; charset=utf-8", "internal error");
          else response.destroy();
        });
      });
      // A test that forgets stop() must not hang the run: the listener and every connection are unref'd, so they do
      // not keep the process alive, and stop() still closes them.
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
      if (address === null || typeof address === "string") throw new Error("createFakeGithub: the server has no port");
      const base = `http://127.0.0.1:${address.port}`;
      urls = Object.freeze({ loginBase: base, apiBase: base });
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
      if (urls === undefined) throw new Error("createFakeGithub: start the fake before reading its urls");
      return urls;
    },
    clientId,
    clientSecret,
    failNext(step, kind) {
      failures[step].push(kind);
    },
    setProfile(next) {
      profile = { ...profile, ...next };
    },
    setExtraClaims(claims) {
      extraClaims = { ...claims };
    },
    get authorizeRequests() {
      return requests;
    },
    get tokenRequests() {
      return tokenLog;
    },
    get requests() {
      return received;
    },
    get userQueries() {
      return userQueryLog;
    },
  };
}

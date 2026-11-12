// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050
// The cookie probe's server (ARC-0032, REQ-0042, REQ-0081). It runs the product's real cookie writer, reader and
// refresh matcher from packages/core/dist: sign-in seeds a fresh in-memory adapter with one session that holds the
// nonce hash of a real refresh token, MACed with a key from the probe's own master secret, and sets the real cookies
// through createCookies(config).signedIn. Every other request under the base path is echoed: the raw Cookie header
// bytes, what the reader read, the verified candidates and which refresh value the matcher used, with how many
// session reads it took. The master secret, the MAC key and the real token values never leave this process: the
// real refresh and session values are replaced by fixed labels in everything it reports.
//
// Run with Node: node probe-server.ts [--cert PATH --key PATH]. Plain HTTP on a loopback port serves the development
// cookie mode. With a certificate it also serves HTTPS on a loopback port for app.evo-probe.test (production cookie
// names) and sibling.evo-probe.test (which plants the cookies the test hands it). It prints one JSON line
// {"ready":true,"http":URL,"httpsPort":N|null} when listening and exits when its standard input ends.

import { readFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { Socket } from "node:net";
import { validateConfig } from "../../../packages/core/dist/config/index.js";
import { createCookies } from "../../../packages/core/dist/cookies/index.js";
import {
  base64urlEncode,
  deriveRefreshMacKey,
  newNonce,
  newSessionId,
  nonceHash,
  randomBytes,
  refreshToken,
} from "../../../packages/core/dist/crypto/index.js";
import { matchRefresh } from "../../../packages/core/dist/storage/flows/match.js";
import { createMemoryAdapter } from "../../../packages/core/dist/testing/index.js";

const APP_HOST = "app.evo-probe.test";
const SIBLING_HOST = "sibling.evo-probe.test";
const BASE_PATH = "/auth";
const PREFIX = "evo";
const REAL_REFRESH = "<real-refresh>";
const REAL_SESSION = "<real-session>";

function readArgs(argv: readonly string[]): { cert?: string; key?: string } {
  const out: { cert?: string; key?: string } = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`probe-server: ${flag} needs a value`);
    if (flag === "--cert") out.cert = value;
    else if (flag === "--key") out.key = value;
    else throw new Error(`probe-server: unknown argument ${flag}`);
  }
  if ((out.cert === undefined) !== (out.key === undefined)) throw new Error("probe-server: give --cert and --key together");
  return out;
}

const args = readArgs(process.argv.slice(2));
// The probe's own master secret; only the MAC key derived from it is used, inside this process.
const macKey = await deriveRefreshMacKey(randomBytes(32));

type Adapter = ReturnType<typeof createMemoryAdapter>;
interface ProbeSession {
  readonly adapter: Adapter;
  readonly refresh: string;
  readonly accessToken: string;
}
// One adapter per sign-in, so each case's adapter holds exactly one session.
const sessions = new Map<string, ProbeSession>();

function redact(text: string): string {
  let out = text;
  for (const session of sessions.values()) {
    out = out.split(session.refresh).join(REAL_REFRESH).split(session.accessToken).join(REAL_SESSION);
  }
  return out;
}

type Jar = ReturnType<typeof createCookies>;

/** The bytes of every Cookie header line as received, joined with "; ", as Node hands them over (one char per byte). */
function rawCookieHeader(request: IncomingMessage): { latin1: string | null; lines: number } {
  const lines: string[] = [];
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if ((request.rawHeaders[i] as string).toLowerCase() === "cookie") lines.push(request.rawHeaders[i + 1] as string);
  }
  return { latin1: lines.length === 0 ? null : lines.join("; "), lines: lines.length };
}

async function signIn(jar: Jar): Promise<{ headers: readonly string[]; body: unknown }> {
  const adapter = createMemoryAdapter();
  const sessionId = newSessionId();
  const nonce = newNonce();
  const refresh = await refreshToken(macKey, sessionId, 0, nonce);
  const hash = await nonceHash(nonce);
  await adapter.transact(async (tx) => {
    const now = tx.now();
    const userId = await tx.insert("users", {
      displayName: "Cookie probe",
      avatarUrl: null,
      createdAt: now,
      updatedAt: now,
      publicMetadata: {},
      privateMetadata: {},
    });
    await tx.insert("sessions", {
      sessionId,
      userId,
      createdAt: now,
      lastActiveAt: now,
      expiresAt: now + tx.settings.sessionLifetimeSeconds * 1000,
      userAgent: "cookie-probe",
      currentGeneration: 0,
      currentNonceHashes: [hash],
    });
  });
  const accessToken = base64urlEncode(randomBytes(32));
  sessions.set(sessionId, { adapter, refresh, accessToken });
  const signedInSeconds = Math.floor(Date.now() / 1000);
  const headers = jar.signedIn({
    accessToken,
    accessTokenMaxAge: 3_600,
    refreshToken: refresh,
    sessionMaxAge: 3_600,
    sessionId,
    signedInSeconds,
  });
  return { headers, body: { sessionId, uat: `${signedInSeconds}.${sessionId}` } };
}

async function probe(jar: Jar, request: IncomingMessage): Promise<unknown> {
  const raw = rawCookieHeader(request);
  // What route code gets from a Fetch Request: Headers keeps each received byte as one character.
  const header = raw.latin1 === null ? null : new Request("http://probe.invalid/", { headers: { cookie: raw.latin1 } }).headers.get("cookie");
  const read = jar.read(header);
  const candidates = jar.refreshCandidates(header);
  const verified = await jar.verifiedCandidates(header, macKey);
  let match: { outcome: string; kind: string | null; usedRefresh: string | null } | null = null;
  let sessionReads = 0;
  let userReads = 0;
  if (verified.sessionId !== null) {
    const session = sessions.get(verified.sessionId);
    const adapter = session?.adapter ?? createMemoryAdapter();
    const realHash = session === undefined ? null : await nonceHash(session.refresh.split(".")[2] as string);
    const result = await adapter.transact((tx) => {
      // Count the matcher's reads without changing what it reads.
      const counted = new Proxy(tx, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);
          if (property === "query" || property === "get") {
            return (table: string, ...rest: unknown[]) => {
              if (table === "sessions") sessionReads++;
              else if (table === "users") userReads++;
              return (value as (...a: unknown[]) => unknown).call(target, table, ...rest);
            };
          }
          return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      return matchRefresh(counted, verified.sessionId as string, verified.candidates);
    });
    let usedRefresh: string | null = null;
    if (result.outcome === "match") {
      usedRefresh =
        result.candidate.nonceHash === realHash ? REAL_REFRESH : `other: generation ${result.candidate.generation}, nonce hash ${result.candidate.nonceHash}`;
    }
    match = { outcome: result.outcome, kind: result.outcome === "match" ? result.kind : null, usedRefresh };
  }
  return {
    path: request.url ?? "",
    host: request.headers.host ?? "",
    cookieHeaderLines: raw.lines,
    cookieHeaderBase64: raw.latin1 === null ? null : Buffer.from(redact(raw.latin1), "latin1").toString("base64"),
    reader: {
      session: read.session === null ? null : redact(read.session),
      uat: read.uat,
      refresh: read.refresh.map(redact),
      candidatesForUat: candidates.candidates.length,
      verifiedCandidates: verified.candidates.length,
      sessionId: verified.sessionId,
    },
    match,
    sessionFound: match !== null && match.outcome !== "none",
    sessionReads,
    userReads,
  };
}

const PAGE = "<!doctype html><html><head><meta charset=utf-8><title>cookie probe</title></head><body>cookie probe</body></html>";

function send(response: ServerResponse, status: number, type: string, body: string, setCookies: readonly string[] = []): void {
  // A Set-Cookie value is written as the UTF-8 bytes of its text: Node writes each char of a header value as one byte.
  if (setCookies.length > 0) response.setHeader("set-cookie", setCookies.map((line) => Buffer.from(line, "utf8").toString("latin1")));
  response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  response.end(body);
}

const sendJson = (response: ServerResponse, body: unknown, setCookies: readonly string[] = []): void =>
  send(response, 200, "application/json", JSON.stringify(body), setCookies);

async function handleApp(jar: Jar, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const path = new URL(request.url ?? "/", "http://probe.invalid").pathname;
  if (request.method !== "GET") return send(response, 405, "text/plain", "GET only");
  if (path === "/") return send(response, 200, "text/html; charset=utf-8", PAGE);
  if (path === `${BASE_PATH}/signin`) {
    const { headers, body } = await signIn(jar);
    return sendJson(response, body, headers);
  }
  if (path === `${BASE_PATH}/signout`) return sendJson(response, { signedOut: true }, jar.signedOut());
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return sendJson(response, await probe(jar, request));
  send(response, 404, "text/plain", "not found");
}

// The sibling host plants what the test hands it: ?c= is base64url JSON, a list of Set-Cookie lines.
function handleSibling(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "http://probe.invalid");
  if (request.method !== "GET") return send(response, 405, "text/plain", "GET only");
  if (url.pathname === "/") return send(response, 200, "text/html; charset=utf-8", PAGE);
  if (url.pathname === "/plant") {
    let lines: unknown;
    try {
      lines = JSON.parse(Buffer.from(url.searchParams.get("c") ?? "", "base64url").toString("utf8"));
    } catch {
      lines = null;
    }
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === "string")) {
      return send(response, 400, "text/plain", "c must be base64url JSON: a list of Set-Cookie lines");
    }
    return send(response, 200, "text/html; charset=utf-8", PAGE, lines as string[]);
  }
  send(response, 404, "text/plain", "not found");
}

function guard(handler: (request: IncomingMessage, response: ServerResponse) => void | Promise<void>) {
  return (request: IncomingMessage, response: ServerResponse): void => {
    Promise.resolve(handler(request, response)).catch((error: unknown) => {
      process.stderr.write(`probe-server: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      if (!response.headersSent) send(response, 500, "text/plain", "probe server error");
      else response.destroy();
    });
  };
}

const sockets = new Set<Socket>();
const track = (socket: Socket): void => {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
};

let devJar: Jar | undefined;
const httpServer = createServer(
  guard((request, response) => {
    if (devJar === undefined) return send(response, 503, "text/plain", "starting");
    return handleApp(devJar, request, response);
  }),
);
httpServer.on("connection", track);

const listen = (server: ReturnType<typeof createServer>): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") reject(new Error("probe-server: no port"));
      else resolve(address.port);
    });
  });

const httpPort = await listen(httpServer);
const devOrigin = `http://127.0.0.1:${httpPort}`;
devJar = createCookies(validateConfig({ publicUrl: `${devOrigin}${BASE_PATH}`, cookies: { prefix: PREFIX, devMode: true }, providers: [] }));

let httpsServer: ReturnType<typeof createHttpsServer> | null = null;
let httpsPort: number | null = null;
if (args.cert !== undefined && args.key !== undefined) {
  const prodJar = createCookies(validateConfig({ publicUrl: `https://${APP_HOST}${BASE_PATH}`, cookies: { prefix: PREFIX }, providers: [] }));
  httpsServer = createHttpsServer(
    { cert: readFileSync(args.cert), key: readFileSync(args.key) },
    guard((request, response) => {
      const host = (request.headers.host ?? "").toLowerCase();
      if (host === APP_HOST) return handleApp(prodJar, request, response);
      if (host === SIBLING_HOST) return handleSibling(request, response);
      send(response, 421, "text/plain", "unknown host");
    }),
  );
  httpsServer.on("connection", track);
  httpsServer.on("secureConnection", track);
  httpsServer.on("tlsClientError", (error) => process.stderr.write(`probe-server: TLS client error: ${error.message}\n`));
  httpsPort = await listen(httpsServer as unknown as ReturnType<typeof createServer>);
}

let stopping = false;
function shutdown(): void {
  if (stopping) return;
  stopping = true;
  for (const socket of sockets) socket.destroy();
  let open = httpsServer === null ? 1 : 2;
  const done = (): void => {
    open -= 1;
    if (open === 0) process.exit(0);
  };
  httpServer.close(done);
  httpsServer?.close(done);
}

process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.stdin.resume();
process.stdout.write(`${JSON.stringify({ ready: true, http: devOrigin, httpsPort })}\n`);

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 REQ-0083 TST-0051 TST-0066
// The upstream for the proxy tests (TST-0051, TST-0066): a node:http server on a loopback port, started inside the
// test process. It records every request it receives (method, request target, raw headers, body length and digest)
// and answers by path, so a test can see exactly what the proxy forwarded and what it does with each kind of answer.
// Also a front server that serves a proxy over real HTTP, so a response is read the way a browser's fetch reads it.

import { createHash } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";

/** One request as the echo server received it. */
export interface Received {
  readonly method: string;
  /** The request target exactly as sent: path and query. */
  readonly url: string;
  /** Header name (lower case) and value pairs, in the order received, repeated names kept apart. */
  readonly rawHeaders: readonly (readonly [string, string])[];
  readonly bodyLength: number;
  readonly bodySha256: string;
}

export interface EchoServer {
  readonly origin: string;
  readonly received: Received[];
  /** Values of one header name as received, in order. */
  values(index: number, name: string): string[];
  /** Resolves when the echo server has received the first byte of a request body (the streaming check). */
  firstBodyByte(): Promise<void>;
  /** Lets a held response (/auth/stream-down) finish. */
  releaseDownstream(): void;
  close(): Promise<void>;
}

/** The JSON body the gzip and plain answers carry. */
export const JSON_BODY = JSON.stringify({ ok: true, note: "a body long enough to compress".repeat(8) });

/** What /auth/cookies sets: three evo cookies with attributes, and values the proxy must not relay. */
export const EVO_SET_COOKIES = [
  "__Host-evo_session=access.token.value; Max-Age=300; Path=/; Secure; HttpOnly; SameSite=Lax",
  "__Secure-evo_refresh=sid.1.nonce.mac; Max-Age=2592000; Path=/auth; Secure; HttpOnly; SameSite=Lax",
  "__Host-evo_uat=1700000000.AAAAAAAAAAAAAAAAAAAAAA; Max-Age=2592000; Path=/; Secure; SameSite=Lax",
] as const;
/**
 * What /auth/sign-in-cookies sets: the email challenge's cookie, the form_post callback's and the pending sign-in's
 * (the one a second step reads back), as core writes them.
 */
export const SIGN_IN_SET_COOKIES = [
  "__Host-evo_email=600.sealed-challenge; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax",
  "__Host-evo_formuser=1700000060.sealed-user; Max-Age=60; Path=/; Secure; HttpOnly; SameSite=Lax",
  "__Host-evo_signin=600.sealed-pending; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax",
] as const;
export const OTHER_SET_COOKIES = [
  "app_theme=dark; Path=/",
  "evo_session=devmode-name; Path=/",
  "__Host-evo_session2=lookalike; Path=/; Secure",
  "__host-evo_session=wrong-case; Path=/; Secure",
  "x__Host-evo_uat=prefixed; Path=/",
  "__Host-evo_oauth",
] as const;

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

function pairs(raw: readonly string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) out.push([raw[i]!.toLowerCase(), raw[i + 1]!]);
  return out;
}

/** Starts the echo server. Paths below /auth/ choose the answer; anything else echoes the request as JSON. */
export async function startEchoServer(): Promise<EchoServer> {
  const received: Received[] = [];
  let firstByte: () => void = () => undefined;
  const firstBytePromise = new Promise<void>((resolve) => {
    firstByte = resolve;
  });
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const hash = createHash("sha256");
    let length = 0;
    req.on("data", (chunk: Buffer) => {
      if (length === 0) firstByte();
      length += chunk.length;
      hash.update(chunk);
    });
    req.on("end", () => {
      const record: Received = {
        method: req.method ?? "",
        url: req.url ?? "",
        rawHeaders: pairs(req.rawHeaders),
        bodyLength: length,
        bodySha256: hash.digest("hex"),
      };
      received.push(record);
      void answer(req, res, record);
    });
  });

  async function answer(req: IncomingMessage, res: ServerResponse, record: Received): Promise<void> {
    const path = (req.url ?? "").split("?")[0];
    switch (path) {
      case "/auth/cookies":
        res.setHeader("Set-Cookie", [EVO_SET_COOKIES[0], OTHER_SET_COOKIES[0], EVO_SET_COOKIES[1], ...OTHER_SET_COOKIES.slice(1), EVO_SET_COOKIES[2]]);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON_BODY);
        return;
      case "/auth/sign-in-cookies":
        res.setHeader("Set-Cookie", [...SIGN_IN_SET_COOKIES, OTHER_SET_COOKIES[0]]);
        res.writeHead(303, { Location: "/auth/apple/callback?code=c&state=s" });
        res.end();
        return;
      case "/auth/redirect302":
        res.writeHead(302, { Location: "https://provider.example/authorize?client_id=abc&state=x%2Fy&redirect_uri=https%3A%2F%2Fapp.example.com%2Fauth%2Fcallback" });
        res.end();
        return;
      case "/auth/redirect307":
        res.writeHead(307, { Location: "/auth/elsewhere?keep=1&n=%E2%9C%93" });
        res.end("moved");
        return;
      case "/auth/gzip": {
        const body = gzipSync(Buffer.from(JSON_BODY));
        res.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "gzip", "Content-Length": String(body.length) });
        res.end(req.method === "HEAD" ? undefined : body);
        return;
      }
      case "/auth/unknown-coding":
        res.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "x-custom", "Content-Length": String(Buffer.byteLength(JSON_BODY)) });
        res.end(JSON_BODY);
        return;
      case "/auth/plain":
        res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(JSON_BODY)) });
        res.end(req.method === "HEAD" ? undefined : JSON_BODY);
        return;
      case "/auth/hop":
        res.writeHead(200, {
          "Content-Type": "text/plain",
          Connection: "keep-alive, X-Connection-Named",
          "Keep-Alive": "timeout=5",
          "X-Connection-Named": "dropped",
          "Proxy-Authenticate": "Basic",
          "Cache-Control": "no-store",
          "X-Kept": "kept",
        });
        res.end("hop");
        return;
      case "/auth/no-content":
        res.writeHead(204, { "X-Kept": "kept" });
        res.end();
        return;
      case "/auth/stream-down":
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.write("first-");
        await released;
        res.end("last");
        return;
      case "/auth/reset":
        req.socket.destroy();
        return;
      default:
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(record));
    }
  }

  const origin = await listen(server);
  return {
    origin,
    received,
    values: (index, name) => (received[index]?.rawHeaders ?? []).filter(([n]) => n === name).map(([, v]) => v),
    firstBodyByte: () => firstBytePromise,
    releaseDownstream: () => release(),
    close: () => closeServer(server),
  };
}

/** A loopback origin nothing listens on: a port taken and released. */
export async function closedOrigin(): Promise<string> {
  const server = createServer();
  const origin = await listen(server);
  await closeServer(server);
  return origin;
}

/**
 * Serves a Fetch handler over HTTP on a loopback port, as a host adapter would: each Node request becomes a Request
 * (body streamed), and the Response is written back with every Set-Cookie value on its own line.
 */
export async function serveOverHttp(handler: (request: Request) => Promise<Response>): Promise<{ origin: string; close(): Promise<void> }> {
  let origin = "";
  const server = createServer((req, res) => {
    void (async () => {
      const headers = new Headers();
      for (const [name, value] of pairs(req.rawHeaders)) headers.append(name, value);
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const request = new Request(`${origin}${req.url ?? "/"}`, {
        method: req.method ?? "GET",
        headers,
        ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
      } as RequestInit);
      const response = await handler(request);
      for (const [name, value] of response.headers) if (name !== "set-cookie") res.setHeader(name, value);
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) res.setHeader("Set-Cookie", cookies);
      res.writeHead(response.status);
      if (response.body === null) res.end();
      else Readable.fromWeb(response.body as import("node:stream/web").ReadableStream<Uint8Array>).pipe(res);
    })();
  });
  origin = await listen(server);
  return { origin, close: () => closeServer(server) };
}

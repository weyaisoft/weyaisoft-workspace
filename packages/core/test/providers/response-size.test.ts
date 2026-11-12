// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 ARC-0040 ARC-0041 TST-0083
// The 1 MiB cap on every provider response (the shared request rule of ARC-0040, the JWKS of ARC-0041 included): a
// Content-Length over the cap is refused without reading the body, and a body that passes the cap while it is read is
// cancelled and refused, so the read stops; a body of exactly the cap is read. Shown on the shared module and through
// github(), oauth2() and oidc(), each against a loopback server made here that serves an oversized answer.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { oauth2 } from "../../src/providers/oauth2.js";
import { oidc } from "../../src/providers/oidc.js";
import { MAX_RESPONSE_BYTES, requestJsonObject } from "../../src/providers/request.js";
import { githubForTesting } from "../../src/testing/index.js";

const CHUNK = 64 * 1024;
/** The most a streaming answer writes: far past the cap, so a client that read it all would see it finish. */
const STREAM_LIMIT = 64 * 1024 * 1024;

interface Streamed {
  /** Bytes the server handed to the socket before the answer ended or the client went away. */
  written: number;
  /** Whether the server wrote the whole answer. */
  finished: boolean;
  /** Resolves when the answer has ended either way. */
  readonly ended: Promise<void>;
}

interface SizeServer {
  readonly base: string;
  /** What each streamed answer did, oldest first. */
  readonly streams: Streamed[];
  close(): Promise<void>;
}

/** A JSON object whose text is exactly `bytes` long. */
function jsonOfLength(bytes: number): string {
  const frame = '{"pad":""}';
  return `{"pad":"${"a".repeat(bytes - frame.length)}"}`;
}

/** Streams a JSON-looking body with no Content-Length, chunk by chunk, until STREAM_LIMIT or until the client goes. */
function stream(response: ServerResponse, record: Streamed[]): void {
  let done: () => void = () => undefined;
  const entry: Streamed = { written: 0, finished: false, ended: new Promise<void>((resolve) => (done = resolve)) };
  record.push(entry);
  response.writeHead(200, { "content-type": "application/json" });
  response.on("close", () => done());
  const chunk = Buffer.alloc(CHUNK, 0x61);
  response.write('{"pad":"');
  const pump = (): void => {
    while (!response.destroyed && entry.written < STREAM_LIMIT) {
      entry.written += CHUNK;
      if (!response.write(chunk)) {
        response.once("drain", pump);
        return;
      }
    }
    if (!response.destroyed) {
      response.end('"}', () => {
        entry.finished = true;
        done();
      });
    }
  };
  pump();
}

async function sizeServer(route: (request: IncomingMessage, response: ServerResponse, streams: Streamed[]) => void): Promise<SizeServer> {
  const streams: Streamed[] = [];
  const server: Server = createServer((request, response) => {
    request.resume();
    route(request, response, streams);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    streams,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

let open: SizeServer | undefined;
afterEach(async () => {
  await open?.close();
  open = undefined;
});

/** The stream stopped short: the server saw the client go long before it could write the whole answer. */
async function expectReadStopped(served: SizeServer): Promise<void> {
  expect(served.streams).toHaveLength(1);
  const [entry] = served.streams as [Streamed];
  await entry.ended;
  expect(entry.finished).toBe(false);
  expect(entry.written).toBeLessThan(STREAM_LIMIT / 4);
}

describe("the shared request rule reads at most 1 MiB", () => {
  it("refuses a Content-Length over the cap", async () => {
    const body = jsonOfLength(MAX_RESPONSE_BYTES + 1);
    open = await sizeServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) });
      response.end(body);
    });
    expect(await requestJsonObject(`${open.base}/big`, { method: "GET" })).toBeUndefined();
  });

  it("cancels and refuses a body that passes the cap while it is read, so the read stops", async () => {
    open = await sizeServer((_request, response, streams) => stream(response, streams));
    expect(await requestJsonObject(`${open.base}/stream`, { method: "GET" })).toBeUndefined();
    await expectReadStopped(open);
  });

  it("reads a body of exactly the cap, with or without a Content-Length", async () => {
    const body = jsonOfLength(MAX_RESPONSE_BYTES);
    expect(Buffer.byteLength(body)).toBe(MAX_RESPONSE_BYTES);
    open = await sizeServer((request, response) => {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (request.url === "/declared") headers["content-length"] = String(MAX_RESPONSE_BYTES);
      response.writeHead(200, headers);
      response.end(body);
    });
    for (const path of ["/declared", "/chunked"]) {
      const read = await requestJsonObject(`${open.base}${path}`, { method: "GET" });
      expect((read?.["pad"] as string | undefined)?.length, path).toBe(MAX_RESPONSE_BYTES - 10);
    }
  });
});

describe("every provider request is held to the cap", () => {
  const credentials = { clientId: "client", clientSecret: "not-a-real-secret" };
  const context = { clientId: "client", nonce: "n".repeat(43), nowSeconds: 1_790_000_000, clockSkewSeconds: 5, reauthenticatedAfter: null };

  it("github()'s token request", async () => {
    open = await sizeServer((_request, response, streams) => stream(response, streams));
    const provider = githubForTesting({ loginBase: open.base, apiBase: open.base });
    const result = await provider.exchangeCode({ code: "c", codeVerifier: "v".repeat(43), redirectUri: "http://127.0.0.1:9/cb", credentials });
    expect(result).toMatchObject({ ok: false, error: { code: "oauth_failed" } });
    await expectReadStopped(open);
  });

  it("oauth2()'s user-info request", async () => {
    open = await sizeServer((_request, response, streams) => stream(response, streams));
    const provider = oauth2({
      id: "acme",
      label: "Acme",
      authorizationEndpoint: `${open.base}/authorize`,
      tokenEndpoint: `${open.base}/token`,
      userinfoEndpoint: `${open.base}/userinfo`,
      profile: { providerUserId: "id" },
    });
    expect(await provider.fetchProfile({ accessToken: "t" }, context)).toMatchObject({ ok: false, error: { code: "oauth_failed" } });
    await expectReadStopped(open);
  });

  it("oidc()'s JWKS request", async () => {
    open = await sizeServer((_request, response, streams) => stream(response, streams));
    const provider = oidc({
      id: "acme",
      label: "Acme ID",
      issuer: open.base,
      authorizationEndpoint: `${open.base}/authorize`,
      tokenEndpoint: `${open.base}/token`,
      jwksUri: `${open.base}/jwks`,
    });
    // A well-formed RS256 token, so the check gets as far as the JWKS; its signature is never reached.
    const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");
    const idToken = `${part({ alg: "RS256", kid: "k" })}.${part({ sub: "s" })}.${Buffer.from("sig").toString("base64url")}`;
    expect(await provider.fetchProfile({ accessToken: "t", idToken }, context)).toMatchObject({ ok: false, error: { code: "oauth_failed" } });
    await expectReadStopped(open);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0059 TST-0060
// TST-0060, the answers the fake GitHub cannot be told to give: a loopback stand-in server replies with each wrong
// shape (not 200, not JSON, not an object, an error member, a missing field, a wrong token type, a bad id), a
// redirect, and silence. The provider returns oauth_failed for every one and never throws. The same server records
// the exact request each call makes.

import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { githubForTesting } from "../../src/testing/index.js";
import type { ExchangeCodeInput, OAuth2Provider } from "../../src/providers/types.js";

const REDIRECT_URI = "https://app.example.com/auth/github/callback";

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server;
let base: string;
let seen: Seen[];
let handler: Handler;
let sockets: Set<Socket>;
let provider: OAuth2Provider;

beforeEach(async () => {
  seen = [];
  sockets = new Set();
  handler = (_request, response) => response.writeHead(200).end("{}");
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ method: request.method ?? "", path: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      handler(request, response);
    });
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  base = `http://127.0.0.1:${address.port}`;
  provider = githubForTesting({ loginBase: base, apiBase: base });
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const json = (status: number, body: string, type = "application/json"): Handler => (_request, response) => {
  response.writeHead(status, { "content-type": type }).end(body);
};

const goodToken = '{"access_token":"tok-1","token_type":"bearer","scope":""}';
const exchangeInput = (): ExchangeCodeInput => ({
  code: "code-1",
  codeVerifier: "verifier-1",
  redirectUri: REDIRECT_URI,
  credentials: { clientId: "client-1", clientSecret: "secret-1" },
});
const exchange = (): ReturnType<OAuth2Provider["exchangeCode"]> => provider.exchangeCode(exchangeInput());
const profile = (): ReturnType<OAuth2Provider["fetchProfile"]> => provider.fetchProfile({ accessToken: "tok-1" });

async function expectRefused(result: Awaited<ReturnType<typeof exchange>> | Awaited<ReturnType<typeof profile>>): Promise<void> {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error.code).toBe("oauth_failed");
    expect(result.error.message).toBe("oauth_failed");
    for (const value of ["code-1", "verifier-1", "secret-1", "tok-1", "client-1"]) expect(result.error.stack ?? "").not.toContain(value);
  }
}

describe("the requests as sent", () => {
  it("exchangeCode sends one POST to /login/oauth/access_token with the form fields and headers", async () => {
    handler = json(200, goodToken);
    const result = await exchange();
    expect(result).toEqual({ ok: true, tokens: { accessToken: "tok-1" } });
    expect(seen).toHaveLength(1);
    const [request] = seen as [Seen];
    expect(request.method).toBe("POST");
    expect(request.path).toBe("/login/oauth/access_token");
    expect(request.headers["accept"]).toBe("application/json");
    expect(request.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(request.headers["user-agent"]).toBe("evo-auth");
    expect(request.headers["authorization"]).toBeUndefined();
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      client_id: "client-1",
      client_secret: "secret-1",
      code: "code-1",
      redirect_uri: REDIRECT_URI,
      code_verifier: "verifier-1",
    });
  });

  it("fetchProfile sends one GET to /user with the bearer token, the GitHub media type and a User-Agent, and no body", async () => {
    handler = json(200, '{"id":7,"login":"grace","name":"Grace Hopper","avatar_url":"https://a.example.com/7"}');
    const result = await profile();
    expect(result).toEqual({
      ok: true,
      profile: { providerUserId: "7", login: "grace", name: "Grace Hopper", avatarUrl: "https://a.example.com/7" },
    });
    expect(seen).toHaveLength(1);
    const [request] = seen as [Seen];
    expect(request.method).toBe("GET");
    expect(request.path).toBe("/user");
    expect(request.headers["authorization"]).toBe("Bearer tok-1");
    expect(request.headers["accept"]).toBe("application/vnd.github+json");
    expect(request.headers["user-agent"]).toBe("evo-auth");
    expect(request.body).toBe("");
  });
});

describe("a token answer that is not a success", () => {
  const cases: readonly [string, Handler][] = [
    ["HTTP 201 with a good body", json(201, goodToken)],
    ["HTTP 400 with a good body", json(400, goodToken)],
    ["HTTP 500", json(500, "oops", "text/plain")],
    ["a body that is not JSON", json(200, "access_token=a&token_type=bearer", "application/x-www-form-urlencoded")],
    ["an empty body", json(200, "")],
    ["a JSON array", json(200, "[]")],
    ["JSON null", json(200, "null")],
    ["a JSON string", json(200, '"tok"')],
    ["an error member", json(200, '{"error":"bad_verification_code","error_description":"nope"}')],
    ["an error member next to a good token", json(200, '{"error":"x","access_token":"tok-1","token_type":"bearer"}')],
    ["a null error member next to a good token", json(200, '{"error":null,"access_token":"tok-1","token_type":"bearer"}')],
    ["no access_token", json(200, '{"token_type":"bearer"}')],
    ["an empty access_token", json(200, '{"access_token":"","token_type":"bearer"}')],
    ["an access_token that is not text", json(200, '{"access_token":12,"token_type":"bearer"}')],
    ["no token_type", json(200, '{"access_token":"tok-1"}')],
    ["a token_type that is not bearer", json(200, '{"access_token":"tok-1","token_type":"mac"}')],
    ["a token_type that is not text", json(200, '{"access_token":"tok-1","token_type":1}')],
  ];

  it.each(cases)("is oauth_failed for %s", async (_name, answer) => {
    handler = answer;
    await expectRefused(await exchange());
  });

  it.each(["bearer", "Bearer", "BEARER"])("accepts a token_type of %s", async (tokenType) => {
    handler = json(200, JSON.stringify({ access_token: "tok-1", token_type: tokenType }));
    expect(await exchange()).toEqual({ ok: true, tokens: { accessToken: "tok-1" } });
  });
});

describe("a profile answer that is not a success", () => {
  const cases: readonly [string, Handler][] = [
    ["HTTP 201 with a good body", json(201, '{"id":7}')],
    ["HTTP 401", json(401, '{"message":"Bad credentials"}')],
    ["HTTP 403", json(403, '{"message":"rate limit"}')],
    ["a body that is not JSON", json(200, "<html></html>", "text/html")],
    ["a JSON array", json(200, "[7]")],
    ["JSON null", json(200, "null")],
    ["an id that is text", json(200, '{"id":"7"}')],
    ["an id of 0", json(200, '{"id":0}')],
    ["a negative id", json(200, '{"id":-7}')],
    ["a fractional id", json(200, '{"id":7.5}')],
    ["an id beyond the safe integers", json(200, '{"id":9007199254740993}')],
    ["a null id", json(200, '{"id":null}')],
    ["no id", json(200, '{"login":"grace"}')],
  ];

  it.each(cases)("is oauth_failed for %s", async (_name, answer) => {
    handler = answer;
    await expectRefused(await profile());
  });

  it("keeps only non-empty text members, and puts the id first as decimal text", async () => {
    handler = json(200, '{"id":9007199254740991,"login":"","name":null,"avatar_url":12,"email":"x@example.com","extra":true}');
    expect(await profile()).toEqual({ ok: true, profile: { providerUserId: "9007199254740991" } });
  });
});

describe("a redirect", () => {
  const redirecting: Handler = (_request, response) => {
    response.writeHead(302, { location: `${base}/elsewhere` }).end();
  };

  it("from the token endpoint is not followed, so the secret goes to no other address", async () => {
    handler = redirecting;
    await expectRefused(await exchange());
    expect(seen.map((request) => request.path)).toEqual(["/login/oauth/access_token"]);
  });

  it("from the user endpoint is not followed, so the token goes to no other address", async () => {
    handler = redirecting;
    await expectRefused(await profile());
    expect(seen.map((request) => request.path)).toEqual(["/user"]);
  });

  it("from a redirect with a good body behind it is still a failure", async () => {
    handler = (request, response) => {
      if (request.url === "/elsewhere") json(200, goodToken)(request, response);
      else redirecting(request, response);
    };
    await expectRefused(await exchange());
  });
});

describe("a provider that never answers", () => {
  it("is cut off by one 10-second timeout signal per request, and returns oauth_failed", async () => {
    handler = () => undefined;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
    await expectRefused(await exchange());
    await expectRefused(await profile());
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
  });

  it("returns oauth_failed when the signal fires while the body is still arriving", async () => {
    handler = (_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"id":7,');
    };
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => real(100));
    await expectRefused(await profile());
  });

  it("returns oauth_failed when the connection is closed with no answer", async () => {
    handler = (request) => request.socket.destroy();
    await expectRefused(await exchange());
    await expectRefused(await profile());
  });
});

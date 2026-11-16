// SPDX-License-Identifier: MIT
// TST-0232, the example's part: the client address the auth side sees on the custom server. The custom server is
// started on 127.0.0.1 with a fake Next.js in production mode and in development mode; a forged X-Forwarded-For (one
// address, and a list of two) is replaced by the socket's address before the handler runs. Then a request goes through
// the example's route handlers (createEvoAuth with the example's config and clientAddress) to a fake auth side on the
// loopback address, which is given the socket's address and never the forged one. The forged addresses are from the
// documentation ranges; the secrets are made here and are obviously fake.

import { randomBytes } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { createEvoAuth } from "@evo-auth/nextjs";
import { afterEach, describe, expect, it } from "vitest";

import { clientAddress } from "../lib/client-address.js";
import { startAppServer, withSocketAddress } from "../server/app-server.mjs";
import { authConfig } from "../shared/auth-config.js";

const FORGED = ["203.0.113.9", "203.0.113.9, 198.51.100.7"];

const started: Server[] = [];

afterEach(async () => {
  for (const server of started.splice(0)) await new Promise((resolve) => server.close(() => resolve(undefined)));
});

const portOf = (server: Server): number => (server.address() as AddressInfo).port;

/** Starts a Node server on 127.0.0.1 with a free port. */
async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  started.push(server);
  return server;
}

/** A fake next(): its request handler answers with the x-forwarded-for it was given and the options it was made with. */
function fakeNext(options: Record<string, unknown>[]) {
  return (made: Record<string, unknown>) => {
    options.push(made);
    return {
      prepare: async () => undefined,
      getRequestHandler: () => (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ forwardedFor: req.headers["x-forwarded-for"] ?? null }));
      },
    };
  };
}

describe("the example's clientAddress", () => {
  it("returns the whole x-forwarded-for header, with no split, and nothing when it is missing", () => {
    const at = (headers: Record<string, string>): Request => new Request("http://localhost:3010/auth/token", { headers });
    expect(clientAddress(at({ "x-forwarded-for": "127.0.0.1" }))).toBe("127.0.0.1");
    expect(clientAddress(at({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }))).toBe("203.0.113.9, 198.51.100.7");
    expect(clientAddress(at({}))).toBe("");
  });
});

describe("the custom server", () => {
  for (const dev of [false, true]) {
    it(`replaces a forged x-forwarded-for with the socket's address before Next.js sees it (${dev ? "development" : "production"})`, async () => {
      const options: Record<string, unknown>[] = [];
      const server = await startAppServer({ next: fakeNext(options), dev, port: 0 });
      started.push(server);
      expect(options).toEqual([{ dev, hostname: "localhost", port: 0 }]);
      for (const forged of [...FORGED, null]) {
        const response = await fetch(`http://127.0.0.1:${portOf(server)}/protected`, { headers: forged === null ? {} : { "x-forwarded-for": forged } });
        expect(await response.json()).toEqual({ forwardedFor: "127.0.0.1" });
      }
    });
  }
});

describe("a request through the example's route handlers", () => {
  it("gives the auth side the socket's address, never a forged one", async () => {
    const seen: (string | null)[] = [];
    const authSide = await listen((req, res) => {
      const value = req.headers["x-evo-client-ip"];
      seen.push(typeof value === "string" ? value : null);
      res.statusCode = 401;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "invalid_refresh" }));
    });
    const proxySecret = randomBytes(32).toString("base64url");
    const evo = createEvoAuth(authConfig, {
      target: `http://127.0.0.1:${portOf(authSide)}`,
      clientAddress,
      secrets: { proxy: (await import("@evo-auth/core")).fromEnv({ EVO_AUTH_PROXY_SECRET: proxySecret }, "proxy") },
    });
    // The custom server in front of the route handlers, as Next.js would call them.
    const app = await listen(
      withSocketAddress(async (req: IncomingMessage, res: ServerResponse) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
        const answer = await evo.routeHandlers.POST(new Request(`http://localhost:3010${req.url ?? "/"}`, { method: req.method, headers }));
        res.statusCode = answer.status;
        res.end(Buffer.from(await answer.arrayBuffer()));
      }),
    );
    for (const forged of FORGED) {
      const response = await fetch(`http://127.0.0.1:${portOf(app)}/auth/token`, {
        method: "POST",
        headers: { "x-forwarded-for": forged, origin: "http://localhost:3010", "sec-fetch-site": "same-origin" },
      });
      expect(response.status).toBe(401);
    }
    expect(seen).toEqual(["127.0.0.1", "127.0.0.1"]);
  });
});

// SPDX-License-Identifier: MIT
// TST-0243: the client address the auth side sees through the example's server (REQ-0229, ARC-0160). getLoadContext
// puts the socket's address in the context and never a forwarding header. Then server/app.ts is started on 127.0.0.1 in
// production mode, in this process, and again in a child Node started with --conditions=development as `pnpm dev`
// starts server.ts; each serves a React Router build whose auth route is the package's authLoader and authAction,
// relaying to a fake auth side on the loopback address. A forged X-Forwarded-For (one address, and a list of two) never
// reaches the auth side: it is given the socket's address, which also shows that the clientAddressContext the server
// sets is the key the package reads, under both copies of react-router. The forged addresses are from the documentation
// ranges; the proxy secret is made in the build and is obviously fake.

import { execFile } from "node:child_process";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { clientAddressContext } from "@evo-auth/react-router";
import type { Request } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp, getLoadContext } from "../server/app.ts";
import { addressBuild } from "./support/address-build.ts";

const FORGED = ["203.0.113.9", "203.0.113.9, 198.51.100.7"];
const EXAMPLE = fileURLToPath(new URL("..", import.meta.url));

/** What the fake auth side was given for each relayed request: its path and the client address header. */
const seen: { path: string; address: string | null }[] = [];
let side: Server;
let target: string;

const portOf = (server: Server): number => (server.address() as AddressInfo).port;

beforeAll(async () => {
  side = createServer((req: IncomingMessage, res: ServerResponse) => {
    const value = req.headers["x-evo-client-ip"];
    seen.push({ path: req.url ?? "", address: typeof value === "string" ? value : null });
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "invalid_refresh" }));
  });
  await new Promise((resolve) => side.listen(0, "127.0.0.1", () => resolve(undefined)));
  target = `http://127.0.0.1:${portOf(side)}`;
});

afterAll(async () => {
  await new Promise((resolve) => side.close(() => resolve(undefined)));
});

beforeEach(() => {
  seen.length = 0;
});

describe("getLoadContext", () => {
  it("puts the socket's address under clientAddressContext, whatever X-Forwarded-For says", () => {
    for (const forged of [...FORGED, undefined]) {
      const req = { socket: { remoteAddress: "127.0.0.1" } as Socket, headers: forged === undefined ? {} : { "x-forwarded-for": forged }, ip: "203.0.113.9" };
      expect(getLoadContext(req as unknown as Request).get(clientAddressContext)).toBe("127.0.0.1");
    }
  });

  it("puts an empty address, which the auth route refuses, when the socket has none", () => {
    const req = { socket: {} as Socket, headers: { "x-forwarded-for": "203.0.113.9" } };
    expect(getLoadContext(req as unknown as Request).get(clientAddressContext)).toBe("");
  });
});

describe("the example's server, in production mode", () => {
  it("gives the auth side the socket's address, never a forged one, and trusts no proxy", async () => {
    const app = await createApp({ dev: false, build: addressBuild(target) });
    expect(app.get("trust proxy")).toBe(false);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      for (const forged of FORGED) {
        const response = await fetch(`http://127.0.0.1:${portOf(server)}/auth/token`, {
          method: "POST",
          headers: { "x-forwarded-for": forged, origin: "http://localhost:3010", "sec-fetch-site": "same-origin" },
        });
        await response.arrayBuffer();
        expect(response.status, `forged ${forged}`).toBe(401);
      }
    } finally {
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
    expect(seen).toEqual(FORGED.map(() => ({ path: expect.stringMatching(/\/token$/), address: "127.0.0.1" })));
  });
});

describe("the example's server, in development mode", () => {
  it("under --conditions=development loads React Router's development copy and gives the auth side the socket's address", async () => {
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        // The resolve hook lets Node load the shared config's .js imports as the .ts files beside them.
        ["--conditions=development", "--import", "./server/resolve-ts.mjs", "test/support/address-child.ts", target, JSON.stringify(FORGED)],
        { cwd: EXAMPLE, windowsHide: true, timeout: 60_000, env: { ...process.env, NODE_ENV: "development" } },
        (error, stdout, stderr) => (error === null ? resolve(stdout) : reject(new Error(`${error.message}\n${stderr}`))),
      );
    });
    const result = JSON.parse(output.trim().split("\n").at(-1) ?? "{}") as { statuses: number[]; reactRouter: string };
    expect(result.reactRouter).toContain("/development/");
    expect(result.statuses).toEqual([401, 401]);
    expect(seen).toEqual(FORGED.map(() => ({ path: expect.stringMatching(/\/token$/), address: "127.0.0.1" })));
  }, 90_000);
});

// @vitest-environment node
// SPDX-License-Identifier: MIT
// TST-0232, the package's part: the route handlers give the auth side exactly the address clientAddress returns, and
// nothing a client sent besides. A fake auth side listens on 127.0.0.1 and records the X-Evo-Client-IP each relayed
// request carries. With the custom server's recipe (the whole x-forwarded-for header, which that server has overwritten
// with the socket's address) the auth side sees that one address; a forged list is not one IP literal, so core's proxy
// refuses it before relaying; a forged X-Evo-Client-IP from the client never reaches the auth side.

import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { fromEnv } from "@evo-auth/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createEvoAuth } from "../../src/index.js";
import { APP, type World, createWorld } from "../support.js";

let world: World;
let authSide: Server;
const seen: (string | null)[] = [];

beforeAll(async () => {
  world = await createWorld();
  authSide = createServer((req, res) => {
    const value = req.headers["x-evo-client-ip"];
    seen.push(typeof value === "string" ? value : null);
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "invalid_refresh" }));
  });
  await new Promise((resolve) => authSide.listen(0, "127.0.0.1", () => resolve(undefined)));
});

afterAll(async () => {
  await new Promise((resolve) => authSide.close(() => resolve(undefined)));
});

function evo() {
  return createEvoAuth(world.config, {
    target: `http://127.0.0.1:${(authSide.address() as AddressInfo).port}`,
    clientAddress: (request) => request.headers.get("x-forwarded-for") ?? "",
    secrets: { proxy: fromEnv(world.env, "proxy") },
  });
}

const tokenPost = (headers: Record<string, string>): Request =>
  new Request(`${APP}/auth/token`, { method: "POST", headers: { origin: APP, "sec-fetch-site": "same-origin", ...headers } });

describe("the route handlers and the client address", () => {
  it("relay the address clientAddress returns, and drop an X-Evo-Client-IP the client sent", async () => {
    seen.length = 0;
    const response = await evo().routeHandlers.POST(tokenPost({ "x-forwarded-for": "127.0.0.1", "x-evo-client-ip": "203.0.113.9" }));
    expect(response.status).toBe(401);
    expect(seen).toEqual(["127.0.0.1"]);
  });

  it("refuse a forged list and a missing address with 403 before anything reaches the auth side", async () => {
    seen.length = 0;
    for (const headers of [{ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }, {}]) {
      const response = await evo().routeHandlers.POST(tokenPost(headers));
      expect(response.status).toBe(403);
    }
    expect(seen).toEqual([]);
  });
});

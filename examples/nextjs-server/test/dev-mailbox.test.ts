// SPDX-License-Identifier: MIT
// The development mailbox's reading side answers only a request made on this machine, in development: a loopback Host,
// no Forwarded header, and the x-forwarded-for the custom server sets naming a loopback peer. The addresses are made up,
// under example.test and the documentation ranges.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listMessages, receiveMessage } from "../lib/dev-mailbox.js";

const at = (headers: Record<string, string>): Headers => new Headers(headers);

beforeEach(async () => {
  vi.stubEnv("NODE_ENV", "development");
  const sent = await receiveMessage(
    new Request("http://localhost:3010/dev/mailbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "sign_in", to: "ada@example.test", subject: "Your code", text: "123456", html: "<p>123456</p>", code: "123456" }),
    }),
  );
  expect(sent.status).toBe(204);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the development mailbox's list", () => {
  it("gives the kept messages to a request on this machine, with each loopback Host and peer", () => {
    for (const host of ["localhost", "localhost:3010", "127.0.0.1:3010", "[::1]:3010"]) {
      for (const peer of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
        expect(listMessages(at({ host, "x-forwarded-for": peer }))?.[0]).toMatchObject({ to: "ada@example.test", code: "123456" });
      }
    }
  });

  it("gives nothing to a request through a tunnel: another Host, a Forwarded header or a peer that is not loopback", () => {
    expect(listMessages(at({ host: "quiet-river.example.test", "x-forwarded-for": "127.0.0.1" }))).toBeNull();
    expect(listMessages(at({ host: "localhost:3010", forwarded: "for=203.0.113.9", "x-forwarded-for": "127.0.0.1" }))).toBeNull();
    expect(listMessages(at({ host: "localhost:3010", "x-forwarded-for": "203.0.113.9" }))).toBeNull();
    expect(listMessages(at({ host: "localhost:3010", "x-forwarded-for": "127.0.0.1, 203.0.113.9" }))).toBeNull();
  });

  it("gives nothing and takes nothing outside development", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(listMessages(at({ host: "localhost:3010", "x-forwarded-for": "127.0.0.1" }))).toBeNull();
    const refused = await receiveMessage(new Request("http://localhost:3010/dev/mailbox", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(refused.status).toBe(404);
  });
});

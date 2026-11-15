// SPDX-License-Identifier: MIT
// The development mailbox's reading side answers only a request made on this machine: a loopback Host and no
// forwarding header. A tunnel to the development server makes every request arrive from 127.0.0.1, so without this
// anyone with the tunnel's address could read every code and sign in as anyone. vitest runs in development, so
// import.meta.env.DEV is true here. The addresses are made up, under example.test.

import { describe, expect, it } from "vitest";

import { listMessages, receiveMessage } from "../src/lib/dev-mailbox.server.js";

const at = (headers: Record<string, string>): Request => new Request("http://localhost:3000/_serverFn/mailbox", { headers });

describe("the development mailbox's list", () => {
  it("gives the kept messages to a request on this machine, with each loopback Host, with or without a port", async () => {
    const sent = await receiveMessage(
      new Request("http://localhost:3000/dev/mailbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "sign_in_code", to: "ada@example.test", subject: "Your code", text: "123456", html: "<p>123456</p>", code: "123456" }),
      }),
    );
    expect(sent.status).toBe(204);
    for (const host of ["localhost", "localhost:3000", "127.0.0.1", "127.0.0.1:3000", "[::1]", "[::1]:3000"]) {
      expect(listMessages(at({ host }))?.[0]).toMatchObject({ to: "ada@example.test", code: "123456" });
    }
  });

  it("gives nothing to a request whose Host is not a loopback name, as through a tunnel", () => {
    for (const host of ["quiet-river.trycloudflare.example", "localhost.example.test", "127.0.0.1.example.test", "192.0.2.20:3000", ""]) {
      expect(listMessages(at({ host }))).toBeNull();
    }
    expect(listMessages(new Request("http://localhost:3000/mailbox"))).toBeNull();
  });

  it("gives nothing to a request carrying a Forwarded header, even with a loopback Host", () => {
    expect(listMessages(at({ host: "localhost:3000", forwarded: "for=198.51.100.7;proto=https" }))).toBeNull();
  });

  it("gives nothing to a request carrying an X-Forwarded-For header, even with a loopback Host", () => {
    expect(listMessages(at({ host: "localhost:3000", "x-forwarded-for": "198.51.100.7" }))).toBeNull();
  });
});

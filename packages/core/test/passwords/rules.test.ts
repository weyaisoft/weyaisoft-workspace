// TST-0165: the password rules and the breached-password check against a fake Pwned Passwords range API on 127.0.0.1.
// No request leaves this machine: the fake serves the range answers, and a test that needs the service unreachable
// stops the fake. Passwords here are made up.

import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { ErrorCode } from "../../src/errors/index.js";
import { BREACH_CHECK_UNAVAILABLE, checkPassword } from "../../src/passwords/rules.js";

const BREACHED = "password1234567890";

interface FakeRange {
  readonly url: string;
  readonly seen: { readonly path: string; readonly padding: string | undefined }[];
  stop(): Promise<void>;
}

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** SHA-1 of the text in upper-case hex, as the range API lists it. */
async function sha1(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** A fake range API that lists BREACHED (count 42) among padding rows with a count of 0. */
async function fakeRange(): Promise<FakeRange> {
  const breached = await sha1(BREACHED);
  const seen: { path: string; padding: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    seen.push({ path, padding: request.headers["add-padding"] as string | undefined });
    const prefix = path.slice(path.lastIndexOf("/") + 1);
    const rows = ["0000000000000000000000000000000000A:0", "1111111111111111111111111111111111B:0"];
    if (prefix === breached.slice(0, 5)) rows.push(`${breached.slice(5)}:42`);
    response.writeHead(200, { "Content-Type": "text/plain" });
    response.end(rows.join("\r\n"));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("test: the fake has no port");
  return {
    url: `http://127.0.0.1:${address.port}/range/`,
    seen,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function logger(lines: string[]): (event: string, code?: ErrorCode) => void {
  return (event) => {
    lines.push(event);
  };
}

describe("TST-0165: password rules and the breached-password check", () => {
  it("refuses 14 characters at the default and takes them at minLength 8; refuses 129 code points; counts each emoji once", async () => {
    const options = { logger: logger([]) };
    const off = { minLength: 15, breachCheck: false };
    expect(await checkPassword("a".repeat(14), off, options)).toEqual({ ok: false, reason: "password_too_short" });
    expect(await checkPassword("a".repeat(15), off, options)).toEqual({ ok: true });
    expect(await checkPassword("a".repeat(14), { minLength: 8, breachCheck: false }, options)).toEqual({ ok: true });
    expect(await checkPassword("a".repeat(128), off, options)).toEqual({ ok: true });
    expect(await checkPassword("a".repeat(129), off, options)).toEqual({ ok: false, reason: "password_too_long" });
    // 15 emoji are 30 UTF-16 units but 15 code points.
    expect(await checkPassword("🙂".repeat(15), off, options)).toEqual({ ok: true });
    expect(await checkPassword("🙂".repeat(14), off, options)).toEqual({ ok: false, reason: "password_too_short" });
    expect(await checkPassword("🙂".repeat(129), { minLength: 8, breachCheck: false }, options)).toEqual({ ok: false, reason: "password_too_long" });
  });

  it("refuses a breached password with its reason, and the fake sees only a 5-character prefix with padding asked for", async () => {
    const range = await fakeRange();
    const options = { logger: logger([]), rangeUrl: range.url };
    const on = { minLength: 15, breachCheck: true };
    expect(await checkPassword(BREACHED, on, options)).toEqual({ ok: false, reason: "password_breached" });
    expect(await checkPassword("an unlisted long passphrase", on, options)).toEqual({ ok: true });
    expect(range.seen).toHaveLength(2);
    for (const request of range.seen) {
      expect(request.path).toMatch(/^\/range\/[0-9A-F]{5}$/);
      expect(request.padding).toBe("true");
    }
    expect(range.seen[0]?.path.endsWith((await sha1(BREACHED)).slice(0, 5))).toBe(true);
  });

  it("lets the password through and logs password.breach_check_unavailable when the service cannot be reached", async () => {
    const range = await fakeRange();
    await range.stop();
    const lines: string[] = [];
    expect(await checkPassword(BREACHED, { minLength: 15, breachCheck: true }, { logger: logger(lines), rangeUrl: range.url })).toEqual({ ok: true });
    expect(lines).toEqual([BREACH_CHECK_UNAVAILABLE]);
  });

  it("makes no request with breachCheck false", async () => {
    const range = await fakeRange();
    expect(await checkPassword(BREACHED, { minLength: 15, breachCheck: false }, { logger: logger([]), rangeUrl: range.url })).toEqual({ ok: true });
    expect(range.seen).toHaveLength(0);
  });
});

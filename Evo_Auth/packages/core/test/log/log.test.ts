// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0066 REQ-0069 ARC-0026 TST-0057
// The injected logger of ARC-0026: an event name and a code only, console by default; anything else is replaced
// before it reaches the sink, so tokens, cookies, secrets and raw addresses never get written.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ErrorCode } from "../../src/errors/index.js";
import { REJECTED_LOG_EVENT, createLogger, isLogEventName, type LogSink } from "../../src/log/index.js";

function capture(): { sink: LogSink; lines: unknown[][] } {
  const lines: unknown[][] = [];
  return { sink: (...args: unknown[]) => void lines.push(args), lines };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("logger", () => {
  it("passes an event name and a code, and nothing more", () => {
    const { sink, lines } = capture();
    const log = createLogger(sink);
    log("redirect_fallback");
    log("unexpected_exception", "unavailable");
    (log as (...args: unknown[]) => void)("sign_in", undefined, { token: "zq-token" });
    expect(lines).toEqual([
      ["redirect_fallback", undefined],
      ["unexpected_exception", "unavailable"],
      ["sign_in", undefined],
    ]);
  });

  it.each([
    ["a JWT", "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ6cSJ9.c2lnbmF0dXJl"],
    ["a refresh token", "Qk9xT2ZhR3lWbE5pY2Vfc2Vzc2lvbg.1.abcDEF"],
    ["a cookie header", "__Host-evo_session=zq"],
    ["an IPv4 address", "203.0.113.7"],
    ["an IPv6 address", "2001:db8::1"],
    ["a redirect value", "/account?next=//evil.example"],
    ["a secret", "EVO_AUTH_SECRET=zq"],
    ["an empty name", ""],
    ["an over-long name", `a${"b".repeat(64)}`],
    ["a non-string", 42],
  ])("replaces %s used as the event name", (_label, event) => {
    const { sink, lines } = capture();
    createLogger(sink)(event as string, "unavailable");
    expect(lines).toEqual([[REJECTED_LOG_EVENT, undefined]]);
  });

  it("replaces a code outside the table", () => {
    const { sink, lines } = capture();
    createLogger(sink)("sign_in", "zq-sentinel-token" as ErrorCode);
    expect(lines).toEqual([[REJECTED_LOG_EVENT, undefined]]);
  });

  it("accepts snake_case names joined by dots", () => {
    expect(isLogEventName("session.revoked")).toBe(true);
    expect(isLogEventName("refresh_reuse")).toBe(true);
    expect(isLogEventName("Session")).toBe(false);
    expect(isLogEventName("a..b")).toBe(false);
  });

  it("does not let a throwing sink break the caller", () => {
    const log = createLogger(() => {
      throw new Error("sink down");
    });
    expect(() => log("sign_in")).not.toThrow();
  });

  it("writes to the console by default", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = createLogger();
    log("redirect_fallback");
    log("unexpected_exception", "unavailable");
    log("203.0.113.7");
    expect(warn.mock.calls).toEqual([
      ["[evo-auth] redirect_fallback"],
      ["[evo-auth] unexpected_exception unavailable"],
      [`[evo-auth] ${REJECTED_LOG_EVENT}`],
    ]);
  });
});

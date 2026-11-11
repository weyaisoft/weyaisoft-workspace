// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0055 REQ-0042 REQ-0046 REQ-0069 REQ-0066 REQ-0018 ARC-0026 TST-0057
// The reason-code table and AuthError of ARC-0026: one refusal shape, the code's status, no echoed input.
import { describe, expect, it } from "vitest";
import { AuthError, ERROR_CODES, isAuthError, isErrorCode, renderAuthError, type ErrorCode } from "../../src/errors/index.js";

const CODES = [
  "invalid_request",
  "origin_refused",
  "proxy_refused",
  "rate_limited",
  "oauth_failed",
  "invalid_refresh",
  "session_ended",
  "refresh_reuse",
  "unauthenticated",
  "not_found",
  "reverification_required",
  "signing_failed",
  "unavailable",
];

const target = { publicUrl: "https://app.example.com/auth", signInUrl: "/sign-in" };

describe("reason-code table", () => {
  it("holds exactly the codes of ARC-0026, with no cap_reached", () => {
    expect(ERROR_CODES.map((row) => row.code)).toEqual(CODES);
  });

  it("gives each code a documented status and reference text", () => {
    for (const row of ERROR_CODES) {
      expect([400, 401, 403, 404, 429, 503], row.code).toContain(row.status);
      expect(row.meaning.length, row.code).toBeGreaterThan(10);
      expect(row.action.length, row.code).toBeGreaterThan(10);
    }
    const status = Object.fromEntries(ERROR_CODES.map((row) => [row.code, row.status]));
    expect(status).toMatchObject({
      invalid_request: 400,
      origin_refused: 403,
      rate_limited: 429,
      not_found: 404,
      reverification_required: 403,
      signing_failed: 503,
      invalid_refresh: 401,
      session_ended: 401,
      refresh_reuse: 401,
    });
  });

  it("is frozen", () => {
    expect(Object.isFrozen(ERROR_CODES)).toBe(true);
    expect(ERROR_CODES.every((row) => Object.isFrozen(row))).toBe(true);
  });

  it("recognises codes and nothing else", () => {
    expect(isErrorCode("rate_limited")).toBe(true);
    expect(isErrorCode("cap_reached")).toBe(false);
    expect(isErrorCode(429)).toBe(false);
  });
});

describe("AuthError", () => {
  it.each(ERROR_CODES.map((row) => [row.code, row.status] as const))("%s carries status %i", (code, status) => {
    const error = new AuthError(code);
    expect(error).toBeInstanceOf(Error);
    expect(isAuthError(error)).toBe(true);
    expect(error.name).toBe("AuthError");
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
    expect(error.message).toBe(code);
  });

  it("refuses a code outside the table without echoing it", () => {
    let thrown: unknown;
    try {
      new AuthError("zq_sentinel_code" as ErrorCode);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    expect(String(thrown)).not.toContain("zq_sentinel_code");
  });

  it("rounds Retry-After up and ignores a bad value", () => {
    expect(new AuthError("rate_limited", { retryAfterSeconds: 12.2 }).retryAfterSeconds).toBe(13);
    expect(new AuthError("rate_limited", { retryAfterSeconds: Number.NaN }).retryAfterSeconds).toBeUndefined();
    expect(new AuthError("rate_limited", { retryAfterSeconds: -1 }).retryAfterSeconds).toBeUndefined();
  });

  it("is not an AuthError when it is a plain Error", () => {
    expect(isAuthError(new Error("rate_limited"))).toBe(false);
  });
});

describe("renderAuthError", () => {
  it.each(ERROR_CODES.map((row) => [row.code, row.status] as const))(
    "renders %s as {error: code} with status %i",
    async (code, status) => {
      const response = renderAuthError(new AuthError(code), { navigation: false, ...target });
      expect(response.status).toBe(status);
      expect(response.headers.get("Content-Type")).toBe("application/json");
      expect(await response.json()).toEqual({ error: code });
    },
  );

  it("sets Retry-After on a rate-limited refusal", () => {
    const response = renderAuthError(new AuthError("rate_limited", { retryAfterSeconds: 42 }), {
      navigation: false,
      ...target,
    });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
  });

  it("redirects a navigation route to signInUrl with error=code", () => {
    const response = renderAuthError(new AuthError("oauth_failed"), { navigation: true, ...target });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("https://app.example.com/sign-in?error=oauth_failed");
    expect(response.body).toBeNull();
  });

  it("keeps signInUrl's own query and fragment and replaces any error parameter", () => {
    const response = renderAuthError(new AuthError("session_ended"), {
      navigation: true,
      publicUrl: target.publicUrl,
      signInUrl: "https://login.example.com/in?lang=en&error=old#top",
    });
    expect(response.headers.get("Location")).toBe("https://login.example.com/in?lang=en&error=session_ended#top");
  });
});

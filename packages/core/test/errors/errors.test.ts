// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0017 REQ-0018 REQ-0033 REQ-0042 REQ-0046 REQ-0055 REQ-0066 REQ-0069 ARC-0026 TST-0057
// The reason-code table and AuthError of ARC-0026: one refusal shape, the code's status, no echoed input.
import { describe, expect, it } from "vitest";
import {
  AuthError,
  ERROR_CODES,
  WWW_AUTHENTICATE,
  isAuthError,
  isErrorCode,
  renderAuthError,
  type ErrorCode,
} from "../../src/errors/index.js";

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
  "method_not_allowed",
  "reverification_required",
  "signing_failed",
  "unavailable",
];

const target = { publicUrl: "https://app.example.com/auth", signInUrl: "/sign-in" };

/** An AuthError for any code; method_not_allowed needs the route's methods and rate_limited its Retry-After. */
function make(code: ErrorCode): AuthError {
  if (code === "method_not_allowed") return new AuthError(code, { allow: ["GET", "POST"] });
  if (code === "rate_limited") return new AuthError(code, { retryAfterSeconds: 60 });
  return new AuthError(code);
}

describe("reason-code table", () => {
  it("holds exactly the fourteen codes of ARC-0026, with no cap_reached", () => {
    expect(ERROR_CODES).toHaveLength(14);
    expect(ERROR_CODES.map((row) => row.code)).toEqual(CODES);
  });

  it("gives each code a documented status and reference text", () => {
    for (const row of ERROR_CODES) {
      expect([400, 401, 403, 404, 405, 429, 503], row.code).toContain(row.status);
      expect(row.meaning.length, row.code).toBeGreaterThan(10);
      expect(row.action.length, row.code).toBeGreaterThan(10);
    }
    const status = Object.fromEntries(ERROR_CODES.map((row) => [row.code, row.status]));
    expect(status).toEqual({
      invalid_request: 400,
      origin_refused: 403,
      proxy_refused: 403,
      rate_limited: 429,
      oauth_failed: 400,
      invalid_refresh: 401,
      session_ended: 401,
      refresh_reuse: 401,
      unauthenticated: 401,
      not_found: 404,
      method_not_allowed: 405,
      reverification_required: 403,
      signing_failed: 503,
      unavailable: 503,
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
    const error = make(code);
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

  it("keeps a whole-number Retry-After from 1 to 86400 on rate_limited", () => {
    expect(new AuthError("rate_limited", { retryAfterSeconds: 1 }).retryAfterSeconds).toBe(1);
    expect(new AuthError("rate_limited", { retryAfterSeconds: 86_400 }).retryAfterSeconds).toBe(86_400);
  });

  it("refuses rate_limited without retryAfterSeconds (round 2, N5)", () => {
    expect(() => new AuthError("rate_limited")).toThrow(TypeError);
    expect(() => new AuthError("rate_limited", {})).toThrow(TypeError);
  });

  it.each([
    ["a fraction", 12.25],
    ["zero", 0],
    ["a negative", -5],
    ["beyond a day", 86_401],
    ["1e21", 1e21],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a string", "60"],
  ])("refuses %s as retryAfterSeconds without echoing it", (_label, value) => {
    let thrown: unknown;
    try {
      new AuthError("rate_limited", { retryAfterSeconds: value as number });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(TypeError);
    if (typeof value === "number" && Number.isFinite(value) && value !== 0) {
      expect(String(thrown)).not.toContain(String(value));
    }
  });

  it("refuses retryAfterSeconds on any code but rate_limited", () => {
    expect(() => new AuthError("unauthenticated", { retryAfterSeconds: 60 })).toThrow(TypeError);
  });

  it("cannot be changed after it is built", () => {
    const error = new AuthError("unauthenticated");
    for (const [key, value] of [
      ["status", 200],
      ["code", "not_found"],
      ["name", "Error"],
      ["message", "zq-changed"],
      ["allow", ["GET"]],
      ["retryAfterSeconds", 5],
    ] as const) {
      expect(() => {
        (error as unknown as Record<string, unknown>)[key] = value;
      }, key).toThrow(TypeError);
      expect(() => Object.defineProperty(error, key, { value }), key).toThrow(TypeError);
    }
    expect(error.status).toBe(401);
    expect(error.code).toBe("unauthenticated");
    expect(error.message).toBe("unauthenticated");
  });

  it("keeps its stack usable (not frozen)", () => {
    const error = new AuthError("not_found");
    expect(error.stack).toContain("AuthError");
    expect(() => Error.captureStackTrace(error)).not.toThrow();
  });

  it("keeps a frozen copy of the allowed methods for method_not_allowed", () => {
    const allow = ["GET"];
    const error = new AuthError("method_not_allowed", { allow });
    allow.push("POST");
    expect(error.allow).toEqual(["GET"]);
    expect(Object.isFrozen(error.allow)).toBe(true);
  });

  it.each([
    ["no allow option", undefined],
    ["an empty list", []],
    ["a lower-case method", ["get"]],
    ["a header injection", ["GET\r\nSet-Cookie: zq"]],
  ])("refuses method_not_allowed with %s", (_label, allow) => {
    expect(() => new AuthError("method_not_allowed", allow === undefined ? {} : { allow })).toThrow(TypeError);
  });

  it("refuses a sparse allow list", () => {
    const allow: string[] = [];
    allow[1] = "GET";
    expect(() => new AuthError("method_not_allowed", { allow })).toThrow(TypeError);
  });

  it("copies the allow list by index, ignoring a custom iterator", () => {
    const allow = ["GET"];
    Object.defineProperty(allow, Symbol.iterator, {
      value: function* () {
        yield "GET\r\nSet-Cookie: zq";
      },
    });
    const error = new AuthError("method_not_allowed", { allow });
    expect(error.allow).toEqual(["GET"]);
  });

  it("refuses an allow list on any other code", () => {
    expect(() => new AuthError("not_found", { allow: ["GET"] })).toThrow(TypeError);
  });

  it("is not an AuthError when it is a plain Error", () => {
    expect(isAuthError(new Error("rate_limited"))).toBe(false);
  });
});

describe("renderAuthError", () => {
  it.each(ERROR_CODES.map((row) => [row.code, row.status] as const))(
    "renders %s as {error: code} with status %i",
    async (code, status) => {
      const response = renderAuthError(make(code), { navigation: false, ...target });
      expect(response.status).toBe(status);
      expect(response.headers.get("Content-Type")).toBe("application/json");
      expect(response.headers.get("WWW-Authenticate")).toBe(status === 401 ? 'Bearer realm="evo-auth"' : null);
      expect(response.headers.get("Allow")).toBe(status === 405 ? "GET, POST" : null);
      expect(response.headers.get("Retry-After")).toBe(status === 429 ? "60" : null);
      expect(await response.json()).toEqual({ error: code });
    },
  );

  it("exports the WWW-Authenticate value every 401 carries", () => {
    expect(WWW_AUTHENTICATE).toBe('Bearer realm="evo-auth"');
  });

  it("answers HEAD at the handshake with 405 and Allow: GET", async () => {
    const response = renderAuthError(new AuthError("method_not_allowed", { allow: ["GET"] }), {
      navigation: false,
      ...target,
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(await response.json()).toEqual({ error: "method_not_allowed" });
  });

  it("answers 405 with Allow even on a navigation route", () => {
    const response = renderAuthError(new AuthError("method_not_allowed", { allow: ["GET"] }), {
      navigation: true,
      ...target,
    });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(response.headers.get("Location")).toBeNull();
  });

  it("takes the status and headers from the code table, not from the instance", async () => {
    // An object inheriting from the error can shadow its fields; render must ignore them.
    const shadowed = Object.create(new AuthError("unauthenticated")) as AuthError;
    Object.defineProperty(shadowed, "status", { value: 200 });
    Object.defineProperty(shadowed, "allow", { value: ["GET"] });
    Object.defineProperty(shadowed, "retryAfterSeconds", { value: 1e21 });
    const shadowedResponse = renderAuthError(shadowed, { navigation: false, ...target });
    expect(shadowedResponse.status).toBe(401);
    expect(shadowedResponse.headers.get("WWW-Authenticate")).toBe('Bearer realm="evo-auth"');
    expect(shadowedResponse.headers.get("Allow")).toBeNull();
    expect(shadowedResponse.headers.get("Retry-After")).toBeNull();
    const fake = { code: "zq_not_a_code", status: 200 } as unknown as AuthError;
    const response = renderAuthError(fake, { navigation: false, ...target });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });

  it("reads the code once (round 2, N3)", async () => {
    let reads = 0;
    const changing = {
      get code() {
        reads += 1;
        return reads === 1 ? "unavailable" : "zq_injected";
      },
    } as unknown as AuthError;
    const response = renderAuthError(changing, { navigation: false, ...target });
    expect(reads).toBe(1);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });

  const forged: readonly (readonly [string, unknown])[] = [
    ["method_not_allowed without allow", { code: "method_not_allowed" }],
    ["a prototype-made method_not_allowed", Object.create(AuthError.prototype, { code: { value: "method_not_allowed" } })],
    ["method_not_allowed with bad methods", { code: "method_not_allowed", allow: ["get", "x y"] }],
    ["rate_limited without Retry-After", { code: "rate_limited" }],
    ["rate_limited with a negative Retry-After", { code: "rate_limited", retryAfterSeconds: -5 }],
    ["rate_limited with text as Retry-After", { code: "rate_limited", retryAfterSeconds: "soon" }],
    ["rate_limited with 1e21 as Retry-After", { code: "rate_limited", retryAfterSeconds: 1e21 }],
  ];

  it.each(forged)("renders a forged %s as unavailable (round 2, N4)", async (_label, candidate) => {
    const response = renderAuthError(candidate as AuthError, { navigation: false, ...target });
    expect(response.status).toBe(503);
    expect(response.headers.get("Allow")).toBeNull();
    expect(response.headers.get("Retry-After")).toBeNull();
    expect(await response.json()).toEqual({ error: "unavailable" });
  });

  it("sends every 405 with Allow, every 429 with Retry-After and every 401 with WWW-Authenticate", () => {
    const candidates: unknown[] = [
      ...ERROR_CODES.map((row) => make(row.code)),
      ...forged.map(([, candidate]) => candidate),
      { code: "method_not_allowed", allow: ["GET"] },
      { code: "rate_limited", retryAfterSeconds: 30 },
      { code: "unauthenticated" },
    ];
    const seen = new Set<number>();
    for (const candidate of candidates) {
      const response = renderAuthError(candidate as AuthError, { navigation: false, ...target });
      seen.add(response.status);
      if (response.status === 405) expect(response.headers.get("Allow")).toMatch(/^[A-Z]+(, [A-Z]+)*$/);
      if (response.status === 429) expect(response.headers.get("Retry-After")).toMatch(/^[1-9]\d*$/);
      if (response.status === 401) expect(response.headers.get("WWW-Authenticate")).toBe('Bearer realm="evo-auth"');
    }
    expect([...seen]).toEqual(expect.arrayContaining([401, 405, 429]));
  });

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

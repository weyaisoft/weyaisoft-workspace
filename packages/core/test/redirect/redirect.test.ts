// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0035 ARC-0033 TST-0008
// TST-0008: validateRedirect accepts only relative paths and exact allowed origins and falls back to afterSignInUrl
// for everything else; the handshake mode accepts relative paths only.
import { describe, expect, it } from "vitest";
import { validateConfig, type AuthConfig } from "../../src/config/index.js";
import { validateRedirect } from "../../src/redirect/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

/** A validated configuration with two allowed origins, one with a non-default port. */
const config: AuthConfig = validateConfig({
  publicUrl: "https://app.example.com/auth",
  allowedRedirectOrigins: ["https://app.example.com", "https://docs.example.com:8443"],
  afterSignInUrl: "/home",
  providers: [github()],
});

const LONGEST_PATH = `/${"a".repeat(2_047)}`;

/** Relative values: kept as they are in both modes. */
const ACCEPTED_RELATIVE: readonly string[] = [
  "/",
  "/a?b=c#d",
  "/a/b?c=d",
  "/a//b",
  "/a@evil.example",
  "/:evil.example",
  "/?next=https://evil.example",
  // Percent-encoded slashes, backslashes and tabs stay one path to a browser: accepted as ordinary relative values.
  "/%2F",
  "/%2Fevil.example",
  "/%2F%2Fevil.example",
  "/%5C",
  "/%5Cevil.example",
  "/%09/evil.example",
  LONGEST_PATH,
  // Non-ASCII paths, queries and fragments, percent-encoded as a browser's location gives them.
  "/%E6%97%A5%E6%9C%AC",
  "/%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82",
  "/a%C2%85b",
  "/search?q=caf%C3%A9",
  "/a#%C3%A9",
];

/** Absolute values on an exactly listed origin, written in serialised form: kept outside the handshake. */
const ACCEPTED_ABSOLUTE: readonly string[] = [
  "https://app.example.com",
  "https://app.example.com/",
  "https://app.example.com/dashboard?tab=1#top",
  "https://docs.example.com:8443",
  "https://docs.example.com:8443/guide",
];

interface RefusedCase {
  readonly name: string;
  readonly value: unknown;
}

const REFUSED: readonly RefusedCase[] = [
  // Protocol-relative.
  { name: "protocol-relative", value: "//evil.example" },
  { name: "protocol-relative with path", value: "//evil.example/a" },
  { name: "three slashes", value: "///evil.example" },
  { name: "protocol-relative listed host", value: "//app.example.com/a" },
  // Backslash.
  { name: "slash backslash", value: "/\\evil.example" },
  { name: "slash backslash slash", value: "/\\/evil.example" },
  { name: "backslash later in the path", value: "/a\\b" },
  { name: "two backslashes", value: "\\\\evil.example" },
  { name: "backslash in an absolute URL", value: "https://app.example.com\\evil.example" },
  // Tab, newline and other whitespace.
  { name: "tab after the first slash", value: "/\t/evil.example" },
  { name: "tab inside the path", value: "/a\tb" },
  { name: "leading tab", value: "\t/a" },
  { name: "trailing tab", value: "/a\t" },
  { name: "newline after the first slash", value: "/\n/evil.example" },
  { name: "carriage return after the first slash", value: "/\r/evil.example" },
  { name: "line break inside the path", value: "/a\r\nb" },
  { name: "leading space", value: " /a" },
  { name: "space inside the path", value: "/a b" },
  { name: "trailing space", value: "/a " },
  { name: "no-break space", value: "/a b" },
  { name: "line separator", value: "/a b" },
  { name: "tab inside an allowed absolute URL", value: "https://app.\texample.com/" },
  { name: "space before an allowed absolute URL", value: " https://app.example.com/" },
  // Control characters.
  { name: "NUL", value: "/a\u0000" },
  { name: "SOH", value: "/a\u0001b" },
  { name: "unit separator", value: "/a\u001f" },
  { name: "DEL", value: "/a\u007f" },
  { name: "NUL after the first slash", value: "/\u0000/evil.example" },
  { name: "control character in an allowed absolute URL", value: "https://app.example.com/\u0007" },
  // Other origins.
  { name: "another origin", value: "https://evil.example" },
  { name: "another origin with path", value: "https://evil.example/a" },
  { name: "listed host over http", value: "http://app.example.com/" },
  // User information.
  { name: "user name", value: "https://user@app.example.com/" },
  { name: "user name and password", value: "https://user:pw@app.example.com/" },
  { name: "password only", value: "https://:pw@app.example.com/" },
  { name: "empty user information", value: "https://@app.example.com/" },
  { name: "listed origin as user information", value: "https://app.example.com@evil.example/" },
  // Other schemes.
  { name: "javascript:", value: "javascript:alert(1)" },
  { name: "javascript: in mixed case", value: "JavaScript:alert(1)" },
  { name: "data:", value: "data:text/html,<p>x</p>" },
  { name: "ftp:", value: "ftp://app.example.com/" },
  { name: "file:", value: "file:///etc/hosts" },
  { name: "blob: of a listed origin", value: "blob:https://app.example.com/0" },
  { name: "mailto:", value: "mailto:a@app.example.com" },
  // Prefix and suffix variants of an allowed origin.
  { name: "listed origin as a prefix of the host", value: "https://app.example.com.evil.example/" },
  { name: "text before the host", value: "https://evilapp.example.com/" },
  { name: "text after the host", value: "https://app.example.comx/" },
  { name: "listed origin in the path", value: "https://evil.example/https://app.example.com" },
  { name: "text before the scheme", value: "xhttps://app.example.com/" },
  { name: "trailing dot on the host", value: "https://app.example.com./" },
  { name: "scheme without slashes", value: "https:app.example.com/" },
  { name: "scheme with one slash", value: "https:/app.example.com/" },
  { name: "empty port", value: "https://app.example.com:/" },
  { name: "query without the final slash", value: "https://app.example.com?x=1" },
  { name: "dot segments", value: "https://app.example.com/a/../b" },
  // Case differences.
  { name: "upper-case host", value: "https://APP.example.com/" },
  { name: "mixed-case host, bare origin", value: "https://App.Example.Com" },
  { name: "upper-case scheme", value: "HTTPS://app.example.com/" },
  // Ports.
  { name: "explicit default port", value: "https://app.example.com:443/" },
  { name: "another port", value: "https://app.example.com:8443/" },
  { name: "listed origin without its port", value: "https://docs.example.com/guide" },
  { name: "listed origin with another port", value: "https://docs.example.com:8444/guide" },
  // Subdomains.
  { name: "subdomain", value: "https://www.app.example.com/" },
  { name: "parent domain", value: "https://example.com/" },
  // Neither a path nor a URL.
  { name: "empty", value: "" },
  { name: "bare word", value: "home" },
  { name: "bare host", value: "evil.example" },
  { name: "query only", value: "?x=1" },
  { name: "fragment only", value: "#top" },
  { name: "dot path", value: "./a" },
  { name: "dot-dot path", value: "../a" },
  { name: "dot-dot segment in a relative path", value: "/a/../b" },
  // Length.
  { name: "2,049-character path", value: `${LONGEST_PATH}a` },
  { name: "absolute URL over 2,048 characters", value: `https://app.example.com/${"a".repeat(2_048)}` },
  // Characters outside visible ASCII in a relative value: not a legal Location header as written.
  { name: "Japanese path", value: "/日本" },
  { name: "Cyrillic path", value: "/привет" },
  { name: "path with U+0085", value: "/a\u0085b" },
  { name: "non-ASCII character only in the query", value: "/search?q=café" },
  { name: "non-ASCII character only in the fragment", value: "/a#é" },
  // Not a string.
  { name: "undefined", value: undefined },
  { name: "null", value: null },
  { name: "number", value: 42 },
  { name: "boolean", value: true },
  { name: "plain object", value: {} },
  { name: "array holding a path", value: ["/"] },
  { name: "String object", value: new String("/") },
  { name: "URL object of a listed origin", value: new URL("https://app.example.com/") },
  { name: "object with toString", value: { toString: () => "/" } },
  { name: "symbol", value: Symbol("/") },
];

const FALLBACK = { target: "/home", fellBack: true };

describe("validateRedirect", () => {
  it.each(ACCEPTED_RELATIVE)("keeps the relative value %j unchanged", (value) => {
    expect(validateRedirect(value, { config })).toStrictEqual({ target: value, fellBack: false });
  });

  it.each(ACCEPTED_ABSOLUTE)("keeps the absolute value %j unchanged", (value) => {
    expect(validateRedirect(value, { config })).toStrictEqual({ target: value, fellBack: false });
  });

  it.each(REFUSED)("falls back for $name", ({ value }) => {
    expect(validateRedirect(value, { config })).toStrictEqual(FALLBACK);
  });

  it("returns only targets that are legal Location header values", () => {
    const targets = [...ACCEPTED_RELATIVE, ...ACCEPTED_ABSOLUTE].map((value) => validateRedirect(value, { config }).target);
    for (const target of [...targets, FALLBACK.target]) {
      expect(() => new Headers({ location: target })).not.toThrow();
    }
  });

  it("never calls a refused value's own methods", () => {
    const value = {
      toString(): string {
        throw new Error("toString was called");
      },
    };
    expect(validateRedirect(value, { config })).toStrictEqual(FALLBACK);
  });

  it("allows the origin of publicUrl by default", () => {
    const defaults = validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] });
    expect(defaults.afterSignInUrl).toBe("/");
    expect(validateRedirect("https://app.example.com/a", { config: defaults })).toStrictEqual({
      target: "https://app.example.com/a",
      fellBack: false,
    });
    expect(validateRedirect("https://docs.example.com:8443/a", { config: defaults })).toStrictEqual({
      target: "/",
      fellBack: true,
    });
  });
});

describe("validateRedirect in the handshake mode", () => {
  it.each(ACCEPTED_RELATIVE)("keeps the relative value %j unchanged", (value) => {
    expect(validateRedirect(value, { config, relativeOnly: true })).toStrictEqual({ target: value, fellBack: false });
  });

  it.each(ACCEPTED_ABSOLUTE)("falls back for the allowed absolute value %j", (value) => {
    expect(validateRedirect(value, { config, relativeOnly: true })).toStrictEqual(FALLBACK);
  });

  it.each(REFUSED)("falls back for $name", ({ value }) => {
    expect(validateRedirect(value, { config, relativeOnly: true })).toStrictEqual(FALLBACK);
  });

  it("falls back to afterSignInUrl as configured, even when it is absolute", () => {
    const absolute = validateConfig({
      publicUrl: "https://app.example.com/auth",
      afterSignInUrl: "https://app.example.com/welcome",
      providers: [github()],
    });
    expect(validateRedirect("https://app.example.com/a", { config: absolute, relativeOnly: true })).toStrictEqual({
      target: "https://app.example.com/welcome",
      fellBack: true,
    });
  });
});

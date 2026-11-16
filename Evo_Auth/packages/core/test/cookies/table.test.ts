// The cookie table (review 21, Q18, IMP-0129): every cookie the writer sets is built from its row of COOKIE_TABLE, in
// production and in the development cookie mode, and no cookie is written that the table does not have. The release's
// wire snapshot reads the table, so a cookie the writer sets outside it would be a change no snapshot sees.
import { describe, expect, it } from "vitest";
import { validateConfig, type AuthConfig } from "../../src/config/index.js";
import { COOKIE_TABLE, createCookies, type AuthCookieJar, type CookieRow } from "../../src/cookies/index.js";
import { base64urlEncode, newNonce, newSessionId, randomBytes } from "../../src/crypto/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });

const production = (): AuthConfig => validateConfig({ publicUrl: "https://app.example.com/auth", cookies: { prefix: "app" }, providers: [github()] });
const development = (): AuthConfig => validateConfig({ publicUrl: "http://localhost:3000/base/auth", basePath: "/base/auth", cookies: { devMode: true }, providers: [github()] });

/** Every Set-Cookie header the jar can write, each cookie set (not cleared) once. */
function everyHeader(jar: AuthCookieJar): string[] {
  const sessionId = newSessionId();
  const signedIn = jar.signedIn({
    accessToken: base64urlEncode(randomBytes(24)),
    accessTokenMaxAge: 300,
    refreshToken: `${sessionId}.0.${newNonce()}.${base64urlEncode(randomBytes(32))}`,
    sessionMaxAge: 3600,
    sessionId,
    signedInSeconds: 1_700_000_000,
  });
  return [...signedIn, jar.oauth("sealed"), jar.passkey("sealed"), jar.formUser("sealed"), jar.email("sealed"), jar.signin("sealed")];
}

function parse(header: string): { name: string; path: string | undefined; httpOnly: boolean; sameSite: string | undefined; secure: boolean } {
  const [first, ...rest] = header.split("; ");
  const attribute = (key: string): string | undefined => rest.find((part) => part.toLowerCase().startsWith(`${key}=`))?.slice(key.length + 1);
  return {
    name: (first as string).slice(0, (first as string).indexOf("=")),
    path: attribute("path"),
    httpOnly: rest.some((part) => part.toLowerCase() === "httponly"),
    sameSite: attribute("samesite"),
    secure: rest.some((part) => part.toLowerCase() === "secure"),
  };
}

function expectedName(row: CookieRow, config: AuthConfig): string {
  const namePrefix = config.cookies.devMode === true ? "" : row.namePrefix === "host" ? "__Host-" : "__Secure-";
  return `${namePrefix}${config.cookies.prefix}${row.suffix}`;
}

describe("COOKIE_TABLE", () => {
  it("has one row per key and per suffix", () => {
    expect(new Set(COOKIE_TABLE.map((row) => row.key)).size).toBe(COOKIE_TABLE.length);
    expect(new Set(COOKIE_TABLE.map((row) => row.suffix)).size).toBe(COOKIE_TABLE.length);
  });

  for (const [mode, make] of [["production", production], ["development", development]] as const) {
    it(`builds every cookie the writer sets in ${mode}, with the row's name, Path, HttpOnly and SameSite`, () => {
      const config = make();
      const headers = everyHeader(createCookies(config)).map(parse);
      for (const row of COOKIE_TABLE) {
        const name = expectedName(row, config);
        const written = headers.filter((header) => header.name === name);
        expect(written, `${row.key} (${name}) is written once`).toHaveLength(1);
        const [header] = written;
        expect(header?.path).toBe(row.path === "basePath" ? config.basePath : "/");
        expect(header?.httpOnly).toBe(row.httpOnly);
        expect(header?.sameSite).toBe(row.sameSite);
        expect(header?.secure).toBe(mode === "production");
      }
      const known = new Set(COOKIE_TABLE.map((row) => expectedName(row, config)));
      expect(headers.map((header) => header.name).filter((name) => !known.has(name))).toEqual([]);
    });
  }

  it("names the jar's cookies from the table", () => {
    const config = production();
    const { names } = createCookies(config);
    for (const [key, name] of Object.entries(names)) {
      const row = COOKIE_TABLE.find((one) => one.key === key);
      expect(row, `CookieNames.${key} has a row`).toBeDefined();
      expect(name).toBe(expectedName(row as CookieRow, config));
    }
  });
});

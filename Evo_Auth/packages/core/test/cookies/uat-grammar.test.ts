// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0023 REQ-0042 REQ-0043 TST-0079
// TST-0079, the cookie module's part: parseUat is the one reader of uat, with exactly the grammar {seconds}.{sid}
// (seconds a positive decimal with no leading zero within the safe integers, sid 22 base64url characters); the jar's
// refreshCandidates and verifiedCandidates give candidates only for a uat it accepts; the server module reads uat
// through it and holds no pattern of its own; the package root does not export it; and the writer never writes a
// sign-in time the parser refuses. Keys and tokens are made inside the test.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { validateConfig } from "../../src/config/index.js";
import { createCookies, parseUat, type SignedInCookieValues } from "../../src/cookies/index.js";
import { importHmacKey, newNonce, newSessionId, randomBytes, refreshToken, verifyRefresh } from "../../src/crypto/index.js";
import * as root from "../../src/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const jar = createCookies(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }));

const R = "__Secure-evo_refresh";
const U = "__Host-evo_uat";
const sid = newSessionId();

/** Every uat value TST-0079 names, as a cookie value; the repeated name is a header case and is added below. */
const VALUES: readonly (readonly [label: string, value: string, accepted: boolean])[] = [
  ["0", "0", false],
  ["0.{sid}", `0.${sid}`, false],
  ["1.{sid}", `1.${sid}`, true],
  ["1790000000.{sid}", `1790000000.${sid}`, true],
  ["a leading zero", `01790000000.${sid}`, false],
  ["a sign", `+1790000000.${sid}`, false],
  ["a negative sign", `-1.${sid}`, false],
  ["a number beyond the safe integers", `9007199254740993.${sid}`, false],
  ["a 21-character id", `1790000000.${sid.slice(1)}`, false],
  ["a 23-character id", `1790000000.${sid}A`, false],
  ["a non-base64url character", `1790000000.${sid.slice(1)}+`, false],
  ["extra dots", `1790000000..${sid}`, false],
  ["a trailing extra dot", `1790000000.${sid}.`, false],
  ["an empty value", "", false],
];

function header(uat: string | null, refresh: readonly string[], repeatUat = false): string {
  const pairs = refresh.map((value) => `${R}=${value}`);
  if (uat !== null) pairs.unshift(`${U}=${uat}`);
  if (uat !== null && repeatUat) pairs.push(`${U}=${uat}`);
  return pairs.join("; ");
}

describe("parseUat", () => {
  it.each(VALUES)("reads %s", (_label, value, accepted) => {
    expect(parseUat(value)).toBe(accepted ? sid : null);
  });

  it("returns null for an absent value", () => {
    expect(parseUat(null)).toBeNull();
  });
});

describe("the jar's candidates, beside a real refresh token", () => {
  let key: CryptoKey;
  let real: string;

  beforeAll(async () => {
    key = await importHmacKey(randomBytes(32));
    real = await refreshToken(key, sid, 0, newNonce());
  });

  /** Route code's use of the result (REQ-0081 H4, H5): a storage call only with a candidate. */
  async function route(cookieHeader: string): Promise<{ sessionId: string | null; count: number; storage: ReturnType<typeof vi.fn> }> {
    const storage = vi.fn();
    const result = await jar.verifiedCandidates(cookieHeader, key);
    if (result.candidates.length > 0) storage(result.sessionId, result.candidates);
    return { sessionId: result.sessionId, count: result.candidates.length, storage };
  }

  it.each(VALUES)("refreshCandidates with uat %s", (_label, value, accepted) => {
    const expected = accepted ? { sessionId: sid, candidates: [real] } : { sessionId: null, candidates: [] };
    expect(jar.refreshCandidates(header(value, [real]))).toEqual(expected);
  });

  it.each(VALUES)("verifiedCandidates with uat %s, and a storage call only when accepted", async (_label, value, accepted) => {
    const { sessionId, count, storage } = await route(header(value, [real]));
    if (accepted) {
      expect(sessionId).toBe(sid);
      expect(count).toBe(1);
      expect(storage).toHaveBeenCalledTimes(1);
      expect(storage).toHaveBeenCalledWith(sid, [await verifyRefresh(key, real, sid)]);
    } else {
      expect(sessionId).toBeNull();
      expect(count).toBe(0);
      expect(storage).not.toHaveBeenCalled();
    }
  });

  it("refreshCandidates with a repeated uat name gives none", () => {
    expect(jar.refreshCandidates(header(`1790000000.${sid}`, [real], true))).toEqual({ sessionId: null, candidates: [] });
  });

  it("verifiedCandidates with a repeated uat name gives none and makes no storage call", async () => {
    const { sessionId, count, storage } = await route(header(`1790000000.${sid}`, [real], true));
    expect(sessionId).toBeNull();
    expect(count).toBe(0);
    expect(storage).not.toHaveBeenCalled();
  });
});

describe("one reader", () => {
  const serverSource = readFileSync(new URL("../../src/server/index.ts", import.meta.url), "utf8");

  it("the server module imports parseUat from the cookie module and calls it", () => {
    expect(serverSource).toMatch(/import \{[^}]*\bparseUat\b[^}]*\} from "\.\.\/cookies\/index\.js";/);
    expect(serverSource).toMatch(/\bparseUat\(cookies\.uat\)/);
  });

  it("the server module holds no uat pattern of its own", () => {
    // A session-id character class, a seconds pattern or the old helper would each be a second reader.
    expect(serverSource).not.toMatch(/A-Za-z0-9_-/);
    expect(serverSource).not.toMatch(/\[1-9\]\[0-9\]\*/);
    expect(serverSource).not.toMatch(/namesSession/);
  });

  it("the package root does not export parseUat", () => {
    expect(Object.keys(root)).not.toContain("parseUat");
    expect("parseUat" in root).toBe(false);
  });
});

describe("the writer", () => {
  const values = (signedInSeconds: number): SignedInCookieValues => ({
    accessToken: "header.payload.signature",
    accessTokenMaxAge: 300,
    refreshToken: `${sid}.0.nonce.mac`,
    sessionMaxAge: 3600,
    sessionId: sid,
    signedInSeconds,
  });

  it("refuses a signedInSeconds of 0 with a TypeError naming it", () => {
    expect(() => jar.signedIn(values(0))).toThrow(TypeError);
    expect(() => jar.signedIn(values(0))).toThrow("signedInSeconds");
    expect(() => jar.callback(values(0))).toThrow("signedInSeconds");
  });

  it("accepts a signedInSeconds of 1 and writes a uat the parser accepts", () => {
    const line = jar.signedIn(values(1)).find((candidate) => candidate.startsWith(`${U}=`)) as string;
    const value = line.slice(U.length + 1, line.indexOf(";"));
    expect(value).toBe(`1.${sid}`);
    expect(parseUat(value)).toBe(sid);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0081 TST-0064
// TST-0064: the reader returns every refresh value carrying the session id in uat, in header order, with nothing
// from storage, and verifiedCandidates keeps only tokens whose MAC verifies for that session id. Keys and tokens
// are made inside the test.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { validateConfig } from "../../src/config/index.js";
import { createCookies, type VerifiedRefresh } from "../../src/cookies/index.js";
import {
  base64urlEncode,
  importHmacKey,
  newNonce,
  newSessionId,
  randomBytes,
  refreshToken,
  verifyRefresh,
} from "../../src/crypto/index.js";

const fn = (): undefined => undefined;
const github = () => ({ id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn });
const jar = createCookies(validateConfig({ publicUrl: "https://app.example.com/auth", providers: [github()] }));

const R = "__Secure-evo_refresh";
const U = "__Host-evo_uat";

function header(uat: string | null, refresh: readonly string[]): string {
  const pairs = refresh.map((value) => `${R}=${value}`);
  if (uat !== null) pairs.splice(Math.min(1, pairs.length), 0, `${U}=${uat}`);
  return pairs.join("; ");
}

/** A value shaped like a refresh token for the session, with a random MAC: junk. */
const junk = (sid: string): string => `${sid}.0.${newNonce()}.${base64urlEncode(randomBytes(32))}`;

describe("refreshCandidates", () => {
  const sid = newSessionId();
  const uat = `1790000000.${sid}`;
  const other = newSessionId();

  it("returns one matching value", () => {
    const value = junk(sid);
    expect(jar.refreshCandidates(header(uat, [value]))).toEqual({ sessionId: sid, candidates: [value] });
  });

  it("sets aside values for other sessions, as a sibling subdomain could plant", () => {
    const real = junk(sid);
    const planted = [junk(other), junk(newSessionId())];
    const result = jar.refreshCandidates(header(uat, [planted[0] as string, real, planted[1] as string]));
    expect(result.candidates).toEqual([real]);
  });

  it("returns none when no value carries the session id", () => {
    expect(jar.refreshCandidates(header(uat, [junk(other)]))).toEqual({ sessionId: sid, candidates: [] });
  });

  it("returns several values with the session id as a list in header order", () => {
    const values = [junk(sid), junk(other), junk(sid), junk(sid)];
    expect(jar.refreshCandidates(header(uat, values)).candidates).toEqual([values[0], values[2], values[3]]);
  });

  it("sets aside a refresh value with no dot, even one equal to the session id", () => {
    expect(jar.refreshCandidates(header(uat, [sid, `${sid}x`])).candidates).toEqual([]);
  });

  it.each([
    ["uat 0", "0"],
    ["no uat", null],
    ["no dot", `1790000000${sid}`],
    ["an empty session id", "1790000000."],
    ["a 21-character session id", `1790000000.${sid.slice(1)}`],
    ["a 23-character session id", `1790000000.${sid}A`],
    ["a non-base64url session id", `1790000000.${sid.slice(1)}+`],
    ["extra dots", `1790000000.${sid}.x`],
    ["a leading extra dot", `.1790000000.${sid}`],
    ["a non-numeric time", `17900x0000.${sid}`],
    ["an empty time", `.${sid}`],
    ["a signed time", `-1.${sid}`],
    ["a time with a leading zero", `01790000000.${sid}`],
    ["a time beyond a safe integer", `99999999999999999.${sid}`],
  ])("returns no value with %s", (_label, badUat) => {
    expect(jar.refreshCandidates(header(badUat, [junk(sid), sid]))).toEqual({ sessionId: null, candidates: [] });
  });

  it("returns no value when uat appears twice byte for byte", () => {
    const value = junk(sid);
    expect(jar.refreshCandidates(`${U}=${uat}; ${R}=${value}; ${U}=${uat}`).candidates).toEqual([]);
  });

  it("refuses a sign-in time of 0: 0.{sid} is malformed", () => {
    const value = junk(sid);
    expect(jar.refreshCandidates(header(`0.${sid}`, [value]))).toEqual({ sessionId: null, candidates: [] });
  });
});

describe("verifiedCandidates", () => {
  let key: CryptoKey;
  const sid = newSessionId();
  const uat = `1790000000.${sid}`;

  beforeAll(async () => {
    key = await importHmacKey(randomBytes(32));
  });

  /** Route code's use of the result (REQ-0081 H4, H5): a storage call only with a candidate. */
  async function route(cookieHeader: string): Promise<{ result: VerifiedRefresh; storage: ReturnType<typeof vi.fn> }> {
    const storage = vi.fn();
    const result = await jar.verifiedCandidates(cookieHeader, key);
    if (result.candidates.length > 0) storage(result.sessionId, result.candidates);
    return { result, storage };
  }

  it.each([0, 1, 50])("returns an empty list for %i junk values carrying the session id, with no storage call", async (count) => {
    const { result, storage } = await route(header(uat, Array.from({ length: count }, () => junk(sid))));
    expect(result).toEqual({ sessionId: null, candidates: [] });
    expect(storage).not.toHaveBeenCalled();
  });

  it.each([0, 5, 50])("keeps the real token as its only entry behind %i junk values", async (count) => {
    const real = await refreshToken(key, sid, 3, newNonce());
    const expected = await verifyRefresh(key, real, sid);
    const { result, storage } = await route(header(uat, [...Array.from({ length: count }, () => junk(sid)), real]));
    expect(result).toEqual({ sessionId: sid, candidates: [expected] });
    expect(storage).toHaveBeenCalledTimes(1);
    expect(storage).toHaveBeenCalledWith(sid, [expected]);
  });

  it("keeps one entry for the real token sent twice, at its first position", async () => {
    const first = await refreshToken(key, sid, 4, newNonce());
    const second = await refreshToken(key, sid, 4, newNonce());
    const { result } = await route(header(uat, [first, junk(sid), second, first]));
    expect(result.candidates).toEqual([await verifyRefresh(key, first, sid), await verifyRefresh(key, second, sid)]);
  });

  it("returns no candidate for a valid old token of another live session sent with the victim's uat", async () => {
    const otherToken = await refreshToken(key, newSessionId(), 0, newNonce());
    const { result, storage } = await route(header(uat, [otherToken]));
    expect(result).toEqual({ sessionId: null, candidates: [] });
    expect(storage).not.toHaveBeenCalled();
  });

  it("returns no candidate for another session's real token relabelled with the uat session id", async () => {
    const sessionB = await refreshToken(key, newSessionId(), 0, newNonce());
    const relabelled = `${sid}${sessionB.slice(sessionB.indexOf("."))}`;
    // It passes the prefix filter, so verifyRefresh's sid and MAC check is what refuses it.
    expect(jar.refreshCandidates(header(uat, [relabelled])).candidates).toEqual([relabelled]);
    const { result, storage } = await route(header(uat, [relabelled]));
    expect(result).toEqual({ sessionId: null, candidates: [] });
    expect(storage).not.toHaveBeenCalled();
  });

  it("returns no candidate for a real token signed with another key", async () => {
    const forged = await refreshToken(await importHmacKey(randomBytes(32)), sid, 0, newNonce());
    expect((await route(header(uat, [forged]))).result).toEqual({ sessionId: null, candidates: [] });
  });

  it("returns no candidate with uat 0 or a malformed uat, even beside the real token", async () => {
    const real = await refreshToken(key, sid, 0, newNonce());
    for (const bad of ["0", `x.${sid}`, null]) {
      const { result, storage } = await route(header(bad, [real]));
      expect(result).toEqual({ sessionId: null, candidates: [] });
      expect(storage).not.toHaveBeenCalled();
    }
  });
});

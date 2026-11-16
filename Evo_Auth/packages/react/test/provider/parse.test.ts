// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 TST-0017
// TST-0017's parsing cases: the token payload the provider reads, the uat cookie's strict form and the query without the
// loop-guard marker.

import { describe, expect, it } from "vitest";

import { searchWithoutMarker, uatSession } from "../../src/provider/browser.js";
import { decodeAccessToken, readClaims, timeToken } from "../../src/provider/token.js";

const SID = "Ab0_-".repeat(4) + "zz";
const part = (value: unknown): string => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const jwt = (payload: unknown): string => `${part({ alg: "ES256" })}.${part(payload)}.c2lnbmF0dXJl`;

const RECEIVED = 1_000_000;

describe("decodeAccessToken", () => {
  it("reads sub, sid, iat, exp, name and picture, and times the token with the one formula", () => {
    const value = jwt({ sub: "user_a", sid: SID, iat: 1_799_999_700, exp: 1_800_000_000, name: "Zoë", picture: "https://img.example/a.png" });
    // Received at its iat on a clock 7 seconds ahead of the server's: both terms give receipt plus the life.
    const received = 1_799_999_700_000 + 7_000;
    expect(decodeAccessToken(value, received, 7_000)).toEqual({
      value,
      sub: "user_a",
      sid: SID,
      iat: 1_799_999_700,
      exp: 1_800_000_000,
      deadline: received + 300_000,
      name: "Zoë",
      picture: "https://img.example/a.png",
      organization: null,
      verifiedAt: null,
    });
  });

  it("reads vat, the last confirmation of identity, in whole seconds, and none from a vat that is not", () => {
    const base = { sub: "u", sid: SID, iat: 1, exp: 1 };
    expect(decodeAccessToken(jwt({ ...base, vat: 1_799_999_000 }), 1_000, 0)?.verifiedAt).toBe(1_799_999_000);
    for (const vat of [undefined, "1799999000", -1, 1.5, null]) expect(decodeAccessToken(jwt({ ...base, vat }), 1_000, 0)?.verifiedAt).toBeNull();
  });

  it("falls back to an empty name and a null picture when they are not strings", () => {
    expect(decodeAccessToken(jwt({ sub: "u", sid: SID, iat: 1, exp: 1 }), 1_000, 0)).toMatchObject({ name: "", picture: null, deadline: 1_000 });
  });

  it("reads the active organisation from o as { id, slug, role }, and none from a malformed o", () => {
    const base = { sub: "u", sid: SID, iat: 1, exp: 1 };
    expect(decodeAccessToken(jwt({ ...base, o: { id: "org_1", slg: "harbour", rol: "admin" } }), 1_000, 0)?.organization).toEqual({ id: "org_1", slug: "harbour", role: "admin" });
    for (const o of ["org_1", null, [], { id: "org_1", slg: "harbour" }, { id: "", slg: "harbour", rol: "admin" }, { id: 1, slg: "harbour", rol: "admin" }]) {
      expect(decodeAccessToken(jwt({ ...base, o }), 1_000, 0)?.organization).toBeNull();
    }
  });

  it.each([
    ["not a string", 42],
    ["two parts", `${part({})}.${part({ sub: "u", sid: SID, iat: 1, exp: 1 })}`],
    ["four parts", `${jwt({ sub: "u", sid: SID, iat: 1, exp: 1 })}.x`],
    ["an empty signature", `${part({})}.${part({ sub: "u", sid: SID, iat: 1, exp: 1 })}.`],
    ["a payload outside base64url", `${part({})}.e30=.c2ln`],
    ["a payload that is not JSON", `${part({})}.${part("not json")}.c2ln`],
    ["a payload that is not UTF-8", `${part({})}.${Buffer.from([0xff, 0xfe]).toString("base64url")}.c2ln`],
    ["an array payload", jwt([1, 2])],
    ["a missing sub", jwt({ sid: SID, iat: 1, exp: 1 })],
    ["an empty sub", jwt({ sub: "", sid: SID, iat: 1, exp: 1 })],
    ["a numeric sid", jwt({ sub: "u", sid: 5, iat: 1, exp: 1 })],
    ["a missing exp", jwt({ sub: "u", sid: SID, iat: 1 })],
    ["a fractional exp", jwt({ sub: "u", sid: SID, iat: 1, exp: 1.5 })],
    ["a string exp", jwt({ sub: "u", sid: SID, iat: 1, exp: "1" })],
    ["a negative exp", jwt({ sub: "u", sid: SID, iat: 0, exp: -1 })],
    ["a missing iat", jwt({ sub: "u", sid: SID, exp: 100 })],
    ["a fractional iat", jwt({ sub: "u", sid: SID, iat: 1.5, exp: 100 })],
    ["a string iat", jwt({ sub: "u", sid: SID, iat: "1", exp: 100 })],
    ["an iat later than exp", jwt({ sub: "u", sid: SID, iat: 101, exp: 100 })],
  ])("refuses %s", (_label, value) => {
    expect(decodeAccessToken(value, RECEIVED, 0)).toBeNull();
    expect(readClaims(value)).toBeNull();
  });
});

describe("timeToken", () => {
  // Minted at 1,000 s on the server's clock with a 300-second life.
  const claims = readClaims(jwt({ sub: "u", sid: SID, iat: 1_000, exp: 1_300 }));
  if (claims === null) throw new Error("fixture does not decode");

  it("for an own POST, whose offset comes from this token, both terms are equal", () => {
    for (const offset of [-280_000, 0, 280_000]) {
      const receivedAt = 1_000_000 + offset;
      expect(timeToken(claims, receivedAt, offset).deadline).toBe(receivedAt + 300_000);
    }
  });

  it("with no offset, is exp on the browser's clock but never later than receipt plus the life", () => {
    expect(timeToken(claims, 1_200_000, 0).deadline).toBe(1_300_000);
    expect(timeToken(claims, 900_000, 0).deadline).toBe(1_200_000);
  });

  it("for a token delivered late, is the real expiry on the browser's clock, already past", () => {
    // Delivered 400 seconds after minting on a clock 280 seconds ahead: really expired 100 seconds ago.
    const receivedAt = 1_400_000 + 280_000;
    const { deadline } = timeToken(claims, receivedAt, 280_000);
    expect(deadline).toBe(1_300_000 + 280_000);
    expect(deadline).toBeLessThan(receivedAt);
  });
});

describe("uatSession", () => {
  it("returns the session id of {signedInSeconds}.{sessionId}", () => {
    expect(uatSession(`a=1; evo_uat=1794000000.${SID}; b=2`, "evo_uat")).toBe(SID);
    expect(uatSession(`__Host-evo_uat=1794000000.${SID}`, "__Host-evo_uat")).toBe(SID);
  });

  it.each([
    ["absent", "a=1"],
    ["0", "evo_uat=0"],
    ["empty", "evo_uat="],
    ["named twice", `evo_uat=1.${SID}; evo_uat=2.${SID}`],
    ["led by a lookalike space", ` evo_uat=1.${SID}`],
    ["a different case", `EVO_UAT=1.${SID}`],
    ["seconds beyond a safe integer", `evo_uat=99999999999999999999.${SID}`],
  ])("is null when uat is %s", (_label, cookies) => {
    expect(uatSession(cookies, "evo_uat")).toBeNull();
  });

  it("ignores a lookalike name and still reads the real one", () => {
    expect(uatSession(` evo_uat=1.${"B".repeat(22)}; evo_uat=1.${SID}`, "evo_uat")).toBe(SID);
  });
});

describe("searchWithoutMarker", () => {
  it.each([
    ["?evo_hs=1", ""],
    ["?a=1&evo_hs=1", "?a=1"],
    ["?evo_hs=1&a=%20b+c&evo_hs", "?a=%20b+c"],
    ["?a=1&evo%5Fhs=1&b", "?a=1&b"],
  ])("removes every marker parameter from %s", (search, expected) => {
    expect(searchWithoutMarker(search, "evo_hs")).toBe(expected);
  });

  it.each(["", "?", "?a=1", "?evo_hsx=1", "?a=evo_hs", "?%E0%A4%A=1"])("returns null when %s carries no marker", (search) => {
    expect(searchWithoutMarker(search, "evo_hs")).toBeNull();
  });

  it("given several names, removes every parameter named any of them in one pass", () => {
    expect(searchWithoutMarker("?a=1&evo_reverified=delete&b&evo_profile=menu&evo%5Fprofile", "evo_reverified", "evo_profile")).toBe("?a=1&b");
    expect(searchWithoutMarker("?evo_profile=menu", "evo_reverified", "evo_profile")).toBe("");
    expect(searchWithoutMarker("?a=evo_profile&evo_reverifiedx=1", "evo_reverified", "evo_profile")).toBeNull();
  });
});

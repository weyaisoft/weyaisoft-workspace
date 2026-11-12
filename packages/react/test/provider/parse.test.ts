// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 TST-0017
// TST-0017's parsing cases: the token payload the provider reads, the uat cookie's strict form and the query without the
// loop-guard marker.

import { describe, expect, it } from "vitest";

import { searchWithoutMarker, uatSession } from "../../src/provider/browser.js";
import { decodeAccessToken, decodeInitialToken } from "../../src/provider/token.js";

const SID = "Ab0_-".repeat(4) + "zz";
const part = (value: unknown): string => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const jwt = (payload: unknown): string => `${part({ alg: "ES256" })}.${part(payload)}.c2lnbmF0dXJl`;

const RECEIVED = 1_000_000;

describe("decodeAccessToken", () => {
  it("reads sub, sid, iat, exp, name and picture, and times the token from receipt", () => {
    const value = jwt({ sub: "user_a", sid: SID, iat: 1_799_999_700, exp: 1_800_000_000, name: "Zoë", picture: "https://img.example/a.png" });
    expect(decodeAccessToken(value, RECEIVED)).toEqual({
      value,
      sub: "user_a",
      sid: SID,
      iat: 1_799_999_700,
      exp: 1_800_000_000,
      deadline: RECEIVED + 300_000,
      name: "Zoë",
      picture: "https://img.example/a.png",
    });
  });

  it("falls back to an empty name and a null picture when they are not strings", () => {
    expect(decodeAccessToken(jwt({ sub: "u", sid: SID, iat: 1, exp: 1 }), RECEIVED)).toMatchObject({ name: "", picture: null, deadline: RECEIVED });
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
    expect(decodeAccessToken(value, RECEIVED)).toBeNull();
    expect(decodeInitialToken(value, RECEIVED)).toBeNull();
  });
});

describe("decodeInitialToken", () => {
  const value = jwt({ sub: "u", sid: SID, iat: 1_000, exp: 1_300 });

  it("uses exp on the browser's clock when that is sooner than now plus the token's life", () => {
    expect(decodeInitialToken(value, 1_200_000)?.deadline).toBe(1_300_000);
  });

  it("never gives a deadline later than now plus the token's life", () => {
    expect(decodeInitialToken(value, 900_000)?.deadline).toBe(1_200_000);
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
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0023 REQ-0042 REQ-0043 TST-0079
// TST-0079, getAuth's part: on an unmarked GET document request with no session cookie, getAuth sends the handshake
// only for a uat the cookie module's parseUat accepts and renders every other one signed out, 0.{sid} and a repeated
// uat name included. getAuth is made with createGetAuth(config, fromEnv(env, "render")) as the app makes it.

import { beforeAll, describe, expect, it } from "vitest";
import { createCookies } from "../../src/cookies/index.js";
import { newSessionId } from "../../src/crypto/random.js";
import { fromEnv } from "../../src/secrets/index.js";
import { type GetAuth, PAGE_HEADERS, createGetAuth } from "../../src/server/index.js";
import { createTestConfig } from "../../test-support/index.js";

const APP = "https://app.example.com";
/** Document navigation headers as a browser sends them. */
const NAVIGATION = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" };
const sid = newSessionId();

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

let getAuth: GetAuth;
let uatName: string;

beforeAll(async () => {
  const test = await createTestConfig();
  getAuth = createGetAuth(test.config, fromEnv(test.env, "render"));
  uatName = createCookies(test.config).names.uat;
});

function page(cookie: string): Request {
  return new Request(`${APP}/page?tab=1`, { method: "GET", headers: { ...NAVIGATION, cookie } });
}

describe("getAuth reads uat through parseUat", () => {
  it.each(VALUES)("with uat %s", async (_label, value, accepted) => {
    const result = await getAuth(page(`${uatName}=${value}`));
    if (accepted) {
      expect(result).toEqual({
        state: "handshake",
        headers: PAGE_HEADERS,
        status: 307,
        location: `/auth/handshake?redirect=${encodeURIComponent("/page?tab=1")}`,
      });
    } else {
      expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
    }
  });

  it("with a repeated uat name renders signed out", async () => {
    const value = `1790000000.${sid}`;
    const result = await getAuth(page(`${uatName}=${value}; ${uatName}=${value}`));
    expect(result).toEqual({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
  });
});

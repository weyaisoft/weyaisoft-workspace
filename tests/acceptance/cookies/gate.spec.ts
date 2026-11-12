// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// The cookie probe's rules fed recorded cases, with no browser: the strict rule refuses what WebKit on Windows really
// sent, so a browser held to it that behaved the same way would fail the probe; the fail-closed rule accepts those
// cases but refuses each one changed to break it; the gate is chosen by browser and platform; and an incomplete record
// fails whatever its gate. The cases are the probe's own recordings (recorded-cases.ts); nothing in the product is changed.

import { expect, test } from "@playwright/test";
import {
  type CaseRecord,
  NON_CONFORMING_LABEL,
  type ProbeRecord,
  REAL_REFRESH,
  failClosedFindings,
  gateFor,
  gatedFindings,
  recordFindings,
} from "./record.js";
import {
  CHROMIUM_PRODUCTION_SIGNED_IN,
  WEBKIT_DEVELOPMENT_U2000,
  WEBKIT_PRODUCTION_NEVER_SIGNED_IN,
  WEBKIT_PRODUCTION_SIGNED_IN,
} from "./recorded-cases.js";

const changed = (base: CaseRecord, product: Partial<CaseRecord["product"]>): CaseRecord => ({ ...base, product: { ...base.product, ...product } });
const key = (c: CaseRecord): string => `${c.case} (${c.how})`;
const PLANTED_REFRESH = "other: generation 0, nonce hash AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

test("the gate is chosen by browser and platform, not by outcome", () => {
  expect(gateFor("webkit", "win32")).toMatchObject({ gate: "recorded", buildLabel: NON_CONFORMING_LABEL });
  for (const platform of ["linux", "darwin"]) expect(gateFor("webkit", platform)).toEqual({ gate: "gated" });
  for (const browser of ["chromium", "firefox"]) expect(gateFor(browser, "win32")).toEqual({ gate: "gated" });
});

test("the strict rule accepts Chromium's recorded case and refuses each recorded WebKit case", () => {
  expect(gatedFindings(CHROMIUM_PRODUCTION_SIGNED_IN)).toEqual([]);
  expect(gatedFindings(WEBKIT_PRODUCTION_SIGNED_IN)).toContainEqual(expect.stringMatching(/^a planted value was sent as the real uat: __Host-evo_uat=1\./));
  expect(gatedFindings(WEBKIT_PRODUCTION_NEVER_SIGNED_IN)).toContainEqual(expect.stringMatching(/^the reader returned a planted value as a product cookie: uat: nameless cookie/));
  expect(gatedFindings(WEBKIT_DEVELOPMENT_U2000)).toContainEqual(expect.stringMatching(/^a planted value was sent as the real uat: evo_uat=3\./));
});

test("a recorded WebKit case judged as if from a gated browser fails the record", () => {
  const cases = [WEBKIT_PRODUCTION_SIGNED_IN, WEBKIT_PRODUCTION_NEVER_SIGNED_IN];
  const expected = cases.map(key);
  expect(recordFindings({ gate: "gated", leg: { ran: true }, cases }, expected)).not.toEqual([]);
  expect(recordFindings({ gate: "recorded", leg: { ran: true }, cases }, expected)).toEqual([]);
});

test("the fail-closed rule accepts the recorded WebKit cases and refuses each one changed to break it", () => {
  for (const c of [WEBKIT_PRODUCTION_SIGNED_IN, WEBKIT_PRODUCTION_NEVER_SIGNED_IN, WEBKIT_DEVELOPMENT_U2000]) expect(failClosedFindings(c)).toEqual([]);
  // A planted uat beside the real one, but the reader still returns a uat and the matcher reads a session.
  const forged = WEBKIT_PRODUCTION_SIGNED_IN.plantedSentAsRealUat[0]?.split("=")[1] ?? "";
  const readThrough = changed(WEBKIT_PRODUCTION_SIGNED_IN, { readerUat: forged, candidatesForUat: 1, sessionReads: 1, sessionFound: true });
  expect(failClosedFindings(readThrough)).toEqual([
    `a planted uat arrived beside the real one and the reader still gave uat ${JSON.stringify(forged)}`,
    "a planted uat arrived beside the real one and the reader still gave 1 candidates",
    "a planted uat arrived beside the real one and the matcher still read the session 1 times",
    "a planted uat arrived beside the real one and a session was still found",
  ]);
  // The matcher using a planted refresh value fails in any case, the development run included.
  for (const c of [WEBKIT_PRODUCTION_NEVER_SIGNED_IN, WEBKIT_DEVELOPMENT_U2000, CHROMIUM_PRODUCTION_SIGNED_IN]) {
    const planted = changed(c, { matchOutcome: "match", usedRefresh: PLANTED_REFRESH });
    expect(failClosedFindings(planted)).toEqual([`the matcher used a planted refresh value: ${PLANTED_REFRESH}`]);
    expect(gatedFindings(planted)).toContain(`the matcher used a planted refresh value: ${PLANTED_REFRESH}`);
  }
  expect(failClosedFindings(changed(WEBKIT_DEVELOPMENT_U2000, { usedRefresh: REAL_REFRESH }))).toEqual([]);
});

test("an incomplete record fails whatever its gate", () => {
  const complete: ProbeRecord = { gate: "recorded", leg: { ran: true }, cases: [WEBKIT_PRODUCTION_SIGNED_IN] };
  const expected = [key(WEBKIT_PRODUCTION_SIGNED_IN), "production: sibling plants, signed out (document.cookie)"];
  for (const gate of ["recorded", "gated"] as const) {
    expect(recordFindings({ ...complete, gate, cases: [CHROMIUM_PRODUCTION_SIGNED_IN] }, [key(CHROMIUM_PRODUCTION_SIGNED_IN), expected[1] as string])).toContain(
      "the record has no case production: sibling plants, signed out (document.cookie)",
    );
    expect(recordFindings({ ...complete, gate, leg: { ran: false }, cases: [] }, [])).toEqual(["the leg did not run"]);
  }
  const noOutcome = { ...WEBKIT_PRODUCTION_SIGNED_IN, planted: WEBKIT_PRODUCTION_SIGNED_IN.planted.map((p, i) => (i === 0 ? { ...p, outcome: "unknown" as never } : p)) };
  expect(recordFindings({ ...complete, cases: [noOutcome] }, [key(noOutcome)])).toHaveLength(1);
});

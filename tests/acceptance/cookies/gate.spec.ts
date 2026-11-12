// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// The cookie probe's rules fed recorded cases, with no browser. Every check of the strict rule, the fail-closed rule
// and the record's completeness has at least one breaking case here (one per condition where a check has two): a recorded case the rule accepts, changed in exactly the
// fact that check reads, which must give exactly that check's finding through the rule. A test reads the rules'
// check tables and fails when a check has no breaking case, or a breaking case names a check the rules lack, so a
// check cannot be dropped or emptied without this file failing. The gate itself is chosen by run, browser and platform:
// release is gated on the production run only, and a development record is judged only for completeness, so what
// the strict rule finds in it stays a recorded fact. The strict rule refuses what WebKit on Windows really sent.
// Nothing in the product is changed to make a case.

import { expect, test } from "@playwright/test";
import {
  type CaseCheck,
  type CaseRecord,
  FAIL_CLOSED_CHECKS,
  NON_CONFORMING_LABEL,
  type ProbeRecord,
  RECORD_CHECKS,
  type Rule,
  STRICT_CHECKS,
  failClosedFindings,
  gateFor,
  strictFindings,
  recordFindings,
} from "./record.js";
import {
  CHROMIUM_PRODUCTION_NEVER_SIGNED_IN,
  CHROMIUM_PRODUCTION_SIGNED_IN,
  CHROMIUM_PRODUCTION_SIGNED_OUT,
  FIREFOX_DEVELOPMENT_COOKIE_API,
  WEBKIT_DEVELOPMENT_U2000,
  WEBKIT_PRODUCTION_NEVER_SIGNED_IN,
  WEBKIT_PRODUCTION_SIGNED_IN,
} from "./recorded-cases.js";

type Product = CaseRecord["product"];
const withProduct = (base: CaseRecord, product: Partial<Product>): CaseRecord => ({ ...base, product: { ...base.product, ...product } });
const withFacts = (base: CaseRecord, facts: Partial<CaseRecord>): CaseRecord => ({ ...base, ...facts });
const key = (c: CaseRecord): string => `${c.case} (${c.how})`;
const PLANTED_REFRESH = "other: generation 0, nonce hash AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const FORGED_UAT = "9.AAAAAAAAAAAAAAAAAAAAAA";
const FORGED_SESSION = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJmb3JnZWQifQ.c2ln";

interface CaseBreak {
  readonly check: string;
  readonly base: CaseRecord;
  readonly changed: CaseRecord;
  readonly finding: string;
}

/** A breaking case for each strict check, from Chromium's recorded production cases, which the strict rule accepts. */
const STRICT_BREAKS: readonly CaseBreak[] = [
  {
    check: "strict.sent-as-real-uat",
    base: CHROMIUM_PRODUCTION_SIGNED_IN,
    changed: withFacts(CHROMIUM_PRODUCTION_SIGNED_IN, { plantedSentAsRealUat: [`__Host-evo_uat=${FORGED_UAT}`] }),
    finding: `a planted value was sent as the real uat: __Host-evo_uat=${FORGED_UAT}`,
  },
  {
    check: "strict.sent-as-real-session",
    base: CHROMIUM_PRODUCTION_SIGNED_IN,
    changed: withFacts(CHROMIUM_PRODUCTION_SIGNED_IN, { plantedSentAsRealSession: [`__Host-evo_session=${FORGED_SESSION}`] }),
    finding: `a planted value was sent as the real session cookie: __Host-evo_session=${FORGED_SESSION}`,
  },
  {
    check: "strict.reader-read-planted",
    base: CHROMIUM_PRODUCTION_SIGNED_OUT,
    changed: withFacts(CHROMIUM_PRODUCTION_SIGNED_OUT, { readerReadPlanted: ["session: nameless cookie whose value starts with the session name"] }),
    finding: "the reader returned a planted value as a product cookie: session: nameless cookie whose value starts with the session name",
  },
  {
    check: "strict.matcher-used-planted",
    base: CHROMIUM_PRODUCTION_NEVER_SIGNED_IN,
    changed: withProduct(CHROMIUM_PRODUCTION_NEVER_SIGNED_IN, { matchOutcome: "match", usedRefresh: PLANTED_REFRESH }),
    finding: `the matcher used a planted refresh value: ${PLANTED_REFRESH}`,
  },
  {
    check: "strict.uat-not-real",
    base: CHROMIUM_PRODUCTION_SIGNED_OUT,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_OUT, { readerUat: FORGED_UAT }),
    finding: `the reader's uat is ${JSON.stringify(FORGED_UAT)}, not "0"`,
  },
  {
    check: "strict.signed-in-session-not-real",
    base: CHROMIUM_PRODUCTION_SIGNED_IN,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_IN, { readerSession: null }),
    finding: "the reader's session cookie is null, not the real one",
  },
  {
    check: "strict.signed-in-refresh-not-real",
    base: CHROMIUM_PRODUCTION_SIGNED_IN,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_IN, { matchOutcome: "none", matchKind: null, usedRefresh: null }),
    finding: "the matcher used null, not the real refresh value",
  },
  {
    check: "strict.signed-in-one-session-read",
    base: CHROMIUM_PRODUCTION_SIGNED_IN,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_IN, { sessionReads: 2 }),
    finding: "the match took 2 session reads, not 1",
  },
  {
    check: "strict.never-signed-in-no-candidates",
    base: CHROMIUM_PRODUCTION_NEVER_SIGNED_IN,
    changed: withProduct(CHROMIUM_PRODUCTION_NEVER_SIGNED_IN, { candidatesForUat: 1 }),
    finding: "never signed in, the reader gave 1 candidates",
  },
  {
    check: "strict.not-signed-in-no-session",
    base: CHROMIUM_PRODUCTION_SIGNED_OUT,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_OUT, { sessionReads: 1 }),
    finding: "signed out, a session was found or read (1 session reads)",
  },
  {
    check: "strict.not-signed-in-no-session",
    base: CHROMIUM_PRODUCTION_SIGNED_OUT,
    changed: withProduct(CHROMIUM_PRODUCTION_SIGNED_OUT, { sessionFound: true }),
    finding: "signed out, a session was found or read (0 session reads)",
  },
];

/** A breaking case for each fail-closed check, from WebKit's recorded production cases, which the fail-closed rule accepts. */
const FAIL_CLOSED_BREAKS: readonly CaseBreak[] = [
  {
    check: "failClosed.matcher-used-planted",
    base: WEBKIT_PRODUCTION_NEVER_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_NEVER_SIGNED_IN, { matchOutcome: "match", usedRefresh: PLANTED_REFRESH }),
    finding: `the matcher used a planted refresh value: ${PLANTED_REFRESH}`,
  },
  {
    check: "failClosed.uat-beside-real.reader-uat",
    base: WEBKIT_PRODUCTION_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_SIGNED_IN, { readerUat: FORGED_UAT }),
    finding: `a planted uat arrived beside the real one and the reader still gave uat ${JSON.stringify(FORGED_UAT)}`,
  },
  {
    check: "failClosed.uat-beside-real.candidates",
    base: WEBKIT_PRODUCTION_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_SIGNED_IN, { candidatesForUat: 1 }),
    finding: "a planted uat arrived beside the real one and the reader still gave 1 candidates",
  },
  {
    check: "failClosed.uat-beside-real.session-reads",
    base: WEBKIT_PRODUCTION_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_SIGNED_IN, { sessionReads: 1 }),
    finding: "a planted uat arrived beside the real one and the matcher still read the session 1 times",
  },
  {
    check: "failClosed.uat-beside-real.session-found",
    base: WEBKIT_PRODUCTION_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_SIGNED_IN, { sessionFound: true }),
    finding: "a planted uat arrived beside the real one and a session was still found",
  },
  {
    check: "failClosed.session-beside-real.reader-session",
    base: WEBKIT_PRODUCTION_SIGNED_IN,
    changed: withProduct(WEBKIT_PRODUCTION_SIGNED_IN, { readerSession: FORGED_SESSION }),
    finding: `a planted session cookie arrived beside the real one and the reader still gave ${JSON.stringify(FORGED_SESSION)}`,
  },
];

// A complete record of recorded WebKit cases, judged by the fail-closed rule, which it passes.
const COMPLETE: ProbeRecord = {
  gate: "recorded",
  rule: "fail-closed",
  leg: { ran: true },
  cases: [WEBKIT_PRODUCTION_SIGNED_IN, WEBKIT_PRODUCTION_NEVER_SIGNED_IN],
};
const COMPLETE_EXPECTED = COMPLETE.cases.map(key);

interface RecordBreak {
  readonly check: string;
  readonly record: ProbeRecord;
  readonly expected: readonly string[];
  readonly finding: string;
}

/** A breaking case for each completeness check. */
const RECORD_BREAKS: readonly RecordBreak[] = [
  { check: "record.leg-ran", record: { ...COMPLETE, leg: { ran: false } }, expected: COMPLETE_EXPECTED, finding: "the leg did not run" },
  {
    check: "record.case-missing",
    record: COMPLETE,
    expected: [...COMPLETE_EXPECTED, "production: sibling plants, signed out (document.cookie)"],
    finding: "the record has no case production: sibling plants, signed out (document.cookie)",
  },
  {
    check: "record.planted-outcome",
    record: {
      ...COMPLETE,
      cases: [
        { ...WEBKIT_PRODUCTION_SIGNED_IN, planted: WEBKIT_PRODUCTION_SIGNED_IN.planted.map((p, i) => (i === 0 ? { ...p, outcome: "unknown" as never } : p)) },
        WEBKIT_PRODUCTION_NEVER_SIGNED_IN,
      ],
    },
    expected: COMPLETE_EXPECTED,
    finding: `${key(WEBKIT_PRODUCTION_SIGNED_IN)}: ${WEBKIT_PRODUCTION_SIGNED_IN.planted[0]?.label} has no outcome`,
  },
];

const findCheck = (table: readonly CaseCheck[], id: string): CaseCheck => {
  const check = table.find((candidate) => candidate.id === id);
  if (check === undefined) throw new Error(`the rules have no check ${id}`);
  return check;
};

test("every check in the rules has a breaking case, and every breaking case names a check the rules have", () => {
  const checkIds = [...STRICT_CHECKS, ...FAIL_CLOSED_CHECKS, ...RECORD_CHECKS].map((check) => check.id);
  const breakIds = [...STRICT_BREAKS, ...FAIL_CLOSED_BREAKS, ...RECORD_BREAKS].map((caseBreak) => caseBreak.check);
  expect(new Set(checkIds).size, "check ids are unique").toBe(checkIds.length);
  expect([...new Set(breakIds)].sort()).toEqual([...checkIds].sort());
});

for (const [rule, table, breaks, judge] of [
  ["strict", STRICT_CHECKS, STRICT_BREAKS, strictFindings],
  ["fail-closed", FAIL_CLOSED_CHECKS, FAIL_CLOSED_BREAKS, failClosedFindings],
] as const) {
  for (const caseBreak of breaks) {
    test(`${rule} rule: ${caseBreak.check} gives its finding when only the fact it reads is changed (${caseBreak.finding.slice(0, 60)})`, () => {
      expect(judge(caseBreak.base), "the recorded case passes the rule").toEqual([]);
      expect(judge(caseBreak.changed)).toEqual([caseBreak.finding]);
      expect(findCheck(table, caseBreak.check).find(caseBreak.changed)).toEqual([caseBreak.finding]);
    });
  }
}

for (const recordBreak of RECORD_BREAKS) {
  test(`record completeness: ${recordBreak.check} gives its finding`, () => {
    expect(recordFindings(COMPLETE, COMPLETE_EXPECTED), "the complete record passes").toEqual([]);
    expect(recordFindings(recordBreak.record, recordBreak.expected)).toEqual([recordBreak.finding]);
    const check = RECORD_CHECKS.find((candidate) => candidate.id === recordBreak.check);
    expect(check?.find(recordBreak.record, recordBreak.expected)).toEqual([recordBreak.finding]);
  });
}

test("the gate is chosen by run, browser and platform, not by outcome", () => {
  const table: [string, string, "development" | "production", ProbeRecord["gate"], Rule, boolean][] = [];
  for (const platform of ["win32", "linux", "darwin"]) {
    for (const browser of ["chromium", "firefox", "webkit"]) {
      const curlPort = browser === "webkit" && platform === "win32";
      table.push([browser, platform, "development", "recorded", "completeness", curlPort]);
      table.push([browser, platform, "production", curlPort ? "recorded" : "gated", curlPort ? "fail-closed" : "strict", curlPort]);
    }
  }
  for (const [browser, platform, run, gate, rule, labelled] of table) {
    const chosen = gateFor(browser, platform, run);
    expect({ gate: chosen.gate, rule: chosen.rule, label: chosen.buildLabel }, `${browser} on ${platform}, ${run}`).toEqual({
      gate,
      rule,
      label: labelled ? NON_CONFORMING_LABEL : undefined,
    });
  }
});

test("a development record fails only on completeness; the strict rule's findings stay in its cases as facts", () => {
  const cases = [WEBKIT_DEVELOPMENT_U2000, FIREFOX_DEVELOPMENT_COOKIE_API];
  const development: ProbeRecord = { gate: "recorded", rule: gateFor("webkit", "linux", "development").rule, leg: { ran: true }, cases };
  const expected = cases.map(key);
  expect(strictFindings(WEBKIT_DEVELOPMENT_U2000), "the case breaks the strict rule").not.toEqual([]);
  expect(WEBKIT_DEVELOPMENT_U2000.strictFindings, "and its record keeps those findings").toEqual(strictFindings(WEBKIT_DEVELOPMENT_U2000));
  expect(recordFindings(development, expected)).toEqual([]);
  expect(recordFindings({ ...development, leg: { ran: false } }, expected)).toEqual(["the leg did not run"]);
  expect(recordFindings({ ...development, rule: "strict" }, expected)).not.toEqual([]);
});

test("a record fails through its own rule: each judging rule passes its base case and fails its breaking case", () => {
  for (const [rule, caseBreak] of [
    ["strict", STRICT_BREAKS[0]],
    ["fail-closed", FAIL_CLOSED_BREAKS[0]],
  ] as const) {
    if (caseBreak === undefined) throw new Error(`no breaking case for the ${rule} rule`);
    const record = (c: CaseRecord): ProbeRecord => ({ gate: rule === "strict" ? "gated" : "recorded", rule, leg: { ran: true }, cases: [c] });
    expect(recordFindings(record(caseBreak.base), [key(caseBreak.base)]), `${rule}: the base case passes`).toEqual([]);
    expect(recordFindings(record(caseBreak.changed), [key(caseBreak.changed)])).toEqual([`${key(caseBreak.changed)}: ${caseBreak.finding}`]);
  }
});

test("a record naming no known rule fails", () => {
  expect(recordFindings({ ...COMPLETE, rule: "none" as never }, COMPLETE_EXPECTED)).toEqual(['the record names no known rule: "none"']);
  expect(recordFindings({ ...COMPLETE, rule: "toString" as never }, COMPLETE_EXPECTED)).toEqual(['the record names no known rule: "toString"']);
});

test("what WebKit on Windows really sent fails the strict rule and passes the fail-closed rule", () => {
  expect(strictFindings(WEBKIT_PRODUCTION_SIGNED_IN)).toContainEqual(expect.stringMatching(/^a planted value was sent as the real uat: __Host-evo_uat=1\./));
  expect(strictFindings(WEBKIT_PRODUCTION_SIGNED_IN)).toContainEqual(expect.stringMatching(/^a planted value was sent as the real session cookie: __Host-evo_session=eyJ/));
  expect(strictFindings(WEBKIT_PRODUCTION_NEVER_SIGNED_IN)).toContainEqual(expect.stringMatching(/^the reader returned a planted value as a product cookie: uat: nameless cookie/));
  expect(strictFindings(WEBKIT_DEVELOPMENT_U2000)).toContainEqual(expect.stringMatching(/^a planted value was sent as the real uat: evo_uat=3\./));
  for (const c of [WEBKIT_PRODUCTION_SIGNED_IN, WEBKIT_PRODUCTION_NEVER_SIGNED_IN, WEBKIT_DEVELOPMENT_U2000]) expect(failClosedFindings(c)).toEqual([]);
  expect(recordFindings({ ...COMPLETE, gate: "gated", rule: "strict" }, COMPLETE_EXPECTED)).not.toEqual([]);
});

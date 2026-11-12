// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// How the cookie probe derives a case's facts, checked without a browser: recorded Chromium, Firefox and WebKit cases
// rebuilt from their recorded Cookie header bytes and planted lists give back the facts that were recorded, and
// headerPairs, foreignValuesUnderName, classify and caseRecord are checked on the byte forms the three browsers
// really sent: Chromium's two-byte U+00A0, Firefox's single byte, WebKit's double-encoded names, the nameless cookie
// sent with and without its leading "=", and a planted value under a product name beside the real one.

import { expect, test } from "@playwright/test";
import {
  type CaseRecord,
  DEV_NAMES,
  type Echo,
  PROD_NAMES,
  type Plant,
  type PlantMethod,
  REAL_REFRESH,
  REAL_SESSION,
  type StoredCookie,
  caseRecord,
  classify,
  escapeBytes,
  foreignValuesUnderName,
  headerPairs,
  unescapeBytes,
} from "./record.js";
import * as recorded from "./recorded-cases.js";

/** The inputs caseRecord took, recovered from what a recorded case holds. */
function rebuild(c: CaseRecord): CaseRecord {
  const names = c.run === "production" ? PROD_NAMES : DEV_NAMES;
  const productNames = new Set([names.session, names.refresh, names.uat]);
  const plants: Plant[] = c.planted.map((p) => ({
    label: p.label,
    name: p.name,
    value: p.value,
    path: p.path,
    domain: p.domain,
    secure: p.domain !== null,
    how: p.how,
    exactProductName: productNames.has(p.name),
  }));
  const plantErrors = new Map<Plant, string>();
  c.planted.forEach((p, i) => {
    if (p.plantError !== undefined) plantErrors.set(plants[i] as Plant, p.plantError);
  });
  const stored: StoredCookie[] = c.planted.flatMap((p) =>
    p.storedAs === null ? [] : [{ ...p.storedAs, value: p.name === "" && p.storedAs.name !== "" ? p.value.slice(p.storedAs.name.length + 1) : p.value }],
  );
  const valueOf = (shown: string): string => (shown.startsWith("planted: ") ? (c.planted.find((p) => `planted: ${p.label}` === shown)?.value ?? shown) : shown);
  const echo: Echo = {
    path: c.request.slice("GET ".length),
    cookieHeaderLines: c.cookieHeaderLines,
    cookieHeaderBase64: c.cookieHeader === null ? null : Buffer.from(unescapeBytes(c.cookieHeader)).toString("base64"),
    reader: {
      session: c.product.readerSession,
      uat: c.product.readerUat,
      refresh: c.product.readerRefresh.map(valueOf),
      candidatesForUat: c.product.candidatesForUat,
      verifiedCandidates: c.product.verifiedCandidates,
      sessionId: null,
    },
    match: c.product.matchOutcome === null ? null : { outcome: c.product.matchOutcome, kind: c.product.matchKind, usedRefresh: c.product.usedRefresh },
    sessionFound: c.product.sessionFound,
    sessionReads: c.product.sessionReads,
    userReads: c.product.userReads,
  };
  return caseRecord({
    label: c.case,
    run: c.run,
    state: c.state,
    how: c.how,
    names,
    signedInUat: c.state === "signed in" ? c.realUat : null,
    plants,
    plantErrors,
    stored,
    echo,
  });
}

for (const [name, c] of Object.entries(recorded)) {
  test(`${name} rebuilt from its recorded header and planted list gives back its recorded facts`, () => {
    expect(c.cookieHeader === null || escapeBytes(unescapeBytes(c.cookieHeader)) === c.cookieHeader).toBe(true);
    expect(rebuild(c)).toEqual(c);
  });
}

const bytes = (escaped: string): Uint8Array => unescapeBytes(escaped);
const SID = "AAAAAAAAAAAAAAAAAAAAAA";
const plant = (label: string, name: string, value: string, how: PlantMethod = "Set-Cookie from the sibling host"): Plant => ({
  label,
  name,
  value,
  path: "/",
  domain: "evo-probe.test",
  secure: true,
  how,
  exactProductName: name === PROD_NAMES.uat || name === PROD_NAMES.session || name === PROD_NAMES.refresh,
});
const stored = (name: string, value: string): StoredCookie => ({ name, value, domain: ".evo-probe.test", path: "/", secure: true, httpOnly: false, sameSite: "None" });

test("headerPairs keeps each browser's bytes for a lookalike name", () => {
  // Chromium: U+00A0 as its two UTF-8 bytes.
  expect(headerPairs(bytes("\\xc2\\xa0evo_uat=1.s; evo_uat=2.s")).map((p) => [p.name, p.value, p.rawName])).toEqual([
    ["\u00a0evo_uat", "1.s", "\\xc2\\xa0evo_uat"],
    ["evo_uat", "2.s", "evo_uat"],
  ]);
  // Firefox's cookie API: U+00A0 as the single byte 0xA0, which is not UTF-8 and decodes to U+FFFD.
  const firefox = headerPairs(bytes("\\xa0evo_uat=1.s"))[0];
  expect([firefox?.name, firefox?.rawName, [...(firefox?.nameBytes ?? [])].slice(0, 2)]).toEqual(["\ufffdevo_uat", "\\xa0evo_uat", [0xa0, 0x65]]);
  // WebKit on Windows: the UTF-8 bytes read as Latin-1 and encoded again.
  expect(headerPairs(bytes("\\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.s")).map((p) => [p.name, p.rawName])).toEqual([
    ["\u00c2\u00a0__Host-evo_uat", "\\xc3\\x82\\xc2\\xa0__Host-evo_uat"],
  ]);
});

test("headerPairs splits the nameless cookie's two sent forms at the first =, and trims only space and tab", () => {
  expect(headerPairs(bytes("__Host-evo_uat=1.s")).map((p) => [p.name, p.value])).toEqual([["__Host-evo_uat", "1.s"]]);
  expect(headerPairs(bytes("=__Host-evo_uat=1.s")).map((p) => [p.name, p.value, p.raw])).toEqual([["", "__Host-evo_uat=1.s", "=__Host-evo_uat=1.s"]]);
  expect(headerPairs(bytes(" \ta=b \t;;\\xc2\\xa0c=d; junk")).map((p) => [p.name, p.value])).toEqual([
    ["a", "b"],
    ["\u00a0c", "d"],
    ["", "junk"],
  ]);
});

test("foreignValuesUnderName matches the product name byte for byte and leaves out the real value", () => {
  const pairs = headerPairs(
    bytes(`__Host-evo_uat=17.${SID}; __Host-evo_uat=1.${SID}; \\xc2\\xa0__Host-evo_uat=2.${SID}; __host-evo_uat=3.${SID}; =__Host-evo_uat=4.${SID}`),
  );
  expect(foreignValuesUnderName(pairs, PROD_NAMES.uat, `17.${SID}`)).toEqual([`__Host-evo_uat=1.${SID}`]);
  expect(foreignValuesUnderName(pairs, PROD_NAMES.uat, null)).toEqual([`__Host-evo_uat=17.${SID}`, `__Host-evo_uat=1.${SID}`]);
  expect(foreignValuesUnderName(pairs, PROD_NAMES.session, REAL_SESSION)).toEqual([]);
});

test("classify finds the nameless cookie in both sent forms and a lookalike under the name it was sent as", () => {
  const nameless = plant("nameless", "", `__Host-evo_uat=1.${SID}`);
  const listed = [stored("", `__Host-evo_uat=1.${SID}`)];
  // Sent without the leading "=", beside the real uat: only the planted pair is attributed to it.
  const besideReal = classify(nameless, listed, headerPairs(bytes(`__Host-evo_uat=17.${SID}; __Host-evo_uat=1.${SID}`)));
  expect([besideReal.outcome, besideReal.sentAs, besideReal.storedAs?.name]).toEqual(["stored and sent", [`__Host-evo_uat=1.${SID}`], ""]);
  // Sent with the leading "=": an empty name carrying the whole value.
  expect(classify(nameless, listed, headerPairs(bytes(`=__Host-evo_uat=1.${SID}`))).sentAs).toEqual([""]);
  expect(classify(nameless, listed, []).outcome).toBe("stored and not sent");
  const refused = classify(nameless, [], [], "refused by the store");
  expect([refused.outcome, refused.plantError]).toEqual(["refused", "refused by the store"]);
  const lookalike = plant("U+00A0 + uat name", "\u00a0__Host-evo_uat", `3.${SID}`);
  const webkit = classify(lookalike, [stored("\u00c2\u00a0__Host-evo_uat", `3.${SID}`)], headerPairs(bytes(`\\xc3\\x82\\xc2\\xa0__Host-evo_uat=3.${SID}`)));
  expect([webkit.outcome, webkit.sentAs, webkit.storedAs?.name]).toEqual(["stored and sent", ["\\xc3\\x82\\xc2\\xa0__Host-evo_uat"], "\u00c2\u00a0__Host-evo_uat"]);
});

function echoOf(header: string, reader: Partial<Echo["reader"]>): Echo {
  return {
    path: "/auth/probe",
    cookieHeaderLines: 1,
    cookieHeaderBase64: Buffer.from(bytes(header)).toString("base64"),
    reader: { session: null, uat: null, refresh: [], candidatesForUat: 0, verifiedCandidates: 0, sessionId: null, ...reader },
    match: null,
    sessionFound: false,
    sessionReads: 0,
    userReads: 0,
  };
}

test("caseRecord marks a planted uat and session cookie sent beside the real ones, and what the reader read", () => {
  const plants = [
    plant("nameless uat", "", `__Host-evo_uat=1.${SID}`),
    plant("nameless session", "", "__Host-evo_session=forged.token.value"),
    plant("U+00A0 + uat name", "\u00a0__Host-evo_uat", `2.${SID}`),
  ];
  const header = `__Host-evo_session=${REAL_SESSION}; __Host-evo_session=forged.token.value; __Host-evo_uat=17.${SID}; __Host-evo_uat=1.${SID}; \\xc2\\xa0__Host-evo_uat=2.${SID}`;
  const signedIn = caseRecord({
    label: "case",
    run: "production",
    state: "signed in",
    how: "Set-Cookie from the sibling host",
    names: PROD_NAMES,
    signedInUat: `17.${SID}`,
    plants,
    plantErrors: new Map(),
    stored: [],
    echo: echoOf(header, {}),
  });
  expect([signedIn.realUatSent, signedIn.realSessionSent, signedIn.plantedSentAsRealUat, signedIn.plantedSentAsRealSession, signedIn.readerReadPlanted]).toEqual([
    true,
    true,
    [`__Host-evo_uat=1.${SID}`],
    ["__Host-evo_session=forged.token.value"],
    [],
  ]);
  const junk = `${SID}.0.${"B".repeat(43)}.${"C".repeat(43)}`;
  const refreshPlants = [...plants, plant("lookalike refresh", "\u00a0__Secure-evo_refresh", `${SID}.0.${"D".repeat(43)}.${"E".repeat(43)}`), plant("duplicate", PROD_NAMES.refresh, junk)];
  const neverSignedIn = caseRecord({
    label: "case",
    run: "production",
    state: "never signed in",
    how: "Set-Cookie from the sibling host",
    names: PROD_NAMES,
    signedInUat: null,
    plants: refreshPlants,
    plantErrors: new Map(),
    stored: [],
    echo: echoOf(`__Host-evo_uat=1.${SID}; __Host-evo_session=forged.token.value`, {
      uat: `1.${SID}`,
      session: "forged.token.value",
      refresh: [junk, `${SID}.0.${"D".repeat(43)}.${"E".repeat(43)}`, REAL_REFRESH, "unknown"],
    }),
  });
  expect([neverSignedIn.realUat, neverSignedIn.realUatSent, neverSignedIn.plantedSentAsRealUat, neverSignedIn.readerReadPlanted]).toEqual([
    null,
    false,
    [`__Host-evo_uat=1.${SID}`],
    ["uat: nameless uat", "session: nameless session", "refresh: lookalike refresh", "refresh: a value that is neither real nor planted: unknown"],
  ]);
});

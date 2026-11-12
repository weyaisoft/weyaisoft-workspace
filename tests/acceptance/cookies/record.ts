// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// What the cookie probe records (TST-0072) and the rules it is judged by. For each planted cookie: how it was planted,
// what the browser stored, and what it sent, classified from the raw bytes of the Cookie header the probe server
// received. Planted values are unique within a case, so a sent pair is matched to its planted cookie by value whatever
// name the browser sent it under, and the name it was sent under is recorded byte for byte. The rules are pure
// functions of a recorded case, so a recorded case can be fed back to them to show what they accept and refuse.

import { randomBytes } from "node:crypto";

export type PlantMethod = "cookie API" | "document.cookie" | "Set-Cookie from the sibling host";
export type Outcome = "stored and sent" | "stored and not sent" | "refused";

export interface Plant {
  /** What the cookie is, for the record. */
  readonly label: string;
  /** The name exactly as planted; "" for the nameless cookie. */
  readonly name: string;
  readonly value: string;
  readonly path: string;
  /** The Domain attribute, when the cookie carries one. */
  readonly domain: string | null;
  readonly secure: boolean;
  readonly how: PlantMethod;
  /** True when the name is byte for byte the product's cookie name (a duplicate rather than a lookalike). */
  readonly exactProductName: boolean;
}

/** A cookie as Playwright's context.cookies() lists it. */
export interface StoredCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: string;
}

/** One name=value pair of a Cookie header, split as the product's reader splits it. */
export interface HeaderPair {
  readonly name: string;
  readonly value: string;
  /** The pair's bytes as received, escaped (see escapeBytes). */
  readonly raw: string;
  /** The name's bytes as received, escaped. */
  readonly rawName: string;
  readonly nameBytes: Uint8Array;
}

export interface PlantRecord {
  readonly label: string;
  readonly how: PlantMethod;
  readonly name: string;
  readonly value: string;
  readonly path: string;
  readonly domain: string | null;
  readonly outcome: Outcome;
  /** How the browser listed it, or null when it is not listed. */
  readonly storedAs: { name: string; domain: string; path: string; secure: boolean; httpOnly: boolean; sameSite: string } | null;
  /**
   * For each pair that carried it: the name it was sent under, as escaped bytes; when the pair's value is not the
   * planted value (the nameless cookie, split at its first "="), the whole pair.
   */
  readonly sentAs: readonly string[];
  /** Why planting it threw, when it did. */
  readonly plantError?: string;
}

/** Printable ASCII stays as it is; every other byte, and the backslash, is written as \xHH. */
export function escapeBytes(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte >= 0x20 && byte <= 0x7e && byte !== 0x5c ? String.fromCharCode(byte) : `\\x${byte.toString(16).padStart(2, "0")}`;
  }
  return out;
}

/** The bytes escapeBytes wrote. */
export function unescapeBytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && text[i + 1] === "x") {
      bytes.push(Number.parseInt(text.slice(i + 2, i + 4), 16));
      i += 3;
    } else {
      bytes.push(text.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

const utf8 = new TextDecoder("utf-8");

function trimSpaceTab(bytes: Uint8Array): Uint8Array {
  let start = 0;
  let end = bytes.length;
  while (start < end && (bytes[start] === 0x20 || bytes[start] === 0x09)) start++;
  while (end > start && (bytes[end - 1] === 0x20 || bytes[end - 1] === 0x09)) end--;
  return bytes.subarray(start, end);
}

/** Splits header bytes on ";", each pair at its first "=", trimming only ASCII space and tab, as the reader does. */
export function headerPairs(bytes: Uint8Array): HeaderPair[] {
  const pairs: HeaderPair[] = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] !== 0x3b) continue;
    const pair = bytes.subarray(start, i);
    start = i + 1;
    if (trimSpaceTab(pair).length === 0) continue;
    const eq = pair.indexOf(0x3d);
    const nameBytes = eq < 0 ? new Uint8Array() : trimSpaceTab(pair.subarray(0, eq));
    const valueBytes = eq < 0 ? trimSpaceTab(pair) : trimSpaceTab(pair.subarray(eq + 1));
    pairs.push({
      name: utf8.decode(nameBytes),
      value: utf8.decode(valueBytes),
      raw: escapeBytes(trimSpaceTab(pair)),
      rawName: escapeBytes(nameBytes),
      nameBytes,
    });
  }
  return pairs;
}

/** True when the pair carries this planted cookie: by its unique value, or, for the nameless cookie, its whole text. */
function carries(plant: Plant, pair: HeaderPair): boolean {
  if (pair.value === plant.value) return true;
  return plant.name === "" && `${pair.name}=${pair.value}` === plant.value;
}

function listedAs(plant: Plant, cookie: StoredCookie): boolean {
  if (cookie.value === plant.value) return true;
  return plant.name === "" && `${cookie.name}=${cookie.value}` === plant.value;
}

export function classify(plant: Plant, stored: readonly StoredCookie[], pairs: readonly HeaderPair[], plantError?: string): PlantRecord {
  const listed = stored.find((cookie) => listedAs(plant, cookie)) ?? null;
  const sentAs = pairs.filter((pair) => carries(plant, pair)).map((pair) => (pair.value === plant.value ? pair.rawName : pair.raw));
  const outcome: Outcome = sentAs.length > 0 ? "stored and sent" : listed !== null ? "stored and not sent" : "refused";
  return {
    label: plant.label,
    how: plant.how,
    name: plant.name,
    value: plant.value,
    path: plant.path,
    domain: plant.domain,
    outcome,
    storedAs:
      listed === null
        ? null
        : { name: listed.name, domain: listed.domain, path: listed.path, secure: listed.secure, httpOnly: listed.httpOnly, sameSite: listed.sameSite },
    sentAs,
    ...(plantError === undefined ? {} : { plantError }),
  };
}

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** The raw pairs whose name is byte for byte `name` and whose value is not `allowedValue` (null: every such pair). */
export function foreignValuesUnderName(pairs: readonly HeaderPair[], name: string, allowedValue: string | null): string[] {
  const nameBytes = ascii(name);
  return pairs.filter((pair) => sameBytes(pair.nameBytes, nameBytes) && pair.value !== allowedValue).map((pair) => pair.raw);
}

/** A junk refresh value carrying the session id: the token's four fields with a random nonce and a random MAC. */
export function junkRefresh(sessionId: string): string {
  return `${sessionId}.0.${randomBytes(32).toString("base64url")}.${randomBytes(32).toString("base64url")}`;
}

/** A forged access token in the JWT shape (header.payload.signature, base64url), unique per call. */
export function forgedAccessToken(): string {
  const part = (value: string): string => Buffer.from(value, "utf8").toString("base64url");
  return `${part('{"alg":"ES256","typ":"JWT"}')}.${part('{"sub":"forged"}')}.${randomBytes(64).toString("base64url")}`;
}

/** The Set-Cookie or document.cookie text of a planted cookie. */
export function cookieLine(plant: Plant): string {
  let line = `${plant.name === "" ? "" : plant.name}=${plant.value}; Path=${plant.path}`;
  if (plant.domain !== null) line += `; Domain=${plant.domain}`;
  if (plant.secure) line += "; Secure";
  return `${line}; SameSite=Lax`;
}

/**
 * JSON with every planted-cookie entry on one line and every character outside printable ASCII written as \uXXXX,
 * so lookalike names are visible in the file.
 */
export function formatRecord(record: unknown): string {
  const inline: string[] = [];
  const text = JSON.stringify(
    record,
    (key, value: unknown) => {
      if (key === "planted" && Array.isArray(value)) {
        return value.map((entry) => {
          inline.push(JSON.stringify(entry));
          return `\u0000${inline.length - 1}\u0000`;
        });
      }
      return value;
    },
    2,
  ).replace(/"\\u0000(\d+)\\u0000"/g, (_, index: string) => inline[Number(index)] as string);
  return `${text.replace(/[^\x20-\x7e\n]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// Cases and the rules they are judged by.

export const REAL_REFRESH = "<real-refresh>";
export const REAL_SESSION = "<real-session>";

/** The probe server's echo of one request. */
export interface Echo {
  readonly path: string;
  readonly cookieHeaderLines: number;
  readonly cookieHeaderBase64: string | null;
  readonly reader: {
    readonly session: string | null;
    readonly uat: string | null;
    readonly refresh: readonly string[];
    readonly candidatesForUat: number;
    readonly verifiedCandidates: number;
    readonly sessionId: string | null;
  };
  readonly match: { readonly outcome: string; readonly kind: string | null; readonly usedRefresh: string | null } | null;
  readonly sessionFound: boolean;
  readonly sessionReads: number;
  readonly userReads: number;
}

export interface Names {
  readonly session: string;
  readonly refresh: string;
  readonly uat: string;
}

/** The product's cookie names in the development cookie mode and in production, for the prefix evo. */
export const DEV_NAMES: Names = { session: "evo_session", refresh: "evo_refresh", uat: "evo_uat" };
export const PROD_NAMES: Names = { session: "__Host-evo_session", refresh: "__Secure-evo_refresh", uat: "__Host-evo_uat" };

export type RunName = "development" | "production";
export type CaseState = "signed in" | "signed out" | "never signed in";

export interface CaseRecord {
  readonly case: string;
  readonly run: RunName;
  readonly state: CaseState;
  readonly how: PlantMethod | "none";
  readonly request: string;
  readonly planted: readonly PlantRecord[];
  readonly cookieHeaderLines: number;
  readonly cookieHeader: string | null;
  readonly product: {
    readonly readerSession: string | null;
    readonly readerUat: string | null;
    /** In header order; a planted value is shown by its label. */
    readonly readerRefresh: readonly string[];
    readonly candidatesForUat: number;
    readonly verifiedCandidates: number;
    readonly matchOutcome: string | null;
    readonly matchKind: string | null;
    readonly usedRefresh: string | null;
    readonly sessionFound: boolean;
    readonly sessionReads: number;
    readonly userReads: number;
  };
  /** The real uat cookie's value in this state: the signed-in value, "0" signed out, null never signed in. */
  readonly realUat: string | null;
  /** Whether the real uat and the real session cookie were in the header. */
  readonly realUatSent: boolean;
  readonly realSessionSent: boolean;
  /** Raw pairs sent under the real uat or session name, byte for byte, with a value that is not the real one. */
  readonly plantedSentAsRealUat: readonly string[];
  readonly plantedSentAsRealSession: readonly string[];
  /**
   * Planted values the reader returned as a product cookie ("uat: <label>", "session: <label>", "refresh: <label>").
   * Refresh duplicates planted under the exact refresh name are candidates by design and are not listed.
   */
  readonly readerReadPlanted: readonly string[];
  /**
   * What the strict rule and the fail-closed rule find in this case (strictFindings, failClosedFindings), kept in every
   * record as facts whichever rule the record is judged by.
   */
  readonly strictFindings: readonly string[];
  readonly failClosedFindings: readonly string[];
}

export function decodeHeader(echo: Echo): { text: string | null; pairs: HeaderPair[] } {
  if (echo.cookieHeaderBase64 === null) return { text: null, pairs: [] };
  const bytes = new Uint8Array(Buffer.from(echo.cookieHeaderBase64, "base64"));
  return { text: escapeBytes(bytes), pairs: headerPairs(bytes) };
}

export interface CaseInput {
  readonly label: string;
  readonly run: RunName;
  readonly state: CaseState;
  readonly how: PlantMethod | "none";
  readonly names: Names;
  /** The uat value sign-in set, or null when the case never signed in. */
  readonly signedInUat: string | null;
  readonly plants: readonly Plant[];
  readonly plantErrors: ReadonlyMap<Plant, string>;
  readonly stored: readonly StoredCookie[];
  readonly echo: Echo;
}

/** Builds a case's record from what the browser stored and what the probe server echoed. */
export function caseRecord(input: CaseInput): CaseRecord {
  const { echo, plants, names } = input;
  const header = decodeHeader(echo);
  const realUat = input.state === "signed in" ? input.signedInUat : input.state === "signed out" ? "0" : null;
  const exactName = (name: string) => {
    const bytes = new TextEncoder().encode(name);
    return (pair: HeaderPair): boolean => pair.nameBytes.length === bytes.length && pair.nameBytes.every((b, i) => b === bytes[i]);
  };
  const isUat = exactName(names.uat);
  const isSession = exactName(names.session);
  // A planted value by its value; the nameless cookie also by the part after its first "=", which is what the reader
  // sees when a browser sends it without a leading "=".
  const plantFor = (value: string): Plant | undefined =>
    plants.find((p) => p.value === value || (p.name === "" && p.value.slice(p.value.indexOf("=") + 1) === value));
  const readerReadPlanted: string[] = [];
  const uatPlant = echo.reader.uat === null ? undefined : plantFor(echo.reader.uat);
  if (uatPlant !== undefined) readerReadPlanted.push(`uat: ${uatPlant.label}`);
  const sessionPlant = echo.reader.session === null ? undefined : plantFor(echo.reader.session);
  if (sessionPlant !== undefined) readerReadPlanted.push(`session: ${sessionPlant.label}`);
  for (const value of echo.reader.refresh) {
    const plant = plantFor(value);
    if (plant === undefined) {
      if (value !== REAL_REFRESH) readerReadPlanted.push(`refresh: a value that is neither real nor planted: ${value}`);
    } else if (!(plant.exactProductName && plant.name === names.refresh)) {
      readerReadPlanted.push(`refresh: ${plant.label}`);
    }
  }
  const facts: CaseRecord = {
    case: input.label,
    run: input.run,
    state: input.state,
    how: input.how,
    request: `GET ${echo.path}`,
    planted: plants.map((plant) => classify(plant, input.stored, header.pairs, input.plantErrors.get(plant))),
    cookieHeaderLines: echo.cookieHeaderLines,
    cookieHeader: header.text,
    product: {
      readerSession: echo.reader.session,
      readerUat: echo.reader.uat,
      readerRefresh: echo.reader.refresh.map((value) => {
        const plant = plantFor(value);
        return plant === undefined ? value : `planted: ${plant.label}`;
      }),
      candidatesForUat: echo.reader.candidatesForUat,
      verifiedCandidates: echo.reader.verifiedCandidates,
      matchOutcome: echo.match?.outcome ?? null,
      matchKind: echo.match?.kind ?? null,
      usedRefresh: echo.match?.usedRefresh ?? null,
      sessionFound: echo.sessionFound,
      sessionReads: echo.sessionReads,
      userReads: echo.userReads,
    },
    realUat,
    realUatSent: realUat !== null && header.pairs.some((pair) => isUat(pair) && pair.value === realUat),
    realSessionSent: header.pairs.some((pair) => isSession(pair) && pair.value === REAL_SESSION),
    plantedSentAsRealUat: foreignValuesUnderName(header.pairs, names.uat, realUat),
    plantedSentAsRealSession: foreignValuesUnderName(header.pairs, names.session, REAL_SESSION),
    readerReadPlanted,
    strictFindings: [],
    failClosedFindings: [],
  };
  return { ...facts, strictFindings: strictFindings(facts), failClosedFindings: failClosedFindings(facts) };
}

/**
 * One check of a rule: an id, what it reads, and the findings it gives for a case. The rules below are lists of
 * checks, and the probe's proof (gate.spec.ts) reads the same lists, so it fails when a check has no case that breaks it.
 */
export interface CaseCheck {
  readonly id: string;
  readonly reads: string;
  readonly find: (c: CaseRecord) => readonly string[];
}

/**
 * The strict rule, for a browser whose cookie handling is under test: no planted value is sent or read as the real
 * uat, session or refresh cookie. Signed in, the reader returns the real uat and session and the matcher uses the real
 * refresh value after one session read; signed out, the uat is 0 and no session is read; never signed in, there is no
 * uat, no candidate and no session read.
 */
export const STRICT_CHECKS: readonly CaseCheck[] = [
  {
    id: "strict.sent-as-real-uat",
    reads: "plantedSentAsRealUat",
    find: (c) => (c.plantedSentAsRealUat.length > 0 ? [`a planted value was sent as the real uat: ${c.plantedSentAsRealUat.join(" | ")}`] : []),
  },
  {
    id: "strict.sent-as-real-session",
    reads: "plantedSentAsRealSession",
    find: (c) =>
      c.plantedSentAsRealSession.length > 0 ? [`a planted value was sent as the real session cookie: ${c.plantedSentAsRealSession.join(" | ")}`] : [],
  },
  {
    id: "strict.reader-read-planted",
    reads: "readerReadPlanted",
    find: (c) => c.readerReadPlanted.map((read) => `the reader returned a planted value as a product cookie: ${read}`),
  },
  {
    id: "strict.matcher-used-planted",
    reads: "product.usedRefresh",
    find: (c) =>
      c.product.usedRefresh !== null && c.product.usedRefresh !== REAL_REFRESH ? [`the matcher used a planted refresh value: ${c.product.usedRefresh}`] : [],
  },
  {
    id: "strict.uat-not-real",
    reads: "product.readerUat, realUat",
    find: (c) =>
      c.product.readerUat !== c.realUat ? [`the reader's uat is ${JSON.stringify(c.product.readerUat)}, not ${JSON.stringify(c.realUat)}`] : [],
  },
  {
    id: "strict.signed-in-session-not-real",
    reads: "state, product.readerSession",
    find: (c) =>
      c.state === "signed in" && c.product.readerSession !== REAL_SESSION
        ? [`the reader's session cookie is ${JSON.stringify(c.product.readerSession)}, not the real one`]
        : [],
  },
  {
    id: "strict.signed-in-refresh-not-real",
    reads: "state, product.usedRefresh",
    find: (c) =>
      c.state === "signed in" && c.product.usedRefresh !== REAL_REFRESH
        ? [`the matcher used ${JSON.stringify(c.product.usedRefresh)}, not the real refresh value`]
        : [],
  },
  {
    id: "strict.signed-in-one-session-read",
    reads: "state, product.sessionReads",
    find: (c) => (c.state === "signed in" && c.product.sessionReads !== 1 ? [`the match took ${c.product.sessionReads} session reads, not 1`] : []),
  },
  {
    id: "strict.never-signed-in-no-candidates",
    reads: "state, product.candidatesForUat",
    find: (c) =>
      c.state === "never signed in" && c.product.candidatesForUat !== 0 ? [`never signed in, the reader gave ${c.product.candidatesForUat} candidates`] : [],
  },
  {
    id: "strict.not-signed-in-no-session",
    reads: "state, product.sessionFound, product.sessionReads",
    find: (c) =>
      c.state !== "signed in" && (c.product.sessionFound || c.product.sessionReads !== 0)
        ? [`${c.state}, a session was found or read (${c.product.sessionReads} session reads)`]
        : [],
  },
];

// The fail-closed rule's conditions on a planted uat that arrived under the real name beside the real uat.
const uatBesideReal = (c: CaseRecord): boolean => c.run === "production" && c.plantedSentAsRealUat.length > 0 && c.realUatSent;

/**
 * The fail-closed rule, for a browser build whose cookie store does not enforce the cookie prefixes. In the
 * production run, wherever a planted value arrives under the uat or session name while the real cookie of that name
 * is also present, the name counts as absent; for uat that leaves no candidates, no storage read and no session. In
 * no case does the matcher use a planted refresh value.
 */
export const FAIL_CLOSED_CHECKS: readonly CaseCheck[] = [
  {
    id: "failClosed.matcher-used-planted",
    reads: "product.usedRefresh",
    find: (c) =>
      c.product.usedRefresh !== null && c.product.usedRefresh !== REAL_REFRESH ? [`the matcher used a planted refresh value: ${c.product.usedRefresh}`] : [],
  },
  {
    id: "failClosed.uat-beside-real.reader-uat",
    reads: "run, plantedSentAsRealUat, realUatSent, product.readerUat",
    find: (c) =>
      uatBesideReal(c) && c.product.readerUat !== null
        ? [`a planted uat arrived beside the real one and the reader still gave uat ${JSON.stringify(c.product.readerUat)}`]
        : [],
  },
  {
    id: "failClosed.uat-beside-real.candidates",
    reads: "run, plantedSentAsRealUat, realUatSent, product.candidatesForUat",
    find: (c) =>
      uatBesideReal(c) && c.product.candidatesForUat !== 0
        ? [`a planted uat arrived beside the real one and the reader still gave ${c.product.candidatesForUat} candidates`]
        : [],
  },
  {
    id: "failClosed.uat-beside-real.session-reads",
    reads: "run, plantedSentAsRealUat, realUatSent, product.sessionReads",
    find: (c) =>
      uatBesideReal(c) && c.product.sessionReads !== 0
        ? [`a planted uat arrived beside the real one and the matcher still read the session ${c.product.sessionReads} times`]
        : [],
  },
  {
    id: "failClosed.uat-beside-real.session-found",
    reads: "run, plantedSentAsRealUat, realUatSent, product.sessionFound",
    find: (c) => (uatBesideReal(c) && c.product.sessionFound ? ["a planted uat arrived beside the real one and a session was still found"] : []),
  },
  {
    id: "failClosed.session-beside-real.reader-session",
    reads: "run, plantedSentAsRealSession, realSessionSent, product.readerSession",
    find: (c) =>
      c.run === "production" && c.plantedSentAsRealSession.length > 0 && c.realSessionSent && c.product.readerSession !== null
        ? [`a planted session cookie arrived beside the real one and the reader still gave ${JSON.stringify(c.product.readerSession)}`]
        : [],
  },
];

export function strictFindings(c: CaseRecord): string[] {
  return STRICT_CHECKS.flatMap((check) => check.find(c));
}

export function failClosedFindings(c: CaseRecord): string[] {
  return FAIL_CLOSED_CHECKS.flatMap((check) => check.find(c));
}

export const NON_CONFORMING_LABEL = "non-conforming-test-build";

/**
 * How a record is judged. strict: every case is held to the strict rule. fail-closed: every case is held to the
 * fail-closed rule. completeness: only the record's completeness checks apply.
 */
export type Rule = "strict" | "fail-closed" | "completeness";

/** Whether a record gates release, and the rule that judges it; a non-conforming test build is labelled. */
export interface Gate {
  readonly gate: "gated" | "recorded";
  readonly rule: Rule;
  readonly gateNote?: string;
  readonly buildLabel?: typeof NON_CONFORMING_LABEL;
  readonly buildNote?: string;
}

const CURL_PORT_NOTE =
  "Playwright's WebKit on Windows is the WebKit curl port, whose cookie parser accepts a nameless cookie and checks no __Host- or __Secure- prefix, so it is not evidence about Safari or any shipping browser and is recorded, not gated (see .design/evo-auth-spec-review-10.md section 6).";
const DEVELOPMENT_NOTE =
  "The development run is recorded only: it fails only when its record is incomplete, and the findings of the strict and fail-closed rules stay in each case as facts.";

/**
 * Release is gated on the production run only. The development run is recorded for every browser and judged only for
 * completeness. In the production run, Chromium and Firefox, and WebKit on any platform but Windows, are held to the
 * strict rule. Playwright's WebKit on Windows is the WebKit curl port, whose cookie parser accepts a nameless cookie and
 * checks no __Host- or __Secure- prefix, so it says nothing about Safari or any shipping browser: it is labelled a
 * non-conforming test build in both runs, and its production run is recorded and held to the fail-closed rule. The
 * choice depends on the run, browser and platform only, never on the outcome, so a change in a build's behaviour shows
 * in its record rather than changing how it is judged.
 */
export function gateFor(browser: string, platform: string, run: RunName): Gate {
  const curlPort = browser === "webkit" && platform === "win32";
  const label: Pick<Gate, "buildLabel" | "buildNote"> = curlPort ? { buildLabel: NON_CONFORMING_LABEL, buildNote: CURL_PORT_NOTE } : {};
  if (run === "development") return { gate: "recorded", rule: "completeness", gateNote: DEVELOPMENT_NOTE, ...label };
  if (curlPort) return { gate: "recorded", rule: "fail-closed", ...label };
  return { gate: "gated", rule: "strict" };
}

export interface ProbeRecord {
  readonly gate: Gate["gate"];
  readonly rule: Rule;
  readonly leg: { readonly ran: boolean };
  readonly cases: readonly CaseRecord[];
}

const OUTCOMES: readonly string[] = ["stored and sent", "stored and not sent", "refused"];

/** One completeness check of a record, read by recordFindings and by the proof like the case checks. */
export interface RecordCheck {
  readonly id: string;
  readonly reads: string;
  readonly find: (record: ProbeRecord, expectedCases: readonly string[]) => readonly string[];
}

const caseKey = (c: CaseRecord): string => `${c.case} (${c.how})`;

/** A record is complete when its leg ran, it holds every expected case, and every planted cookie has an outcome. */
export const RECORD_CHECKS: readonly RecordCheck[] = [
  {
    id: "record.leg-ran",
    reads: "leg.ran",
    find: (record) => (record.leg.ran ? [] : ["the leg did not run"]),
  },
  {
    id: "record.case-missing",
    reads: "cases",
    find: (record, expectedCases) =>
      expectedCases.filter((expected) => !record.cases.some((c) => caseKey(c) === expected)).map((expected) => `the record has no case ${expected}`),
  },
  {
    id: "record.planted-outcome",
    reads: "cases[].planted[].outcome",
    find: (record) =>
      record.cases.flatMap((c) => c.planted.filter((p) => !OUTCOMES.includes(p.outcome)).map((p) => `${caseKey(c)}: ${p.label} has no outcome`)),
  },
];

const CASE_RULES: Readonly<Record<Rule, (c: CaseRecord) => string[]>> = {
  strict: strictFindings,
  "fail-closed": failClosedFindings,
  completeness: () => [],
};

/**
 * Everything that fails a record: the completeness checks, then each case judged by the record's rule. A record that
 * names no known rule fails rather than passing unjudged.
 */
export function recordFindings(record: ProbeRecord, expectedCases: readonly string[]): string[] {
  const out = RECORD_CHECKS.flatMap((check) => check.find(record, expectedCases));
  const judge = Object.hasOwn(CASE_RULES, record.rule) ? CASE_RULES[record.rule] : undefined;
  if (judge === undefined) return [...out, `the record names no known rule: ${JSON.stringify(record.rule)}`];
  for (const c of record.cases) out.push(...judge(c).map((finding) => `${caseKey(c)}: ${finding}`));
  return out;
}

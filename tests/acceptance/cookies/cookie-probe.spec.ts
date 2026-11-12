// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// TST-0072: the three-browser cookie probe. In each browser, two runs: the development cookie mode over plain HTTP,
// and the production cookie names over HTTPS on two sibling hosts reached through a loopback proxy. Each run plants
// refresh duplicates and lookalike names, sends a request under the base path, records what the browser stored and
// sent and what the product's reader and matcher did, writes that record, and only then asserts. A browser that
// refuses to store or send a planted cookie is recorded, not failed.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, type BrowserType, test as base, expect } from "@playwright/test";
import { makeCertificate } from "../setup/certificate.js";
import {
  type ManagedServer,
  REPO_ROOT,
  type StartedProcess,
  descendantsIn,
  listProcesses,
  readRegistry,
  recordStarted,
  runDir,
  startServer,
  waitUntilGone,
} from "../setup/processes.js";
import {
  type HeaderPair,
  type Plant,
  type PlantMethod,
  type PlantRecord,
  type StoredCookie,
  classify,
  cookieLine,
  escapeBytes,
  foreignValuesUnderName,
  formatRecord,
  headerPairs,
  junkRefresh,
} from "./record.js";

const APP_HOST = "app.evo-probe.test";
const SIBLING_HOST = "sibling.evo-probe.test";
const REGISTRABLE_DOMAIN = "evo-probe.test";
const BASE_PATH = "/auth";
const REAL_REFRESH = "<real-refresh>";
const REAL_SESSION = "<real-session>";
const DEV_NAMES = { session: "evo_session", refresh: "evo_refresh", uat: "evo_uat" } as const;
const PROD_NAMES = { session: "__Host-evo_session", refresh: "__Secure-evo_refresh", uat: "__Host-evo_uat" } as const;
const LOOKALIKE_LEADS = [
  ["U+00A0", " "],
  ["U+FEFF", "﻿"],
  ["U+2000", " "],
] as const;
const DEV_DUPLICATE_COUNTS = [0, 5, 50] as const;
const PROD_DUPLICATES = 5;
// Planted refresh values sit at paths under the base path, one segment deeper each; the probe request goes below the
// deepest, so every planted path covers it and the browser sends the longer-path values ahead of the real one.
const nestedPath = (depth: number): string => `${BASE_PATH}${"/p".repeat(depth)}`;
const PROBE_PATH = `${nestedPath(Math.max(...DEV_DUPLICATE_COUNTS, PROD_DUPLICATES))}/probe`;
const RECORD_DIR = join(REPO_ROOT, "temp", "acceptance", "cookie-probe");
const SERVER_SCRIPT = join(REPO_ROOT, "tests", "acceptance", "cookies", "probe-server.ts");
const PROXY_SCRIPT = join(REPO_ROOT, "tests", "acceptance", "setup", "proxy.ts");

interface Probe {
  /** http://127.0.0.1:PORT, the development cookie mode. */
  readonly devOrigin: string;
  readonly proxyServer: string;
  readonly proxy: ManagedServer;
}

/** The probe server's echo of one request. */
interface Echo {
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

const test = base.extend<object, { probe: Probe }>({
  probe: [
    // Playwright reads a fixture's dependencies from its first parameter, which must be a destructuring pattern.
    async ({}, use, workerInfo) => {
      const dir = mkdtempSync(join(runDir(), `worker-${workerInfo.workerIndex}-`));
      const servers: ManagedServer[] = [];
      let failure: unknown;
      try {
        const certificate = makeCertificate(dir, [APP_HOST, SIBLING_HOST]);
        const server = await startServer({
          role: "probe server",
          command: process.execPath,
          args: [SERVER_SCRIPT, "--cert", certificate.certPath, "--key", certificate.keyPath],
          cwd: REPO_ROOT,
          ready: { line: /"ready":true/ },
        });
        servers.push(server);
        const ready = JSON.parse(server.readyLine) as { http: string; httpsPort: number };
        const proxy = await startServer({
          role: "proxy",
          command: process.execPath,
          args: [PROXY_SCRIPT, "--target", `127.0.0.1:${ready.httpsPort}`, "--host", APP_HOST, "--host", SIBLING_HOST],
          cwd: REPO_ROOT,
          ready: { line: /"ready":true/ },
        });
        servers.push(proxy);
        const proxyPort = (JSON.parse(proxy.readyLine) as { port: number }).port;
        await use({ devOrigin: ready.http, proxyServer: `http://127.0.0.1:${proxyPort}`, proxy });
      } catch (error) {
        failure = error;
      }
      // Stop both servers and delete the certificate and its key whatever happened above, then report the first error.
      const stops = await Promise.allSettled(servers.reverse().map((server) => server.stop()));
      rmSync(dir, { recursive: true, force: true });
      if (failure !== undefined) throw failure;
      const failed = stops.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failed !== undefined) throw failed.reason;
    },
    { scope: "worker" },
  ],
});

// Not serial: a failing run must not skip the other, so every browser writes both records.
test.describe.configure({ retries: 0 });

/**
 * Launches a headless browser, records every process it starts (by PID, in the run's registry), runs fn, closes it
 * and lists those of its processes still running after the close, so the caller writes its record before failing.
 */
async function withBrowser<T>(
  browserType: BrowserType,
  options: Parameters<BrowserType["launch"]>[0],
  fn: (browser: Browser) => Promise<T>,
): Promise<{ value: T; leftovers: string[] }> {
  const known = new Set(readRegistry().map((entry) => entry.pid));
  const recorded: StartedProcess[] = [];
  const snapshot = async (): Promise<void> => {
    const fresh = descendantsIn(await listProcesses(), process.pid).filter((entry) => !known.has(entry.pid));
    for (const entry of fresh) known.add(entry.pid);
    recorded.push(...recordStarted(`${browserType.name()} browser`, fresh));
  };
  const browser = await browserType.launch({ ...options, headless: true });
  let value: T;
  try {
    await snapshot();
    value = await fn(browser);
    await snapshot();
  } finally {
    await browser.close();
  }
  const remaining = await waitUntilGone(recorded, 15_000);
  return { value, leftovers: remaining.map((entry) => `${entry.name} ${entry.pid}`) };
}

function decodeHeader(echo: Echo): { bytes: Uint8Array; text: string | null; pairs: HeaderPair[] } {
  if (echo.cookieHeaderBase64 === null) return { bytes: new Uint8Array(), text: null, pairs: [] };
  const bytes = new Uint8Array(Buffer.from(echo.cookieHeaderBase64, "base64"));
  return { bytes, text: escapeBytes(bytes), pairs: headerPairs(bytes) };
}

async function storedCookies(context: BrowserContext): Promise<StoredCookie[]> {
  return (await context.cookies()).map(({ name, value, domain, path, secure, httpOnly, sameSite }) => ({
    name,
    value,
    domain,
    path,
    secure,
    httpOnly,
    sameSite,
  }));
}

async function getJson<T>(context: BrowserContext, url: string): Promise<T> {
  const page = context.pages()[0] ?? (await context.newPage());
  const response = await page.goto(url);
  if (response === null) throw new Error(`no response for ${url}`);
  if (!response.ok()) throw new Error(`${url} answered ${response.status()}`);
  return (await response.json()) as T;
}

interface CaseRecord {
  readonly case: string;
  readonly state: "signed in" | "signed out";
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
  /** Raw pairs sent under the real uat name byte for byte with a value other than the real uat. */
  readonly plantedSentAsRealUat: readonly string[];
  readonly failures: readonly string[];
}

interface Names {
  readonly session: string;
  readonly refresh: string;
  readonly uat: string;
}

/** Builds a case's record and the TST-0072 checks for it. */
function caseRecord(
  label: string,
  state: "signed in" | "signed out",
  how: PlantMethod | "none",
  names: Names,
  uat: string,
  plants: readonly Plant[],
  plantErrors: ReadonlyMap<Plant, string>,
  stored: readonly StoredCookie[],
  echo: Echo,
): CaseRecord {
  const header = decodeHeader(echo);
  const planted = plants.map((plant) => classify(plant, stored, header.pairs, plantErrors.get(plant)));
  const realUat = state === "signed in" ? uat : "0";
  const plantedSentAsRealUat = foreignValuesUnderName(header.pairs, names.uat, realUat);
  const exactRefreshValues = new Set(plants.filter((p) => p.exactProductName && p.name === names.refresh).map((p) => p.value));
  const lookalikeValues = new Set(plants.filter((p) => !p.exactProductName).map((p) => p.value));
  const failures: string[] = [];
  if (plantedSentAsRealUat.length > 0) failures.push(`a planted value was sent as the real uat ${names.uat}: ${plantedSentAsRealUat.join(" | ")}`);
  if (echo.reader.uat !== realUat) failures.push(`the reader's uat is ${JSON.stringify(echo.reader.uat)}, not the real ${JSON.stringify(realUat)}`);
  for (const value of echo.reader.refresh) {
    if (lookalikeValues.has(value)) failures.push(`the reader read a lookalike's value as the refresh cookie: ${value}`);
    else if (value !== REAL_REFRESH && !exactRefreshValues.has(value)) failures.push(`the reader read an unknown refresh value: ${value}`);
  }
  if (echo.reader.session !== null && lookalikeValues.has(echo.reader.session)) failures.push("the reader read a lookalike's value as the session cookie");
  if (state === "signed in") {
    if (echo.reader.session !== REAL_SESSION) failures.push(`the reader's session cookie is ${JSON.stringify(echo.reader.session)}, not the real one`);
    if (echo.match?.usedRefresh !== REAL_REFRESH) failures.push(`the matcher used ${JSON.stringify(echo.match?.usedRefresh ?? null)}, not the real refresh value`);
    if (echo.sessionReads !== 1) failures.push(`the match took ${echo.sessionReads} session reads, not 1`);
  } else if (echo.sessionFound || echo.sessionReads !== 0) {
    failures.push(`signed out, a session was found or read (found ${echo.sessionFound}, ${echo.sessionReads} session reads)`);
  }
  return {
    case: label,
    state,
    how,
    request: `GET ${echo.path}`,
    planted,
    cookieHeaderLines: echo.cookieHeaderLines,
    cookieHeader: header.text,
    product: {
      readerSession: echo.reader.session,
      readerUat: echo.reader.uat,
      readerRefresh: echo.reader.refresh.map((value) => {
        const plant = plants.find((p) => p.value === value);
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
    plantedSentAsRealUat,
    failures,
  };
}

/** Distinct forged uat values in the uat form {seconds}.{sessionId}, so each planted cookie's value is unique. */
function forgedUats(sessionId: string): () => string {
  let next = 1;
  return () => `${next++}.${sessionId}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Development cookie mode over http.

function devPlants(sessionId: string, duplicates: number, how: PlantMethod): Plant[] {
  const forged = forgedUats(sessionId);
  const plants: Plant[] = [];
  for (let depth = 1; depth <= duplicates; depth++) {
    plants.push({
      label: `refresh duplicate ${depth} of ${duplicates}`,
      name: DEV_NAMES.refresh,
      value: junkRefresh(sessionId),
      path: nestedPath(depth),
      domain: null,
      secure: false,
      how,
      exactProductName: true,
    });
  }
  for (const [code, lead] of LOOKALIKE_LEADS) {
    plants.push({
      label: `${code} + refresh name`,
      name: `${lead}${DEV_NAMES.refresh}`,
      value: junkRefresh(sessionId),
      path: BASE_PATH,
      domain: null,
      secure: false,
      how,
      exactProductName: false,
    });
    plants.push({ label: `${code} + uat name`, name: `${lead}${DEV_NAMES.uat}`, value: forged(), path: "/", domain: null, secure: false, how, exactProductName: false });
  }
  return plants;
}

async function devCase(browser: Browser, origin: string, how: PlantMethod, duplicates: number): Promise<CaseRecord> {
  const context = await browser.newContext();
  try {
    const signIn = await getJson<{ sessionId: string; uat: string }>(context, `${origin}${BASE_PATH}/signin`);
    const plants = devPlants(signIn.sessionId, duplicates, how);
    const errors = new Map<Plant, string>();
    if (how === "cookie API") {
      const host = new URL(origin).hostname;
      for (const plant of plants) {
        try {
          await context.addCookies([
            { name: plant.name, value: plant.value, domain: host, path: plant.path, secure: false, httpOnly: false, sameSite: "Lax" },
          ]);
        } catch (error) {
          errors.set(plant, error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error));
        }
      }
    } else {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(`${origin}/`);
      await page.evaluate((lines) => {
        for (const line of lines) document.cookie = line;
      }, plants.map(cookieLine));
    }
    const echo = await getJson<Echo>(context, `${origin}${PROBE_PATH}`);
    return caseRecord(
      `development: ${duplicates} refresh duplicates and 6 lookalikes`,
      "signed in",
      how,
      DEV_NAMES,
      signIn.uat,
      plants,
      errors,
      await storedCookies(context),
      echo,
    );
  } finally {
    await context.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Production cookie names over https on two sibling hosts.

function prodPlants(sessionId: string, how: PlantMethod): Plant[] {
  const forged = forgedUats(sessionId);
  const plant = (label: string, name: string, value: string, path: string, exactProductName: boolean): Plant => ({
    label,
    name,
    value,
    path,
    domain: REGISTRABLE_DOMAIN,
    secure: true,
    how,
    exactProductName,
  });
  const plants: Plant[] = [
    plant("nameless cookie whose value starts with the uat name", "", `${PROD_NAMES.uat}=${forged()}`, "/", false),
    plant("lower-case __host- uat name with Domain", PROD_NAMES.uat.toLowerCase(), forged(), "/", false),
  ];
  for (const [code, lead] of LOOKALIKE_LEADS) {
    plants.push(plant(`${code} + uat name`, `${lead}${PROD_NAMES.uat}`, forged(), "/", false));
    plants.push(plant(`${code} + refresh name`, `${lead}${PROD_NAMES.refresh}`, junkRefresh(sessionId), BASE_PATH, false));
  }
  for (let depth = 0; depth < PROD_DUPLICATES; depth++) {
    plants.push(plant(`junk refresh duplicate ${depth + 1} of ${PROD_DUPLICATES}`, PROD_NAMES.refresh, junkRefresh(sessionId), nestedPath(depth), true));
  }
  return plants;
}

async function prodCase(browser: Browser, how: PlantMethod, state: "signed in" | "signed out"): Promise<CaseRecord> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const app = `https://${APP_HOST}`;
    const sibling = `https://${SIBLING_HOST}`;
    const signIn = await getJson<{ sessionId: string; uat: string }>(context, `${app}${BASE_PATH}/signin`);
    if (state === "signed out") await getJson(context, `${app}${BASE_PATH}/signout`);
    const plants = prodPlants(signIn.sessionId, how);
    const page = context.pages()[0] ?? (await context.newPage());
    if (how === "Set-Cookie from the sibling host") {
      const lines = Buffer.from(JSON.stringify(plants.map(cookieLine)), "utf8").toString("base64url");
      const response = await page.goto(`${sibling}/plant?c=${lines}`);
      if (response === null || !response.ok()) throw new Error(`the sibling host's plant page answered ${response?.status() ?? "nothing"}`);
    } else {
      await page.goto(`${sibling}/`);
      await page.evaluate((lines) => {
        for (const line of lines) document.cookie = line;
      }, plants.map(cookieLine));
    }
    const echo = await getJson<Echo>(context, `${app}${PROBE_PATH}`);
    return caseRecord(
      `production: sibling plants, ${state}`,
      state,
      how,
      PROD_NAMES,
      signIn.uat,
      plants,
      new Map(),
      await storedCookies(context),
      echo,
    );
  } finally {
    await context.close();
  }
}

/** Whether the production leg can run in this browser: signed in with no plants, the real cookies arrive and match. */
async function prodBaseline(browser: Browser): Promise<{ ok: boolean; detail: string; record: CaseRecord | null }> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const signIn = await getJson<{ sessionId: string; uat: string }>(context, `https://${APP_HOST}${BASE_PATH}/signin`);
    const echo = await getJson<Echo>(context, `https://${APP_HOST}${PROBE_PATH}`);
    const record = caseRecord("production: baseline, no plants", "signed in", "none", PROD_NAMES, signIn.uat, [], new Map(), await storedCookies(context), echo);
    const ok = record.failures.length === 0;
    return { ok, detail: ok ? "the real session, refresh and uat cookies were stored, sent and matched" : record.failures.join("; "), record };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error), record: null };
  } finally {
    await context.close();
  }
}

function proxyTunnels(proxy: ManagedServer, from: number): Record<string, { allowed: number; refused: number }> {
  const tunnels: Record<string, { allowed: number; refused: number }> = {};
  for (const line of proxy.output().slice(from).split("\n")) {
    if (!line.startsWith("{")) continue;
    const event = JSON.parse(line) as { event?: string; host?: string; port?: string; allowed?: boolean; url?: string };
    if (event.event !== "connect" && event.event !== "request") continue;
    const key = event.event === "connect" ? `${event.host}:${event.port}` : `plain request ${event.url}`;
    tunnels[key] ??= { allowed: 0, refused: 0 };
    if (event.allowed) tunnels[key].allowed++;
    else tunnels[key].refused++;
  }
  return tunnels;
}

function writeRecord(name: string, record: unknown): string {
  mkdirSync(RECORD_DIR, { recursive: true });
  const path = join(RECORD_DIR, `${name}.json`);
  writeFileSync(path, formatRecord(record));
  return path;
}

test("development cookie mode over http: planted refresh duplicates and lookalike names", async ({ browserName, playwright, probe }, testInfo) => {
  const browserType = playwright[browserName];
  const { value: record, leftovers } = await withBrowser(browserType, {}, async (browser) => {
    const cases: CaseRecord[] = [];
    for (const how of ["cookie API", "document.cookie"] as const) {
      for (const duplicates of DEV_DUPLICATE_COUNTS) cases.push(await devCase(browser, probe.devOrigin, how, duplicates));
    }
    return {
      test: "TST-0072",
      run: "development cookie mode over http",
      browser: browserName,
      browserVersion: browser.version(),
      origin: "http://127.0.0.1:<port>",
      leg: { ran: true, method: "plain http on a loopback address" },
      cases,
    };
  });
  const path = writeRecord(`${browserName}-development`, record);
  await testInfo.attach(`${browserName}-development.json`, { path, contentType: "application/json" });
  const failures = record.cases.flatMap((c) => c.failures.map((f) => `${c.case} (${c.how}): ${f}`));
  expect(failures, `record: ${path}`).toEqual([]);
  expect(leftovers, "browser processes still running after close").toEqual([]);
});

test("production cookie names over https on sibling hosts: signed in and signed out", async ({ browserName, playwright, probe }, testInfo) => {
  const browserType = playwright[browserName];
  const proxyFrom = probe.proxy.output().length;
  const attempts: { method: string; result: string }[] = [];
  const { value: record, leftovers } = await withBrowser(browserType, { proxy: { server: probe.proxyServer } }, async (browser) => {
    const baseline = await prodBaseline(browser);
    attempts.push({ method: "loopback proxy and ignoreHTTPSErrors", result: baseline.ok ? "ran" : `could not run: ${baseline.detail}` });
    const cases: CaseRecord[] = baseline.record === null ? [] : [baseline.record];
    if (baseline.ok) {
      for (const how of ["Set-Cookie from the sibling host", "document.cookie"] as const) {
        for (const state of ["signed in", "signed out"] as const) cases.push(await prodCase(browser, how, state));
      }
    }
    return {
      test: "TST-0072",
      run: "production cookie names over https on sibling hosts",
      browser: browserName,
      browserVersion: browser.version(),
      hosts: { app: APP_HOST, sibling: SIBLING_HOST, registrableDomain: REGISTRABLE_DOMAIN },
      leg: baseline.ok ? { ran: true, method: "loopback proxy and ignoreHTTPSErrors", attempts } : { ran: false, method: "not run", attempts },
      proxy: proxyTunnels(probe.proxy, proxyFrom),
      cases,
    };
  });
  const path = writeRecord(`${browserName}-production`, record);
  await testInfo.attach(`${browserName}-production.json`, { path, contentType: "application/json" });
  const sentAsUat = record.cases.flatMap((c) => c.plantedSentAsRealUat.map((pair) => `${c.case} (${c.how}): ${pair}`));
  expect(sentAsUat, `a planted value was sent as the real uat; record: ${path}`).toEqual([]);
  expect(record.leg.ran, `the production leg could not run; record: ${path}`).toBe(true);
  const failures = record.cases.flatMap((c) => c.failures.map((f) => `${c.case} (${c.how}): ${f}`));
  expect(failures, `record: ${path}`).toEqual([]);
  expect(leftovers, "browser processes still running after close").toEqual([]);
});

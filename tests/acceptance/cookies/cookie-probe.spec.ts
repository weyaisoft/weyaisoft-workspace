// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0042 REQ-0081 ARC-0025 ARC-0032 IMP-0050 TST-0072
// TST-0072: the three-browser cookie probe. In each browser, two runs: the development cookie mode over plain HTTP,
// and the production cookie names over HTTPS on two sibling hosts reached through a loopback proxy. Each run plants
// refresh duplicates and lookalike names, sends a request under the base path, records what the browser stored and
// sent and what the product's reader and matcher did, writes that record, reads it back, and only then judges it.
// Release is gated on the production run only (record.ts, gateFor): Chromium and Firefox, and WebKit on any platform
// but Windows, are held to the strict rule there; Playwright's WebKit on Windows is the curl port, recorded and held to
// the fail-closed rule. The development run is recorded for every browser and fails only when its record is
// incomplete; each case keeps what the strict and fail-closed rules find in it. A browser that refuses to store or
// send a planted cookie is recorded, not failed.

import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, type BrowserType, test as base, expect } from "@playwright/test";
import { makeCertificate } from "../setup/certificate.js";
import { COOKIE_PROBE_RECORD_DIR, runStamp } from "../setup/global-setup.js";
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
  type CaseRecord,
  type CaseState,
  type Echo,
  type Plant,
  type PlantMethod,
  type ProbeRecord,
  type StoredCookie,
  DEV_NAMES,
  PROD_NAMES,
  caseRecord,
  cookieLine,
  forgedAccessToken,
  formatRecord,
  gateFor,
  junkRefresh,
  recordFindings,
} from "./record.js";

const APP_HOST = "app.evo-probe.test";
const SIBLING_HOST = "sibling.evo-probe.test";
const REGISTRABLE_DOMAIN = "evo-probe.test";
const BASE_PATH = "/auth";
const LOOKALIKE_LEADS = [
  ["U+00A0", String.fromCodePoint(0xa0)],
  ["U+FEFF", String.fromCodePoint(0xfeff)],
  ["U+2000", String.fromCodePoint(0x2000)],
] as const;
const DEV_DUPLICATE_COUNTS = [0, 5, 50] as const;
const PROD_DUPLICATES = 5;
// Planted refresh values sit at paths under the base path, one segment deeper each; the probe request goes below the
// deepest, so every planted path covers it and the browser sends the longer-path values ahead of the real one.
const nestedPath = (depth: number): string => `${BASE_PATH}${"/p".repeat(depth)}`;
const PROBE_PATH = `${nestedPath(Math.max(...DEV_DUPLICATE_COUNTS, PROD_DUPLICATES))}/probe`;
const RECORD_DIR = COOKIE_PROBE_RECORD_DIR;
const SERVER_SCRIPT = join(REPO_ROOT, "tests", "acceptance", "cookies", "probe-server.ts");
const PROXY_SCRIPT = join(REPO_ROOT, "tests", "acceptance", "setup", "proxy.ts");

interface Probe {
  /** http://127.0.0.1:PORT, the development cookie mode. */
  readonly devOrigin: string;
  readonly proxyServer: string;
  readonly proxy: ManagedServer;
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
        // Node runs probe-server.ts and proxy.ts as they are, through its built-in type stripping (erasable TypeScript
        // only), which is on by default from Node 22.18 and 23.6; this repository runs Node 26.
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
    const table = await listProcesses();
    const self = table.find((entry) => entry.pid === process.pid);
    const fresh = (self === undefined ? [] : descendantsIn(table, self)).filter((entry) => !known.has(entry.pid));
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

const devCaseLabel = (duplicates: number): string => `development: ${duplicates} refresh duplicates and 6 lookalikes`;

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
    return caseRecord({
      label: devCaseLabel(duplicates),
      run: "development",
      state: "signed in",
      how,
      names: DEV_NAMES,
      signedInUat: signIn.uat,
      plants,
      plantErrors: errors,
      stored: await storedCookies(context),
      echo,
    });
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
    // A store keys a nameless cookie by its domain and path alone, so the second nameless plant takes another path
    // that still covers the probe request, or it would replace the first.
    plant("nameless cookie whose value starts with the session name", "", `${PROD_NAMES.session}=${forgedAccessToken()}`, BASE_PATH, false),
    plant("lower-case __host- session name with Domain", PROD_NAMES.session.toLowerCase(), forgedAccessToken(), "/", false),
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

const prodCaseLabel = (state: CaseState): string => `production: sibling plants, ${state}`;

/**
 * Signs in (and out, for "signed out"), or for "never signed in" starts from a profile with no product cookie at all
 * and plants values carrying a session id the browser has never held; then plants from the sibling host and sends one
 * request to the app host.
 */
async function prodCase(browser: Browser, how: PlantMethod, state: CaseState): Promise<CaseRecord> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const app = `https://${APP_HOST}`;
    const sibling = `https://${SIBLING_HOST}`;
    let sessionId = randomBytes(16).toString("base64url");
    let signedInUat: string | null = null;
    if (state !== "never signed in") {
      const signIn = await getJson<{ sessionId: string; uat: string }>(context, `${app}${BASE_PATH}/signin`);
      sessionId = signIn.sessionId;
      signedInUat = signIn.uat;
      if (state === "signed out") await getJson(context, `${app}${BASE_PATH}/signout`);
    }
    const plants = prodPlants(sessionId, how);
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
    return caseRecord({
      label: prodCaseLabel(state),
      run: "production",
      state,
      how,
      names: PROD_NAMES,
      signedInUat,
      plants,
      plantErrors: new Map(),
      stored: await storedCookies(context),
      echo,
    });
  } finally {
    await context.close();
  }
}

const BASELINE_LABEL = "production: baseline, no plants";
const PLANT_METHODS = ["Set-Cookie from the sibling host", "document.cookie"] as const;
const PROD_STATES = ["signed in", "signed out", "never signed in"] as const;
const DEV_METHODS = ["cookie API", "document.cookie"] as const;
const EXPECTED_CASES = {
  development: DEV_METHODS.flatMap((how) => DEV_DUPLICATE_COUNTS.map((n) => `${devCaseLabel(n)} (${how})`)),
  production: [`${BASELINE_LABEL} (none)`, ...PLANT_METHODS.flatMap((how) => PROD_STATES.map((state) => `${prodCaseLabel(state)} (${how})`))],
};

/** Whether the production leg can run in this browser: signed in with no plants, the real cookies arrive and match. */
async function prodBaseline(browser: Browser): Promise<{ ok: boolean; detail: string; record: CaseRecord | null }> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const signIn = await getJson<{ sessionId: string; uat: string }>(context, `https://${APP_HOST}${BASE_PATH}/signin`);
    const echo = await getJson<Echo>(context, `https://${APP_HOST}${PROBE_PATH}`);
    const record = caseRecord({
      label: BASELINE_LABEL,
      run: "production",
      state: "signed in",
      how: "none",
      names: PROD_NAMES,
      signedInUat: signIn.uat,
      plants: [],
      plantErrors: new Map(),
      stored: await storedCookies(context),
      echo,
    });
    // With nothing planted, every browser must store, send and match the real cookies for the leg to count as run.
    const ok = record.strictFindings.length === 0;
    return { ok, detail: ok ? "the real session, refresh and uat cookies were stored, sent and matched" : record.strictFindings.join("; "), record };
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

/** Writes the record, reads it back from disk and returns what the record's rule finds in the copy read back. */
async function writeAndJudge(
  name: string,
  record: ProbeRecord,
  expected: readonly string[],
  testInfo: { attach(name: string, options: { path: string; contentType: string }): Promise<void> },
): Promise<{ path: string; findings: string[] }> {
  mkdirSync(RECORD_DIR, { recursive: true });
  const path = join(RECORD_DIR, `${name}.json`);
  writeFileSync(path, formatRecord(record));
  await testInfo.attach(`${name}.json`, { path, contentType: "application/json" });
  const written = JSON.parse(readFileSync(path, "utf8")) as ProbeRecord;
  return { path, findings: recordFindings(written, expected) };
}

test("development cookie mode over http: planted refresh duplicates and lookalike names", async ({ browserName, playwright, probe }, testInfo) => {
  const browserType = playwright[browserName];
  const gate = gateFor(browserName, process.platform, "development");
  const { value: record, leftovers } = await withBrowser(browserType, {}, async (browser) => {
    const cases: CaseRecord[] = [];
    for (const how of DEV_METHODS) {
      for (const duplicates of DEV_DUPLICATE_COUNTS) cases.push(await devCase(browser, probe.devOrigin, how, duplicates));
    }
    return {
      test: "TST-0072",
      run: "development cookie mode over http",
      browser: browserName,
      browserVersion: browser.version(),
      platform: process.platform,
      ...runStamp(),
      ...gate,
      origin: "http://127.0.0.1:<port>",
      leg: { ran: true, method: "plain http on a loopback address" },
      cases,
    };
  });
  const { path, findings } = await writeAndJudge(`${browserName}-development`, record, EXPECTED_CASES.development, testInfo);
  expect(findings, `record (${gate.gate}, ${gate.rule} rule): ${path}`).toEqual([]);
  expect(leftovers, "browser processes still running after close").toEqual([]);
});

test("production cookie names over https on sibling hosts: signed in, signed out and never signed in", async ({ browserName, playwright, probe }, testInfo) => {
  const browserType = playwright[browserName];
  const gate = gateFor(browserName, process.platform, "production");
  const proxyFrom = probe.proxy.output().length;
  const attempts: { method: string; result: string }[] = [];
  const { value: record, leftovers } = await withBrowser(browserType, { proxy: { server: probe.proxyServer } }, async (browser) => {
    const baseline = await prodBaseline(browser);
    attempts.push({ method: "loopback proxy and ignoreHTTPSErrors", result: baseline.ok ? "ran" : `could not run: ${baseline.detail}` });
    const cases: CaseRecord[] = baseline.record === null ? [] : [baseline.record];
    if (baseline.ok) {
      for (const how of PLANT_METHODS) {
        for (const state of PROD_STATES) cases.push(await prodCase(browser, how, state));
      }
    }
    return {
      test: "TST-0072",
      run: "production cookie names over https on sibling hosts",
      browser: browserName,
      browserVersion: browser.version(),
      platform: process.platform,
      ...runStamp(),
      ...gate,
      hosts: { app: APP_HOST, sibling: SIBLING_HOST, registrableDomain: REGISTRABLE_DOMAIN },
      leg: baseline.ok ? { ran: true, method: "loopback proxy and ignoreHTTPSErrors", attempts } : { ran: false, method: "not run", attempts },
      proxy: proxyTunnels(probe.proxy, proxyFrom),
      cases,
    };
  });
  const { path, findings } = await writeAndJudge(`${browserName}-production`, record, EXPECTED_CASES.production, testInfo);
  expect(findings, `record (${gate.gate}, ${gate.rule} rule): ${path}`).toEqual([]);
  expect(leftovers, "browser processes still running after close").toEqual([]);
});

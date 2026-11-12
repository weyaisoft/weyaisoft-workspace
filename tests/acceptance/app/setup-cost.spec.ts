// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0075 REQ-0076 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0062
// The measured cost of Convex's per-request auth setup. The routes registerRoutes mounts build the secrets and the auth
// object on every request (the Convex backend keeps no module state between requests, so nothing is cached): one key import
// and the derivations, on auth requests only. This case times a request that does that setup and is refused at the cookie
// check (POST /auth/token with no cookie) against a request the router answers without running an action, over the
// deployment's own HTTP origin, and records the numbers. A run started with EVO_ACCEPTANCE_RECORD=1 writes them, and the
// version of each browser it ran, to recorded-facts.json beside this file, as the local-backend suite writes its facts.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.js";

const FACTS_FILE = join(import.meta.dirname, "recorded-facts.json");
const WARM_UP = 20;
const SAMPLES = 100;

interface Facts {
  recordedWith?: Record<string, string>;
  authSetupCost?: Record<string, number | string>;
  browsers?: Record<string, string>;
}

const quantile = (sorted: number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;
const round = (value: number): number => Math.round(value * 100) / 100;

test("the per-request auth setup has a measured cost, and the browser's version is recorded", async ({ stack, browser, browserName }) => {
  test.setTimeout(120_000);
  const facts: Facts = existsSync(FACTS_FILE) ? (JSON.parse(readFileSync(FACTS_FILE, "utf8")) as Facts) : {};
  facts.browsers = { ...facts.browsers, [browserName]: browser.version() };

  if (browserName === "chromium") {
    const withSetup = async (): Promise<number> => {
      const started = performance.now();
      const response = await fetch(`${stack.siteUrl}/auth/token`, { method: "POST", headers: { origin: stack.origin } });
      await response.arrayBuffer();
      expect(response.status, "refused at the cookie check, after the setup").toBe(401);
      return performance.now() - started;
    };
    const routerOnly = async (): Promise<number> => {
      const started = performance.now();
      const response = await fetch(`${stack.siteUrl}/not-an-auth-route`);
      await response.arrayBuffer();
      expect(response.status, "answered by the router").toBe(404);
      return performance.now() - started;
    };
    for (let index = 0; index < WARM_UP; index++) {
      await withSetup();
      await routerOnly();
    }
    // Interleaved, so a drift in the machine's load falls on both alike.
    const setup: number[] = [];
    const router: number[] = [];
    for (let index = 0; index < SAMPLES; index++) {
      setup.push(await withSetup());
      router.push(await routerOnly());
    }
    setup.sort((a, b) => a - b);
    router.sort((a, b) => a - b);
    const cost = {
      samples: SAMPLES,
      authRequestMedianMs: round(quantile(setup, 0.5)),
      authRequestP95Ms: round(quantile(setup, 0.95)),
      routerOnlyMedianMs: round(quantile(router, 0.5)),
      routerOnlyP95Ms: round(quantile(router, 0.95)),
      extraMedianMs: round(quantile(setup, 0.5) - quantile(router, 0.5)),
    };
    facts.authSetupCost = cost;
    facts.recordedWith = { node: process.version, platform: `${process.platform}-${process.arch}`, convexBackend: "precompiled-2026-10-22-1447815" };
    await test.info().attach("auth-setup-cost", { body: JSON.stringify(cost, null, 2), contentType: "application/json" });
    test.info().annotations.push({ type: "auth-setup-cost", description: JSON.stringify(cost) });
    console.log(`auth setup cost: ${JSON.stringify(cost)}`);
    // Not a speed gate: it catches a run whose numbers mean nothing (a request that failed, a clock that did not move).
    expect(cost.authRequestMedianMs).toBeGreaterThan(0);
    expect(cost.authRequestMedianMs).toBeLessThan(2_000);
  }

  if (process.env["EVO_ACCEPTANCE_RECORD"] === "1") writeFileSync(FACTS_FILE, `${JSON.stringify(facts, null, 2)}\n`);
});

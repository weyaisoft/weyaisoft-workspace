// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0019 ARC-0024 TST-0075
// One load of / in headless Chromium under the policy the server sends: the page loads and hydrates with AuthProvider
// and the Convex client mounted, with no Content-Security-Policy violation and no console error, on the production
// build and on the dev server. The browser is launched headless only; no window opens.

import { type Browser, chromium } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MODES, type Upstream, serveCopy, serverValues, startUpstream, stopAll } from "./harness.js";

interface Observed {
  readonly violations: string[];
  readonly errors: string[];
}

describe.each(MODES)("one load of / in headless Chromium on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let browser: Browser | undefined;
  let app: Awaited<ReturnType<typeof serveCopy>> | undefined;

  beforeAll(async () => {
    upstream = await startUpstream();
    app = await serveCopy(mode, await serverValues(upstream.origin));
    browser = await chromium.launch({ headless: true });
  }, 180_000);

  afterAll(async () => {
    await browser?.close();
    await stopAll();
    await upstream?.close();
    app?.remove();
  });

  async function load(): Promise<Observed> {
    const page = await (browser as Browser).newPage();
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { cspViolations: string[] }).cspViolations = seen;
      document.addEventListener("securitypolicyviolation", (event) => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
    });
    const response = await page.goto(`${app?.origin}/`, { waitUntil: "load" });
    expect(response?.status()).toBe(200);
    // The router removes $_TSR once it has hydrated and the server stream has ended.
    await page.waitForFunction(() => !("$_TSR" in window), undefined, { timeout: 30_000 });
    await page.waitForLoadState("networkidle");
    const violations = await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations);
    await page.close();
    return { violations, errors };
  }

  it("loads and hydrates with no CSP violation and no console error", async () => {
    const observed = await load();
    expect(observed.violations).toEqual([]);
    expect(observed.errors).toEqual([]);
  }, 60_000);
});

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0024 TST-0075
// A developer's .env.local in the example folder never reaches a test server, so the tests' outcome does not depend
// on it. The test plants a recognisable .env.local in a scratch copy of the app, never in the example folder itself.
// The control shows the plant is real: Vite loads it when the server runs in that folder. The harness serves a fresh
// copy of the app's sources instead, which holds no env file, and the planted values stay out.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MODES, type Upstream, appCopy, serveCopy, serverValues, startApp, startUpstream, stopAll, throwawayPublicKeys } from "./harness.js";

// A recognisable proxy secret in the form fromEnv accepts: 32 bytes of "Z". It is a marker, not a secret.
const PLANTED_SECRET = Buffer.alloc(32, "Z").toString("base64url");

describe("a .env.local in the folder the app is copied from", () => {
  let trap: Upstream | undefined;
  let upstream: Upstream | undefined;
  let source: ReturnType<typeof appCopy> | undefined;
  let plantedConvexUrl = "";

  beforeAll(async () => {
    trap = await startUpstream();
    upstream = await startUpstream();
    source = appCopy();
    plantedConvexUrl = `${trap.origin.replace("http://127.0.0.1", "http://localhost")}`;
    const planted = [
      `EVO_AUTH_PROXY_SECRET=${PLANTED_SECRET}`,
      `EVO_AUTH_PUBLIC_KEYS=${await throwawayPublicKeys()}`,
      `VITE_CONVEX_SITE_URL=${trap.origin}`,
      `VITE_CONVEX_URL=${plantedConvexUrl}`,
    ];
    writeFileSync(join(source.path, ".env.local"), `${planted.join("\n")}\n`);
  }, 60_000);

  afterAll(async () => {
    await stopAll();
    await trap?.close();
    await upstream?.close();
    source?.remove();
  });

  it("is loaded by Vite when the server runs in that folder (the control)", async () => {
    const app = await startApp("dev", source?.path ?? "", {});
    try {
      const response = await fetch(`${app.origin}/auth/me`);
      await response.arrayBuffer();
      expect(response.status).toBe(200);
      expect(trap?.requests.at(-1)?.headers["x-evo-proxy-secret"]).toBe(PLANTED_SECRET);
    } finally {
      await stopAll();
    }
  }, 120_000);

  it.each(MODES)("never reaches a %s test server, which runs from a copy without it", async (mode) => {
    const trapped = trap?.requests.length ?? 0;
    const values = await serverValues(upstream?.origin ?? "");
    const app = await serveCopy(mode, values, source?.path);
    try {
      const proxied = await fetch(`${app.origin}/auth/me`);
      await proxied.arrayBuffer();
      expect(proxied.status).toBe(200);
      expect(upstream?.requests.at(-1)?.headers["x-evo-proxy-secret"]).toBe(values.EVO_AUTH_PROXY_SECRET);

      const page = await fetch(`${app.origin}/`);
      const html = await page.text();
      const policy = page.headers.get("content-security-policy") ?? "";
      expect(policy).toContain(values.VITE_CONVEX_URL as string);
      expect(policy).not.toContain(plantedConvexUrl);
      expect(html).not.toContain(plantedConvexUrl);
      expect(trap?.requests.length).toBe(trapped);
    } finally {
      await stopAll();
      app.remove();
    }
  }, 180_000);

  it("leaves the variable unset on a test server the test gives none", async () => {
    const trapped = trap?.requests.length ?? 0;
    const values = await serverValues(upstream?.origin ?? "");
    delete values.EVO_AUTH_PROXY_SECRET;
    const app = await serveCopy("dev", values, source?.path);
    try {
      const response = await fetch(`${app.origin}/auth/me`);
      await response.arrayBuffer();
      expect(response.status).toBe(500);
      expect(app.child.output()).toContain("EVO_AUTH_PROXY_SECRET: is not set");
      expect(trap?.requests.length).toBe(trapped);
    } finally {
      await stopAll();
      app.remove();
    }
  }, 120_000);
});

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0024 TST-0075
// A server missing a required variable serves no page and proxies no request: the proxy and getAuth are built at the
// top of one server-only module, so its failure repeats for every request. Each request gets a 500, the server's log
// names the variable each time, and no value the server was given appears in a response or in its output. The body
// is Start's own generic 500, which names nothing, so a visitor learns nothing about the configuration.

import { afterAll, describe, expect, it } from "vitest";

import { MODES, type Upstream, serveCopy, serverValues, startUpstream, stopAll } from "./harness.js";

const REQUIRED = ["EVO_AUTH_PROXY_SECRET", "EVO_AUTH_PUBLIC_KEYS"] as const;
const REQUESTS = ["/", "/auth/me", "/", "/auth/me"];

describe.each(MODES)("a %s server missing a required variable", (mode) => {
  const upstreams: Upstream[] = [];

  afterAll(async () => {
    await stopAll();
    await Promise.all(upstreams.map((upstream) => upstream.close()));
  });

  it.each(REQUIRED)("without %s answers every request with a 500 and names it in its log only", async (missing) => {
    const upstream = await startUpstream();
    upstreams.push(upstream);
    const values = await serverValues(upstream.origin);
    delete values[missing];
    const app = await serveCopy(mode, values);
    try {
      const bodies: string[] = [];
      for (const path of REQUESTS) {
        const response = await fetch(`${app.origin}${path}`, { headers: { accept: "text/html", "sec-fetch-dest": "document" } });
        const body = await response.text();
        expect(response.status, `${path}: ${body}`).toBe(500);
        bodies.push(body);
      }
      expect(upstream.requests).toHaveLength(0);

      const output = app.child.output();
      expect(output.split(`${missing}: is not set`).length - 1).toBeGreaterThanOrEqual(REQUESTS.length);
      // Planted values: every value the server was given except the plain loopback URLs, plus the public key's x.
      const planted = [values.EVO_AUTH_PROXY_SECRET, values.EVO_AUTH_PUBLIC_KEYS, ...(values.EVO_AUTH_PUBLIC_KEYS ? [JSON.parse(values.EVO_AUTH_PUBLIC_KEYS)[0].x as string] : [])];
      for (const value of planted.filter((item): item is string => item !== undefined)) {
        expect(output).not.toContain(value);
        for (const body of bodies) expect(body).not.toContain(value);
      }
    } finally {
      await stopAll();
      app.remove();
    }
  }, 180_000);
});

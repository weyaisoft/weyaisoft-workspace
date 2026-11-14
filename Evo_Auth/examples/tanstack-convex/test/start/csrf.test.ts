// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0024 TST-0075
// Start's CSRF check for server functions, which the example lists again beside its own middleware: a cross-site call
// to the root loader's server function is refused, a same-origin one is served, and the check does not run for
// /auth/*, whose endpoints check Origin themselves. The server function's URL is read from the code the server sends
// the browser: the module the dev server serves, or the production bundle the page loads.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type App, MODES, type Mode, type Upstream, serveCopy, serverValues, startUpstream, stopAll } from "./harness.js";

/** The root loader's server function URL, as the browser's code would call it. */
async function loaderUrl(mode: Mode, origin: string): Promise<string> {
  if (mode === "dev") {
    const module = await (await fetch(`${origin}/src/routes/__root.tsx`)).text();
    const ids = [...module.matchAll(/createClientRpc\("([A-Za-z0-9_-]+)"\)/g)].map((match) => match[1]);
    expect(ids).toHaveLength(1);
    return `${origin}/_serverFn/${ids[0]}`;
  }
  const page = await (await fetch(`${origin}/`)).text();
  const sources = [...page.matchAll(/<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"/g)].map((match) => match[1]);
  expect(sources).toHaveLength(1);
  const bundle = await (await fetch(`${origin}${sources[0]}`)).text();
  const ids = [...new Set([...bundle.matchAll(/`([0-9a-f]{64})`/g)].map((match) => match[1]))];
  expect(ids).toHaveLength(1);
  return `${origin}/_serverFn/${ids[0]}`;
}

describe.each(MODES)("the CSRF check on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let app: (App & { remove(): void }) | undefined;
  let url = "";

  beforeAll(async () => {
    upstream = await startUpstream();
    app = await serveCopy(mode, await serverValues(upstream.origin));
    url = await loaderUrl(mode, app.origin);
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    app?.remove();
  });

  // createServerFn() makes a GET server function; the CSRF check runs before Start looks at the method.
  const call = (headers: Record<string, string>, method = "GET"): Promise<Response> =>
    fetch(url, { method, headers: { "x-tsr-serverFn": "true", ...headers } });

  it("serves a same-origin call to the root loader's server function", async () => {
    const response = await call({ "sec-fetch-site": "same-origin" });
    const body = await response.text();
    expect(response.status, body).toBe(200);
    expect(body).toContain("signed-out");
  });

  it("refuses a cross-site call by Sec-Fetch-Site", async () => {
    const response = await call({ "sec-fetch-site": "cross-site" });
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("signed-out");
  });

  it("refuses a call from another origin by Origin", async () => {
    const response = await call({ origin: "http://attacker.example" });
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("signed-out");
  });

  it("refuses a cross-site POST to it", async () => {
    const response = await call({ "sec-fetch-site": "cross-site", origin: "http://attacker.example" }, "POST");
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("signed-out");
  });

  it("does not run for /auth/*: a cross-site POST is relayed for the endpoint's own Origin check", async () => {
    const before = upstream?.requests.length ?? 0;
    const response = await fetch(`${app?.origin}/auth/token`, {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site", origin: "http://attacker.example" },
    });
    await response.arrayBuffer();
    expect(response.status).toBe(200);
    expect(upstream?.requests.length).toBe(before + 1);
    expect(upstream?.requests.at(-1)?.headers.origin).toBe("http://attacker.example");
  });
});

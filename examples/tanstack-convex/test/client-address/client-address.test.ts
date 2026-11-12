// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0036 REQ-0077 REQ-0079 REQ-0083 ARC-0012 ARC-0016 ARC-0024
// The socket recipe on the pinned TanStack Start version: getRequestIP() with no options, as the proxy route calls it,
// gives the TCP peer address, and no header the client sends changes it. The proxy sends exactly what clientAddress
// returned as X-Evo-Client-IP, so the upstream's record of that header is getRequestIP()'s answer; an undefined answer
// would be refused by the proxy and never reach the upstream. Run against the dev server and the production build.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type App, type Upstream, buildApp, scratchDir, startApp, startUpstream, stopAll, throwawaySecret } from "../start/harness.js";

const FORGED: ReadonlyArray<readonly [string, string]> = [
  ["X-Forwarded-For", "203.0.113.9"],
  ["X-Real-IP", "203.0.113.10"],
  ["Forwarded", "for=203.0.113.11"],
  ["X-Evo-Client-IP", "203.0.113.12"],
];

describe.each(["dev", "preview"] as const)("getRequestIP() on the %s server", (mode) => {
  let upstream: Upstream | undefined;
  let scratch: ReturnType<typeof scratchDir> | undefined;
  let app: App;

  beforeAll(async () => {
    upstream = await startUpstream();
    const values = { EVO_AUTH_PROXY_SECRET: throwawaySecret(), VITE_CONVEX_SITE_URL: upstream.origin };
    if (mode === "preview") {
      scratch = scratchDir("client-address-");
      await buildApp(scratch.path, {});
    }
    app = await startApp(mode, values, scratch?.path);
  }, 180_000);

  afterAll(async () => {
    await stopAll();
    await upstream?.close();
    scratch?.remove();
  });

  async function addressSeenFor(headers: Record<string, string>): Promise<string | string[] | undefined> {
    const requests = upstream?.requests ?? [];
    const before = requests.length;
    const response = await fetch(`${app.origin}/auth/me`, { headers });
    await response.arrayBuffer();
    expect(response.status, `the proxy relayed the request; server output:\n${app.child.output()}`).toBe(200);
    expect(requests.length).toBe(before + 1);
    return requests.at(-1)?.headers["x-evo-client-ip"];
  }

  it("gives 127.0.0.1 for a local request", async () => {
    expect(await addressSeenFor({})).toBe("127.0.0.1");
  });

  it.each(FORGED)("gives 127.0.0.1 when the client sends a forged %s header", async (name, value) => {
    expect(await addressSeenFor({ [name]: value })).toBe("127.0.0.1");
    const received = upstream?.requests.at(-1)?.headers ?? {};
    for (const [forged] of FORGED) {
      if (forged.toLowerCase() !== "x-evo-client-ip") expect(received[forged.toLowerCase()]).toBeUndefined();
    }
  });

  it("gives 127.0.0.1 with every forged header at once", async () => {
    expect(await addressSeenFor(Object.fromEntries(FORGED))).toBe("127.0.0.1");
  });
});

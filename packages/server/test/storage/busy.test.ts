// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0115 REQ-0119 TST-0111
// TST-0111, the busy writer through core's handler: a second connection holds BEGIN IMMEDIATE past busy_timeout while
// a request needs a write. The request is answered exactly as the same request is when the storage throws a plain
// error: unavailable (503), no Retry-After, no cookie, the same log line, and nothing of SQLite's in the body or the
// log. Sign-out leaves the throw to the handler, which logs handler.failed; a refresh goes through the signing
// pipeline, which logs pipeline.commit_failed for any storage throw.

import { describe, expect, it } from "vitest";
import type { Storage } from "@evo-auth/core";
import { secondConnection } from "./support.js";
import { Browser, createWorld } from "./world.js";

async function answer(response: Response) {
  return { status: response.status, retryAfter: response.headers.get("retry-after"), body: await response.text(), cookies: response.headers.getSetCookie() };
}

describe("a database another connection holds past busy_timeout", () => {
  it("answers a refresh and a sign-out as unavailable without Retry-After, logged as any storage throw is", { timeout: 60_000 }, async () => {
    // The same world answers each comparison request with a storage that throws a plain error.
    let throwing = false;
    const world = await createWorld({
      storage: (storage) =>
        Object.fromEntries(
          Object.entries(storage).map(([name, operation]) => [
            name,
            (...args: unknown[]) => (throwing ? Promise.reject(new Error("test: the storage fails")) : (operation as (...rest: unknown[]) => Promise<unknown>)(...args)),
          ]),
        ) as unknown as Storage,
    });
    const browser = new Browser(world);
    expect((await browser.signIn()).status).toBe(303);

    for (const [path, event] of [
      ["/token", "pipeline.commit_failed"],
      ["/signout", "handler.failed"],
    ] as const) {
      const holder = secondConnection(world.path);
      holder.exec("BEGIN IMMEDIATE");
      const started = Date.now();
      const busy = await answer(await browser.send(path, "POST"));
      const waited = Date.now() - started;
      holder.exec("ROLLBACK");
      const busyLog = world.logLines.at(-1);

      throwing = true;
      const thrown = await answer(await browser.send(path, "POST"));
      throwing = false;

      expect(waited, path).toBeGreaterThanOrEqual(4_900);
      expect(busy, path).toEqual({ status: 503, retryAfter: null, body: JSON.stringify({ error: "unavailable" }), cookies: [] });
      expect(busy, path).toEqual(thrown);
      expect(busyLog, path).toEqual([event, "unavailable"]);
      expect(world.logLines.at(-1), path).toEqual([event, "unavailable"]);
    }
    expect(JSON.stringify(world.logLines)).not.toMatch(/locked|sqlite/i);

    // The session is untouched: a refresh works once the other connection lets go.
    expect((await browser.send("/token", "POST")).status).toBe(200);
  });
});

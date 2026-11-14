// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (start): evo-auth-server start loads the options, listens on 127.0.0.1 and answers over HTTP; on the stop
// request that SIGTERM makes it closes the server, so the lease is released and the command ends with exit 0. A refusal
// at start (a missing secret, the lease held, the port in use) prints its message and exits 1 with nothing left held.
// The signal itself is not sent: the command registers a handler through the io it is given, and the test calls it
// as the process's SIGTERM would. Every server listens on a port the system gave, on 127.0.0.1, and is stopped by its test.

import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secondConnection } from "../storage/support.js";
import { send } from "../server/support.js";
import { liveProject, newFolder, runWith, start } from "./support.js";

/** A request the sign-in server answers without a session: the start of a sign-in, redirecting to the provider. */
const PROBE = "/auth/github/start?redirect=https%3A%2F%2Fapp.example.com%2F";

function leaseRows(database: string): number {
  return Number(secondConnection(database).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"]);
}

describe("evo-auth-server start", () => {
  it("listens, answers over HTTP, and on the stop request finishes, releases the lease and exits 0", async () => {
    const live = await liveProject();
    const started = start(live);
    const port = await started.listening;
    expect(port).toBe(live.port);
    expect(started.out).toEqual([`evo-auth-server is listening on http://127.0.0.1:${port}, database ${live.database}.`]);

    const reply = await send(port, PROBE, { headers: { "x-forwarded-for": "203.0.113.7" } });
    expect(reply.status).toBe(302);
    expect(leaseRows(live.database)).toBe(1);

    expect(started.armed()).toBe(1);
    expect(started.stop()).toBe(true);
    expect(await started.finished).toBe(0);
    expect(started.armed()).toBe(0);
    expect(started.err).toEqual([]);
    expect(leaseRows(live.database)).toBe(0);
    await expect(send(port, PROBE, { headers: { "x-forwarded-for": "203.0.113.7" } })).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("refuses to start while another server holds the lease, naming it, and leaves the first server's lease alone", async () => {
    const first = await liveProject();
    const running = start(first);
    await running.listening;
    const second = await liveProject({ database: first.database });
    const refused = start(second);
    expect(await refused.finished).toBe(1);
    expect(refused.err.join("\n")).toMatch(/^runner_lease: another server is running on this database file/);
    expect(refused.out).toEqual([]);
    expect(leaseRows(first.database)).toBe(1);
    running.stop();
    expect(await running.finished).toBe(0);
    expect(leaseRows(first.database)).toBe(0);
  });

  it("refuses a missing secret by name, before it creates the database file", async () => {
    const live = await liveProject({ database: join(newFolder(), "never-made.sqlite") });
    const { EVO_AUTH_SECRET: _omitted, ...env } = live.env;
    const result = await runWith(live.dir, { env }, "start");
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toContain("EVO_AUTH_SECRET");
    for (const value of Object.values(live.env)) expect(result.err).not.toContain(value);
    expect(existsSync(live.database)).toBe(false);
  });

  it("refuses a webhook endpoint with no secret, naming the variable, and holds no lease", async () => {
    const live = await liveProject({ webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook" }], withoutSecret: ["app"] });
    const result = await runWith(live.dir, { env: live.env }, "start");
    expect(result.code).toBe(1);
    expect(result.err).toBe("webhooks: EVO_AUTH_WEBHOOK_APP_SECRET is not set; each webhook endpoint needs its secret.");
    expect(leaseRows(live.database)).toBe(0);
  });

  it("refuses a port that is in use, and releases the lease and the file", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = taken.address() as { port: number };
      const live = await liveProject({ port });
      const refused = start(live);
      expect(await refused.finished).toBe(1);
      expect(refused.err).toEqual([`listen.port ${port} is already in use on 127.0.0.1; stop what holds it, or choose another port in evo-auth.server.mjs.`]);
      expect(refused.armed()).toBe(0);
      expect(leaseRows(live.database)).toBe(0);
    } finally {
      await new Promise<void>((resolve) => taken.close(() => resolve()));
    }
  });
});

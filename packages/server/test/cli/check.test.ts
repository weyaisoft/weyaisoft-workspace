// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (check): evo-auth-server check reports the database file's schema version beside the one this release
// reads, the runner lease, each webhook endpoint's URL and each secret the server needs, by name, and exits 0 for a
// good setup. A missing webhook secret, a bad URL, a missing secret and a file from another release are each named and
// exit 1. It reads only: the file is unchanged, no lease is taken, and no value of the environment is printed.

import { readFileSync, readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION } from "../../src/storage/schema.js";
import { secondConnection } from "../storage/support.js";
import { liveProject, runWith, start } from "./support.js";

/** A version only a newer release would write. */
const NEWER = SCHEMA_VERSION + 1;

function setVersion(path: string, version: number): void {
  const database = new DatabaseSync(path);
  try {
    database.exec(`PRAGMA user_version = ${version}`);
  } finally {
    database.close();
  }
}

describe("evo-auth-server check", () => {
  it("reports a good setup and exits 0, showing no value and changing nothing", async () => {
    const live = await liveProject({ webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook?token=query-value" }] });
    const bytes = readFileSync(live.database);
    const files = readdirSync(live.dir).sort();
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out.split("\n")).toEqual([
      "Server options: evo-auth.server.mjs",
      `Database: ${live.database}`,
      `  Schema version ${SCHEMA_VERSION}; this release reads ${SCHEMA_VERSION}.`,
      "  Runner lease: free; no server is running the background work on this file.",
      "Webhook endpoints:",
      "  app: http://127.0.0.1:9/hook",
      "    EVO_AUTH_WEBHOOK_APP_SECRET: present",
      "Secrets (by variable name; values are never shown):",
      "  EVO_AUTH_SECRET: present",
      "  EVO_AUTH_SIGNING_KEY: present",
      "  EVO_AUTH_PUBLIC_KEYS: present",
      "  EVO_AUTH_PROXY_SECRET: not set; not needed, the client address comes from trustedProxies or the development cookie mode.",
      "Everything the server needs is in place.",
    ]);
    for (const value of [...Object.values(live.env), "query-value"]) expect(result.out).not.toContain(value);
    expect(readFileSync(live.database).equals(bytes)).toBe(true);
    expect(readdirSync(live.dir).sort()).toEqual(files);
    expect(Number(secondConnection(live.database).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"])).toBe(0);
  });

  it("names a missing webhook secret, a bad URL and a missing secret, without a value, and exits 1", async () => {
    const live = await liveProject({
      webhooks: [
        { id: "app", url: "https://app.example.com/hook" },
        { id: "other", url: "ftp://other.example.com/hook" },
      ],
      withoutSecret: ["app"],
    });
    const { EVO_AUTH_SECRET: _omitted, ...env } = live.env;
    const result = await runWith(live.dir, { env }, "check");
    expect(result.code).toBe(1);
    expect(result.out).toContain("  PROBLEM: webhooks: EVO_AUTH_WEBHOOK_APP_SECRET is not set; each webhook endpoint needs its secret.");
    expect(result.out).toContain("  PROBLEM: webhook endpoint other: the url must be https, or http on localhost, 127.0.0.1 or [::1].");
    expect(result.out).toMatch(/PROBLEM: EVO_AUTH_SECRET /);
    expect(result.out).not.toContain("  EVO_AUTH_SECRET: present");
    expect(result.out.endsWith("3 problems found.")).toBe(true);
    for (const value of Object.values(live.env)) expect(result.out).not.toContain(value);
  });

  it("reports the lease as held while a server runs", async () => {
    const live = await liveProject();
    const running = start(live);
    await running.listening;
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/^ {2}Runner lease: held until \d{4}-\d\d-\d\dT[\d:.]+Z\.$/m);
    running.stop();
    expect(await running.finished).toBe(0);
  });

  it("reports a file another release wrote, both versions named, and exits 1", async () => {
    const live = await liveProject();
    setVersion(live.database, NEWER);
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(1);
    expect(result.out).toContain(`  Schema version ${NEWER}; this release reads ${SCHEMA_VERSION}.`);
    expect(result.out).toContain("PROBLEM: the file was written by a newer release, which this release does not read.");
  });

  it("says a missing database file is made by start, and creates nothing", async () => {
    const live = await liveProject();
    rmSync(live.database);
    const result = await runWith(live.dir, { env: live.env }, "check");
    expect(result.code).toBe(0);
    expect(result.out).toContain("  The file does not exist yet; start creates it.");
    expect(readdirSync(live.dir)).toEqual(["evo-auth.server.mjs"]);
  });
});

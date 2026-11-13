// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (webhooks): webhooks failed lists the deliveries that gave up, and says so when none did; webhooks
// redeliver makes a failed delivery due again with the same id, and refuses an id that is unknown or whose delivery is
// not failed, each with one line. Neither sends anything or takes the lease.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secondConnection } from "../storage/support.js";
import { newFolder, optionsText, project, run } from "./support.js";

const FIRST = Date.UTC(2026, 10, 13, 10, 0, 0);

/** Puts a delivery row in the file, as a server that tried it would have left it. */
function seed(database: string, id: string, state: "pending" | "delivered" | "failed", attempts: number, firstAttemptAt: number | null): void {
  secondConnection(database).run(
    `INSERT INTO "webhook_deliveries" ("id", "endpointId", "type", "body", "firstAttemptAt", "nextAttemptAt", "attempts", "state") VALUES (?, 'app', 'user.updated', '{}', ?, 0, ?, ?)`,
    [id, firstAttemptAt, attempts, state],
  );
}

function row(database: string, id: string): Record<string, unknown> | undefined {
  return secondConnection(database).get(`SELECT "id", "state", "attempts", "firstAttemptAt" FROM "webhook_deliveries" WHERE "id" = ?`, [id]);
}

function leases(database: string): number {
  return Number(secondConnection(database).get(`SELECT count(*) AS "n" FROM "runner_lease"`, [])?.["n"]);
}

describe("evo-auth-server webhooks failed", () => {
  it("says so when no delivery has failed", async () => {
    const { dir, database } = await project();
    seed(database, "msg_pending", "pending", 1, FIRST);
    seed(database, "msg_done", "delivered", 1, FIRST);
    const result = await run(dir, "webhooks", "failed");
    expect(result).toEqual({ code: 0, out: "No webhook deliveries have failed.", err: "" });
  });

  it("lists only the deliveries that gave up: id, endpoint, event type, when first tried and attempts", async () => {
    const { dir, database } = await project();
    seed(database, "msg_pending", "pending", 1, FIRST);
    seed(database, "msg_gone", "failed", 8, FIRST);
    seed(database, "msg_done", "delivered", 1, FIRST);
    const result = await run(dir, "webhooks", "failed");
    expect(result.code).toBe(0);
    expect(result.out).toBe("msg_gone  endpoint app  user.updated  first tried 2026-11-13T10:00:00.000Z  8 attempts");
    expect(leases(database)).toBe(0);
  });

  it("refuses a path with no database file, and does not create one", async () => {
    const dir = newFolder();
    writeFileSync(join(dir, "evo-auth.server.mjs"), optionsText("./missing.sqlite"));
    const result = await run(dir, "webhooks", "failed");
    expect(result.code).toBe(1);
    expect(result.err).toBe("webhooks failed refused: there is no database file at missing.sqlite, the path the server options name.");
    expect(existsSync(join(dir, "missing.sqlite"))).toBe(false);
  });
});

describe("evo-auth-server webhooks redeliver <id>", () => {
  it("makes a failed delivery due again with the same id and a fresh schedule, and sends nothing", async () => {
    const { dir, database } = await project();
    seed(database, "msg_gone", "failed", 8, FIRST);
    const result = await run(dir, "webhooks", "redeliver", "msg_gone");
    expect(result).toEqual({ code: 0, out: "Delivery msg_gone is due again. The running server sends it, with the same id.", err: "" });
    expect(row(database, "msg_gone")).toEqual({ id: "msg_gone", state: "pending", attempts: 0, firstAttemptAt: null });
    expect(leases(database)).toBe(0);
  });

  it("refuses an unknown id, and a delivery that is not failed, leaving it as it was", async () => {
    const { dir, database } = await project();
    seed(database, "msg_pending", "pending", 1, FIRST);
    expect(await run(dir, "webhooks", "redeliver", "msg_unknown")).toEqual({ code: 1, out: "", err: "No webhook delivery has the id msg_unknown." });
    expect(await run(dir, "webhooks", "redeliver", "msg_pending")).toEqual({ code: 1, out: "", err: "Delivery msg_pending is pending, not failed, so it was left as it is." });
    expect(row(database, "msg_pending")).toEqual({ id: "msg_pending", state: "pending", attempts: 1, firstAttemptAt: FIRST });
  });
});

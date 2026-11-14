// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0023 REQ-0042 REQ-0043 TST-0079
// TST-0079, the storage part: revokeAllSessions on a user marked deleted answers not_found, writes no row and records
// no event, as banUser does, so no event outlives the deletion's cleanup (REQ-0023). And the jobPending comment in the
// Transaction interface states the rule: true until the job has run.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flows } from "../../src/storage/index.js";
import { addSessions, addUser, counted, createFixture, snapshot, userRow, writesTo } from "./support.js";

describe("revokeAllSessions on a user marked deleted", () => {
  it("answers not_found, writes no row and records no event", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter, { deletedAt: 1 });
    await addSessions(adapter, userId, 2);
    const eventsBefore = adapter.dump("authEvents").length;
    const before = snapshot(adapter);

    const { result, calls } = await counted(adapter, (tx) => flows.revokeAllSessions(tx, userId));

    expect(result).toEqual({ outcome: "not_found" });
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    expect(writesTo(calls, "users")).toEqual([]);
    expect(userRow(adapter, userId).revokedAllAt).toBeUndefined();
    expect(adapter.dump("authEvents")).toHaveLength(eventsBefore);
    expect(snapshot(adapter)).toBe(before);
  });
});

describe("the jobPending comment", () => {
  it("says true until the job has run", () => {
    const source = readFileSync(new URL("../../src/storage/transaction.ts", import.meta.url), "utf8");
    const comment = /\/\*\*([^]*?)\*\/\s*jobPending\(/.exec(source)?.[1] ?? "";
    expect(comment).toContain("True until the job has run.");
    expect(comment).not.toContain("has not started");
  });
});

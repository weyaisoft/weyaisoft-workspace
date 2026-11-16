// The email job on the Convex component (review 15 section 5, the code route's timing): startEmailChallenge schedules
// the app's email job action, through the handle it is given, with the challenge's id as its only argument, and the
// challenge row holds no hash.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createComponentAdapter } from "./harness.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("the email job on the Convex component", () => {
  it("is scheduled with the challenge's id and nothing else, and the row holds no hash", async () => {
    const adapter = createComponentAdapter();
    const started = await adapter.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: "b".repeat(22) });
    const jobs = (await adapter.jobRows()).filter((row) => row.state.kind === "pending");
    const emailJobs = jobs.filter((row) => row.name === "emails:job");
    expect(emailJobs.map((row) => row.args)).toEqual([[{ challengeId: started.challengeId }]]);
    // The sweep beside it carries the settings, as every component job does; the email job carries none.
    expect(jobs.map((row) => row.name).sort()).toEqual([emailJobs[0]?.name, "jobs:sweepEmailChallenges"].sort());
    const [row] = await adapter.dump("emailChallenges");
    expect(Object.keys(row ?? {}).filter((key) => !key.startsWith("_")).sort()).toEqual(["attempts", "binding", "emailLower", "expiresAt", "purpose"]);
  });

  it("schedules a used backup code's notice with its id alone, the count of codes left fixed on the row (review 16 section 15 point 5)", async () => {
    const adapter = createComponentAdapter();
    // A sealed backup code is 71 bytes, 95 base64url characters (review 20 section 2).
    const hash = (fill: number) => Buffer.alloc(71, fill).toString("base64url");
    const userId = await adapter.transact(async (tx) => {
      const now = tx.now();
      const id = await tx.insert("users", { displayName: "Ada", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
      await tx.insert("accounts", { userId: id, provider: "email", providerUserId: "ada@example.com", login: "ada@example.com", linkedAt: now, emailLower: "ada@example.com" });
      await tx.insert("secondFactors", { userId: id, kind: "totp", secretSealed: "s".repeat(74), lastUsedStep: 1, confirmedAt: now, backupCodeHashes: [hash(1), hash(2), hash(3)], createdAt: now });
      return id;
    });
    expect(await adapter.consumeBackupCode(userId, hash(2), true, null)).toEqual({ outcome: "used", remaining: 2 });
    const [row] = await adapter.dump("emailChallenges");
    expect([row?.purpose, row?.codesLeft, row?.codeHash, row?.linkHash]).toEqual(["backup_code_used", 2, undefined, undefined]);
    const emailJobs = (await adapter.jobRows()).filter((job) => job.state.kind === "pending" && job.name === "emails:job");
    expect(emailJobs.map((job) => job.args)).toEqual([[{ challengeId: row?._id }]]);
  });
});

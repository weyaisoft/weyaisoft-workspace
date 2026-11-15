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
});

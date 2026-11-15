// The email job on the Node server (review 15 section 5, the code route's timing). startEmailChallenge writes the job
// row in its own transaction with the challenge's id as its only argument; the runner runs it through its emailJob
// option outside any transaction and deletes the row after, and a throw leaves the row for its next attempt; and through
// createServer the code route answers while the sender is still held, and the job then mails a code that signs in.

import { describe, expect, it, vi } from "vitest";
import { createAuth, type EmailMessage } from "@evo-auth/core";
import { createMemoryClock } from "@evo-auth/core/testing";
import { RUNNER_EVENTS, createJobRunner } from "../../src/jobs/runner.js";
import { Browser, makeSetup, serverOver } from "../server/support.js";
import { closeAfter, context, freshPath, openAdapter, secondConnection } from "../storage/support.js";
import { jobRows } from "./support.js";

const BINDING = "b".repeat(22);
const EMAIL_SEND_FAILED = "email.send_failed";

/** The email job rows of the file, as stored: their job text parsed, and their attempts. */
function emailJobs(path: string): { job: unknown; attempts: number; runAt: number }[] {
  return secondConnection(path)
    .all(`SELECT "job", "attempts", "runAt" FROM "jobs" ORDER BY "runAt", "seq"`, [])
    .map((row) => ({ job: JSON.parse(row["job"] as string) as unknown, attempts: row["attempts"] as number, runAt: row["runAt"] as number }))
    .filter((row) => (row.job as { operation: string }).operation === "sendEmailChallenge");
}

describe("the email job on SQLite", () => {
  it("is written with the challenge's row, its only argument the challenge's id, and the row holds no hash", async () => {
    const path = freshPath();
    const adapter = closeAfter(openAdapter(createMemoryClock(), path));
    const started = await adapter.operations(context()).startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: BINDING });
    expect(emailJobs(path).map((row) => row.job)).toEqual([{ operation: "sendEmailChallenge", challengeId: started.challengeId }]);
    const doc = JSON.parse(secondConnection(path).get(`SELECT "doc" FROM "emailChallenges"`, [])?.["doc"] as string) as Record<string, unknown>;
    expect(Object.keys(doc).sort()).toEqual(["attempts", "binding", "emailLower", "expiresAt", "purpose"]);
  });

  it("runs through the runner's emailJob, which deletes the row after; a throw keeps it for its next attempt", async () => {
    const clock = createMemoryClock();
    const path = freshPath();
    const adapter = closeAfter(openAdapter(clock, path));
    const storage = adapter.operations(context());
    const ran: string[] = [];
    let fail = true;
    const events: string[] = [];
    const runner = createJobRunner({
      storage: adapter,
      context: context(),
      logger: (event) => void events.push(event),
      emailJob: async (challengeId) => {
        ran.push(challengeId);
        if (fail) throw new Error("storage down");
      },
    });
    closeAfter({ close: () => runner.stop() });
    const started = await storage.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: BINDING });
    await runner.start();
    await runner.step();
    expect(ran).toEqual([started.challengeId]);
    expect(events).toContain(RUNNER_EVENTS.failed.sendEmailChallenge);
    expect(emailJobs(path).map((row) => [row.attempts, row.runAt])).toEqual([[1, clock.now() + 1_000]]);

    fail = false;
    clock.advance(1_000);
    await runner.step();
    expect(ran).toEqual([started.challengeId, started.challengeId]);
    expect(emailJobs(path)).toEqual([]);
    expect(jobRows(path).map((row) => row.operation)).toEqual(["sweepEmailChallenges"]);
  });

  it("stops waiting for a sender that never answers at 30 s, logs email.send_failed, keeps no retry and runs the next job", async () => {
    // Only setTimeout is under the test's control, so the bound is reached without a real wait.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const clock = createMemoryClock();
      const path = freshPath();
      const adapter = closeAfter(openAdapter(clock, path));
      const storage = adapter.operations(context());
      let entered: (signal: AbortSignal) => void = () => undefined;
      const enteredOnce = new Promise<AbortSignal>((resolve) => (entered = resolve));
      const sender = (_message: EmailMessage, { signal }: { readonly signal: AbortSignal }): Promise<void> => {
        entered(signal);
        return new Promise<void>(() => undefined);
      };
      const setup = await makeSetup({ config: { email: { sender }, emailAuth: { code: true, signUp: true } } });
      const events: string[] = [];
      const logger = (event: string) => void events.push(event);
      const auth = createAuth(setup.config, setup.secrets, { logger, clock: () => clock.now() });
      const runner = createJobRunner({ storage: adapter, context: context(), logger, emailJob: (challengeId) => auth.sendEmailChallenge(challengeId, { storage }) });
      closeAfter({ close: () => runner.stop() });
      await storage.startEmailChallenge({ purpose: "sign_in", emailLower: "ada@example.com", binding: BINDING });
      // The sweep is due behind the email job.
      expect(jobRows(path).map((row) => row.operation)).toEqual(["sendEmailChallenge", "sweepEmailChallenges"]);

      await runner.start();
      const signal = await enteredOnce;
      expect([signal.aborted, events.includes(EMAIL_SEND_FAILED)]).toEqual([false, false]);
      await vi.advanceTimersByTimeAsync(30_000);
      await runner.step();
      expect([signal.aborted, events.filter((event) => event === EMAIL_SEND_FAILED).length]).toEqual([true, 1]);
      expect(events).not.toContain(RUNNER_EVENTS.failed.sendEmailChallenge);
      // The email job's row is gone, not kept for a retry, and the sweep behind it ran and scheduled its successor.
      expect(emailJobs(path)).toEqual([]);
      expect(jobRows(path).map((row) => [row.operation, row.runAt])).toEqual([["sweepEmailChallenges", clock.now() + 600_000]]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the email job through createServer", () => {
  it("answers the code route while the sender is held, then mails a code that signs in", async () => {
    const messages: EmailMessage[] = [];
    let entered: (message: EmailMessage) => void = () => undefined;
    const enteredOnce = new Promise<EmailMessage>((resolve) => (entered = resolve));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const sender = async (message: EmailMessage): Promise<void> => {
      messages.push(message);
      entered(message);
      await gate;
    };
    const setup = await makeSetup({ config: { email: { sender }, emailAuth: { code: true, signUp: true } } });
    const { server } = serverOver(setup, { trustedProxies: ["127.0.0.1"] });
    const { port } = await server.listen();
    const browser = new Browser(port);

    // The reply arrives whether or not the job has reached the sender, which holds until the test lets it go.
    const asked = await browser.send("/auth/email/sign-in/code", { method: "POST", body: JSON.stringify({ email: "ada@example.com" }) });
    expect([asked.status, asked.body]).toEqual([200, JSON.stringify({ sent: true })]);
    const message = await enteredOnce;
    expect([message.to, message.url]).toEqual(["ada@example.com", undefined]);
    release();

    const verified = await browser.send("/auth/email/verify", { method: "POST", body: JSON.stringify({ code: message.code }) });
    expect(verified.status).toBe(200);
    expect(messages).toHaveLength(1);
  });
});

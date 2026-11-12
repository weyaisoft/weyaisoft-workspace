// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0009 REQ-0066 REQ-0081 TST-0041
// TST-0041: the eight invariants of ARC-0008 after every step of 1,000 seeded sequences (40 to 50 steps each) with the
// grace window at 0 and 1,000 more with it at 30 seconds. A failing sequence prints its seed and fails the test. Two
// broken wrappers around the real exchangeRefresh, passed to the checker in place of the real operations, prove the
// checker catches a flow that clears revokedAt (I7) and one whose rotation keeps the old hash current (I5).

import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SessionDoc, Transaction } from "../../src/storage/index.js";
import { InvariantViolation, LIFETIME_SECONDS, runSequence } from "./invariants.js";
import { type SessionOps, type World, createWorld, realOps } from "./support.js";

const SEQUENCES = 1_000;
const CHUNK = 250;
// 2,000 sequences of real HMAC and SHA-256 work take a few seconds a chunk; the default 5 s per test is too tight.
const CHUNK_TIMEOUT_MS = 120_000;

let base: World;
beforeAll(async () => {
  base = await createWorld({ lifetimeSeconds: LIFETIME_SECONDS });
});

/** Runs the seeds in order, printing the seed of the first failing sequence before failing with it. */
async function runSeeds(
  grace: number,
  seeds: readonly number[],
  ops: SessionOps = realOps,
  presentedTotals: Record<string, number> = {},
): Promise<Record<string, number>> {
  const totals: Record<string, number> = {};
  for (const seed of seeds) {
    try {
      const report = await runSequence({ base, seed, grace, ops });
      expect(report.steps).toBeGreaterThanOrEqual(40);
      for (const [outcome, count] of Object.entries(report.outcomes)) totals[outcome] = (totals[outcome] ?? 0) + count;
      for (const [kind, count] of Object.entries(report.presented)) presentedTotals[kind] = (presentedTotals[kind] ?? 0) + count;
    } catch (error) {
      if (error instanceof InvariantViolation) console.error(`TST-0041 failing seed: ${error.seed} (grace ${error.grace}): ${error.message}`);
      throw error;
    }
  }
  return totals;
}

const seedRange = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);

async function sessionOf(tx: Transaction, sessionId: string): Promise<SessionDoc | undefined> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  return session;
}

/** Broken: after a session_ended answer it clears the session's revocation. */
const clearsRevokedAt: SessionOps = {
  ...realOps,
  async exchangeRefresh(tx, sessionId, candidates, newNonceHash) {
    const result = await realOps.exchangeRefresh(tx, sessionId, candidates, newNonceHash);
    const session = await sessionOf(tx, sessionId);
    if (result.outcome === "session_ended" && session?.revokedAt !== undefined) {
      await tx.patch("sessions", session._id, { revokedAt: undefined, revokeReason: undefined });
    }
    return result;
  },
};

/** Broken: a normal rotation keeps the presented token's hash in currentNonceHashes. */
const keepsOldHash: SessionOps = {
  ...realOps,
  async exchangeRefresh(tx, sessionId, candidates, newNonceHash) {
    const result = await realOps.exchangeRefresh(tx, sessionId, candidates, newNonceHash);
    const session = await sessionOf(tx, sessionId);
    if (result.outcome === "rotated" && session?.previousNonceHash !== undefined) {
      await tx.patch("sessions", session._id, { currentNonceHashes: [...session.currentNonceHashes, session.previousNonceHash] });
    }
    return result;
  },
};

/** The first seed whose sequence the broken operations fail, with the violation. */
async function firstFailure(grace: number, ops: SessionOps): Promise<InvariantViolation> {
  const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    for (const seed of seedRange(1, SEQUENCES)) {
      try {
        await runSeeds(grace, [seed], ops);
      } catch (error) {
        if (!(error instanceof InvariantViolation)) throw error;
        expect(printed).toHaveBeenCalledWith(expect.stringContaining(`TST-0041 failing seed: ${seed} (grace ${grace})`));
        return error;
      }
    }
  } finally {
    printed.mockRestore();
  }
  throw new Error("the broken flow passed every sequence: the checker did not catch it");
}

describe("TST-0041 session state machine invariants I1 to I8", () => {
  const seen: Record<number, Record<string, number>> = { 0: {}, 30: {} };
  const seenKinds: Record<number, Record<string, number>> = { 0: {}, 30: {} };
  const PRESENTED_KINDS = ["current", "previous", "sibling", "older", "unheld", "newer", "mixed", "junk_changed", "junk_other_session"];

  for (const grace of [0, 30]) {
    for (let from = 1; from <= SEQUENCES; from += CHUNK) {
      it(
        `holds I1 to I8 after every step, window ${grace} s, seeds ${from} to ${from + CHUNK - 1}`,
        async () => {
          const totals = await runSeeds(grace, seedRange(grace * 1_000_000 + from, CHUNK), realOps, seenKinds[grace]);
          for (const [outcome, count] of Object.entries(totals)) seen[grace]![outcome] = (seen[grace]![outcome] ?? 0) + count;
        },
        CHUNK_TIMEOUT_MS,
      );
    }

    it(`reached every outcome and step kind with the window at ${grace} s`, () => {
      const outcomes = Object.keys(seen[grace]!);
      const wanted = ["rotated", "reuse", "invalid_refresh", "session_ended", "rate_limited", "signed_out", "no_match", "none", "advance", "sign_in"];
      if (grace > 0) wanted.push("grace");
      for (const outcome of wanted) expect(outcomes).toContain(outcome);
      if (grace === 0) expect(outcomes).not.toContain("grace");
      // Every kind of presented token was really produced, a dropped sibling of the generation before the current one
      // included (a kind with nothing to draw on is not counted), so a generator change that stops one fails here.
      if (grace > 0) for (const kind of PRESENTED_KINDS) expect(seenKinds[grace]![kind] ?? 0, `${kind} tokens presented`).toBeGreaterThan(0);
    });
  }

  it("catches a broken flow that clears revokedAt with I7, and the printed seed reproduces the failure exactly", async () => {
    const violation = await firstFailure(30, clearsRevokedAt);
    expect(violation.invariant).toBe("I7");
    const again = await runSequence({ base, seed: violation.seed, grace: 30, ops: clearsRevokedAt }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(again).toBeInstanceOf(InvariantViolation);
    expect((again as InvariantViolation).message).toBe(violation.message);
    // The same seed passes with the real flow.
    await expect(runSequence({ base, seed: violation.seed, grace: 30 })).resolves.toBeDefined();
  });

  it("catches a broken rotation that keeps the old hash in currentNonceHashes with I5", async () => {
    const violation = await firstFailure(0, keepsOldHash);
    expect(violation.invariant).toBe("I5");
    const again = await runSequence({ base, seed: violation.seed, grace: 0, ops: keepsOldHash }).then(
      () => null,
      (error: unknown) => error,
    );
    expect((again as InvariantViolation).message).toBe(violation.message);
  });
});

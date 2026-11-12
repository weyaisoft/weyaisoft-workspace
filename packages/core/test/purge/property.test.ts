// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, a property over random histories: sign-ins (some replacing a session), rotations, reuse at each route,
// sign-outs, revocations for each reason, revoke-all, bans and clock steps from a millisecond to two days, with every
// due job run as the clock moves. After each step every row's purgeAt is min(expiresAt, revokedAt) plus the retention,
// and every event the step wrote that names a session id names a session that was live when the step began or that the
// step created (the invariant of review 10 section 20). Around every run of the session sweep, no row for which
// sessionIsLive holds is deleted, no row is deleted before its purgeAt, and every event naming a deleted session has
// already expired, with no exception. The histories are seeded, so a failure replays exactly.

import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import { sessionIsLive } from "../../src/storage/flows/match.js";
import type { MemoryAdapter } from "../../src/testing/index.js";
import { createRng, type Rng } from "../session/support.js";
import { type Browser, DAY, LIFETIME, RETENTION, SECOND, candidate, makeAdapter, profile } from "./support.js";

const SEEDS = 40;
const STEPS = 150;

interface Person {
  readonly who: ReturnType<typeof profile>;
  userId: string | null;
}

/** Signs `person` in, replacing `replaced` when given; null when sign-in refused (a banned user, a tripped limit). */
async function signInAs(adapter: MemoryAdapter, person: Person, replaced: { sessionId: string; held: Browser["current"] } | null): Promise<Browser | null> {
  const sessionId = newSessionId();
  const nonce = newNonce();
  const result = await adapter.completeSignIn(
    person.who,
    await accountSubject(person.who.provider, person.who.providerUserId),
    "Property Browser/1.0",
    replaced === null ? null : { sessionId: replaced.sessionId, candidates: [await candidate(replaced.sessionId, replaced.held)] },
    sessionId,
    await nonceHash(nonce),
  );
  if (result.outcome !== "signed_in") return null;
  person.userId = result.userId;
  return { sessionId, userId: result.userId, who: person.who, current: { generation: 0, nonce }, previous: null };
}

function expectPurgeAtRule(adapter: MemoryAdapter): void {
  for (const session of adapter.dump("sessions")) {
    expect(session.purgeAt).toBe(Math.min(session.expiresAt, session.revokedAt ?? Number.POSITIVE_INFINITY) + RETENTION);
  }
}

/** revokeSession calls that found the session already ended, so the histories are known to reach that branch. */
let endedRevocations = 0;

/** The session ids live at the adapter's current time, and every session id that exists. */
function sessionsNow(adapter: MemoryAdapter): { live: Set<string>; existing: Set<string> } {
  const now = adapter.clock.now();
  const users = new Map(adapter.dump("users").map((user) => [user._id, user]));
  const rows = adapter.dump("sessions");
  return {
    live: new Set(rows.filter((row) => sessionIsLive(users.get(row.userId) ?? null, row, now)).map((row) => row.sessionId)),
    existing: new Set(rows.map((row) => row.sessionId)),
  };
}

/** Runs every due job; around each session sweep run, checks what it deleted. Returns the number of rows swept. */
async function runDueJobsChecked(adapter: MemoryAdapter): Promise<number> {
  let swept = 0;
  for (let next = adapter.jobs.list()[0]; next !== undefined && next.runAt <= adapter.clock.now(); next = adapter.jobs.list()[0]) {
    if (next.job.operation !== "sweepSessions") {
      await adapter.jobs.runNext();
      continue;
    }
    const now = adapter.clock.now();
    const users = new Map(adapter.dump("users").map((user) => [user._id, user]));
    const before = adapter.dump("sessions");
    const live = new Set(before.filter((session) => sessionIsLive(users.get(session.userId) ?? null, session, now)).map((session) => session.sessionId));
    await adapter.jobs.runNext();
    const left = new Set(adapter.dump("sessions").map((session) => session.sessionId));
    for (const session of before) {
      if (left.has(session.sessionId)) continue;
      swept += 1;
      expect(live.has(session.sessionId)).toBe(false);
      expect(session.purgeAt).toBeLessThanOrEqual(now);
      for (const event of adapter.dump("authEvents")) {
        if (event.sessionId === session.sessionId) expect(event.expiresAt).toBeLessThanOrEqual(now);
      }
    }
  }
  return swept;
}

async function step(adapter: MemoryAdapter, rng: Rng, people: Person[], browsers: Browser[]): Promise<void> {
  const action = rng.int(12);
  const browser = browsers.length === 0 ? null : rng.pick(browsers);
  switch (action) {
    case 0:
    case 1: {
      const person = action === 0 || people.length === 0 ? { who: profile(), userId: null } : rng.pick(people);
      if (!people.includes(person)) people.push(person);
      const mine = browsers.filter((other) => other.userId === person.userId);
      const replaced = mine.length > 0 && rng.int(2) === 0 ? rng.pick(mine) : null;
      const held = replaced === null ? null : rng.int(3) === 0 && replaced.previous !== null ? replaced.previous : replaced.current;
      const made = await signInAs(adapter, person, replaced === null || held === null ? null : { sessionId: replaced.sessionId, held });
      if (made !== null) browsers.push(made);
      return;
    }
    case 2:
    case 3: {
      if (browser === null) return;
      const nonce = newNonce();
      const result = await adapter.exchangeRefresh(browser.sessionId, [await candidate(browser.sessionId, browser.current)], await nonceHash(nonce));
      if (result.outcome === "rotated") {
        browser.previous = browser.current;
        browser.current = { generation: result.generation, nonce };
      }
      return;
    }
    case 4: {
      if (browser?.previous == null) return;
      const old = await candidate(browser.sessionId, browser.previous);
      const route = rng.int(3);
      if (route === 0) await adapter.exchangeRefresh(browser.sessionId, [old], await nonceHash(newNonce()));
      else if (route === 1) await adapter.signOut(browser.sessionId, [old]);
      else await adapter.reverifyStart(browser.sessionId, [old]);
      return;
    }
    case 5:
      if (browser !== null) await adapter.signOut(browser.sessionId, [await candidate(browser.sessionId, browser.current)]);
      return;
    case 6:
      if (browser !== null) {
        const result = await adapter.revokeSession(browser.sessionId, rng.pick(["self", "admin", "sign_failed"] as const));
        if (result.outcome === "already_ended") endedRevocations += 1;
      }
      return;
    case 7: {
      const person = people.length === 0 ? null : rng.pick(people);
      if (person?.userId == null) return;
      if (rng.int(2) === 0) await adapter.revokeAllSessions(person.userId);
      else await adapter.banUser(person.userId);
      return;
    }
    default: {
      const scale = rng.pick([1, SECOND, 60 * SECOND, LIFETIME / 4, LIFETIME, DAY / 2, 2 * DAY]);
      adapter.clock.advance(1 + rng.int(scale));
      await runDueJobsChecked(adapter);
    }
  }
}

describe("random histories of sign-ins, revocations and clock steps", () => {
  it(`never delete a live session or a row before its purgeAt, and no event outlives its session (${SEEDS} seeds of ${STEPS} steps)`, async () => {
    let swept = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const rng = createRng(seed);
      const adapter = makeAdapter();
      const people: Person[] = [];
      const browsers: Browser[] = [];
      for (let i = 0; i < STEPS; i += 1) {
        const before = sessionsNow(adapter);
        const eventIds = new Set(adapter.dump("authEvents").map((event) => event._id));
        await step(adapter, rng, people, browsers);
        expectPurgeAtRule(adapter);
        for (const event of adapter.dump("authEvents")) {
          if (eventIds.has(event._id) || event.sessionId === undefined) continue;
          // Live when the step began, or created by it.
          expect(before.live.has(event.sessionId) || !before.existing.has(event.sessionId), `${event.type} at step ${i} of seed ${seed}`).toBe(true);
        }
      }
      // Finally past every purgeAt: the sweep chain empties the table and clears its guard.
      adapter.clock.advance(LIFETIME + RETENTION + 1);
      while (adapter.jobs.list().length > 0) {
        swept += await runDueJobsChecked(adapter);
        if (adapter.jobs.list().length > 0) adapter.clock.set(Math.max(adapter.clock.now(), adapter.jobs.list()[0]!.runAt));
      }
      expect(adapter.dump("sessions")).toEqual([]);
      expect(adapter.dump("cleanupJobs")).toEqual([]);
    }
    expect(swept).toBeGreaterThan(SEEDS);
    expect(endedRevocations).toBeGreaterThan(0);
  }, 120_000);
});

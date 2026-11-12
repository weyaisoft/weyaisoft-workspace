// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 TST-0076
// TST-0076, a property over random histories: sign-ins (some replacing a session), rotations, grace exchanges, reuse at
// each route, sign-outs, reverifications, revocations for each reason, revoke-all, bans, an admin's bans, revocations
// and deletions, which record the admin as actorUserId (TST-0089), clock steps from a millisecond to two days, and
// changes of authEvents.retentionSeconds between steps, raising and lowering it across the values the configuration
// allows, from its minimum to its maximum. Every due job runs as the clock moves, the deletion cleanup included.
//
// After each step: every row's purgeAt is at least its eventsUntil, and its eventsUntil at least the expiresAt of every
// event that names it; every event the step wrote that names a session names a session that was live when the step
// began or that the step created (review 10 section 20), and that row's eventsUntil and purgeAt already cover the
// event (section 21). Around every run of the session sweep, no row for which sessionIsLive holds is deleted and no
// row is deleted before its purgeAt. The promise is scoped as review 11 section D restates it: no event written by the
// user's own flows outlives the session row it names, with no exception, whichever job deleted the row; an event an
// admin wrote (it carries actorUserId) belongs to the admin and is kept after its target's deletion by design, so it
// may name a session whose row is gone, and the case shows such events occur. The case also shows the histories
// changed the setting both ways between an event naming a session and that session's later revocation. The histories
// are seeded, so a failure replays exactly.

import { describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import { sessionIsLive } from "../../src/storage/flows/match.js";
import { flows, type Transaction } from "../../src/storage/index.js";
import type { MemoryAdapter } from "../../src/testing/index.js";
import { createRng, type Rng } from "../session/support.js";
import { type Browser, DAY, LIFETIME, SECOND, candidate, makeAdapter, profile, withSettings } from "./support.js";

const SEEDS = 40;
const STEPS = 150;
/** authEvents.retentionSeconds values the histories move between: the configuration's minimum, its maximum and some between. */
const RETENTIONS = [86_400, 172_800, 864_000, 7_776_000, 34_560_000] as const;

interface Person {
  readonly who: ReturnType<typeof profile>;
  userId: string | null;
}

/** One history: its adapter, the retention in force and what the steps learned. */
interface History {
  readonly adapter: MemoryAdapter;
  readonly rng: Rng;
  retentionSeconds: number;
  readonly people: Person[];
  readonly browsers: Browser[];
  /** The step and seed now running, so a failing check names what to replay. */
  where: string;
}

/** Runs a flow as one operation under the history's current retention, with a grace window so grace exchanges occur. */
function run<T>(h: History, flow: (tx: Transaction) => Promise<T>): Promise<T> {
  return h.adapter.transact((tx) => flow(withSettings(tx, { authEventsRetentionSeconds: h.retentionSeconds, refreshReuseGraceSeconds: 30 })));
}

const counts = { swept: 0, endedRevocations: 0, raised: 0, lowered: 0, retentionChanges: 0, adminWrites: 0, keptAdminEvents: 0 };

/** The admin every admin step acts as: an id the admins list would hold, written on the events as actorUserId. */
const ADMIN = "users:property-admin";

/**
 * No event written by the user's own flows outlives the session row it names: every such event that names a session
 * whose row is gone has expired. Returns how many admin events name a session whose row is gone, which is allowed.
 */
function expectOwnEventsWithinRows(adapter: MemoryAdapter, where: string): number {
  const rows = new Set(adapter.dump("sessions").map((session) => session.sessionId));
  const now = adapter.clock.now();
  let kept = 0;
  for (const event of adapter.dump("authEvents")) {
    if (event.sessionId === undefined || rows.has(event.sessionId)) continue;
    if (event.actorUserId !== undefined) {
      kept += 1;
      continue;
    }
    expect(event.expiresAt, `${event.type} outlives its session at ${where}`).toBeLessThanOrEqual(now);
  }
  return kept;
}

/** Signs `person` in, replacing `replaced` when given; null when sign-in refused (a banned user, a tripped limit). */
async function signInAs(h: History, person: Person, replaced: { sessionId: string; held: Browser["current"] } | null): Promise<Browser | null> {
  const sessionId = newSessionId();
  const nonce = newNonce();
  const subject = await accountSubject(person.who.provider, person.who.providerUserId);
  const candidates = replaced === null ? null : { sessionId: replaced.sessionId, candidates: [await candidate(replaced.sessionId, replaced.held)] };
  const hash = await nonceHash(nonce);
  const result = await run(h, (tx) => flows.completeSignIn(tx, person.who, subject, "Property Browser/1.0", candidates, sessionId, hash));
  if (result.outcome !== "signed_in") return null;
  person.userId = result.userId;
  return { sessionId, userId: result.userId, who: person.who, current: { generation: 0, nonce }, previous: null };
}

/** purgeAt covers eventsUntil, and eventsUntil covers every event that still names the row. `where` names the step and seed. */
function expectRowsCoverEvents(adapter: MemoryAdapter, where: string): void {
  const latest = new Map<string, number>();
  for (const event of adapter.dump("authEvents")) {
    if (event.sessionId !== undefined) latest.set(event.sessionId, Math.max(latest.get(event.sessionId) ?? 0, event.expiresAt));
  }
  for (const session of adapter.dump("sessions")) {
    expect(session.purgeAt, `purgeAt of ${session.sessionId} after ${where}`).toBeGreaterThanOrEqual(session.eventsUntil);
    expect(session.eventsUntil, `eventsUntil of ${session.sessionId} after ${where}`).toBeGreaterThanOrEqual(latest.get(session.sessionId) ?? 0);
  }
}

/** Runs every due job; around each session sweep run, checks what it deleted. `where` names the step and seed. */
async function runDueJobsChecked(adapter: MemoryAdapter, where: string): Promise<void> {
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
      counts.swept += 1;
      const swept = `${session.sessionId} swept at ${where}`;
      expect(live.has(session.sessionId), `live: ${swept}`).toBe(false);
      expect(session.purgeAt, `purgeAt: ${swept}`).toBeLessThanOrEqual(now);
      for (const event of adapter.dump("authEvents")) {
        // Scoped to the user's own events: an admin's event naming the session is kept by design.
        if (event.sessionId === session.sessionId && event.actorUserId === undefined) {
          expect(event.expiresAt, `${event.type} outlives it: ${swept}`).toBeLessThanOrEqual(now);
        }
      }
    }
  }
}

async function step(h: History): Promise<void> {
  const { rng, people, browsers } = h;
  const action = rng.int(18);
  const browser = browsers.length === 0 ? null : rng.pick(browsers);
  switch (action) {
    case 0:
    case 1: {
      const person = action === 0 || people.length === 0 ? { who: profile(), userId: null } : rng.pick(people);
      if (!people.includes(person)) people.push(person);
      const mine = browsers.filter((other) => other.userId === person.userId);
      const replaced = mine.length > 0 && rng.int(2) === 0 ? rng.pick(mine) : null;
      const held = replaced === null ? null : rng.int(3) === 0 && replaced.previous !== null ? replaced.previous : replaced.current;
      const made = await signInAs(h, person, replaced === null || held === null ? null : { sessionId: replaced.sessionId, held });
      if (made !== null) browsers.push(made);
      return;
    }
    case 2:
    case 3: {
      if (browser === null) return;
      const nonce = newNonce();
      // The current token rotates; the previous one inside the window is a grace exchange, outside it reuse.
      const held = rng.int(3) === 0 && browser.previous !== null ? browser.previous : browser.current;
      const offered = await candidate(browser.sessionId, held);
      const hash = await nonceHash(nonce);
      const result = await run(h, (tx) => flows.exchangeRefresh(tx, browser.sessionId, [offered], hash));
      if (result.outcome === "rotated") {
        browser.previous = browser.current;
        browser.current = { generation: result.generation, nonce };
      }
      return;
    }
    case 4: {
      if (browser?.previous == null) return;
      const old = await candidate(browser.sessionId, browser.previous);
      const route = rng.int(2);
      if (route === 0) await run(h, (tx) => flows.signOut(tx, browser.sessionId, [old]));
      else await run(h, (tx) => flows.reverifyStart(tx, browser.sessionId, [old]));
      return;
    }
    case 5: {
      if (browser === null) return;
      const current = await candidate(browser.sessionId, browser.current);
      await run(h, (tx) => flows.signOut(tx, browser.sessionId, [current]));
      return;
    }
    case 6: {
      if (browser === null) return;
      const reason = rng.pick(["self", "admin", "sign_failed"] as const);
      const result = await run(h, (tx) => flows.revokeSession(tx, browser.sessionId, reason));
      if (result.outcome === "already_ended") counts.endedRevocations += 1;
      return;
    }
    case 7: {
      const person = people.length === 0 ? null : rng.pick(people);
      if (person?.userId == null) return;
      const userId = person.userId;
      if (rng.int(2) === 0) await run(h, (tx) => flows.revokeAllSessions(tx, userId));
      else await run(h, (tx) => flows.banUser(tx, userId));
      return;
    }
    case 8: {
      if (browser === null) return;
      await run(h, (tx) => flows.reverify(tx, browser.sessionId, { provider: browser.who.provider, providerUserId: browser.who.providerUserId }));
      return;
    }
    case 9:
    case 10: {
      const next = rng.pick(RETENTIONS);
      if (next !== h.retentionSeconds) counts.retentionChanges += 1;
      h.retentionSeconds = next;
      return;
    }
    case 15: {
      // An admin revokes one session, as POST /admin/sessions/revoke does.
      if (browser === null) return;
      const result = await run(h, (tx) => flows.revokeSession(tx, browser.sessionId, "admin", ADMIN));
      if (result.outcome === "revoked") counts.adminWrites += 1;
      return;
    }
    case 16: {
      // An admin bans a user, or ends all their sessions.
      const person = people.length === 0 ? null : rng.pick(people);
      if (person?.userId == null) return;
      const userId = person.userId;
      if (rng.int(2) === 0) await run(h, (tx) => flows.banUser(tx, userId, ADMIN));
      else await run(h, (tx) => flows.revokeAllSessions(tx, userId, ADMIN));
      counts.adminWrites += 1;
      return;
    }
    case 17: {
      // An admin deletes a user; the cleanup runs as a job when the clock next moves.
      const person = people.length === 0 || rng.int(3) !== 0 ? null : rng.pick(people);
      if (person?.userId == null) return;
      const userId = person.userId;
      const result = await run(h, (tx) => flows.deleteUserStart(tx, userId, ADMIN));
      if (result.outcome === "started") counts.adminWrites += 1;
      return;
    }
    default: {
      const scale = rng.pick([1, SECOND, 60 * SECOND, LIFETIME / 4, LIFETIME, DAY / 2, 2 * DAY]);
      h.adapter.clock.advance(1 + rng.int(scale));
      await runDueJobsChecked(h.adapter, h.where);
    }
  }
}

describe("random histories of sign-ins, revocations, clock steps and retention changes", () => {
  it(`never delete a live session or a row before its purgeAt, and no event outlives its session (${SEEDS} seeds of ${STEPS} steps)`, async () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const rng = createRng(seed);
      const h: History = { adapter: makeAdapter(), rng, retentionSeconds: rng.pick(RETENTIONS), people: [], browsers: [], where: "" };
      const adapter = h.adapter;
      /** The retention in force at the last step that wrote an event naming each session. */
      const lastEventRetention = new Map<string, number>();
      for (let i = 0; i < STEPS; i += 1) {
        const users = new Map(adapter.dump("users").map((user) => [user._id, user]));
        const rows = adapter.dump("sessions");
        const now = adapter.clock.now();
        const liveBefore = new Set(rows.filter((row) => sessionIsLive(users.get(row.userId) ?? null, row, now)).map((row) => row.sessionId));
        const existedBefore = new Set(rows.map((row) => row.sessionId));
        const revokedBefore = new Set(rows.filter((row) => row.revokedAt !== undefined).map((row) => row.sessionId));
        const eventIds = new Set(adapter.dump("authEvents").map((event) => event._id));

        h.where = `step ${i} of seed ${seed}`;
        await step(h);
        expectRowsCoverEvents(adapter, h.where);
        counts.keptAdminEvents += expectOwnEventsWithinRows(adapter, h.where);

        const after = new Map(adapter.dump("sessions").map((row) => [row.sessionId, row]));
        const named = new Set<string>();
        for (const event of adapter.dump("authEvents")) {
          if (eventIds.has(event._id) || event.sessionId === undefined) continue;
          const where = `${event.type} at ${h.where}`;
          // Section 20: live when the step began, or created by it.
          expect(liveBefore.has(event.sessionId) || !existedBefore.has(event.sessionId), where).toBe(true);
          // Section 21: the operation that wrote the event wrote the row to cover it.
          const row = after.get(event.sessionId);
          expect(row?.eventsUntil, where).toBeGreaterThanOrEqual(event.expiresAt);
          expect(row?.purgeAt, where).toBeGreaterThanOrEqual(row?.eventsUntil ?? Number.POSITIVE_INFINITY);
          named.add(event.sessionId);
        }
        for (const [sessionId, row] of after) {
          if (row.revokedAt === undefined || revokedBefore.has(sessionId)) continue;
          const earlier = lastEventRetention.get(sessionId);
          if (earlier !== undefined && h.retentionSeconds > earlier) counts.raised += 1;
          if (earlier !== undefined && h.retentionSeconds < earlier) counts.lowered += 1;
        }
        for (const sessionId of named) lastEventRetention.set(sessionId, h.retentionSeconds);
      }
      // Finally past every purgeAt: the sweep chain empties the table and clears its guard.
      adapter.clock.advance(LIFETIME + RETENTIONS[RETENTIONS.length - 1] * SECOND + 1);
      h.where = `the final sweep of seed ${seed}`;
      while (adapter.jobs.list().length > 0) {
        await runDueJobsChecked(adapter, h.where);
        if (adapter.jobs.list().length > 0) adapter.clock.set(Math.max(adapter.clock.now(), adapter.jobs.list()[0]!.runAt));
      }
      expect(adapter.dump("sessions"), h.where).toEqual([]);
      expect(adapter.dump("cleanupJobs"), h.where).toEqual([]);
    }
    expect(counts.swept).toBeGreaterThan(SEEDS);
    expect(counts.endedRevocations).toBeGreaterThan(0);
    expect(counts.retentionChanges).toBeGreaterThan(SEEDS);
    // Admin writes ran, and kept admin events named sessions whose rows were gone while the scoped promise held.
    expect(counts.adminWrites).toBeGreaterThan(SEEDS);
    expect(counts.keptAdminEvents).toBeGreaterThan(0);
    // Both directions of a change between an event naming a session and that session's later revocation.
    expect(counts.raised).toBeGreaterThan(0);
    expect(counts.lowered).toBeGreaterThan(0);
  }, 300_000);
});

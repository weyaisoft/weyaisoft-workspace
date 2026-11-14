// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0009 REQ-0034 REQ-0035 REQ-0066 REQ-0081 TST-0004 TST-0041 TST-0042
// The session flows beyond the four test items' own cases: createSession, the argument checks, the audit events each
// flow writes in the same operation as its change, the fixed reads of a refused request, the session_refresh bucket
// key and what bounds the siblings in one window, the nonce hash of the token to issue, signOut, checkSession and
// listSessions, and the hostile combinations tried against the matcher's callers.

import { describe, expect, it } from "vitest";
import { bucketKey } from "../../src/ratelimit/index.js";
import {
  LIST_SESSIONS_READ_LIMIT,
  LIST_SESSIONS_RESULT_LIMIT,
  createSession,
  exchangeRefresh,
  listSessions,
  sessionRefreshKey,
  signOut,
} from "../../src/storage/flows/session.js";
import { flows, type IndexRange, type ListSessionsOutcome, type Transaction, type VerifiedCandidate } from "../../src/storage/index.js";
import {
  type Browser,
  SECOND,
  type World,
  USER,
  cookieHeader,
  countingTransaction,
  createWorld,
  events,
  mintToken,
  presentRefresh,
  presentSignOut,
  readsOf,
  refreshBrowser,
  sessionRow,
  signIn,
  snapshot,
  writesOf,
} from "./support.js";

const GRACE = 30;

async function signedIn(options: Parameters<typeof createWorld>[0] = {}): Promise<{ world: World; browser: Browser }> {
  const world = await createWorld({ grace: GRACE, ...options });
  return { world, browser: await signIn(world) };
}

async function candidatesFor(world: World, browser: Browser, values: readonly string[]): Promise<readonly VerifiedCandidate[]> {
  const verified = await world.jar.verifiedCandidates(cookieHeader(world, browser.uat, values), world.macKey);
  return verified.candidates;
}

describe("createSession", () => {
  it("creates the row sign-in needs from the transaction's clock and settings", async () => {
    const world = await createWorld({ lifetimeSeconds: 7_200 });
    world.adapter.clock.set(1_800_000_000_123);
    const result = await world.adapter.transact(async (tx) => {
      const userId = await tx.insert("users", { ...USER });
      return createSession(tx, { sessionId: "s".repeat(22), userId, userAgent: "Agent/1", nonceHash: "h0" });
    });
    if (result.outcome !== "created") throw new Error(`expected created, got ${result.outcome}`);
    const { _id, _creationTime, ...fields } = result.session;
    expect(fields).toEqual({
      sessionId: "s".repeat(22),
      userId: expect.any(String),
      createdAt: 1_800_000_000_123,
      lastActiveAt: 1_800_000_000_123,
      expiresAt: 1_800_000_000_123 + 7_200 * SECOND,
      // purgeAt is expiresAt plus authEvents.retentionSeconds, here its default of 7,776,000.
      purgeAt: 1_800_000_000_123 + (7_200 + 7_776_000) * SECOND,
      // eventsUntil is createdAt plus the retention: the expiry of the sign_in event that names the session.
      eventsUntil: 1_800_000_000_123 + 7_776_000 * SECOND,
      userAgent: "Agent/1",
      currentGeneration: 0,
      currentNonceHashes: ["h0"],
    });
    expect(result.session).toEqual(world.adapter.dump("sessions")[0]);
    expect(world.adapter.dump("authEvents")).toEqual([]);
    expect(world.adapter.dump("rateLimits")).toEqual([]);
  });

  it("refuses a session id that exists with session_exists, writing nothing and never meeting the unique index", async () => {
    const { world, browser } = await signedIn();
    const before = snapshot(world);
    const result = await world.adapter.transact((tx) =>
      createSession(tx, { sessionId: browser.sessionId, userId: browser.userId, userAgent: "Agent/2", nonceHash: "other" }),
    );
    expect(result).toEqual({ outcome: "session_exists" });
    expect(snapshot(world)).toBe(before);
  });

  it("creates a session with an empty user agent, which lists as empty and exchanges and signs out like any other", async () => {
    const world = await createWorld({ grace: GRACE });
    const browser = await signIn(world, { userAgent: "" });
    expect(sessionRow(world, browser.sessionId).userAgent).toBe("");
    const listed = await world.storage.listSessions(browser.sessionId);
    if (listed.outcome !== "found") throw new Error(`expected found, got ${listed.outcome}`);
    expect(listed.sessions.map((session) => [session.sessionId, session.userAgent])).toEqual([[browser.sessionId, ""]]);
    expect((await refreshBrowser(world, browser)).outcome).toBe("rotated");
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("signed_out");
    expect(sessionRow(world, browser.sessionId).revokeReason).toBe("sign_out");
  });

  it("refuses a user agent that is not a string with a TypeError naming the field and never the value, before reading anything", async () => {
    const world = await createWorld();
    const good = { sessionId: "s".repeat(22), userId: "users:1", userAgent: "Agent/1", nonceHash: "h0" };
    for (const bad of [undefined, null, 4_096]) {
      const calls: string[] = [];
      const error = await world.adapter
        .transact((tx) => createSession(countingTransaction(tx, calls), { ...good, userAgent: bad } as never))
        .then(
          () => null,
          (caught: unknown) => caught,
        );
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toBe("createSession: userAgent must be a string");
      expect((error as Error).message).not.toContain(String(bad));
      expect(calls).toEqual([]);
    }
    expect(world.adapter.dump("sessions")).toEqual([]);
  });

  it("refuses a missing or empty session id, user id or nonce hash with a TypeError naming it, before reading anything", async () => {
    const world = await createWorld();
    const good = { sessionId: "s".repeat(22), userId: "users:1", userAgent: "Agent/1", nonceHash: "h0" };
    for (const field of ["sessionId", "userId", "nonceHash"] as const) {
      for (const bad of ["", undefined, 7]) {
        const calls: string[] = [];
        const error = await world.adapter
          .transact((tx) => createSession(countingTransaction(tx, calls), { ...good, [field]: bad } as never))
          .then(
            () => null,
            (caught: unknown) => caught,
          );
        expect(error).toBeInstanceOf(TypeError);
        expect((error as Error).message).toBe(`createSession: ${field} must be a non-empty string`);
        expect(calls).toEqual([]);
      }
    }
    await expect(world.adapter.transact((tx) => createSession(tx, null as never))).rejects.toThrow(TypeError);
    expect(world.adapter.dump("sessions")).toEqual([]);
  });
});

describe("argument checks", () => {
  it("refuses a missing newNonceHash before reading anything, naming the argument and never a value", async () => {
    const { world, browser } = await signedIn();
    const candidates = await candidatesFor(world, browser, [browser.refresh]);
    for (const bad of ["", undefined, null, 42]) {
      const before = world.storage.log.length;
      await expect(world.storage.exchangeRefresh(browser.sessionId, candidates, bad as never)).rejects.toThrow(
        new TypeError("exchangeRefresh: newNonceHash must be a non-empty string"),
      );
      expect(world.storage.log[before]?.calls).toEqual([]);
    }
  });

  it("refuses a missing session id or a candidate list that is not one, naming the argument", async () => {
    const { world, browser } = await signedIn();
    const candidates = await candidatesFor(world, browser, [browser.refresh]);
    await expect(world.storage.exchangeRefresh("", candidates, "h")).rejects.toThrow("exchangeRefresh: sessionId must be a non-empty string");
    await expect(world.storage.signOut("", candidates)).rejects.toThrow("signOut: sessionId must be a non-empty string");
    await expect(world.storage.checkSession("")).rejects.toThrow("checkSession: sessionId must be a non-empty string");
    await expect(world.storage.listSessions(undefined as never)).rejects.toThrow("listSessions: sessionId must be a non-empty string");
    for (const bad of [null, "list", [{ generation: -1, nonceHash: "x" }], [{ generation: 0, nonceHash: "" }], [{ generation: Number.NaN, nonceHash: "x" }], [null]]) {
      await expect(world.storage.exchangeRefresh(browser.sessionId, bad as never, "h")).rejects.toThrow(
        "exchangeRefresh: candidates must be a list of verified candidates",
      );
      await expect(world.storage.signOut(browser.sessionId, bad as never)).rejects.toThrow("signOut: candidates must be a list of verified candidates");
    }
    for (const record of world.storage.log) expect(record.calls).toEqual([]);
    // A malformed candidate never revokes: it is refused before the matcher runs.
    expect(sessionRow(world, browser.sessionId).revokedAt).toBeUndefined();
  });

  it("answers an empty candidate list with invalid_refresh and no_match, writing nothing", async () => {
    const { world, browser } = await signedIn();
    const before = snapshot(world);
    expect((await world.storage.exchangeRefresh(browser.sessionId, [], "h")).outcome).toBe("invalid_refresh");
    expect((await world.storage.signOut(browser.sessionId, [])).outcome).toBe("no_match");
    expect(snapshot(world)).toBe(before);
  });
});

describe("the nonce hash of the token to issue", () => {
  it("refuses a newNonceHash equal to a current hash: nothing written, no bucket counted", async () => {
    const { world, browser } = await signedIn();
    const candidates = await candidatesFor(world, browser, [browser.refresh]);
    const before = snapshot(world);
    await expect(world.storage.exchangeRefresh(browser.sessionId, candidates, browser.first.nonceHash)).rejects.toThrow(
      "exchangeRefresh: newNonceHash must be the hash of a new nonce, not one the session already holds",
    );
    expect(snapshot(world)).toBe(before);
  });

  it("refuses a newNonceHash equal to a sibling's or the previous hash during a grace use", async () => {
    const { world, browser } = await signedIn();
    const original = browser.refresh;
    const rotated = await presentRefresh(world, cookieHeader(world, browser.uat, [original]));
    if (rotated.outcome !== "rotated") throw new Error("test setup: expected a rotation");
    const candidates = await candidatesFor(world, browser, [original]);
    const before = snapshot(world);
    for (const held of [rotated.newNonceHash, browser.first.nonceHash]) {
      await expect(world.storage.exchangeRefresh(browser.sessionId, candidates, held)).rejects.toThrow(TypeError);
    }
    expect(snapshot(world)).toBe(before);
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toEqual([rotated.newNonceHash]);
  });

  it("still revokes a reuse whatever newNonceHash holds, since nothing is issued", async () => {
    const { world, browser } = await signedIn({ grace: 0 });
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    const candidates = await candidatesFor(world, browser, [original]);
    expect((await world.storage.exchangeRefresh(browser.sessionId, candidates, browser.first.nonceHash)).outcome).toBe("reuse");
    expect(sessionRow(world, browser.sessionId).revokeReason).toBe("refresh_reuse");
  });
});

describe("audit events", () => {
  it("a normal rotation writes no event", async () => {
    const { world, browser } = await signedIn();
    await refreshBrowser(world, browser);
    await refreshBrowser(world, browser);
    expect(events(world)).toEqual([]);
  });

  it("a grace use writes exactly refresh_grace_reuse, with ids only", async () => {
    const { world, browser } = await signedIn();
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("grace");
    const now = world.adapter.clock.now();
    expect(events(world).map(({ _id, _creationTime, ...event }) => event)).toEqual([
      {
        type: "refresh_grace_reuse",
        userId: browser.userId,
        sessionId: browser.sessionId,
        at: now,
        expiresAt: now + 7_776_000 * SECOND,
      },
    ]);
    expect(Object.keys(events(world)[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "sessionId", "type", "userId"]);
  });

  it("a reuse writes exactly refresh_reuse and session_revoked, and a sign-out sign_out and session_revoked", async () => {
    const reuse = await signedIn({ grace: 0 });
    const original = reuse.browser.refresh;
    await refreshBrowser(reuse.world, reuse.browser);
    await presentRefresh(reuse.world, cookieHeader(reuse.world, reuse.browser.uat, [original]));
    expect(events(reuse.world).map((event) => [event.type, event.reason, event.userId, event.sessionId])).toEqual([
      ["refresh_reuse", undefined, reuse.browser.userId, reuse.browser.sessionId],
      ["session_revoked", "refresh_reuse", reuse.browser.userId, reuse.browser.sessionId],
    ]);

    const out = await signedIn();
    await presentSignOut(out.world, cookieHeader(out.world, out.browser.uat, [out.browser.refresh]));
    expect(events(out.world).map((event) => [event.type, event.reason])).toEqual([
      ["sign_out", undefined],
      ["session_revoked", "sign_out"],
    ]);
  });

  it("an operation that throws after the flow leaves neither the change nor the event", async () => {
    const boom = new Error("the operation fails after the flow");
    for (const kind of ["reuse", "grace", "sign_out"] as const) {
      const { world, browser } = await signedIn();
      const original = browser.refresh;
      await refreshBrowser(world, browser);
      if (kind === "reuse") world.adapter.clock.advance(GRACE * SECOND + 1);
      const candidates = await candidatesFor(world, browser, kind === "sign_out" ? [browser.refresh] : [original]);
      const before = snapshot(world);
      await expect(
        world.adapter.transact(async (tx) => {
          const result =
            kind === "sign_out" ? await signOut(tx, browser.sessionId, candidates) : await exchangeRefresh(tx, browser.sessionId, candidates, "fresh-hash");
          expect(result.outcome).toBe(kind === "sign_out" ? "signed_out" : kind);
          throw boom;
        }),
      ).rejects.toBe(boom);
      expect(snapshot(world)).toBe(before);
    }
  });
});

describe("reads", () => {
  const SESSION_AND_USER = ["query sessions by_sessionId", "get users"];

  for (const count of [1, 10, 500]) {
    it(`a refused request with ${count} candidates reads the session and its user only and consults no limiter`, async () => {
      const { world, browser } = await signedIn();
      const newer = await Promise.all(Array.from({ length: count }, (_, i) => mintToken(world, browser.sessionId, 1 + (i % 5))));
      const header = cookieHeader(world, browser.uat, newer.map((token) => token.value));
      const before = snapshot(world);
      expect((await presentRefresh(world, header)).outcome).toBe("invalid_refresh");
      expect((await presentSignOut(world, header)).outcome).toBe("no_match");
      // The same session after it has ended: session_ended for the same reads.
      world.adapter.clock.set(sessionRow(world, browser.sessionId).expiresAt);
      expect((await presentRefresh(world, header)).outcome).toBe("session_ended");
      expect((await presentSignOut(world, header)).outcome).toBe("no_match");
      expect(world.storage.log).toHaveLength(4);
      for (const record of world.storage.log) {
        expect(readsOf(record)).toEqual(SESSION_AND_USER);
        expect(writesOf(record)).toEqual([]);
        expect(record.calls.some((call) => call.includes("rateLimits"))).toBe(false);
      }
      expect(snapshot(world)).toBe(before);
    });
  }

  it("a request naming a session with no row reads only the session index", async () => {
    const world = await createWorld({ grace: GRACE });
    const sessionId = world.ids.sessionId();
    const token = await mintToken(world, sessionId, 0);
    const header = cookieHeader(world, `1790000000.${sessionId}`, [token.value]);
    expect((await presentRefresh(world, header)).outcome).toBe("invalid_refresh");
    expect((await presentSignOut(world, header)).outcome).toBe("no_match");
    for (const record of world.storage.log) expect(record.calls).toEqual(["query sessions by_sessionId"]);
  });

  it("checkSession and listSessions read and write nothing beyond the session, its user and the user's sessions", async () => {
    const { world, browser } = await signedIn();
    const before = snapshot(world);
    await world.storage.checkSession(browser.sessionId);
    await world.storage.listSessions(browser.sessionId);
    expect(world.storage.log.map((record) => record.calls)).toEqual([SESSION_AND_USER, [...SESSION_AND_USER, "query sessions by_userId"]]);
    expect(snapshot(world)).toBe(before);
  });
});

describe("the session_refresh bucket", () => {
  it("keys the row as bucketKey(\"session_refresh\", sessionId) and counts both rotations and grace uses", async () => {
    const { world, browser } = await signedIn();
    expect(sessionRefreshKey(browser.sessionId)).toBe(bucketKey("session_refresh", browser.sessionId));
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    await presentRefresh(world, cookieHeader(world, browser.uat, [original]));
    const rows = world.adapter.dump("rateLimits");
    expect(rows.map((row) => [row.key, row.count])).toEqual([[bucketKey("session_refresh", browser.sessionId), 2]]);
    expect(rows[0]!.expiresAt - rows[0]!.windowStart).toBe(world.config.rateLimits.session_refresh.windowSeconds * SECOND);
  });

  it("bounds the siblings in one window: with the limit at 3, the row holds at most 3 hashes when the rotation opens the bucket window", async () => {
    const { world, browser } = await signedIn({ sessionRefresh: { limit: 3, windowSeconds: 600 } });
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    const header = cookieHeader(world, browser.uat, [original]);
    const outcomes: string[] = [];
    for (let i = 0; i < 5; i++) outcomes.push((await presentRefresh(world, header)).outcome);
    expect(outcomes).toEqual(["grace", "grace", "rate_limited", "rate_limited", "rate_limited"]);
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toHaveLength(3);
  });

  it("bounds the siblings when the grace window straddles two bucket windows: at most twice the limit", async () => {
    const { world, browser } = await signedIn({ sessionRefresh: { limit: 3, windowSeconds: 20 } });
    const t0 = world.adapter.clock.now();
    await refreshBrowser(world, browser); // the bucket window [t0, t0 + 20 s) opens here
    world.adapter.clock.set(t0 + 19 * SECOND);
    const previous = browser.refresh;
    await refreshBrowser(world, browser); // the rotation whose previous token the siblings use; count 2
    const header = cookieHeader(world, browser.uat, [previous]);
    const outcomes: string[] = [];
    outcomes.push((await presentRefresh(world, header)).outcome); // count 3
    outcomes.push((await presentRefresh(world, header)).outcome); // tripped
    world.adapter.clock.set(t0 + 20 * SECOND); // a new bucket window, still inside the grace window
    for (let i = 0; i < 4; i++) outcomes.push((await presentRefresh(world, header)).outcome);
    expect(outcomes).toEqual(["grace", "rate_limited", "grace", "grace", "grace", "rate_limited"]);
    // 1 from the rotation, 1 from the first window, 3 from the second.
    expect(sessionRow(world, browser.sessionId).currentNonceHashes).toHaveLength(5);
  });
});

describe("signOut", () => {
  it("revokes on a grace match too", async () => {
    const { world, browser } = await signedIn();
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("signed_out");
    expect(sessionRow(world, browser.sessionId).revokeReason).toBe("sign_out");
  });

  it("treats an old real token at sign-out as reuse", async () => {
    const { world, browser } = await signedIn({ grace: 0 });
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("reuse");
    expect(sessionRow(world, browser.sessionId).revokeReason).toBe("refresh_reuse");
  });

  it("never revokes a revoked session again: a second sign-out and a later reuse leave the first revocation as it was", async () => {
    const { world, browser } = await signedIn({ grace: 0 });
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]));
    const revoked = sessionRow(world, browser.sessionId);
    world.adapter.clock.advance(SECOND);
    const before = snapshot(world);
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("no_match");
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("no_match");
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("session_ended");
    expect(snapshot(world)).toBe(before);
    expect(sessionRow(world, browser.sessionId)).toEqual(revoked);
  });
});

describe("checkSession and listSessions", () => {
  it("answers not_live alike for a missing, revoked, expired, banned, deleted, revoked-all and user-less session", async () => {
    const world = await createWorld({ lifetimeSeconds: 3_600 });
    const cases: Array<[string, (browser: Browser) => Promise<void>]> = [
      ["missing", async () => undefined],
      ["revoked", async (b) => void (await presentSignOut(world, cookieHeader(world, b.uat, [b.refresh])))],
      ["banned", (b) => world.adapter.transact((tx) => tx.patch("users", b.userId, { bannedAt: tx.now() }))],
      ["deleted", (b) => world.adapter.transact((tx) => tx.patch("users", b.userId, { deletedAt: tx.now() }))],
      ["revoked all at createdAt", (b) => world.adapter.transact((tx) => tx.patch("users", b.userId, { revokedAllAt: tx.now() }))],
      ["user row missing", (b) => world.adapter.transact((tx) => tx.delete("users", b.userId))],
    ];
    for (const [name, end] of cases) {
      const browser = await signIn(world);
      await end(browser);
      const id = name === "missing" ? world.ids.sessionId() : browser.sessionId;
      // A row that exists carries its owner, for the revoke route's comparison; a missing one carries nothing.
      const owner = name === "missing" ? {} : { userId: browser.userId };
      expect([name, await world.storage.checkSession(id)]).toEqual([name, { outcome: "not_live", ...owner }]);
      expect([name, await world.storage.listSessions(id)]).toEqual([name, { outcome: "not_live" }]);
    }
    const expiring = await signIn(world);
    world.adapter.clock.set(sessionRow(world, expiring.sessionId).expiresAt);
    expect(await world.storage.checkSession(expiring.sessionId)).toEqual({ outcome: "not_live", userId: expiring.userId });
    expect(await world.storage.listSessions(expiring.sessionId)).toEqual({ outcome: "not_live" });
  });

  it("checkSession answers live with the user id and the row", async () => {
    const { world, browser } = await signedIn();
    expect(await world.storage.checkSession(browser.sessionId)).toEqual({
      outcome: "live",
      userId: browser.userId,
      session: sessionRow(world, browser.sessionId),
    });
  });

  it("listSessions returns only the user's live sessions, newest first, with no nonce hash or revocation detail", async () => {
    const world = await createWorld({ grace: GRACE, lifetimeSeconds: 3_600 });
    const caller = await signIn(world, { userAgent: "A".repeat(300) });
    world.adapter.clock.advance(SECOND);
    const revoked = await signIn(world, { userId: caller.userId });
    await presentSignOut(world, cookieHeader(world, revoked.uat, [revoked.refresh]));
    world.adapter.clock.advance(SECOND);
    const second = await signIn(world, { userId: caller.userId, userAgent: "Second/1" });
    const stranger = await signIn(world);
    await world.adapter.transact((tx) => tx.patch("sessions", sessionRow(world, second.sessionId)._id, { lastVerifiedAt: tx.now() }));
    await refreshBrowser(world, caller);

    const listed = await world.storage.listSessions(second.sessionId);
    if (listed.outcome !== "found") throw new Error(`expected found, got ${listed.outcome}`);
    expect(listed.currentSessionId).toBe(second.sessionId);
    expect(listed.sessions.map((session) => session.sessionId)).toEqual([second.sessionId, caller.sessionId]);
    expect(listed.truncated).toBe(false);
    expect(listed.sessions.map((session) => session.sessionId)).not.toContain(stranger.sessionId);
    for (const session of listed.sessions) {
      expect(Object.keys(session).sort()).toEqual(["createdAt", "expiresAt", "lastActiveAt", "sessionId", "userAgent"]);
    }
    const callerRow = sessionRow(world, caller.sessionId);
    expect(listed.sessions[1]).toEqual({
      sessionId: caller.sessionId,
      createdAt: callerRow.createdAt,
      lastActiveAt: callerRow.lastActiveAt,
      expiresAt: callerRow.expiresAt,
      userAgent: "A".repeat(300),
    });

    // Past the first session's expiry only the later ones remain.
    world.adapter.clock.set(callerRow.expiresAt);
    const later = await world.storage.listSessions(second.sessionId);
    if (later.outcome !== "found") throw new Error(`expected found, got ${later.outcome}`);
    expect(later.sessions.map((session) => session.sessionId)).toEqual([second.sessionId]);
  });
});

describe("listSessions bounds", () => {
  type Kind = "live" | "revoked" | "expired";

  /**
   * Inserts a user and one session row per kind, oldest first: row i has createdAt t0 + i. Returns the user id and the
   * session ids in insertion order. Rows are written directly, so thousands cost no crypto.
   */
  async function seed(world: World, kinds: readonly Kind[]): Promise<{ userId: string; ids: string[] }> {
    return world.adapter.transact(async (tx) => {
      const now = tx.now();
      const userId = await tx.insert("users", { ...USER, createdAt: now - 10 * SECOND, updatedAt: now - 10 * SECOND });
      const ids: string[] = [];
      for (const [i, kind] of kinds.entries()) {
        const sessionId = `${userId}-session-${String(i).padStart(5, "0")}`;
        ids.push(sessionId);
        await tx.insert("sessions", {
          sessionId,
          userId,
          createdAt: now - 5 * SECOND + i,
          lastActiveAt: now,
          expiresAt: kind === "expired" ? now : now + 3_600 * SECOND,
          purgeAt: now + 7_200 * SECOND,
          eventsUntil: now,
          ...(kind === "revoked" ? { revokedAt: now, revokeReason: "sign_out" as const } : {}),
          userAgent: `Agent/${i}`,
          currentGeneration: 0,
          currentNonceHashes: [`hash-${i}`],
        });
      }
      return { userId, ids };
    });
  }

  const kinds = (spec: ReadonlyArray<[Kind, number]>): Kind[] => spec.flatMap(([kind, count]) => Array<Kind>(count).fill(kind));

  interface QueryRecord {
    readonly index: string;
    readonly range: IndexRange | undefined;
    readonly rows: number;
  }

  /** Runs listSessions as one adapter operation, recording the range of every index query it makes and the rows each returned. */
  async function listWithReads(world: World, sessionId: string): Promise<{ result: ListSessionsOutcome; queries: QueryRecord[] }> {
    const queries: QueryRecord[] = [];
    const result = await world.adapter.transact((tx) => {
      const spy = {
        settings: tx.settings,
        hooks: tx.hooks,
        now: () => tx.now(),
        get: tx.get.bind(tx),
        insert: tx.insert.bind(tx),
        patch: tx.patch.bind(tx),
        delete: tx.delete.bind(tx),
        schedule: tx.schedule.bind(tx),
        jobPending: tx.jobPending.bind(tx),
        query: async (table: never, index: never, range?: IndexRange) => {
          const rows = await tx.query(table, index, range);
          queries.push({ index: `${String(table)} ${String(index)}`, range, rows: rows.length });
          return rows;
        },
      } as unknown as Transaction;
      return listSessions(spy, sessionId);
    });
    return { result, queries };
  }

  function found(result: ListSessionsOutcome): Extract<ListSessionsOutcome, { outcome: "found" }> {
    if (result.outcome !== "found") throw new Error(`expected found, got ${result.outcome}`);
    return result;
  }

  it("exports the read cap of 1,000 rows and the result cap of 100 sessions", () => {
    expect([LIST_SESSIONS_READ_LIMIT, LIST_SESSIONS_RESULT_LIMIT]).toEqual([1_000, 100]);
  });

  it("lists newest first", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([["live", 5]]));
    const listed = found(await world.storage.listSessions(ids[0]!));
    expect(listed.sessions.map((session) => session.sessionId)).toEqual([...ids].reverse());
    expect(listed.truncated).toBe(false);
  });

  it("exactly 100 live sessions gives all 100 and truncated false", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([["live", 100]]));
    const listed = found(await world.storage.listSessions(ids[50]!));
    expect(listed.sessions).toHaveLength(100);
    expect(listed.truncated).toBe(false);
  });

  it("101 live sessions gives the 100 newest and truncated true", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([["live", 101]]));
    const listed = found(await world.storage.listSessions(ids[100]!));
    expect(listed.sessions.map((session) => session.sessionId)).toEqual(ids.slice(1).reverse());
    expect(listed.truncated).toBe(true);
  });

  it("a caller on the oldest of 101 live sessions gets found, 100 sessions without its own, truncated true and its own id", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([["live", 101]]));
    const listed = found(await world.storage.listSessions(ids[0]!));
    expect(listed.sessions).toHaveLength(100);
    expect(listed.sessions.map((session) => session.sessionId)).not.toContain(ids[0]);
    expect(listed.truncated).toBe(true);
    expect(listed.currentSessionId).toBe(ids[0]);
  });

  it("1,000 rows of which few are live gives those few and truncated true", async () => {
    const world = await createWorld();
    const spec = kinds([
      ["revoked", 400],
      ["live", 3],
      ["expired", 594],
      ["live", 3],
    ]);
    const { ids } = await seed(world, spec);
    const liveIds = ids.filter((_, i) => spec[i] === "live");
    const listed = found(await world.storage.listSessions(liveIds[0]!));
    expect(listed.sessions.map((session) => session.sessionId)).toEqual([...liveIds].reverse());
    expect(listed.truncated).toBe(true);
  });

  it("999 rows gives truncated false", async () => {
    const world = await createWorld();
    const spec = kinds([
      ["revoked", 500],
      ["live", 3],
      ["expired", 496],
    ]);
    const { ids } = await seed(world, spec);
    const listed = found(await world.storage.listSessions(ids[500]!));
    expect(listed.sessions).toHaveLength(3);
    expect(listed.truncated).toBe(false);
  });

  it("1,500 rows with every live session among the oldest 500 lists none of them and truncated true: the read cap is on rows", async () => {
    const world = await createWorld();
    const spec = kinds([
      ["live", 20],
      ["revoked", 480],
      ["expired", 500],
      ["revoked", 500],
    ]);
    const { ids } = await seed(world, spec);
    const listed = found(await world.storage.listSessions(ids[0]!));
    expect(listed.sessions).toEqual([]);
    expect(listed.truncated).toBe(true);
    expect(listed.currentSessionId).toBe(ids[0]);
  });

  it("never lists revoked, expired or another user's sessions", async () => {
    const world = await createWorld();
    const mine = await seed(world, kinds([
      ["live", 2],
      ["revoked", 2],
      ["expired", 2],
      ["live", 1],
    ]));
    const theirs = await seed(world, kinds([["live", 3]]));
    const listed = found(await world.storage.listSessions(mine.ids[0]!));
    expect(listed.sessions.map((session) => session.sessionId)).toEqual([mine.ids[6], mine.ids[1], mine.ids[0]]);
    for (const id of theirs.ids) expect(listed.sessions.map((session) => session.sessionId)).not.toContain(id);
  });

  it("answers not_live before reading the list", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([
      ["revoked", 1],
      ["live", 5],
    ]));
    const { result, queries } = await listWithReads(world, ids[0]!);
    expect(result).toEqual({ outcome: "not_live" });
    expect(queries.map((query) => query.index)).toEqual(["sessions by_sessionId"]);
  });

  it("never asks for or reads more than 1,000 rows", async () => {
    const world = await createWorld();
    const { ids } = await seed(world, kinds([
      ["live", 1],
      ["revoked", 1_499],
    ]));
    const { result, queries } = await listWithReads(world, ids[0]!);
    expect(found(result).truncated).toBe(true);
    const list = queries.filter((query) => query.index === "sessions by_userId");
    expect(list).toHaveLength(1);
    expect(list[0]!.range).toEqual({ eq: [expect.any(String)], order: "desc", limit: 1_000 });
    expect(list[0]!.rows).toBe(1_000);
  });
});

describe("hostile combinations", () => {
  it("a live token beside a valid old one revokes the session, in either order", async () => {
    for (const order of ["live first", "old first"] as const) {
      const { world, browser } = await signedIn({ grace: 0 });
      const original = browser.refresh;
      await refreshBrowser(world, browser);
      const values = order === "live first" ? [browser.refresh, original] : [original, browser.refresh];
      expect((await presentRefresh(world, cookieHeader(world, browser.uat, values))).outcome).toBe("reuse");
      expect(sessionRow(world, browser.sessionId).revokeReason).toBe("refresh_reuse");
    }
  });

  it("two old tokens cause one revocation and one pair of events", async () => {
    const { world, browser } = await signedIn({ grace: 0 });
    const zero = browser.refresh;
    await refreshBrowser(world, browser);
    const one = browser.refresh;
    await refreshBrowser(world, browser);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [zero, one]))).outcome).toBe("reuse");
    expect(events(world).map((event) => event.type)).toEqual(["refresh_reuse", "session_revoked"]);
  });

  it("the real token behind newer-generation tokens still rotates, and the newer ones revoke nothing", async () => {
    const { world, browser } = await signedIn();
    const newer = await Promise.all([1, 2, 3].map((generation) => mintToken(world, browser.sessionId, generation)));
    const result = await presentRefresh(world, cookieHeader(world, browser.uat, [...newer.map((token) => token.value), browser.refresh]));
    expect(result.outcome).toBe("rotated");
  });

  it("the previous token from two rotations ago is reuse even inside the window", async () => {
    const { world, browser } = await signedIn();
    const zero = browser.refresh;
    await refreshBrowser(world, browser);
    await refreshBrowser(world, browser);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [zero]))).outcome).toBe("reuse");
  });

  it("a clock that reads earlier than the first use makes the previous token reuse, never grace", async () => {
    const { world, browser } = await signedIn();
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    world.adapter.clock.advance(-1);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [original]))).outcome).toBe("reuse");
  });

  it("a current-generation token with a nonce the row does not hold is reuse", async () => {
    const { world, browser } = await signedIn();
    const forged = await mintToken(world, browser.sessionId, 0);
    expect((await presentRefresh(world, cookieHeader(world, browser.uat, [forged.value]))).outcome).toBe("reuse");
  });

  it("a banned user can neither refresh nor sign out, and nothing is written", async () => {
    const { world, browser } = await signedIn();
    await world.adapter.transact((tx) => tx.patch("users", browser.userId, { bannedAt: tx.now() }));
    const before = snapshot(world);
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");
    expect((await presentSignOut(world, cookieHeader(world, browser.uat, [browser.refresh]))).outcome).toBe("no_match");
    expect(snapshot(world)).toBe(before);
  });

  it("an exchange never changes expiresAt, createdAt, userId or userAgent", async () => {
    const { world, browser } = await signedIn();
    const created = sessionRow(world, browser.sessionId);
    const original = browser.refresh;
    await refreshBrowser(world, browser);
    await presentRefresh(world, cookieHeader(world, browser.uat, [original]));
    const after = sessionRow(world, browser.sessionId);
    expect([after.expiresAt, after.createdAt, after.userId, after.userAgent]).toEqual([created.expiresAt, created.createdAt, created.userId, created.userAgent]);
  });

  it("the registry runs these flow functions", () => {
    expect(flows.exchangeRefresh).toBe(exchangeRefresh);
    expect(flows.signOut).toBe(signOut);
  });
});

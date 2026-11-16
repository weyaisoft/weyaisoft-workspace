// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 REQ-0101 TST-0090
// TST-0090: the admin reads and the kept actor events on the component under convex-test with transaction limits on.
// One fixed history (sign-ins, an admin's bans, revocations and a deletion, a user's own revocation) runs on the
// component and on the in-memory adapter; every admin read gives the same answer on both once ids are named by role;
// and after the deletion's cleanup chain the deleted user's own events are gone and the admin's remain. The storage
// contract suite, with its case on a missing field's order, runs in contract.test.ts; the schema's new indexes and
// field are pinned in schema.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { StorageContractAdapter } from "@evo-auth/core/testing";
import { DEFAULT_CLOCK_START, createMemoryAdapter, createMemoryClock } from "@evo-auth/core/testing";
import { createComponentAdapter } from "./harness.js";
import { hashOf, newProfile, randomNonce, randomSessionId, subjectOf } from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
});

const SECOND = 1000;

interface Signed {
  readonly userId: string;
  readonly sessionId: string;
}

async function signIn(adapter: StorageContractAdapter, label: string): Promise<Signed> {
  const profile = { ...newProfile(label), login: label, displayName: `${label} name`, avatarUrl: `https://avatars.example.com/${label}.png` };
  const sessionId = randomSessionId();
  const result = await adapter.completeSignIn(profile, await subjectOf(profile), `${label} Browser`, null, sessionId, await hashOf(randomNonce()));
  if (result.outcome !== "signed_in") throw new Error("test setup: sign-in refused");
  return { userId: result.userId, sessionId };
}

/** Runs every job due now, earliest first: the deletion's cleanup chain and the sweeps' first runs. */
async function runDueJobs(adapter: StorageContractAdapter): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    const next = adapter.jobs.list()[0] as { runAt: number } | undefined;
    if (next === undefined || next.runAt > adapter.clock.now()) return;
    await adapter.jobs.runNext();
  }
  throw new Error("test: the jobs did not settle");
}

/** One fixed history and every admin read over it, with each id replaced by the role it plays. */
async function history(adapter: StorageContractAdapter): Promise<{ reads: unknown; events: unknown[] }> {
  const step = () => adapter.clock.advance(SECOND);
  const admin = await signIn(adapter, "admin");
  step();
  const banned = await signIn(adapter, "banned");
  step();
  const plain = await signIn(adapter, "plain");
  step();
  const gone = await signIn(adapter, "gone");
  step();
  const victim = await signIn(adapter, "victim");
  step();
  await adapter.banUser(banned.userId, admin.userId);
  step();
  await adapter.revokeSession(victim.sessionId, "admin", admin.userId);
  step();
  await adapter.revokeSession(plain.sessionId, "self");
  step();
  await adapter.revokeAllSessions(gone.userId);
  step();
  await adapter.deleteUserStart(gone.userId, admin.userId);
  step();

  const roles = new Map<string, string>([
    [admin.userId, "admin"],
    [banned.userId, "banned"],
    [plain.userId, "plain"],
    [gone.userId, "gone"],
    [victim.userId, "victim"],
    [victim.sessionId, "victim-session"],
    [admin.sessionId, "admin-session"],
    [banned.sessionId, "banned-session"],
    [plain.sessionId, "plain-session"],
    [gone.sessionId, "gone-session"],
  ]);
  const named = (value: unknown): unknown =>
    JSON.parse(
      JSON.stringify(value, (key, inner: unknown) => {
        if (key === "nextCursor") return inner === null ? null : "cursor";
        if (key === "createdAt" || key === "expiresAt" || key === "linkedAt" || key === "at" || key === "bannedAt") {
          return typeof inner === "number" ? inner - DEFAULT_CLOCK_START : inner;
        }
        return typeof inner === "string" ? (roles.get(inner) ?? inner) : inner;
      }),
    );

  const reads = named({
    list: await adapter.adminListUsers({ search: null, banned: false, cursor: null }),
    bannedList: await adapter.adminListUsers({ search: null, banned: true, cursor: null }),
    searchBanned: await adapter.adminListUsers({ search: { by: "id", text: banned.userId }, banned: true, cursor: null }),
    searchPlainBanned: await adapter.adminListUsers({ search: { by: "id", text: plain.userId }, banned: true, cursor: null }),
    searchGone: await adapter.adminListUsers({ search: { by: "id", text: gone.userId }, banned: false, cursor: null }),
    searchText: await adapter.adminListUsers({ search: { by: "id", text: "not an id" }, banned: false, cursor: null }),
    detail: await adapter.adminGetUser(banned.userId),
    detailGone: await adapter.adminGetUser(gone.userId),
    sessionsAdmin: await adapter.adminListSessions(admin.userId),
    sessionsPlain: await adapter.adminListSessions(plain.userId),
    sessionsGone: await adapter.adminListSessions(gone.userId),
    events: (await adapter.adminListEvents({ userId: null, cursor: null })),
    eventsBanned: (await adapter.adminListEvents({ userId: banned.userId, cursor: null })),
    eventsVictim: (await adapter.adminListEvents({ userId: victim.userId, cursor: null })),
    eventsGone: await adapter.adminListEvents({ userId: gone.userId, cursor: null }),
    badCursor: await adapter.adminListEvents({ userId: null, cursor: "events.bm9uZQ" }),
  });

  await runDueJobs(adapter);
  const rows = (await adapter.transact((tx) => tx.query("authEvents", "by_creationTime"))).filter((event) => event.userId === gone.userId);
  const events = named(rows.map((event) => ({ type: event.type, reason: event.reason ?? null, actorUserId: event.actorUserId ?? null }))) as unknown[];
  return { reads, events };
}

describe("TST-0090 admin reads and kept actor events on the component", () => {
  it("gives the same answer to every admin read as the in-memory adapter, and keeps the admin's events through the cleanup", async () => {
    const component = createComponentAdapter();
    const onComponent = await history(component);
    vi.useRealTimers();
    const memory = createMemoryAdapter({ clock: createMemoryClock(DEFAULT_CLOCK_START) });
    const inMemory = await history(memory);

    expect(onComponent.reads).toEqual(inMemory.reads);
    // The deleted user's own events (the revoke-all) are gone; the two the admin wrote at deletion remain.
    expect(onComponent.events).toEqual([
      { type: "user_deleted", reason: null, actorUserId: "admin" },
      { type: "session_revoked", reason: "delete", actorUserId: "admin" },
    ]);
    expect(inMemory.events).toEqual(onComponent.events);

    const reads = onComponent.reads as Record<string, Record<string, unknown>>;
    expect(reads.searchBanned?.users).toEqual([expect.objectContaining({ id: "banned", login: "banned", providers: ["github"] })]);
    for (const entry of (reads.list as { users: Record<string, unknown>[] }).users) {
      expect(Object.keys(entry).sort()).toEqual(["avatarUrl", "bannedAt", "createdAt", "displayName", "id", "login", "providers", "username"]);
    }
    expect(reads.searchPlainBanned?.users).toEqual([]);
    expect(reads.searchGone?.users).toEqual([]);
    expect(reads.detailGone).toBeNull();
    expect(reads.sessionsPlain).toEqual({ sessions: [], truncated: false });
    expect(reads.eventsGone).toEqual({ outcome: "not_found" });
    expect(reads.badCursor).toEqual({ outcome: "invalid_cursor" });
    expect((reads.eventsVictim as { events: unknown[] }).events[0]).toEqual({
      type: "session_revoked",
      at: expect.any(Number),
      userId: "victim",
      sessionId: "victim-session",
      reason: "admin",
      actorUserId: "admin",
    });
    const names = (reads.events as { users: { userId: string }[] }).users.map((user) => user.userId);
    expect(names).toContain("admin");
    expect(names).not.toContain("gone");
  });
});

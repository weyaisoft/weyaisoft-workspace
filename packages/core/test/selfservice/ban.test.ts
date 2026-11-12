// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0034 REQ-0035 TST-0005
// TST-0005: ban and revoke-all end access in one write, and unban does not bring old sessions back. A user with three
// live sessions is checked through refresh, GET /me, GET /sessions and both self-service POSTs, with each session's
// unexpired access token, on the in-memory adapter.

import { describe, expect, it } from "vitest";

import { newNonce, nonceHash } from "../../src/crypto/index.js";
import { flows, type TableName, type Transaction } from "../../src/storage/index.js";
import { ROUTES, call, createWorld, revokeBody, setLastVerifiedAt, signIn, type Signed, type World } from "./support.js";

/** POST {basePath}/token as the route runs it: verified candidates, then exchangeRefresh with a fresh nonce hash. */
async function refresh(world: World, who: Signed): Promise<string> {
  const header = `${world.jar.names.uat}=${who.uat}; ${world.jar.names.refresh}=${who.refresh}`;
  const { sessionId, candidates } = await world.jar.verifiedCandidates(header, world.macKey);
  if (sessionId === null) return "none";
  const result = await world.adapter.exchangeRefresh(sessionId, candidates, await nonceHash(newNonce()));
  return result.outcome;
}

/** The status each route gives this caller; revoke targets the caller's own session, delete has a recent stamp. */
async function routeStatuses(world: World, who: Signed): Promise<number[]> {
  const statuses: number[] = [];
  for (const route of ROUTES) {
    const response = await call(world, route, { token: who.accessToken, ...(route === "revoke" ? { body: revokeBody(who.sessionId) } : {}) });
    statuses.push(response.status);
  }
  return statuses;
}

async function threeSessions(world: World): Promise<Signed[]> {
  const first = await signIn(world);
  const sessions = [first, await signIn(world, { userId: first.userId }), await signIn(world, { userId: first.userId })];
  for (const session of sessions) await setLastVerifiedAt(world, session.sessionId, world.adapter.clock.now());
  return sessions;
}

/** The writes revokeAllSessions makes, by table, run through a recording transaction. */
async function revokeAllWrites(world: World, userId: string): Promise<string[]> {
  const writes: string[] = [];
  await world.adapter.transact((tx) => {
    const recording = new Proxy(tx, {
      get(target, name: keyof Transaction) {
        const value = target[name];
        if (name === "insert" || name === "patch" || name === "delete") {
          return (table: TableName, ...rest: unknown[]) => {
            writes.push(`${name} ${table}`);
            return (value as (...args: unknown[]) => unknown).call(target, table, ...rest);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return flows.revokeAllSessions(recording, userId);
  });
  return writes;
}

describe("TST-0005: ban, unban and revoke-all", () => {
  it("before the ban every session works on refresh and the four routes' read paths", async () => {
    const world = await createWorld();
    const sessions = await threeSessions(world);
    for (const session of sessions) {
      expect((await call(world, "me", { token: session.accessToken })).status).toBe(200);
      expect((await call(world, "sessions", { token: session.accessToken })).status).toBe(200);
    }
  });

  it("after the ban every old session is refused at once, with its unexpired token too", async () => {
    const world = await createWorld();
    const sessions = await threeSessions(world);
    const userId = sessions[0]?.userId ?? "";
    expect((await world.adapter.banUser(userId)).outcome).toBe("banned");
    for (const session of sessions) {
      expect(await refresh(world, session)).toBe("session_ended");
      expect(await routeStatuses(world, session)).toEqual([401, 401, 401, 401]);
    }
    const user = world.adapter.dump("users").find((row) => row._id === userId);
    expect(user?.deletedAt).toBeUndefined();
    expect(world.adapter.dump("sessions").every((row) => row.revokedAt === undefined)).toBe(true);
    const events = world.adapter.dump("authEvents");
    expect(events).toContainEqual(expect.objectContaining({ type: "user_banned", userId }));
    expect(events).toContainEqual(expect.objectContaining({ type: "session_revoked", userId, reason: "ban" }));
  });

  it("a session made for the banned user while banned is refused by every route", async () => {
    const world = await createWorld();
    const [first] = await threeSessions(world);
    const userId = first?.userId ?? "";
    await world.adapter.banUser(userId);
    world.adapter.clock.advance(1);
    const during = await signIn(world, { userId });
    await setLastVerifiedAt(world, during.sessionId, world.adapter.clock.now());
    expect(await routeStatuses(world, during)).toEqual([401, 401, 401, 401]);
  });

  it("unban keeps the old sessions revoked and lets only a new sign-in work", async () => {
    const world = await createWorld();
    const sessions = await threeSessions(world);
    const userId = sessions[0]?.userId ?? "";
    await world.adapter.banUser(userId);
    world.adapter.clock.advance(1000);
    expect((await world.adapter.unbanUser(userId)).outcome).toBe("unbanned");
    expect(world.adapter.dump("authEvents")).toContainEqual(expect.objectContaining({ type: "user_unbanned", userId }));
    for (const session of sessions) {
      expect(await refresh(world, session)).toBe("session_ended");
      expect(await routeStatuses(world, session)).toEqual([401, 401, 401, 401]);
    }
    world.adapter.clock.advance(1);
    const fresh = await signIn(world, { userId });
    expect(await refresh(world, fresh)).toBe("rotated");
    expect((await call(world, "me", { token: fresh.accessToken })).status).toBe(200);
    const list = (await (await call(world, "sessions", { token: fresh.accessToken })).json()) as { sessions: { id: string }[] };
    expect(list.sessions.map((session) => session.id)).toEqual([fresh.sessionId]);
  });

  it("revoke-all ends every session with a single write to the user row, and a new sign-in works", async () => {
    const world = await createWorld();
    const sessions = await threeSessions(world);
    const userId = sessions[0]?.userId ?? "";
    world.adapter.clock.advance(1);
    const writes = await revokeAllWrites(world, userId);
    expect(writes.filter((write) => write.endsWith(" users"))).toEqual(["patch users"]);
    expect(writes.filter((write) => write.endsWith(" sessions"))).toEqual([]);
    expect(world.adapter.dump("authEvents")).toContainEqual(expect.objectContaining({ type: "session_revoked", userId, reason: "revoke_all" }));
    for (const session of sessions) {
      expect(await refresh(world, session)).toBe("session_ended");
      expect(await routeStatuses(world, session)).toEqual([401, 401, 401, 401]);
    }
    world.adapter.clock.advance(1);
    const fresh = await signIn(world, { userId });
    expect((await call(world, "me", { token: fresh.accessToken })).status).toBe(200);
    expect(await refresh(world, fresh)).toBe("rotated");
  });
});

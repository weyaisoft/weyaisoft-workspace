// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0101 TST-0089
// TST-0089: admin writes record the actor and may not touch the caller or another admin. Each write records the event
// type the same action records today with userId the target and actorUserId the admin; a write on the caller or a
// listed admin is 400 with nothing written; deleting a user keeps the events an admin wrote, and the cleanup never reads
// them; the event sweep removes them once expired; revoking an ended session writes nothing; and the self-service
// routes and the server API write no actorUserId. TST-0076's property, scoped to events written by the user's own
// flows, runs with kept admin events present in test/purge/property.test.ts.

import { describe, expect, it } from "vitest";
import { createAuthApi } from "../../src/api/index.js";
import { CLEANUP_BATCH_SIZE } from "../../src/storage/flows/revoke.js";
import { flows, type AuthEventDoc, type Transaction } from "../../src/storage/index.js";
import { SECOND, addSession, body, createWorld, eventsAbout, expectRefusal, records, resolveAliases, reverified, run } from "./support.js";

describe("TST-0089 admin writes record the actor and may not touch the caller or another admin", () => {
  it("records each write's existing event type with userId the target and actorUserId the admin", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await reverified(world, A);
    const post = async (path: string, text: string) => expect(await (await world.send(path, { method: "POST", as: A, body: text })).json()).toEqual({ done: true });
    const added = (from: number) => eventsAbout(world, C.userId).slice(from);

    let seen = eventsAbout(world, C.userId).length;
    await post("/admin/user/ban", body(C.userId));
    expect(added(seen)).toEqual([
      { type: "user_banned", actorUserId: A.userId },
      { type: "session_revoked", reason: "ban", actorUserId: A.userId },
    ]);

    seen = eventsAbout(world, C.userId).length;
    await post("/admin/user/unban", body(C.userId));
    expect(added(seen)).toEqual([{ type: "user_unbanned", actorUserId: A.userId }]);

    // The ban ended C's sessions up to its time; one created after the unban is live.
    world.clock.advance(SECOND);
    const fresh = await addSession(world.adapter, C.userId);
    seen = eventsAbout(world, C.userId).length;
    await post("/admin/sessions/revoke", body(C.userId, fresh));
    expect(added(seen)).toEqual([{ type: "session_revoked", reason: "admin", actorUserId: A.userId, sessionId: fresh }]);

    seen = eventsAbout(world, C.userId).length;
    await post("/admin/sessions/revoke-all", body(C.userId));
    expect(added(seen)).toEqual([{ type: "session_revoked", reason: "revoke_all", actorUserId: A.userId }]);

    seen = eventsAbout(world, C.userId).length;
    await post("/admin/user/delete", body(C.userId));
    expect(added(seen)).toEqual([
      { type: "user_deleted", actorUserId: A.userId },
      { type: "session_revoked", reason: "delete", actorUserId: A.userId },
    ]);
  });

  it("refuses every write on the caller and on another listed admin with 400, writing nothing", async () => {
    const world = await createWorld();
    const { A, D } = world.people;
    await reverified(world, A);
    for (const target of [A, D]) {
      for (const [path, text] of [
        ["/admin/user/ban", body(target.userId)],
        ["/admin/user/unban", body(target.userId)],
        ["/admin/user/delete", body(target.userId)],
        ["/admin/sessions/revoke", body(target.userId, target.sessionId)],
        ["/admin/sessions/revoke-all", body(target.userId)],
      ] as const) {
        const before = records(world);
        await expectRefusal(await world.send(path, { method: "POST", as: A, body: text }), 400, "invalid_request");
        expect(records(world), path).toBe(before);
      }
    }
  });

  it("refuses every write that names a user by a second spelling of their id with 400, writing nothing: another admin, the caller or anyone", async () => {
    const world = await createWorld();
    const { A, C, D } = world.people;
    await reverified(world, A);
    // Storage resolves each second spelling to the row of the user it stands for, as Convex's normalizeId may.
    const spelling = { "second-spelling-A": A.userId, "second-spelling-C": C.userId, "second-spelling-D": D.userId };
    resolveAliases(world, spelling);
    for (const [alias, userId] of Object.entries(spelling)) expect((await world.storage.adminGetUser(alias))?.user.id).toBe(userId);

    for (const alias of ["second-spelling-D", "second-spelling-A", "second-spelling-C"]) {
      for (const path of ["/admin/user/ban", "/admin/user/unban", "/admin/user/delete", "/admin/sessions/revoke-all"]) {
        const before = records(world);
        await expectRefusal(await world.send(path, { method: "POST", as: A, body: body(alias) }), 400, "invalid_request");
        expect(records(world), `${path} ${alias}`).toBe(before);
      }
    }
    // The single revoke: a session whose stored owner is another admin or the caller, named by a second spelling of
    // the owner's id or of another user's, is never reached.
    for (const text of [body("second-spelling-D", D.sessionId), body("second-spelling-A", A.sessionId), body("second-spelling-C", D.sessionId)]) {
      const before = records(world);
      await expectRefusal(await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: text }), 400, "invalid_request");
      expect(records(world), text).toBe(before);
    }
  });

  it("deletes the user's own events in the cleanup, keeps every event with an actorUserId, and never reads a kept row", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await reverified(world, A);
    // C holds more own events than one cleanup batch, and events an admin wrote about them.
    await run(world, async (tx) => {
      const now = tx.now();
      for (let i = 0; i < CLEANUP_BATCH_SIZE + 150; i += 1) await tx.insert("authEvents", { type: "user_unbanned", userId: C.userId, at: now, expiresAt: now + 1_000 * SECOND });
    });
    expect(await (await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: body(C.userId, C.sessionId) })).json()).toEqual({ done: true });
    expect(await (await world.send("/admin/user/delete", { method: "POST", as: A, body: body(C.userId) })).json()).toEqual({ done: true });
    const kept = world.adapter.dump("authEvents").filter((event) => event.userId === C.userId && event.actorUserId !== undefined);
    expect(kept.map((event) => event.type).sort()).toEqual(["session_revoked", "session_revoked", "user_deleted"]);

    // Run the cleanup chain to its end, watching every authEvents row a run reads.
    const readRows: AuthEventDoc[] = [];
    const watched = (tx: Transaction): Transaction =>
      Object.assign(Object.create(tx) as Transaction, {
        query: async (table: string, index: string, range?: object) => {
          const rows = await (tx.query as (t: string, i: string, r?: object) => Promise<unknown[]>)(table, index, range);
          if (table === "authEvents") readRows.push(...(rows as AuthEventDoc[]));
          return rows;
        },
      });
    let runs = 0;
    for (;;) {
      const outcome = await run(world, (tx) => flows.cleanupBatch(watched(tx), C.userId));
      runs += 1;
      if (outcome.outcome === "done") break;
      expect(runs).toBeLessThan(10);
    }
    expect(runs).toBe(2);
    expect(readRows.some((row) => row.actorUserId !== undefined)).toBe(false);
    expect(new Set(readRows.map((row) => row._id)).size).toBe(readRows.length);

    const left = world.adapter.dump("authEvents").filter((event) => event.userId === C.userId);
    expect(left.map((event) => event._id).sort()).toEqual(kept.map((event) => event._id).sort());
    expect(world.adapter.dump("sessions").some((session) => session.userId === C.userId)).toBe(false);
    // The kept revoke event names a session whose row the cleanup deleted: excluded from TST-0076's promise by design.
    expect(left.some((event) => event.sessionId === C.sessionId)).toBe(true);
  });

  it("lets the event sweep remove the kept admin events once they have expired", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await reverified(world, A);
    expect((await world.send("/admin/user/delete", { method: "POST", as: A, body: body(C.userId) })).status).toBe(200);
    await run(world, (tx) => flows.cleanupBatch(tx, C.userId));
    const kept = world.adapter.dump("authEvents").filter((event) => event.userId === C.userId);
    expect(kept.length).toBe(2);
    expect(kept.every((event) => event.actorUserId === A.userId)).toBe(true);

    world.clock.set(Math.max(...kept.map((event) => event.expiresAt)) - 1);
    await run(world, (tx) => flows.sweepAuthEvents(tx));
    expect(world.adapter.dump("authEvents").filter((event) => event.userId === C.userId)).toHaveLength(2);
    world.clock.advance(1);
    await run(world, (tx) => flows.sweepAuthEvents(tx));
    expect(world.adapter.dump("authEvents").filter((event) => event.userId === C.userId)).toEqual([]);
  });

  it("answers 200 and writes nothing when the session to revoke has already ended", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await run(world, (tx) => flows.revokeSession(tx, C.sessionId, "self"));
    const before = records(world);
    expect(await (await world.send("/admin/sessions/revoke", { method: "POST", as: A, body: body(C.userId, C.sessionId) })).json()).toEqual({ done: true });
    expect(records(world)).toBe(before);
    expect(world.calls.map((call) => call.operation)).not.toContain("revokeSession");
  });

  it("writes no actorUserId from the self-service routes or the server API", async () => {
    const world = await createWorld();
    const { B, C } = world.people;
    const second = await addSession(world.adapter, B.userId);
    expect((await world.send("/sessions/revoke", { method: "POST", as: B, body: JSON.stringify({ sessionId: second }) })).status).toBe(200);
    expect((await world.send("/sessions/revoke-all", { method: "POST", as: B })).status).toBe(200);
    const api = createAuthApi(world.storage);
    await api.banUser(C.userId);
    await api.unbanUser(C.userId);
    world.clock.advance(SECOND);
    const third = await addSession(world.adapter, C.userId);
    await api.revokeSession(third);
    await api.revokeAllSessions(C.userId);
    await api.deleteUser(C.userId);
    const events = world.adapter.dump("authEvents");
    expect(events.length).toBeGreaterThanOrEqual(9);
    expect(events.filter((event) => event.actorUserId !== undefined)).toEqual([]);
  });
});

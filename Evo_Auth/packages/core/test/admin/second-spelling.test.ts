// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 REQ-0102 TST-0088
// TST-0088, the admin list flows on an adapter that resolves a second spelling of an id to a row (as Convex's
// normalizeId may, where the adapter itself does not refuse it): the banned-list and event cursors are refused when the
// row they read has another id than the one they name, and the events of one user are read by the id the user's row
// has, so a second spelling of the user lists that user's events and takes that user's cursor.

import { describe, expect, it } from "vitest";
import { flows } from "../../src/storage/index.js";
import { type World, createWorld, resolveAliases, run } from "./support.js";

function toBase64url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A world where C is banned by A, which records C's user_banned and session_revoked events. */
async function bannedWorld(): Promise<{ world: World; userId: string; bannedAt: number; eventIds: string[] }> {
  const world = await createWorld();
  const { A, C } = world.people;
  if (A === undefined || C === undefined) throw new Error("test setup: no person A or C");
  await run(world, (tx) => flows.banUser(tx, C.userId, A.userId));
  const row = (await run(world, (tx) => tx.get("users", C.userId)))!;
  const eventIds = world.adapter
    .dump("authEvents")
    .filter((event) => event.userId === C.userId)
    .map((event) => event._id);
  return { world, userId: C.userId, bannedAt: row.bannedAt as number, eventIds };
}

describe("TST-0088 the admin list flows name a row by the id it has", () => {
  it("refuses a banned-list cursor that names the row by a second spelling, and takes it by the row's own id", async () => {
    const { world, userId, bannedAt } = await bannedWorld();
    resolveAliases(world, { "second-spelling-C": userId });
    const aliased = `banned.${bannedAt}.${toBase64url("second-spelling-C")}`;
    expect(await world.storage.adminListUsers({ search: null, banned: true, cursor: aliased })).toEqual({ outcome: "invalid_cursor" });
    const own = `banned.${bannedAt}.${toBase64url(userId)}`;
    expect(await world.storage.adminListUsers({ search: null, banned: true, cursor: own })).toMatchObject({ outcome: "page", users: [], nextCursor: null });
  });

  it("refuses an events cursor that names the event by a second spelling, and takes it by the event's own id", async () => {
    const { world, eventIds } = await bannedWorld();
    const eventId = eventIds[0] as string;
    resolveAliases(world, { "second-spelling-event": eventId });
    const aliased = `events.${toBase64url("second-spelling-event")}`;
    expect(await world.storage.adminListEvents({ userId: null, cursor: aliased })).toEqual({ outcome: "invalid_cursor" });
    expect(await world.storage.adminListEvents({ userId: null, cursor: `events.${toBase64url(eventId)}` })).toMatchObject({ outcome: "page" });
  });

  it("lists one user's events by the id of the user's row when the user is named by a second spelling", async () => {
    const { world, userId, eventIds } = await bannedWorld();
    resolveAliases(world, { "second-spelling-C": userId });
    const byId = await world.storage.adminListEvents({ userId, cursor: null });
    const byAlias = await world.storage.adminListEvents({ userId: "second-spelling-C", cursor: null });
    expect(byId).toMatchObject({ outcome: "page" });
    expect((byId as { events: unknown[] }).events).toHaveLength(eventIds.length);
    expect(byAlias).toEqual(byId);
    // A cursor from the user's own list is the user's cursor whichever spelling named the user.
    const cursor = `events.${toBase64url(eventIds[eventIds.length - 1] as string)}`;
    expect(await world.storage.adminListEvents({ userId: "second-spelling-C", cursor })).toEqual(
      await world.storage.adminListEvents({ userId, cursor }),
    );
    expect(await world.storage.adminListEvents({ userId: "second-spelling-C", cursor })).toMatchObject({ outcome: "page" });
  });
});

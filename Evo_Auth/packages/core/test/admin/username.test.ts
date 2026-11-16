// TST-0220, the core part: POST {basePath}/admin/user/username (review 18 section 5, section 12 point 9; ARC-0139)
// through auth.handler on the in-memory adapter. The route takes { userId } and only clears: it needs the admin's own
// recent verification, which it keeps, and records username_changed with the admin as actor. The pepper is made up here.

import { describe, expect, it } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { memorySender } from "../../src/testing/index.js";
import { type Person, type World, body, createWorld, eventsAbout, expectRefusal, records, resolveAliases, reverified } from "./support.js";

const PATH = "/admin/user/username";

async function usernameWorld(config: Partial<AuthConfigInput> = {}): Promise<World> {
  return createWorld({
    config: { email: { sender: memorySender() }, emailAuth: { password: true, signUp: false, code: false, link: false }, password: { breachCheck: false }, usernames: { enabled: true }, ...config },
    env: { EVO_AUTH_PASSWORD_PEPPER: base64urlEncode(randomBytes(32)) },
  });
}

/** Gives the person a username directly, as a profile set leaves it. */
async function withName(world: World, person: Person, username: string): Promise<void> {
  await world.adapter.transact((tx) => tx.patch("users", person.userId, { username }));
}

const usernameOf = (world: World, person: Person) => world.adapter.dump("users").find((row) => row._id === person.userId)?.username;
const stampOf = (world: World, person: Person) => world.adapter.dump("sessions").find((row) => row.sessionId === person.sessionId)?.lastVerifiedAt;

describe("TST-0220: an admin clears a user's username", () => {
  it("needs the admin's recent verification and keeps it, frees the name and records username_changed with the admin as actor", async () => {
    const world = await usernameWorld();
    const { A, C } = world.people as Record<string, Person>;
    await withName(world, C, "carol");

    const before = records(world);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(C.userId) }), 403, "reverification_required");
    expect(records(world)).toBe(before);
    expect(usernameOf(world, C)).toBe("carol");

    await reverified(world, A);
    const stamp = stampOf(world, A);
    const response = await world.send(PATH, { method: "POST", as: A, body: body(C.userId) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ done: true });
    expect(usernameOf(world, C)).toBeUndefined();
    expect(stampOf(world, A)).toBe(stamp);
    expect(eventsAbout(world, C.userId).filter((event) => event.type === "username_changed")).toEqual([{ type: "username_changed", actorUserId: A.userId }]);
  });

  it("is the handler's 404 for a caller who is not an admin, refuses the caller, another admin and a second spelling with 400, and an unknown user with 404, writing nothing", async () => {
    const world = await usernameWorld();
    const { A, B, C, D } = world.people as Record<string, Person>;
    for (const person of [A, B, C, D]) await withName(world, person, `${person.login.split("-")[0]?.toLowerCase()}.name`);
    await reverified(world, A);
    await reverified(world, B);
    const before = records(world);
    await expectRefusal(await world.send(PATH, { method: "POST", as: B, body: body(C.userId) }), 404, "not_found");
    for (const target of [A, D]) await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(target.userId) }), 400, "invalid_request");
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body("users-nobody-here") }), 404, "not_found");
    resolveAliases(world, { "second-spelling-C": C.userId });
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body("second-spelling-C") }), 400, "invalid_request");
    expect(records(world)).toBe(before);
  });

  it("takes exactly { userId }: a body that names a username is refused, and nothing is set or cleared", async () => {
    const world = await usernameWorld();
    const { A, C } = world.people as Record<string, Person>;
    await withName(world, C, "carol");
    await reverified(world, A);
    const before = records(world);
    for (const sent of [{ userId: C.userId, username: null }, { userId: C.userId, username: "other" }, { username: "other" }, {}]) {
      await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: JSON.stringify(sent) }), 400, "invalid_request");
    }
    expect(records(world)).toBe(before);
    expect(usernameOf(world, C)).toBe("carol");
  });

  it("counts admin_write before the input, and a user with no name changes nothing and records nothing", async () => {
    const world = await usernameWorld();
    const { A, C } = world.people as Record<string, Person>;
    await reverified(world, A);
    const from = world.calls.length;
    const before = records(world);
    const response = await world.send(PATH, { method: "POST", as: A, body: body(C.userId) });
    expect([response.status, await response.json()]).toEqual([200, { done: true }]);
    expect(records(world)).toBe(before);
    const made = world.calls.slice(from);
    expect(made.map((call) => call.operation)).toEqual(["checkSession", "hitRateLimit", "adminGetUser", "changeUsername"]);
    expect(String(made[1]?.args[0]).split(":")[0]).toBe("admin_write");
    expect(made[3]?.args).toEqual([{ userId: C.userId, actorUserId: A.userId }, null]);
  });

  it("is a path the table does not list while usernames.enabled is off", async () => {
    const world = await usernameWorld({ usernames: { enabled: false } });
    const { A, C } = world.people as Record<string, Person>;
    await withName(world, C, "carol");
    await reverified(world, A);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(C.userId) }), 404, "not_found");
    expect(usernameOf(world, C)).toBe("carol");
  });
});

describe("TST-0220: the admin reads carry the username and the list searches by it", () => {
  for (const enabled of [true, false]) {
    it(`the user read and every list entry carry the name or null, with usernames ${enabled ? "on" : "off"}`, async () => {
      const world = await usernameWorld({ usernames: { enabled } });
      const { A, C } = world.people as Record<string, Person>;
      await withName(world, C, "carol.x");
      const read = async (person: Person) =>
        ((await (await world.send(`/admin/user?userId=${encodeURIComponent(person.userId)}`, { as: A })).json()) as { user: { username: unknown } }).user.username;
      expect([await read(C), await read(A)]).toEqual(["carol.x", null]);
      const list = (await (await world.send("/admin/users", { as: A })).json()) as { users: { id: string; username: unknown }[] };
      expect(list.users.map((entry) => entry.username)).toEqual(list.users.map((entry) => (entry.id === C.userId ? "carol.x" : null)));
    });
  }

  it("takes searchBy=username: a prefix in any letter case finds the name; an empty or padded term is refused as for the other fields", async () => {
    const world = await usernameWorld();
    const { A, B, C } = world.people as Record<string, Person>;
    await withName(world, C, "carol.x");
    await withName(world, B, "bob");
    const search = (text: string) => world.send(`/admin/users?search=${encodeURIComponent(text)}&searchBy=username`, { as: A });
    const found = async (text: string) => ((await (await search(text)).json()) as { users: { id: string }[] }).users.map((entry) => entry.id);
    expect(await found("CAR")).toEqual([C.userId]);
    expect(await found("carol.x")).toEqual([C.userId]);
    expect(await found("b")).toEqual([B.userId]);
    expect(await found("carol.xy")).toEqual([]);
    for (const bad of ["", " car"]) await expectRefusal(await search(bad), 400, "invalid_request");
  });
});

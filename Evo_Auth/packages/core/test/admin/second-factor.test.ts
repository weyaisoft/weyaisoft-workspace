// TST-0184, the core part: POST {basePath}/admin/user/second-factor/remove (ARC-0119) through auth.handler on the
// in-memory adapter. The admin's own recent verification is needed and kept; every session of the user ends with
// credential_removed; second_factor_removed carries the admin as actor; the notice is queued in the administrator's
// wording and sent by the job. The key is obviously fake fixed bytes.

import { describe, expect, it } from "vitest";
import { base64urlEncode } from "../../src/crypto/index.js";
import { memorySender } from "../../src/testing/index.js";
import { type Person, type World, addSession, body, createWorld, eventsAbout, expectRefusal, records, reverified, run } from "./support.js";

const FAKE_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const PATH = "/admin/user/second-factor/remove";
const ADDRESS = "carol@example.com";

async function factorWorld(options: { readonly enabled?: boolean; readonly sender?: boolean } = {}) {
  const mail = memorySender();
  const world = await createWorld({
    config: { secondFactor: { enabled: options.enabled ?? true }, ...(options.sender === false ? {} : { email: { sender: mail } }) },
    env: { EVO_AUTH_SECOND_FACTOR_KEY: FAKE_KEY },
  });
  return { world, mail };
}

/** A confirmed authenticator for the person, written directly, as a finished set-up leaves it. */
async function withFactor(world: World, person: Person): Promise<void> {
  await run(world, async (tx) => {
    const now = tx.now();
    await tx.insert("secondFactors", {
      userId: person.userId,
      kind: "totp",
      secretSealed: base64urlEncode(new Uint8Array(55).fill(7)),
      lastUsedStep: 5,
      confirmedAt: now,
      backupCodeHashes: [base64urlEncode(new Uint8Array(32).fill(1))],
      createdAt: now,
    });
  });
}

async function withEmail(world: World, person: Person): Promise<void> {
  await run(world, (tx) =>
    tx.insert("accounts", { userId: person.userId, provider: "email", providerUserId: ADDRESS, login: ADDRESS, linkedAt: tx.now(), email: ADDRESS, emailVerified: true, emailLower: ADDRESS }),
  );
}

const factorsOf = (world: World, person: Person) => world.adapter.dump("secondFactors").filter((row) => row.userId === person.userId);

describe("TST-0184: an admin removes a user's second factor", () => {
  it("needs the admin's recent verification and keeps it, ends every session of the user and records the admin as actor", async () => {
    const { world, mail } = await factorWorld();
    const { A, C } = world.people as Record<string, Person>;
    await withFactor(world, C);
    await withEmail(world, C);
    const second = await addSession(world.adapter, C.userId);

    const before = records(world);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(C.userId) }), 403, "reverification_required");
    expect(records(world)).toBe(before);
    expect(factorsOf(world, C)).toHaveLength(1);

    await reverified(world, A);
    const stamp = world.adapter.dump("sessions").find((row) => row.sessionId === A.sessionId)?.lastVerifiedAt;
    const response = await world.send(PATH, { method: "POST", as: A, body: body(C.userId) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ done: true });
    expect(factorsOf(world, C)).toEqual([]);
    for (const sessionId of [C.sessionId, second]) expect((await world.storage.checkSession(sessionId)).outcome, sessionId).not.toBe("live");
    expect(world.adapter.dump("sessions").find((row) => row.sessionId === A.sessionId)?.lastVerifiedAt).toBe(stamp);
    expect(eventsAbout(world, C.userId).slice(-2)).toEqual([
      { type: "session_revoked", reason: "credential_removed", actorUserId: A.userId },
      { type: "second_factor_removed", actorUserId: A.userId },
    ]);

    // The notice: queued for C's email account with no code, sent by the job in the administrator's wording.
    const [notice] = world.adapter.dump("emailChallenges").filter((row) => row.userId === C.userId);
    expect([notice?.purpose, notice?.emailLower, notice?.codeHash, notice?.linkHash]).toEqual(["second_factor_removed_by_admin", ADDRESS, undefined, undefined]);
    await world.sendEmailChallenge(notice?._id as string, { storage: world.storage });
    expect(mail.messages).toHaveLength(1);
    const [sent] = mail.messages;
    expect([sent?.to, sent?.subject, sent?.url]).toEqual([ADDRESS, "Two-step sign-in was turned off for your app.example.com account", "https://app.example.com/sign-in"]);
    expect(sent?.text).toContain("by an administrator. You were signed out on every device.");
    expect("code" in (sent ?? {})).toBe(false);

    // Nothing is left to remove: 404, nothing written.
    const after = records(world);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(C.userId) }), 404, "not_found");
    expect(records(world)).toBe(after);
  });

  it("answers a target with no second factor 404 and changes nothing", async () => {
    const { world } = await factorWorld();
    const { A, B } = world.people as Record<string, Person>;
    await reverified(world, A);
    const before = records(world);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(B.userId) }), 404, "not_found");
    expect(records(world)).toBe(before);
  });

  it("is the handler's 404 for a caller who is not an admin, and refuses the caller and another admin with 400", async () => {
    const { world } = await factorWorld();
    const { A, B, C, D } = world.people as Record<string, Person>;
    for (const person of [A, C, D]) await withFactor(world, person);
    await reverified(world, A);
    await reverified(world, B);
    await expectRefusal(await world.send(PATH, { method: "POST", as: B, body: body(C.userId) }), 404, "not_found");
    for (const target of [A, D]) {
      const before = records(world);
      await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(target.userId) }), 400, "invalid_request");
      expect(records(world)).toBe(before);
    }
    expect(world.adapter.dump("secondFactors")).toHaveLength(3);
  });

  it("removes with no notice for a user with no email account or an app with no email.sender", async () => {
    for (const [sender, email] of [
      [true, false],
      [false, true],
    ] as const) {
      const { world } = await factorWorld({ sender });
      const { A, C } = world.people as Record<string, Person>;
      await withFactor(world, C);
      if (email) await withEmail(world, C);
      await reverified(world, A);
      expect((await world.send(PATH, { method: "POST", as: A, body: body(C.userId) })).status).toBe(200);
      expect(factorsOf(world, C)).toEqual([]);
      expect(world.adapter.dump("emailChallenges")).toEqual([]);
    }
  });

  it("is a path the table does not list while secondFactor.enabled is off", async () => {
    const { world } = await factorWorld({ enabled: false });
    const { A, C } = world.people as Record<string, Person>;
    await withFactor(world, C);
    await reverified(world, A);
    await expectRefusal(await world.send(PATH, { method: "POST", as: A, body: body(C.userId) }), 404, "not_found");
    expect(factorsOf(world, C)).toHaveLength(1);
  });

  it("shows the user's second factor on GET /admin/user, with enabledAt only while there is an authenticator", async () => {
    const { world } = await factorWorld();
    const { A, B, C } = world.people as Record<string, Person>;
    await withFactor(world, C);
    const read = async (person: Person) =>
      ((await (await world.send(`/admin/user?userId=${encodeURIComponent(person.userId)}`, { as: A })).json()) as { secondFactor: unknown }).secondFactor;
    const confirmedAt = factorsOf(world, C)[0]?.confirmedAt;
    expect(await read(C)).toEqual({ authenticator: true, backupCodesRemaining: 1, enabledAt: confirmedAt });
    expect(await read(B)).toEqual({ authenticator: false, backupCodesRemaining: 0 });
  });
});

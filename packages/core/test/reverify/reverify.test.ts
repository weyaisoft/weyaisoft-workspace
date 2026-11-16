// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0065 REQ-0081 TST-0045
// TST-0045, the callback's operation: reverify stamps lastVerifiedAt and lastActiveAt on the existing session only
// when the session is live and the provider account is already linked to its user, records reverified in the same
// operation and changes nothing else; every mismatch is the same refusal with nothing written. Also: nothing else in
// the built flows sets lastVerifiedAt.

import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newSessionId } from "../../src/crypto/index.js";
import { reverify } from "../../src/storage/flows/reverify.js";
import type { ProviderAccount, SessionDoc, Transaction } from "../../src/storage/index.js";
import {
  SECOND,
  type World,
  cookieHeader,
  countingTransaction,
  createWorld,
  events,
  presentRefresh,
  presentSignOut,
  refreshBrowser,
  sessionRow,
  signIn,
  snapshot,
} from "../session/support.js";
import { account, linkAccount, reads, reverifyStorage, signInLinked, writes } from "./support.js";

const LINKED = "4242";

async function linkedWorld(): Promise<{ world: World; sessionId: string; userId: string }> {
  const world = await createWorld({ grace: 30 });
  const browser = await signInLinked(world, LINKED);
  return { world, sessionId: browser.sessionId, userId: browser.userId };
}

describe("reverify: the linked account", () => {
  it("stamps lastVerifiedAt and lastActiveAt, records one reverified event with ids only and changes nothing else", async () => {
    const { world, sessionId, userId } = await linkedWorld();
    world.adapter.clock.advance(90 * SECOND);
    const before = sessionRow(world, sessionId);
    const sessionsBefore = world.adapter.dump("sessions").length;
    const eventsBefore = events(world).length;
    const storage = reverifyStorage(world);

    const outcome = await storage.reverify(sessionId, account(LINKED));

    expect(outcome).toStrictEqual({ outcome: "reverified" });
    const now = world.adapter.clock.now();
    const after = sessionRow(world, sessionId);
    // The reverified event names the session, so the row's eventsUntil is raised to that event's expiresAt.
    const [recorded] = events(world).slice(eventsBefore);
    expect(after).toStrictEqual({ ...before, lastVerifiedAt: now, lastActiveAt: now, eventsUntil: recorded?.expiresAt });
    const changed = Object.keys(after).filter((key) => JSON.stringify(after[key as keyof SessionDoc]) !== JSON.stringify(before[key as keyof SessionDoc]));
    expect(changed.sort()).toEqual(["eventsUntil", "lastActiveAt", "lastVerifiedAt"]);

    const added = events(world).slice(eventsBefore);
    expect(added).toHaveLength(1);
    const [event] = added;
    expect(event).toMatchObject({ type: "reverified", userId, sessionId, at: now });
    expect(Object.keys(event ?? {}).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "sessionId", "type", "userId"]);

    expect(world.adapter.dump("sessions")).toHaveLength(sessionsBefore);
    expect(world.adapter.dump("rateLimits")).toEqual([]);
    const dataWrites = writes(storage.log[0]!).filter((call) => call.endsWith(" sessions") || call.endsWith(" authEvents"));
    expect(dataWrites).toEqual(["patch sessions", "insert authEvents"]);
    expect(reads(storage.log[0]!).slice(0, 3)).toEqual(["query sessions by_sessionId", "get users", "query accounts by_provider_providerUserId"]);
  });

  it("returns no token-shaped value and issues nothing", async () => {
    const { world, sessionId } = await linkedWorld();
    const outcome = await reverifyStorage(world).reverify(sessionId, account(LINKED));
    expect(JSON.stringify(outcome)).toBe('{"outcome":"reverified"}');
    const row = sessionRow(world, sessionId);
    expect(row.currentGeneration).toBe(0);
    expect(row.currentNonceHashes).toHaveLength(1);
    expect(row.previousNonceHash).toBeUndefined();
    expect(row.revokedAt).toBeUndefined();
  });

  it("keeps the session id and the session's refresh token working after the stamp", async () => {
    const world = await createWorld({ grace: 30 });
    const browser = await signInLinked(world, LINKED);
    await reverifyStorage(world).reverify(browser.sessionId, account(LINKED));
    const result = await refreshBrowser(world, browser, { sign: false });
    expect(result.outcome).toBe("rotated");
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBeDefined();
  });
});

describe("reverify: every mismatch is the same refusal with nothing written", () => {
  type Setup = (world: World, ids: { sessionId: string; userId: string }) => Promise<{ sessionId: string; account: ProviderAccount }>;

  const cases: [string, Setup][] = [
    ["another GitHub account, a different pair linked to no one", async (_world, ids) => ({ sessionId: ids.sessionId, account: account("5151") })],
    [
      "the same providerUserId under another provider, linked to no one",
      async (_world, ids) => ({ sessionId: ids.sessionId, account: account(LINKED, "gitlab") }),
    ],
    [
      "the same providerUserId under another provider, linked to another user",
      async (world, ids) => {
        const other = await signIn(world);
        await linkAccount(world, other.userId, account(LINKED, "gitlab"));
        return { sessionId: ids.sessionId, account: account(LINKED, "gitlab") };
      },
    ],
    [
      "an account linked to another user",
      async (world, ids) => {
        const other = await signIn(world);
        await linkAccount(world, other.userId, account("7777"));
        return { sessionId: ids.sessionId, account: account("7777") };
      },
    ],
    ["an unknown account", async (_world, ids) => ({ sessionId: ids.sessionId, account: account("no-such-account") })],
    [
      "a revoked session",
      async (world, ids) => {
        const row = sessionRow(world, ids.sessionId);
        await world.adapter.transact((tx) => tx.patch("sessions", row._id, { revokedAt: tx.now(), revokeReason: "admin" }));
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "an expired session, at its expiry",
      async (world, ids) => {
        world.adapter.clock.set(sessionRow(world, ids.sessionId).expiresAt);
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "an expired session, one millisecond after its expiry",
      async (world, ids) => {
        world.adapter.clock.set(sessionRow(world, ids.sessionId).expiresAt + 1);
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "a session whose user row is missing, with the account row still naming that user",
      async (world, ids) => {
        await world.adapter.transact((tx) => tx.delete("users", ids.userId));
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "a banned user",
      async (world, ids) => {
        await world.adapter.transact((tx) => tx.patch("users", ids.userId, { bannedAt: tx.now() }));
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "a deleted user",
      async (world, ids) => {
        await world.adapter.transact((tx) => tx.patch("users", ids.userId, { deletedAt: tx.now() }));
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    [
      "a user whose sessions were all revoked",
      async (world, ids) => {
        world.adapter.clock.advance(SECOND);
        await world.adapter.transact((tx) => tx.patch("users", ids.userId, { revokedAllAt: tx.now() }));
        return { sessionId: ids.sessionId, account: account(LINKED) };
      },
    ],
    ["a missing session", async () => ({ sessionId: newSessionId(), account: account(LINKED) })],
  ];

  const outcomes: string[] = [];

  for (const [name, setup] of cases) {
    it(`refuses ${name}`, async () => {
      const { world, sessionId, userId } = await linkedWorld();
      world.adapter.clock.advance(5 * SECOND);
      const call = await setup(world, { sessionId, userId });
      const before = snapshot(world);
      const storage = reverifyStorage(world);

      const outcome = await storage.reverify(call.sessionId, call.account);

      expect(outcome).toStrictEqual({ outcome: "refused" });
      outcomes.push(JSON.stringify(outcome));
      expect(writes(storage.log[0]!)).toEqual([]);
      expect(snapshot(world)).toBe(before);
      const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionId);
      expect(row?.lastVerifiedAt).toBeUndefined();
      expect(events(world).some((event) => event.type === "reverified")).toBe(false);
    });
  }

  it("gives the same outcome for every one of them, so the outcome never says which check failed", () => {
    expect(outcomes).toHaveLength(cases.length);
    expect(new Set(outcomes)).toEqual(new Set(['{"outcome":"refused"}']));
  });

  it("stamps a session one millisecond before its expiry", async () => {
    const { world, sessionId } = await linkedWorld();
    world.adapter.clock.set(sessionRow(world, sessionId).expiresAt - 1);
    expect(await reverifyStorage(world).reverify(sessionId, account(LINKED))).toStrictEqual({ outcome: "reverified" });
    expect(sessionRow(world, sessionId).lastVerifiedAt).toBe(world.adapter.clock.now());
  });

  it("keeps the session on a refused callback: it stays live and its token still refreshes", async () => {
    const world = await createWorld({ grace: 30 });
    const browser = await signInLinked(world, LINKED);
    expect(await reverifyStorage(world).reverify(browser.sessionId, account("5151"))).toEqual({ outcome: "refused" });
    expect(sessionRow(world, browser.sessionId).revokedAt).toBeUndefined();
    expect((await refreshBrowser(world, browser, { sign: false })).outcome).toBe("rotated");
  });
});

describe("reverify: atomicity", () => {
  it("leaves neither the stamp nor the event when the operation throws after the change", async () => {
    const { world, sessionId } = await linkedWorld();
    const before = snapshot(world);
    const boom = new Error("test: the operation fails after reverify");
    await expect(
      world.adapter.transact(async (tx) => {
        const outcome = await reverify(tx, sessionId, account(LINKED));
        expect(outcome).toEqual({ outcome: "reverified" });
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(snapshot(world)).toBe(before);
    expect(sessionRow(world, sessionId).lastVerifiedAt).toBeUndefined();
    expect(events(world).some((event) => event.type === "reverified")).toBe(false);
  });

  it("leaves neither the stamp nor the event when the event write fails partway", async () => {
    const { world, sessionId } = await linkedWorld();
    const before = snapshot(world);
    const calls: string[] = [];
    await expect(
      world.adapter.transact(async (tx) => {
        const failing = { ...countingTransaction(tx, calls), schedule: () => Promise.reject(new Error("test: scheduling fails")) } as Transaction;
        return reverify(failing, sessionId, account(LINKED));
      }),
    ).rejects.toThrow("test: scheduling fails");
    expect(calls).toContain("patch sessions");
    expect(calls).toContain("insert authEvents");
    expect(snapshot(world)).toBe(before);
  });
});

describe("reverify: arguments", () => {
  it("refuses wrong arguments with a TypeError naming the field and not the value, before any read", async () => {
    const { world, sessionId } = await linkedWorld();
    const cases: [unknown, unknown, string][] = [
      ["", account(LINKED), "sessionId"],
      [42_424_242, account(LINKED), "sessionId"],
      [sessionId, null, "account"],
      [sessionId, "github:4242", "account"],
      [sessionId, { provider: "", providerUserId: LINKED }, "account.provider"],
      [sessionId, { providerUserId: LINKED }, "account.provider"],
      [sessionId, { provider: "github", providerUserId: "" }, "account.providerUserId"],
      [sessionId, { provider: "github", providerUserId: 42_424_242 }, "account.providerUserId"],
    ];
    const before = snapshot(world);
    for (const [id, given, name] of cases) {
      const calls: string[] = [];
      const error = await world.adapter
        .transact((tx) => (reverify as (tx: Transaction, a: unknown, b: unknown) => Promise<unknown>)(countingTransaction(tx, calls), id, given))
        .then(
          () => null,
          (thrown: unknown) => thrown,
        );
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain(name);
      expect((error as Error).message).not.toContain("42424242");
      expect((error as Error).message).not.toContain("github:4242");
      expect(calls).toEqual([]);
    }
    expect(snapshot(world)).toBe(before);
  });
});

describe("reverify: the account's fields", () => {
  it("reads provider and providerUserId once each and queries the values it read", async () => {
    const { world, sessionId } = await linkedWorld();
    const readCounts = { provider: 0, providerUserId: 0 };
    // The first read gives the linked pair; any later read gives a pair linked to no one.
    const shifty = {
      get provider(): string {
        readCounts.provider += 1;
        return readCounts.provider === 1 ? "github" : "gitlab";
      },
      get providerUserId(): string {
        readCounts.providerUserId += 1;
        return readCounts.providerUserId === 1 ? LINKED : "9999";
      },
    };
    const calls: string[] = [];
    const outcome = await world.adapter.transact((tx) => reverify(countingTransaction(tx, calls), sessionId, shifty));
    expect(readCounts).toEqual({ provider: 1, providerUserId: 1 });
    expect(outcome).toStrictEqual({ outcome: "reverified" });
    expect(calls).toContain("query accounts by_provider_providerUserId");
    expect(sessionRow(world, sessionId).lastVerifiedAt).toBe(world.adapter.clock.now());
  });
});

describe("lastVerifiedAt: only reverify sets it", () => {
  it("is unset on a session fresh from createSession and stays unset across a rotation, a grace use and another session's sign-out", async () => {
    const world = await createWorld({ grace: 30 });
    const browser = await signInLinked(world, LINKED);
    const other = await signIn(world, { userId: browser.userId });
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBeUndefined();

    const previous = browser.refresh;
    world.adapter.clock.advance(SECOND);
    expect((await refreshBrowser(world, browser, { sign: false })).outcome).toBe("rotated");
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBeUndefined();

    world.adapter.clock.advance(SECOND);
    const grace = await presentRefresh(world, cookieHeader(world, browser.uat, [previous]), { sign: false });
    expect(grace.outcome).toBe("grace");
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBeUndefined();

    expect((await presentSignOut(world, cookieHeader(world, other.uat, [other.refresh]))).outcome).toBe("signed_out");
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBeUndefined();
    expect(sessionRow(world, other.sessionId).lastVerifiedAt).toBeUndefined();

    world.adapter.clock.advance(SECOND);
    expect(await reverifyStorage(world).reverify(browser.sessionId, account(LINKED))).toEqual({ outcome: "reverified" });
    expect(sessionRow(world, browser.sessionId).lastVerifiedAt).toBe(world.adapter.clock.now());
  });

  // Review 11 section F point 2 changes ARC-0037's rule: reverify.ts is still the only flow that sets lastVerifiedAt to
  // a time; link.ts reads it (a link must still be inside the reverification window) and clears it after a completed
  // link, so one reverification covers one link. The behaviour behind this is proved by test/oauth/linking.test.ts ("a
  // completed link clears lastVerifiedAt, so a second link without a fresh reverification is refused") and by the
  // storage contract case "linkAccount links an account ... and clears lastVerifiedAt" on both adapters. passkey.ts reads it
  // the same way: adding a passkey must be inside the window and clears it, and the user's own removal must be inside
  // it (ARC-0077); reverifyWithPasskey, which stamps it, is in reverify.ts. email.ts (startAddEmail) and password.ts
  // (changePassword) check it and clear it in the operation that starts the change, so one reverification covers one
  // change (review 15 section 5, "a reverification is used up when a change starts"); reverifyWithPassword and
  // reverifyWithCode stamp it in reverify.ts. second-factor.ts checks it and clears it when an authenticator's set-up or
  // a regeneration starts, and checks it for the person's own removal (ARC-0115); session.ts reads it into the claim
  // inputs, so a rotation's token carries it as vat (ARC-0121). username.ts checks it for a change or removal of a held
  // name and clears it in the same write (review 18 section 14 C3). None of them sets it to a value.
  it("is named in the code of the reverify, link, passkey, email, password, second-factor, session and username flow files only, and set to a value by reverify's alone (review 11 section F)", () => {
    const folder = new URL("../../src/storage/flows/", import.meta.url);
    const code = (file: string): string =>
      readFileSync(new URL(file, folder), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
    const files = readdirSync(folder).filter((file) => file.endsWith(".ts"));
    expect(files.filter((file) => code(file).includes("lastVerifiedAt"))).toEqual(["email.ts", "link.ts", "passkey.ts", "password.ts", "reverify.ts", "second-factor.ts", "session.ts", "username.ts"]);
    // A write of a value: a property `lastVerifiedAt: <anything but undefined>`, the shorthand `{ lastVerifiedAt }`, or an
    // assignment to `.lastVerifiedAt`. Clearing it (`lastVerifiedAt: undefined`) and reading it are not writes of a value.
    const setsValue = /\blastVerifiedAt\s*:(?!\s*undefined\b)|[{,]\s*lastVerifiedAt\s*[,}]|\.lastVerifiedAt\s*=(?!=)/;
    expect(files.filter((file) => setsValue.test(code(file)))).toEqual(["reverify.ts"]);
  });
});

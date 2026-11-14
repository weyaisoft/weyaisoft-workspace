// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0118 TST-0115
// TST-0115, the storage part: the webhook slot on the in-memory adapter. Each operation runs as one adapter operation
// through a transaction that carries a recording slot, as an adapter that sends webhooks sets it, while the adapter's
// own hooks record the app's calls. Every operation that writes a user's row or that user's accounts, other than
// creation and deletion, calls the slot exactly once with the user row as it is after the write; every other operation
// calls it never. Ban and unban call the slot while onUserUpdated records nothing. A throwing slot leaves nothing of
// the operation behind.

import { describe, expect, it } from "vitest";
import {
  TABLE_NAMES,
  flows,
  type Hooks,
  type IndexRange,
  type OperationContext,
  type ScheduledJob,
  type SignInProfile,
  type TableName,
  type Transaction,
  type UserDoc,
} from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, type MemoryAdapter } from "../../src/testing/index.js";

type Slot = NonNullable<OperationContext["webhookSlot"]>;
type SlotEvent = Parameters<Slot>[0];

/** The transaction with the slot set, every other member the adapter's own. */
function withSlot(tx: Transaction, slot: Slot): Transaction {
  return {
    settings: tx.settings,
    hooks: tx.hooks,
    webhookSlot: slot,
    now: () => tx.now(),
    get: (table: TableName, id: string) => tx.get(table, id),
    query: (table: TableName, index: string, range?: IndexRange) => (tx.query as (t: TableName, i: string, r?: IndexRange) => Promise<unknown[]>)(table, index, range),
    insert: (table: TableName, fields: object) => (tx.insert as (t: TableName, f: object) => Promise<string>)(table, fields),
    patch: (table: TableName, id: string, fields: object) => (tx.patch as (t: TableName, i: string, f: object) => Promise<void>)(table, id, fields),
    delete: (table: TableName, id: string) => tx.delete(table, id),
    schedule: (delayMs: number, job: ScheduledJob) => tx.schedule(delayMs, job),
    jobPending: (jobId: string) => tx.jobPending(jobId),
  } as unknown as Transaction;
}

interface World {
  readonly adapter: MemoryAdapter;
  /** The app's hook calls, by hook name. */
  readonly hookCalls: string[];
  readonly userId: string;
  readonly sessionId: string;
}

const GITHUB: SignInProfile = {
  provider: "github",
  providerUserId: "1001",
  login: "ada",
  displayName: "Ada",
  avatarUrl: null,
  email: "ada@example.com",
  emailVerified: true,
};
const GOOGLE: SignInProfile = { provider: "google", providerUserId: "g-1", login: "ada.g", displayName: "Ada G", avatarUrl: null, email: "ada@gmail.example" };

let counter = 0;

/** The passkey each world's setup added, for the removal cases. */
const passkeyIds = new WeakMap<object, string>();

function recordingHooks(calls: string[]): Hooks {
  return {
    onUserCreated: () => void calls.push("onUserCreated"),
    onUserUpdated: () => void calls.push("onUserUpdated"),
    onUserDeleted: () => void calls.push("onUserDeleted"),
    onSignIn: () => void calls.push("onSignIn"),
  };
}

function signIn(tx: Transaction, profile: SignInProfile = GITHUB, sessionId = `slot-session-${(counter += 1)}`) {
  return flows.completeSignIn(tx, profile, `subject-${profile.provider}-${profile.providerUserId}`, "Test Browser/1.0", null, sessionId, `hash-${sessionId}`);
}

/** A user signed in through GITHUB with one live session, made with no slot set; the hook calls start empty. */
async function createWorld(): Promise<World> {
  const hookCalls: string[] = [];
  const adapter = createMemoryAdapter({ clock: createMemoryClock(), hooks: recordingHooks(hookCalls) });
  const sessionId = `slot-session-${(counter += 1)}`;
  const outcome = await adapter.transact((tx) => signIn(tx, GITHUB, sessionId));
  if (outcome.outcome !== "signed_in") throw new Error("test: the first sign-in did not complete");
  hookCalls.length = 0;
  return { adapter, hookCalls, userId: outcome.userId, sessionId };
}

/** Runs `flow` as one adapter operation with a recording slot set; returns its result and the slot's events. */
async function withRecordingSlot<R>(adapter: MemoryAdapter, flow: (tx: Transaction) => Promise<R>): Promise<{ result: R; events: SlotEvent[] }> {
  const events: SlotEvent[] = [];
  const result = await adapter.transact((tx) => flow(withSlot(tx, (event) => void events.push(event))));
  return { result, events };
}

function userRow(adapter: MemoryAdapter, userId: string): UserDoc {
  const row = adapter.dump("users").find((user) => user._id === userId);
  if (row === undefined) throw new Error("test: no user row has that id");
  return row;
}

/** Every committed row of every table and the pending jobs, to compare before and after. */
function snapshot(adapter: MemoryAdapter): string {
  return JSON.stringify({ tables: TABLE_NAMES.map((table) => adapter.dump(table)), jobs: adapter.jobs.list() });
}

/** Reverifies the world's session now, so a link may follow. */
async function reverified(world: World): Promise<void> {
  const outcome = await world.adapter.transact((tx) => flows.reverify(tx, world.sessionId, GITHUB));
  if (outcome.outcome !== "reverified") throw new Error("test: reverify did not complete");
}

/** Links GOOGLE to the world's user, with no slot set. */
async function linked(world: World): Promise<void> {
  await reverified(world);
  const outcome = await world.adapter.transact((tx) => flows.linkAccount(tx, world.sessionId, GOOGLE, 600));
  if (outcome.outcome !== "linked") throw new Error("test: link did not complete");
}

/** A registration as the register route hands it over; the hash is 43 base64url characters, as SHA-256 gives. */
function registration(n: number) {
  return {
    credentialId: `credential-${n}`,
    credentialIdHash: String(n).padStart(43, "c"),
    publicKey: "pQECAyYgASFYIA",
    algorithm: -7,
    signCount: 0,
    transports: ["internal"],
    backupEligible: true,
    backedUp: true,
    name: "Passkey on Windows",
  };
}

/** Adds a passkey for the world's user, with no slot set, and returns its id. */
async function passkeyAdded(world: World): Promise<string> {
  await reverified(world);
  const outcome = await world.adapter.transact((tx) => flows.addPasskey(tx, world.sessionId, registration((counter += 1)), 600));
  if (outcome.outcome !== "added") throw new Error("test: addPasskey did not complete");
  return outcome.id;
}

/** The operations that fire the slot once: a setup with no slot, then the operation, and the app hooks it calls. */
const FIRES: readonly {
  readonly name: string;
  readonly setup?: (world: World) => Promise<void>;
  readonly run: (tx: Transaction, world: World) => Promise<unknown>;
  readonly outcome: unknown;
  readonly hooks: readonly string[];
}[] = [
  {
    name: "completeSignIn that changes the stored name",
    run: (tx) => signIn(tx, { ...GITHUB, displayName: "Ada Byron" }),
    outcome: expect.objectContaining({ outcome: "signed_in" }),
    hooks: ["onUserUpdated", "onSignIn"],
  },
  {
    name: "completeSignIn that changes the stored picture",
    run: (tx) => signIn(tx, { ...GITHUB, avatarUrl: "https://example.com/ada.png" }),
    outcome: expect.objectContaining({ outcome: "signed_in" }),
    hooks: ["onUserUpdated", "onSignIn"],
  },
  {
    name: "completeSignIn that changes the stored email",
    run: (tx) => signIn(tx, { ...GITHUB, email: "ada@new.example" }),
    outcome: expect.objectContaining({ outcome: "signed_in" }),
    hooks: ["onUserUpdated", "onSignIn"],
  },
  {
    name: "completeSignIn that changes only the account's login",
    run: (tx) => signIn(tx, { ...GITHUB, login: "ada-renamed" }),
    outcome: expect.objectContaining({ outcome: "signed_in" }),
    hooks: ["onUserUpdated", "onSignIn"],
  },
  { name: "setPublicMetadata", run: (tx, w) => flows.setPublicMetadata(tx, w.userId, { plan: "team" }), outcome: { outcome: "updated" }, hooks: ["onUserUpdated"] },
  { name: "setPrivateMetadata", run: (tx, w) => flows.setPrivateMetadata(tx, w.userId, { note: "n" }), outcome: { outcome: "updated" }, hooks: ["onUserUpdated"] },
  { name: "banUser", run: (tx, w) => flows.banUser(tx, w.userId), outcome: { outcome: "banned" }, hooks: [] },
  {
    name: "unbanUser",
    setup: async (w) => void (await w.adapter.banUser(w.userId)),
    run: (tx, w) => flows.unbanUser(tx, w.userId),
    outcome: { outcome: "unbanned" },
    hooks: [],
  },
  { name: "revokeAllSessions", run: (tx, w) => flows.revokeAllSessions(tx, w.userId), outcome: { outcome: "revoked" }, hooks: [] },
  { name: "linkAccount", setup: reverified, run: (tx, w) => flows.linkAccount(tx, w.sessionId, GOOGLE, 600), outcome: { outcome: "linked" }, hooks: [] },
  { name: "unlinkAccount", setup: linked, run: (tx, w) => flows.unlinkAccount(tx, w.userId, GOOGLE, w.sessionId), outcome: { outcome: "unlinked" }, hooks: [] },
  {
    name: "addPasskey",
    setup: reverified,
    run: (tx, w) => flows.addPasskey(tx, w.sessionId, registration((counter += 1)), 600),
    outcome: { outcome: "added", id: expect.any(String) },
    hooks: [],
  },
  {
    name: "removePasskey by the user",
    setup: async (w) => {
      passkeyIds.set(w, await passkeyAdded(w));
      await reverified(w);
    },
    run: (tx, w) => flows.removePasskey(tx, { sessionId: w.sessionId, maxAgeSeconds: 600 }, passkeyIds.get(w) ?? ""),
    outcome: { outcome: "removed" },
    hooks: [],
  },
  {
    name: "removePasskey by an admin",
    setup: async (w) => void passkeyIds.set(w, await passkeyAdded(w)),
    run: (tx, w) => flows.removePasskey(tx, { userId: w.userId, actorUserId: "users:admin" }, passkeyIds.get(w) ?? ""),
    outcome: { outcome: "removed" },
    hooks: [],
  },
];

describe("the webhook slot fires exactly once", () => {
  it.each(FIRES)("$name: once, with the user row as it is after the write, inside the operation", async (operation) => {
    const world = await createWorld();
    await operation.setup?.(world);
    world.hookCalls.length = 0;
    const seen: (UserDoc | null)[] = [];
    const events: SlotEvent[] = [];
    const result = await world.adapter.transact((tx) =>
      operation.run(
        withSlot(tx, async (event) => {
          events.push(event);
          // Inside the operation: the transaction still reads, and sees the operation's own writes.
          seen.push(await tx.get("users", event.user._id));
        }),
        world,
      ),
    );
    expect(result).toEqual(operation.outcome);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "user.updated", user: userRow(world.adapter, world.userId) });
    expect(seen).toEqual([userRow(world.adapter, world.userId)]);
    expect(world.hookCalls).toEqual(operation.hooks);
  });

  it("ban and unban each call the slot once while a recording onUserUpdated records nothing", async () => {
    const world = await createWorld();
    const ban = await withRecordingSlot(world.adapter, (tx) => flows.banUser(tx, world.userId));
    const unban = await withRecordingSlot(world.adapter, (tx) => flows.unbanUser(tx, world.userId));
    expect([ban.events.length, unban.events.length]).toEqual([1, 1]);
    expect(ban.events[0]?.user.bannedAt).toBe(world.adapter.clock.now());
    expect(unban.events[0]?.user.bannedAt).toBeUndefined();
    expect(world.hookCalls).toEqual([]);
  });

  it.each(FIRES)("$name with a throwing slot leaves nothing of the operation behind", async (operation) => {
    const world = await createWorld();
    await operation.setup?.(world);
    const before = snapshot(world.adapter);
    const boom = new Error("test: the slot fails");
    await expect(
      world.adapter.transact((tx) =>
        operation.run(
          withSlot(tx, () => {
            throw boom;
          }),
          world,
        ),
      ),
    ).rejects.toBe(boom);
    expect(snapshot(world.adapter)).toBe(before);
  });
});

describe("the webhook slot does not fire", () => {
  it("for the sign-in that creates the user, which calls onUserCreated once, nor for a sign-in that changes nothing", async () => {
    const hookCalls: string[] = [];
    const adapter = createMemoryAdapter({ clock: createMemoryClock(), hooks: recordingHooks(hookCalls) });
    const created = await withRecordingSlot(adapter, (tx) => signIn(tx));
    expect(created.result.outcome).toBe("signed_in");
    expect(created.events).toEqual([]);
    expect(hookCalls).toEqual(["onUserCreated", "onSignIn"]);
    const again = await withRecordingSlot(adapter, (tx) => signIn(tx));
    expect(again.result.outcome).toBe("signed_in");
    expect(again.events).toEqual([]);
  });

  it("for a sign-in that only fills in an account's lowercase forms, which no receiver's copy holds", async () => {
    const adapter = createMemoryAdapter({ clock: createMemoryClock() });
    // An account written before the lowercase forms existed: the sign-in writes them and changes nothing else.
    await adapter.transact(async (tx) => {
      const now = tx.now();
      const userId = await tx.insert("users", { displayName: GITHUB.displayName, avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {}, email: "ada@example.com" });
      await tx.insert("accounts", { userId, provider: "github", providerUserId: GITHUB.providerUserId, login: GITHUB.login, linkedAt: now, email: "ada@example.com", emailVerified: true });
    });
    const { result, events } = await withRecordingSlot(adapter, (tx) => signIn(tx));
    expect(result.outcome).toBe("signed_in");
    expect(adapter.dump("accounts")[0]?.loginLower).toBe("ada");
    expect(events).toEqual([]);
  });

  it("for deleteUserStart, which calls onUserDeleted once, nor for the cleanup batches after it", async () => {
    const world = await createWorld();
    const started = await withRecordingSlot(world.adapter, (tx) => flows.deleteUserStart(tx, world.userId));
    expect(started.result).toEqual({ outcome: "started" });
    expect(started.events).toEqual([]);
    expect(world.hookCalls).toEqual(["onUserDeleted"]);
    const again = await withRecordingSlot(world.adapter, (tx) => flows.deleteUserStart(tx, world.userId));
    expect(again.result).toEqual({ outcome: "already_deleted" });
    expect(world.hookCalls).toEqual(["onUserDeleted"]);
    const batch = await withRecordingSlot(world.adapter, (tx) => flows.cleanupBatch(tx, world.userId));
    expect(batch.result).toEqual({ outcome: "done", deleted: expect.any(Number) });
    expect(userRow(world.adapter, world.userId).displayName).toBe("");
    expect([again.events, batch.events]).toEqual([[], []]);
  });

  it("for an operation that answers without writing the user or their accounts", async () => {
    const world = await createWorld();
    await world.adapter.banUser(world.userId);
    const unchanged: ((tx: Transaction) => Promise<unknown>)[] = [
      (tx) => flows.banUser(tx, world.userId),
      (tx) => flows.unbanUser(tx, "users:none"),
      (tx) => flows.setPublicMetadata(tx, "users:none", {}),
      (tx) => flows.revokeAllSessions(tx, "users:none"),
      (tx) => flows.unlinkAccount(tx, world.userId, GITHUB, world.sessionId),
      (tx) => flows.linkAccount(tx, world.sessionId, GOOGLE, 600),
    ];
    for (const run of unchanged) expect((await withRecordingSlot(world.adapter, run)).events).toEqual([]);
    await world.adapter.unbanUser(world.userId);
    expect((await withRecordingSlot(world.adapter, (tx) => flows.unbanUser(tx, world.userId))).events).toEqual([]);
  });

  it("for a passkey sign-in, a passkey reverification, a rename and the passkey reads, which write no user row", async () => {
    const world = await createWorld();
    const id = await passkeyAdded(world);
    const added = registration(counter);
    const assertion = { credentialIdHash: added.credentialIdHash, signCount: 0, backupEligible: true, backedUp: true, userHandle: world.userId };
    const operations: [string, (tx: Transaction) => Promise<unknown>][] = [
      ["passkeySignIn", (tx) => flows.passkeySignIn(tx, assertion, "Test Browser/1.0", null, "slot-passkey-session", "hash-passkey")],
      ["reverifyWithPasskey", (tx) => flows.reverifyWithPasskey(tx, world.sessionId, assertion)],
      ["renamePasskey", (tx) => flows.renamePasskey(tx, world.userId, id, "Work laptop")],
      ["listPasskeys", (tx) => flows.listPasskeys(tx, world.userId)],
      ["getPasskeyByCredentialHash", (tx) => flows.getPasskeyByCredentialHash(tx, added.credentialIdHash)],
    ];
    world.hookCalls.length = 0;
    const results: Record<string, unknown> = {};
    for (const [name, run] of operations) {
      const { result, events } = await withRecordingSlot(world.adapter, run);
      results[name] = (result as { outcome?: unknown } | null)?.outcome;
      expect([name, events]).toEqual([name, []]);
    }
    expect(results).toMatchObject({ passkeySignIn: "signed_in", reverifyWithPasskey: "reverified", renamePasskey: "renamed" });
    expect(world.hookCalls).toEqual(["onSignIn"]);
  });

  it("for session, refresh, reverification, hub, rate-limit, event, sweep and read operations", async () => {
    const world = await createWorld();
    const sessionId = world.sessionId;
    const candidates = [{ generation: 0, nonceHash: `hash-${sessionId}` }];
    const code = "A".repeat(43);
    const grant = { codeHash: code, clientId: "app", redirectUri: "https://app.example.com/cb", codeChallenge: "B".repeat(43), nonce: "n-1" };
    const operations: [string, (tx: Transaction) => Promise<unknown>][] = [
      ["reverifyStart", (tx) => flows.reverifyStart(tx, sessionId, candidates)],
      ["reverify", (tx) => flows.reverify(tx, sessionId, GITHUB)],
      ["issueAuthCode", (tx) => flows.issueAuthCode(tx, sessionId, candidates, grant)],
      ["redeemAuthCode", (tx) => flows.redeemAuthCode(tx, code)],
      ["exchangeRefresh", (tx) => flows.exchangeRefresh(tx, sessionId, candidates, "hash-next")],
      ["checkSession", (tx) => flows.checkSession(tx, sessionId)],
      ["listSessions", (tx) => flows.listSessions(tx, sessionId)],
      ["getSelf", (tx) => flows.getSelf(tx, sessionId)],
      ["getUser", (tx) => flows.getUser(tx, world.userId)],
      ["listUsers", (tx) => flows.listUsers(tx, null, 10)],
      ["adminListUsers", (tx) => flows.adminListUsers(tx, { search: null, banned: false, cursor: null })],
      ["adminGetUser", (tx) => flows.adminGetUser(tx, world.userId)],
      ["adminListSessions", (tx) => flows.adminListSessions(tx, world.userId)],
      ["adminListEvents", (tx) => flows.adminListEvents(tx, { userId: null, cursor: null })],
      ["hitRateLimit", (tx) => flows.hitRateLimit(tx, "sign_in_account:x", 5, 60)],
      ["recordEvent", (tx) => flows.recordEvent(tx, { type: "redirect_fallback" })],
      ["signOut", (tx) => flows.signOut(tx, sessionId, [{ generation: 1, nonceHash: "hash-next" }])],
      ["revokeSession", (tx) => flows.revokeSession(tx, sessionId, "admin")],
      ["sweepSessions", (tx) => flows.sweepSessions(tx)],
      ["sweepRateLimits", (tx) => flows.sweepRateLimits(tx)],
      ["sweepAuthEvents", (tx) => flows.sweepAuthEvents(tx)],
      ["sweepAuthCodes", (tx) => flows.sweepAuthCodes(tx)],
    ];
    const results: Record<string, unknown> = {};
    for (const [name, run] of operations) {
      const { result, events } = await withRecordingSlot(world.adapter, run);
      results[name] = (result as { outcome?: unknown } | null)?.outcome;
      expect([name, events]).toEqual([name, []]);
    }
    // The writing operations above did their work, so their silence is not a refusal's.
    expect(results).toMatchObject({ reverifyStart: "accepted", reverify: "reverified", issueAuthCode: "issued", redeemAuthCode: "redeemed", exchangeRefresh: "rotated", signOut: "signed_out", hitRateLimit: "allowed", recordEvent: "recorded" });
    expect(world.hookCalls).toEqual([]);
  });
});

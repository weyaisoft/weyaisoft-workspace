// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0023 REQ-0044 REQ-0065 REQ-0068 TST-0027
// TST-0027: the four self-service routes act only on the caller and return allow-listed data. On the in-memory
// adapter and its clock, with real access tokens signed by the test keys.

import { describe, expect, it } from "vitest";

import { handleDeleteAccount, handleMe, handleRevokeSession, handleSessions } from "../../src/selfservice/index.js";
import {
  ADDRESS_A,
  ADDRESS_B,
  PRIVATE_MARKER,
  ROUTES,
  SECOND,
  USER,
  call,
  capture,
  createWorld,
  flatten,
  recordsSnapshot,
  request,
  revokeBody,
  sessionRow,
  setLastVerifiedAt,
  signIn,
  signToken,
  snapshot,
  type Route,
  type Signed,
  type World,
} from "./support.js";

const NO_STORE = "private, no-store";
const HANDLERS = { me: handleMe, sessions: handleSessions, revoke: handleRevokeSession, delete: handleDeleteAccount } as const;

async function errorOf(response: Response): Promise<{ status: number; error: unknown; retryAfter: string | null }> {
  const captured = await capture(response);
  return { status: captured.status, error: (JSON.parse(captured.body) as { error?: unknown }).error, retryAfter: response.headers.get("Retry-After") };
}

/** Calls a route as `who`; revoke targets `target` (the caller's own session by default), delete runs with a recent stamp only if set. */
function callAs(world: World, route: Route, who: Signed, target: string = who.sessionId): Promise<Response> {
  return call(world, route, { token: who.accessToken, ...(route === "revoke" ? { body: revokeBody(target) } : {}) });
}

/** Every route answers 401 session_ended for this caller, and nothing but buckets changes. */
async function expectAllRefused(world: World, who: Signed, target?: string): Promise<void> {
  for (const route of ROUTES) {
    const before = recordsSnapshot(world);
    const response = await callAs(world, route, who, target);
    const captured = await capture(response);
    expect(captured.status, route).toBe(401);
    expect(JSON.parse(captured.body), route).toEqual({ error: "session_ended" });
    expect(response.headers.get("WWW-Authenticate"), route).toBe('Bearer realm="evo-auth"');
    expect(captured.setCookies, route).toEqual([]);
    expect(recordsSnapshot(world), route).toBe(before);
  }
}

describe("GET /me", () => {
  it("returns exactly the allow-listed user, accounts and session fields", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const response = await call(world, "me", { token: a.accessToken });
    const captured = await capture(response);
    expect(captured.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(captured.setCookies).toEqual([]);
    const user = world.adapter.dump("users").find((row) => row._id === a.userId);
    const account = world.adapter.dump("accounts").find((row) => row.userId === a.userId);
    const session = sessionRow(world, a.sessionId);
    expect(JSON.parse(captured.body)).toEqual({
      user: {
        id: a.userId,
        displayName: USER.displayName,
        avatarUrl: USER.avatarUrl,
        publicMetadata: USER.publicMetadata,
        createdAt: user?.createdAt,
        username: null,
      },
      accounts: [{ provider: "github", providerUserId: account?.providerUserId, login: account?.login, linkedAt: account?.linkedAt }],
      session: { id: a.sessionId, expiresAt: session.expiresAt },
      // Present with secondFactor.enabled off too, with no enabledAt while there is no authenticator (ARC-0122).
      secondFactor: { authenticator: false, backupCodesRemaining: 0 },
    });
  });

  it("builds its own allow-list: a getSelf that returns privateMetadata and extra fields on the user, account and session gives only the listed fields", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const extra = `extra-field-${PRIVATE_MARKER}`;
    const overReturning = {
      ...world.storage,
      getSelf: async (sessionId: string) => {
        const self = await world.storage.getSelf(sessionId);
        if (self.outcome !== "found") return self;
        return {
          ...self,
          user: { ...self.user, privateMetadata: { [PRIVATE_MARKER]: PRIVATE_MARKER }, internalNote: extra },
          accounts: self.accounts.map((account) => ({ ...account, email: extra, emailLower: extra, provider: account.provider })),
          session: { ...self.session, userAgent: extra, currentNonceHashes: [extra] },
          // A second factor handed back with its sealed secret: only the view's fields leave.
          secondFactor: { ...self.secondFactor, secretSealed: extra },
        };
      },
    };
    const response = await call(world, "me", { token: a.accessToken }, world.ctx({ storage: overReturning }));
    const captured = await capture(response);
    expect(captured.status).toBe(200);
    const user = world.adapter.dump("users").find((row) => row._id === a.userId);
    const account = world.adapter.dump("accounts").find((row) => row.userId === a.userId);
    expect(JSON.parse(captured.body)).toEqual({
      user: { id: a.userId, displayName: USER.displayName, avatarUrl: USER.avatarUrl, publicMetadata: USER.publicMetadata, createdAt: user?.createdAt, username: null },
      accounts: [{ provider: "github", providerUserId: account?.providerUserId, login: account?.login, linkedAt: account?.linkedAt }],
      session: { id: a.sessionId, expiresAt: sessionRow(world, a.sessionId).expiresAt },
      secondFactor: { authenticator: false, backupCodesRemaining: 0 },
    });
    const text = flatten(captured);
    expect(text).not.toContain(PRIVATE_MARKER);
    expect(text).not.toContain("privateMetadata");
    expect(text).not.toContain("internalNote");
    expect(text).not.toContain("emailLower");
    expect(text).not.toContain(extra);
    expect(text).not.toContain("currentNonceHashes");
  });

  it("never holds privateMetadata: the planted marker appears in no response of any route", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const second = await signIn(world, { userId: a.userId });
    const responses: string[] = [];
    responses.push(flatten(await capture(await call(world, "me", { token: a.accessToken }))));
    responses.push(flatten(await capture(await call(world, "sessions", { token: a.accessToken }))));
    responses.push(flatten(await capture(await callAs(world, "revoke", a, second.sessionId))));
    responses.push(flatten(await capture(await call(world, "delete", { token: a.accessToken }))));
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    responses.push(flatten(await capture(await call(world, "delete", { token: a.accessToken }))));
    expect(responses).toHaveLength(5);
    for (const text of responses) {
      expect(text).not.toContain(PRIVATE_MARKER);
      expect(text).not.toContain("privateMetadata");
    }
    expect(world.logged.flat().join(" ")).not.toContain(PRIVATE_MARKER);
  });
});

describe("GET /sessions", () => {
  it("lists only the caller's live sessions with the current flag", async () => {
    const world = await createWorld();
    const a = await signIn(world, { userAgent: "Browser A1" });
    world.adapter.clock.advance(SECOND);
    const a2 = await signIn(world, { userId: a.userId, userAgent: "Browser A2" });
    world.adapter.clock.advance(SECOND);
    const ended = await signIn(world, { userId: a.userId, userAgent: "Browser A3" });
    await world.adapter.revokeSession(ended.sessionId, "admin");
    const b = await signIn(world, { userAgent: "Browser B" });

    const response = await call(world, "sessions", { token: a.accessToken });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
    const body = (await response.json()) as { sessions: Record<string, unknown>[]; truncated: boolean };
    const row1 = sessionRow(world, a.sessionId);
    const row2 = sessionRow(world, a2.sessionId);
    expect(body).toEqual({
      sessions: [
        { id: a2.sessionId, createdAt: row2.createdAt, lastActiveAt: row2.lastActiveAt, expiresAt: row2.expiresAt, userAgent: "Browser A2", current: false },
        { id: a.sessionId, createdAt: row1.createdAt, lastActiveAt: row1.lastActiveAt, expiresAt: row1.expiresAt, userAgent: "Browser A1", current: true },
      ],
      truncated: false,
    });
    expect(JSON.stringify(body)).not.toContain(b.sessionId);
    expect(JSON.stringify(body)).not.toContain(ended.sessionId);
  });

  it("cuts userAgent to 256 characters on the way out, whatever is stored, without splitting a surrogate pair", async () => {
    const world = await createWorld();
    const long = "L".repeat(300);
    const straddling = `${"S".repeat(255)}\u{1F600}tail`;
    const a = await signIn(world, { userAgent: long });
    const b = await signIn(world, { userId: a.userId, userAgent: straddling });
    const c = await signIn(world, { userId: a.userId, userAgent: "U".repeat(256) });
    const body = (await (await call(world, "sessions", { token: a.accessToken })).json()) as { sessions: { id: string; userAgent: string }[] };
    const byId = new Map(body.sessions.map((session) => [session.id, session.userAgent]));
    expect(byId.get(a.sessionId)).toBe("L".repeat(256));
    expect(byId.get(b.sessionId)).toBe("S".repeat(255));
    expect(byId.get(c.sessionId)).toBe("U".repeat(256));
    expect(sessionRow(world, a.sessionId).userAgent).toBe(long);
  });

  it("sets truncated when the caller has more than 100 live sessions and lists the 100 newest", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    for (let i = 0; i < 100; i += 1) {
      world.adapter.clock.advance(1);
      await signIn(world, { userId: a.userId });
    }
    const body = (await (await call(world, "sessions", { token: a.accessToken })).json()) as { sessions: { id: string; current: boolean }[]; truncated: boolean };
    expect(body.truncated).toBe(true);
    expect(body.sessions).toHaveLength(100);
    // The caller's own session is the oldest of 101, so it is the one left out.
    expect(body.sessions.some((session) => session.current)).toBe(false);
  });
});

describe("refusals before and at the storage check", () => {
  it("a request with no Bearer token, a malformed header or a token that does not verify is one 401, with no storage call and no bucket", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    // Past its exp plus the clock skew while its session stays live.
    world.adapter.clock.advance((world.config.accessToken.lifetimeSeconds + world.config.clockSkewSeconds + 1) * SECOND);
    const expired = a.accessToken;
    const parts = a.accessToken.split(".");
    const tamperedPayload = `${parts[0]}.${parts[1]?.slice(0, -2)}AA.${parts[2]}`;
    const variants: { authorization?: string }[] = [
      {},
      { authorization: `Basic ${a.accessToken}` },
      { authorization: "Bearer" },
      { authorization: `Bearer ${a.accessToken} extra` },
      { authorization: `Bearer ${a.accessToken}, Bearer ${a.accessToken}` },
      { authorization: "Bearer not-a-token" },
      { authorization: `Bearer ${tamperedPayload}` },
      { authorization: `Bearer ${expired}` },
    ];
    const before = snapshot(world);
    for (const route of ROUTES) {
      const reference = await capture(await call(world, route, {}));
      expect(reference.status).toBe(401);
      expect(JSON.parse(reference.body)).toEqual({ error: "unauthenticated" });
      expect(reference.headers).toContainEqual(["www-authenticate", 'Bearer realm="evo-auth"']);
      expect(reference.headers).toContainEqual(["cache-control", NO_STORE]);
      for (const variant of variants) {
        const req = request(route, { ...variant, ...(route === "revoke" ? { body: revokeBody(a.sessionId) } : {}) });
        expect(await capture(await HANDLERS[route](req, world.ctx()))).toEqual(reference);
        if (route === "revoke") expect(req.bodyUsed).toBe(false);
      }
    }
    expect(world.calls).toEqual([]);
    expect(snapshot(world)).toBe(before);
  });

  it("accepts the Bearer scheme in any case", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const response = await call(world, "me", { authorization: `bearer ${a.accessToken}` });
    expect(response.status).toBe(200);
  });

  it("refuses a token whose sub is not the session's user on all four routes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const b = await signIn(world);
    const mismatched: Signed = { ...a, userId: b.userId, accessToken: await signToken(world, b.userId, a.sessionId) };
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    await expectAllRefused(world, mismatched);
    expect(sessionRow(world, a.sessionId).revokedAt).toBeUndefined();
    expect(world.adapter.dump("users").every((user) => user.deletedAt === undefined)).toBe(true);
  });

  it("refuses an unexpired token of a revoked session on all four routes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const keep = await signIn(world, { userId: a.userId });
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    await world.adapter.revokeSession(a.sessionId, "admin");
    await expectAllRefused(world, a, keep.sessionId);
    expect(sessionRow(world, keep.sessionId).revokedAt).toBeUndefined();
  });

  it("refuses an unexpired token of a banned user on all four routes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    await world.adapter.banUser(a.userId);
    await expectAllRefused(world, a);
  });

  it("refuses an unexpired token of a deleted user on all four routes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    await world.adapter.deleteUserStart(a.userId);
    await expectAllRefused(world, a);
  });

  it("refuses an unexpired token after revoke-all on all four routes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now());
    world.adapter.clock.advance(1);
    await world.adapter.revokeAllSessions(a.userId);
    await expectAllRefused(world, a);
  });

  it("a storage failure is 503 unavailable, logged by event name and code only", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const failing = { ...world.storage, checkSession: async () => Promise.reject(new Error("storage down")) };
    const response = await call(world, "me", { token: a.accessToken }, world.ctx({ storage: failing }));
    expect(await errorOf(response)).toEqual({ status: 503, error: "unavailable", retryAfter: null });
    expect(world.logged).toEqual([["self_service.failed", "unavailable"]]);
  });

  it("a wrong context member is a TypeError naming it", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const req = request("me", { token: a.accessToken });
    await expect(handleMe(req, world.ctx({ config: { ...world.config } }))).rejects.toThrow(/ctx\.config/);
    await expect(handleMe(req, world.ctx({ addressHash: "" }))).rejects.toThrow(/ctx\.addressHash/);
    await expect(handleMe(req, world.ctx({ storage: { ...world.storage, getSelf: undefined } as never }))).rejects.toThrow(/ctx\.storage\.getSelf/);
    await expect(handleMe({} as Request, world.ctx())).rejects.toThrow(/request/);
    expect(world.calls).toEqual([]);
  });

  it("logs only event names and reason codes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await call(world, "me", {});
    await call(world, "revoke", { token: a.accessToken, body: "{" });
    await call(world, "revoke", { token: a.accessToken, body: revokeBody("A".repeat(22)) });
    expect(world.logged).toEqual([
      ["self_service.refused", "unauthenticated"],
      ["self_service.refused", "invalid_request"],
      ["self_service.refused", "not_found"],
    ]);
  });
});

/** Moves a session's expiry to one millisecond in the past. */
async function expireSession(world: Awaited<ReturnType<typeof createWorld>>, sessionId: string): Promise<void> {
  await world.adapter.transact(async (tx) => {
    const [row] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
    if (row !== undefined) await tx.patch("sessions", row._id, { expiresAt: tx.now() - 1 });
  });
}

/**
 * A storage stand-in that lists each operation called and, inside the second checkSession call (the revoke route's
 * read of its target, after the caller check), revokes `sessionId` as an admin would before reading it.
 */
function endedInTargetRead(world: World, sessionId: string): { storage: World["storage"]; calls: string[] } {
  const calls: string[] = [];
  const storage = Object.fromEntries(
    Object.entries(world.storage).map(([name, operation]) => [
      name,
      async (...args: unknown[]) => {
        calls.push(name);
        if (name === "checkSession" && calls.filter((called) => called === "checkSession").length === 2) {
          await world.adapter.revokeSession(sessionId, "admin");
        }
        return (operation as (...rest: unknown[]) => Promise<unknown>)(...args);
      },
    ]),
  ) as World["storage"];
  return { storage, calls };
}

describe("POST /sessions/revoke", () => {
  it("another user's session id, live or ended, and a missing id give byte-identical not_found and revoke nothing", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const b = await signIn(world);
    const bEnded = await signIn(world, { userId: b.userId });
    await world.adapter.revokeSession(bEnded.sessionId, "admin");
    const bExpired = await signIn(world, { userId: b.userId });
    await expireSession(world, bExpired.sessionId);
    const missing = "M".repeat(22);
    const before = recordsSnapshot(world);
    const answers = [];
    for (const target of [b.sessionId, missing, bEnded.sessionId, bExpired.sessionId]) {
      answers.push(await capture(await callAs(world, "revoke", a, target)));
    }
    expect(answers[0]?.status).toBe(404);
    expect(JSON.parse(answers[0]?.body ?? "")).toEqual({ error: "not_found" });
    expect(answers[0]?.headers).toContainEqual(["cache-control", NO_STORE]);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(recordsSnapshot(world)).toBe(before);
    expect(sessionRow(world, b.sessionId).revokedAt).toBeUndefined();
    expect((await call(world, "me", { token: b.accessToken })).status).toBe(200);
  });

  it("one of the caller's own sessions that has already ended gets the real revocation's 200 and nothing is written", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const live = await signIn(world, { userId: a.userId });
    const revoked = await signIn(world, { userId: a.userId });
    await world.adapter.revokeSession(revoked.sessionId, "admin");
    const expired = await signIn(world, { userId: a.userId });
    await expireSession(world, expired.sessionId);
    const before = recordsSnapshot(world);
    const ended = [];
    for (const target of [revoked.sessionId, expired.sessionId]) ended.push(await capture(await callAs(world, "revoke", a, target)));
    expect(recordsSnapshot(world)).toBe(before);
    expect(sessionRow(world, revoked.sessionId).revokeReason).toBe("admin");
    expect(sessionRow(world, expired.sessionId).revokedAt).toBeUndefined();

    // The same answer, byte for byte, as revoking one of the caller's live sessions now.
    const real = await capture(await callAs(world, "revoke", a, live.sessionId));
    expect(real.status).toBe(200);
    expect(JSON.parse(real.body)).toEqual({ revoked: true });
    expect(real.setCookies).toEqual([]);
    for (const answer of ended) expect(answer).toEqual(real);
    expect(sessionRow(world, live.sessionId).revokeReason).toBe("self");
  });

  it("makes the same storage calls, in the same order, and the same answer for every target that is not the caller's own", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const ownLive = await signIn(world, { userId: a.userId });
    const ownEnded = await signIn(world, { userId: a.userId });
    await world.adapter.revokeSession(ownEnded.sessionId, "admin");
    const b = await signIn(world);
    const bEnded = await signIn(world, { userId: b.userId });
    await world.adapter.revokeSession(bEnded.sessionId, "admin");
    const missing = "M".repeat(22);

    // A storage stand-in that records each call, its operation and its arguments, and passes it on.
    const log: [string, unknown[]][] = [];
    const recording = Object.fromEntries(
      Object.entries(world.storage).map(([name, operation]) => [
        name,
        (...args: unknown[]) => {
          log.push([name, args]);
          return (operation as (...rest: unknown[]) => Promise<unknown>)(...args);
        },
      ]),
    ) as typeof world.storage;
    async function revokeAs(target: string) {
      const from = log.length;
      const before = recordsSnapshot(world);
      const captured = await capture(await call(world, "revoke", { token: a.accessToken, body: revokeBody(target) }, world.ctx({ storage: recording })));
      // The target's own id is the one argument that differs between targets; the rest of the call list must not.
      const calls = log.slice(from).map(([name, args]) => [name, args.map((arg) => (arg === target ? "<target>" : arg))]);
      return { captured, calls, unchanged: recordsSnapshot(world) === before };
    }

    const notMine = [await revokeAs(missing), await revokeAs(b.sessionId), await revokeAs(bEnded.sessionId)];
    for (const answer of notMine) {
      expect(answer.calls).toEqual(notMine[0]?.calls);
      expect(answer.captured).toEqual(notMine[0]?.captured);
      expect(answer.unchanged).toBe(true);
      expect(flatten(answer.captured)).not.toContain(b.userId);
    }
    expect(notMine[0]?.captured.status).toBe(404);
    expect(notMine[0]?.calls.map(([name]) => name)).toEqual(["checkSession", "hitRateLimit", "checkSession"]);
    expect(notMine[0]?.calls[2]).toEqual(["checkSession", ["<target>"]]);
    expect(sessionRow(world, b.sessionId).revokedAt).toBeUndefined();

    // The caller's own ended session: that same single read of the target, and the real revocation's answer.
    const ended = await revokeAs(ownEnded.sessionId);
    expect(ended.calls).toEqual(notMine[0]?.calls);
    expect(ended.unchanged).toBe(true);
    // The caller's own live session is the only target that reaches revokeSession.
    const live = await revokeAs(ownLive.sessionId);
    expect(live.calls.map(([name]) => name)).toEqual(["checkSession", "hitRateLimit", "checkSession", "revokeSession"]);
    expect(live.calls[3]).toEqual(["revokeSession", ["<target>", "self"]]);
    expect(live.captured.status).toBe(200);
    expect(ended.captured).toEqual(live.captured);
    expect(log.filter(([name]) => name === "revokeSession")).toHaveLength(1);
  });

  it("the caller's current session ending between the check and the revocation gets the signed-out cookies, as a real revocation", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    // An admin revokes the session just after the route found it live, so the route's revokeSession finds it ended.
    const racing = {
      ...world.storage,
      revokeSession: async (sessionId: string, reason: "self") => {
        await world.adapter.revokeSession(sessionId, "admin");
        return world.storage.revokeSession(sessionId, reason);
      },
    };
    const captured = await capture(await call(world, "revoke", { token: a.accessToken, body: revokeBody(a.sessionId) }, world.ctx({ storage: racing })));
    expect(captured.status).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ revoked: true });
    expect(captured.setCookies).toEqual([...world.jar.signedOut()]);
    expect(sessionRow(world, a.sessionId).revokeReason).toBe("admin");
  });

  it("the caller's current session ending inside the target read gets the signed-out cookies and no revokeSession", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    // Another tab signs out (here an admin revokes) after the route's caller check and before its read of the target.
    const { storage, calls } = endedInTargetRead(world, a.sessionId);
    const captured = await capture(await call(world, "revoke", { token: a.accessToken, body: revokeBody(a.sessionId) }, world.ctx({ storage })));
    expect(captured.status).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ revoked: true });
    expect(captured.setCookies).toEqual([...world.jar.signedOut()]);
    expect(calls).toEqual(["checkSession", "hitRateLimit", "checkSession"]);
    expect(sessionRow(world, a.sessionId).revokeReason).toBe("admin");
  });

  it("another of the caller's sessions ending inside the target read gets 200 and no cookie, the current session being live", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, { userId: a.userId });
    const { storage, calls } = endedInTargetRead(world, other.sessionId);
    const captured = await capture(await call(world, "revoke", { token: a.accessToken, body: revokeBody(other.sessionId) }, world.ctx({ storage })));
    expect(captured.status).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ revoked: true });
    expect(captured.setCookies).toEqual([]);
    expect(calls).toEqual(["checkSession", "hitRateLimit", "checkSession"]);
    expect(sessionRow(world, other.sessionId).revokeReason).toBe("admin");
    expect((await call(world, "me", { token: a.accessToken })).status).toBe(200);
  });

  it("revoking another of the caller's sessions revokes it as self and returns no cookie", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, { userId: a.userId });
    const response = await callAs(world, "revoke", a, other.sessionId);
    const captured = await capture(response);
    expect(captured.status).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ revoked: true });
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(captured.setCookies).toEqual([]);
    expect(sessionRow(world, other.sessionId).revokeReason).toBe("self");
    expect(world.adapter.dump("authEvents")).toContainEqual(
      expect.objectContaining({ type: "session_revoked", sessionId: other.sessionId, userId: a.userId, reason: "self" }),
    );
    expect((await call(world, "me", { token: a.accessToken })).status).toBe(200);
    expect((await call(world, "me", { token: other.accessToken })).status).toBe(401);
  });

  it("revoking the current session returns the signed-out cookies and ends the token", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const response = await callAs(world, "revoke", a, a.sessionId);
    const captured = await capture(response);
    expect(captured.status).toBe(200);
    expect(JSON.parse(captured.body)).toEqual({ revoked: true });
    expect(captured.setCookies).toEqual([...world.jar.signedOut()]);
    const [session, refresh, uat] = captured.setCookies;
    expect(session).toMatch(/^__Host-evo_session=; Max-Age=0; Path=\/;/);
    expect(refresh).toMatch(/^__Secure-evo_refresh=; Max-Age=0; Path=\/auth;/);
    expect(refresh).not.toMatch(/Domain/i);
    expect(uat).toMatch(/^__Host-evo_uat=0; Max-Age=\d+; Path=\/;/);
    expect(sessionRow(world, a.sessionId).revokeReason).toBe("self");
    expect((await call(world, "me", { token: a.accessToken })).status).toBe(401);
  });

  it("refuses an oversized, malformed or wrongly typed body as invalid_request with no storage call beyond the caller's check", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, { userId: a.userId });
    const third = await signIn(world, { userId: a.userId });
    const valid = revokeBody(other.sessionId);
    const escapedFirst = `\\u${other.sessionId.charCodeAt(0).toString(16).padStart(4, "0")}${other.sessionId.slice(1)}`;
    const bodies: BodyInit[] = [
      // A repeated key: two of the caller's own live sessions, a valid one then a bad one, and the reverse.
      `{"sessionId":"${other.sessionId}","sessionId":"${third.sessionId}"}`,
      `{"sessionId":"${other.sessionId}","sessionId":"not-a-session-id"}`,
      `{"sessionId":"not-a-session-id","sessionId":"${other.sessionId}"}`,
      // An escape sequence in the key or in the value.
      `{"\\u0073essionId":"${other.sessionId}"}`,
      `{"sessionId":"${escapedFirst}"}`,
      `${valid}${" ".repeat(4097 - valid.length)}`,
      "",
      "{",
      "[]",
      "null",
      '"text"',
      "42",
      JSON.stringify({ sessionId: other.sessionId, extra: true }),
      JSON.stringify({ session: other.sessionId }),
      JSON.stringify({ sessionId: 12345 }),
      JSON.stringify({ sessionId: other.sessionId.slice(1) }),
      JSON.stringify({ sessionId: `${other.sessionId}A` }),
      JSON.stringify({ sessionId: `${other.sessionId.slice(1)}=` }),
      JSON.stringify({ sessionId: [other.sessionId] }),
      new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]),
      `{"sessionId":"${other.sessionId}","__proto__":{}}`,
    ];
    const before = snapshot(world);
    let reference: Awaited<ReturnType<typeof capture>> | undefined;
    for (const body of bodies) {
      world.calls.length = 0;
      const captured = await capture(await call(world, "revoke", { token: a.accessToken, body }));
      reference ??= captured;
      expect(captured.status).toBe(400);
      expect(JSON.parse(captured.body)).toEqual({ error: "invalid_request" });
      expect(captured).toEqual(reference);
      expect(world.calls).toEqual(["checkSession"]);
    }
    const noBody = await capture(await call(world, "revoke", { token: a.accessToken }));
    expect(noBody).toEqual(reference);
    expect(snapshot(world)).toBe(before);
    expect(sessionRow(world, other.sessionId).revokedAt).toBeUndefined();
    expect(sessionRow(world, third.sessionId).revokedAt).toBeUndefined();
  });

  it("accepts ordinary JSON whitespace around and between the tokens of a valid body", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, { userId: a.userId });
    const response = await call(world, "revoke", { token: a.accessToken, body: `\r\n {\t"sessionId" :\n "${other.sessionId}"  }\n` });
    expect(response.status).toBe(200);
    expect(sessionRow(world, other.sessionId).revokeReason).toBe("self");
  });

  it("accepts a body of exactly 4,096 bytes", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const other = await signIn(world, { userId: a.userId });
    const valid = revokeBody(other.sessionId);
    const response = await call(world, "revoke", { token: a.accessToken, body: `${valid}${" ".repeat(4096 - valid.length)}` });
    expect(response.status).toBe(200);
    expect(sessionRow(world, other.sessionId).revokeReason).toBe("self");
  });
});

describe("POST /account/delete", () => {
  async function deleteWithStamp(offsetMs: number | undefined, config?: { reverification: { maxAgeSeconds: number } }) {
    const world = await createWorld(config === undefined ? {} : { config });
    const signed = await signIn(world);
    world.adapter.clock.advance(3600 * SECOND);
    const a: Signed = { ...signed, accessToken: await signToken(world, signed.userId, signed.sessionId) };
    if (offsetMs !== undefined) await setLastVerifiedAt(world, a.sessionId, world.adapter.clock.now() + offsetMs);
    const before = snapshot(world);
    const response = await call(world, "delete", { token: a.accessToken });
    return { world, a, before, response, captured: await capture(response) };
  }

  async function expectRefusedUnchanged(run: Awaited<ReturnType<typeof deleteWithStamp>>): Promise<void> {
    expect(run.captured.status).toBe(403);
    expect(JSON.parse(run.captured.body)).toEqual({ error: "reverification_required" });
    expect(run.captured.setCookies).toEqual([]);
    expect(run.captured.headers).toContainEqual(["cache-control", NO_STORE]);
    expect(snapshot(run.world)).toBe(run.before);
  }

  async function expectDeleted(run: Awaited<ReturnType<typeof deleteWithStamp>>): Promise<void> {
    expect(run.captured.status).toBe(200);
    expect(JSON.parse(run.captured.body)).toEqual({ deleted: true });
    expect(run.captured.setCookies).toEqual([...run.world.jar.signedOut()]);
    expect(run.world.adapter.dump("users").find((user) => user._id === run.a.userId)?.deletedAt).toBe(run.world.adapter.clock.now());
  }

  it("refuses with the stamp unset, as for a session fresh from sign-in, and changes nothing", async () => {
    await expectRefusedUnchanged(await deleteWithStamp(undefined));
  });

  it("refuses a stamp one millisecond older than reverification.maxAgeSeconds and changes nothing", async () => {
    await expectRefusedUnchanged(await deleteWithStamp(-600 * SECOND - 1));
  });

  it("accepts a stamp exactly reverification.maxAgeSeconds old", async () => {
    await expectDeleted(await deleteWithStamp(-600 * SECOND));
  });

  it("reads reverification.maxAgeSeconds in seconds as configured", async () => {
    await expectDeleted(await deleteWithStamp(-60 * SECOND, { reverification: { maxAgeSeconds: 60 } }));
    await expectRefusedUnchanged(await deleteWithStamp(-60 * SECOND - 1, { reverification: { maxAgeSeconds: 60 } }));
  });

  it("accepts a stamp ahead of the clock by no more than clockSkewSeconds", async () => {
    await expectDeleted(await deleteWithStamp(5 * SECOND));
  });

  it("refuses a stamp further ahead than clockSkewSeconds and changes nothing", async () => {
    await expectRefusedUnchanged(await deleteWithStamp(5 * SECOND + 1));
  });

  it("a recent delete starts the clean-up, returns the signed-out cookies and ends every session", async () => {
    const run = await deleteWithStamp(-30 * SECOND);
    await expectDeleted(run);
    const { world, a } = run;
    expect(world.adapter.jobs.list().map((job) => job.job)).toContainEqual({ operation: "cleanupBatch", userId: a.userId });
    const events = world.adapter.dump("authEvents");
    expect(events).toContainEqual(expect.objectContaining({ type: "user_deleted", userId: a.userId }));
    expect(events).toContainEqual(expect.objectContaining({ type: "session_revoked", userId: a.userId, reason: "delete" }));
    expect((await call(world, "me", { token: a.accessToken })).status).toBe(401);
    // Run the jobs that are due. The limiter's sweep reschedules itself 600 s ahead while bucket rows remain, so the
    // loop stops at the first job not yet due, and is bounded in case a job keeps rescheduling at once.
    for (let run = 0; run < 20; run += 1) {
      const next = world.adapter.jobs.list()[0];
      if (next === undefined || next.runAt > world.adapter.clock.now()) break;
      await world.adapter.jobs.runNext();
    }
    expect(world.adapter.jobs.list().some((pending) => pending.job.operation === "cleanupBatch")).toBe(false);
    expect(world.adapter.dump("sessions").filter((row) => row.userId === a.userId)).toEqual([]);
    expect(world.adapter.dump("accounts").filter((row) => row.userId === a.userId)).toEqual([]);
    expect(world.adapter.dump("users").find((user) => user._id === a.userId)?.privateMetadata).toEqual({});
  });
});

describe("buckets", () => {
  it("GET /me and GET /sessions with a Bearer token count self_read per client address", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    await call(world, "me", { token: a.accessToken });
    await call(world, "sessions", { token: a.accessToken });
    await call(world, "me", { token: a.accessToken }, world.ctx({ addressHash: ADDRESS_B }));
    const rows = new Map(world.adapter.dump("rateLimits").map((row) => [row.key, row.count]));
    expect(rows).toEqual(new Map([[`self_read:${ADDRESS_A}`, 2], [`self_read:${ADDRESS_B}`, 1]]));
  });

  it("a tripped self_read bucket is 429 rate_limited with Retry-After, before the session is read", async () => {
    const world = await createWorld({ config: { rateLimits: { self_read: { limit: 2, windowSeconds: 600 } } } });
    const a = await signIn(world);
    expect((await call(world, "me", { token: a.accessToken })).status).toBe(200);
    expect((await call(world, "sessions", { token: a.accessToken })).status).toBe(200);
    world.calls.length = 0;
    const response = await call(world, "sessions", { token: a.accessToken });
    expect(await errorOf(response)).toEqual({ status: 429, error: "rate_limited", retryAfter: "600" });
    expect(response.headers.get("Cache-Control")).toBe(NO_STORE);
    expect(world.calls).toEqual(["hitRateLimit"]);
    expect((await call(world, "me", { token: a.accessToken }, world.ctx({ addressHash: ADDRESS_B }))).status).toBe(200);
  });

  it("a request with no Bearer token, or one that does not verify, writes no bucket row", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    for (const route of ["me", "sessions"] as const) {
      await call(world, route, {});
      await call(world, route, { authorization: "Bearer junk" });
      await call(world, route, { token: `${a.accessToken.slice(0, -4)}AAAA` });
    }
    expect(world.adapter.dump("rateLimits")).toEqual([]);
  });

  it("the POSTs count self_service per session, and a tripped bucket is 429 with Retry-After", async () => {
    const world = await createWorld({ config: { rateLimits: { self_service: { limit: 2, windowSeconds: 300 } } } });
    const a = await signIn(world);
    const b = await signIn(world);
    const others = [await signIn(world, { userId: a.userId }), await signIn(world, { userId: a.userId }), await signIn(world, { userId: a.userId })];
    expect((await callAs(world, "revoke", a, others[0]?.sessionId)).status).toBe(200);
    await setLastVerifiedAt(world, b.sessionId, world.adapter.clock.now());
    expect((await callAs(world, "revoke", a, others[1]?.sessionId)).status).toBe(200);
    const before = recordsSnapshot(world);
    const response = await callAs(world, "revoke", a, others[2]?.sessionId);
    expect(await errorOf(response)).toEqual({ status: 429, error: "rate_limited", retryAfter: "300" });
    expect(recordsSnapshot(world)).toBe(before);
    expect(sessionRow(world, others[2]?.sessionId ?? "").revokedAt).toBeUndefined();
    const rows = new Map(world.adapter.dump("rateLimits").map((row) => [row.key, row.count]));
    expect(rows).toEqual(new Map([[`self_service:${a.sessionId}`, 2]]));
    // Another session's bucket is its own.
    expect((await call(world, "delete", { token: b.accessToken })).status).toBe(200);
    expect(new Map(world.adapter.dump("rateLimits").map((row) => [row.key, row.count])).get(`self_service:${b.sessionId}`)).toBe(1);
  });

  it("a forged token, an ended session's token, a bad body or a reverification refusal spends no self_service", async () => {
    const world = await createWorld();
    const a = await signIn(world);
    const ended = await signIn(world, { userId: a.userId });
    await world.adapter.revokeSession(ended.sessionId, "admin");
    const forged = `${a.accessToken.slice(0, -4)}AAAA`;
    await call(world, "revoke", { token: forged, body: revokeBody(a.sessionId) });
    await call(world, "delete", { token: forged });
    await call(world, "revoke", { token: ended.accessToken, body: revokeBody(ended.sessionId) });
    await call(world, "delete", { token: ended.accessToken });
    await call(world, "revoke", { token: a.accessToken, body: "{}" });
    await call(world, "delete", { token: a.accessToken });
    expect(world.adapter.dump("rateLimits")).toEqual([]);
  });
});

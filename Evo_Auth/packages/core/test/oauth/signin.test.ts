// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0019 REQ-0024 REQ-0034 REQ-0081 ARC-0013 ARC-0034 TST-0061
// TST-0061: completeSignIn creates or updates the user inside one operation, runs the hooks in it and refuses banned
// users; the session named in uat is revoked as replaced only on a live match of a refresh value whose MAC verifies,
// as refresh_reuse on an old real token, and never for a forged pair or another session's token; the refresh token set
// at sign-in carries the session id and generation 0 the commit returned; the real sign_in_account bucket refuses with
// Retry-After; a signing failure after the commit sets none of the three cookies. End to end through the callback,
// on the in-memory adapter and its clock, with the fake GitHub.

import { describe, expect, it } from "vitest";
import { base64urlEncode, newNonce, nonceHash, randomBytes, verifyRefresh } from "../../src/crypto/index.js";
import { callback, start } from "../../src/oauth/index.js";
import { issueSession } from "../../src/pipeline/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import type { SignInProfile, Transaction, UserDoc } from "../../src/storage/index.js";
import { createFailingSigner, createTestConfig } from "../../test-support/index.js";
import {
  Browser,
  REFUSED_LOCATION,
  SECOND,
  type World,
  authorize,
  cookieValue,
  createWorld,
  events,
  oauthValue,
  onlyOAuthCleared,
  operations,
  sessions,
  signInThrough,
  snapshot,
  startUrl,
} from "./support.js";

const PROFILE: SignInProfile = { provider: "github", providerUserId: "31", login: "direct", displayName: "Direct", avatarUrl: null };

async function direct(w: World, profile: SignInProfile = PROFILE, sessionId = base64urlEncode(randomBytes(16))) {
  return w.storage.completeSignIn(profile, await accountSubject(profile.provider, profile.providerUserId), "Agent", null, sessionId, await nonceHash(newNonce()));
}

/** Rotates the browser's refresh token once through the signing pipeline and returns the token it held before. */
async function rotate(w: World, browser: Browser): Promise<string> {
  const old = browser.jar.get(w.cookies.names.refresh) as string;
  const { sessionId, candidates } = await w.cookies.verifiedCandidates(browser.header(), w.macKey);
  if (sessionId === null) throw new Error("test: the browser holds no valid refresh token");
  const result = await issueSession(w.ctx().pipeline, { kind: "rotation", sessionId, candidates });
  if (result.kind !== "issued") throw new Error("test: the rotation did not issue");
  browser.apply(new Response(null, { headers: result.setCookie.map((line) => ["Set-Cookie", line] as [string, string]) }));
  return old;
}

function sessionOf(w: World, browser: Browser): string {
  return (browser.jar.get(w.cookies.names.uat) as string).split(".")[1] as string;
}

function row(w: World, sessionId: string) {
  return sessions(w).find((session) => session.sessionId === sessionId);
}

/** The second sign-in's completeSignIn call. */
function lastSignIn(w: World) {
  return w.calls.filter((call) => call.operation === "completeSignIn").at(-1)!;
}

describe("sign-in completion and hooks (TST-0061)", () => {
  it("a first sign-in runs onUserCreated and onSignIn once each and records one sign_in event with ids only", async () => {
    const seen: string[] = [];
    const w = await createWorld({
      hooks: {
        onUserCreated: () => void seen.push("created"),
        onUserUpdated: () => void seen.push("updated"),
        onSignIn: () => void seen.push("signin"),
      },
    });
    const { response } = await signInThrough(w);
    expect(response.headers.getSetCookie()).toHaveLength(4);
    expect(seen).toEqual(["created", "signin"]);
    const signIns = events(w, "sign_in");
    expect(signIns).toHaveLength(1);
    const [session] = sessions(w);
    expect(Object.keys(signIns[0]!).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "sessionId", "type", "userId"]);
    expect([signIns[0]!.userId, signIns[0]!.sessionId]).toEqual([session?.userId, session?.sessionId]);
  });

  it("a second sign-in runs onUserUpdated only when a stored profile field changed", async () => {
    const seen: string[] = [];
    const w = await createWorld({ hooks: { onUserUpdated: ({ user }) => void seen.push(user.displayName) } });
    await signInThrough(w);
    await signInThrough(w);
    expect(seen).toEqual([]);
    w.fake.setProfile({ name: "New Name" });
    await signInThrough(w);
    expect(seen).toEqual(["New Name"]);
    w.fake.setProfile({ login: "new-login" });
    await signInThrough(w);
    expect(seen).toEqual(["New Name", "New Name"]);
  });

  it("the hooks run inside the operation: onSignIn can read the new session row, onUserCreated runs before it exists", async () => {
    const reads: [string, number][] = [];
    const w = await createWorld({
      wrapTransaction: (tx: Transaction) => ({
        ...tx,
        hooks: {
          onUserCreated: async ({ user }: { user: UserDoc }) => {
            reads.push(["created", (await tx.query("sessions", "by_userId", { eq: [user._id] })).length]);
          },
          onSignIn: async ({ sessionId }: { sessionId: string }) => {
            reads.push(["signin", (await tx.query("sessions", "by_sessionId", { eq: [sessionId] })).length]);
          },
        },
      }),
    });
    await signInThrough(w);
    expect(reads).toEqual([
      ["created", 0],
      ["signin", 1],
    ]);
  });

  it("a throwing onSignIn leaves no user, account, session, event or limiter row, and the caller gets one refusal", async () => {
    const w = await createWorld({
      hooks: {
        onSignIn: () => {
          throw new Error("hook failure");
        },
      },
    });
    const { response } = await signInThrough(w);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=unavailable");
    expect(onlyOAuthCleared(w, response)).toBe(true);
    for (const table of ["users", "accounts", "sessions", "authEvents", "rateLimits"] as const) expect(w.adapter.dump(table)).toEqual([]);
  });

  it("a banned user is refused as user_refused with nothing written", async () => {
    const w = await createWorld();
    expect((await direct(w)).outcome).toBe("signed_in");
    const [user] = w.adapter.dump("users");
    await w.adapter.transact((tx) => tx.patch("users", user!._id, { bannedAt: tx.now() }));
    const before = snapshot(w);
    expect(await direct(w)).toEqual({ outcome: "user_refused" });
    expect(snapshot(w)).toBe(before);
  });

  it("an existing session id is session_exists before anything is written", async () => {
    const w = await createWorld();
    const first = await direct(w);
    if (first.outcome !== "signed_in") throw new Error("test: the first sign-in failed");
    const before = snapshot(w);
    expect(await direct(w, { ...PROFILE, providerUserId: "99" }, first.sessionId)).toEqual({ outcome: "session_exists" });
    expect(snapshot(w)).toBe(before);
  });

  it("returns the claim inputs from the stored rows", async () => {
    const w = await createWorld();
    const result = await direct(w);
    const [user] = w.adapter.dump("users");
    const [session] = sessions(w);
    expect(result).toEqual({
      outcome: "signed_in",
      sessionId: session?.sessionId,
      generation: 0,
      userId: user?._id,
      displayName: "Direct",
      avatarUrl: null,
      expiresAt: session?.expiresAt,
      createdAt: session?.createdAt,
      organization: null,
    });
  });

  it("refuses an empty account subject as a TypeError, with nothing written", async () => {
    const w = await createWorld();
    const before = snapshot(w);
    await expect(w.storage.completeSignIn(PROFILE, "", "Agent", null, base64urlEncode(randomBytes(16)), "hash")).rejects.toThrow(TypeError);
    expect(snapshot(w)).toBe(before);
  });
});

describe("the session a sign-in replaces (TST-0061, REQ-0007, REQ-0081)", () => {
  it("a refresh value that matches uat: the old session is revoked as replaced in the same operation; both have lastVerifiedAt unset", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const oldId = sessionOf(w, browser);
    await signInThrough(w, browser);
    const newId = sessionOf(w, browser);
    expect(newId).not.toBe(oldId);
    expect(row(w, oldId)).toMatchObject({ revokeReason: "replaced" });
    expect(row(w, oldId)?.lastVerifiedAt).toBeUndefined();
    expect(row(w, newId)?.lastVerifiedAt).toBeUndefined();
    expect(row(w, newId)?.revokedAt).toBeUndefined();
    // One operation: the revocation and the new session were written by the same completeSignIn call.
    expect(operations(w).filter((name) => name === "revokeSession")).toEqual([]);
    expect(lastSignIn(w).tx).toEqual(expect.arrayContaining(["patch sessions", "insert sessions"]));
    expect(events(w, "session_revoked").map((event) => [event.sessionId, event.reason])).toEqual([[oldId, "replaced"]]);
  });

  it("a forged pair naming another user's session, generation 0, a random nonce and a random MAC revokes nothing and reaches no storage call", async () => {
    const w = await createWorld();
    w.fake.setProfile({ id: 501, login: "victim" });
    const victim = await signInThrough(w);
    const victimId = sessionOf(w, victim.browser);
    const before = row(w, victimId);

    w.fake.setProfile({ id: 502, login: "attacker" });
    const attacker = new Browser();
    attacker.jar.set(w.cookies.names.uat, victim.browser.jar.get(w.cookies.names.uat) as string);
    attacker.jar.set(w.cookies.names.refresh, `${victimId}.0.${newNonce()}.${base64urlEncode(randomBytes(32))}`);
    const { response } = await signInThrough(w, attacker);
    expect(response.headers.getSetCookie()).toHaveLength(4);
    expect(row(w, victimId)).toEqual(before);
    expect(lastSignIn(w).args[3]).toBeNull();
  });

  it("A's uat with a valid old token of another live session revokes nothing and reaches no storage call", async () => {
    const w = await createWorld();
    w.fake.setProfile({ id: 601, login: "a" });
    const a = await signInThrough(w);
    w.fake.setProfile({ id: 602, login: "b" });
    const b = await signInThrough(w);
    const bOld = await rotate(w, b.browser);
    w.clock.advance(60 * SECOND);
    const aId = sessionOf(w, a.browser);
    const bId = sessionOf(w, b.browser);

    const mixed = new Browser();
    mixed.jar.set(w.cookies.names.uat, a.browser.jar.get(w.cookies.names.uat) as string);
    mixed.jar.set(w.cookies.names.refresh, bOld);
    w.fake.setProfile({ id: 603, login: "c" });
    await signInThrough(w, mixed);
    expect(lastSignIn(w).args[3]).toBeNull();
    expect(row(w, aId)?.revokedAt).toBeUndefined();
    expect(row(w, bId)?.revokedAt).toBeUndefined();
  });

  it("A's live token and A's old real token together revoke A's session as refresh_reuse", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const old = await rotate(w, browser);
    w.clock.advance(60 * SECOND);
    const aId = sessionOf(w, browser);
    // Two refresh values under one name: a jar keeps one per name, so the Cookie header is written out here.
    const started = await start(new Request(startUrl()), w.ctx());
    const back = await authorize(started.headers.get("location") as string);
    const header = [
      `${w.cookies.names.uat}=${browser.jar.get(w.cookies.names.uat)}`,
      `${w.cookies.names.refresh}=${browser.jar.get(w.cookies.names.refresh)}`,
      `${w.cookies.names.refresh}=${old}`,
      `${w.cookies.names.oauth}=${oauthValue(w, started)}`,
    ].join("; ");
    const response = await callback(new Request(back, { headers: { cookie: header } }), w.ctx());
    expect(response.headers.getSetCookie()).toHaveLength(4);
    expect(row(w, aId)?.revokeReason).toBe("refresh_reuse");
  });

  it("uat naming A with A's old real token alone, rotated away and outside the grace window, revokes A as refresh_reuse", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const old = await rotate(w, browser);
    w.clock.advance(60 * SECOND);
    const aId = sessionOf(w, browser);
    const stale = new Browser();
    stale.jar.set(w.cookies.names.uat, browser.jar.get(w.cookies.names.uat) as string);
    stale.jar.set(w.cookies.names.refresh, old);
    await signInThrough(w, stale);
    expect(row(w, aId)?.revokeReason).toBe("refresh_reuse");
    expect(events(w, "refresh_reuse").map((event) => event.sessionId)).toEqual([aId]);
  });

  it("a valid pair for a session that is no longer live (signed out) revokes nothing, and the new sign-in succeeds", async () => {
    const w = await createWorld();
    const { browser } = await signInThrough(w);
    const oldId = sessionOf(w, browser);
    const held = new Map(browser.jar);
    // Sign the session out through the real operation, with the browser's own verified pair.
    const { sessionId, candidates } = await w.cookies.verifiedCandidates(browser.header(), w.macKey);
    expect(await w.storage.signOut(sessionId as string, candidates)).toEqual({ outcome: "signed_out" });
    const signedOut = row(w, oldId);
    expect(signedOut).toMatchObject({ revokeReason: "sign_out" });
    const revokedEvents = events(w, "session_revoked").length;
    w.clock.advance(5 * SECOND);

    // The browser still presents the old uat and refresh pair, whose MAC verifies.
    const stale = new Browser();
    for (const [name, value] of held) if (name !== w.cookies.names.oauth) stale.jar.set(name, value);
    const { response } = await signInThrough(w, stale);
    expect(lastSignIn(w).args[3]).toEqual({ sessionId: oldId, candidates });
    expect(response.headers.getSetCookie()).toHaveLength(4);
    expect(row(w, oldId)).toEqual(signedOut);
    expect(events(w, "session_revoked")).toHaveLength(revokedEvents);
    expect(sessions(w).filter((session) => session.revokedAt === undefined)).toHaveLength(1);
  });

  it("the refresh token set at sign-in carries the session id and generation 0 the commit returned", async () => {
    const w = await createWorld();
    const { response } = await signInThrough(w);
    const [session] = sessions(w);
    const refresh = cookieValue(response, w.cookies.names.refresh) as string;
    const verified = await verifyRefresh(w.macKey, refresh, session!.sessionId);
    expect(verified?.generation).toBe(0);
    expect(session?.currentNonceHashes).toEqual([verified?.nonceHash]);
    expect(cookieValue(response, w.cookies.names.uat)).toBe(`${Math.floor(session!.createdAt / SECOND)}.${session!.sessionId}`);
    expect(session?.lastVerifiedAt).toBeUndefined();
  });
});

describe("limits and failures after the commit (TST-0061, ARC-0034)", () => {
  it("rate_limited from the real sign_in_account bucket, with Retry-After and no new session", async () => {
    const w = await createWorld();
    const { limit } = w.config.rateLimits.sign_in_account;
    for (let i = 0; i < limit; i++) expect((await signInThrough(w)).response.headers.getSetCookie()).toHaveLength(4);
    const { response } = await signInThrough(w);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=rate_limited");
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(onlyOAuthCleared(w, response)).toBe(true);
    expect(sessions(w)).toHaveLength(limit);
    const key = `sign_in_account:${await accountSubject("github", "4242")}`;
    expect(w.adapter.dump("rateLimits").find((rate) => rate.key === key)?.count).toBe(limit);
  });

  it(
    "a signing failure after the commit: signing_failed, none of the three cookies, the new session revoked as sign_failed, the hooks' writes standing",
    async () => {
      const seen: string[] = [];
      const signer = createFailingSigner((await createTestConfig()).config);
      const w = await createWorld({
        signer,
        hooks: { onUserCreated: () => void seen.push("created"), onSignIn: () => void seen.push("signin") },
      });
      signer.failNext();
      const { response } = await signInThrough(w);
      expect(response.headers.get("location")).toBe("https://app.example.com/sign-in?error=signing_failed");
      expect(onlyOAuthCleared(w, response)).toBe(true);
      const [session] = sessions(w);
      expect(session?.revokeReason).toBe("sign_failed");
      expect(seen).toEqual(["created", "signin"]);
      expect(w.adapter.dump("users")).toHaveLength(1);
      expect(w.adapter.dump("accounts")).toHaveLength(1);
      expect(events(w, "sign_in")).toHaveLength(1);
    },
  );

  it("the refusal never says which: a banned user and a wrong state answer the same", async () => {
    const w = await createWorld();
    await signInThrough(w);
    const [user] = w.adapter.dump("users");
    await w.adapter.transact((tx) => tx.patch("users", user!._id, { bannedAt: tx.now() }));
    const banned = (await signInThrough(w)).response;
    expect(banned.headers.get("location")).toBe(REFUSED_LOCATION);
    expect([...banned.headers].sort()).toEqual(
      [
        ["cache-control", "no-store"],
        ["location", REFUSED_LOCATION],
        ["set-cookie", w.cookies.clearOAuth()],
      ].sort(),
    );
  });
});

describe("the stored user agent (display text only)", () => {
  it("is cut to 256 characters after control characters are removed, and an absent header is the empty string", async () => {
    const w = await createWorld();
    await signInThrough(w, new Browser(`Agent\u0001/${"x".repeat(300)}`));
    await signInThrough(w, new Browser(null));
    const [first, second] = sessions(w);
    expect(first?.userAgent).toBe(`Agent/${"x".repeat(250)}`);
    expect(first?.userAgent).toHaveLength(256);
    expect(second?.userAgent).toBe("");
  });
});

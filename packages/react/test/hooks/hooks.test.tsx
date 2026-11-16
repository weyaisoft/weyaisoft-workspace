// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050, hooks: useAuth, useUser and useSessions in each provider state (loading, signed in, signed out, after an
// identity change) and on a server render; the GET /me and GET /sessions requests; and revoke.

import { type ReactNode, act, createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RevokeError, useAuth, useSessions, useUser } from "../../src/hooks/index.js";
import { RevokeError as ExportedRevokeError } from "../../src/index.js";
import { AuthProvider } from "../../src/provider/index.js";
import { SID_A, SID_B, expectNoTokenStored, channelLog, inAct, makeToken, signedIn, tokenReply, advance } from "../provider/fakes.js";
import {
  CONFIG,
  SID_1,
  SID_2,
  SID_3,
  bearerOf,
  installEnvironment,
  makeContext,
  meBody,
  mountHook,
  mountProvided,
  ok,
  refusal,
  server,
  sessionsBody,
  settle,
  signedInAs,
  signedOutContext,
} from "./harness.js";

installEnvironment();

/** Renders a hook on a server (no effects) inside the real provider, signed in from an initial token. */
function serverRender<T>(hook: () => T): Record<string, unknown> {
  function Show(): ReactNode {
    return createElement("pre", null, JSON.stringify(hook()));
  }
  const html = renderToString(createElement(AuthProvider, { publicConfig: CONFIG, initialState: signedIn(makeToken()) }, createElement(Show)));
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return JSON.parse(holder.textContent ?? "") as Record<string, unknown>;
}

describe("useAuth", () => {
  it("while loading: not loaded, not signed in, no ids, and the context's identityChanged", async () => {
    const ctx = makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null });
    const tab = await mountHook(ctx.value, useAuth);
    expect(tab.last()).toMatchObject({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, identityChanged: false });
  });

  it("signed in: loaded, signed in, with the user id and session id", async () => {
    const tab = await mountHook(makeContext().value, useAuth);
    expect(tab.last()).toMatchObject({ isLoaded: true, isSignedIn: true, userId: "user_a", sessionId: SID_1, identityChanged: false });
  });

  it("signed out: loaded, not signed in, no ids", async () => {
    const tab = await mountHook(signedOutContext().value, useAuth);
    expect(tab.last()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null, identityChanged: false });
  });

  it("after an identity change: signed out with identityChanged true", async () => {
    const tab = await mountHook(makeContext().value, useAuth);
    await tab.setContext(signedOutContext({ identityChanged: true }).value);
    expect(tab.last()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null, identityChanged: true });
  });

  it("follows the context when the session changes", async () => {
    const tab = await mountHook(makeContext().value, useAuth);
    await tab.setContext(signedInAs("user_a", SID_2));
    expect(tab.last()).toMatchObject({ isSignedIn: true, userId: "user_a", sessionId: SID_2 });
  });

  it("returns exactly these members", async () => {
    const tab = await mountHook(makeContext().value, useAuth);
    expect(Object.keys(tab.last()).sort()).toEqual(["getToken", "identityChanged", "isLoaded", "isSignedIn", "sessionId", "signOut", "signingOut", "userId"]);
  });

  it("returns the context's signingOut, false by default and true while this tab's sign-out navigates (TST-0231)", async () => {
    const tab = await mountHook(makeContext().value, useAuth);
    expect(tab.last().signingOut).toBe(false);
    await tab.setContext(signedOutContext({ signingOut: true }).value);
    expect(tab.last()).toMatchObject({ isSignedIn: false, signingOut: true });
  });

  it("passes the context's getToken and signOut through, unwrapped", async () => {
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useAuth);
    expect(tab.last().getToken).toBe(ctx.getToken);
    expect(tab.last().signOut).toBe(ctx.signOut);
    expect(await inAct(() => tab.last().getToken({ force: true }))).toBe("token-1");
    expect(await inAct(() => tab.last().getToken())).toBe("token-2");
    expect(ctx.tokenCalls).toEqual([{ force: true }, undefined]);
    await inAct(() => tab.last().signOut());
    expect(ctx.signOut).toHaveBeenCalledTimes(1);
  });

  it("on a server render: loaded and signed in from the first render", () => {
    const shown = serverRender(() => {
      const { getToken, signOut, ...rest } = useAuth();
      return { ...rest, hasGetToken: typeof getToken, hasSignOut: typeof signOut };
    });
    expect(shown).toMatchObject({ isLoaded: true, isSignedIn: true, userId: "user_a", sessionId: SID_A, identityChanged: false, hasGetToken: "function", hasSignOut: "function" });
  });

  it("throws the provider's error outside an <AuthProvider>", () => {
    function Bare(): null {
      useAuth();
      return null;
    }
    expect(() => renderToString(createElement(Bare))).toThrow(/inside <AuthProvider>/);
  });
});

describe("useUser", () => {
  it("signed out: user is null and isLoaded is true; no request", async () => {
    const tab = await mountHook(signedOutContext().value, useUser);
    expect(tab.last()).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
    expect(server.current.calls).toHaveLength(0);
  });

  it("while the provider is loading: isLoaded false, user null; no request", async () => {
    const ctx = makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null });
    const tab = await mountHook(ctx.value, useUser);
    expect(tab.last()).toEqual({ isLoaded: false, failed: false, reload: expect.any(Function), user: null });
    expect(server.current.calls).toHaveLength(0);
  });

  it("after an identity change: signed out, user null, isLoaded true", async () => {
    server.current.reply(ok(meBody()));
    const tab = await mountHook(makeContext().value, useUser);
    await tab.setContext(signedOutContext({ identityChanged: true }).value);
    expect(tab.last()).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
  });

  it("signed in: claim fields from the first render, the /me fields after GET /me answers", async () => {
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, useUser);
    expect(tab.results[0]).toEqual({
      isLoaded: false,
      failed: false,
      reload: expect.any(Function),
      user: { id: "user_a", name: "Ada Lovelace", picture: null, publicMetadata: undefined, accounts: undefined, createdAt: undefined },
    });
    expect(tab.last()).toEqual(tab.results[0]);
    held.resolve(ok(meBody("user_a", "pro")));
    await settle();
    expect(tab.last()).toEqual({
      isLoaded: true,
      failed: false,
      reload: expect.any(Function),
      user: {
        id: "user_a",
        name: "Ada Lovelace",
        picture: null,
        publicMetadata: { plan: "pro" },
        accounts: [{ provider: "github", providerUserId: "user_a-id", login: "user_a-login", linkedAt: 1_700_000_100_000 }],
        createdAt: 1_700_000_000_000,
      },
    });
  });

  it("keeps the name and picture from the token, not the response", async () => {
    server.current.reply(ok(meBody()));
    const ctx = makeContext({ user: { id: "user_a", name: "Token Name", picture: "https://img.example/a.png" } });
    const tab = await mountHook(ctx.value, useUser);
    expect(tab.last().user).toMatchObject({ name: "Token Name", picture: "https://img.example/a.png" });
    expect(tab.results.every((shown) => shown.user === null || shown.user.name === "Token Name")).toBe(true);
  });

  it("on a server render: the claim fields are there, isLoaded is false and nothing is requested", () => {
    const shown = serverRender(() => useUser());
    expect(shown).toEqual({ isLoaded: false, failed: false, user: { id: "user_a", name: "Ada Lovelace", picture: null } });
    expect(server.current.calls).toHaveLength(0);
  });

  it("sends GET {basePath}/me with the token from getToken(), same-origin and never cached", async () => {
    server.current.reply(ok(meBody()));
    const ctx = makeContext();
    await mountHook(ctx.value, useUser);
    expect(server.current.calls).toHaveLength(1);
    const call = server.current.calls[0];
    expect(call?.url).toBe("/api/auth/me");
    expect(call?.init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", headers: { Authorization: "Bearer token-1" } });
    expect(ctx.tokenCalls).toEqual([undefined]);
  });

  it("makes one /me request per user and session however often it renders", async () => {
    server.current.reply(ok(meBody()));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    await tab.setContext({ ...ctx.value });
    await tab.setContext({ ...ctx.value, isLoaded: true, identityChanged: false });
    await tab.setContext({ ...ctx.value, getToken: async () => "other" });
    expect(server.current.calls).toHaveLength(1);
    expect(ctx.getToken).toHaveBeenCalledTimes(1);
  });

  it("makes one /me request under StrictMode's repeated effects, and still loads", async () => {
    server.current.reply(ok(meBody("user_a", "pro")));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser, true);
    expect(server.current.calls).toHaveLength(1);
    expect(ctx.getToken).toHaveBeenCalledTimes(1);
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "pro" });
  });

  it("asks getToken() afresh for each request and keeps no token between them", async () => {
    server.current.reply(ok(meBody("user_a", "one", SID_1)), ok(meBody("user_a", "two", SID_2)));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    expect(bearerOf(0)).toBe("Bearer token-1");
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    expect(server.current.calls).toHaveLength(2);
    expect(bearerOf(1)).toBe("Bearer token-2");
    expect(ctx.getToken).toHaveBeenCalledTimes(2);
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "two" });
  });

  it("requests again for the same user in a new session, and drops the old data in that render", async () => {
    server.current.reply(ok(meBody("user_a", "one", SID_1)));
    const held = server.current.hold();
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "one" });
    const before = tab.results.length;
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    for (const shown of tab.results.slice(before)) {
      expect(shown.isLoaded).toBe(false);
      expect(shown.user?.publicMetadata).toBeUndefined();
      expect(shown.user?.accounts).toBeUndefined();
    }
    held.resolve(ok(meBody("user_a", "two", SID_2)));
    await settle();
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "two" });
  });

  it("a 401 gets one more attempt with getToken({ force: true })", async () => {
    server.current.reply(refusal(401, "session_ended"), ok(meBody()));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    expect(ctx.tokenCalls).toEqual([undefined, { force: true }]);
    expect(server.current.calls).toHaveLength(2);
    expect(bearerOf(0)).toBe("Bearer token-1");
    expect(bearerOf(1)).toBe("Bearer token-2");
    expect(tab.last().isLoaded).toBe(true);
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "free" });
  });

  it("a 401 whose forced token is null stops there, and the hook follows the context out", async () => {
    server.current.reply(refusal(401, "session_ended"));
    const ctx = makeContext();
    ctx.getToken.mockImplementationOnce(async () => "token-first").mockImplementationOnce(async () => null);
    const tab = await mountHook(ctx.value, useUser);
    expect(server.current.calls).toHaveLength(1);
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user?.createdAt).toBeUndefined();
    await tab.setContext(signedOutContext().value);
    expect(tab.last()).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
  });

  it("a second 401 leaves the fields unloaded and asks no third time", async () => {
    server.current.reply(refusal(401, "session_ended"), refusal(401, "session_ended"));
    const tab = await mountHook(makeContext().value, useUser);
    await advance(3_600_000);
    expect(server.current.calls).toHaveLength(2);
    expect(tab.last().isLoaded).toBe(false);
  });

  it.each([
    ["a 500 answer", refusal(500, "internal")],
    ["a 429 answer", { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "5" } }],
    ["a network failure", "network-error" as const],
  ])("%s leaves the fields unloaded, with no retry on a timer", async (_name, reply) => {
    server.current.reply(reply);
    const tab = await mountHook(makeContext().value, useUser);
    await advance(3_600_000);
    expect(server.current.calls).toHaveLength(1);
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user).toMatchObject({ id: "user_a", publicMetadata: undefined, accounts: undefined, createdAt: undefined });
  });

  it.each([
    ["an empty object", {}],
    ["a body that is a list", []],
    ["no accounts", { user: meBodyUser() }],
    ["accounts that are not a list", { user: meBodyUser(), accounts: {} }],
    ["an account with no login", { user: meBodyUser(), accounts: [{ provider: "github", providerUserId: "1", linkedAt: 1 }] }],
    ["an account with a text linkedAt", { user: meBodyUser(), accounts: [{ provider: "github", providerUserId: "1", login: "a", linkedAt: "1" }] }],
    ["an account with no providerUserId", { user: meBodyUser(), accounts: [{ provider: "github", login: "a", linkedAt: 1 }] }],
    ["publicMetadata that is a list", { user: meBodyUser({ publicMetadata: [] }), accounts: [] }],
    ["publicMetadata that is missing", { user: meBodyUser({ publicMetadata: undefined }), accounts: [] }],
    ["a createdAt that is text", { user: meBodyUser({ createdAt: "now" }), accounts: [] }],
    ["another user's id", { user: meBodyUser({ id: "user_b" }), accounts: [] }],
    ["a username that is a number (ARC-0138)", { user: meBodyUser({ username: 7 }), accounts: [] }],
  ])("a malformed answer (%s) leaves the fields unloaded", async (_name, body) => {
    server.current.reply(ok(body));
    const tab = await mountHook(makeContext().value, useUser);
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user).toMatchObject({ id: "user_a", publicMetadata: undefined, accounts: undefined, createdAt: undefined });
  });

  it("reads the username as text or null, and as undefined from an older server that sends none (ARC-0138)", async () => {
    for (const [sent, read] of [["ada.l", "ada.l"], [null, null], [undefined, undefined]] as const) {
      server.current.reply(ok({ user: meBodyUser({ username: sent }), accounts: [] }));
      const tab = await mountHook(makeContext().value, useUser);
      expect(tab.last().isLoaded).toBe(true);
      expect(tab.last().user?.username).toBe(read);
      await tab.unmount();
    }
  });

  it("an answer that is not JSON leaves the fields unloaded", async () => {
    server.current.reply({ status: 200 });
    const tab = await mountHook(makeContext().value, useUser);
    expect(tab.last().isLoaded).toBe(false);
  });

  it("a late answer for an earlier user is discarded and never shown as the new user's", async () => {
    const lateForA = server.current.hold();
    const forB = server.current.hold();
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    await tab.setContext(signedInAs("user_b", SID_2, { getToken: ctx.getToken }));
    expect(tab.last().user).toMatchObject({ id: "user_b", publicMetadata: undefined });
    lateForA.resolve(ok(meBody("user_a", "SECRET-OF-A")));
    await settle();
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user).toMatchObject({ id: "user_b", publicMetadata: undefined, accounts: undefined, createdAt: undefined });
    forB.resolve(ok(meBody("user_b", "plan-b")));
    await settle();
    expect(tab.last().user).toMatchObject({ id: "user_b", publicMetadata: { plan: "plan-b" } });
    for (const shown of tab.results) {
      if (shown.user?.id === "user_b") expect(JSON.stringify(shown)).not.toContain("SECRET-OF-A");
    }
  });

  it("a late answer for an earlier session of the same user is discarded", async () => {
    const lateForSession1 = server.current.hold();
    const forSession2 = server.current.hold();
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useUser);
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    lateForSession1.resolve(ok(meBody("user_a", "from-session-1")));
    await settle();
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user?.publicMetadata).toBeUndefined();
    forSession2.resolve(ok(meBody("user_a", "from-session-2")));
    await settle();
    expect(tab.last().user?.publicMetadata).toEqual({ plan: "from-session-2" });
  });

  it("an answer arriving after the tab went signed out is discarded", async () => {
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, useUser);
    await tab.setContext(signedOutContext().value);
    held.resolve(ok(meBody()));
    await settle();
    expect(tab.last()).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
    await tab.setContext(makeContext().value);
    expect(tab.last().isLoaded).toBe(false);
    expect(tab.last().user?.publicMetadata).toBeUndefined();
  });

  it("an unmounted hook sets no state", async () => {
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, useUser);
    const renders = tab.results.length;
    await tab.unmount();
    held.resolve(ok(meBody()));
    await settle();
    expect(tab.results).toHaveLength(renders);
  });

  it("with the real provider: a signed-in tab loads /me once with its own token", async () => {
    const token = makeToken({ ttl: 300 });
    server.current.reply(ok(meBody("user_a", "pro", SID_A)));
    let shown: ReturnType<typeof useUser> | undefined;
    function Probe(): null {
      shown = useUser();
      return null;
    }
    await mountProvided(Probe, { initialState: signedIn(token) });
    expect(server.current.calls).toHaveLength(1);
    expect(bearerOf(0)).toBe(`Bearer ${token}`);
    expect(shown?.user?.publicMetadata).toEqual({ plan: "pro" });
    expectNoTokenStored();
  });

  it("with the real provider: a 401 whose forced refresh is refused signs the tab out and the hook follows", async () => {
    const token = makeToken({ ttl: 300 });
    server.current.reply(refusal(401, "session_ended"), refusal(401, "unauthenticated"));
    let shown: ReturnType<typeof useUser> | undefined;
    function Probe(): null {
      shown = useUser();
      return null;
    }
    await mountProvided(Probe, { initialState: signedIn(token) });
    expect(server.current.calls.map((call) => call.url)).toEqual(["/api/auth/me", "/api/auth/token"]);
    expect(shown).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
  });

  it("with the real provider: after an identity change the hook is signed out", async () => {
    const first = makeToken({ ttl: 300 });
    server.current.reply(ok(meBody("user_a", "pro", SID_A)));
    let shown: ReturnType<typeof useUser> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useUser();
      auth = useAuth();
      return null;
    }
    await mountProvided(Probe, { initialState: signedIn(first) });
    expect(shown?.user?.publicMetadata).toEqual({ plan: "pro" });
    // Signed out, the tab's session in uat is now another user's; the tab's own refresh answers for user_b and is discarded.
    server.current.reply(tokenReply(makeToken({ sub: "user_b", sid: SID_B, ttl: 300 })));
    document.cookie = `evo_uat=1794000060.${SID_B}; path=/`;
    await act(async () => {
      await auth?.getToken({ force: true });
    });
    await settle();
    expect(auth?.identityChanged).toBe(true);
    expect(shown).toEqual({ isLoaded: true, failed: false, reload: expect.any(Function), user: null });
    expect(channelLog).toEqual([]);
  });
});

function meBodyUser(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: "user_a", displayName: "Ada", avatarUrl: null, publicMetadata: { plan: "free" }, createdAt: 1_700_000_000_000, ...over };
}

describe("useSessions", () => {
  it("signed in, before the list answers: not loaded, an empty list, not truncated", async () => {
    server.current.hold();
    const tab = await mountHook(makeContext().value, useSessions);
    expect(tab.last()).toMatchObject({ isLoaded: false, sessions: [], truncated: false });
    expect(typeof tab.last().revoke).toBe("function");
  });

  it("loads GET {basePath}/sessions with a fresh token and lists the sessions", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    expect(server.current.calls).toHaveLength(1);
    expect(server.current.calls[0]?.url).toBe("/api/auth/sessions");
    expect(server.current.calls[0]?.init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", headers: { Authorization: "Bearer token-1" } });
    expect(tab.last().isLoaded).toBe(true);
    expect(tab.last().truncated).toBe(false);
    expect(tab.last().sessions.map((session) => [session.id, session.current])).toEqual([
      [SID_1, true],
      [SID_2, false],
    ]);
    expect(tab.last().sessions[0]).toEqual({
      id: SID_1,
      createdAt: 1_700_000_000_000,
      lastActiveAt: 1_700_000_001_000,
      expiresAt: 1_800_000_000_000,
      userAgent: `Agent ${SID_1.slice(0, 3)}`,
      current: true,
    });
  });

  it("makes one list request under StrictMode's repeated effects, and still loads", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])));
    const tab = await mountHook(makeContext().value, useSessions, true);
    expect(server.current.calls).toHaveLength(1);
    expect(tab.last().sessions).toHaveLength(2);
  });

  it("passes the body's truncated flag on", async () => {
    server.current.reply(ok(sessionsBody([SID_1], SID_1, true)));
    const tab = await mountHook(makeContext().value, useSessions);
    expect(tab.last()).toMatchObject({ isLoaded: true, truncated: true });
  });

  it("signed out: loaded, an empty list, no request", async () => {
    const tab = await mountHook(signedOutContext().value, useSessions);
    expect(tab.last()).toMatchObject({ isLoaded: true, sessions: [], truncated: false });
    expect(server.current.calls).toHaveLength(0);
  });

  it("while the provider is loading: not loaded, no request", async () => {
    const ctx = makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null });
    const tab = await mountHook(ctx.value, useSessions);
    expect(tab.last()).toMatchObject({ isLoaded: false, sessions: [], truncated: false });
    expect(server.current.calls).toHaveLength(0);
  });

  it("returns exactly these members", async () => {
    const tab = await mountHook(signedOutContext().value, useSessions);
    expect(Object.keys(tab.last()).sort()).toEqual(["failed", "isLoaded", "reload", "revoke", "revokeAll", "sessions", "truncated"]);
  });

  it("after an identity change: signed out, an empty list", async () => {
    server.current.reply(ok(sessionsBody([SID_1])));
    const tab = await mountHook(makeContext().value, useSessions);
    await tab.setContext(signedOutContext({ identityChanged: true }).value);
    expect(tab.last()).toMatchObject({ isLoaded: true, sessions: [], truncated: false });
  });

  it.each([
    ["a 500 answer", refusal(500, "unavailable")],
    ["a network failure", "network-error" as const],
    ["a body with no truncated flag", ok({ sessions: [] })],
    ["a session with a text createdAt", ok({ sessions: [{ ...(sessionsBody([SID_1]) as { sessions: object[] }).sessions[0], createdAt: "x" }], truncated: false })],
    ["a session with no current flag", ok({ sessions: [{ id: SID_1, createdAt: 1, lastActiveAt: 1, expiresAt: 1, userAgent: "x" }], truncated: false })],
    ["sessions that are not a list", ok({ sessions: {}, truncated: false })],
  ])("%s leaves the list unloaded, with no retry on a timer", async (_name, reply) => {
    server.current.reply(reply);
    const tab = await mountHook(makeContext().value, useSessions);
    await advance(3_600_000);
    expect(server.current.calls).toHaveLength(1);
    expect(tab.last()).toMatchObject({ isLoaded: false, sessions: [], truncated: false });
  });

  it("revoke posts {sessionId} as JSON to {basePath}/sessions/revoke, resolves on 200 and loads the list again", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), ok({ revoked: true }), ok(sessionsBody([SID_1])));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revoke(SID_2))).resolves.toBeUndefined();
    await settle();
    expect(server.current.calls.map((call) => [call.init?.method, call.url])).toEqual([
      ["GET", "/api/auth/sessions"],
      ["POST", "/api/auth/sessions/revoke"],
      ["GET", "/api/auth/sessions"],
    ]);
    const post = server.current.calls[1]?.init;
    expect(post?.body).toBe(JSON.stringify({ sessionId: SID_2 }));
    expect(post).toMatchObject({ credentials: "same-origin", cache: "no-store", headers: { Authorization: "Bearer token-2", "Content-Type": "application/json" } });
    expect(bearerOf(2)).toBe("Bearer token-3");
    expect(tab.last().sessions.map((session) => session.id)).toEqual([SID_1]);
  });

  it("a refused revoke rejects with the status and the server's code, changes nothing and loads nothing", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), refusal(404, "not_found"));
    const tab = await mountHook(makeContext().value, useSessions);
    const error = await inAct(() => tab.last().revoke(SID_3)).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(RevokeError);
    expect(error).toMatchObject({ status: 404, code: "not_found" });
    await settle();
    expect(server.current.calls).toHaveLength(2);
    expect(tab.last().sessions.map((session) => session.id)).toEqual([SID_1, SID_2]);
  });

  it("the RevokeError a rejected revoke carries is the class the package index exports", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), refusal(404, "not_found"));
    const tab = await mountHook(makeContext().value, useSessions);
    const error = await inAct(() => tab.last().revoke(SID_3)).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ExportedRevokeError);
    expect(ExportedRevokeError).toBe(RevokeError);
  });

  it("a revoke finishing while a list load is in flight still loads the list again, and the older answer is ignored", async () => {
    const stale = server.current.hold();
    server.current.reply(ok({ revoked: true }), ok(sessionsBody([SID_1])));
    const tab = await mountHook(makeContext().value, useSessions);
    expect(tab.last().isLoaded).toBe(false);
    await inAct(() => tab.last().revoke(SID_2));
    await settle();
    expect(tab.last().sessions.map((session) => session.id)).toEqual([SID_1]);
    stale.resolve(ok(sessionsBody([SID_1, SID_2])));
    await settle();
    expect(tab.last().sessions.map((session) => session.id)).toEqual([SID_1]);
    expect(server.current.calls.map((call) => call.init?.method)).toEqual(["GET", "POST", "GET"]);
  });

  it.each([
    ["a 429", { status: 429, body: { error: "rate_limited" } }, 429, "rate_limited"],
    ["a 503", refusal(503, "unavailable"), 503, "unavailable"],
    ["a 400 answer with no body",{ status: 400 }, 400, "unknown"],
    ["an answer whose error is not text", { status: 400, body: { error: 7 } }, 400, "unknown"],
    ["a network failure", "network-error" as const, 0, "unreachable"],
  ])("revoke rejects on %s with status and code", async (_name, reply, status, code) => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), reply);
    const tab = await mountHook(makeContext().value, useSessions);
    await expect(inAct(() => tab.last().revoke(SID_2))).rejects.toMatchObject({ status, code });
    expect(tab.last().sessions).toHaveLength(2);
  });

  it("a revoke refused with 401 gets one more attempt with a forced token, then rejects with that answer", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), refusal(401, "session_ended"), refusal(401, "session_ended"));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revoke(SID_2))).rejects.toMatchObject({ status: 401, code: "session_ended" });
    expect(ctx.tokenCalls).toEqual([undefined, undefined, { force: true }]);
  });

  it("revoke while signed out (no token) rejects with 401 unauthenticated and sends nothing", async () => {
    const ctx = signedOutContext();
    ctx.getToken.mockResolvedValue(null);
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revoke(SID_2))).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
    expect(server.current.calls).toHaveLength(0);
  });

  it("revoking the tab's own session asks the provider for a forced token and does not reload the list", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), ok({ revoked: true }));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    await inAct(() => tab.last().revoke(SID_1));
    await settle();
    expect(ctx.tokenCalls).toEqual([undefined, undefined, { force: true }]);
    expect(server.current.calls.map((call) => call.init?.method)).toEqual(["GET", "POST"]);
  });

  it("with the real provider, revoking the tab's own session signs this tab out and tells the other tabs", async () => {
    const token = makeToken({ ttl: 300 });
    server.current.reply(ok(sessionsBody([SID_A, SID_B], SID_A)), ok({ revoked: true }), refusal(401, "unauthenticated"));
    let shown: ReturnType<typeof useSessions> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useSessions();
      auth = useAuth();
      return null;
    }
    await mountProvided(Probe, { initialState: signedIn(token) });
    expect(shown?.sessions).toHaveLength(2);
    await inAct(async () => shown?.revoke(SID_A));
    await settle();
    expect(server.current.calls.map((call) => [call.init?.method, call.url])).toEqual([
      ["GET", "/api/auth/sessions"],
      ["POST", "/api/auth/sessions/revoke"],
      ["POST", "/api/auth/token"],
    ]);
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null });
    expect(shown).toMatchObject({ isLoaded: true, sessions: [], truncated: false });
    expect(channelLog).toEqual([{ type: "signed-out", sessionId: SID_A }]);
    expectNoTokenStored();
  });

  it("with the real provider, revoking another session loads the list again and the tab stays signed in", async () => {
    const token = makeToken({ ttl: 300 });
    server.current.reply(ok(sessionsBody([SID_A, SID_B], SID_A)), ok({ revoked: true }), ok(sessionsBody([SID_A], SID_A)));
    let shown: ReturnType<typeof useSessions> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useSessions();
      auth = useAuth();
      return null;
    }
    await mountProvided(Probe, { initialState: signedIn(token) });
    await inAct(async () => shown?.revoke(SID_B));
    await settle();
    expect(shown?.sessions.map((session) => session.id)).toEqual([SID_A]);
    expect(auth?.isSignedIn).toBe(true);
    expect(await inAct(async () => auth?.getToken())).toBe(token);
  });

  it("a late list for an earlier user is discarded and never shown as the new user's", async () => {
    const lateForA = server.current.hold();
    const forB = server.current.hold();
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    const before = tab.results.length;
    await tab.setContext(signedInAs("user_b", SID_2, { getToken: ctx.getToken }));
    expect(tab.last()).toMatchObject({ isLoaded: false, sessions: [] });
    lateForA.resolve(ok(sessionsBody([SID_1, SID_3], SID_1, true)));
    await settle();
    expect(tab.last()).toMatchObject({ isLoaded: false, sessions: [], truncated: false });
    forB.resolve(ok(sessionsBody([SID_2], SID_2)));
    await settle();
    expect(tab.last().sessions.map((session) => session.id)).toEqual([SID_2]);
    expect(tab.last().truncated).toBe(false);
    for (const shown of tab.results.slice(before)) {
      expect(shown.sessions.some((session) => session.id === SID_1 || session.id === SID_3)).toBe(false);
    }
  });

  it("drops the list in the render where the session changes", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])));
    server.current.hold();
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    expect(tab.last().sessions).toHaveLength(2);
    const before = tab.results.length;
    await tab.setContext(signedInAs("user_a", SID_2, { getToken: ctx.getToken }));
    for (const shown of tab.results.slice(before)) expect(shown).toMatchObject({ isLoaded: false, sessions: [], truncated: false });
  });

  it("an unmounted hook sets no state, and a revoke finishing after unmount does not reload", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])));
    const held = server.current.hold();
    const tab = await mountHook(makeContext().value, useSessions);
    const revoking = tab.last().revoke(SID_2);
    await settle();
    await tab.unmount();
    held.resolve(ok({ revoked: true }));
    await act(async () => {
      await revoking;
    });
    await settle();
    expect(server.current.calls).toHaveLength(2);
  });
});

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0027 REQ-0028 REQ-0044 ARC-0018 TST-0078
// TST-0078, the hook: useSessions().revokeAll() posts to {basePath}/sessions/revoke-all with the access token, on 200
// forces a token refresh so the tab settles signed out (and, through the provider's BroadcastChannel signed-out
// message, the other tabs holding the session), and on any refusal rejects with RevokeError {status, code}.

import { act } from "react";
import { describe, expect, it } from "vitest";

import { RevokeError, useAuth, useSessions } from "../../src/hooks/index.js";
import { SID_A, channelLog, expectNoTokenStored, inAct, makeToken, signedIn } from "../provider/fakes.js";
import { SID_1, SID_2, bearerOf, installEnvironment, makeContext, mountHook, mountProvided, ok, refusal, server, sessionsBody, settle, signedOutContext } from "./harness.js";

installEnvironment();

describe("TST-0078: useSessions().revokeAll()", () => {
  it("posts to {basePath}/sessions/revoke-all with a fresh Bearer token and no body, resolves on 200 and then forces a token refresh", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), ok({ revoked: true }));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revokeAll())).resolves.toBeUndefined();
    await settle();
    const call = server.current.calls[1];
    expect([call?.init?.method, call?.url]).toEqual(["POST", "/api/auth/sessions/revoke-all"]);
    expect(call?.init?.body).toBeUndefined();
    expect(call?.init?.headers).toEqual({ Authorization: "Bearer token-2" });
    expect(bearerOf(1)).toBe("Bearer token-2");
    expect(ctx.tokenCalls).toEqual([undefined, undefined, { force: true }]);
    // The list is not loaded again: the tab is about to be signed out.
    expect(server.current.calls).toHaveLength(2);
  });

  it.each([
    ["a 429", refusal(429, "rate_limited"), 429, "rate_limited"],
    ["a 503", refusal(503, "unavailable"), 503, "unavailable"],
    ["a 400 answer with no body", { status: 400 }, 400, "unknown"],
    ["a network failure", "network-error" as const, 0, "unreachable"],
  ])("rejects on %s with RevokeError carrying the status and code, and forces no refresh", async (_name, reply, status, code) => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), reply);
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    const error = await inAct(() => tab.last().revokeAll()).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(RevokeError);
    expect(error).toMatchObject({ status, code });
    expect(ctx.tokenCalls).toEqual([undefined, undefined]);
    expect(tab.last().sessions).toHaveLength(2);
  });

  it("a 401 gets one more attempt with a forced token, then rejects with that answer", async () => {
    server.current.reply(ok(sessionsBody([SID_1, SID_2])), refusal(401, "session_ended"), refusal(401, "session_ended"));
    const ctx = makeContext();
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revokeAll())).rejects.toMatchObject({ name: "RevokeError", status: 401, code: "session_ended" });
    expect(ctx.tokenCalls).toEqual([undefined, undefined, { force: true }]);
  });

  it("while signed out (no token) rejects with 401 unauthenticated and sends nothing", async () => {
    const ctx = signedOutContext();
    ctx.getToken.mockResolvedValue(null);
    const tab = await mountHook(ctx.value, useSessions);
    await expect(inAct(() => tab.last().revokeAll())).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
    expect(server.current.calls).toHaveLength(0);
  });

  it("is the same function on every render while the context stays the same", async () => {
    server.current.reply(ok(sessionsBody([SID_1])));
    const tab = await mountHook(makeContext().value, useSessions);
    const first = tab.results[0]?.revokeAll;
    expect(tab.results.every((result) => result.revokeAll === first)).toBe(true);
  });

  it("with the real provider: on 200 this tab ends signed out, and so does another tab holding the session, through the signed-out message", async () => {
    const token = makeToken({ ttl: 300 });
    let shown: ReturnType<typeof useSessions> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    let otherAuth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useSessions();
      auth = useAuth();
      return null;
    }
    function OtherTab(): null {
      otherAuth = useAuth();
      return null;
    }
    server.current.reply(ok(sessionsBody([SID_A, SID_2], SID_A)));
    await mountProvided(Probe, { initialState: signedIn(token) });
    await mountProvided(OtherTab, { initialState: signedIn(token) });
    expect(otherAuth?.isSignedIn).toBe(true);

    server.current.reply(ok({ revoked: true }), refusal(401, "session_ended"));
    await inAct(async () => shown?.revokeAll());
    await settle();
    expect(server.current.calls.map((call) => [call.init?.method, call.url])).toEqual([
      ["GET", "/api/auth/sessions"],
      ["POST", "/api/auth/sessions/revoke-all"],
      ["POST", "/api/auth/token"],
    ]);
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null });
    expect(shown).toMatchObject({ isLoaded: true, sessions: [], truncated: false });
    expect(channelLog).toEqual([{ type: "signed-out", sessionId: SID_A }]);
    expect(otherAuth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null });
    expectNoTokenStored();
  });

  it("with the real provider: Sign out everywhere settles this tab signed out in place with signingOut false (TST-0231)", async () => {
    // "Sign out everywhere" never navigates, so the provider must not say this tab is leaving: a framework's refresh
    // component would then skip the refresh and leave server-rendered data on the page.
    const token = makeToken({ ttl: 300 });
    let shown: ReturnType<typeof useSessions> | undefined;
    const seen: ReturnType<typeof useAuth>[] = [];
    function Probe(): null {
      shown = useSessions();
      seen.push(useAuth());
      return null;
    }
    server.current.reply(ok(sessionsBody([SID_A, SID_2], SID_A)), ok({ revoked: true }), refusal(401, "session_ended"));
    await mountProvided(Probe, { initialState: signedIn(token) });
    await inAct(async () => shown?.revokeAll());
    await settle();
    expect(seen.at(-1)).toMatchObject({ isLoaded: true, isSignedIn: false, signingOut: false });
    expect(seen.every((auth) => !auth.signingOut)).toBe(true);
  });

  it("with the real provider: revokeAll() does not resolve until the forced refresh has settled, and then the tab is signed out", async () => {
    const token = makeToken({ ttl: 300 });
    let shown: ReturnType<typeof useSessions> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useSessions();
      auth = useAuth();
      return null;
    }
    server.current.reply(ok(sessionsBody([SID_A, SID_2], SID_A)), ok({ revoked: true }));
    const refresh = server.current.hold();
    await mountProvided(Probe, { initialState: signedIn(token) });

    let settled = false;
    let pending: Promise<void> | undefined;
    await act(async () => {
      pending = shown?.revokeAll().then(() => {
        settled = true;
      });
    });
    await settle();
    expect(server.current.tokenCalls()).toHaveLength(1);
    expect(settled).toBe(false);
    expect(auth?.isSignedIn).toBe(true);

    refresh.resolve(refusal(401, "session_ended"));
    await act(async () => {
      await pending;
    });
    await settle();
    expect(settled).toBe(true);
    expect(server.current.tokenCalls()).toHaveLength(1);
    expect(auth).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null });
  });

  it("with the real provider: a refusal leaves the tab signed in with its token", async () => {
    const token = makeToken({ ttl: 300 });
    let shown: ReturnType<typeof useSessions> | undefined;
    let auth: ReturnType<typeof useAuth> | undefined;
    function Probe(): null {
      shown = useSessions();
      auth = useAuth();
      return null;
    }
    server.current.reply(ok(sessionsBody([SID_A, SID_2], SID_A)), refusal(429, "rate_limited"));
    await mountProvided(Probe, { initialState: signedIn(token) });
    await expect(inAct(async () => shown?.revokeAll())).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    expect(auth?.isSignedIn).toBe(true);
    expect(await inAct(async () => auth?.getToken())).toBe(token);
    expect(channelLog).toEqual([]);
  });
});

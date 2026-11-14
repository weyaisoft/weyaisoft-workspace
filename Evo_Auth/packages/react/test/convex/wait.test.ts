// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020 TST-0019
// TST-0019: a forced fetchAccessToken never hands Convex a token Convex already has, never withholds one it does not
// have, and resolves null only when the provider holds no token. When the provider already holds a different token the
// call resolves with it at once; otherwise it asks for one refresh and waits. The cases run Convex's own
// AuthenticationManager (default leeway) against the real provider (fake fetch, fake timers), or a context the test
// controls.

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConvexProviderWithEvoAuth } from "../../src/convex/index.js";
import { type AuthContextValue, useAuthContext } from "../../src/provider/index.js";
import { installEnvironment, makeContext, mountProvided, mountWith, server, signedInAs } from "../hooks/harness.js";
import { SID_A, advance, inAct, makeToken, otherTab, signedIn, tokenReply } from "../provider/fakes.js";
import { RealConvexClient, StandInClient, asClient } from "./support.js";

installEnvironment();

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};
const realSetImmediate = setImmediate;

beforeEach(() => {
  unhandled.length = 0;
  latest.auth = null;
  process.on("unhandledRejection", onUnhandled);
});

afterEach(async () => {
  await new Promise<void>((done) => realSetImmediate(done));
  process.off("unhandledRejection", onUnhandled);
  expect(unhandled).toEqual([]);
});

// ---- the real provider ------------------------------------------------------------------------------------------------

const latest: { auth: AuthContextValue | null } = { auth: null };

function AuthProbe(): null {
  latest.auth = useAuthContext();
  return null;
}

const auth = (): AuthContextValue => {
  if (latest.auth === null) throw new Error("no context value was rendered");
  return latest.auth;
};

function mountReal(client: RealConvexClient | StandInClient, props: Parameters<typeof mountProvided>[1]) {
  const Tree = (): ReturnType<typeof createElement> => createElement(ConvexProviderWithEvoAuth, { client: asClient(client) }, createElement(AuthProbe));
  return mountProvided(Tree, props);
}

/** The server's answers, inside act because Convex reports the result to React state. */
const confirm = (client: RealConvexClient): Promise<void> =>
  act(async () => {
    client.confirm();
  });
const reject = (client: RealConvexClient): Promise<void> =>
  act(async () => {
    client.reject();
  });

/** An unforced fetch, as Convex makes first: the provider's token becomes the one Convex has. */
const handOver = (client: StandInClient, which = 0): Promise<string | null | undefined> =>
  inAct(() => (client.setAuthCalls[which] as StandInClient["setAuthCalls"][number]).fetchToken({ forceRefreshToken: false }));

const forceFetch = (client: StandInClient, which = 0) =>
  (client.setAuthCalls[which] as StandInClient["setAuthCalls"][number]).fetchToken({ forceRefreshToken: true });

/** Starts a call and records whether and with what it settled. */
function track<T>(call: Promise<T>): { readonly settled: () => boolean; readonly value: () => T | undefined } {
  let done = false;
  let result: T | undefined;
  void call.then((value) => {
    done = true;
    result = value;
  });
  return { settled: () => done, value: () => result };
}

function expectNoTokenInLog(client: RealConvexClient, tokens: readonly string[]): void {
  for (const line of client.logLines) {
    for (const token of tokens) {
      expect(line.includes(token) || line.includes(token.split(".")[1] as string), "an access token was found in Convex's log").toBe(false);
    }
  }
}

// ---- a context the test controls -------------------------------------------------------------------------------------

/** getToken as the provider offers it: a plain read gives held, a forced call gives whatever forced does. */
function controlled(forced: () => Promise<string | null>, held: string | null = "token-held") {
  const state: { held: string | null } = { held };
  const getToken = vi.fn<AuthContextValue["getToken"]>(async (options) => (options?.force === true ? forced() : state.held));
  return { state, getToken };
}

const refreshFailed = async (): Promise<string | null> => {
  throw new Error("refresh failed");
};

const forcedCalls = (getToken: ReturnType<typeof controlled>["getToken"]): number =>
  getToken.mock.calls.filter(([options]) => options?.force === true).length;

function mountBridge(initial: AuthContextValue, client: StandInClient) {
  return mountWith(initial, () => createElement(ConvexProviderWithEvoAuth, { client: asClient(client) }));
}

describe("a forced fetch with Convex's own authentication manager", () => {
  it("after the server refuses the token and one forced refresh fails, the provider's retry gives a new token: Convex stays signed in with no reload", async () => {
    const [t0, t1, t2] = [makeToken({ ttl: 300 }), makeToken({ ttl: 300 }), makeToken({ ttl: 300 })] as [string, string, string];
    server.current.reply(tokenReply(t1), "network-error", tokenReply(t2));
    const client = new RealConvexClient();
    await mountReal(client, { initialState: signedIn(t0) });
    const fetchToken = client.setAuthCalls[0];
    expect(client.sent).toEqual([t0]);

    await confirm(client);
    await advance(0);
    expect(client.sent).toEqual([t0, t1]);
    await confirm(client);
    await advance(0);
    // Convex reports signed in again when it confirms a refreshed token, so the list may hold more than one true.
    expect(client.changes).not.toContain(false);

    // The server refuses t1, which is also the token the provider holds. Convex asks for a forced token and the refresh fails.
    await reject(client);
    await advance(0);
    expect(server.current.tokenCalls()).toHaveLength(2);
    expect(client.sent).toEqual([t0, t1]);
    expect(client.changes).not.toContain(false);

    // The provider's own retry, one second later, gets t2; Convex is handed it and sends it.
    await advance(1_500);
    expect(server.current.tokenCalls()).toHaveLength(3);
    expect(client.sent).toEqual([t0, t1, t2]);
    await confirm(client);
    await advance(0);

    expect(client.changes).not.toContain(false);
    expect(client.hasAuth()).toBe(true);
    expect(client.clearAuthCount).toBe(0);
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.setAuthCalls[0]).toBe(fetchToken);
    expect(auth().isSignedIn).toBe(true);
    expect(await inAct(() => auth().getToken())).toBe(t2);
    expectNoTokenInLog(client, [t0, t1, t2]);
  });

  it.each([
    ["503", { status: 503 } as const],
    ["429 with a long Retry-After", { status: 429, headers: { "retry-after": "3600" } } as const],
  ])(
    "at the scheduled refetch, with the provider already holding a newer token and /token answering %s, Convex gets that token at once with no request, no socket stop and no gap",
    async (_label, failure) => {
      const [t0, t1, t2] = [makeToken({ ttl: 300 }), makeToken({ ttl: 300 }), makeToken({ ttl: 300 })] as [string, string, string];
      // One for the refetch after the first confirmation, one for the provider's own refresh; any other request fails.
      server.current.reply(tokenReply(t1), tokenReply(t2), failure, failure, failure);
      const client = new RealConvexClient();
      await mountReal(client, { initialState: signedIn(t0) });
      await confirm(client);
      await advance(0);
      await confirm(client);
      await advance(0);
      expect(client.sent).toEqual([t0, t1]);

      // The provider refreshes 30 seconds before its deadline: it holds t2 while Convex has t1.
      await advance(271_000);
      expect(server.current.tokenCalls()).toHaveLength(2);

      // Convex's scheduled refetch, 10 seconds before expiry: handed t2 at once, with no request of the adapter's.
      await advance(20_000);
      expect(server.current.tokenCalls()).toHaveLength(2);
      expect(client.sent).toEqual([t0, t1, t2]);
      await confirm(client);

      // t1 has expired on the server by now; Convex went on with t2.
      await advance(30_000);
      expect(client.stops).toBe(0);
      expect(client.sent).toEqual([t0, t1, t2]);
      expect(client.changes).not.toContain(false);
      expect(client.hasAuth()).toBe(true);
      expect(client.clearAuthCount).toBe(0);
      expect(auth().isSignedIn).toBe(true);
      expect(server.current.tokenCalls()).toHaveLength(2);
      expectNoTokenInLog(client, [t0, t1, t2]);
    },
  );

  it("when the provider holds the token Convex has and the refresh keeps failing until the deadline, the provider signs out, the call resolves null and Convex is unauthenticated", async () => {
    const t0 = makeToken({ ttl: 300 });
    server.current.reply(...Array.from({ length: 100 }, () => "network-error" as const));
    const client = new RealConvexClient();
    await mountReal(client, { initialState: signedIn(t0) });
    await confirm(client);
    await advance(0);
    // Convex's forced fetch is waiting, and so is the provider's refresh: still signed in on both sides.
    await advance(200_000);
    expect(auth().isSignedIn).toBe(true);
    expect(client.changes).not.toContain(false);
    expect(client.sent).toEqual([t0]);

    await advance(110_000);
    expect(auth().isSignedIn).toBe(false);
    expect(client.hasAuth()).toBe(false);
    expect(client.changes).toEqual([true, false]);
    expect(client.sent).toEqual([t0]);
    expectNoTokenInLog(client, [t0]);
  });

  it("when another tab's refresh delivers a new token during the wait, Convex is handed it", async () => {
    const t0 = makeToken({ ttl: 300 });
    server.current.reply(...Array.from({ length: 20 }, () => "network-error" as const));
    const client = new RealConvexClient();
    await mountReal(client, { initialState: signedIn(t0) });
    await confirm(client);
    await advance(0);
    await advance(2_000);
    expect(client.sent).toEqual([t0]);

    const fromOtherTab = makeToken({ ttl: 600 });
    otherTab().postMessage({ type: "token", accessToken: fromOtherTab });
    await advance(500);
    expect(client.sent).toEqual([t0, fromOtherTab]);
    await confirm(client);
    await advance(0);
    expect(client.changes).not.toContain(false);
    expect(client.clearAuthCount).toBe(0);
    expectNoTokenInLog(client, [t0, fromOtherTab]);
  });

  it("on a normal page load and across token lives with a healthy server, the adapter causes one /token request on load and none after; the provider's own refresh is one per life", async () => {
    server.current.reply(...Array.from({ length: 10 }, () => () => tokenReply(makeToken({ ttl: 300 }))));
    const t0 = makeToken({ ttl: 300 });
    const client = new RealConvexClient();
    await mountReal(client, { initialState: signedIn(t0) });
    expect(server.current.tokenCalls()).toHaveLength(0);

    // Convex's first token is accepted; its immediate forced refetch is the page load's one request.
    await confirm(client);
    await advance(0);
    expect(server.current.tokenCalls()).toHaveLength(1);
    expect(client.sent).toHaveLength(2);
    await confirm(client);
    await advance(0);

    // First life: the provider refreshes at 270 s (second request); Convex's refetch at 290 s uses that token.
    await advance(291_000);
    expect(server.current.tokenCalls()).toHaveLength(2);
    expect(client.sent).toHaveLength(3);
    await confirm(client);

    // Second life: one more request, the provider's.
    await advance(291_000);
    expect(server.current.tokenCalls()).toHaveLength(3);
    expect(client.sent).toHaveLength(4);
    await confirm(client);
    expect(client.stops).toBe(0);
    expect(client.changes).not.toContain(false);
  });
});

describe("a forced fetch", () => {
  it("resolves at once with the provider's token when it differs from the one Convex has: no forced request, no wait, no timer", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await handOver(client)).toBe("token-held");
    state.held = "token-newer";
    const before = vi.getTimerCount();
    expect(await inAct(() => forceFetch(client))).toBe("token-newer");
    expect(forcedCalls(getToken)).toBe(0);
    expect(vi.getTimerCount()).toBe(before);
  });

  it("resolves at once with the provider's token when Convex has been handed none yet", async () => {
    const { getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => forceFetch(client))).toBe("token-held");
    expect(forcedCalls(getToken)).toBe(0);
  });

  it("resolves null at once, with no forced request, when the provider holds no token", async () => {
    const { getToken } = controlled(refreshFailed, null);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => forceFetch(client))).toBeNull();
    expect(forcedCalls(getToken)).toBe(0);
  });

  it("counts a token handed over by an unforced call: a forced call after it asks for a refresh and returns the new token", async () => {
    const { getToken } = controlled(async () => "token-new");
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await handOver(client)).toBe("token-held");
    const before = vi.getTimerCount();
    expect(await inAct(() => forceFetch(client))).toBe("token-new");
    expect(forcedCalls(getToken)).toBe(1);
    expect(vi.getTimerCount()).toBe(before);
  });

  it("with a real provider, asks for a refresh when the provider's token is the one Convex has, and returns the new token at once, with no timer left over", async () => {
    const fresh = makeToken({ ttl: 300 });
    server.current.reply(tokenReply(fresh));
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    await handOver(client);
    const before = vi.getTimerCount();
    expect(await inAct(() => forceFetch(client))).toBe(fresh);
    expect(server.current.tokenCalls()).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(before);
  });

  it("never resolves with the token Convex has again: it waits, and resolves with the token that replaces it, with one forced request in all", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    await handOver(client);
    const call = track(forceFetch(client));
    await advance(5_000);
    expect(call.settled()).toBe(false);
    state.held = "token-replacement";
    await advance(300);
    expect(call.value()).toBe("token-replacement");
    expect(forcedCalls(getToken)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a token handed over once is not handed over again: the next forced call waits for a different one", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    await handOver(client);
    state.held = "token-second";
    expect(await inAct(() => forceFetch(client))).toBe("token-second");
    const again = track(forceFetch(client));
    await advance(2_000);
    expect(again.settled()).toBe(false);
    state.held = "token-third";
    await advance(300);
    expect(again.value()).toBe("token-third");
  });

  it("resolves null, with no timer left, when the provider's token goes null during the wait", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    await handOver(client);
    const call = track(forceFetch(client));
    await advance(1_000);
    expect(call.settled()).toBe(false);
    state.held = null;
    await advance(300);
    expect(call.settled()).toBe(true);
    expect(call.value()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("answers an unforced call during a wait at once, without ending the wait", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    await handOver(client);
    const wait = track(forceFetch(client));
    await advance(1_000);
    expect(await handOver(client)).toBe("token-held");
    expect(wait.settled()).toBe(false);
    state.held = "token-replacement";
    await advance(300);
    expect(wait.value()).toBe("token-replacement");
  });

  it("shares one wait between forced calls: one forced request, and all get the same token", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    await handOver(client);
    const first = track(forceFetch(client));
    const second = track(forceFetch(client));
    await advance(1_000);
    const third = track(forceFetch(client));
    state.held = "token-replacement";
    await advance(300);
    expect([first.value(), second.value(), third.value()]).toEqual(["token-replacement", "token-replacement", "token-replacement"]);
    expect(forcedCalls(getToken)).toBe(1);
  });

  it("with a real provider, two forced calls during one wait make one forced refresh request, and the provider's own retry is the only other", async () => {
    const t0 = makeToken({ ttl: 300 });
    const t1 = makeToken({ ttl: 300 });
    server.current.reply("network-error", tokenReply(t1));
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(t0) });
    await handOver(client);
    const first = track(forceFetch(client));
    const second = track(forceFetch(client));
    await advance(0);
    expect(server.current.tokenCalls()).toHaveLength(1);
    await advance(1_500);
    expect(server.current.tokenCalls()).toHaveLength(2);
    expect([first.value(), second.value()]).toEqual([t1, t1]);
  });

  it("after a sign-out during the wait, resolves null and leaves no timer", async () => {
    server.current.reply("network-error", "network-error");
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    await handOver(client);
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    const call = track(forceFetch(client));
    await advance(1_000);
    expect(call.settled()).toBe(false);
    server.current.reply({ status: 200, body: {} });
    await inAct(() => auth().signOut());
    expect(call.settled()).toBe(true);
    expect(call.value()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after the provider unmounts during the wait, resolves null, leaves no timer and sets nothing", async () => {
    server.current.reply("network-error");
    const client = new StandInClient();
    const tab = await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    await handOver(client);
    const call = track(forceFetch(client));
    await advance(1_000);
    expect(call.settled()).toBe(false);
    await tab.unmount();
    expect(call.settled()).toBe(true);
    expect(call.value()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(1);
  });

  it("after a change of user during the wait, resolves null and leaves no timer", async () => {
    const { getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    const tab = await mountBridge(signedInAs("user_a", SID_A, { getToken }), client);
    await handOver(client);
    const call = track(forceFetch(client));
    await advance(1_000);
    expect(call.settled()).toBe(false);
    await tab.setContext(signedInAs("user_b", SID_A, { getToken }));
    expect(call.settled()).toBe(true);
    expect(call.value()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("after a change of user, the new user's first forced call does not compare with the old user's token", async () => {
    const { getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    const tab = await mountBridge(signedInAs("user_a", SID_A, { getToken }), client);
    expect(await handOver(client)).toBe("token-held");
    await tab.setContext(signedInAs("user_b", SID_A, { getToken }));
    expect(client.setAuthCalls).toHaveLength(2);
    expect(await inAct(() => forceFetch(client, 1))).toBe("token-held");
    expect(forcedCalls(getToken)).toBe(0);
  });

  it("after the provider unmounts, a later forced call does not compare with the token handed over before", async () => {
    const { getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    const tab = await mountBridge(makeContext({ getToken }).value, client);
    expect(await handOver(client)).toBe("token-held");
    await tab.unmount();
    expect(await inAct(() => forceFetch(client))).toBe("token-held");
    expect(forcedCalls(getToken)).toBe(0);
  });

  it("keeps the same function while a wait starts, runs and ends, across re-renders, and setAuth is not called again", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    const ctx = makeContext({ getToken });
    const tab = await mountBridge(ctx.value, client);
    await handOver(client);
    const call = track(forceFetch(client));
    await advance(1_000);
    await tab.setContext({ ...ctx.value, localization: { signOut: "during the wait" } });
    state.held = "token-replacement";
    await advance(300);
    expect(call.value()).toBe("token-replacement");
    await tab.setContext({ ...ctx.value, localization: { signOut: "after the wait" } });
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(0);
  });
});

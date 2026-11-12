// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020 TST-0019
// TST-0019: a forced fetchAccessToken never hands Convex the token the provider held when the call began, so Convex is
// never left unauthenticated while the provider is signed in. It resolves with a different token, or with null once the
// provider holds none, and waits until then. The cases run Convex's own AuthenticationManager against the real provider
// (fake fetch, fake timers), or a context the test controls.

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
function controlled(forced: () => Promise<string | null>) {
  const state: { held: string | null } = { held: "token-held" };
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

    // The server refuses t1. Convex asks for a forced token, and the provider's refresh fails.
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

  it("when the refresh keeps failing until the held token's deadline, the provider signs out, the call resolves null and Convex is unauthenticated", async () => {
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
});

describe("a forced fetch's wait", () => {
  it("returns a refreshed token at once, with no wait and no timer left", async () => {
    const { getToken } = controlled(async () => "token-new");
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    const before = vi.getTimerCount();
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe("token-new");
    expect(vi.getTimerCount()).toBe(before);
    expect(getToken.mock.calls).toEqual([[], [{ force: true }]]);
  });

  it("with a real provider, returns the refreshed token at once, with no timer left over", async () => {
    const fresh = makeToken({ ttl: 300 });
    server.current.reply(tokenReply(fresh));
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    const before = vi.getTimerCount();
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe(fresh);
    expect(vi.getTimerCount()).toBe(before);
  });

  it("waits while the provider's token is the held one, and resolves with the token that replaces it, with one forced request in all", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    const call = track(client.fetcher()({ forceRefreshToken: true }));
    await advance(5_000);
    expect(call.settled()).toBe(false);
    state.held = "token-replacement";
    await advance(300);
    expect(call.value()).toBe("token-replacement");
    expect(forcedCalls(getToken)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resolves null, with no timer left, when the provider's token goes null during the wait", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    const call = track(client.fetcher()({ forceRefreshToken: true }));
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
    const wait = track(client.fetcher()({ forceRefreshToken: true }));
    await advance(1_000);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBe("token-held");
    expect(wait.settled()).toBe(false);
    state.held = "token-replacement";
    await advance(300);
    expect(wait.value()).toBe("token-replacement");
  });

  it("shares one wait between two forced calls: one forced request, and both get the same token", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    const fetchToken = client.fetcher();
    const first = track(fetchToken({ forceRefreshToken: true }));
    const second = track(fetchToken({ forceRefreshToken: true }));
    await advance(1_000);
    const third = track(fetchToken({ forceRefreshToken: true }));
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
    const fetchToken = client.fetcher();
    const first = track(fetchToken({ forceRefreshToken: true }));
    const second = track(fetchToken({ forceRefreshToken: true }));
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
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    const call = track(client.fetcher()({ forceRefreshToken: true }));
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
    const call = track(client.fetcher()({ forceRefreshToken: true }));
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
    const call = track(client.fetcher()({ forceRefreshToken: true }));
    await advance(1_000);
    expect(call.settled()).toBe(false);
    await tab.setContext(signedInAs("user_b", SID_A, { getToken }));
    expect(call.settled()).toBe(true);
    expect(call.value()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the same function while a wait starts, runs and ends, across re-renders, and setAuth is not called again", async () => {
    const { state, getToken } = controlled(refreshFailed);
    const client = new StandInClient();
    const ctx = makeContext({ getToken });
    const tab = await mountBridge(ctx.value, client);
    const fetchToken = client.fetcher();
    const call = track(fetchToken({ forceRefreshToken: true }));
    await advance(1_000);
    await tab.setContext({ ...ctx.value, localization: { signOut: "during the wait" } });
    state.held = "token-replacement";
    await advance(300);
    expect(call.value()).toBe("token-replacement");
    await tab.setContext({ ...ctx.value, localization: { signOut: "after the wait" } });
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(0);
    expect(client.setAuthCalls[0]?.fetchToken).toBe(fetchToken);
  });
});

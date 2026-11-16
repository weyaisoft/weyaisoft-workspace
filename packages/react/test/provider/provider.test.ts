// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 TST-0017
// TST-0017: the provider holds the token in memory, refreshes before expiry and shares one refresh across tabs. Every
// case runs with fake timers, a fake lock, a fake channel and a scripted server, and ends with a scan of every place a
// script could read the token later.

import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PROFILE_PARAM, REVERIFIED_PARAM } from "../../src/components/reverify.js";
import { REVERIFY_MARKERS } from "../../src/provider/browser.js";
import { AuthProvider, type AuthProviderProps, useAuthContext } from "../../src/provider/index.js";
import {
  CONFIG,
  type FakeLockManager,
  FakeBroadcastChannel,
  FakeServer,
  SID_A,
  SID_B,
  SIGNED_IN_SECONDS,
  START,
  advance,
  channelLog,
  clearCookies,
  consoleLines,
  expOf,
  expectNoTokenStored,
  forgetTokens,
  inAct,
  installLocks,
  makeToken,
  mount,
  nowSeconds,
  openChannels,
  otherTab,
  removeLocks,
  resetChannels,
  setUat,
  setVisibility,
  settle,
  signedIn,
  tokenReply,
  unmountAll,
} from "./fakes.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UAT_A = `${SIGNED_IN_SECONDS}.${SID_A}`;
const UAT_B = `${SIGNED_IN_SECONDS + 60}.${SID_B}`;
const SID_C = "C".repeat(11) + "c".repeat(11);
const UAT_C = `${SIGNED_IN_SECONDS + 120}.${SID_C}`;
const POST_INIT = { method: "POST", credentials: "same-origin" };

let server: FakeServer;
let locks: FakeLockManager;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  history.replaceState(null, "", "/");
  clearCookies();
  localStorage.clear();
  sessionStorage.clear();
  resetChannels();
  forgetTokens();
  consoleLines.length = 0;
  server = new FakeServer();
  vi.stubGlobal("fetch", server.fetch);
  vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
  locks = installLocks();
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map(String).join(" "));
    });
  }
  setVisibility("visible");
});

afterEach(async () => {
  try {
    expectNoTokenStored();
    expect(consoleLines).toEqual([]);
  } finally {
    await unmountAll();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    removeLocks();
    resetChannels();
    clearCookies();
    Reflect.deleteProperty(document, "visibilityState");
  }
});

describe("start-up", () => {
  it("starts signed in from initialState and makes no request while the token has more than 30 seconds left", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    expect(tab.renders[0]).toMatchObject({ isLoaded: true, isSignedIn: true, userId: "user_a", sessionId: SID_A, identityChanged: false });
    expect(tab.value().user).toEqual({ id: "user_a", name: "Ada Lovelace", picture: null });
    await advance(269_000);
    expect(server.calls).toHaveLength(0);
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    expectNoTokenStored();
  });

  it("refreshes at once when the initial token expires within 30 seconds", async () => {
    const fresh = makeToken({ ttl: 300 });
    server.reply(tokenReply(fresh));
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    expect(server.tokenCalls()).toHaveLength(1);
    expect(server.calls[0]?.at).toBe(START);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("with no initialState and uat naming a session, refreshes at once and signs in", async () => {
    setUat(UAT_A);
    const fresh = makeToken();
    server.reply(tokenReply(fresh));
    const tab = await mount();
    expect(tab.renders[0]).toMatchObject({ isLoaded: false, isSignedIn: false });
    expect(server.tokenCalls()).toHaveLength(1);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: true, userId: "user_a", sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("with no initialState and uat 0, settles signed out with no request", async () => {
    setUat("0");
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null, user: null });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(0);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
  });

  it("with no initialState and no uat cookie, settles signed out with no request", async () => {
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(server.calls).toHaveLength(0);
  });

  it.each([
    ["text with no dot", "abc"],
    ["a session id one character short", `${SIGNED_IN_SECONDS}.${SID_A.slice(1)}`],
    ["a session id one character long", `${SIGNED_IN_SECONDS}.${SID_A}x`],
    ["a character outside base64url", `${SIGNED_IN_SECONDS}.${SID_A.slice(1)}+`],
    ["a leading zero", `0${SIGNED_IN_SECONDS}.${SID_A}`],
    ["signedInSeconds of 0", `0.${SID_A}`],
    ["a sign", `-${SIGNED_IN_SECONDS}.${SID_A}`],
    ["two dots", `${SIGNED_IN_SECONDS}.${SID_A}.x`],
  ])("with no initialState and a malformed uat (%s), settles signed out with no request", async (_label, value) => {
    setUat(value);
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(server.calls).toHaveLength(0);
  });

  it("with no initialState and the uat name appearing twice, settles signed out with no request", async () => {
    history.replaceState(null, "", "/app/page");
    setUat(UAT_A, "/");
    setUat(UAT_B, "/app");
    expect(document.cookie.split("evo_uat=").length - 1).toBe(2);
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(server.calls).toHaveLength(0);
  });

  it("with no initialState and uat naming a session, a transient failure settles signed out, leaves uat alone and does not retry", async () => {
    setUat(UAT_A);
    server.reply({ status: 503, headers: { "Retry-After": "1" } });
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(document.cookie).toContain(`evo_uat=${UAT_A}`);
  });

  it("with initialState signed out and uat naming a session, makes exactly one POST and signs in on success", async () => {
    setUat(UAT_A);
    const fresh = makeToken();
    server.reply(tokenReply(fresh));
    const tab = await mount({ initialState: { state: "signed-out" } });
    expect(tab.renders[0]).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(server.calls).toEqual([expect.objectContaining({ url: "/api/auth/token", init: POST_INIT })]);
    expect(tab.value()).toMatchObject({ isSignedIn: true, sessionId: SID_A });
  });

  it("with initialState signed out and uat naming a session, a transient failure stays signed out with uat untouched and makes no second POST", async () => {
    setUat(UAT_A);
    server.reply({ status: 503 });
    const tab = await mount({ initialState: { state: "signed-out" } });
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    await advance(60_000);
    setVisibility("hidden");
    setVisibility("visible");
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(document.cookie).toContain(`evo_uat=${UAT_A}`);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it("with initialState signed out and uat naming a session, a lost response stays signed out and makes no second POST", async () => {
    setUat(UAT_A);
    server.reply("network-error");
    const tab = await mount({ initialState: { state: "signed-out" } });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(tab.value().isSignedIn).toBe(false);
  });

  it("with initialState signed out and uat naming a session, a 401 settles signed out and broadcasts the sign-out", async () => {
    setUat(UAT_A);
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    const tab = await mount({ initialState: { state: "signed-out" } });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(tab.value().isSignedIn).toBe(false);
    expect(channelLog).toEqual([{ type: "signed-out", sessionId: SID_A }]);
  });

  it("with initialState signed out and uat 0, makes no request", async () => {
    setUat("0");
    await mount({ initialState: { state: "signed-out" } });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(0);
  });

  it("a handshake initialState starts as a signed-out one: exactly one POST when uat names a session", async () => {
    setUat(UAT_A);
    server.reply({ status: 503 });
    const tab = await mount({ initialState: { state: "handshake" } as AuthProviderProps["initialState"] });
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
  });

  it("renders on a server without touching window, document or navigator, and hydrates without a mismatch", async () => {
    const token = makeToken();
    for (const initialState of [signedIn(token), { state: "signed-out" } as const, undefined]) {
      function Show(): string {
        const auth = useAuthContext();
        return `${auth.isLoaded}:${auth.isSignedIn}:${auth.userId ?? "-"}`;
      }
      const element = createElement(AuthProvider, { initialState, publicConfig: CONFIG }, createElement(Show));

      // Render with every browser surface the provider uses made to throw.
      Object.defineProperty(document, "cookie", { configurable: true, get: () => { throw new Error("document.cookie read during render"); } });
      Object.defineProperty(navigator, "locks", { configurable: true, get: () => { throw new Error("navigator.locks read during render"); } });
      const replace = vi.spyOn(history, "replaceState");
      vi.stubGlobal("BroadcastChannel", function () { throw new Error("BroadcastChannel opened during render"); });
      let html: string;
      try {
        html = renderToString(element);
      } finally {
        Reflect.deleteProperty(document, "cookie");
        locks = installLocks();
        vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
      }
      expect(replace).not.toHaveBeenCalled();
      expect(server.calls).toHaveLength(0);

      const container = document.createElement("div");
      container.innerHTML = html;
      document.body.append(container);
      const recoverable: unknown[] = [];
      let root: ReturnType<typeof hydrateRoot> | undefined;
      await act(async () => {
        root = hydrateRoot(container, element, { onRecoverableError: (error) => recoverable.push(error) });
      });
      await settle();
      expect(recoverable).toEqual([]);
      await act(async () => root?.unmount());
      container.remove();
    }
  });
});

describe("scheduled refresh", () => {
  it("makes one POST 30 seconds before exp and none before", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const fresh = makeToken({ ttl: 600 });
    server.reply(tokenReply(fresh));
    await advance(269_999);
    expect(server.calls).toHaveLength(0);
    await advance(1);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({ url: "/api/auth/token", at: (expOf(token) - 30) * 1000, lockHeld: true });
    expect(server.calls[0]?.init).toStrictEqual(POST_INIT);
    expect(locks.names).toEqual(["evo-auth-refresh"]);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
    expect(channelLog).toEqual([{ type: "token", accessToken: fresh }]);
    expectNoTokenStored();
    // The next refresh is timed from when the new token arrived: received at 270 seconds with a 600-second life, it is
    // due 30 seconds before its deadline, at 840 seconds.
    server.reply(tokenReply(makeToken({ ttl: 900 })));
    await advance((840 - 270) * 1000 - 1);
    expect(server.calls).toHaveLength(1);
    await advance(1);
    expect(server.calls).toHaveLength(2);
  });

  it("checks again when the tab becomes visible", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const fresh = makeToken({ ttl: 300 });
    server.reply(tokenReply(fresh));
    // A hidden tab's timers were throttled: the clock moved on and no timer ran.
    vi.setSystemTime(START + 280_000);
    setVisibility("hidden");
    await settle();
    expect(server.calls).toHaveLength(0);
    setVisibility("visible");
    await settle();
    expect(server.calls).toHaveLength(1);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("a visible check with more than 30 seconds left makes no request", async () => {
    await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    vi.setSystemTime(START + 200_000);
    setVisibility("hidden");
    setVisibility("visible");
    await settle();
    expect(server.calls).toHaveLength(0);
  });
});

describe("one refresh across tabs", () => {
  it("two providers sharing one lock and one channel make one network call and both hold the new token", async () => {
    const token = makeToken({ ttl: 60 });
    const first = await mount({ initialState: signedIn(token) });
    const second = await mount({ initialState: signedIn(token) });
    const held = server.hold();
    await advance(30_000);
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.lockHeld).toBe(true);
    const fresh = makeToken({ ttl: 300 });
    held.resolve(tokenReply(fresh));
    await settle();
    await advance(1_000);
    expect(server.calls).toHaveLength(1);
    expect(server.maxInFlight).toBe(1);
    expect(await inAct(() => first.value().getToken())).toBe(fresh);
    expect(await inAct(() => second.value().getToken())).toBe(fresh);
    expect(locks.names.every((name) => name === "evo-auth-refresh")).toBe(true);
    expectNoTokenStored();
  });

  it("posts only while holding the evo-auth-refresh lock", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    server.reply(tokenReply(makeToken()));
    await inAct(() => tab.value().getToken({ force: true }));
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.lockHeld).toBe(true);
    expect(locks.names).toEqual(["evo-auth-refresh"]);
  });

  it("inside the lock, a fresher token broadcast meanwhile is taken instead of posting", async () => {
    const token = makeToken({ ttl: 60 });
    await mount({ initialState: signedIn(token) });
    // Another tab holds the lock; this tab's refresh waits for it.
    let release!: () => void;
    const holding = locks.request("evo-auth-refresh", () => new Promise<void>((resolve) => (release = resolve)));
    await advance(30_000);
    expect(server.calls).toHaveLength(0);
    const fresh = makeToken({ ttl: 300 });
    otherTab().postMessage({ type: "token", accessToken: fresh });
    release();
    await holding;
    await settle();
    expect(server.calls).toHaveLength(0);
  });

  it("without Web Locks a tab keeps one flight: concurrent refresh triggers share one POST", async () => {
    removeLocks();
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]?.lockHeld).toBeNull();
    const waits = [tab.value().getToken(), tab.value().getToken(), tab.value().getToken({ force: true })];
    setVisibility("hidden");
    setVisibility("visible");
    await settle();
    expect(server.calls).toHaveLength(1);
    const fresh = makeToken();
    held.resolve(tokenReply(fresh));
    expect(await inAct(() => Promise.all(waits))).toEqual([fresh, fresh, fresh]);
    expect(server.calls).toHaveLength(1);
    expect(server.maxInFlight).toBe(1);
  });
});

describe("failures", () => {
  it("a 401 ends signed out, broadcasts the sign-out and never sends a second request", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    await advance(270_000);
    expect(server.calls).toHaveLength(1);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null, user: null, identityChanged: false });
    expect(channelLog).toEqual([{ type: "signed-out", sessionId: SID_A }]);
    await advance(3_600_000);
    setVisibility("hidden");
    setVisibility("visible");
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it("reads a refused refresh's body to its end, a 503 and the 401 after it, so neither request stays open", async () => {
    // A browser counts a fetch whose body nobody reads as still loading; on the Convex stack the relayed 401 then never
    // finishes for the page.
    const answered: Response[] = [];
    const scripted = server.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await scripted(input, init);
      answered.push(response);
      return response;
    });
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    server.reply({ status: 503, body: { error: "unavailable" } }, { status: 401, body: { error: "invalid_refresh" } });
    await advance(272_000);
    expect(tab.value().isSignedIn).toBe(false);
    expect(answered.map((response) => [response.status, response.bodyUsed])).toEqual([
      [503, true],
      [401, true],
    ]);
  });

  it("429 and 503 retry with backoff 1, 2, 4, 8, 16, 30, 30 seconds while the current token still works", async () => {
    const token = makeToken({ ttl: 600 });
    const tab = await mount({ initialState: signedIn(token) });
    const fresh = makeToken({ ttl: 600 });
    server.reply({ status: 503 }, { status: 429 }, { status: 503 }, { status: 429 }, { status: 503 }, { status: 503 }, { status: 503 }, tokenReply(fresh));
    // force resolves after the first attempt with the still-valid token: a transient failure never rejects.
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBe(token);
    for (const elapsed of [1, 3, 7, 15, 31, 61]) {
      await advance(elapsed * 1000 - (Date.now() - START) - 1);
      expect(await inAct(() => tab.value().getToken())).toBe(token);
      await advance(1);
    }
    await advance(30_000);
    const at = server.calls.map((call) => (call.at - START) / 1000);
    expect(at).toEqual([0, 1, 3, 7, 15, 31, 61, 91]);
    expect(at.slice(1).map((t, i) => t - (at[i] as number))).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(server.calls.every((call) => call.lockHeld === true)).toBe(true);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
    expect(tab.value().isSignedIn).toBe(true);
  });

  it("waits at least a Retry-After given in whole seconds and ignores any other form", async () => {
    const token = makeToken({ ttl: 600 });
    const tab = await mount({ initialState: signedIn(token) });
    server.reply(
      { status: 429, headers: { "Retry-After": "10" } },
      { status: 503, headers: { "Retry-After": "abc" } },
      { status: 503, headers: { "Retry-After": "0" } },
      { status: 429, headers: { "Retry-After": "86401" } },
      { status: 503, headers: { "Retry-After": "3" } },
      { status: 503, headers: { "Retry-After": "1.5" } },
      tokenReply(makeToken({ ttl: 600 })),
    );
    await inAct(() => tab.value().getToken({ force: true }));
    await advance(120_000);
    expect(server.calls.map((call) => (call.at - START) / 1000)).toEqual([0, 10, 12, 16, 24, 40, 70]);
  });

  it("a Retry-After longer than the token's remaining life stops the retries and no other trigger posts sooner", async () => {
    setUat(UAT_A);
    const token = makeToken({ ttl: 120 });
    const tab = await mount({ initialState: signedIn(token) });
    server.reply({ status: 429, headers: { "Retry-After": "200" } });
    await inAct(() => tab.value().getToken({ force: true }));
    setVisibility("hidden");
    setVisibility("visible");
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBe(token);
    await advance(100_000);
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    await advance(20_000);
    expect(server.calls).toHaveLength(1);
    expect(tab.value().isSignedIn).toBe(false);
  });

  it("when the token expires during the retries the tab is signed out, getToken resolves null and uat is untouched", async () => {
    setUat(UAT_A);
    const token = makeToken({ ttl: 40 });
    const tab = await mount({ initialState: signedIn(token) });
    server.reply(...Array.from({ length: 10 }, () => ({ status: 503 })));
    await advance(39_000);
    expect(server.calls.map((call) => (call.at - START) / 1000)).toEqual([10, 11, 13, 17, 25]);
    expect(tab.value().isSignedIn).toBe(true);
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    await advance(1_000);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null });
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(document.cookie).toContain(`evo_uat=${UAT_A}`);
    expect(channelLog).toEqual([]);
    setVisibility("hidden");
    setVisibility("visible");
    await advance(3_600_000);
    expect(server.calls).toHaveLength(5);
  });

  it("after expiring during the retries, a sibling's refresh of the same session is adopted", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 40 })) });
    server.reply(...Array.from({ length: 10 }, () => ({ status: 503 })));
    await advance(40_000);
    expect(tab.value().isSignedIn).toBe(false);
    const fresh = makeToken({ ttl: 300 });
    otherTab().postMessage({ type: "token", accessToken: fresh });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("a lost response (the fetch rejects) is retried and succeeds", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const fresh = makeToken();
    server.reply("network-error", tokenReply(fresh));
    await advance(270_000);
    expect(server.calls).toHaveLength(1);
    await advance(1_000);
    expect(server.calls.map((call) => (call.at - START) / 1000)).toEqual([270, 271]);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
    expect(tab.value().isSignedIn).toBe(true);
  });

  it("a 200 whose accessToken does not decode is a transient failure, never a signed-in state", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const fresh = makeToken();
    const payload = (claims: object): string => `${token.split(".")[0]}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2ln`;
    const noIat = payload({ sub: "user_a", sid: SID_A, exp: expOf(token) + 600 });
    const noSid = payload({ sub: "user_b", iat: expOf(token), exp: expOf(token) + 600 });
    server.reply(
      { status: 200, body: { accessToken: noIat } },
      { status: 200, body: { accessToken: "not-a-token" } },
      { status: 200, body: { accessToken: noSid } },
      { status: 200, body: "text" },
      tokenReply(fresh),
    );
    await advance(270_000);
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    expect(tab.value().userId).toBe("user_a");
    await advance(15_000);
    expect(server.calls.map((call) => (call.at - START) / 1000)).toEqual([270, 271, 273, 277, 285]);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });
});

describe("clock skew", () => {
  /** Queues replies that each mint a token, when its request arrives, on a server clock skew seconds off the browser's. */
  function mintOnServer(count: number, skew: number, ttl = 300): string[] {
    const minted: string[] = [];
    for (let i = 0; i < count; i++) {
      server.reply(() => {
        const token = makeToken({ ttl, skew });
        minted.push(token);
        return tokenReply(token);
      });
    }
    return minted;
  }

  const elapsed = (): number => Date.now() - START;
  const callTimes = (): number[] => server.calls.map((call) => (call.at - START) / 1000);

  it.each([
    ["280 seconds behind", -280, 300],
    ["280 seconds ahead of", 280, 300],
    ["1,000 seconds (more than a token's life) ahead of", 1_000, 300],
    ["45 seconds behind", -45, 60],
    ["45 seconds ahead of", 45, 60],
  ])("with the server's clock %s the browser's and %i-second tokens, one POST per (life - 30 s), each token returned while live", async (_label, skew, ttl) => {
    setUat(UAT_A);
    const minted = mintOnServer(5, skew, ttl);
    const tab = await mount();
    expect(server.calls).toHaveLength(1);
    await advance(1_000);
    expect(server.calls).toHaveLength(1);
    const period = ttl - 30;
    for (const life of [0, 1, 2]) {
      await advance((life + 1) * period * 1000 - elapsed() - 1);
      expect(server.calls).toHaveLength(life + 1);
      expect(await inAct(() => tab.value().getToken())).toBe(minted[life]);
      await advance(1);
      expect(server.calls).toHaveLength(life + 2);
      expect(await inAct(() => tab.value().getToken())).toBe(minted[life + 1]);
    }
    expect(callTimes()).toEqual([0, period, 2 * period, 3 * period]);
  });

  it("with the browser's clock further ahead than a token's life, a refresh still leaves a usable token", async () => {
    setUat(UAT_A);
    const minted = mintOnServer(2, -1_000);
    const tab = await mount();
    expect(tab.value().isSignedIn).toBe(true);
    expect(await inAct(() => tab.value().getToken())).toBe(minted[0]);
    await advance(269_000);
    expect(await inAct(() => tab.value().getToken())).toBe(minted[0]);
    expect(server.calls).toHaveLength(1);
  });

  it("a token whose life is under 30 seconds does not loop: timer refreshes come at least 5 seconds apart and the token stays usable", async () => {
    mintOnServer(20, 0, 20);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    await advance(1_000);
    expect(server.calls).toHaveLength(1);
    await advance(58_000);
    expect(callTimes()).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
    expect(tab.value().isSignedIn).toBe(true);
    expect(await inAct(() => tab.value().getToken())).not.toBeNull();
  });

  it.each([
    ["+280", -280],
    ["-280", 280],
  ])("a broadcast delivered late to a tab that has learnt an offset of %s seconds is live exactly until its real expiry", async (_label, skew) => {
    setUat(UAT_A);
    mintOnServer(1, skew);
    server.reply(...Array.from({ length: 20 }, () => ({ status: 503 })));
    const tab = await mount();
    await advance(250_000);
    // Another tab's token, minted 100 seconds ago on the server's clock and delivered now: it expires at 450 seconds.
    const late = makeToken({ ttl: 300, skew: skew - 100 });
    otherTab().postMessage({ type: "token", accessToken: late });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(late);
    await advance(449_000 - elapsed());
    expect(await inAct(() => tab.value().getToken())).toBe(late);
    await advance(1_000);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(tab.value().isSignedIn).toBe(false);
    // Its own refresh ran 30 seconds before that expiry, and failed.
    expect(callTimes()[1]).toBe(420);
  });

  it("a signed-out tab with no offset and a clock 280 seconds ahead adopts a broadcast, makes one POST, then none until the new token is due", async () => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    mintOnServer(3, -280);
    setUat(UAT_A);
    otherTab().postMessage({ type: "token", accessToken: makeToken({ ttl: 300, skew: -280 }) });
    await settle();
    expect(tab.value().isSignedIn).toBe(true);
    expect(callTimes()).toEqual([0]);
    await advance(269_000);
    expect(callTimes()).toEqual([0]);
    await advance(1_000);
    expect(callTimes()).toEqual([0, 270]);
  });

  it.each([
    ["ahead of the server's: one early refresh at load", -280, [0, 270]],
    ["behind the server's: no early refresh, and the token is not held past now plus its life", 280, [270]],
  ])("with the browser's clock 280 seconds %s", async (_label, skew, times) => {
    const initial = makeToken({ ttl: 300, skew });
    mintOnServer(2, skew);
    await mount({ initialState: signedIn(initial) });
    await advance(299_000);
    expect(callTimes()).toEqual(times);
  });
});

describe("broadcasts delivered late", () => {
  it("a broadcast token minted 280 seconds before it arrives is not returned after its real expiry and does not stop the tab's own refresh", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    server.reply(...Array.from({ length: 20 }, () => ({ status: 503 })));
    // The tab was frozen for 290 seconds; the message queued meanwhile arrives when it resumes.
    vi.setSystemTime(START + 290_000);
    const late = makeToken({ ttl: 300, skew: -280 });
    otherTab().postMessage({ type: "token", accessToken: late });
    await settle();
    expect(server.calls[0]?.at).toBe(START + 290_000);
    expect(await inAct(() => tab.value().getToken())).toBe(late);
    await advance(19_000);
    expect(await inAct(() => tab.value().getToken())).toBe(late);
    await advance(1_000);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(tab.value().isSignedIn).toBe(false);
  });

  it.each([
    ["older first", true],
    ["newer first", false],
  ])("after a 600-second freeze, an expired older broadcast and a live newer one in the same millisecond leave the newer one held (%s)", async (_label, olderFirst) => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    vi.setSystemTime(START + 600_000);
    const older = makeToken({ ttl: 300, skew: -350 });
    const newer = makeToken({ ttl: 300, skew: -10 });
    const peer = otherTab();
    for (const token of olderFirst ? [older, newer] : [newer, older]) peer.postMessage({ type: "token", accessToken: token });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(newer);
    expect(server.calls).toHaveLength(0);
  });

  it("after a 600-second freeze with neither queued broadcast live, the tab's overdue refresh still makes its POST on resume", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    setVisibility("hidden");
    vi.setSystemTime(START + 600_000);
    const peer = otherTab();
    peer.postMessage({ type: "token", accessToken: makeToken({ ttl: 300, skew: -400 }) });
    peer.postMessage({ type: "token", accessToken: makeToken({ ttl: 300, skew: -350 }) });
    await settle();
    expect(server.calls).toHaveLength(0);
    const fresh = makeToken({ ttl: 300 });
    server.reply(tokenReply(fresh));
    setVisibility("visible");
    await settle();
    expect(server.calls.map((call) => call.at)).toEqual([START + 600_000]);
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("an expired broadcast for its own session does not sign an expired tab back in", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 40 })) });
    server.reply(...Array.from({ length: 10 }, () => ({ status: 503 })));
    await advance(40_000);
    expect(tab.value().isSignedIn).toBe(false);
    expect(server.calls).toHaveLength(5);
    otherTab().postMessage({ type: "token", accessToken: makeToken({ ttl: 300, skew: -400 }) });
    await settle();
    await advance(60_000);
    expect(tab.value().isSignedIn).toBe(false);
    expect(server.calls).toHaveLength(5);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
  });

  it("of two tokens with the same exp, the held one is kept", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    otherTab().postMessage({ type: "token", accessToken: makeToken({ ttl: 300 }) });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(token);
  });

  it("fresher means a later exp, even when the later token's deadline is not later", async () => {
    setUat(UAT_A);
    const held = server.hold();
    const tab = await mount();
    // The own POST's response takes 2 seconds: the offset learnt is 2 seconds, and its token's deadline is 302 s.
    const own = makeToken({ ttl: 300 });
    await advance(2_000);
    held.resolve(tokenReply(own));
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(own);
    // A sibling's token, minted now with a 299-second life: exp 301 s, a second later than own's, deadline 301 s.
    const sibling = makeToken({ ttl: 299 });
    otherTab().postMessage({ type: "token", accessToken: sibling });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(sibling);
  });
});

describe("broadcast adoption", () => {
  it("a signed-in tab ignores a broadcast token for another user", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    otherTab().postMessage({ type: "token", accessToken: makeToken({ sub: "user_b", sid: SID_A, ttl: 600 }) });
    await settle();
    expect(tab.value()).toMatchObject({ userId: "user_a", sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    server.reply(tokenReply(makeToken()));
    await advance(270_000);
    expect(server.calls).toHaveLength(1);
  });

  it("a signed-in tab ignores a broadcast token for the same user's other session", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    otherTab().postMessage({ type: "token", accessToken: makeToken({ sub: "user_a", sid: SID_B, ttl: 600 }) });
    await settle();
    expect(tab.value().sessionId).toBe(SID_A);
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    server.reply(tokenReply(makeToken()));
    await advance(270_000);
    expect(server.calls).toHaveLength(1);
  });

  it("a signed-in tab adopts a fresher broadcast token for its own user and session and skips its own refresh", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const fresh = makeToken({ ttl: 600 });
    otherTab().postMessage({ type: "token", accessToken: fresh });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
    await advance(300_000);
    expect(server.calls).toHaveLength(0);
  });

  it("a signed-in tab ignores an older or expired broadcast token for its own session", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const peer = otherTab();
    peer.postMessage({ type: "token", accessToken: makeToken({ ttl: 100 }) });
    peer.postMessage({ type: "token", accessToken: makeToken({ ttl: 300, skew: -400 }) });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(token);
  });

  it("a signed-out tab adopts a broadcast only when the session named in uat has changed", async () => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    const peer = otherTab();
    peer.postMessage({ type: "token", accessToken: makeToken({ sid: SID_A }) });
    await settle();
    expect(tab.value().isSignedIn).toBe(false);
    // Another tab signed in: uat now names SID_A. A token for a session uat does not name is still ignored.
    setUat(UAT_A);
    peer.postMessage({ type: "token", accessToken: makeToken({ sub: "user_b", sid: SID_B }) });
    await settle();
    expect(tab.value().isSignedIn).toBe(false);
    const fresh = makeToken({ sid: SID_A });
    peer.postMessage({ type: "token", accessToken: fresh });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a", sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
    expect(server.calls).toHaveLength(0);
  });

  it("a signed-out tab whose uat still names the session it started with ignores that session's broadcast", async () => {
    setUat(UAT_A);
    server.reply({ status: 503 });
    const tab = await mount({ initialState: { state: "signed-out" } });
    const peer = otherTab();
    peer.postMessage({ type: "token", accessToken: makeToken({ sid: SID_A }) });
    await settle();
    expect(tab.value().isSignedIn).toBe(false);
    setUat(UAT_B);
    peer.postMessage({ type: "token", accessToken: makeToken({ sub: "user_b", sid: SID_B }) });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_b", sessionId: SID_B });
    expect(server.calls).toHaveLength(1);
  });

  it("a malformed broadcast is ignored", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const fresh = makeToken({ ttl: 600 });
    const peer = otherTab();
    for (const message of [
      null,
      "token",
      [fresh],
      { type: "token" },
      { type: "token", accessToken: 42 },
      { type: "token", accessToken: "not.a.token" },
      { type: "token", accessToken: `${fresh}x!` },
      { type: "token", accessToken: fresh, extra: true },
      { type: "Token", accessToken: fresh },
      { accessToken: fresh, kind: "token" },
      { type: "signed-out" },
      { type: "signed-out", sessionId: 7 },
      { type: "signed-out", sessionId: SID_A, reason: "x" },
    ]) {
      peer.postMessage(message);
    }
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a", sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    expect(server.calls).toHaveLength(0);
  });

  it("a sign-out broadcast for the tab's session clears the token without a request or a navigation", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    otherTab().postMessage({ type: "signed-out", sessionId: SID_A });
    await settle();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, identityChanged: false });
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    await advance(3_600_000);
    expect(server.calls).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it("a sign-out broadcast for another session is ignored", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    otherTab().postMessage({ type: "signed-out", sessionId: SID_B });
    await settle();
    expect(await inAct(() => tab.value().getToken())).toBe(token);
  });
});

describe("a refresh answering with another identity", () => {
  /** A tab signed in as user_a whose own refresh is answered with user_b's token, which it discards. */
  async function discarded(): Promise<Awaited<ReturnType<typeof mount>>> {
    setUat(UAT_A);
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    // Another tab signed out and signed in as user_b: uat now names user_b's session.
    setUat(UAT_B);
    held.resolve(tokenReply(makeToken({ sub: "user_b", sid: SID_B, ttl: 300 })));
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: false, identityChanged: true });
    return tab;
  }

  it("same user, new session: each tab adopts its own refresh result and its sessionId changes", async () => {
    const token = makeToken({ ttl: 60 });
    const first = await mount({ initialState: signedIn(token) });
    const second = await mount({ initialState: signedIn(token) });
    // The same user signed in again in another tab: uat names a new session.
    setUat(UAT_B);
    const freshFirst = makeToken({ sid: SID_B, ttl: 300 });
    const freshSecond = makeToken({ sid: SID_B, ttl: 300 });
    server.reply(tokenReply(freshFirst), tokenReply(freshSecond));
    await advance(30_000);
    // The second tab ignores the first one's broadcast (another sid) and refreshes for itself, after it, in the lock.
    expect(server.calls).toHaveLength(2);
    expect(server.calls.every((call) => call.lockHeld === true)).toBe(true);
    expect(server.maxInFlight).toBe(1);
    for (const tab of [first, second]) {
      expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a", sessionId: SID_B, identityChanged: false });
    }
    expect(await inAct(() => first.value().getToken())).toBe(freshFirst);
    expect(await inAct(() => second.value().getToken())).toBe(freshSecond);
    expect(channelLog).toEqual([
      { type: "token", accessToken: freshFirst },
      { type: "token", accessToken: freshSecond },
    ]);
  });

  it("a different user's token is discarded: signed out, identityChanged, no broadcast, no second POST, cookies untouched, the token kept nowhere", async () => {
    setUat(UAT_A);
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    expect(server.calls).toHaveLength(1);
    const waiting = tab.value().getToken();
    setUat(UAT_B);
    const cookies = document.cookie;
    held.resolve(tokenReply(makeToken({ sub: "user_b", sid: SID_B, ttl: 300 })));
    expect(await inAct(() => waiting)).toBeNull();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null, sessionId: null, user: null, identityChanged: true });
    expect(channelLog).toEqual([]);
    expect(document.cookie).toBe(cookies);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    setVisibility("hidden");
    setVisibility("visible");
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(channelLog).toEqual([]);
    expect(document.cookie).toBe(cookies);
    expectNoTokenStored();
  });

  it("two signed-in tabs sharing the lock each discard the other user's token from their own refresh and broadcast nothing", async () => {
    const token = makeToken({ ttl: 60 });
    const first = await mount({ initialState: signedIn(token) });
    const second = await mount({ initialState: signedIn(token) });
    setUat(UAT_B);
    server.reply(tokenReply(makeToken({ sub: "user_b", sid: SID_B })), tokenReply(makeToken({ sub: "user_b", sid: SID_B })));
    await advance(30_000);
    expect(server.calls).toHaveLength(2);
    expect(server.calls.every((call) => call.lockHeld === true)).toBe(true);
    expect(server.maxInFlight).toBe(1);
    for (const tab of [first, second]) {
      expect(tab.value()).toMatchObject({ isSignedIn: false, identityChanged: true });
      expect(await inAct(() => tab.value().getToken())).toBeNull();
    }
    expect(channelLog).toEqual([]);
    await advance(3_600_000);
    expect(server.calls).toHaveLength(2);
  });

  it("a signed-out tab adopts a different user's token from its own POST, with identityChanged false", async () => {
    setUat(UAT_B);
    const other = makeToken({ sub: "user_b", sid: SID_B });
    server.reply(tokenReply(other));
    const tab = await mount({ initialState: { state: "signed-out" } });
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_b", sessionId: SID_B, identityChanged: false });
    expect(await inAct(() => tab.value().getToken())).toBe(other);
  });

  it("identityChanged stays true across a later refresh, after the tab's original user is adopted again", async () => {
    const tab = await discarded();
    // The original user signed back in in another tab, which broadcasts its token.
    setUat(UAT_C);
    const back = makeToken({ sid: SID_C, ttl: 60 });
    otherTab().postMessage({ type: "token", accessToken: back });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a", sessionId: SID_C, identityChanged: true });
    expect(await inAct(() => tab.value().getToken())).toBe(back);
    const fresh = makeToken({ sid: SID_C, ttl: 300 });
    server.reply(tokenReply(fresh));
    await advance(30_000);
    expect(server.calls).toHaveLength(2);
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a", identityChanged: true });
    expect(await inAct(() => tab.value().getToken())).toBe(fresh);
  });

  it("after the discard, a later refresh answered by another user again is discarded and the flag stays true", async () => {
    const tab = await discarded();
    setUat(UAT_C);
    otherTab().postMessage({ type: "token", accessToken: makeToken({ sid: SID_C, ttl: 60 }) });
    await settle();
    expect(tab.value().isSignedIn).toBe(true);
    const posted = channelLog.length;
    server.reply(tokenReply(makeToken({ sub: "user_c", sid: SID_C })));
    await advance(30_000);
    expect(server.calls).toHaveLength(2);
    expect(tab.value()).toMatchObject({ isSignedIn: false, identityChanged: true });
    expect(channelLog).toHaveLength(posted);
  });

  it("after the discard, no other user's token signs the tab in: not a broadcast and not getToken({ force })", async () => {
    const tab = await discarded();
    // user_b's session changes again and its tab broadcasts: the uat rule alone would adopt this.
    setUat(UAT_C);
    otherTab().postMessage({ type: "token", accessToken: makeToken({ sub: "user_b", sid: SID_C, ttl: 300 }) });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: false, identityChanged: true });
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
  });
});

describe("getToken", () => {
  it("returns the current token without waiting when it has more than 30 seconds left", async () => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    expect(server.calls).toHaveLength(0);
  });

  it("waits for the refresh in flight when the token is within 30 seconds of expiry", async () => {
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    let resolved: string | null | undefined;
    const pending = tab.value().getToken().then((value) => (resolved = value));
    await settle();
    expect(resolved).toBeUndefined();
    const fresh = makeToken();
    held.resolve(tokenReply(fresh));
    await inAct(() => pending);
    expect(resolved).toBe(fresh);
    expect(server.calls).toHaveLength(1);
  });

  it("with force, refreshes through the lock and resolves the new token", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const fresh = makeToken();
    server.reply(tokenReply(fresh));
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBe(fresh);
    expect(server.calls).toEqual([expect.objectContaining({ url: "/api/auth/token", lockHeld: true })]);
  });

  it("resolves null when signed out, with or without force, and makes no request", async () => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(0);
  });

  it("signed out, force refreshes once uat names a new session, a sign-in finished on this page, and adopts and broadcasts the token", async () => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    // State U1 after sign-up: the completion set the cookies, and the page has not loaded again (section 15 P5).
    setUat(UAT_A);
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    expect(server.calls).toHaveLength(0);
    const fresh = makeToken({ ttl: 300 });
    server.reply(tokenReply(fresh));
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBe(fresh);
    expect(server.calls).toEqual([expect.objectContaining({ url: "/api/auth/token", lockHeld: true })]);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: true, userId: "user_a", sessionId: SID_A });
    expect(channelLog).toEqual([{ type: "token", accessToken: fresh }]);
  });

  it("signed out, a forced refresh for a new session that is refused leaves the tab signed out, and a second forced call makes no request", async () => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    setUat(UAT_A);
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    // The refusal recorded the session uat names, so it no longer counts as new (section 15 "P5 as built").
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it.each([
    ["a lost response", "network-error" as const],
    ["rate_limited", { status: 429, headers: { "Retry-After": "60" }, body: { error: "rate_limited" } }],
  ])("signed out, after %s on a forced refresh for a new session, each later forced call makes exactly one request and none comes without a call", async (_label, failure) => {
    const tab = await mount({ initialState: { state: "signed-out" } });
    setUat(UAT_A);
    server.reply(failure, failure, failure);
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(1);
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(2);
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(server.calls).toHaveLength(3);
    await advance(3_600_000);
    expect(server.calls).toHaveLength(3);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
  });

  it("called before a page with no initialState has settled, waits for the start-up refresh", async () => {
    setUat(UAT_A);
    const held = server.hold();
    const tab = await mount();
    const pending = tab.value().getToken();
    const fresh = makeToken();
    held.resolve(tokenReply(fresh));
    expect(await inAct(() => pending)).toBe(fresh);
  });

  it("refuses options that are not { force: boolean }", async () => {
    const tab = await mount({ initialState: signedIn(makeToken()) });
    await expect(inAct(() => tab.value().getToken({ force: "yes" } as never))).rejects.toThrow(/options\.force/);
    await expect(inAct(() => tab.value().getToken("force" as never))).rejects.toThrow(/options must be an object/);
  });
});

describe("sign-out", () => {
  it("posts to /signout, clears the token, broadcasts and navigates to afterSignOutUrl", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    server.reply({ status: 200, body: {} });
    await inAct(() => tab.value().signOut());
    expect(server.calls).toEqual([expect.objectContaining({ url: "/api/auth/signout" })]);
    expect(server.calls[0]?.init).toStrictEqual(POST_INIT);
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false, userId: null });
    expect(channelLog).toEqual([{ type: "signed-out", sessionId: SID_A }]);
    expect(assign).toHaveBeenCalledExactlyOnceWith("/goodbye");
    expect(await inAct(() => tab.value().getToken())).toBeNull();
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
  });

  it("forgets the address an email sign-in kept for the link's page, so it does not linger on a shared computer", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    localStorage.setItem("evo-auth:email-address", JSON.stringify({ address: "maren.holloway@example.test", until: Date.now() + 600_000 }));
    server.reply({ status: 200, body: {} });
    await inAct(() => tab.value().signOut());
    expect(localStorage.getItem("evo-auth:email-address")).toBeNull();
  });

  it.each([
    ["the server answers 500", { status: 500 } as const, /answered 500/],
    ["the request fails", "network-error" as const, /did not reach the server/],
  ])("when %s, keeps the state and rejects", async (_label, reply, message) => {
    const token = makeToken({ ttl: 300 });
    const tab = await mount({ initialState: signedIn(token) });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    server.reply(reply);
    await expect(inAct(() => tab.value().signOut())).rejects.toThrow(message);
    expect(tab.value()).toMatchObject({ isSignedIn: true, userId: "user_a" });
    expect(await inAct(() => tab.value().getToken())).toBe(token);
    expect(channelLog).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("TST-0231: signingOut", () => {
  it("is true only after this tab's own sign-out has its 200, already in the first render that shows signed out, and stays true", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    expect(tab.value()).toMatchObject({ isSignedIn: true, signingOut: false });
    const held = server.hold();
    const pending = tab.value().signOut();
    await settle();
    // The request is out and not answered: nothing has changed yet.
    expect(tab.value()).toMatchObject({ isSignedIn: true, signingOut: false });
    held.resolve({ status: 200, body: {} });
    await inAct(() => pending);
    const signedOutRenders = tab.renders.filter((render) => !render.isSignedIn);
    expect(signedOutRenders.length).toBeGreaterThan(0);
    expect(signedOutRenders.every((render) => render.signingOut)).toBe(true);
    expect(tab.renders.filter((render) => render.isSignedIn).every((render) => !render.signingOut)).toBe(true);
    await advance(3_600_000);
    expect(tab.value()).toMatchObject({ isSignedIn: false, signingOut: true });
  });

  it.each([
    ["the server answers 500", { status: 500 } as const],
    ["the request fails", "network-error" as const],
  ])("stays false when the sign-out is refused because %s", async (_label, reply) => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    server.reply(reply);
    await expect(inAct(() => tab.value().signOut())).rejects.toThrow();
    expect(tab.value()).toMatchObject({ isSignedIn: true, signingOut: false });
    expect(tab.renders.every((render) => !render.signingOut)).toBe(true);
  });

  it("markSigningOut (UserProfile's delete, review 19 section 16 R3) sets it while signed in, and the 401 that then signs the tab out keeps it", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(tab.value()).toMatchObject({ isSignedIn: true, signingOut: false });
    await inAct(async () => tab.value().markSigningOut());
    expect(tab.value()).toMatchObject({ isSignedIn: true, signingOut: true });
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    expect(await inAct(() => tab.value().getToken({ force: true }))).toBeNull();
    expect(tab.value()).toMatchObject({ isSignedIn: false, signingOut: true });
    const signedOutRenders = tab.renders.filter((render) => !render.isSignedIn);
    expect(signedOutRenders.length).toBeGreaterThan(0);
    expect(signedOutRenders.every((render) => render.signingOut)).toBe(true);
  });

  it("stays false after another tab's sign-out broadcast", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    otherTab().postMessage({ type: "signed-out", sessionId: SID_A });
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: false, signingOut: false });
    expect(tab.renders.every((render) => !render.signingOut)).toBe(true);
  });

  it("stays false after a refresh is refused with a 401", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    await advance(270_000);
    expect(tab.value()).toMatchObject({ isSignedIn: false, signingOut: false });
    expect(tab.renders.every((render) => !render.signingOut)).toBe(true);
  });

  it("stays false after an identity change", async () => {
    setUat(UAT_A);
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    setUat(UAT_B);
    held.resolve(tokenReply(makeToken({ sub: "user_b", sid: SID_B, ttl: 300 })));
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: false, identityChanged: true, signingOut: false });
    expect(tab.renders.every((render) => !render.signingOut)).toBe(true);
  });
});

describe("the loop-guard marker", () => {
  it("is removed on mount with replaceState, keeping the path, the other parameters, the fragment and history.state", async () => {
    const state = { scroll: 120 };
    history.pushState(state, "", "/app/page?a=1&evo_hs=1&b=x%20y+z&evo_hs=2#frag?evo_hs=1");
    const length = history.length;
    const replace = vi.spyOn(history, "replaceState");
    const push = vi.spyOn(history, "pushState");
    await mount({ initialState: { state: "signed-out" } });
    expect(replace).toHaveBeenCalledExactlyOnceWith(state, "", "/app/page?a=1&b=x%20y+z#frag?evo_hs=1");
    expect(location.pathname).toBe("/app/page");
    expect(location.search).toBe("?a=1&b=x%20y+z");
    expect(location.hash).toBe("#frag?evo_hs=1");
    expect(history.state).toEqual(state);
    expect(history.length).toBe(length);
    expect(push).not.toHaveBeenCalled();
  });

  it("leaves the address bar alone when the marker is absent", async () => {
    history.pushState(null, "", "/app/page?evo_hsx=1&a=evo_hs#evo_hs=1");
    const replace = vi.spyOn(history, "replaceState");
    await mount({ initialState: { state: "signed-out" } });
    expect(replace).not.toHaveBeenCalled();
    expect(location.href).toBe("http://localhost:3000/app/page?evo_hsx=1&a=evo_hs#evo_hs=1");
  });

  it("removes a marker that is the only parameter, leaving no ?", async () => {
    history.pushState(null, "", "/app?evo_hs=1");
    await mount({ initialState: { state: "signed-out" } });
    expect(location.href).toBe("http://localhost:3000/app");
  });
});

describe("the reverification markers", () => {
  it("are the names the components read back", () => {
    expect(REVERIFY_MARKERS).toEqual([REVERIFIED_PARAM, PROFILE_PARAM]);
  });

  it.each([
    ["evo_reverified alone", "/account?evo_reverified=delete", "/account"],
    ["evo_profile alone", "/account?evo_profile=menu", "/account"],
    ["both", "/account?evo_reverified=delete&evo_profile=menu", "/account"],
  ])("signed out with %s: removed on mount with replaceState and no navigation", async (_name, address, expected) => {
    const state = { scroll: 40 };
    history.pushState(state, "", address);
    const length = history.length;
    const replace = vi.spyOn(history, "replaceState");
    const push = vi.spyOn(history, "pushState");
    await mount({ initialState: { state: "signed-out" } });
    expect(replace).toHaveBeenCalledExactlyOnceWith(state, "", expected);
    expect(location.pathname + location.search).toBe(expected);
    expect(history.state).toEqual(state);
    expect(history.length).toBe(length);
    expect(push).not.toHaveBeenCalled();
  });

  it("signed out: every other parameter, as written and in order, and the fragment survive", async () => {
    history.pushState(null, "", "/app/page?a=1&evo_reverified=delete&b=x%20y+z&evo_profile=menu&evo_reverified=again&c#frag?evo_profile=menu");
    await mount({ initialState: { state: "signed-out" } });
    expect(location.href).toBe("http://localhost:3000/app/page?a=1&b=x%20y+z&c#frag?evo_profile=menu");
  });

  it("signed out with the loop-guard marker too: all three go, the other parameters stay", async () => {
    history.pushState(null, "", "/app?evo_hs=1&a=1&evo_reverified=delete&evo_profile=menu");
    await mount({ initialState: { state: "signed-out" } });
    expect(location.href).toBe("http://localhost:3000/app?a=1");
  });

  it("signed out with neither marker: nothing is written", async () => {
    history.pushState(null, "", "/app/page?evo_reverifiedx=1&a=evo_profile#evo_reverified=delete");
    const replace = vi.spyOn(history, "replaceState");
    await mount({ initialState: { state: "signed-out" } });
    expect(replace).not.toHaveBeenCalled();
    expect(location.href).toBe("http://localhost:3000/app/page?evo_reverifiedx=1&a=evo_profile#evo_reverified=delete");
  });

  it("with no initialState and no session: removed once the provider settles signed out", async () => {
    history.pushState(null, "", "/account?evo_reverified=delete&evo_profile=menu&a=1");
    const tab = await mount();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(location.href).toBe("http://localhost:3000/account?a=1");
  });

  it("signed in: both stay for the component that consumes them", async () => {
    history.pushState(null, "", "/account?evo_reverified=delete&evo_profile=menu&a=1");
    const replace = vi.spyOn(history, "replaceState");
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(tab.value().isSignedIn).toBe(true);
    expect(replace).not.toHaveBeenCalled();
    expect(location.href).toBe("http://localhost:3000/account?evo_reverified=delete&evo_profile=menu&a=1");
  });

  it("signed out with uat naming a session: they stay while the start-up refresh runs and after it signs the tab in", async () => {
    setUat(UAT_A);
    history.pushState(null, "", "/account?evo_reverified=delete");
    const held = server.hold();
    const tab = await mount({ initialState: { state: "signed-out" } });
    expect(location.search).toBe("?evo_reverified=delete");
    held.resolve(tokenReply(makeToken()));
    await settle();
    expect(tab.value().isSignedIn).toBe(true);
    expect(location.search).toBe("?evo_reverified=delete");
  });

  it("signed out with uat naming a session: removed when the start-up refresh is refused", async () => {
    setUat(UAT_A);
    history.pushState(null, "", "/account?evo_reverified=delete&a=1");
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    const tab = await mount({ initialState: { state: "signed-out" } });
    await settle();
    expect(tab.value()).toMatchObject({ isLoaded: true, isSignedIn: false });
    expect(location.href).toBe("http://localhost:3000/account?a=1");
  });

  it("removed when a signed-in tab later settles signed out in place, without navigating", async () => {
    setUat(UAT_A);
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    history.pushState(null, "", "/account?evo_profile=menu#top");
    const length = history.length;
    const push = vi.spyOn(history, "pushState");
    server.reply({ status: 401, body: { error: "invalid_refresh" } });
    await advance(270_000);
    expect(tab.value().isSignedIn).toBe(false);
    expect(location.href).toBe("http://localhost:3000/account#top");
    expect(history.length).toBe(length);
    expect(push).not.toHaveBeenCalled();
  });
});

describe("unmount", () => {
  it("during a refresh: the late response changes nothing", async () => {
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    expect(server.calls).toHaveLength(1);
    await tab.unmount();
    expect(openChannels()).toBe(0);
    held.resolve(tokenReply(makeToken()));
    await settle();
    expect(channelLog).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    setVisibility("hidden");
    setVisibility("visible");
    await advance(3_600_000);
    expect(server.calls).toHaveLength(1);
  });

  it("removes the scheduled refresh, the visibility listener and the channel", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    expect(openChannels()).toBe(1);
    await tab.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(openChannels()).toBe(0);
    vi.setSystemTime(START + 290_000);
    setVisibility("hidden");
    setVisibility("visible");
    await advance(3_600_000);
    expect(server.calls).toHaveLength(0);
  });

  it("a sign-out answered after unmount changes nothing", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const held = server.hold();
    const value = tab.value();
    const pending = value.signOut();
    await tab.unmount();
    held.resolve({ status: 200, body: {} });
    await inAct(() => pending);
    expect(channelLog).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("props", () => {
  const render = (props: Record<string, unknown>): string =>
    renderToString(createElement(AuthProvider, { publicConfig: CONFIG, ...props } as AuthProviderProps));

  it.each([
    ["a missing field", (({ basePath: _b, ...rest }) => rest)(CONFIG), "publicConfig.basePath"],
    ["a relative basePath", { ...CONFIG, basePath: "api/auth" }, "publicConfig.basePath"],
    ["a basePath with a trailing slash", { ...CONFIG, basePath: "/api/auth/" }, "publicConfig.basePath"],
    ["a basePath with a dot segment", { ...CONFIG, basePath: "/api/../auth" }, "publicConfig.basePath"],
    ["a script URL", { ...CONFIG, signInUrl: "javascript:alert(1)" }, "publicConfig.signInUrl"],
    ["a protocol-relative URL", { ...CONFIG, afterSignOutUrl: "//elsewhere.example/" }, "publicConfig.afterSignOutUrl"],
    ["another cookie's name", { ...CONFIG, uatCookieName: "evo_session" }, "publicConfig.uatCookieName"],
    ["a marker name of another form", { ...CONFIG, loopGuardParam: "evo_guard" }, "publicConfig.loopGuardParam"],
    ["providers that are not a list", { ...CONFIG, providers: { github: "GitHub" } }, "publicConfig.providers"],
    ["a provider id of another form", { ...CONFIG, providers: [{ id: "Git Hub", label: "GitHub" }] }, "publicConfig.providers[0].id"],
    ["an empty provider label", { ...CONFIG, providers: [{ id: "github", label: "" }] }, "publicConfig.providers[0].label"],
  ])("publicConfig with %s is refused with a TypeError naming the field", (_label, publicConfig, field) => {
    let error: unknown;
    try {
      render({ publicConfig });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TypeError);
    const message = (error as TypeError).message;
    expect(message).toContain(field);
    for (const [key, value] of Object.entries(publicConfig as Record<string, unknown>)) {
      if (typeof value === "string" && value !== "" && value !== (CONFIG as unknown as Record<string, unknown>)[key]) expect(message).not.toContain(value);
    }
  });

  it("publicConfig that is not an object is refused", () => {
    expect(() => render({ publicConfig: null })).toThrow(new TypeError("AuthProvider: publicConfig must be an object"));
  });

  it.each([
    ["null", null, "initialState must be the object getAuth returns"],
    ["an unknown state", { state: "pending" }, "initialState.state must be"],
    ["a signed-in state whose token does not decode", { state: "signed-in", accessToken: "opaque", expiresAt: 1, user: {} }, "initialState.accessToken must be"],
  ])("initialState that is %s is refused with a TypeError", (_label, initialState, message) => {
    expect(() => render({ initialState })).toThrow(TypeError);
    expect(() => render({ initialState })).toThrow(message);
  });

  it("appearance and localization are carried in context untouched, and the checked publicConfig is passed on", async () => {
    const appearance = { classNames: { card: "my-card" }, variables: { "--evo-color-primary": "#123456" } } as const;
    const localization = { signIn: "Anmelden" };
    const tab = await mount({ initialState: { state: "signed-out" }, appearance, localization });
    expect(tab.value().appearance).toBe(appearance);
    expect(tab.value().localization).toBe(localization);
    expect(tab.value().publicConfig).toEqual(CONFIG);
    expect(Object.isFrozen(tab.value().publicConfig)).toBe(true);
  });

  it("useAuthContext outside a provider throws a clear error", () => {
    function Lost(): null {
      useAuthContext();
      return null;
    }
    expect(() => renderToString(createElement(Lost))).toThrow("must be rendered inside <AuthProvider>");
  });
});
describe("a token a route answered (acceptAnswered)", () => {
  it("two answered at once: the newer is held whichever comes second, and the older is refused", async () => {
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 300 })) });
    const older = makeToken({ ttl: 300, vat: nowSeconds() });
    await advance(2_000);
    const newer = makeToken({ ttl: 300, vat: nowSeconds() });
    expect(tab.accept(newer)).toBe(true);
    expect(tab.accept(older)).toBe(false);
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(newer);
    expect(tab.accept(makeToken({ ttl: 600, sid: SID_B }))).toBe(false);
    expect(tab.accept(makeToken({ ttl: 600, sub: "user_b" }))).toBe(false);
    expect(await inAct(() => tab.value().getToken())).toBe(newer);
    expect(server.calls).toHaveLength(0);
  });

  it("one answered while a refresh is out: the refresh's older token does not replace it", async () => {
    // The refresh reached the server first and its answer arrives last, so its token is older and has no vat.
    const held = server.hold();
    const tab = await mount({ initialState: signedIn(makeToken({ ttl: 20 })) });
    expect(server.tokenCalls()).toHaveLength(1);
    const refreshed = makeToken({ ttl: 300 });
    await advance(2_000);
    const answered = makeToken({ ttl: 300, vat: nowSeconds() });
    expect(tab.accept(answered)).toBe(true);
    held.resolve(tokenReply(refreshed));
    await settle();
    expect(tab.value()).toMatchObject({ isSignedIn: true, sessionId: SID_A });
    expect(await inAct(() => tab.value().getToken())).toBe(answered);
    expect(server.tokenCalls()).toHaveLength(1);
  });
});

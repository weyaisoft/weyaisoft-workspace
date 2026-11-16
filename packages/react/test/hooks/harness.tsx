// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// Helpers for TST-0050: a context the test controls (so every provider state, an identity change and a getToken spy are
// one call away), hook and component mounting, and the shared set-up that reuses TST-0017's fake server and scans.

import { type ReactNode, StrictMode, act, createElement, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, vi } from "vitest";

import { AuthContext, AuthProvider, type AuthContextValue, type AuthProviderProps } from "../../src/provider/index.js";
import {
  CONFIG,
  FakeBroadcastChannel,
  FakeServer,
  START,
  clearCookies,
  consoleLines,
  expectNoTokenStored,
  forgetTokens,
  installLocks,
  removeLocks,
  resetChannels,
  settle,
} from "../provider/fakes.js";

export { CONFIG, FakeServer, settle };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const SID_1 = "1".repeat(22);
export const SID_2 = "2".repeat(22);
export const SID_3 = "3".repeat(22);

export const server = { current: new FakeServer() };

const mountedRoots = new Set<() => Promise<void>>();

/** Registers the set-up every TST-0050 file shares: fake timers, a scripted server behind fetch, and the storage scan. */
export function installEnvironment(): void {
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
    server.current = new FakeServer();
    vi.stubGlobal("fetch", server.current.fetch);
    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    installLocks();
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        consoleLines.push(args.map(String).join(" "));
      });
    }
  });

  afterEach(async () => {
    try {
      expectNoTokenStored();
      expect(consoleLines).toEqual([]);
    } finally {
      for (const unmount of mountedRoots) await unmount();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      removeLocks();
      resetChannels();
      clearCookies();
    }
  });
}

// ---- a context the test controls -----------------------------------------------------------------------------------

export interface FakeContext {
  readonly value: AuthContextValue;
  /** Every call to getToken, as the options it was given. */
  readonly tokenCalls: (Parameters<AuthContextValue["getToken"]>[0] | undefined)[];
  readonly getToken: ReturnType<typeof vi.fn<AuthContextValue["getToken"]>>;
  readonly signOut: ReturnType<typeof vi.fn<AuthContextValue["signOut"]>>;
  readonly markSigningOut: ReturnType<typeof vi.fn<AuthContextValue["markSigningOut"]>>;
}

/** A signed-in context for user_a and session SID_1 unless told otherwise. Each getToken call returns a new token text. */
export function makeContext(over: Partial<AuthContextValue> = {}): FakeContext {
  const tokenCalls: FakeContext["tokenCalls"] = [];
  let issued = 0;
  const getToken = vi.fn<AuthContextValue["getToken"]>(async (options) => {
    tokenCalls.push(options);
    return `token-${++issued}`;
  });
  const signOut = vi.fn<AuthContextValue["signOut"]>(async () => undefined);
  const markSigningOut = vi.fn<AuthContextValue["markSigningOut"]>();
  const signedOutState = over.isSignedIn === false;
  const userId = signedOutState ? null : "user_a";
  const sessionId = signedOutState ? null : SID_1;
  const value: AuthContextValue = {
    isLoaded: true,
    isSignedIn: !signedOutState,
    userId,
    sessionId,
    user: signedOutState ? null : { id: "user_a", name: "Ada Lovelace", picture: null },
    identityChanged: false,
    signingOut: false,
    organization: null,
    setActiveOrganization: async () => ({ ok: true }),
    getToken,
    signOut,
    markSigningOut,
    publicConfig: CONFIG,
    appearance: undefined,
    localization: undefined,
    ...over,
  };
  return { value, tokenCalls, getToken, signOut, markSigningOut };
}

/** The same user as another session or another person: a context for the identity a test switches to. */
export function signedInAs(sub: string, sid: string, over: Partial<AuthContextValue> = {}): AuthContextValue {
  return makeContext({ userId: sub, sessionId: sid, user: { id: sub, name: `Name of ${sub}`, picture: null }, ...over }).value;
}

export function signedOutContext(over: Partial<AuthContextValue> = {}): FakeContext {
  return makeContext({ isSignedIn: false, ...over });
}

// ---- mounting -----------------------------------------------------------------------------------------------------

export interface Mounted<T> {
  readonly results: T[];
  last(): T;
  /** Replaces the context value, as the provider does when its state changes. */
  setContext(value: AuthContextValue): Promise<void>;
  container: HTMLElement;
  unmount(): Promise<void>;
}

/** Renders ui inside a context the test controls; probe is called in a child on every render of it. */
export async function mountWith<T>(initial: AuthContextValue, ui: () => ReactNode, probe?: () => T, strict = false): Promise<Mounted<T>> {
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  const results: T[] = [];
  let set: (value: AuthContextValue) => void = () => undefined;
  function Probe(): ReactNode {
    if (probe !== undefined) results.push(probe());
    return ui();
  }
  function Host(): ReactNode {
    const [value, setValue] = useState(initial);
    set = setValue;
    return createElement(AuthContext.Provider, { value }, createElement(Probe));
  }
  await act(async () => {
    root.render(strict ? createElement(StrictMode, null, createElement(Host)) : createElement(Host));
  });
  await settle();
  let done = false;
  const unmount = async (): Promise<void> => {
    if (done) return;
    done = true;
    mountedRoots.delete(unmount);
    await act(async () => root.unmount());
    container.remove();
  };
  mountedRoots.add(unmount);
  return {
    results,
    last: () => results[results.length - 1] as T,
    setContext: async (value) => {
      await act(async () => set(value));
      await settle();
    },
    container,
    unmount,
  };
}

/** Runs a hook in a context the test controls. */
export function mountHook<T>(initial: AuthContextValue, hook: () => T, strict = false): Promise<Mounted<T>> {
  return mountWith(initial, () => null, hook, strict);
}

/** Renders ui inside the real provider. */
export async function mountProvided(ui: () => ReactNode, props: Partial<AuthProviderProps> = {}): Promise<{ container: HTMLElement; unmount(): Promise<void> }> {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(AuthProvider, { publicConfig: CONFIG, ...props }, createElement(ui)));
  });
  await settle();
  let done = false;
  const unmount = async (): Promise<void> => {
    if (done) return;
    done = true;
    mountedRoots.delete(unmount);
    await act(async () => root.unmount());
    container.remove();
  };
  mountedRoots.add(unmount);
  return { container, unmount };
}

// ---- server bodies -------------------------------------------------------------------------------------------------

export function meBody(sub = "user_a", plan = "free", sid = SID_1): unknown {
  return {
    user: { id: sub, displayName: `Name of ${sub}`, avatarUrl: null, publicMetadata: { plan }, createdAt: 1_700_000_000_000 },
    accounts: [{ provider: "github", providerUserId: `${sub}-id`, login: `${sub}-login`, linkedAt: 1_700_000_100_000 }],
    session: { id: sid, expiresAt: 1_800_000_000_000 },
  };
}

export function sessionsBody(ids: readonly string[], currentId: string = ids[0] as string, truncated = false): unknown {
  return {
    sessions: ids.map((id, index) => ({
      id,
      createdAt: 1_700_000_000_000 + index,
      lastActiveAt: 1_700_000_001_000 + index,
      expiresAt: 1_800_000_000_000 + index,
      userAgent: `Agent ${id.slice(0, 3)}`,
      current: id === currentId,
    })),
    truncated,
  };
}

export const ok = (body: unknown): { status: number; body: unknown } => ({ status: 200, body });
export const refusal = (status: number, error: string): { status: number; body: unknown } => ({ status, body: { error } });

/** The Authorization header of the n-th request the fake server saw. */
export function bearerOf(n: number): string | undefined {
  const headers = server.current.calls[n]?.init?.headers as Record<string, string> | undefined;
  return headers?.Authorization;
}

/** Every rendered element carrying a style attribute. */
export function styled(container: HTMLElement): Element[] {
  return [...container.querySelectorAll("[style]")];
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020 TST-0019
// TST-0019: ConvexProviderWithEvoAuth hands Convex the provider's auth state and a fetchAccessToken that forwards the
// force flag, returns null when signed out and stays the same function until the user changes. A stand-in Convex client
// records setAuth and clearAuth; the real ConvexProviderWithAuth runs. The provider is either the real <AuthProvider>
// (fake server behind fetch) or a context the test controls.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { useConvexAuth } from "convex/react";
import { Fragment, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as convexEntry from "../../src/convex/index.js";
import { ConvexProviderWithEvoAuth, type ConvexProviderWithEvoAuthProps } from "../../src/convex/index.js";
import { type AuthContextValue, useAuthContext } from "../../src/provider/index.js";
import { installEnvironment, makeContext, mountProvided, mountWith, server, signedInAs, signedOutContext } from "../hooks/harness.js";
import { SID_A, SID_B, SIGNED_IN_SECONDS, inAct, makeToken, setUat, signedIn, tokenReply } from "../provider/fakes.js";

type Fetcher = (args: { forceRefreshToken: boolean }) => Promise<string | null | undefined>;

interface Adapter {
  readonly isLoading: boolean;
  readonly isAuthenticated: boolean;
  readonly fetchAccessToken: Fetcher;
}

// The adapter Convex gets from useAuth on each render, recorded by wrapping ConvexProviderWithAuth.
const recorded = vi.hoisted(() => ({ adapters: [] as unknown[] }));

vi.mock("convex/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("convex/react")>();
  const { createElement: h } = await import("react");
  return {
    ...actual,
    ConvexProviderWithAuth: (props: Parameters<typeof actual.ConvexProviderWithAuth>[0]) =>
      h(actual.ConvexProviderWithAuth, {
        ...props,
        useAuth: () => {
          const adapter = props.useAuth();
          recorded.adapters.push(adapter);
          return adapter;
        },
      }),
  };
});

const adapters = (): Adapter[] => recorded.adapters as Adapter[];
const lastAdapter = (): Adapter => adapters()[adapters().length - 1] as Adapter;

/** The Convex client's two methods the provider uses, recording every call. */
class StandInClient {
  readonly setAuthCalls: { readonly fetchToken: Fetcher; readonly onChange: (isAuthenticated: boolean) => void }[] = [];
  clearAuthCount = 0;

  setAuth(fetchToken: Fetcher, onChange: (isAuthenticated: boolean) => void): void {
    this.setAuthCalls.push({ fetchToken, onChange });
  }

  clearAuth(): void {
    this.clearAuthCount++;
  }

  /** The function Convex was given by the first setAuth. */
  fetcher(): Fetcher {
    const call = this.setAuthCalls[0];
    if (call === undefined) throw new Error("setAuth was never called");
    return call.fetchToken;
  }
}

const asClient = (client: StandInClient): ConvexProviderWithEvoAuthProps["client"] => client;

// What useConvexAuth showed on each render.
const convexStates: { isLoading: boolean; isAuthenticated: boolean }[] = [];

function StateProbe(): null {
  const { isLoading, isAuthenticated } = useConvexAuth();
  convexStates.push({ isLoading, isAuthenticated });
  return null;
}

const lastConvexState = (): { isLoading: boolean; isAuthenticated: boolean } =>
  convexStates[convexStates.length - 1] as { isLoading: boolean; isAuthenticated: boolean };

// Inside a context the test controls.
function mountBridge(initial: AuthContextValue, client: StandInClient) {
  return mountWith(initial, () => createElement(ConvexProviderWithEvoAuth, { client: asClient(client) }, createElement(StateProbe)));
}

// Inside the real provider; latest.auth is its newest context value.
const latest: { auth: AuthContextValue | null } = { auth: null };

function AuthProbe(): null {
  latest.auth = useAuthContext();
  return null;
}

const auth = (): AuthContextValue => {
  if (latest.auth === null) throw new Error("no context value was rendered");
  return latest.auth;
};

function mountReal(client: StandInClient, props: Parameters<typeof mountProvided>[1]) {
  const Tree = (): ReturnType<typeof createElement> =>
    createElement(ConvexProviderWithEvoAuth, { client: asClient(client) }, createElement(Fragment, null, createElement(AuthProbe), createElement(StateProbe)));
  return mountProvided(Tree, props);
}

const POST_TOKEN = { method: "POST", credentials: "same-origin" };
const UAT_A = `${SIGNED_IN_SECONDS}.${SID_A}`;

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};
const realSetImmediate = setImmediate;

installEnvironment();

beforeEach(() => {
  recorded.adapters.length = 0;
  convexStates.length = 0;
  latest.auth = null;
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
});

afterEach(async () => {
  // Let a rejection nobody handled reach the process before it is counted.
  await new Promise<void>((done) => realSetImmediate(done));
  process.off("unhandledRejection", onUnhandled);
  expect(unhandled).toEqual([]);
});

describe("the entry", () => {
  it("exports ConvexProviderWithEvoAuth and nothing else", () => {
    expect(Object.keys(convexEntry)).toEqual(["ConvexProviderWithEvoAuth"]);
  });

  it("throws the provider's error when rendered outside <AuthProvider>", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    // React's own report of the error is silenced; act rethrows it, which is what the test reads.
    const root = createRoot(container, { onUncaughtError: () => undefined, onCaughtError: () => undefined });
    await expect(
      act(async () => {
        root.render(createElement(ConvexProviderWithEvoAuth, { client: asClient(new StandInClient()) }));
      }),
    ).rejects.toThrow("@evo-auth/react: this hook or component must be rendered inside <AuthProvider>");
    await act(async () => root.unmount());
    container.remove();
  });

  it("is not imported by the root entry's built output", () => {
    const work = mkdtempSync(join(tmpdir(), "evo-auth-react-build-"));
    try {
      const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
      const project = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "tsconfig.json");
      execFileSync(process.execPath, [tsc, "-p", project, "--outDir", join(work, "out"), "--tsBuildInfoFile", join(work, "build.tsbuildinfo")], {
        windowsHide: true,
        stdio: "pipe",
      });
      const specifiers = (file: string): string[] =>
        [...readFileSync(file, "utf8").matchAll(/(?:^|[\s;}])(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|(?:^|[\s;}])import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm)].map(
          (match) => (match[1] ?? match[2] ?? match[3]) as string,
        );
      const reach = (entry: string): { files: Set<string>; external: Set<string> } => {
        const files = new Set<string>();
        const external = new Set<string>();
        const visit = (file: string): void => {
          if (files.has(file)) return;
          files.add(file);
          for (const specifier of specifiers(file)) {
            if (specifier.startsWith(".")) visit(resolve(dirname(file), specifier));
            else external.add(specifier);
          }
        };
        visit(entry);
        return { files, external };
      };
      const root = reach(join(work, "out", "index.js"));
      expect(root.files.size).toBeGreaterThan(5);
      expect([...root.external].filter((name) => name === "convex" || name.startsWith("convex/"))).toEqual([]);
      expect([...root.files].filter((file) => file.includes(`${join(work, "out", "convex")}`))).toEqual([]);
      // The scan finds an import when there is one.
      expect([...reach(join(work, "out", "convex", "index.js")).external]).toContain("convex/react");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("fetchAccessToken with a context the test controls", () => {
  it("passes forceRefreshToken: true to getToken as { force: true } and returns its token", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => "token-1");
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe("token-1");
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith({ force: true });
  });

  it("passes forceRefreshToken: false to getToken as { force: false } and returns its token", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => "token-1");
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBe("token-1");
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith({ force: false });
  });

  it.each([true, false])("returns null, forceRefreshToken %s, when getToken gives null", async (forceRefreshToken) => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => null);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken }))).toBeNull();
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it("returns null once getToken gives null after it gave a token: no token is kept", async () => {
    const answers: (string | null)[] = ["token-1", null];
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => answers.shift() ?? null);
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBe("token-1");
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBeNull();
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBeNull();
  });

  it("falls back to an unforced getToken() when a forced call rejects, and returns the token still held", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async (options) => {
      if (options?.force === true) throw new Error("refresh failed");
      return "held-token";
    });
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe("held-token");
    expect(getToken.mock.calls).toEqual([[{ force: true }], []]);
  });

  it("returns null when a forced call rejects and the unforced fallback gives null (the held token expired)", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async (options) => {
      if (options?.force === true) throw new Error("refresh failed");
      return null;
    });
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBeNull();
    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it("returns null when a forced call rejects and the unforced fallback rejects too", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => {
      throw new Error("provider failed");
    });
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBeNull();
    expect(getToken.mock.calls).toEqual([[{ force: true }], []]);
  });

  it("returns null, with one getToken call, when an unforced call rejects", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(async () => {
      throw new Error("provider failed");
    });
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBeNull();
    expect(getToken.mock.calls).toEqual([[{ force: false }]]);
  });

  it("does not let a getToken that throws synchronously escape", async () => {
    const getToken = vi.fn<AuthContextValue["getToken"]>(() => {
      throw new TypeError("getToken: options.force must be true or false");
    });
    const client = new StandInClient();
    await mountBridge(makeContext({ getToken }).value, client);
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBeNull();
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBeNull();
  });
});

describe("fetchAccessToken with the real provider", () => {
  it("returns the token held, with no request, when not forced", async () => {
    const token = makeToken({ ttl: 300 });
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(token) });
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: false }))).toBe(token);
    expect(server.current.calls).toHaveLength(0);
  });

  it("refreshes through POST /token and returns the new token when forced", async () => {
    const fresh = makeToken({ ttl: 300 });
    server.current.reply(tokenReply(fresh));
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe(fresh);
    expect(server.current.tokenCalls()).toHaveLength(1);
    expect(server.current.calls[0]?.init).toStrictEqual(POST_TOKEN);
  });

  it("returns the token still held when a forced refresh fails on the network, and Convex stays signed in", async () => {
    const token = makeToken({ ttl: 300 });
    server.current.reply("network-error");
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(token) });
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBe(token);
    expect(auth().isSignedIn).toBe(true);
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: true });
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(0);
  });

  it("returns null, forced or not, after sign-out", async () => {
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    const fetchToken = client.fetcher();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    server.current.reply({ status: 200, body: {} });
    await inAct(() => auth().signOut());
    expect(await inAct(() => fetchToken({ forceRefreshToken: false }))).toBeNull();
    expect(await inAct(() => fetchToken({ forceRefreshToken: true }))).toBeNull();
    expect(server.current.calls.map((call) => call.url)).toEqual(["/api/auth/signout"]);
  });
});

describe("a stable fetchAccessToken", () => {
  it("is the same function after a re-render, and setAuth is not called again", async () => {
    const client = new StandInClient();
    const ctx = makeContext();
    const tab = await mountBridge(ctx.value, client);
    const before = lastAdapter().fetchAccessToken;
    const rendersBefore = adapters().length;
    await tab.setContext({ ...ctx.value, localization: { signOut: "Abmelden" } });
    expect(adapters().length).toBeGreaterThan(rendersBefore);
    expect(lastAdapter().fetchAccessToken).toBe(before);
    expect(new Set(adapters().map((adapter) => adapter.fetchAccessToken)).size).toBe(1);
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(0);
  });

  it("is the same function after the session changes for the same user", async () => {
    const client = new StandInClient();
    // The provider's getToken is one function for its whole life, so every context value carries the same one.
    const { getToken } = makeContext();
    const tab = await mountBridge(signedInAs("user_a", SID_A, { getToken }), client);
    const before = lastAdapter().fetchAccessToken;
    await tab.setContext(signedInAs("user_a", SID_B, { getToken }));
    expect(lastAdapter().fetchAccessToken).toBe(before);
    expect(client.setAuthCalls).toHaveLength(1);
  });

  it("is the same function across a forced and a timed token refresh, and setAuth is not called again", async () => {
    server.current.reply(
      () => tokenReply(makeToken({ ttl: 300 })),
      () => tokenReply(makeToken({ ttl: 300 })),
    );
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    const before = lastAdapter().fetchAccessToken;
    const first = await inAct(() => client.fetcher()({ forceRefreshToken: true }));
    expect(server.current.tokenCalls()).toHaveLength(1);
    // The next refresh is due 30 seconds before the token's expiry.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(271_000);
    });
    expect(server.current.tokenCalls()).toHaveLength(2);
    const second = await inAct(() => client.fetcher()({ forceRefreshToken: false }));
    expect(second).not.toBe(first);
    expect(lastAdapter().fetchAccessToken).toBe(before);
    expect(new Set(adapters().map((adapter) => adapter.fetchAccessToken)).size).toBe(1);
    expect(client.setAuthCalls).toHaveLength(1);
    expect(client.clearAuthCount).toBe(0);
  });

  it("is a new function after a change of user, and Convex is signed in again as that user", async () => {
    const client = new StandInClient();
    const { getToken } = makeContext();
    const tab = await mountBridge(signedInAs("user_a", SID_A, { getToken }), client);
    const before = lastAdapter().fetchAccessToken;
    await tab.setContext(signedInAs("user_b", SID_B, { getToken }));
    expect(lastAdapter().fetchAccessToken).not.toBe(before);
    expect(client.setAuthCalls).toHaveLength(2);
    expect(client.setAuthCalls[1]?.fetchToken).toBe(lastAdapter().fetchAccessToken);
    expect(client.clearAuthCount).toBe(1);
  });
});

describe("isLoading and isAuthenticated follow the provider", () => {
  it("while the provider is loading: loading, not authenticated, and Convex is not given a fetcher", async () => {
    const client = new StandInClient();
    await mountBridge(makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value, client);
    expect(lastAdapter()).toMatchObject({ isLoading: true, isAuthenticated: false });
    expect(lastConvexState()).toEqual({ isLoading: true, isAuthenticated: false });
    expect(client.setAuthCalls).toHaveLength(0);
  });

  it("when signed in: loaded and authenticated, and Convex is given the fetcher", async () => {
    const client = new StandInClient();
    await mountBridge(makeContext().value, client);
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: true });
    expect(client.setAuthCalls).toHaveLength(1);
  });

  it("when signed out: loaded and not authenticated, and Convex reports signed out", async () => {
    const client = new StandInClient();
    await mountBridge(signedOutContext().value, client);
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: false });
    expect(lastConvexState()).toEqual({ isLoading: false, isAuthenticated: false });
    expect(client.setAuthCalls).toHaveLength(0);
  });

  it("moves from loading to signed in when the provider's start-up refresh succeeds", async () => {
    setUat(UAT_A);
    const held = server.current.hold();
    const client = new StandInClient();
    await mountReal(client, {});
    expect(lastAdapter()).toMatchObject({ isLoading: true, isAuthenticated: false });
    expect(client.setAuthCalls).toHaveLength(0);
    held.resolve(tokenReply(makeToken({ ttl: 300 })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: true });
    expect(client.setAuthCalls).toHaveLength(1);
  });

  it("after sign-out: not authenticated, and Convex's auth is cleared", async () => {
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: true });
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    server.current.reply({ status: 200, body: {} });
    await inAct(() => auth().signOut());
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: false });
    expect(lastConvexState()).toEqual({ isLoading: false, isAuthenticated: false });
    expect(client.clearAuthCount).toBe(1);
  });

  it("after an identity change: not authenticated, and Convex's auth is cleared", async () => {
    server.current.reply(tokenReply(makeToken({ sub: "user_b", sid: SID_B, ttl: 300 })));
    const client = new StandInClient();
    await mountReal(client, { initialState: signedIn(makeToken({ ttl: 300 })) });
    expect(await inAct(() => client.fetcher()({ forceRefreshToken: true }))).toBeNull();
    expect(auth()).toMatchObject({ isSignedIn: false, identityChanged: true });
    expect(lastAdapter()).toMatchObject({ isLoading: false, isAuthenticated: false });
    expect(lastConvexState()).toEqual({ isLoading: false, isAuthenticated: false });
    expect(client.clearAuthCount).toBe(1);
  });

  it("follows Convex's own confirmation: loading until the client reports, then authenticated, then signed out", async () => {
    const client = new StandInClient();
    const ctx = makeContext();
    const tab = await mountBridge(ctx.value, client);
    expect(lastConvexState()).toEqual({ isLoading: true, isAuthenticated: false });
    await act(async () => client.setAuthCalls[0]?.onChange(true));
    expect(lastConvexState()).toEqual({ isLoading: false, isAuthenticated: true });
    await tab.setContext(signedOutContext().value);
    expect(lastConvexState()).toEqual({ isLoading: false, isAuthenticated: false });
  });
});

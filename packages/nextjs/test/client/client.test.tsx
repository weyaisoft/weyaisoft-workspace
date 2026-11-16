// SPDX-License-Identifier: MIT
// TST-0231, the package's part: AuthRefresh's four actions and its silence while this tab's own sign-out navigates, the
// marker's strip, useFreshSession's single retry, and the client entry's shape (ARC-0151). The provider's hooks and the
// Next.js router are faked: the tests set what useAuth() and useOrganization() answer and re-render, as the provider
// would publish a new snapshot.

import { readFileSync } from "node:fs";
import { URL as NodeURL, fileURLToPath } from "node:url";

import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeAuth {
  isLoaded: boolean;
  isSignedIn: boolean;
  identityChanged: boolean;
  signingOut: boolean;
  getToken: (options?: { force?: boolean }) => Promise<string | null>;
}

const fake = vi.hoisted(() => ({
  auth: {} as FakeAuth,
  organization: { isLoaded: true, organization: null as { id: string } | null },
  refresh: (): void => undefined,
}));

vi.mock("@evo-auth/react", () => ({
  useAuth: () => fake.auth,
  useOrganization: () => fake.organization,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: fake.refresh }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const { AuthRefresh, useFreshSession } = await import("../../src/client.js");

const CONFIG = { loopGuardParam: "evo_hs" } as const;

let root: Root | null = null;
let refresh: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;

function signedIn(over: Partial<FakeAuth> = {}): FakeAuth {
  return { isLoaded: true, isSignedIn: true, identityChanged: false, signingOut: false, getToken: async () => "token", ...over };
}

function signedOut(over: Partial<FakeAuth> = {}): FakeAuth {
  return signedIn({ isSignedIn: false, ...over });
}

async function render(auth: FakeAuth, organization: { isLoaded: boolean; organization: { id: string } | null } = fake.organization): Promise<void> {
  fake.auth = auth;
  fake.organization = organization;
  await act(async () => {
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    root.render(createElement(AuthRefresh, { publicConfig: CONFIG }));
  });
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

beforeEach(() => {
  refresh = vi.fn();
  reload = vi.fn();
  fake.refresh = refresh;
  fake.organization = { isLoaded: true, organization: null };
  vi.stubGlobal("location", { ...window.location, reload, get pathname() { return document.location.pathname; }, get search() { return document.location.search; }, get hash() { return document.location.hash; } });
  history.replaceState(null, "", "/");
  setVisibility("visible");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("AuthRefresh", () => {
  it("does nothing on its first render, signed in or signed out", async () => {
    await render(signedOut({ identityChanged: true }));
    expect(reload).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("reloads once when identityChanged turns true, and does not also refresh", async () => {
    await render(signedIn());
    await render(signedOut({ identityChanged: true }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("reloads a hidden tab that moves from signed in to signed out", async () => {
    await render(signedIn());
    setVisibility("hidden");
    await render(signedOut());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes a visible tab that moves from signed in to signed out, once", async () => {
    await render(signedIn());
    await render(signedOut());
    await render(signedOut());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("refreshes when the active organisation changes while signed in, not while its detail loads or when it is first known", async () => {
    await render(signedIn(), { isLoaded: false, organization: null });
    await render(signedIn(), { isLoaded: true, organization: { id: "org_a" } });
    expect(refresh).not.toHaveBeenCalled();
    await render(signedIn(), { isLoaded: false, organization: null });
    expect(refresh).not.toHaveBeenCalled();
    await render(signedIn(), { isLoaded: true, organization: { id: "org_b" } });
    expect(refresh).toHaveBeenCalledTimes(1);
    await render(signedIn(), { isLoaded: true, organization: null });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("does nothing at all while this tab's own sign-out navigates (signingOut), hidden or visible", async () => {
    await render(signedIn());
    await render(signedOut({ signingOut: true }));
    setVisibility("hidden");
    await render(signedOut({ signingOut: true, identityChanged: true }));
    expect(reload).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does nothing on a deleted account's sequence: signingOut set while signed in, then signed out (review 19 section 16 R3)", async () => {
    await render(signedIn());
    await render(signedIn({ signingOut: true }));
    await render(signedOut({ signingOut: true }));
    expect(refresh).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("strips the marker once for an address, keeping the path, the other parameters and the fragment, with no navigation", async () => {
    const replace = vi.spyOn(history, "replaceState");
    history.pushState({ kept: 1 }, "", "/protected?a=1&evo_hs=1&b=x+y#part");
    await render(signedIn());
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith({ kept: 1 }, "", "/protected?a=1&b=x+y#part");
    expect(document.location.pathname + document.location.search + document.location.hash).toBe("/protected?a=1&b=x+y#part");
    await render(signedIn());
    expect(replace).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("drops the ? when the marker was the only parameter, and leaves an address with another value alone", async () => {
    const replace = vi.spyOn(history, "replaceState");
    history.pushState(null, "", "/p?evo_hs=1#f");
    await render(signedIn());
    expect(replace).toHaveBeenLastCalledWith(null, "", "/p#f");
    replace.mockClear();
    history.pushState(null, "", "/p?evo_hs=0");
    await render(signedIn({ userId: "same" } as Partial<FakeAuth>));
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not strip while signingOut is true", async () => {
    const replace = vi.spyOn(history, "replaceState");
    history.pushState(null, "", "/p?evo_hs=1");
    await render(signedOut({ signingOut: true }));
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("useFreshSession", () => {
  type Answer = { ok: true; data: string } | { ok: false; error: string };

  /** Renders the hook once and calls the function it returns with these arguments. */
  async function call(action: (...args: [string, number]) => Promise<Answer>, getToken: FakeAuth["getToken"]): Promise<Answer> {
    fake.auth = signedIn({ getToken });
    let run: ((...args: [string, number]) => Promise<Answer>) | undefined;
    function Probe(): null {
      run = useFreshSession(action);
      return null;
    }
    await act(async () => {
      root ??= createRoot(document.body.appendChild(document.createElement("div")));
      root.render(createElement(Probe));
    });
    let answer: Answer | undefined;
    await act(async () => {
      answer = await run?.("input", 7);
    });
    return answer as Answer;
  }

  it("returns an answer that is not the unauthenticated failure as it is, calling the action once and refreshing nothing", async () => {
    const getToken = vi.fn(async () => "token");
    for (const first of [{ ok: true, data: "done" }, { ok: false, error: "reverification_required" }] as Answer[]) {
      const action = vi.fn(async () => first);
      expect(await call(action, getToken)).toBe(first);
      expect(action).toHaveBeenCalledTimes(1);
    }
    expect(getToken).not.toHaveBeenCalled();
  });

  it("on the unauthenticated failure refreshes once with force, calls the action once more with the same arguments and returns that answer", async () => {
    const order: string[] = [];
    const getToken = vi.fn(async (options?: { force?: boolean }) => {
      order.push(`getToken ${JSON.stringify(options)}`);
      return "fresh";
    });
    const second: Answer = { ok: true, data: "second" };
    const action = vi.fn(async (...args: [string, number]) => {
      order.push(`action ${args.join(",")}`);
      return action.mock.calls.length === 1 ? ({ ok: false, error: "unauthenticated" } as Answer) : second;
    });
    expect(await call(action, getToken)).toBe(second);
    expect(order).toEqual(["action input,7", 'getToken {"force":true}', "action input,7"]);
  });

  it("never makes a third call: a second unauthenticated failure is returned as it is", async () => {
    const getToken = vi.fn(async () => null);
    const failure: Answer = { ok: false, error: "unauthenticated" };
    const action = vi.fn(async () => failure);
    expect(await call(action, getToken)).toEqual(failure);
    expect(action).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenCalledTimes(1);
  });
});

describe("the client entry", () => {
  const source = readFileSync(fileURLToPath(new NodeURL("../../src/client.ts", import.meta.url)), "utf8");

  it('starts with the licence header and then the "use client" directive, before any code', () => {
    // The repository's header comes first (check:public); a comment before the directive leaves it a directive. Either
    // line ending: a Windows checkout with core.autocrlf writes the file with CRLF.
    expect(source).toMatch(/^\/\/ SPDX-License-Identifier: MIT\r?\n"use client";\r?\n/);
  });

  it("re-exports by name only, never with export *, and not React's two values", () => {
    const code = source
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("//"))
      .join("\n");
    expect(code).not.toMatch(/export\s+\*/);
    expect(code).not.toMatch(/\bdefaultLocalization\b|\bRevokeError\b/);
  });
});

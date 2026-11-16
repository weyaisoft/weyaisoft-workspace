// SPDX-License-Identifier: MIT
// TST-0242: the client entry (ARC-0159). AuthRefresh runs @evo-auth/react's real useAuthTransitions with React Router's
// revalidate; the provider's two hooks it reads (useAuth, useOrganization, in the built @evo-auth/react) and React
// Router's useRevalidator are faked, and each test sets what they answer and re-renders, as the provider would publish a
// new snapshot. useFreshFetcher wraps a fake useFetcher whose state and data the tests move as React Router would; the
// forced-refresh step is faked at @evo-auth/react, and isUnauthenticated is the real predicate.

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
}

interface FakeFetcher {
  state: "idle" | "submitting" | "loading";
  data: unknown;
  submit: (...args: unknown[]) => Promise<void>;
}

const fake = vi.hoisted(() => ({
  auth: {} as FakeAuth,
  organization: { isLoaded: true, organization: null as { id: string } | null },
  revalidate: (): Promise<void> => Promise.resolve(),
  fetcher: {} as FakeFetcher,
  forceRefresh: (): Promise<void> => Promise.resolve(),
}));

vi.mock("../../../react/dist/hooks/useAuth.js", () => ({ useAuth: () => fake.auth }));
vi.mock("../../../react/dist/hooks/useOrganization.js", () => ({ useOrganization: () => fake.organization }));
vi.mock("@evo-auth/react", async (importActual) => ({
  ...(await importActual<typeof import("@evo-auth/react")>()),
  useForceRefresh: () => fake.forceRefresh,
}));
vi.mock("react-router", async (importActual) => ({
  ...(await importActual<typeof import("react-router")>()),
  useRevalidator: () => ({ revalidate: fake.revalidate, state: "idle" }),
  useFetcher: () => fake.fetcher,
}));

const client = await import("../../src/client.js");
const { AuthRefresh, useFreshFetcher } = client;

let root: Root | null = null;
let revalidate: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;

const signedIn = (over: Partial<FakeAuth> = {}): FakeAuth => ({ isLoaded: true, isSignedIn: true, identityChanged: false, signingOut: false, ...over });
const signedOut = (over: Partial<FakeAuth> = {}): FakeAuth => signedIn({ isSignedIn: false, ...over });

async function renderElement(element: ReturnType<typeof createElement>): Promise<void> {
  await act(async () => {
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    root.render(element);
  });
}

async function renderRefresh(auth: FakeAuth, organization = fake.organization): Promise<void> {
  fake.auth = auth;
  fake.organization = organization;
  await renderElement(createElement(AuthRefresh));
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

beforeEach(() => {
  revalidate = vi.fn(() => Promise.resolve());
  reload = vi.fn();
  fake.revalidate = revalidate as unknown as () => Promise<void>;
  fake.organization = { isLoaded: true, organization: null };
  vi.stubGlobal("location", { ...window.location, reload });
  setVisibility("visible");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("the client entry", () => {
  it("holds exactly AuthRefresh and useFreshFetcher, with no use client directive", () => {
    expect(Object.keys(client).sort()).toEqual(["AuthRefresh", "useFreshFetcher"]);
    const source = readFileSync(fileURLToPath(new NodeURL("../../src/client.ts", import.meta.url)), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
  });
});

describe("AuthRefresh", () => {
  it("renders nothing and does nothing on its first render", async () => {
    await renderRefresh(signedIn());
    expect(document.body.textContent).toBe("");
    expect(revalidate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("revalidates a visible tab that moves to signed out", async () => {
    await renderRefresh(signedIn());
    await renderRefresh(signedOut());
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads a hidden tab that moves to signed out", async () => {
    await renderRefresh(signedIn());
    setVisibility("hidden");
    await renderRefresh(signedOut());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("reloads on an identity change", async () => {
    await renderRefresh(signedIn());
    await renderRefresh(signedOut({ identityChanged: true }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("revalidates when the active organisation changes", async () => {
    await renderRefresh(signedIn(), { isLoaded: true, organization: { id: "org_a" } });
    await renderRefresh(signedIn(), { isLoaded: true, organization: { id: "org_b" } });
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does nothing while this tab's own sign-out navigates, visible or hidden", async () => {
    await renderRefresh(signedIn());
    await renderRefresh(signedOut({ signingOut: true }));
    setVisibility("hidden");
    await renderRefresh(signedIn());
    await renderRefresh(signedOut({ signingOut: true }));
    expect(revalidate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("useFreshFetcher", () => {
  let submitted: unknown[][];
  let forced: number;
  let latest: ReturnType<typeof useFreshFetcher> | null;

  function Probe(): null {
    latest = useFreshFetcher();
    return null;
  }

  /** Moves the fake fetcher to a state and data, as React Router does, and re-renders. */
  async function settle(state: FakeFetcher["state"], data: unknown): Promise<void> {
    fake.fetcher = { ...fake.fetcher, state, data };
    await renderElement(createElement(Probe));
    // Lets the forced refresh's promise and the resubmission run.
    await act(async () => {
      await Promise.resolve();
    });
  }

  beforeEach(async () => {
    submitted = [];
    forced = 0;
    latest = null;
    fake.forceRefresh = async () => {
      forced += 1;
    };
    fake.fetcher = {
      state: "idle",
      data: undefined,
      submit: async (...args: unknown[]) => {
        submitted.push(args);
      },
    };
    await renderElement(createElement(Probe));
  });

  const UNAUTHENTICATED = Object.freeze({ ok: false, error: "unauthenticated" });

  it("submits through the fetcher, keeping everything else the fetcher gives", async () => {
    await act(async () => {
      await latest?.submit({ note: "kept" }, { method: "post" });
    });
    expect(submitted).toEqual([[{ note: "kept" }, { method: "post" }]]);
    expect(latest?.state).toBe("idle");
  });

  it("on an unauthenticated answer refreshes once and submits the kept submission once more", async () => {
    await act(async () => {
      await latest?.submit({ note: "kept" }, { method: "post" });
    });
    await settle("submitting", undefined);
    await settle("idle", UNAUTHENTICATED);
    expect(forced).toBe(1);
    expect(submitted).toEqual([
      [{ note: "kept" }, { method: "post" }],
      [{ note: "kept" }, { method: "post" }],
    ]);
  });

  it("makes no third submission on a second unauthenticated answer", async () => {
    await act(async () => {
      await latest?.submit({ note: "kept" }, { method: "post" });
    });
    await settle("idle", UNAUTHENTICATED);
    await settle("submitting", UNAUTHENTICATED);
    await settle("idle", { ...UNAUTHENTICATED });
    expect(forced).toBe(1);
    expect(submitted).toHaveLength(2);
  });

  it("leaves any other answer as it is", async () => {
    await act(async () => {
      await latest?.submit({ note: "kept" }, { method: "post" });
    });
    await settle("idle", { ok: false, error: "reverification_required" });
    await settle("idle", { ok: true });
    expect(forced).toBe(0);
    expect(submitted).toHaveLength(1);
  });

  it("does nothing before a submission, and retries a new submission once again", async () => {
    await settle("idle", UNAUTHENTICATED);
    expect(submitted).toHaveLength(0);
    expect(forced).toBe(0);
    await act(async () => {
      await latest?.submit({ n: 1 }, { method: "post" });
    });
    await settle("idle", { ...UNAUTHENTICATED });
    await act(async () => {
      await latest?.submit({ n: 2 }, { method: "post" });
    });
    await settle("submitting", undefined);
    await settle("idle", { ...UNAUTHENTICATED });
    expect(forced).toBe(2);
    expect(submitted.map((args) => args[0])).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }, { n: 2 }]);
  });

  it("still submits once more when the refresh fails", async () => {
    fake.forceRefresh = async () => {
      forced += 1;
      throw new Error("refresh failed");
    };
    await act(async () => {
      await latest?.submit({ note: "kept" }, { method: "post" });
    });
    await settle("idle", UNAUTHENTICATED);
    await act(async () => {
      await Promise.resolve();
    });
    expect(forced).toBe(1);
    expect(submitted).toHaveLength(2);
  });
});

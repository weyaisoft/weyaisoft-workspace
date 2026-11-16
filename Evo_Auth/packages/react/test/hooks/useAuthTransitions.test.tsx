// SPDX-License-Identifier: MIT
// TST-0240, useAuthTransitions (ARC-0156): the decisions AuthRefresh made inside @evo-auth/nextjs, moved here with the
// logic. The provider's hooks are faked: the tests set what useAuth() and useOrganization() answer and re-render, as the
// provider would publish a new snapshot.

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

const fake = vi.hoisted(() => ({
  auth: {} as FakeAuth,
  organization: { isLoaded: true, organization: null as { id: string } | null },
}));

vi.mock("../../src/hooks/useAuth.js", () => ({ useAuth: () => fake.auth }));
vi.mock("../../src/hooks/useOrganization.js", () => ({ useOrganization: () => fake.organization }));

const { useAuthTransitions } = await import("../../src/hooks/useAuthTransitions.js");

let root: Root | null = null;
let refresh: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;

const signedIn = (over: Partial<FakeAuth> = {}): FakeAuth => ({ isLoaded: true, isSignedIn: true, identityChanged: false, signingOut: false, ...over });
const signedOut = (over: Partial<FakeAuth> = {}): FakeAuth => signedIn({ isSignedIn: false, ...over });

function Probe({ refreshFn }: { refreshFn: () => void }): null {
  useAuthTransitions({ refresh: refreshFn });
  return null;
}

async function render(
  auth: FakeAuth,
  organization: { isLoaded: boolean; organization: { id: string } | null } = fake.organization,
  refreshFn: () => void = refresh,
): Promise<void> {
  fake.auth = auth;
  fake.organization = organization;
  await act(async () => {
    root ??= createRoot(document.body.appendChild(document.createElement("div")));
    root.render(createElement(Probe, { refreshFn }));
  });
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

beforeEach(() => {
  refresh = vi.fn();
  reload = vi.fn();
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

describe("useAuthTransitions", () => {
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

  it("calls the latest refresh it was given, and a new function alone sets nothing off", async () => {
    const first = vi.fn();
    const second = vi.fn();
    await render(signedIn(), undefined, first);
    await render(signedIn(), undefined, second);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    await render(signedOut(), undefined, second);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

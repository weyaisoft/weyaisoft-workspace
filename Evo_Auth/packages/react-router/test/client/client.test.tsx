// SPDX-License-Identifier: MIT
// TST-0242: the client entry (ARC-0159). AuthRefresh runs @evo-auth/react's real useAuthTransitions with React Router's
// revalidate; the provider's two hooks it reads (useAuth, useOrganization, in the built @evo-auth/react) and React
// Router's useRevalidator are faked, and each test sets what they answer and re-renders, as the provider would publish a
// new snapshot. useFreshFetcher wraps a fake useFetcher whose state, data and submission the tests move as React Router
// reports them; the forced-refresh step is faked at @evo-auth/react, and isUnauthenticated is the real predicate.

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
  Form?: unknown;
  formMethod?: string;
  formAction?: string;
  formEncType?: string;
  formData?: FormData;
  json?: unknown;
  text?: string;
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
  it("holds exactly AuthRefresh, documentNonce and useFreshFetcher, with no use client directive", () => {
    expect(Object.keys(client).sort()).toEqual(["AuthRefresh", "documentNonce", "useFreshFetcher"]);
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

  /** Moves the fake fetcher to a state, data and submission, as React Router does, and re-renders. */
  async function settle(state: FakeFetcher["state"], data: unknown, submission: Partial<FakeFetcher> = {}): Promise<void> {
    const cleared = { formMethod: undefined, formAction: undefined, formEncType: undefined, formData: undefined, json: undefined, text: undefined };
    fake.fetcher = { ...fake.fetcher, ...cleared, state, data, ...submission };
    await renderElement(createElement(Probe));
    // Lets the forced refresh's promise and the resubmission run.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  /** A form submission as React Router reports it while the fetcher submits: fetcher.Form and fetcher.submit alike. */
  function form(note: string): Partial<FakeFetcher> {
    const formData = new FormData();
    formData.set("note", note);
    return { formMethod: "POST", formAction: "/protected", formEncType: "application/x-www-form-urlencoded", formData };
  }

  /** One full submission that the action answers with `answer`. */
  async function submission(fields: Partial<FakeFetcher>, answer: unknown): Promise<void> {
    await settle("submitting", undefined, fields);
    await settle("idle", answer);
  }

  const UNAUTHENTICATED = Object.freeze({ ok: false, error: "unauthenticated" });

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
      Form: () => null,
      submit: async (...args: unknown[]) => {
        submitted.push(args);
      },
    };
    await renderElement(createElement(Probe));
  });

  it("is the fetcher itself, with its Form and its submit", () => {
    expect(latest).toBe(fake.fetcher);
  });

  it("on an unauthenticated answer refreshes once and submits the kept form submission once more", async () => {
    const fields = form("kept");
    await submission(fields, UNAUTHENTICATED);
    expect(forced).toBe(1);
    expect(submitted).toEqual([[fields.formData, { method: "POST", action: "/protected", encType: "application/x-www-form-urlencoded" }]]);
  });

  it("keeps a JSON submission's body and encoding", async () => {
    await submission({ formMethod: "POST", formAction: "/protected", formEncType: "application/json", json: { note: "kept" } }, UNAUTHENTICATED);
    expect(submitted).toEqual([[{ note: "kept" }, { method: "POST", action: "/protected", encType: "application/json" }]]);
  });

  it("makes no third submission on a second unauthenticated answer", async () => {
    const fields = form("kept");
    await submission(fields, UNAUTHENTICATED);
    // The resubmission, as React Router reports it, answered unauthenticated again.
    await submission(fields, { ...UNAUTHENTICATED });
    await settle("idle", { ...UNAUTHENTICATED });
    expect(forced).toBe(1);
    expect(submitted).toHaveLength(1);
  });

  it("does not take its own resubmission for a new one, however often the page renders while it submits", async () => {
    const fields = form("kept");
    await submission(fields, UNAUTHENTICATED);
    await settle("submitting", undefined, fields);
    await settle("submitting", undefined, fields);
    await settle("idle", { ...UNAUTHENTICATED });
    expect(submitted).toHaveLength(1);
  });

  it("leaves any other answer as it is", async () => {
    await submission(form("a"), { ok: false, error: "reverification_required" });
    await submission(form("b"), { ok: true });
    expect(forced).toBe(0);
    expect(submitted).toHaveLength(0);
  });

  it("does nothing for an unauthenticated value it did not submit for, and retries each new submission once", async () => {
    await settle("loading", undefined);
    await settle("idle", UNAUTHENTICATED);
    expect(submitted).toHaveLength(0);
    await submission(form("one"), { ...UNAUTHENTICATED });
    await submission(form("one"), { ok: true });
    await submission(form("two"), { ...UNAUTHENTICATED });
    expect(forced).toBe(2);
    expect(submitted.map((args) => (args[0] as FormData).get("note"))).toEqual(["one", "two"]);
  });

  it("still submits once more when the refresh fails", async () => {
    fake.forceRefresh = async () => {
      forced += 1;
      throw new Error("refresh failed");
    };
    await submission(form("kept"), UNAUTHENTICATED);
    expect(forced).toBe(1);
    expect(submitted).toHaveLength(1);
  });
});

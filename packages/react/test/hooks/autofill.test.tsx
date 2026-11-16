// TST-0205, the autofill hook (ARC-0131, REQ-0195, review 17 section 7 and section 12 points 5, 6 and 16), against the
// fake navigator.credentials and an injected clock: when it starts and when it does not; the options asked with
// { conditional: true } and the browser asked with mediation "conditional"; the 110-second refresh only while the tab is
// visible and the field has no focus; the restart when the tab is visible again, on focus past 90 seconds and quietly
// after a refusal; stop(), disabling and unmounting each aborting the one request, with its late answer dropped; and a
// picked passkey posted to signin verify, including one whose user handle is a sign-up handle, not a user id.

import { type ReactNode, act, createElement, useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { AUTOFILL_REFRESH_MS, type AutofillClock, type PasskeyAutofill, usePasskeyAutofill } from "../../src/passkeys/autofill.js";
import { CONFIG, NOW, api, installComponents, makeContext, mountWith, ok, refused, settle } from "../components/setup.js";
import { SIGN_IN_OPTIONS, assertion, bytes, fake, held, list, supportPasskeys, throws } from "../components/webauthn.js";

installComponents();

const OPTIONS = "/passkeys/signin/options";
const VERIFY = "/passkeys/signin/verify";
const SIGNED_IN = ok({ accessToken: "token-new", expiresAt: NOW + 900_000 });

/** A clock the test moves: setTimeout callbacks run when advance passes their time. */
function testClock(): AutofillClock & { advance(ms: number): Promise<void>; readonly pending: () => number } {
  let now = NOW;
  let next = 1;
  const timers = new Map<number, { readonly at: number; readonly callback: () => void }>();
  return {
    now: () => now,
    setTimeout: (callback, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
    pending: () => timers.size,
    async advance(ms: number): Promise<void> {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        now = due[1].at;
        await act(async () => due[1].callback());
        await settle();
      }
      now = until;
    },
  };
}

interface Harness {
  readonly clock: ReturnType<typeof testClock>;
  readonly autofill: () => PasskeyAutofill;
  readonly field: () => HTMLInputElement;
  readonly signedIn: ReturnType<typeof vi.fn>;
  readonly refusedCalls: ReturnType<typeof vi.fn>;
  setEnabled(value: boolean): Promise<void>;
  unmount(): Promise<void>;
}

async function mountAutofill(enabled = true): Promise<Harness> {
  const clock = testClock();
  const signedIn = vi.fn();
  const refusedCalls = vi.fn();
  let handle: PasskeyAutofill | null = null;
  let input: HTMLInputElement | null = null;
  let set: (value: boolean) => void = () => undefined;
  function Field(): ReactNode {
    const ref = useRef<HTMLInputElement | null>(null);
    const [on, setOn] = useState(enabled);
    set = setOn;
    handle = usePasskeyAutofill({ basePath: CONFIG.basePath, enabled: on, field: ref, onSignedIn: signedIn, onRefused: refusedCalls, clock });
    return createElement("input", {
      ref: (element: HTMLInputElement | null) => {
        ref.current = element;
        if (element !== null) input = element;
      },
      autoComplete: "email webauthn",
    });
  }
  const tab = await mountWith(makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, publicConfig: { ...CONFIG, passkeys: true } }).value, () => createElement(Field));
  await settle();
  return {
    clock,
    autofill: () => handle as PasskeyAutofill,
    field: () => input as HTMLInputElement,
    signedIn,
    refusedCalls,
    async setEnabled(value) {
      await act(async () => set(value));
      await settle();
    },
    unmount: () => tab.unmount(),
  };
}

const optionCalls = (): { body: string | undefined }[] => api.current.calls.filter((call) => call.method === "POST" && call.path === OPTIONS).map((call) => ({ body: call.body }));
const verifyCalls = (): unknown[] => api.current.calls.filter((call) => call.method === "POST" && call.path === VERIFY).map((call) => JSON.parse(call.body as string) as unknown);

/** Queues the options and a browser request the test settles later; returns the latter. */
function nextRequest(): ReturnType<typeof held> {
  api.current.on("POST", OPTIONS, ok(SIGN_IN_OPTIONS));
  const request = held();
  fake.gets.push(request.promise);
  return request;
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
}

async function becomeVisibility(state: "visible" | "hidden"): Promise<void> {
  setVisibility(state);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await settle();
}

async function focusField(field: HTMLInputElement): Promise<void> {
  await act(async () => field.focus());
  await settle();
}

async function blurField(field: HTMLInputElement): Promise<void> {
  await act(async () => field.blur());
  await settle();
}

describe("TST-0205: when autofill starts", () => {
  it("starts on mount when the browser can: options with { conditional: true }, then get with mediation conditional and a signal", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    await mountAutofill();
    expect(optionCalls()).toEqual([{ body: '{"conditional":true}' }]);
    expect(fake.getRequests).toHaveLength(1);
    expect(fake.getRequests[0]?.mediation).toBe("conditional");
    expect(fake.getRequests[0]?.signal?.aborted).toBe(false);
    expect(list(fake.getOptions[0]?.challenge)).toEqual([255, 239]);
    expect(fake.getOptions[0]?.allowCredentials).toEqual([]);
  });

  it.each([
    ["the browser answers false", false],
    ["isConditionalMediationAvailable rejects", "throws" as const],
    ["the browser has no isConditionalMediationAvailable", undefined],
  ])("does not start when %s", async (_name, conditional) => {
    supportPasskeys(conditional);
    const harness = await mountAutofill();
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 3);
    await focusField(harness.field());
    expect(optionCalls()).toEqual([]);
    expect(fake.getRequests).toEqual([]);
  });

  it("does not start while disabled, and starts once enabled", async () => {
    supportPasskeys(true);
    const harness = await mountAutofill(false);
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 2);
    expect(optionCalls()).toEqual([]);
    nextRequest();
    await harness.setEnabled(true);
    expect(optionCalls()).toHaveLength(1);
  });

  it("an options refusal is quiet: no browser request, no refusal, and the next refresh asks again", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    api.current.on("POST", OPTIONS, refused(429, "rate_limited"));
    const harness = await mountAutofill();
    expect(fake.getRequests).toEqual([]);
    expect(harness.refusedCalls).not.toHaveBeenCalled();
    nextRequest();
    await harness.clock.advance(AUTOFILL_REFRESH_MS);
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests).toHaveLength(1);
  });
});

describe("TST-0205: the refresh and the restarts", () => {
  it("aborts and starts again 110 seconds after the request began, while visible and unfocused", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    await harness.clock.advance(AUTOFILL_REFRESH_MS - 1);
    expect(optionCalls()).toHaveLength(1);
    nextRequest();
    await harness.clock.advance(1);
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
    expect(fake.getRequests[1]?.signal?.aborted).toBe(false);
    expect(harness.refusedCalls).not.toHaveBeenCalled();
  });

  it("skips the timed refresh while the tab is hidden, and starts again when it is visible", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    setVisibility("hidden");
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 3);
    expect(optionCalls()).toHaveLength(1);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(false);
    nextRequest();
    await becomeVisibility("visible");
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
  });

  it("skips the timed refresh while the field has focus, so an open list stays; after the field loses focus the next one runs", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    await focusField(harness.field());
    await harness.clock.advance(AUTOFILL_REFRESH_MS);
    expect(optionCalls()).toHaveLength(1);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(false);
    await blurField(harness.field());
    nextRequest();
    await harness.clock.advance(AUTOFILL_REFRESH_MS);
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
  });

  it("starts again when the field gains focus with a request older than 90 seconds, and not before", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    await harness.clock.advance(90_000);
    await focusField(harness.field());
    expect(optionCalls()).toHaveLength(1);
    await blurField(harness.field());
    await harness.clock.advance(1);
    nextRequest();
    await focusField(harness.field());
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
  });

  it("a browser error is quiet and asks again only at the next start: here, focus", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    api.current.on("POST", OPTIONS, ok(SIGN_IN_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    const harness = await mountAutofill();
    expect(optionCalls()).toHaveLength(1);
    expect(harness.refusedCalls).not.toHaveBeenCalled();
    nextRequest();
    await focusField(harness.field());
    expect(optionCalls()).toHaveLength(2);
  });
});

describe("TST-0205: a picked passkey", () => {
  it("is posted to signin verify, and signing in ends autofill", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    const request = nextRequest();
    api.current.on("POST", VERIFY, SIGNED_IN);
    const harness = await mountAutofill();
    await act(async () => request.resolve(assertion()));
    await settle();
    expect(verifyCalls()).toEqual([
      {
        credential: {
          id: "-_-_AQID",
          rawId: "-_-_AQID",
          type: "public-key",
          response: { clientDataJSON: expect.any(String), authenticatorData: "SZYN5Q", signature: "MEUCIQ", userHandle: "dXNlcl9h" },
        },
      },
    ]);
    expect(harness.signedIn).toHaveBeenCalledTimes(1);
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 2);
    expect(optionCalls()).toHaveLength(1);
  });

  it("sends a passkey made at sign-up, whose user handle is its 22-character handle and not a user id, as the browser gave it", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    const handle = "Q2xhcmEtc2lnbi11cC1oYQ";
    const request = nextRequest();
    api.current.on("POST", VERIFY, SIGNED_IN);
    const harness = await mountAutofill();
    await act(async () => request.resolve(assertion(undefined, bytes(handle))));
    await settle();
    const sent = verifyCalls()[0] as { credential: { response: { userHandle: string } } };
    expect(new TextDecoder().decode(Uint8Array.from(atob(sent.credential.response.userHandle.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))).toBe(handle);
    expect(harness.signedIn).toHaveBeenCalledTimes(1);
  });

  it("a refusal tells the card and starts again quietly; a second refusal in a row waits for the next start", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    const first = nextRequest();
    api.current.on("POST", VERIFY, refused(400, "invalid_request"), refused(400, "invalid_request"));
    const harness = await mountAutofill();
    const second = nextRequest();
    await act(async () => first.resolve(assertion()));
    await settle();
    expect(harness.refusedCalls).toHaveBeenCalledTimes(1);
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests).toHaveLength(2);

    await act(async () => second.resolve(assertion()));
    await settle();
    expect(harness.refusedCalls).toHaveBeenCalledTimes(2);
    expect(optionCalls()).toHaveLength(2);

    nextRequest();
    await harness.clock.advance(AUTOFILL_REFRESH_MS);
    expect(optionCalls()).toHaveLength(3);
    expect(harness.signedIn).not.toHaveBeenCalled();
  });

  it("the timed refresh and focus never cut a verify short", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    const request = nextRequest();
    const answer = api.current.hold("POST", VERIFY);
    const harness = await mountAutofill();
    await act(async () => request.resolve(assertion()));
    await settle();
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 2);
    await focusField(harness.field());
    await becomeVisibility("visible");
    expect(optionCalls()).toHaveLength(1);
    await act(async () => answer(SIGNED_IN));
    await settle();
    expect(harness.signedIn).toHaveBeenCalledTimes(1);
  });
});

describe("TST-0205: one request at a time", () => {
  it("stop() aborts the request at once, nothing restarts it by itself, and its late answer is dropped", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    act(() => harness.autofill().stop());
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
    await harness.clock.advance(AUTOFILL_REFRESH_MS * 3);
    expect(optionCalls()).toHaveLength(1);
    expect(verifyCalls()).toEqual([]);
    expect(harness.refusedCalls).not.toHaveBeenCalled();
  });

  it("stop() during the options request drops them: the browser is never asked", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    const options = api.current.hold("POST", OPTIONS);
    const harness = await mountAutofill();
    act(() => harness.autofill().stop());
    await act(async () => options(ok(SIGN_IN_OPTIONS)));
    await settle();
    expect(fake.getRequests).toEqual([]);
  });

  it("a passkey the browser gives after stop() is not posted", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    let resolveLate!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    api.current.on("POST", OPTIONS, ok(SIGN_IN_OPTIONS));
    // A browser that answers even though the signal aborted, as Playwright's virtual authenticator does.
    (navigator.credentials as { get: unknown }).get = (options: CredentialRequestOptions) => {
      signal = options.signal ?? undefined;
      return new Promise((resolve) => (resolveLate = resolve));
    };
    const harness = await mountAutofill();
    act(() => harness.autofill().stop());
    expect(signal?.aborted).toBe(true);
    await act(async () => resolveLate(assertion()));
    await settle();
    expect(verifyCalls()).toEqual([]);
    expect(harness.signedIn).not.toHaveBeenCalled();
  });

  it("disabling aborts the request, and enabling starts a new one", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    await harness.setEnabled(false);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
    nextRequest();
    await harness.setEnabled(true);
    expect(optionCalls()).toHaveLength(2);
    expect(fake.getRequests[1]?.signal?.aborted).toBe(false);
  });

  it("unmounting aborts the request and leaves no timer", async () => {
    setVisibility("visible");
    supportPasskeys(true);
    nextRequest();
    const harness = await mountAutofill();
    expect(harness.clock.pending()).toBe(1);
    await harness.unmount();
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
    expect(harness.clock.pending()).toBe(0);
  });
});

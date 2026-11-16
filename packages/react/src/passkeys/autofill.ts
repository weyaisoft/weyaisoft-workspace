// SPDX-License-Identifier: MIT
// Passkey autofill (ARC-0131, REQ-0195, review 17 section 7 and section 12 points 5, 6 and 16): the sign-in card's
// email field asks the browser for a conditional passkey sign-in, so the browser offers the person's saved passkeys in
// the field's own autofill list. Picking one signs in through the existing signin verify; the hook draws nothing.
//
// It starts when it is enabled (the card shows the email field, publicConfig's passkeys is true, no second step is on
// screen and no other sign-in is under way) and PublicKeyCredential.isConditionalMediationAvailable() resolves true. A
// start posts POST /passkeys/signin/options with { conditional: true }, which never answers a second step's options
// (ARC-0128), then calls navigator.credentials.get with mediation "conditional" and an AbortSignal.
//
// The challenge cookie lasts 120 seconds, so the request is aborted and started again 110 seconds after it began, only
// while the tab is visible and the field does not have focus, so the refresh never closes an open list; a refresh that
// is skipped is tried again 110 seconds later. It also starts again when the tab becomes visible, when the field gains
// focus with a request older than 90 seconds (or none running), and quietly after a refusal. One request runs at a time:
// stop(), disabling it and unmounting abort it first, and an aborted request's answer is dropped without an error.
//
// Two choices the review leaves open: a browser that ends the request with an error (most often NotAllowedError) is
// not asked again at once but at the next start above, and after two refusals in a row the hook also waits for the next
// start instead of starting again at once, so an authenticator that answers without a person cannot loop.
//
// The clock and the timers come from a parameter that defaults to the real ones, so tests can drive the refresh.

import { useEffect, useMemo, useRef } from "react";

import { autofillOptions, verifyPasskeySignIn } from "./api.js";
import { getAssertion } from "./webauthn.js";

/** The clock and timers the hook uses; the real ones by default. */
export interface AutofillClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const REAL_CLOCK: AutofillClock = Object.freeze({
  now: () => Date.now(),
  setTimeout: (callback: () => void, ms: number): unknown => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle: unknown): void => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
});

/** The timed refresh, 10 seconds inside the challenge cookie's 120. */
export const AUTOFILL_REFRESH_MS = 110_000;
/** A request older than this is started again when the field gains focus. */
export const AUTOFILL_STALE_ON_FOCUS_MS = 90_000;

export interface PasskeyAutofillOptions {
  readonly basePath: string;
  /** True while the card shows the email field with passkeys on, no second step and no other sign-in under way. */
  readonly enabled: boolean;
  /** The email field: its focus decides the refresh and the restart on focus. */
  readonly field: { readonly current: HTMLInputElement | null };
  /** A picked passkey signed in: the server has set the session cookies. */
  readonly onSignedIn: () => void;
  /** The server refused a picked passkey; autofill has already started again. */
  readonly onRefused: () => void;
  readonly clock?: AutofillClock;
}

export interface PasskeyAutofill {
  /** Aborts the request now, before another way to sign in starts; it starts again only by one of the hook's rules. */
  stop(): void;
}

/** True when the browser says it can run a conditional passkey request; false for no answer, a refusal or an error. */
async function conditionalAvailable(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const constructor = (window as { PublicKeyCredential?: { isConditionalMediationAvailable?: unknown } }).PublicKeyCredential;
  if (constructor === undefined || constructor === null || typeof constructor.isConditionalMediationAvailable !== "function") return false;
  try {
    return (await (constructor.isConditionalMediationAvailable as () => Promise<unknown>).call(constructor)) === true;
  } catch {
    return false;
  }
}

type Phase = "idle" | "asking" | "verifying";

export function usePasskeyAutofill(options: PasskeyAutofillOptions): PasskeyAutofill {
  const latest = useRef(options);
  latest.current = options;
  const control = useRef<{ stop(): void } | null>(null);
  const { enabled, basePath } = options;

  useEffect(() => {
    if (!enabled) return undefined;
    const clock = latest.current.clock ?? REAL_CLOCK;
    let alive = true;
    let available = false;
    let phase: Phase = "idle";
    let controller: AbortController | null = null;
    let startedAt = 0;
    let timer: unknown = null;
    let refusals = 0;

    const focused = (): boolean => {
      const field = latest.current.field.current;
      return field !== null && field.ownerDocument.activeElement === field;
    };
    const visible = (): boolean => document.visibilityState !== "hidden";

    const abort = (): void => {
      if (controller !== null) controller.abort();
      controller = null;
      phase = "idle";
    };
    const clearTimer = (): void => {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
    };
    const schedule = (): void => {
      clearTimer();
      timer = clock.setTimeout(onTimer, AUTOFILL_REFRESH_MS);
    };

    const start = (): void => {
      if (!alive || !available || phase === "verifying") return;
      abort();
      const own = new AbortController();
      controller = own;
      phase = "asking";
      startedAt = clock.now();
      schedule();
      void run(own);
    };

    const run = async (own: AbortController): Promise<void> => {
      const current = (): boolean => alive && controller === own && !own.signal.aborted;
      const json = await autofillOptions(latest.current.basePath);
      if (!current()) return;
      if (json === null) {
        phase = "idle";
        return;
      }
      const ceremony = await getAssertion(json, { mediation: "conditional", signal: own.signal });
      if (!current()) return;
      if (ceremony.kind !== "ok") {
        // NotAllowedError or another browser error: nothing is shown, and the next start rule asks again.
        phase = "idle";
        return;
      }
      phase = "verifying";
      const signedIn = await verifyPasskeySignIn(latest.current.basePath, ceremony.credential);
      if (!current()) return;
      phase = "idle";
      controller = null;
      if (signedIn) {
        clearTimer();
        latest.current.onSignedIn();
        return;
      }
      refusals += 1;
      latest.current.onRefused();
      if (refusals < 2) start();
    };

    function onTimer(): void {
      timer = null;
      if (!alive) return;
      if (phase === "verifying" || !visible() || focused()) {
        schedule();
        return;
      }
      refusals = 0;
      start();
    }

    const onVisibility = (): void => {
      if (!visible() || phase === "verifying") return;
      refusals = 0;
      start();
    };
    const onFocus = (): void => {
      if (phase === "verifying") return;
      if (phase === "asking" && clock.now() - startedAt <= AUTOFILL_STALE_ON_FOCUS_MS) return;
      refusals = 0;
      start();
    };

    const field = latest.current.field.current;
    field?.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    control.current = {
      stop: () => {
        abort();
        clearTimer();
      },
    };
    void conditionalAvailable().then((yes) => {
      if (!alive || !yes) return;
      available = true;
      start();
    });

    return () => {
      alive = false;
      abort();
      clearTimer();
      field?.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      control.current = null;
    };
  }, [enabled, basePath]);

  return useMemo(() => ({ stop: () => control.current?.stop() }), []);
}

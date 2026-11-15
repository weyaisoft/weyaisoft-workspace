// SPDX-License-Identifier: MIT
// useReverification (ARC-0121, REQ-0187; review 16 section 9 and section 14 point 21): an app's own sensitive action,
// guarded on its server by requireRecentVerification, wrapped so a stale confirmation of identity is asked for and the
// action tried once more. The wrapped function calls fn; when fn answers { ok: false, error: "reverification_required" }
// (core's Node helper, passed through the app's own server function) or throws an error whose data carries that code
// (the ConvexError of @evo-auth/convex's helper), it asks the confirm-identity dialog to open with the app's title and
// description, and once the person has confirmed, with the token the host has made current (the one the confirmation
// answered, or a refresh), it calls fn once more. That second result is returned as it is, a throw included. Anything
// else from the first call is returned or thrown unchanged, and a dialog closed without a confirmation returns the first
// refusal.
//
// The dialog is the existing confirm-identity dialog, whose host AuthProvider renders once (review 16 section 17 point
// 11): it shows the title and description as plain text, never as markup, and the neutral defaults without them, and
// settles a confirmation only once the held token carries the new confirmation time. With no host the dialog cannot
// open, so the first refusal is returned as it is.

import { createContext, useCallback, useContext, useRef } from "react";

/** The app's text for the dialog; each is shown as plain text, and a default stands in for one left out. */
export interface UseReverificationOptions {
  readonly title?: string;
  readonly description?: string;
}

/** What the dialog is asked to show: the app's title and description, or neither for the defaults. */
export interface ReverificationRequest {
  readonly title?: string;
  readonly description?: string;
}

/**
 * Opens the confirm-identity dialog for one request and settles once it closes: true when the person confirmed their
 * identity and the held token carries the new confirmation time, false when they closed it without confirming.
 */
export type ReverificationHost = (request: ReverificationRequest) => Promise<boolean>;

/** The host that opens the dialog, provided by the component that renders it; null when none is mounted. */
export const ReverificationHostContext = createContext<ReverificationHost | null>(null);
ReverificationHostContext.displayName = "EvoReverificationHost";

const REQUIRED = "reverification_required";

type Settled<T> = { readonly kind: "value"; readonly value: T } | { readonly kind: "error"; readonly error: unknown };

/** True for a refusal that asks for a recent confirmation: the Node helper's answer or the Convex helper's error. */
export function isReverificationRequired(outcome: Settled<unknown>): boolean {
  if (outcome.kind === "value") {
    const value = outcome.value as { readonly ok?: unknown; readonly error?: unknown } | null;
    return value !== null && typeof value === "object" && value.ok === false && value.error === REQUIRED;
  }
  const error = outcome.error as { readonly data?: unknown } | null;
  const data = error !== null && typeof error === "object" ? (error.data as { readonly code?: unknown } | null) : null;
  return data !== null && typeof data === "object" && data.code === REQUIRED;
}

function requireText(value: unknown, name: string): string | undefined {
  if (value !== undefined && typeof value !== "string") throw new TypeError(`useReverification: options.${name} must be a string or left out`);
  return value;
}

async function settle<T>(run: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { kind: "value", value: await run() };
  } catch (error) {
    return { kind: "error", error };
  }
}

function unwrap<T>(settled: Settled<T>): T {
  if (settled.kind === "error") throw settled.error;
  return settled.value;
}

/**
 * Wraps `fn`, an app's own action, so a refusal for want of a recent confirmation opens the confirm-identity dialog and,
 * once confirmed, refreshes the token and calls `fn` one more time. `options.title` and `options.description` are shown
 * in the dialog as plain text. The wrapped function keeps its identity while `options`' text is the same; it always
 * calls the latest `fn`.
 */
export function useReverification<Args extends unknown[], Result>(
  fn: (...args: Args) => Promise<Result> | Result,
  options: UseReverificationOptions = {},
): (...args: Args) => Promise<Result> {
  if (typeof fn !== "function") throw new TypeError("useReverification: fn must be a function");
  const title = requireText(options?.title, "title");
  const description = requireText(options?.description, "description");
  const host = useContext(ReverificationHostContext);
  const latest = useRef(fn);
  latest.current = fn;

  return useCallback(
    async (...args: Args): Promise<Result> => {
      const first = await settle(async () => latest.current(...args));
      if (!isReverificationRequired(first) || host === null) return unwrap(first);
      const request: ReverificationRequest = { ...(title === undefined ? {} : { title }), ...(description === undefined ? {} : { description }) };
      if (!(await host(request))) return unwrap(first);
      // The host settled once the held token carries the new vat; the action's server reads it from there.
      return latest.current(...args);
    },
    [host, title, description],
  );
}

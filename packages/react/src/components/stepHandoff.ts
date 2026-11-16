// SPDX-License-Identifier: MIT
// How a first factor hands its pending second step over (ARC-0123, REQ-0189): inside SignIn through SecondStepContext,
// which SignIn provides around its first-factor screens; outside it (SignUp on a page of its own) by going to signInUrl
// with ?evo_step=second_factor, where SignIn asks the server for the step.

import { createContext, useCallback, useContext } from "react";

import { navigation } from "../controls/navigate.js";
import { useAuthContext } from "../provider/index.js";
import { type PendingStep, SECOND_STEP_PARAM, SECOND_STEP_VALUE } from "../secondFactor/api.js";

/** Hands a pending step to the screen that shows it; afterReset opens it with the saved-password line. */
export type SecondStepHandoff = (pending: PendingStep, afterReset?: boolean) => void;

/** Provided by SignIn around its first-factor screens; null outside SignIn. */
export const SecondStepContext = createContext<SecondStepHandoff | null>(null);
SecondStepContext.displayName = "EvoSecondStep";

/** url with ?evo_step=second_factor added to its query, a fragment kept last. */
export function withStepMarker(url: string): string {
  const hash = url.indexOf("#");
  const base = hash < 0 ? url : url.slice(0, hash);
  const fragment = hash < 0 ? "" : url.slice(hash);
  const separator = !base.includes("?") ? "?" : base.endsWith("?") || base.endsWith("&") ? "" : "&";
  return `${base}${separator}${SECOND_STEP_PARAM}=${SECOND_STEP_VALUE}${fragment}`;
}

/** The hand-over for a first factor's answer: SignIn's own, or signInUrl with the marker outside SignIn. */
export function useSecondStepHandoff(): SecondStepHandoff {
  const handoff = useContext(SecondStepContext);
  const { publicConfig } = useAuthContext();
  return useCallback(
    (pending: PendingStep, afterReset?: boolean) => {
      if (handoff !== null) handoff(pending, afterReset === true);
      else {
        if (pending.takenUsername !== undefined) keepTakenUsername(pending.takenUsername);
        navigation.assign(withStepMarker(publicConfig.signInUrl));
      }
    },
    [handoff, publicConfig.signInUrl],
  );
}

// A sign-up's taken username (ARC-0137) crosses the hop to signInUrl in this tab's sessionStorage, with the time it was
// kept, and SignIn takes it with the marker, so a reload during the step finds nothing and shows no U1, as inside SignIn.
// Past the pending sign-in's lifetime the step it belongs to is gone, so an older value is ignored and removed, and a
// SignIn mounted without the marker removes it (review 18 section 15 A1).
const TAKEN_USERNAME_KEY = "evo-auth:username-taken";
/** The pending sign-in's lifetime, past which a kept name is stale. */
const TAKEN_USERNAME_LIFETIME_MS = 600_000;

function keepTakenUsername(username: string | null): void {
  try {
    window.sessionStorage.setItem(TAKEN_USERNAME_KEY, JSON.stringify({ username, keptAt: Date.now() }));
  } catch {
    // U1 is then not shown after the step; the person can add a name from the profile.
  }
}

/**
 * The taken username the hop to signInUrl carried, removed as it is read: null when the name was taken but not recalled,
 * undefined when there is none or it is stale.
 */
export function takeTakenUsername(): string | null | undefined {
  try {
    const raw = window.sessionStorage.getItem(TAKEN_USERNAME_KEY);
    window.sessionStorage.removeItem(TAKEN_USERNAME_KEY);
    if (raw === null) return undefined;
    const entry: unknown = JSON.parse(raw);
    if (typeof entry !== "object" || entry === null) return undefined;
    const { username, keptAt } = entry as { username?: unknown; keptAt?: unknown };
    if ((typeof username !== "string" && username !== null) || typeof keptAt !== "number") return undefined;
    const age = Date.now() - keptAt;
    return age >= 0 && age <= TAKEN_USERNAME_LIFETIME_MS ? username : undefined;
  } catch {
    return undefined;
  }
}

/** Removes a kept taken username: SignIn mounted without the step marker, so the step it belonged to is not this one. */
export function forgetTakenUsername(): void {
  try {
    window.sessionStorage.removeItem(TAKEN_USERNAME_KEY);
  } catch {
    // Nothing was kept.
  }
}

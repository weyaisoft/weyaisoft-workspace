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
      else navigation.assign(withStepMarker(publicConfig.signInUrl));
    },
    [handoff, publicConfig.signInUrl],
  );
}

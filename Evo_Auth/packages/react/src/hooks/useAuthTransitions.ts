// SPDX-License-Identifier: MIT
// useAuthTransitions (ARC-0156): what a server-rendered page does when the provider's state moves under it. A framework
// package calls it from a component rendered inside AuthProvider and passes its own way to re-render the page on the
// server: Next.js's router.refresh, React Router's revalidate. It renders nothing. Each value is compared with the one
// held before, so the first render does nothing; and while this tab's own sign-out is navigating to afterSignOutUrl (the
// provider's signingOut) it does nothing at all, so that navigation is never raced (review 19 section 13 S1).
//
// - Another tab signed in as someone else (identityChanged turns true): window.location.reload().
// - Signed in, then signed out, not by this tab's sign-out: a hidden tab (another tab signed out) reloads; a visible one
//   (a 401 from a ban or a revoked session, or Sign out everywhere) calls refresh(), so the server renders signed out.
// - The active organisation changes while signed in: refresh().

import { useEffect, useRef } from "react";

import { useAuth } from "./useAuth.js";
import { useOrganization } from "./useOrganization.js";

export interface UseAuthTransitionsOptions {
  /** Re-renders the current page on the server. Called with no argument; the latest function given is the one called. */
  readonly refresh: () => void;
}

interface Held {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly identityChanged: boolean;
  /** The active organisation's id; null for none; undefined until it is first known. */
  readonly organizationId: string | null | undefined;
}

export function useAuthTransitions({ refresh }: UseAuthTransitionsOptions): void {
  const { isLoaded, isSignedIn, identityChanged, signingOut } = useAuth();
  const organization = useOrganization();
  const held = useRef<Held | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  // Known only once its detail has loaded; while it loads the last known id stands.
  const organizationNow = !isSignedIn ? null : organization.isLoaded ? (organization.organization?.id ?? null) : undefined;

  useEffect(() => {
    const before = held.current;
    held.current = {
      isLoaded,
      isSignedIn,
      identityChanged,
      organizationId: organizationNow === undefined ? before?.organizationId : organizationNow,
    };
    if (signingOut || before === null) return;
    if (identityChanged && !before.identityChanged) {
      window.location.reload();
      return;
    }
    if (before.isLoaded && before.isSignedIn && !isSignedIn) {
      if (document.visibilityState === "hidden") window.location.reload();
      else refreshRef.current();
      return;
    }
    if (before.isSignedIn && isSignedIn && organizationNow !== undefined && before.organizationId !== undefined && before.organizationId !== organizationNow) {
      refreshRef.current();
    }
  }, [isLoaded, isSignedIn, identityChanged, signingOut, organizationNow]);
}

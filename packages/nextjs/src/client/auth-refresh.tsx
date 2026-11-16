// SPDX-License-Identifier: MIT
// AuthRefresh (ARC-0151): the layout renders it inside AuthProvider, and it keeps the server-rendered page in step with
// the provider. It renders no element of its own. It compares each value with the one it held before, so the first
// render does nothing; and while this tab's own sign-out is navigating to afterSignOutUrl (the provider's signingOut) it
// does nothing at all, so that navigation is never raced (review 19 section 13 S1: in WebKit a router.refresh() here
// took the tab to the sign-in page instead).
//
// - Another tab signed in as someone else (identityChanged turns true): window.location.reload().
// - Signed in, then signed out, not by this tab's sign-out: a hidden tab (another tab signed out) reloads; a visible
//   one (a 401 from a ban or a revoked session, or Sign out everywhere) calls router.refresh(), so the server
//   components render signed out. A visible tab hit by a 401 keeps Next.js's Back cache; only the same person sees it.
// - The active organisation changes while signed in: router.refresh().
// - The address carries the loop-guard marker with the value 1, as it does after a client-side handshake, which leaves
//   the layout mounted so the provider's own strip at mount never runs: history.replaceState with the same path, the
//   other parameters and the fragment, once for that address, with no navigation and no refetch.

import { useAuth, useOrganization } from "@evo-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef } from "react";

import { searchWithoutParam } from "../marker.js";

export interface AuthRefreshProps {
  /** The browser config the layout gives AuthProvider, publicConfig(authConfig): its loop-guard parameter's name is read. */
  readonly publicConfig: { readonly loopGuardParam: string };
}

interface Held {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly identityChanged: boolean;
  /** The active organisation's id; null for none; undefined until it is first known. */
  readonly organizationId: string | null | undefined;
}

export function AuthRefresh({ publicConfig }: AuthRefreshProps): ReactNode {
  const { isLoaded, isSignedIn, identityChanged, signingOut } = useAuth();
  const organization = useOrganization();
  const router = useRouter();
  const held = useRef<Held | null>(null);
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
      else router.refresh();
      return;
    }
    if (before.isSignedIn && isSignedIn && organizationNow !== undefined && before.organizationId !== undefined && before.organizationId !== organizationNow) {
      router.refresh();
    }
  }, [isLoaded, isSignedIn, identityChanged, signingOut, organizationNow, router]);

  // useSearchParams suspends where the page is rendered statically; the strip waits on its own boundary.
  return (
    <Suspense fallback={null}>
      <MarkerStrip name={publicConfig.loopGuardParam} paused={signingOut} />
    </Suspense>
  );
}

function MarkerStrip({ name, paused }: { readonly name: string; readonly paused: boolean }): null {
  const params = useSearchParams();
  const marked = params.getAll(name).includes("1");
  const stripped = useRef<string | null>(null);

  useEffect(() => {
    if (paused || !marked) return;
    const { pathname, search, hash } = window.location;
    const address = `${pathname}${search}${hash}`;
    if (stripped.current === address) return;
    stripped.current = address;
    const kept = searchWithoutParam(search, name);
    if (kept !== null) window.history.replaceState(window.history.state, "", `${pathname}${kept}${hash}`);
  }, [marked, name, paused, params]);

  return null;
}

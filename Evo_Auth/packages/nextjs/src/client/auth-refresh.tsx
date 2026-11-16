// SPDX-License-Identifier: MIT
// AuthRefresh (ARC-0151): the layout renders it inside AuthProvider, and it keeps the server-rendered page in step with
// the provider. It renders no element of its own. The decisions (reload on an identity change, reload or refresh when
// the session ends, refresh when the active organisation changes, nothing while this tab's own sign-out navigates) are
// @evo-auth/react's useAuthTransitions; this file gives it router.refresh() as the way to re-render, so the server
// components render signed out, and adds the address-bar strip:
// - The address carries the loop-guard marker with the value 1, as it does after a client-side handshake, which leaves
//   the layout mounted so the provider's own strip at mount never runs: history.replaceState with the same path, the
//   other parameters and the fragment, once for that address, with no navigation and no refetch.
// A visible tab hit by a 401 keeps Next.js's Back cache; only the same person sees it.

import { useAuth, useAuthTransitions } from "@evo-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef } from "react";

import { searchWithoutParam } from "../marker.js";

export interface AuthRefreshProps {
  /** The browser config the layout gives AuthProvider, publicConfig(authConfig): its loop-guard parameter's name is read. */
  readonly publicConfig: { readonly loopGuardParam: string };
}

export function AuthRefresh({ publicConfig }: AuthRefreshProps): ReactNode {
  const { signingOut } = useAuth();
  const router = useRouter();
  // The decisions are @evo-auth/react's (useAuthTransitions); Next.js's part is how a page is re-rendered on the server.
  useAuthTransitions({ refresh: () => router.refresh() });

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

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// Who the styled components are rendering for. UserButton and UserProfile render their stateful part keyed by the
// user id, so nothing made under one identity (an open dialog, a message, a list, a request in flight) is rendered under
// another: a change of user, or signing out, discards all of it. Signed out is its own identity.
//
// The reverification markers carry no user, so only the first identity a component knows may act on them. When that
// first identity is signed out, the markers are removed from the address bar and nothing opens, then or after a later
// sign-in in the same tab.

import { useEffect, useState } from "react";

import { useAuthContext } from "../provider/index.js";
import { hasMarkers, removeMarkers } from "./reverify.js";

export interface Identity {
  /** The signed-in user's id; null while loading and when signed out. */
  readonly userId: string | null;
  /** True when this user is the first identity this component knew, so a return from reverification may be honoured. */
  readonly mayReturn: boolean;
}

export function useIdentity(): Identity {
  const { isLoaded, isSignedIn, userId, user } = useAuthContext();
  // undefined until the provider has loaded; null when signed out.
  const current = !isLoaded ? undefined : isSignedIn && userId !== null && user !== null ? userId : null;
  const [first, setFirst] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (first !== undefined || current === undefined) return;
    if (current === null && hasMarkers()) removeMarkers();
    setFirst(current);
  }, [first, current]);

  return {
    userId: current ?? null,
    mayReturn: typeof current === "string" && (first === undefined || first === current),
  };
}

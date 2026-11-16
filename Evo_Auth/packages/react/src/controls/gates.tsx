// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// The components that show their children for one auth state (ARC-0018) and the one that sends a signed-out visitor to
// the sign-in page. Each renders nothing in any other state.

import { type ReactNode, useEffect, useRef } from "react";

import { useAuthContext } from "../provider/index.js";
import { navigation } from "./navigate.js";
import { currentRedirect, withRedirect } from "./redirect.js";

export interface GateProps {
  readonly children?: ReactNode;
}

/** Its children, once the provider has loaded and the user is signed in. */
export function SignedIn({ children }: GateProps): ReactNode {
  const { isLoaded, isSignedIn } = useAuthContext();
  return isLoaded && isSignedIn ? children : null;
}

/** Its children, once the provider has loaded and nobody is signed in. */
export function SignedOut({ children }: GateProps): ReactNode {
  const { isLoaded, isSignedIn } = useAuthContext();
  return isLoaded && !isSignedIn ? children : null;
}

/** Its children, while the provider is still finding out whether anyone is signed in. */
export function AuthLoading({ children }: GateProps): ReactNode {
  const { isLoaded } = useAuthContext();
  return isLoaded ? null : children;
}

/**
 * Renders nothing. Once the provider has loaded and nobody is signed in, it sends the browser to signInUrl, once, with
 * redirect set to the current path and query (no fragment) when that is a relative path the redirect rule accepts, and
 * with no redirect parameter when it is not. The address is kept nowhere. While this tab's own signOut() is navigating
 * to afterSignOutUrl (signingOut), it does nothing, so that navigation is not replaced (ARC-0151).
 */
export function RedirectToSignIn(): ReactNode {
  const { isLoaded, isSignedIn, signingOut, publicConfig } = useAuthContext();
  const sent = useRef(false);
  const due = isLoaded && !isSignedIn && !signingOut;
  const { signInUrl } = publicConfig;
  useEffect(() => {
    if (!due || sent.current) return;
    sent.current = true;
    navigation.assign(withRedirect(signInUrl, currentRedirect()));
  }, [due, signInUrl]);
  return null;
}

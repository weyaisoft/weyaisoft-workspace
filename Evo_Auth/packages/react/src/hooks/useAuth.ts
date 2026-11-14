// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// useAuth (ARC-0018): the provider's state and its two operations, as one object.

import { useMemo } from "react";

import { type GetTokenOptions, useAuthContext } from "../provider/index.js";

export interface UseAuthResult {
  /** False only while a page with no initialState is still finding out whether it is signed in. */
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly userId: string | null;
  readonly sessionId: string | null;
  /** The current access token, or null when signed out. Nothing is cached here: each call asks the provider. */
  readonly getToken: (options?: GetTokenOptions) => Promise<string | null>;
  /** Signs out on the server, then goes to afterSignOutUrl. Rejects, changing nothing, if the server did not answer 200. */
  readonly signOut: () => Promise<void>;
  /**
   * True once this tab's refresh answered with another user's token because another tab signed in as someone else. The
   * tab is then signed out and this stays true until the page loads again; the app decides what to do, for example reload.
   */
  readonly identityChanged: boolean;
}

export function useAuth(): UseAuthResult {
  const { isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged } = useAuthContext();
  return useMemo(
    () => ({ isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged }),
    [isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged],
  );
}

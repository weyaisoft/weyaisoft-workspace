// SPDX-License-Identifier: MIT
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
  /**
   * True once this tab's own signOut() or account deletion has had its 200 and is navigating to afterSignOutUrl, until
   * the page unloads;
   * false for every other way into signed out (another tab, a 401, an identity change, "Sign out everywhere"). A
   * component that refreshes the page on sign-out does nothing while it is true, so this tab's navigation wins.
   */
  readonly signingOut: boolean;
}

export function useAuth(): UseAuthResult {
  const { isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged, signingOut } = useAuthContext();
  return useMemo(
    () => ({ isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged, signingOut }),
    [isLoaded, isSignedIn, userId, sessionId, getToken, signOut, identityChanged, signingOut],
  );
}

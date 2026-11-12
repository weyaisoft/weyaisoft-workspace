// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020
// ConvexProviderWithEvoAuth (ARC-0020): Convex's ConvexProviderWithAuth with a useAuth adapter fed by <AuthProvider>.
// Nothing here keeps, logs or decodes a token: fetchAccessToken asks the provider for it each time Convex asks.

import { ConvexProviderWithAuth } from "convex/react";
import { type ComponentProps, type ReactNode, useCallback } from "react";

import { useAuthContext } from "../provider/index.js";

type ConvexProviderProps = ComponentProps<typeof ConvexProviderWithAuth>;

export interface ConvexProviderWithEvoAuthProps {
  /** The Convex client, such as a ConvexReactClient. */
  readonly client: ConvexProviderProps["client"];
  readonly children?: ReactNode;
}

type FetchAccessToken = ReturnType<ConvexProviderProps["useAuth"]>["fetchAccessToken"];

/**
 * What Convex calls to read the auth state. Convex sets its auth again, and so runs every query again, whenever
 * fetchAccessToken changes, so that function depends only on the signed-in user id (and getToken, which is the same
 * function for the life of the provider). A token refresh changes neither.
 */
function useEvoAuth(): ReturnType<ConvexProviderProps["useAuth"]> {
  const { isLoaded, isSignedIn, userId, getToken } = useAuthContext();

  // userId is not read inside the callback: it is a dependency so that a different user gets a new function and
  // Convex signs in again as that user.
  const fetchAccessToken = useCallback<FetchAccessToken>(
    async ({ forceRefreshToken }) => {
      try {
        return await getToken({ force: forceRefreshToken });
      } catch {
        // A refresh that failed for a passing reason must not sign Convex out while the provider is signed in, so
        // fall back to the token still held. An unforced call that rejects has nothing to fall back to.
        if (!forceRefreshToken) return null;
      }
      try {
        return await getToken();
      } catch {
        return null;
      }
    },
    [userId, getToken],
  );

  return { isLoading: !isLoaded, isAuthenticated: isSignedIn, fetchAccessToken };
}

/** Gives the Convex client the signed-in user's access token. Render it inside <AuthProvider>. */
export function ConvexProviderWithEvoAuth({ client, children }: ConvexProviderWithEvoAuthProps): ReactNode {
  return (
    <ConvexProviderWithAuth client={client} useAuth={useEvoAuth}>
      {children}
    </ConvexProviderWithAuth>
  );
}

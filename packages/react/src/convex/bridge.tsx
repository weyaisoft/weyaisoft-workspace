// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020
// ConvexProviderWithEvoAuth (ARC-0020): Convex's ConvexProviderWithAuth with a useAuth adapter fed by <AuthProvider>.
// Nothing here stores, logs or decodes a token between calls: fetchAccessToken asks the provider each time Convex asks.
//
// The rule for a forced fetch: Convex asks for a forced token after the server refused the one it holds, and when it
// refetches before expiry. If it is handed the token it already has after a refusal, it clears its auth for good, and
// nothing brings it back while the provider stays signed in. So a forced fetch resolves with a token different from
// the one the provider held when the call began, or with null once the provider holds none (it signed out, or the
// held token reached its deadline). Until then it waits, asking the provider's own getToken() again at a fixed
// interval; the provider is the one retrying the refresh, and it ends the wait by getting a new token or by going
// signed out when the held one runs out.

import { ConvexProviderWithAuth } from "convex/react";
import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef } from "react";

import { type AuthContextValue, useAuthContext } from "../provider/index.js";

type ConvexProviderProps = ComponentProps<typeof ConvexProviderWithAuth>;

export interface ConvexProviderWithEvoAuthProps {
  /** The Convex client, such as a ConvexReactClient. */
  readonly client: ConvexProviderProps["client"];
  readonly children?: ReactNode;
}

type FetchAccessToken = ReturnType<ConvexProviderProps["useAuth"]>["fetchAccessToken"];
type GetToken = AuthContextValue["getToken"];

/**
 * How often a waiting forced fetch asks the provider whether its token changed. The read is local and makes no request
 * of its own, and the provider's shortest retry delay is one second, so a quarter second finds a new token well inside
 * one retry period while costing four memory reads a second.
 */
const RECHECK_MS = 250;

/** One forced fetch in progress. cancel() ends it with null at once and leaves no timer behind. */
interface ForcedFetch {
  readonly result: Promise<string | null>;
  cancel(): void;
}

/**
 * Reads the held token, asks for one forced refresh, and resolves with the first token that differs from the held
 * one, or with null once the provider holds none. It makes no forced request after the first. A rejection of the
 * forced refresh counts as "no new token yet"; a rejection of a plain read resolves null, since nothing then says
 * whether the provider has a token.
 */
function forcedFetch(getToken: GetToken): ForcedFetch {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: () => void = () => undefined;

  const pause = (): Promise<void> =>
    new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, RECHECK_MS);
    });

  const result = (async (): Promise<string | null> => {
    try {
      const held = await getToken();
      let next: string | null = held;
      try {
        next = await getToken({ force: true });
      } catch {
        // The forced refresh failed for a passing reason: keep waiting for the provider's own retry.
      }
      for (;;) {
        if (cancelled) return null;
        if (next === null || next !== held) return next;
        await pause();
        if (cancelled) return null;
        next = await getToken();
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();

  return {
    result,
    cancel: () => {
      cancelled = true;
      clearTimeout(timer);
      wake();
    },
  };
}

/**
 * What Convex calls to read the auth state. Convex sets its auth again, and so runs every query again, whenever
 * fetchAccessToken changes, so that function depends only on the signed-in user id (and getToken, which is the same
 * function for the life of the provider). A token refresh changes neither.
 */
function useEvoAuth(): ReturnType<ConvexProviderProps["useAuth"]> {
  const { isLoaded, isSignedIn, userId, getToken } = useAuthContext();
  // The forced fetch in flight, shared by every forced call made while it runs; dropped when it ends.
  const flight = useRef<ForcedFetch | null>(null);

  // A different user, or unmounting, ends the fetch in flight with null: Convex sets its auth again for the new user
  // and ignores the answer to the old one.
  useEffect(
    () => () => {
      flight.current?.cancel();
      flight.current = null;
    },
    [userId],
  );

  // userId is not read inside the callback: it is a dependency so that a different user gets a new function and
  // Convex signs in again as that user.
  const fetchAccessToken = useCallback<FetchAccessToken>(
    async ({ forceRefreshToken }) => {
      if (forceRefreshToken) {
        if (flight.current === null) {
          const started = forcedFetch(getToken);
          flight.current = started;
          void started.result.then(() => {
            if (flight.current === started) flight.current = null;
          });
        }
        return flight.current.result;
      }
      try {
        return await getToken({ force: false });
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

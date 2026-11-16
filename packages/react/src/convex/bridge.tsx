// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020
// ConvexProviderWithEvoAuth (ARC-0020): Convex's ConvexProviderWithAuth with a useAuth adapter fed by <AuthProvider>.
// The adapter keeps one value, the last token it handed Convex for the current user, and nothing else about tokens: it
// never logs, decodes or exposes it, and it sits beside the provider's own copy in the same memory.
//
// The rule for a forced fetch: Convex asks for a forced token after the server refused the one it holds, and when it
// refetches before expiry. Convex accepts a token only if it differs from the one it has, and if it is handed the token
// it already has after a refusal it clears its auth for good, with nothing to bring it back while the provider stays
// signed in. So a forced fetch
//   1. never resolves with a token Convex already has;
//   2. never withholds a token Convex does not have: when the provider already holds a different token it resolves with
//      it at once, with no request;
//   3. resolves null only when the provider holds no token.
// Otherwise it asks the provider for one forced refresh and waits, asking the provider's own getToken() again at a fixed
// interval; the provider is the one retrying the refresh, and it ends the wait by getting a new token or by going
// signed out when the held one runs out.

import { ConvexProviderWithAuth } from "convex/react";
import { type ComponentProps, type ReactNode, useCallback, useContext, useEffect, useRef } from "react";

import { ConfirmationTimeContext } from "../provider/confirmation.js";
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

/**
 * One forced fetch in progress. cancel() stops the polling and wakes the pause, so the result resolves with null as soon
 * as the call the fetch is waiting on settles; Convex discards the answer to a superseded fetch.
 */
interface ForcedFetch {
  readonly result: Promise<string | null>;
  cancel(): void;
}

/** The token last handed to Convex, and how to record a new one. */
interface Handed {
  current(): string | null;
  record(token: string): void;
}

/**
 * Reads the provider's token; resolves with it at once when it differs from the one Convex has. Otherwise asks for one
 * forced refresh and resolves with the first token that differs from the one Convex has, or with null once the provider
 * holds none, re-reading without a request in between. A rejection of the forced refresh counts as "no new token yet";
 * a rejection of a plain read resolves null, since nothing then says whether the provider has a token.
 */
function forcedFetch(getToken: GetToken, handed: Handed): ForcedFetch {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: () => void = () => undefined;

  const pause = (): Promise<void> =>
    new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, RECHECK_MS);
    });

  // A token Convex does not have, or null: the answer. A token it has: keep waiting.
  const isAnswer = (token: string | null): boolean => token === null || token !== handed.current();

  const result = (async (): Promise<string | null> => {
    try {
      let next = await getToken();
      if (!isAnswer(next)) {
        try {
          next = await getToken({ force: true });
        } catch {
          // The forced refresh failed for a passing reason: keep waiting for the provider's own retry.
        }
        while (!isAnswer(next)) {
          if (cancelled) return null;
          await pause();
          if (cancelled) return null;
          next = await getToken();
        }
      }
      if (cancelled) return null;
      if (next !== null) handed.record(next);
      return next;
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
 * fetchAccessToken changes, so that function depends only on the signed-in user id, the held token's confirmation time
 * (its vat claim) and getToken, which is the same function for the life of the provider. A token refresh changes none
 * of them; a confirmation of identity changes the second, so Convex takes the token that carries it before a function
 * that needs a recent confirmation is called again (useReverification), and subscribed queries run again once.
 */
function useEvoAuth(): ReturnType<ConvexProviderProps["useAuth"]> {
  const { isLoaded, isSignedIn, userId, getToken } = useAuthContext();
  const verifiedAt = useContext(ConfirmationTimeContext);
  // The forced fetch in flight, shared by every forced call made while it runs; dropped when it ends.
  const flight = useRef<ForcedFetch | null>(null);
  // The last token handed to Convex for this user, and a counter that tells a call begun for an earlier user from one
  // begun for this one, so a late answer never records its token for the wrong user.
  const lastHanded = useRef<string | null>(null);
  const generation = useRef(0);

  // A different user, or unmounting, ends the fetch in flight and forgets the token handed over: Convex sets its auth
  // again for the new user and ignores the answer to the old one.
  useEffect(
    () => () => {
      flight.current?.cancel();
      flight.current = null;
      lastHanded.current = null;
      generation.current++;
    },
    [userId],
  );

  // userId and verifiedAt are not read inside the callback: they are dependencies so that a different user, or a new
  // confirmation, gets a new function and Convex sets its auth again.
  const fetchAccessToken = useCallback<FetchAccessToken>(
    async ({ forceRefreshToken }) => {
      const mine = generation.current;
      const handed: Handed = {
        current: () => lastHanded.current,
        record: (token) => {
          if (generation.current === mine) lastHanded.current = token;
        },
      };
      if (forceRefreshToken) {
        if (flight.current === null) {
          const started = forcedFetch(getToken, handed);
          flight.current = started;
          void started.result.then(() => {
            if (flight.current === started) flight.current = null;
          });
        }
        return flight.current.result;
      }
      try {
        const token = await getToken({ force: false });
        if (token !== null) handed.record(token);
        return token;
      } catch {
        return null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, verifiedAt, getToken],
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

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// One GET from the self-service routes, tied to the identity that asked (ARC-0018, REQ-0027). The loaded value belongs
// to the user id and session id it was asked for: when either changes, or the tab goes signed out, the value is gone in
// that same render, and an answer for the earlier identity is never stored. Nothing is set after unmount. A load that
// ends without data (network failure, refusal, rate limit, malformed body) sets `failed` and is not retried on a timer;
// reload() starts another by hand, keeping what is shown until the new answer arrives.

import { useCallback, useEffect, useRef, useState } from "react";

import { useAuthContext } from "../provider/index.js";
import { type GetToken, authedRequest } from "./request.js";

interface Flight<T> {
  readonly id: string;
  readonly promise: Promise<T | null>;
}

export interface IdentityResource<T> {
  /** The value loaded for the current user and session; undefined until it has, and whenever nobody is signed in. */
  readonly value: T | undefined;
  /** True when the latest load for the current user and session ended without data. */
  readonly failed: boolean;
  /** Starts a new load by hand. Does nothing when signed out or while a load is in flight. Always the same function. */
  readonly reload: () => void;
  /** Starts a new load even if one is in flight (that one is then ignored): for callers who know the data just changed. */
  readonly restart: () => void;
}

/**
 * GET {basePath}{path} once per user and session, parsed by parse, which returns null for a body that does not have the
 * documented shape. With enabled false nothing is loaded, as when signed out.
 */
export function useIdentityResource<T>(path: string, parse: (body: unknown, userId: string) => T | null, enabled = true): IdentityResource<T> {
  const { isSignedIn, userId, sessionId, getToken, publicConfig } = useAuthContext();
  const key = enabled && isSignedIn &&userId !== null && sessionId !== null ? `${userId}\n${sessionId}` : null;
  const [version, setVersion] = useState(0);
  const [held, setHeld] = useState<{ readonly key: string; readonly value: T } | null>(null);
  // The latest load that has ended, and whether it brought data. `failed` reads it only for the load now current.
  const [outcome, setOutcome] = useState<{ readonly id: string; readonly ok: boolean } | null>(null);
  const latestGetToken = useRef<GetToken>(getToken);
  const latestKey = useRef<string | null>(key);
  const flight = useRef<Flight<T> | null>(null);
  const loading = useRef(false);
  const url = `${publicConfig.basePath}${path}`;
  // A load belongs to the identity, the address (a query naming one organisation can change) and the version.
  const currentId = key === null ? null : `${key}\n${url}\n${version}`;

  useEffect(() => {
    latestGetToken.current = getToken;
    latestKey.current = key;
  });

  useEffect(() => {
    if (key === null || userId === null || currentId === null) {
      flight.current = null;
      loading.current = false;
      return;
    }
    // A repeat run of this effect for the same request (React's development remount) joins the request in flight.
    let started = flight.current;
    if (started === null || started.id !== currentId) {
      const promise = authedRequest(latestGetToken.current, url, "GET").then(
        (answer) => (answer !== null && answer.status === 200 ? parse(answer.body, userId) : null),
        () => null,
      );
      started = { id: currentId, promise };
      flight.current = started;
      loading.current = true;
      const mine = started;
      void promise.then(() => {
        if (flight.current === mine) loading.current = false;
      });
    }
    let live = true;
    void started.promise.then((value) => {
      if (!live) return;
      if (value !== null) setHeld({ key, value });
      setOutcome({ id: currentId, ok: value !== null });
    });
    return () => {
      live = false;
    };
  }, [key, userId, currentId, url, parse]);

  const restart = useCallback(() => {
    if (latestKey.current === null) return;
    loading.current = true;
    setVersion((current) => current + 1);
  }, []);

  const reload = useCallback(() => {
    if (latestKey.current === null || loading.current) return;
    loading.current = true;
    setVersion((current) => current + 1);
  }, []);

  return {
    value: held !== null && held.key === key ? held.value : undefined,
    failed: outcome !== null && outcome.id === currentId && !outcome.ok,
    reload,
    restart,
  };
}

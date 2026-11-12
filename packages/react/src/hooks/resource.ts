// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// One GET from the self-service routes, tied to the identity that asked (ARC-0018, REQ-0027). The loaded value belongs
// to the user id and session id it was asked for: when either changes, or the tab goes signed out, the value is gone in
// that same render, and an answer for the earlier identity is never stored. Nothing is set after unmount. A failed or
// malformed answer leaves the value unloaded and is not retried on a timer.

import { useEffect, useRef, useState } from "react";

import { useAuthContext } from "../provider/index.js";
import { type GetToken, authedRequest } from "./request.js";

interface Flight<T> {
  readonly id: string;
  readonly promise: Promise<T | null>;
}

/**
 * GET {basePath}{path} once per user and session (and once more for each increase of version), parsed by parse, which
 * returns null for a body that does not have the documented shape. The result is undefined until it has loaded for the
 * current user and session, and whenever nobody is signed in.
 */
export function useIdentityResource<T>(path: string, parse: (body: unknown, userId: string) => T | null, version = 0): T | undefined {
  const { isSignedIn, userId, sessionId, getToken, publicConfig } = useAuthContext();
  const key = isSignedIn && userId !== null && sessionId !== null ? `${userId}\n${sessionId}` : null;
  const [held, setHeld] = useState<{ readonly key: string; readonly value: T } | null>(null);
  const latestGetToken = useRef<GetToken>(getToken);
  const flight = useRef<Flight<T> | null>(null);
  const url = `${publicConfig.basePath}${path}`;

  useEffect(() => {
    latestGetToken.current = getToken;
  });

  useEffect(() => {
    if (key === null || userId === null) {
      flight.current = null;
      return;
    }
    // A repeat run of this effect for the same request (React's development remount) joins the request in flight.
    const id = `${key}\n${version}`;
    if (flight.current === null || flight.current.id !== id) {
      const promise = authedRequest(latestGetToken.current, url, "GET").then(
        (answer) => (answer !== null && answer.status === 200 ? parse(answer.body, userId) : null),
        () => null,
      );
      flight.current = { id, promise };
    }
    let live = true;
    void flight.current.promise.then((value) => {
      if (live && value !== null) setHeld({ key, value });
    });
    return () => {
      live = false;
    };
  }, [key, userId, url, version, parse]);

  return held !== null && held.key === key ? held.value : undefined;
}

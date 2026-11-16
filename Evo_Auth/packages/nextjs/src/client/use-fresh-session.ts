// SPDX-License-Identifier: MIT
// useFreshSession (ARC-0151): a server action whose session check (requireAuthForAction) found the access token expired
// answers { ok: false, error: "unauthenticated" } rather than throwing, because Next.js masks a thrown error in
// production. The function this hook returns calls the action; on that answer it refreshes the token once through the
// provider (@evo-auth/react's useForceRefresh, getToken({ force: true }), which updates the session cookie) and calls the
// action once more, returning that second answer whatever it is. It never loops. A hook, because only a component can
// reach the provider.

import { isUnauthenticated, useForceRefresh } from "@evo-auth/react";
import { useCallback } from "react";

export function useFreshSession<A extends unknown[], R>(action: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const forceRefresh = useForceRefresh();
  return useCallback(
    async (...args: A): Promise<R> => {
      const first = await action(...args);
      if (!isUnauthenticated(first)) return first;
      await forceRefresh();
      return action(...args);
    },
    [action, forceRefresh],
  );
}

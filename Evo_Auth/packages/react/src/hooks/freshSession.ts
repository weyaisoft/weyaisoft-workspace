// SPDX-License-Identifier: MIT
// The two pieces a framework's "retry once with a fresh token" is made of (ARC-0156): isUnauthenticated says whether an
// action's answer is core's unauthenticated failure, and useForceRefresh gives the step that refreshes the token once
// through the provider. The framework package puts them around its own action or fetcher call; neither loops.

import { useCallback } from "react";

import { useAuth } from "./useAuth.js";

/** True for core's frozen { ok: false, error: "unauthenticated" } value and any object with exactly that ok and error. */
export function isUnauthenticated(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const { ok, error } = value as { readonly ok?: unknown; readonly error?: unknown };
  return ok === false && error === "unauthenticated";
}

/** The forced-refresh step: getToken({ force: true }) through the provider, which updates the session cookie. Stable per getToken. */
export function useForceRefresh(): () => Promise<void> {
  const { getToken } = useAuth();
  return useCallback(async () => {
    await getToken({ force: true });
  }, [getToken]);
}

// SPDX-License-Identifier: MIT
// useFreshFetcher (ARC-0159): useFetcher, for a protected fetcher form. An action whose session check
// (requireAuthForAction) found the access token expired answers a 401 holding { ok: false, error: "unauthenticated" };
// a 4xx answer runs no revalidation, so the page stays and the form keeps its input. This hook keeps the last submission
// and, when the fetcher's data turns to that value, refreshes the token once through the provider (@evo-auth/react's
// useForceRefresh, getToken({ force: true }), which updates the session cookie) and submits the kept submission once
// more. A second unauthenticated answer is left as it is: it never loops. It wraps submit only: a navigation <Form>
// and useSubmit are not covered, so protected forms use fetcher.Form or fetcher.submit.

import { isUnauthenticated, useForceRefresh } from "@evo-auth/react";
import { useCallback, useEffect, useRef } from "react";
import { type FetcherWithComponents, useFetcher } from "react-router";

type Submit = FetcherWithComponents<unknown>["submit"];

interface Kept {
  readonly args: Parameters<Submit>;
  /** Whether the retry for this submission has been made. */
  retried: boolean;
}

/** useFetcher, whose submit refreshes the token once and submits once more when the action answers unauthenticated. */
export function useFreshFetcher<T = unknown>(options?: Parameters<typeof useFetcher>[0]): FetcherWithComponents<T> {
  const fetcher = useFetcher<T>(options);
  const forceRefresh = useForceRefresh();
  const kept = useRef<Kept | null>(null);
  const { submit: rawSubmit, state, data } = fetcher;

  const submit = useCallback<Submit>(
    (...args) => {
      kept.current = { args, retried: false };
      return rawSubmit(...args);
    },
    [rawSubmit],
  );

  useEffect(() => {
    const last = kept.current;
    if (state !== "idle" || last === null || last.retried || !isUnauthenticated(data)) return;
    last.retried = true;
    void forceRefresh()
      .catch(() => undefined)
      .then(() => rawSubmit(...last.args));
  }, [state, data, forceRefresh, rawSubmit]);

  return { ...fetcher, submit } as FetcherWithComponents<T>;
}

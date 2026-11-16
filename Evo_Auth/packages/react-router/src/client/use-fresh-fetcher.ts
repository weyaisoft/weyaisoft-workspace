// SPDX-License-Identifier: MIT
// useFreshFetcher (ARC-0159): useFetcher, for a protected form. An action whose session check (requireAuthForAction)
// found the access token expired answers a 401 holding { ok: false, error: "unauthenticated" }; a 4xx answer runs no
// revalidation, so the page stays and the form keeps its input. This hook keeps each submission the fetcher makes, as
// React Router reports it while it is submitting (its method, action, encoding and body), whether it came from
// fetcher.Form or fetcher.submit. When the fetcher's data turns to the unauthenticated value, it refreshes the token once
// through the provider (@evo-auth/react's useForceRefresh, getToken({ force: true }), which updates the session cookie)
// and submits the kept submission once more. A second unauthenticated answer is left as it is: it never loops. A
// navigation <Form> and useSubmit are not covered: a protected form uses this fetcher.

import { isUnauthenticated, useForceRefresh } from "@evo-auth/react";
import { useEffect, useRef } from "react";
import { type FetcherWithComponents, type SubmitOptions, type SubmitTarget, useFetcher } from "react-router";

interface Kept {
  readonly target: SubmitTarget;
  readonly options: SubmitOptions;
  /** Whether the retry for this submission has been made. */
  retried: boolean;
}

/** The submission a submitting fetcher reports, as submit's two arguments; null when it reports none. */
function submissionOf(fetcher: FetcherWithComponents<unknown>): Pick<Kept, "target" | "options"> | null {
  const { formMethod, formAction, formEncType, formData, json, text } = fetcher;
  if (formMethod === undefined || formAction === undefined) return null;
  const target: SubmitTarget | undefined = formData ?? (json as SubmitTarget | undefined) ?? text;
  if (target === undefined) return null;
  return { target, options: { method: formMethod, action: formAction, ...(formEncType === undefined ? {} : { encType: formEncType }) } };
}

/** useFetcher, which refreshes the token once and submits once more when its action answers unauthenticated. */
export function useFreshFetcher<T = unknown>(options?: Parameters<typeof useFetcher>[0]): ReturnType<typeof useFetcher<T>> {
  const fetcher = useFetcher<T>(options);
  const forceRefresh = useForceRefresh();
  const kept = useRef<Kept | null>(null);
  // Set while this hook's own resubmission is under way, so it is not taken for a new submission.
  const resubmitting = useRef(false);
  const previous = useRef(fetcher.state);
  const { submit, state, data } = fetcher;

  // A submission is kept once, when the fetcher moves into submitting.
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (state !== "submitting" || before === "submitting") return;
    if (resubmitting.current) {
      resubmitting.current = false;
      return;
    }
    const submission = submissionOf(fetcher as FetcherWithComponents<unknown>);
    kept.current = submission === null ? null : { ...submission, retried: false };
  });

  useEffect(() => {
    const last = kept.current;
    if (state !== "idle" || last === null || last.retried || !isUnauthenticated(data)) return;
    last.retried = true;
    resubmitting.current = true;
    void forceRefresh()
      .catch(() => undefined)
      .then(() => submit(last.target, last.options));
  }, [state, data, forceRefresh, submit]);

  return fetcher;
}

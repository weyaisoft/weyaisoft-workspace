// SPDX-License-Identifier: MIT
// A page only signed-in users see. The loader's requireAuth reads the session on the server: signed in, the page shows
// who the app server says you are; with an expired token it sends the browser through the handshake once, also during a
// client-side navigation; signed out, to the sign-in page with redirect set to this page. A sign-out that settles in place
// (another tab's, a 401, Sign out everywhere) hides the page's content at once (SignedIn), and AuthRefresh's revalidation
// then runs the loader, which sends the browser to sign in.
//
// The page then shows who Convex says you are: the whoami query (convex/whoami.ts), which the Convex client runs with the
// access token ConvexProviderWithEvoAuth gives it, and which reads the token's identity. It is skipped until Convex has
// accepted the token, so the query never runs signed out and the server render, where Convex auth is still loading,
// opens no connection.
//
// "Export my data" is this page's action. requireAuthForAction answers a 401 holding { ok: false, error:
// "unauthenticated" } when the token has expired, which the action returns as it is; the button submits through
// useFreshFetcher, which refreshes the token once and submits once more. The export also needs a recent confirmation of
// identity: with none in the last 5 minutes the action answers reverification_required, and useReverification opens the
// confirm-identity dialog with the app's own title and description and runs the export once more after it.

import { requireRecentVerification } from "@evo-auth/core";
import { SignedIn, isUnauthenticated, useReverification } from "@evo-auth/react";
import { useFreshFetcher } from "@evo-auth/react-router/client";
import { useConvexAuth, useQuery } from "convex/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../convex/_generated/api.js";
import { EXPORT_CONFIRM, EXPORT_MAX_AGE_SECONDS } from "../../shared/export.js";
import { evo } from "../lib/auth.server.js";
import type { Route } from "./+types/protected";

export async function loader(args: Route.LoaderArgs) {
  const auth = await evo.requireAuth(args);
  return { name: auth.user.name, userId: auth.user.id };
}

export async function action(args: Route.ActionArgs) {
  const session = await evo.requireAuthForAction(args);
  if (!session.ok) return session.response;
  const recent = requireRecentVerification(session.auth, { maxAgeSeconds: EXPORT_MAX_AGE_SECONDS });
  if (!recent.ok) return recent;
  return { ok: true, data: { name: session.auth.user.name, userId: session.auth.user.id } } as const;
}

type ExportResult = Awaited<ReturnType<typeof action>>;

type ExportState =
  | { readonly kind: "idle" | "busy" | "unconfirmed" | "failed" }
  | { readonly kind: "done"; readonly data: { readonly name: string; readonly userId: string } };

/**
 * The export as one call that settles with the action's last answer: it submits through useFreshFetcher and waits for
 * the fetcher to come back idle. A first unauthenticated answer is not the last: useFreshFetcher submits once more.
 */
function useExport(): () => Promise<unknown> {
  const fetcher = useFreshFetcher<ExportResult>();
  const waiting = useRef<{ resolve: (value: unknown) => void; refused: boolean } | null>(null);
  const { submit, state, data } = fetcher;

  useEffect(() => {
    const call = waiting.current;
    if (call === null || state !== "idle" || data === undefined) return;
    if (isUnauthenticated(data) && !call.refused) {
      call.refused = true;
      return;
    }
    waiting.current = null;
    call.resolve(data);
  }, [state, data]);

  return useCallback(
    () =>
      new Promise<unknown>((resolve) => {
        waiting.current = { resolve, refused: false };
        void submit({ intent: "export" }, { method: "post" });
      }),
    [submit],
  );
}

function ExportData(): ReactNode {
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const runExport = useExport();
  const guarded = useReverification(runExport, EXPORT_CONFIRM);
  const run = async (): Promise<void> => {
    if (state.kind === "busy") return;
    setState({ kind: "busy" });
    try {
      const result = (await guarded()) as ExportResult;
      // The dialog closed without a confirmation: the first refusal comes back as it was.
      if ("ok" in result && result.ok) setState({ kind: "done", data: result.data });
      else setState({ kind: "error" in result && result.error === "reverification_required" ? "unconfirmed" : "failed" });
    } catch {
      setState({ kind: "failed" });
    }
  };
  return (
    <div className="evo-root export">
      <h2>Your data</h2>
      <p className="muted">The export asks you to confirm it's you when you last did so more than 5 minutes ago.</p>
      <button type="button" className="evo-button" data-evo-kind="secondary" aria-busy={state.kind === "busy" ? true : undefined} onClick={() => void run()}>
        {state.kind === "busy" ? "Exporting…" : "Export my data"}
      </button>
      {state.kind === "done" ? (
        <dl className="facts">
          <dt>Name</dt>
          <dd>{state.data.name}</dd>
          <dt>User id</dt>
          <dd>{state.data.userId}</dd>
        </dl>
      ) : state.kind === "unconfirmed" ? (
        <p role="status" className="muted">
          Not exported: it needs a recent confirmation that it's you.
        </p>
      ) : state.kind === "failed" ? (
        <p role="alert" className="notice">
          Couldn't export your data. Try again.
        </p>
      ) : null}
    </div>
  );
}

/** The signed-in user as a Convex function sees them: the whoami query, read through the page's Convex client. */
function Whoami(): ReactNode {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const identity = useQuery(api.whoami.whoami, isAuthenticated ? {} : "skip");
  if (isLoading || (isAuthenticated && identity === undefined)) return <p className="muted">Loading…</p>;
  if (!isAuthenticated || identity === null || identity === undefined) return <p>Convex did not accept the sign-in.</p>;
  return (
    <dl className="facts convex-facts">
      <dt>Name</dt>
      <dd>{identity.name}</dd>
      <dt>User id</dt>
      <dd>{identity.userId}</dd>
    </dl>
  );
}

export default function ProtectedPage({ loaderData }: Route.ComponentProps): ReactNode {
  return (
    <SignedIn>
      <h1>Protected</h1>
      <p>Only signed-in users see this page. This is who the app server says you are:</p>
      <dl className="facts">
        <dt>Name</dt>
        <dd>{loaderData.name}</dd>
        <dt>User id</dt>
        <dd>{loaderData.userId}</dd>
      </dl>
      <p>And this is who Convex says you are:</p>
      <Whoami />
      <ExportData />
    </SignedIn>
  );
}

// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0036 ARC-0024 IMP-0046
// A page only signed-in users see. Signed out, RedirectToSignIn sends the browser to the sign-in page, with redirect
// set to this page, and nothing of the page renders first. Signed in, it runs the whoami Convex query through the
// client the root route set up, which sends the evo-auth access token with it.
//
// "Export my data" is an action of the app's own that needs a recent confirmation of identity: the Convex query
// account.exportData refuses with reverification_required when the last one is older than 5 minutes, and
// useReverification then opens the confirm-identity dialog with the app's own title and description, and runs the
// query once more after the person has confirmed.

import { RedirectToSignIn, SignedIn, SignedOut, useReverification } from "@evo-auth/react";
import { createFileRoute } from "@tanstack/react-router";
import { ConvexError } from "convex/values";
import { useConvex, useConvexAuth, useQuery } from "convex/react";
import { type ReactNode, useState } from "react";

import { api } from "../../convex/_generated/api.js";
import { EXPORT_CONFIRM } from "../../shared/export.js";

export const Route = createFileRoute("/protected")({
  component: ProtectedPage,
});

function ProtectedPage(): ReactNode {
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <h1>Protected</h1>
        <p>Only signed-in users see this page. This is who Convex says you are:</p>
        <Whoami />
        <ExportData />
      </SignedIn>
    </>
  );
}

type ExportState =
  | { readonly kind: "idle" | "busy" | "unconfirmed" | "failed" }
  | { readonly kind: "done"; readonly data: { readonly name: string; readonly userId: string } };

function ExportData(): ReactNode {
  const convex = useConvex();
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const exportData = useReverification(() => convex.query(api.account.exportData, {}), EXPORT_CONFIRM);
  const run = async (): Promise<void> => {
    if (state.kind === "busy") return;
    setState({ kind: "busy" });
    try {
      setState({ kind: "done", data: await exportData() });
    } catch (error) {
      // The dialog closed without a confirmation: the first refusal comes back as it was thrown.
      const code = error instanceof ConvexError ? (error.data as { code?: unknown }).code : undefined;
      setState({ kind: code === "reverification_required" ? "unconfirmed" : "failed" });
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

function Whoami(): ReactNode {
  // Skipped until Convex has accepted the token, so the query never runs signed out and the server render, where
  // Convex auth is still loading, opens no connection.
  const { isLoading, isAuthenticated } = useConvexAuth();
  const identity = useQuery(api.whoami.whoami, isAuthenticated ? {} : "skip");
  if (isLoading || (isAuthenticated && identity === undefined)) return <p className="muted">Loading…</p>;
  if (!isAuthenticated || identity === null || identity === undefined) return <p>Convex did not accept the sign-in.</p>;
  return (
    <dl className="facts">
      <dt>Name</dt>
      <dd>{identity.name}</dd>
      <dt>User id</dt>
      <dd>{identity.userId}</dd>
    </dl>
  );
}

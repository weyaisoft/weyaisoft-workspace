// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// A page only signed-in users see. Signed out, RedirectToSignIn sends the browser to the sign-in page, with redirect
// set to this page, and nothing of the page renders first. Signed in, it shows who the app server says you are: the
// user getAuth read from the session cookie it verified, handed over by a server function.
//
// "Export my data" is an action of the app's own that needs a recent confirmation of identity: its server function
// checks the session's verifiedAt with requireRecentVerification and answers reverification_required when the last
// confirmation is older than 5 minutes, and useReverification then opens the confirm-identity dialog with the app's own
// title and description, and calls the function once more after the person has confirmed.

import { requireRecentVerification } from "@evo-auth/core";
import { RedirectToSignIn, SignedIn, SignedOut, useReverification } from "@evo-auth/react";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";

import { EXPORT_CONFIRM, EXPORT_MAX_AGE_SECONDS } from "../../shared/export.js";
import { middlewareAuthState } from "../lib/auth-state.js";

const whoami = createServerFn().handler(({ context }) => {
  const auth = middlewareAuthState(context);
  return auth.state === "signed-in" ? { name: auth.user.name, userId: auth.user.id } : null;
});

const exportData = createServerFn({ method: "POST" }).handler(({ context }) => {
  const auth = middlewareAuthState(context);
  if (auth.state !== "signed-in") return { ok: false, error: "unauthenticated" } as const;
  const recent = requireRecentVerification(auth, { maxAgeSeconds: EXPORT_MAX_AGE_SECONDS });
  if (!recent.ok) return recent;
  return { ok: true, data: { name: auth.user.name, userId: auth.user.id } } as const;
});

export const Route = createFileRoute("/protected")({
  loader: () => whoami(),
  component: ProtectedPage,
});

type ExportState =
  | { readonly kind: "idle" | "busy" | "unconfirmed" | "failed" }
  | { readonly kind: "done"; readonly data: { readonly name: string; readonly userId: string } };

function ExportData(): ReactNode {
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const guarded = useReverification(() => exportData(), EXPORT_CONFIRM);
  const run = async (): Promise<void> => {
    if (state.kind === "busy") return;
    setState({ kind: "busy" });
    try {
      const result = await guarded();
      // The dialog closed without a confirmation: the first refusal comes back as it was.
      if (result.ok) setState({ kind: "done", data: result.data });
      else setState({ kind: result.error === "reverification_required" ? "unconfirmed" : "failed" });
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

function ProtectedPage(): ReactNode {
  const identity = Route.useLoaderData();
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <h1>Protected</h1>
        <p>Only signed-in users see this page. This is who the app server says you are:</p>
        {identity === null ? (
          <p>The app server did not accept the sign-in.</p>
        ) : (
          <dl className="facts">
            <dt>Name</dt>
            <dd>{identity.name}</dd>
            <dt>User id</dt>
            <dd>{identity.userId}</dd>
          </dl>
        )}
        <ExportData />
      </SignedIn>
    </>
  );
}

"use client";
// SPDX-License-Identifier: MIT
// The protected page's "Export my data": the server action called through useFreshSession, which refreshes the token
// once when the action finds it expired, and through useReverification, which opens the confirm-identity dialog with the
// app's own title and description when the last confirmation is older than 5 minutes and calls it once more after the
// person has confirmed.

import { useFreshSession, useReverification } from "@evo-auth/nextjs/client";
import { type ReactNode, useState } from "react";

import { exportData } from "../app/protected/actions";
import { EXPORT_CONFIRM } from "../shared/export";

type ExportState =
  | { readonly kind: "idle" | "busy" | "unconfirmed" | "failed" }
  | { readonly kind: "done"; readonly data: { readonly name: string; readonly userId: string } };

export function ExportData(): ReactNode {
  const [state, setState] = useState<ExportState>({ kind: "idle" });
  const fresh = useFreshSession(exportData);
  const guarded = useReverification(fresh, EXPORT_CONFIRM);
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

// SPDX-License-Identifier: MIT
// The active organisation's settings: a note its managers keep. The form sits inside <Protect>, so only a member whose
// role holds SETTINGS_PERMISSION sees it; everyone else in the organisation is told who can. Protect only hides: the
// Convex functions behind the form (convex/settings.ts) check the same permission on every read and write, so a member
// without it who calls them directly is refused. With no active organisation, the page says to choose one in the
// header.

import { Protect, SignedIn, SignedOut, useOrganization } from "@evo-auth/react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useConvex, useConvexAuth } from "convex/react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";

import { api } from "../../convex/_generated/api.js";
import { NOTE_MAX, SETTINGS_PERMISSION } from "../../shared/settings.js";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

function SettingsPage(): ReactNode {
  return (
    <>
      <h1>Settings</h1>
      <SignedIn>
        <OrganizationSettings />
      </SignedIn>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link to="/sign-in">Sign in</Link> to see your organisation's settings.
        </p>
      </SignedOut>
    </>
  );
}

function OrganizationSettings(): ReactNode {
  const { isLoaded, organization, has } = useOrganization();
  if (!isLoaded) return <p className="muted">Loading…</p>;
  if (organization === null) return <p>Choose an organisation in the header to see its settings.</p>;
  return (
    <>
      <Protect permission={SETTINGS_PERMISSION}>
        <SettingsForm key={organization.id} organizationId={organization.id} name={organization.name} />
      </Protect>
      {has(SETTINGS_PERMISSION) ? null : <p>Only members who can manage {organization.name} see its settings. Ask one of its admins to change them.</p>}
    </>
  );
}

type Load = { readonly state: "loading" } | { readonly state: "failed" } | { readonly state: "ready"; readonly saved: string };

function SettingsForm({ organizationId, name }: { readonly organizationId: string; readonly name: string }): ReactNode {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const noteId = useId();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ readonly tone: "done" | "failed"; readonly text: string } | null>(null);

  // Read once Convex has accepted the token. A refusal (the role changed, or the person was removed, since this page
  // loaded) shows as a sentence, not a broken page.
  useEffect(() => {
    if (!isAuthenticated) return;
    let current = true;
    convex.query(api.settings.get, { organizationId }).then(
      (settings) => {
        if (!current) return;
        setLoad({ state: "ready", saved: settings.note });
        setNote(settings.note);
      },
      () => {
        if (current) setLoad({ state: "failed" });
      },
    );
    return () => {
      current = false;
    };
  }, [convex, isAuthenticated, organizationId]);

  if (load.state === "loading") return <p className="muted">Loading…</p>;
  if (load.state === "failed") return <p className="notice">Couldn't load the settings. Reload the page to try again.</p>;

  const tooLong = [...note].length > NOTE_MAX;
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy || tooLong || note === load.saved) return;
    setBusy(true);
    setMessage(null);
    try {
      await convex.mutation(api.settings.save, { organizationId, note });
      setLoad({ state: "ready", saved: note });
      setMessage({ tone: "done", text: "Settings saved." });
    } catch {
      setMessage({ tone: "failed", text: "Couldn't save the settings. Reload the page to try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="evo-root settings">
      <p>
        The settings of <b>{name}</b>. Only members who can manage it see this page.
      </p>
      <form className="settings-form" onSubmit={(event) => void save(event)}>
        <div className="evo-field">
          <label className="evo-field-label" htmlFor={noteId}>
            Note for managers
          </label>
          <textarea id={noteId} className="evo-input settings-note" rows={4} value={note} disabled={busy} aria-invalid={tooLong ? true : undefined} onChange={(event) => setNote(event.target.value)} />
          <p className={tooLong ? "notice" : "muted"}>
            {[...note].length} / {NOTE_MAX}
          </p>
        </div>
        <div className="settings-actions">
          <button type="submit" className="evo-button" data-evo-kind="primary" aria-disabled={busy || tooLong || note === load.saved ? true : undefined}>
            {busy ? "Saving…" : "Save"}
          </button>
          {message !== null ? (
            <p role={message.tone === "failed" ? "alert" : "status"} className={message.tone === "failed" ? "notice" : "muted"}>
              {message.text}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}

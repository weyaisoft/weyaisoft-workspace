// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0036 ARC-0024 IMP-0046
// A page only signed-in users see. Signed out, RedirectToSignIn sends the browser to the sign-in page, with redirect
// set to this page, and nothing of the page renders first. Signed in, it runs the whoami Convex query through the
// client the root route set up, which sends the evo-auth access token with it.

import { RedirectToSignIn, SignedIn, SignedOut } from "@evo-auth/react";
import { createFileRoute } from "@tanstack/react-router";
import { useConvexAuth, useQuery } from "convex/react";
import type { ReactNode } from "react";

import { api } from "../../convex/_generated/api.js";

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
      </SignedIn>
    </>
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

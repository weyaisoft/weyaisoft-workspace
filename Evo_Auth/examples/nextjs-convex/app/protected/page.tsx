// SPDX-License-Identifier: MIT
// A page only signed-in users see. requireAuth reads the session on the server: signed in, the page shows who the app
// server says you are; with an expired token it sends the browser through the handshake once, also during a client-side
// navigation; signed out, to the sign-in page with redirect set to this page. The server does that sending, so the page
// doesn't need RedirectToSignIn. A sign-out that settles in place (another tab's, a 401, Sign out everywhere) hides the
// page's content at once (SignedIn), and AuthRefresh's refresh then renders it on the server, which sends the browser to
// sign in. Below the server's answer, Whoami runs the Convex query that reads the identity through the client the root
// layout set up, and "Export my data" is a server action (components/export-data.tsx).

import { SignedIn } from "@evo-auth/nextjs/client";
import type { ReactNode } from "react";

import { ExportData } from "../../components/export-data";
import { Whoami } from "../../components/whoami";
import { evo } from "../../lib/auth";

export default async function ProtectedPage(): Promise<ReactNode> {
  const auth = await evo.requireAuth();
  return (
    <SignedIn>
      <h1>Protected</h1>
      <p>Only signed-in users see this page. This is who the app server says you are:</p>
      <dl className="facts">
        <dt>Name</dt>
        <dd>{auth.user.name}</dd>
        <dt>User id</dt>
        <dd>{auth.user.id}</dd>
      </dl>
      <p>And this is who Convex says you are:</p>
      <Whoami />
      <ExportData />
    </SignedIn>
  );
}

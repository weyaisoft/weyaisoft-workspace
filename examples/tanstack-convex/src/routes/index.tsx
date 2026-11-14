// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0036 ARC-0024 IMP-0046
// The home page: one line for each state and a link onward.
//
// Before you deploy this app anywhere but your own machine, change these:
// - shared/auth-config.ts: publicUrl becomes your https origin plus /auth, and cookies: { devMode: true } goes. The
//   development cookie mode is right only for http://localhost: it drops the __Host- and __Secure- cookie prefixes
//   and the Secure flag, which a browser needs over plain http.
// - With the development cookie mode off, EVO_AUTH_PROXY_SECRET becomes required on the Convex deployment as well:
//   set it there to the same value the app server has, or every auth route answers 503.
// - EVO_AUTH_GITHUB_CLIENT_ID and EVO_AUTH_GITHUB_CLIENT_SECRET come from a GitHub OAuth app whose callback URL is
//   publicUrl plus /github/callback.

import { SignedIn, SignedOut, useOrganization } from "@evo-auth/react";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage(): ReactNode {
  return (
    <>
      <h1>Example app</h1>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link to="/sign-in">Sign in</Link> to see the protected page and your profile.
        </p>
      </SignedOut>
      <SignedIn>
        <p>You are signed in.</p>
        <ActiveOrganization />
        <p>
          Open the <Link to="/protected">protected page</Link> or your <Link to="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

/** Where the person is working now: the organisation the switcher in the header made active, or their own account. */
function ActiveOrganization(): ReactNode {
  const { isLoaded, organization } = useOrganization();
  if (!isLoaded) return null;
  if (organization === null) return <p>You're working in your personal account.</p>;
  return (
    <p>
      You're working in {organization.name}. Its <Link to="/settings">settings</Link> are open to members who can manage it.
    </p>
  );
}

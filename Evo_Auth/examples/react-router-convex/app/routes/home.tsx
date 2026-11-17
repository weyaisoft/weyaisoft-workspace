// SPDX-License-Identifier: MIT
// The home page: one line for each state and a link onward.
//
// To run it: start the local Convex backend and deploy the functions, then start the app (`pnpm dev`), each with its
// variables (README.md), then open http://localhost:3010.
//
// Before you deploy this app anywhere but your own machine, change these:
// - shared/auth-config.ts: publicUrl and organizations.invitationUrl become your https origin, and cookies: { devMode:
//   true } goes. The development cookie mode is right only for http://localhost: it drops the __Host- and __Secure- cookie
//   prefixes and the Secure flag, which a browser needs over plain http. With it off, EVO_AUTH_PROXY_SECRET becomes
//   required on the Convex deployment as well: set it there to the same value the app server has, or every auth route
//   answers 503.
// - CONVEX_URL and CONVEX_SITE_URL name your cloud deployment.
// - server/app.ts: behind a reverse proxy, trust proxy bounded to the proxy's address and the client address from the
//   header its edge overwrites (docs/react-router.md).
// - The development mailbox works only on a local backend: give email.sender your own action that calls your mail service.
// - EVO_AUTH_GITHUB_CLIENT_ID and EVO_AUTH_GITHUB_CLIENT_SECRET come from a GitHub OAuth app whose callback URL is
//   publicUrl plus /github/callback.

import { SignedIn, SignedOut, useOrganization } from "@evo-auth/react";
import type { ReactNode } from "react";
import { Link } from "react-router";

export default function HomePage(): ReactNode {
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
      You're working in {organization.name}. See its <Link to="/settings">settings</Link>.
    </p>
  );
}

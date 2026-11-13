// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The home page: one line for each state and a link onward.
//
// To run it: start the Evo Auth server (`pnpm run server`) and the app (`pnpm dev`), each with its variables from
// .env.example, then open http://localhost:3010.
//
// Before you deploy this app anywhere but your own machine, change these:
// - shared/auth-config.ts: publicUrl becomes your https origin plus /auth, and cookies: { devMode: true } goes. The
//   development cookie mode is right only for http://localhost: it drops the __Host- and __Secure- cookie prefixes
//   and the Secure flag, which a browser needs over plain http.
// - server/settings.ts: the webhook endpoint's url becomes your https origin plus /webhooks/evo-auth.
// - EVO_AUTH_GITHUB_CLIENT_ID and EVO_AUTH_GITHUB_CLIENT_SECRET come from a GitHub OAuth app whose callback URL is
//   publicUrl plus /github/callback.

import { SignedIn, SignedOut } from "@evo-auth/react";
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
          <Link to="/sign-in">Sign in</Link> to see the protected page, the users and your profile.
        </p>
      </SignedOut>
      <SignedIn>
        <p>You are signed in.</p>
        <p>
          Open the <Link to="/protected">protected page</Link>, the <Link to="/users">users</Link> or your{" "}
          <Link to="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

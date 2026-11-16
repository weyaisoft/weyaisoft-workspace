// SPDX-License-Identifier: MIT
// The home page: one line for each state and a link onward.
//
// To run it: start the Evo Auth server (`pnpm run server`) and the app (`pnpm dev`), each with its variables (README.md),
// then open http://localhost:3010.
//
// Before you deploy this app anywhere but your own machine, change these:
// - shared/auth-config.ts: publicUrl becomes your https origin plus /auth, and cookies: { devMode: true } goes. The
//   development cookie mode is right only for http://localhost: it drops the __Host- and __Secure- cookie prefixes
//   and the Secure flag, which a browser needs over plain http.
// - server/settings.ts: the webhook endpoint's url becomes your https origin plus /webhooks/evo-auth.
// - lib/client-address.ts: behind a reverse proxy or on a hosting platform, read the header its edge overwrites
//   (docs/nextjs.md).
// - EVO_AUTH_GITHUB_CLIENT_ID and EVO_AUTH_GITHUB_CLIENT_SECRET come from a GitHub OAuth app whose callback URL is
//   publicUrl plus /github/callback.

import { SignedIn, SignedOut } from "@evo-auth/nextjs/client";
import Link from "next/link";
import type { ReactNode } from "react";

export default function HomePage(): ReactNode {
  return (
    <>
      <h1>Example app</h1>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link href="/sign-in">Sign in</Link> to see the protected page, the users and your profile.
        </p>
      </SignedOut>
      <SignedIn>
        <p>You are signed in.</p>
        <p>
          Open the <Link href="/protected">protected page</Link>, the <Link href="/users">users</Link> or your{" "}
          <Link href="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

// SPDX-License-Identifier: MIT
// The sign-in page, the config's signInUrl. Signed out it shows SignIn, one button per provider. A protected page's
// loader sends people here with redirect set to the page they wanted, and SignIn passes it on, so they land there after
// signing in; the server applies its redirect rule and falls back to afterSignInUrl for anything it refuses. A sign-in
// that did not finish (for example, cancelled at GitHub) comes back here with error set, and SignIn says so in its own
// card.

import { SignIn, SignedIn, SignedOut } from "@evo-auth/react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";

/** The sign-up page, with the page the person wanted passed on. */
const signUpUrl = (redirect: string | undefined): string => (redirect === undefined ? "/sign-up" : `/sign-up?${new URLSearchParams({ redirect })}`);

export default function SignInPage(): ReactNode {
  const [search] = useSearchParams();
  const redirect = search.get("redirect") ?? undefined;
  return (
    <>
      <SignedOut>
        <SignIn redirect={redirect} signUpUrl={signUpUrl(redirect)} />
      </SignedOut>
      <SignedIn>
        <h1>Sign in</h1>
        <p>You are signed in.</p>
        <p>
          Go to your <Link to="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

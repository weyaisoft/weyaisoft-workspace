// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0036 ARC-0024 IMP-0046
// The sign-in page, the config's signInUrl. Signed out it shows SignIn, one button per provider. RedirectToSignIn sends
// people here with redirect set to the page they wanted, and SignIn passes it on, so they land there after signing in;
// the server applies its redirect rule and falls back to afterSignInUrl for anything it refuses. A sign-in that did not
// finish (for example, cancelled at GitHub) comes back here with error set, and SignIn says so in its own card.
//
// When this app is a shared sign-in server, its chooser links here for a passkey, and for a re-confirmation with
// intent=reverify. SignIn reads that link itself: a signed-in person asked to confirm sees its passkey confirmation and
// not this page's signed-in text.

import { SignIn, SignedIn } from "@evo-auth/react";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

interface SignInSearch {
  readonly redirect?: string;
  readonly error?: string;
  readonly intent?: string;
}

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: Record<string, unknown>): SignInSearch => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    error: typeof search.error === "string" ? search.error : undefined,
    intent: typeof search.intent === "string" ? search.intent : undefined,
  }),
  component: SignInPage,
});

/** The sign-up page, with the page the person wanted passed on. */
const signUpUrl = (redirect: string | undefined): string => (redirect === undefined ? "/sign-up" : `/sign-up?${new URLSearchParams({ redirect })}`);

function SignInPage(): ReactNode {
  const { redirect, intent } = Route.useSearch();
  return (
    <>
      <SignIn redirect={redirect} signUpUrl={signUpUrl(redirect)} />
      {intent === "reverify" ? null : (
        <SignedIn>
          <h1>Sign in</h1>
          <p>You are signed in.</p>
          <p>
            Go to your <Link to="/profile">profile</Link>.
          </p>
        </SignedIn>
      )}
    </>
  );
}

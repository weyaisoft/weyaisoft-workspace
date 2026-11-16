// SPDX-License-Identifier: MIT
// The sign-up page, where SignIn's "Create an account" leads. Signed out it shows SignUp: an address, an optional
// username (usernames are on in this example), a password with its rules, then the code the email holds, and, if the
// name was taken meanwhile, the card that offers another; redirect, when SignIn passed one on, is where the new
// account lands. Signed in, it points to the profile.

import { SignUp, SignedIn } from "@evo-auth/react";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

interface SignUpSearch {
  readonly redirect?: string;
}

export const Route = createFileRoute("/sign-up")({
  validateSearch: (search: Record<string, unknown>): SignUpSearch => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
  }),
  component: SignUpPage,
});

function SignUpPage(): ReactNode {
  const { redirect } = Route.useSearch();
  return (
    <>
      <SignUp redirect={redirect} />
      <SignedIn>
        <h1>Create an account</h1>
        <p>You are signed in.</p>
        <p>
          Go to your <Link to="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

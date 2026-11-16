// SPDX-License-Identifier: MIT
// The sign-up page, where SignIn's "Create an account" leads. Signed out it shows SignUp: an address, a password with
// its rules, then the code the email holds; redirect, when SignIn passed one on, is where the new account lands.
// Signed in, it points to the profile.

import { SignUp, SignedIn } from "@evo-auth/nextjs/client";
import Link from "next/link";
import type { ReactNode } from "react";

interface SignUpPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SignUpPage({ searchParams }: SignUpPageProps): Promise<ReactNode> {
  const { redirect } = await searchParams;
  return (
    <>
      <SignUp redirect={typeof redirect === "string" ? redirect : undefined} />
      <SignedIn>
        <h1>Create an account</h1>
        <p>You are signed in.</p>
        <p>
          Go to your <Link href="/profile">profile</Link>.
        </p>
      </SignedIn>
    </>
  );
}

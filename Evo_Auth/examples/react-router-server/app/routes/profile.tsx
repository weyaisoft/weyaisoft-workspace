// SPDX-License-Identifier: MIT
// The profile page: UserProfile, with the linked accounts, the sessions with revoke and "Sign out everywhere", and
// deleting the account. UserProfile renders nothing signed out, and "Sign out everywhere" leaves this tab signed out
// in place without navigating, so the page has its own signed-out content instead of a protected loader.

import { SignedIn, SignedOut, UserProfile } from "@evo-auth/react";
import type { ReactNode } from "react";
import { Link } from "react-router";

export default function ProfilePage(): ReactNode {
  return (
    <>
      <h1>Profile</h1>
      <SignedIn>
        <UserProfile />
      </SignedIn>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link to="/sign-in">Sign in</Link> to see your profile.
        </p>
      </SignedOut>
    </>
  );
}

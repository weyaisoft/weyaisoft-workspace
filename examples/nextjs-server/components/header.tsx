// SPDX-License-Identifier: MIT
// The header every page shares: the app's name, links to the pages, and on the right the account control. Signed in,
// that is UserButton, the avatar menu with the profile and sign out; signed out, a link to the sign-in page. UserButton
// positions its menu below itself, so nothing around it may clip overflow. In development the links end with Mailbox, the
// development mailbox page, which a production build does not have.

import { SignedIn, SignedOut, UserButton } from "@evo-auth/nextjs/client";
import Link from "next/link";
import type { ReactNode } from "react";

export function Header(): ReactNode {
  return (
    <header className="site-header">
      <Link href="/" className="site-name">
        Example app
      </Link>
      <nav className="site-nav" aria-label="Pages">
        <Link href="/">Home</Link>
        <Link href="/protected">Protected</Link>
        <Link href="/users">Users</Link>
        <Link href="/profile">Profile</Link>
        {process.env.NODE_ENV === "development" ? (
          <Link href="/mailbox">
            Mailbox<span className="dev-badge">Dev</span>
          </Link>
        ) : null}
      </nav>
      <div className="site-account">
        <SignedIn>
          <UserButton />
        </SignedIn>
        <SignedOut>
          <Link href="/sign-in">Sign in</Link>
        </SignedOut>
      </div>
    </header>
  );
}

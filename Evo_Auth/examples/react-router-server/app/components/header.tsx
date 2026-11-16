// SPDX-License-Identifier: MIT
// The header every page shares: the app's name, links to the pages, and on the right the account control. Signed in,
// that is UserButton, the avatar menu with the profile and sign out; signed out, a link to the sign-in page. UserButton
// positions its menu below itself, so nothing around it may clip overflow. In development the links end with Mailbox, the
// development mailbox page, which a production build does not have. React Router's NavLink marks the link to the current
// page with aria-current="page", which the stylesheet marks: on its own path and the paths under it, and Home only on "/".

import { SignedIn, SignedOut, UserButton } from "@evo-auth/react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

export function Header(): ReactNode {
  return (
    <header className="site-header">
      <Link to="/" className="site-name">
        Example app
      </Link>
      <nav className="site-nav" aria-label="Pages">
        <NavLink to="/" end>
          Home
        </NavLink>
        <NavLink to="/protected">Protected</NavLink>
        <NavLink to="/users">Users</NavLink>
        <NavLink to="/profile">Profile</NavLink>
        {import.meta.env.DEV ? (
          <NavLink to="/mailbox">
            Mailbox<span className="dev-badge">Dev</span>
          </NavLink>
        ) : null}
      </nav>
      <div className="site-account">
        <SignedIn>
          <UserButton />
        </SignedIn>
        <SignedOut>
          <Link to="/sign-in">Sign in</Link>
        </SignedOut>
      </div>
    </header>
  );
}

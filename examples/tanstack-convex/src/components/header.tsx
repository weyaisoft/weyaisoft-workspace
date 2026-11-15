// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0036 ARC-0024 IMP-0046
// The header every page shares: the app's name, links to the pages, and on the right the account control. Signed in,
// that is UserButton, the avatar menu with the profile and sign out; signed out, a link to the sign-in page. UserButton
// positions its menu below itself, so nothing around it may clip overflow. In development the links end with Mailbox, the
// development mailbox page, which a production build does not have. Signed in, OrganizationSwitcher sits beside
// it: Personal or the active organisation, with Manage leading to /organization; and the links gain the organisation
// and settings pages. Signed out, none of that shows.

import { OrganizationSwitcher, SignedIn, SignedOut, UserButton } from "@evo-auth/react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export function Header(): ReactNode {
  return (
    <header className="site-header">
      <Link to="/" className="site-name">
        Example app
      </Link>
      <nav className="site-nav" aria-label="Pages">
        <Link to="/">Home</Link>
        <Link to="/protected">Protected</Link>
        <Link to="/profile">Profile</Link>
        <SignedIn>
          <Link to="/organization">Organisation</Link>
          <Link to="/settings">Settings</Link>
        </SignedIn>
        <Link to="/admin">Admin</Link>
        {import.meta.env.DEV ? (
          <Link to="/mailbox">
            Mailbox<span className="dev-badge">Dev</span>
          </Link>
        ) : null}
      </nav>
      <div className="site-account">
        <SignedIn>
          <OrganizationSwitcher organizationProfileUrl="/organization" />
          <UserButton />
        </SignedIn>
        <SignedOut>
          <Link to="/sign-in">Sign in</Link>
        </SignedOut>
      </div>
    </header>
  );
}

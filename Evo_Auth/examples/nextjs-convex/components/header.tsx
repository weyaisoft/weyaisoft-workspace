// SPDX-License-Identifier: MIT
"use client";
// The header every page shares: the app's name, links to the pages, and on the right the account control. Signed in,
// that is UserButton, the avatar menu with the profile and sign out; signed out, a link to the sign-in page. UserButton
// positions its menu below itself, so nothing around it may clip overflow. In development the links end with Mailbox, the
// development mailbox page, which a production build does not have. Signed in, OrganizationSwitcher sits beside
// UserButton: Personal or the active organisation, with Manage leading to /organization; and the links gain the
// organisation and settings pages. Signed out, none of that shows. The link to the current page carries
// aria-current="page", which the stylesheet marks, matched as the TanStack example's router does: a link is current on
// its own path and on the paths under it, and Home only on "/". There is no link to the admin page: it is opened by its
// address.

import { OrganizationSwitcher, SignedIn, SignedOut, UserButton } from "@evo-auth/nextjs/client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

function NavLink({ href, children }: { readonly href: string; readonly children: ReactNode }): ReactNode {
  const pathname = usePathname();
  const current = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
  return (
    <Link href={href} aria-current={current ? "page" : undefined}>
      {children}
    </Link>
  );
}

export function Header(): ReactNode {
  return (
    <header className="site-header">
      <Link href="/" className="site-name">
        Example app
      </Link>
      <nav className="site-nav" aria-label="Pages">
        <NavLink href="/">Home</NavLink>
        <NavLink href="/protected">Protected</NavLink>
        <NavLink href="/profile">Profile</NavLink>
        <SignedIn>
          <NavLink href="/organization">Organisation</NavLink>
          <NavLink href="/settings">Settings</NavLink>
        </SignedIn>
        {process.env.NODE_ENV === "development" ? (
          <NavLink href="/mailbox">
            Mailbox<span className="dev-badge">Dev</span>
          </NavLink>
        ) : null}
      </nav>
      <div className="site-account">
        <SignedIn>
          <OrganizationSwitcher organizationProfileUrl="/organization" />
          <UserButton />
        </SignedIn>
        <SignedOut>
          <Link href="/sign-in">Sign in</Link>
        </SignedOut>
      </div>
    </header>
  );
}

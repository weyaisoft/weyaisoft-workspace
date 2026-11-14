// SPDX-License-Identifier: MIT
// The organisation page, where the switcher's Manage leads: OrganizationProfile for the active organisation, with its
// members, invitations and settings tabs and the actions the person's role allows. A new invitation's link is shown
// there once, to copy and send yourself. OrganizationProfile renders nothing signed out, so the page has its own
// signed-out content.

import { OrganizationProfile, SignedIn, SignedOut } from "@evo-auth/react";
import { Link, createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const Route = createFileRoute("/organization")({
  component: OrganizationPage,
});

function OrganizationPage(): ReactNode {
  return (
    <>
      <h1>Organisation</h1>
      <SignedIn>
        <OrganizationProfile />
      </SignedIn>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link to="/sign-in">Sign in</Link> to see your organisations.
        </p>
      </SignedOut>
    </>
  );
}

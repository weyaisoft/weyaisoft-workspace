// SPDX-License-Identifier: MIT
// The active organisation's settings: a note its managers keep. The form (components/settings.tsx) sits inside <Protect>,
// so only a member whose role holds SETTINGS_PERMISSION sees it; everyone else in the organisation is told who can.
// Protect only hides: the Convex functions behind the form (convex/settings.ts) check the same permission on every read
// and write. Signed out, the page says so.

import { SignedIn, SignedOut } from "@evo-auth/nextjs/client";
import Link from "next/link";
import type { ReactNode } from "react";

import { OrganizationSettings } from "../../components/settings";

export default function SettingsPage(): ReactNode {
  return (
    <>
      <h1>Settings</h1>
      <SignedIn>
        <OrganizationSettings />
      </SignedIn>
      <SignedOut>
        <p>You are signed out.</p>
        <p>
          <Link href="/sign-in">Sign in</Link> to see your organisation's settings.
        </p>
      </SignedOut>
    </>
  );
}

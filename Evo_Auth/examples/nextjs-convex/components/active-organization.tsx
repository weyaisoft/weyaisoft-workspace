// SPDX-License-Identifier: MIT
"use client";
// Where the person is working now: the organisation the switcher in the header made active, or their own account. A
// client component, because the active organisation is the provider's state.

import { useOrganization } from "@evo-auth/nextjs/client";
import Link from "next/link";
import type { ReactNode } from "react";

export function ActiveOrganization(): ReactNode {
  const { isLoaded, organization } = useOrganization();
  if (!isLoaded) return null;
  if (organization === null) return <p>You're working in your personal account.</p>;
  return (
    <p>
      You're working in {organization.name}. See its <Link href="/settings">settings</Link>.
    </p>
  );
}

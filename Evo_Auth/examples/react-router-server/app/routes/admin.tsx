// SPDX-License-Identifier: MIT
// The admin page: AdminPanel from @evo-auth/react/admin, which only this page imports, so the admin code stays out of
// the other pages' bundles. The page has no protected loader: the panel asks the server on every request; for a user who
// is not listed in admins.userIds in shared/auth-config.ts, signed out, or with the list empty, it shows only
// "Not available".

import { AdminPanel } from "@evo-auth/react/admin";
import type { ReactNode } from "react";

export default function AdminPage(): ReactNode {
  return <AdminPanel />;
}

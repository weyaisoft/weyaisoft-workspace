// SPDX-License-Identifier: MIT
// The users page (REQ-0122): the app's own copy of its users, filled by signed webhooks from the Evo Auth server, read on
// the server for signed-in requests only. requireAuth sends anyone else to the sign-in page, or through the handshake
// when the token has expired; a sign-out that settles in place shows RedirectToSignIn at once.

import { RedirectToSignIn, SignedIn, SignedOut } from "@evo-auth/nextjs/client";
import type { ReactNode } from "react";

import { UsersList } from "../../components/users-list";
import { evo } from "../../lib/auth";
import { usersTable } from "../../lib/users";
import { usersView } from "../../lib/users-view";

export default async function UsersPage(): Promise<ReactNode> {
  const auth = await evo.requireAuth();
  const view = usersView(usersTable(), auth.user.id, Date.now());
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <UsersList view={view} />
      </SignedIn>
    </>
  );
}

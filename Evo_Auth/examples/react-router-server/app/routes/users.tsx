// SPDX-License-Identifier: MIT
// The users page (REQ-0122): the app's own copy of its users, filled by signed webhooks from the Evo Auth server, read on
// the server for signed-in requests only. The loader's requireAuth sends anyone else to the sign-in page, or through the
// handshake when the token has expired; a sign-out that settles in place shows RedirectToSignIn at once.

import { RedirectToSignIn, SignedIn, SignedOut } from "@evo-auth/react";
import type { ReactNode } from "react";

import { UsersList } from "../components/users-list.js";
import { evo } from "../lib/auth.server.js";
import { usersView } from "../lib/users-view.js";
import { usersTable } from "../lib/users.server.js";
import type { Route } from "./+types/users";

export async function loader(args: Route.LoaderArgs) {
  const auth = await evo.requireAuth(args);
  return usersView(usersTable(), auth.user.id, Date.now());
}

export default function UsersPage({ loaderData }: Route.ComponentProps): ReactNode {
  return (
    <>
      <SignedOut>
        <RedirectToSignIn />
      </SignedOut>
      <SignedIn>
        <UsersList view={loaderData} />
      </SignedIn>
    </>
  );
}

// SPDX-License-Identifier: MIT
// The page organizations.invitationUrl names, where an invitation link opens. AcceptInvitation takes the token from the
// address and removes it at once, shows the organisation and the role, asks a signed-out visitor to sign in and brings
// them back here, and joins on Accept; the browser then goes home, with the organisation active.

import { AcceptInvitation } from "@evo-auth/react";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const Route = createFileRoute("/accept-invitation")({
  component: AcceptInvitationPage,
});

function AcceptInvitationPage(): ReactNode {
  return <AcceptInvitation afterAcceptUrl="/" />;
}

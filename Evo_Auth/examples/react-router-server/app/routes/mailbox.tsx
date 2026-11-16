// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the Evo Auth server's sender handed to this app, read on the
// server when the page loads and again on Refresh. Development only: a production build answers this address with the
// not-found page, and the store lists nothing there. And only on this machine: a request whose Host is not a loopback
// name, or that carries a forwarding header (a tunnel's), gets the not-found page too.

import type { ReactNode } from "react";
import { data } from "react-router";

import { MailboxView } from "../components/mailbox.js";
import { listMessages } from "../lib/dev-mailbox.server.js";
import type { Route } from "./+types/mailbox";

export function loader({ request }: Route.LoaderArgs) {
  const messages = import.meta.env.DEV ? listMessages(request) : null;
  if (messages === null) throw data(null, { status: 404 });
  return { messages };
}

export default function MailboxPage({ loaderData }: Route.ComponentProps): ReactNode {
  return import.meta.env.DEV ? <MailboxView messages={loaderData.messages} /> : null;
}

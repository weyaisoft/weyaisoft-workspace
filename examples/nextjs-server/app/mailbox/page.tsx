// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the Evo Auth server's sender handed to this app, read on the
// server when the page renders and again on Refresh. Development only: a production build answers this address with the
// not-found page, and the store lists nothing there. And only on this machine: a request whose Host is not a loopback
// name, or that carries a Forwarded header (a tunnel's), gets the not-found page too.

import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { MailboxView } from "../../components/mailbox";
import { listMessages } from "../../lib/dev-mailbox";

export default async function MailboxPage(): Promise<ReactNode> {
  const messages = listMessages(await headers());
  if (messages === null) notFound();
  return <MailboxView messages={messages} />;
}

// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the Evo Auth server's sender handed to this app, read on the
// server through a server function when the page loads and again on Refresh. Development only: a production build
// leaves the page's code out and answers this address with the not-found page, and the store lists nothing there.

import { createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";

import { Mailbox } from "../components/mailbox.js";
import { listMessages } from "../lib/dev-mailbox.server.js";

const loadMessages = createServerFn().handler(() => listMessages());

export const Route = createFileRoute("/mailbox")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  loader: () => loadMessages(),
  component: import.meta.env.DEV ? MailboxPage : () => null,
});

function MailboxPage(): ReactNode {
  const messages = Route.useLoaderData();
  const router = useRouter();
  return <Mailbox messages={messages} onRefresh={() => void router.invalidate()} />;
}

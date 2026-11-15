// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the app's sender was handed, read live from the devMailbox table
// through the devMailbox:list query, so a code sent a moment ago shows without a reload. Development only: a production
// build leaves the page's code out and answers this address with the not-found page, and the query itself returns
// nothing except on a local backend (convex/devMailbox.ts). The page reads only in the browser, from the backend address
// built into the page, so a visitor through a tunnel to this app reaches no messages.

import { createFileRoute, notFound } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import type { ReactNode } from "react";

import { api } from "../../convex/_generated/api.js";
import { Mailbox, type MailboxMessage } from "../components/mailbox.js";

export const Route = createFileRoute("/mailbox")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  component: import.meta.env.DEV ? MailboxPage : () => null,
});

function MailboxPage(): ReactNode {
  const messages = useQuery(api.devMailbox.list, {}) as readonly MailboxMessage[] | undefined;
  return <Mailbox messages={messages ?? null} />;
}

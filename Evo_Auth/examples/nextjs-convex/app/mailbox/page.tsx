// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the app's sender was handed, read live from the devMailbox table
// through the devMailbox:list query, so a code sent a moment ago shows without a reload. Development only: a production
// build answers this address with the not-found page, and the query itself returns nothing except on a local backend
// (convex/devMailbox.ts). The list is read in the browser, from the backend address built into the page, so a visitor
// through a tunnel to this app reaches no messages.

import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { MailboxLive } from "../../components/mailbox-live";

export default function MailboxPage(): ReactNode {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MailboxLive />;
}

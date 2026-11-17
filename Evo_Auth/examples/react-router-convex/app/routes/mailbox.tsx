// SPDX-License-Identifier: MIT
// The development mailbox page (REQ-0158): the emails the app's sender was handed, read live from the devMailbox table
// through the devMailbox:list query, so a code sent a moment ago shows without a reload. Development only: a production
// build answers this address with the not-found page, and the query itself returns nothing except on a local backend
// (convex/devMailbox.ts). The page reads only in the browser, through the Convex client the root route made from the
// deployment's address, so a visitor through a tunnel to this app reaches no messages.

import { useQuery } from "convex/react";
import type { ReactNode } from "react";
import { data } from "react-router";

import { api } from "../../convex/_generated/api.js";
import { Mailbox, type MailboxMessage } from "../components/mailbox.js";

export function loader(): null {
  if (!import.meta.env.DEV) throw data(null, { status: 404 });
  return null;
}

export default function MailboxPage(): ReactNode {
  const messages = useQuery(api.devMailbox.list, {}) as readonly MailboxMessage[] | undefined;
  return <Mailbox messages={messages ?? null} />;
}

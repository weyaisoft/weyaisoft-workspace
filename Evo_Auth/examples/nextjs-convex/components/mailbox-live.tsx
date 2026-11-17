// SPDX-License-Identifier: MIT
"use client";
// The mailbox page's view: the messages of the devMailbox:list query, which Convex keeps up to date, so there is nothing
// to refresh. Until the first answer arrives the list shows as loading.

import { useQuery } from "convex/react";
import type { ReactNode } from "react";

import { api } from "../convex/_generated/api";
import { Mailbox, type MailboxMessage } from "./mailbox";

export function MailboxLive(): ReactNode {
  const messages = useQuery(api.devMailbox.list, {}) as readonly MailboxMessage[] | undefined;
  return <Mailbox messages={messages ?? null} />;
}

// SPDX-License-Identifier: MIT
// memorySender() (review 15 section 1, ARC-0094): a sender that keeps every message it is given, for tests and for the
// example apps' development mailbox page. It sends nothing. Give it as email.sender; read what was sent from `messages`.

import type { EmailMessage, EmailSender } from "../email/message.js";

/** A sender that keeps its messages: call it as email.sender would be, read `messages`, empty it with clear(). */
export type MemorySender = EmailSender & {
  /** Every message given, oldest first. */
  readonly messages: readonly EmailMessage[];
  /** The newest message to `to`, or undefined. */
  lastTo(to: string): EmailMessage | undefined;
  /** Forgets every message. */
  clear(): void;
};

/** A new sender that keeps the messages it is given and sends none. */
export function memorySender(): MemorySender {
  const messages: EmailMessage[] = [];
  const send = async (message: EmailMessage): Promise<void> => {
    messages.push(message);
  };
  return Object.assign(send, {
    messages: messages as readonly EmailMessage[],
    lastTo: (to: string): EmailMessage | undefined => [...messages].reverse().find((message) => message.to === to),
    clear: (): void => {
      messages.length = 0;
    },
  });
}

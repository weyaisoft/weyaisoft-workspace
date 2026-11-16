"use client";
// SPDX-License-Identifier: MIT
// The development mailbox page's view (REQ-0158, PRD/mockups/REQ-0163.html states E1 to E5): the messages the app's
// sender was handed, newest first, in a list beside a reading pane. The reading pane shows the message as it is sent:
// its HTML part in a sandboxed frame, which runs no script, opens its links in a new tab and is as tall as the message,
// or its plain-text part.
// The page adds nothing to a message. Its root carries evo-root, so it uses the package stylesheet's tokens and follows
// the same light and dark theme as the components. Development only: the page that renders it answers not found in a
// production build. MailboxView is what the page renders: Refresh renders the page again on the server.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

/** One message as the sender was handed it, with when it was kept. */
export interface MailboxMessage {
  readonly id: string;
  readonly type: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly code?: string;
  readonly url?: string;
  readonly expiresAt?: number;
  readonly sentAt: number;
}

const TYPES: Readonly<Record<string, readonly [string, string]>> = {
  sign_in: ["Sign-in", "accent"],
  sign_up: ["Sign-up", "success"],
  verify_address: ["Verify address", "info"],
  reset_password: ["Reset password", "warning"],
  existing_account_notice: ["Account notice", "neutral"],
  password_disabled: ["Password turned off", "neutral"],
  reverify: ["Confirm it's you", "accent"],
  invitation: ["Invitation", "violet"],
};

const ICONS = {
  inbox: ["M2.25 9h3l1 1.75h3.5l1-1.75h3", "M4.1 3.25h7.8l2.35 5.75v3.25a1.5 1.5 0 0 1-1.5 1.5H3.25a1.5 1.5 0 0 1-1.5-1.5V9z"],
  refresh: ["M13.25 8a5.25 5.25 0 0 1-9.35 3.3", "M2.75 8a5.25 5.25 0 0 1 9.35-3.3", "M12.5 2v2.75H9.75", "M3.5 14v-2.75h2.75"],
  mail: ["M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5z", "M2.25 4.25 8 8.5l5.75-4.25"],
  text: ["M3.25 4h9.5M3.25 7h9.5M3.25 10h9.5M3.25 13h5.5"],
  alert: ["M7.13 2.98a1 1 0 0 1 1.74 0l5.2 9.27a1 1 0 0 1-.87 1.5H2.8a1 1 0 0 1-.87-1.5z", "M8 6.5v3", "M8 11.6h.01"],
  logIn: ["M9.75 2.25h2.5a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-2.5", "M2.25 8h7.5", "M6.75 4.75 10 8l-3.25 3.25"],
} as const;

function Icon({ name, size = 16 }: { readonly name: keyof typeof ICONS; readonly size?: number }): ReactNode {
  return (
    <svg className="mailbox-icon" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const when = (ms: number): string => WHEN.format(ms);

function TypeBadge({ type }: { readonly type: string }): ReactNode {
  const [label, tone] = TYPES[type] ?? [type, "neutral"];
  return (
    <span className="mailbox-badge" data-tone={tone}>
      {label}
    </span>
  );
}

/**
 * The message's HTML for the frame: the message as it is, with a base target so a link opens in a new tab (the frame may
 * not navigate itself) and the colour schemes the page has, so the browser draws it in the page's theme.
 */
function framed(html: string): string {
  const head = '<base target="_blank"><meta name="color-scheme" content="light dark"><style>body{margin:24px 28px;font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}</style>';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (open) => `${open}${head}`) : `${head}${html}`;
}

/**
 * Makes the frame as tall as the message it holds, so the reading pane scrolls rather than the frame. The frame is
 * same-origin for this reading only: without allow-scripts nothing in the message can run.
 */
function fitFrame(frame: HTMLIFrameElement | null): void {
  const message = frame?.contentDocument;
  // Before the message loads the frame holds an empty about:blank, which is not measured.
  if (frame && message?.URL === "about:srcdoc" && message.readyState === "complete") frame.style.height = `${message.documentElement.scrollHeight}px`;
}

export interface MailboxProps {
  /** The messages, newest first, or null while they load. */
  readonly messages: readonly MailboxMessage[] | null;
  /** Reads the messages again; left out where the list updates by itself. */
  readonly onRefresh?: () => void;
}

export function Mailbox({ messages, onRefresh }: MailboxProps): ReactNode {
  const [chosen, setChosen] = useState<string | null>(null);
  const [part, setPart] = useState<"html" | "text">("html");
  const list = messages ?? [];
  const open = list.find((message) => message.id === chosen) ?? list[0];

  return (
    <div className="evo-root mailbox-page">
      <div className="mailbox-head">
        <div className="mailbox-title-row">
          <h1 className="mailbox-title">Mailbox</h1>
          <span className="mailbox-badge" data-tone="warning">
            <Icon name="alert" size={12} />
            Development only
          </span>
        </div>
        <p className="mailbox-desc">The emails this app would have sent, newest first. In development they stay here instead of going out; in production this page does not exist.</p>
      </div>
      {messages !== null && open === undefined ? (
        <section className="mailbox-surface" aria-label="Emails">
          <div className="mailbox-empty">
            <span className="mailbox-halo" aria-hidden="true">
              <Icon name="inbox" size={20} />
            </span>
            <h2>No emails yet</h2>
            <p>When the app sends an email, it appears here instead of going out. These are the kinds it sends:</p>
            <div className="mailbox-types">
              {Object.keys(TYPES).map((type) => (
                <TypeBadge key={type} type={type} />
              ))}
            </div>
            <Link href="/sign-in" className="mailbox-link">
              <Icon name="logIn" size={14} />
              Sign in with an email address to send the first one
            </Link>
          </div>
        </section>
      ) : (
        <section className="mailbox-surface mailbox-box" aria-label="Emails" aria-busy={messages === null ? true : undefined}>
          <div className="mailbox-list">
            <div className="mailbox-list-head">
              <span>Emails</span>
              <span>Newest first</span>
            </div>
            <ul>
              {list.map((message) => (
                <li key={message.id}>
                  <button
                    type="button"
                    className="mailbox-row"
                    aria-current={message.id === open?.id ? "true" : undefined}
                    onClick={() => setChosen(message.id)}
                  >
                    <span className="mailbox-subject" title={message.subject}>
                      {message.subject}
                    </span>
                    <span className="mailbox-at">{when(message.sentAt)}</span>
                    <span className="mailbox-to">
                      <TypeBadge type={message.type} />
                      <span title={message.to}>{message.to}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mailbox-foot">
              <Icon name="inbox" size={14} />
              <span>{messages === null ? "Loading…" : `${list.length} ${list.length === 1 ? "email" : "emails"}`}</span>
              <span className="mailbox-grow" />
              {onRefresh === undefined ? null : (
                <button type="button" className="mailbox-quiet" onClick={onRefresh}>
                  <Icon name="refresh" size={14} />
                  Refresh
                </button>
              )}
            </div>
          </div>
          {open === undefined ? (
            <div className="mailbox-read" />
          ) : (
            <div className="mailbox-read">
              <div className="mailbox-read-head">
                <div className="mailbox-read-top">
                  <h2>{open.subject}</h2>
                  <div className="mailbox-seg" role="tablist" aria-label="Part of the email">
                    <button type="button" role="tab" aria-selected={part === "html"} onClick={() => setPart("html")}>
                      <Icon name="mail" size={13} />
                      Email
                    </button>
                    <button type="button" role="tab" aria-selected={part === "text"} onClick={() => setPart("text")}>
                      <Icon name="text" size={13} />
                      Plain text
                    </button>
                  </div>
                </div>
                <dl className="mailbox-meta">
                  <dt>To</dt>
                  <dd>{open.to}</dd>
                  <dt>Type</dt>
                  <dd>
                    <TypeBadge type={open.type} />
                  </dd>
                  <dt>Sent</dt>
                  <dd>{when(open.sentAt)}</dd>
                  <dt>Expires</dt>
                  <dd>{open.expiresAt === undefined ? "Does not expire" : when(open.expiresAt)}</dd>
                </dl>
              </div>
              <div className="mailbox-read-body">
                {part === "text" ? (
                  <pre className="mailbox-text" aria-label="The plain-text part">
                    {open.text}
                  </pre>
                ) : (
                  <div className="mailbox-paper">
                    <iframe
                      key={open.id}
                      title="The email as it is received"
                      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                      srcDoc={framed(open.html)}
                      ref={fitFrame}
                      onLoad={(event) => fitFrame(event.currentTarget)}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** The page's view: the messages the server read, and Refresh, which renders the page again on the server. */
export function MailboxView({ messages }: { readonly messages: readonly MailboxMessage[] }): ReactNode {
  const router = useRouter();
  return <Mailbox messages={messages} onRefresh={() => router.refresh()} />;
}

// SPDX-License-Identifier: MIT
// The email message and its built-in templates (review 15 section 1, ARC-0094, REQ-0159). Core writes every message
// here; the app's sender only delivers it. The content rules hold in the built-in templates and are kept where an
// override could break them:
//   - every message has a plain-text part: an override that gives empty text is replaced by the built-in text;
//   - the code never goes in the subject: an overriding subject that holds the code is replaced by the built-in subject;
//   - display names (the site's name, an organisation's name) are escaped in the HTML;
//   - the only link is the `url` the caller gives, the app's own signInUrl with the link token or the invitation page;
//   - no image, pixel or style from another site, and no password, ever;
//   - no message says whether an address has an account, apart from existing_account_notice, sent to that address.
// An override is the app's own function and must escape what it puts in its HTML.

/** The six message types (review 15 section 1). */
export const EMAIL_MESSAGE_TYPES = Object.freeze(["sign_in", "sign_up", "verify_address", "reset_password", "existing_account_notice", "invitation"] as const);
export type EmailMessageType = (typeof EMAIL_MESSAGE_TYPES)[number];

/**
 * What the app's sender receives. `code` and `url` are present only in the messages that carry them; `expiresAt` is when
 * the code, link or invitation stops working, in milliseconds since the epoch, and is absent only on
 * existing_account_notice, which carries neither a code nor a link (review 15 section 5). The code and the URL are secrets until
 * used: a sender must not log them.
 */
export interface EmailMessage {
  readonly type: EmailMessageType;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly code?: string;
  readonly url?: string;
  readonly expiresAt?: number;
}

/**
 * The app's sender (email.sender): delivers one message and resolves, or throws. Any mail account or API key lives in its
 * own closure, never in core. Core calls it only after the operation that asked for the message has committed; an error
 * it throws is logged as email.send_failed and changes nothing the person sees. Core stops waiting for it after 30 s
 * (EMAIL_SEND_TIMEOUT_MS): it aborts `signal`, logs email.send_failed and does not retry, so a mail service that hangs
 * holds up nothing behind it. A sender may hand the signal to its fetch so the request is cancelled too; one that takes
 * the message alone still fits this type. `deadline` is when core stops waiting, in milliseconds since the epoch: on
 * Convex the app's sender action gets it as an argument, since an action cannot be given the signal.
 */
export type EmailSender = (message: EmailMessage, options: { readonly signal: AbortSignal; readonly deadline: number }) => Promise<void>;

/** What a template is given to write one message from. */
export interface EmailTemplateContext {
  readonly type: EmailMessageType;
  /** The app's name in the message: the host name of publicUrl. Text, not HTML. */
  readonly siteName: string;
  readonly to: string;
  readonly code?: string;
  readonly url?: string;
  /** Absent only on existing_account_notice. */
  readonly expiresAt?: number;
  /** Whole minutes from now until expiresAt, rounded up; absent with expiresAt. */
  readonly expiresInMinutes?: number;
  /** The organisation an invitation is for. Text, not HTML. */
  readonly organizationName?: string;
}

/** One template's parts; each that is given replaces the built-in part of the same name, and only that one. */
export interface EmailTemplate {
  readonly subject?: (context: EmailTemplateContext) => string;
  readonly text?: (context: EmailTemplateContext) => string;
  readonly html?: (context: EmailTemplateContext) => string;
}

/** email.templates: overrides by message type. */
export type EmailTemplates = { readonly [T in EmailMessageType]?: EmailTemplate };

/** The parts of a template, in the order they are checked. */
export const EMAIL_TEMPLATE_PARTS = Object.freeze(["subject", "text", "html"] as const);

/** What the routes give buildEmailMessage. */
export interface EmailMessageInput {
  readonly type: EmailMessageType;
  readonly to: string;
  readonly siteName: string;
  readonly code?: string;
  readonly url?: string;
  /** Given for every type but existing_account_notice, and never for that one. */
  readonly expiresAt?: number;
  readonly now: number;
  readonly organizationName?: string;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The app's name in a message: publicUrl's host name. */
export function siteNameOf(publicUrl: string): string {
  return new URL(publicUrl).hostname;
}

/** Text made safe inside HTML, in an element or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] as string);
}

interface Parts {
  readonly subject: string;
  readonly lines: readonly string[];
  /** The line that introduces the link, when the message carries one. */
  readonly linkLine?: string;
  readonly closing: string;
}

function codeAndLink(context: EmailTemplateContext, doing: string): Pick<Parts, "lines" | "linkLine"> {
  const lines: string[] = [];
  if (context.code !== undefined) lines.push(`Enter this code ${doing}:`);
  return {
    lines,
    ...(context.url === undefined
      ? {}
      : { linkLine: context.code === undefined ? `Open this link ${doing}, in the browser where you asked for it:` : "Or open this link in the browser where you asked for it:" }),
  };
}

function expiry(context: EmailTemplateContext, what: string): string {
  const minutes = context.expiresInMinutes ?? 0;
  const verb = what.includes(" and ") ? "" : "s";
  return `${what} work${verb} once and expire${verb} in ${duration(minutes)}.`;
}

/** A number of minutes in words: minutes up to two hours, then hours up to two days, then days, rounded down. */
function duration(minutes: number): string {
  const unit = (count: number, name: string): string => `${count} ${name}${count === 1 ? "" : "s"}`;
  if (minutes < 120) return unit(minutes, "minute");
  if (minutes < 2_880) return unit(Math.floor(minutes / 60), "hour");
  return unit(Math.floor(minutes / 1_440), "day");
}

/** The built-in wording of each type, as text; the HTML is made from the same parts. */
function builtIn(context: EmailTemplateContext): Parts {
  const site = context.siteName;
  const what = context.code !== undefined && context.url !== undefined ? "The code and the link" : context.code !== undefined ? "The code" : "The link";
  switch (context.type) {
    case "sign_in":
      return { subject: `Sign in to ${site}`, ...codeAndLink(context, `to sign in to ${site}`), closing: `${expiry(context, what)} If you did not ask to sign in, you can ignore this email.` };
    case "sign_up":
      return { subject: `Confirm your email address for ${site}`, ...codeAndLink(context, `to confirm your email address for ${site}`), closing: `${expiry(context, what)} If you did not ask to sign up, you can ignore this email.` };
    case "verify_address":
      return { subject: `Confirm your email address for ${site}`, ...codeAndLink(context, `to confirm this email address for ${site}`), closing: `${expiry(context, what)} If you did not ask for this, you can ignore this email.` };
    case "reset_password":
      return { subject: `Reset your password for ${site}`, ...codeAndLink(context, `to reset your password for ${site}`), closing: `${expiry(context, what)} If you did not ask to reset your password, you can ignore this email; your password has not changed.` };
    case "existing_account_notice":
      return {
        subject: `Your account at ${site}`,
        lines: [`Someone asked to sign up at ${site} with this email address, which already has an account.`],
        ...(context.url === undefined ? {} : { linkLine: "To sign in, open:" }),
        closing: "If this was not you, you can ignore this email.",
      };
    case "invitation": {
      const organization = context.organizationName ?? "an organisation";
      return {
        subject: `You are invited to join ${organization} on ${site}`,
        lines: [`You have been invited to join ${organization} on ${site}.`],
        ...(context.url === undefined ? {} : { linkLine: "To accept, open this link and sign in:" }),
        closing: `${expiry(context, "The invitation")} If you did not expect it, you can ignore this email.`,
      };
    }
  }
}

function builtInText(context: EmailTemplateContext, parts: Parts): string {
  const out: string[] = [...parts.lines];
  if (context.code !== undefined) out.push("", context.code);
  if (parts.linkLine !== undefined && context.url !== undefined) out.push("", parts.linkLine, context.url);
  out.push("", parts.closing);
  return `${out.join("\n")}\n`;
}

function builtInHtml(context: EmailTemplateContext, parts: Parts): string {
  const out: string[] = parts.lines.map((line) => `<p>${escapeHtml(line)}</p>`);
  if (context.code !== undefined) out.push(`<p style="font-size:24px;letter-spacing:4px"><strong>${escapeHtml(context.code)}</strong></p>`);
  if (parts.linkLine !== undefined && context.url !== undefined) {
    const href = escapeHtml(context.url);
    out.push(`<p>${escapeHtml(parts.linkLine)}<br><a href="${href}">${href}</a></p>`);
  }
  out.push(`<p>${escapeHtml(parts.closing)}</p>`);
  return `<!doctype html><html><body>${out.join("")}</body></html>`;
}

/** Whole minutes left, rounded up, at least 1. */
function minutesLeft(expiresAt: number, now: number): number {
  return Math.max(1, Math.ceil((expiresAt - now) / 60_000));
}

/**
 * Builds the message for one send from the built-in templates and the app's overrides. A template that throws is not
 * caught here: the caller sends after the commit and logs the failure as a failed send.
 */
export function buildEmailMessage(input: EmailMessageInput, templates: EmailTemplates | null): EmailMessage {
  // existing_account_notice has no code or link, so nothing of it expires; every other type has an expiry.
  const notice = input.type === "existing_account_notice";
  if (notice ? input.expiresAt !== undefined : typeof input.expiresAt !== "number") {
    throw new TypeError("buildEmailMessage: expiresAt is given for every type but existing_account_notice");
  }
  const expiresAt = input.expiresAt;
  const context: EmailTemplateContext = Object.freeze({
    type: input.type,
    siteName: input.siteName,
    to: input.to,
    ...(input.code === undefined ? {} : { code: input.code }),
    ...(input.url === undefined ? {} : { url: input.url }),
    ...(expiresAt === undefined ? {} : { expiresAt, expiresInMinutes: minutesLeft(expiresAt, input.now) }),
    ...(input.organizationName === undefined ? {} : { organizationName: input.organizationName }),
  });
  const parts = builtIn(context);
  const override = templates?.[input.type];
  let subject = override?.subject === undefined ? parts.subject : String(override.subject(context));
  // The code never goes in the subject, which a locked screen shows.
  if (input.code !== undefined && subject.includes(input.code)) subject = parts.subject;
  let text = override?.text === undefined ? builtInText(context, parts) : String(override.text(context));
  if (text.trim() === "") text = builtInText(context, parts);
  const html = override?.html === undefined ? builtInHtml(context, parts) : String(override.html(context));
  return Object.freeze({
    type: input.type,
    to: input.to,
    subject: subject.replace(/[\r\n]+/g, " "),
    text,
    html,
    ...(input.code === undefined ? {} : { code: input.code }),
    ...(input.url === undefined ? {} : { url: input.url }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  });
}

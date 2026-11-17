// SPDX-License-Identifier: MIT
// The email message and its built-in templates (review 15 section 1, ARC-0094, REQ-0159). Core writes every message
// here; the app's sender only delivers it. The content rules hold in the built-in templates and are kept where an
// override could break them:
//   - every message has a plain-text part: an override that gives empty text is replaced by the built-in text;
//   - the code never goes in the subject: an overriding subject that holds the code is replaced by the built-in subject;
//   - display names (the app's name, an organisation's name, the inviter's name) are escaped in the HTML;
//   - the only link is the `url` the caller gives, the app's own signInUrl with the link token or the invitation page;
//   - no image, pixel or style from another site, and no password, ever;
//   - no message says whether an address has an account, apart from existing_account_notice and password_disabled,
//     each sent to that address.
// An override is the app's own function and must escape what it puts in its HTML.
// The four second-factor notices (review 16 sections 13 to 15, REQ-0159) are drawn in the same frame: their heading is
// their subject line, their body the ruled words as one paragraph, with no closing line under it, and a link to the
// sign-in page on all but second_factor_enabled.
// The built-in HTML follows the approved mockup's E states (PRD/mockups/REQ-0163.html, review 15 section 5): one shared
// frame (the app's name over a rule, a heading, a sentence, the code in a box, the button, the address written out,
// the expiry and a closing line), which each type fills with its own words.

/**
 * The message types (review 15 section 1), password_disabled, the notice that a password was turned off after 100 failed
 * sign-ins in a row (review 15 section 5, the twelve readings, point 9), and reverify, the code a signed-in person
 * confirms their identity with (the five points found while the screens of gap 1 were drawn, point 1).
 */
export const EMAIL_MESSAGE_TYPES = Object.freeze([
  "sign_in",
  "sign_up",
  "verify_address",
  "reset_password",
  "existing_account_notice",
  "password_disabled",
  "reverify",
  "invitation",
  "second_factor_enabled",
  "second_factor_removed",
  "backup_code_used",
  "second_factor_changed",
] as const);
export type EmailMessageType = (typeof EMAIL_MESSAGE_TYPES)[number];

/** The notices: they carry no code and no link that expires, so they have no expiresAt. */
const NOTICE_TYPES: readonly EmailMessageType[] = Object.freeze([
  "existing_account_notice",
  "password_disabled",
  "second_factor_enabled",
  "second_factor_removed",
  "backup_code_used",
  "second_factor_changed",
]);

/**
 * Which wording a second-factor notice takes (review 16 sections 13 to 15): second_factor_removed for the person's own
 * removal (`self`) or an administrator's or the command line's (`admin`); second_factor_changed for a replaced
 * authenticator (`authenticator`) or new backup codes (`backup_codes`).
 */
export type SecondFactorNoticeWording = "self" | "admin" | "authenticator" | "backup_codes";

/**
 * What the app's sender receives. `code` and `url` are present only in the messages that carry them; `expiresAt` is when
 * the code, link or invitation stops working, in milliseconds since the epoch, and is absent only on the notices,
 * existing_account_notice, password_disabled and the four second-factor notices, which carry no code and nothing that
 * expires (review 15 section 5, review 16 sections 13 and 14). The code and the URL are secrets until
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
 * Convex the app's sender action gets it as an argument, since an action cannot be given the signal. `localAuthSide` is
 * true only when the host has said the auth side is reachable from this machine alone (the `localAuthSide` member of
 * auth.handler's and auth.sendEmailChallenge's context); devConsoleSender() prints only then.
 */
export type EmailSender = (
  message: EmailMessage,
  options: { readonly signal: AbortSignal; readonly deadline: number; readonly localAuthSide?: boolean },
) => Promise<void>;

/** What a template is given to write one message from. */
export interface EmailTemplateContext {
  readonly type: EmailMessageType;
  /** The app's name in the message: the appName setting, or the host name of publicUrl while it is unset. Text, not HTML. */
  readonly siteName: string;
  readonly to: string;
  readonly code?: string;
  readonly url?: string;
  /** Absent only on existing_account_notice and password_disabled. */
  readonly expiresAt?: number;
  /** Whole minutes from now until expiresAt, rounded up; absent with expiresAt. */
  readonly expiresInMinutes?: number;
  /** The organisation an invitation is for. Text, not HTML. */
  readonly organizationName?: string;
  /** The display name of the person who made the invitation, when it is known. Text, not HTML. */
  readonly inviterName?: string;
  /** Which wording a second_factor_removed or second_factor_changed notice takes; absent on every other type. */
  readonly wording?: SecondFactorNoticeWording;
  /** The backup codes left, on a backup_code_used notice only. */
  readonly codesLeft?: number;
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
  /** Given for every type but existing_account_notice and password_disabled, and never for those. */
  readonly expiresAt?: number;
  readonly now: number;
  readonly organizationName?: string;
  readonly inviterName?: string;
  /** second_factor_removed's and second_factor_changed's wording; required for those two and refused on every other type. */
  readonly wording?: SecondFactorNoticeWording;
  /** backup_code_used's count of codes left; required for it and refused on every other type. */
  readonly codesLeft?: number;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** The app's name in a message: the appName setting when it is set, otherwise publicUrl's host name. */
export function siteNameOf(publicUrl: string, appName?: string | null): string {
  return appName ?? new URL(publicUrl).hostname;
}

/** Text made safe inside HTML, in an element or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] as string);
}

/**
 * One message in words, before it is drawn: what a type supplies to the shared frame. Every member is text, not HTML;
 * the frame escapes it. The code, the link and the expiry come from the context, so a type writes only its own words.
 */
interface Words {
  readonly subject: string;
  readonly heading: string;
  /** What to do: with a code, how to use it; without one, how to use the link. */
  readonly lead: string;
  /** The line above the button when the message carries no code, such as the notice's "To use it, sign in:". */
  readonly linkIntro?: string;
  /** The button's words, when the message carries a link. */
  readonly button: string;
  /** What stops working, for the expiry sentence: "The code and the link", "The invitation". */
  readonly expiring?: string;
  /**
   * The last line: why the email came and what to do if it was not asked for. Empty for the second-factor notices, whose
   * ruled body is the lead whole, so the footer is left out.
   */
  readonly closing: string;
}

const IGNORE = "If you didn’t ask for this, you can ignore this email.";

/** The button of a second-factor notice that links to the sign-in page. */
const SIGN_IN_PAGE = "Open the sign-in page";

/** backup_code_used's count sentence (review 16 section 14 point 13). */
function codesLeftSentence(left: number): string {
  if (left === 0) return "No codes are left. Create new backup codes from your account page.";
  return left === 1 ? "1 code is left." : `${left} codes are left.`;
}

/** What a message's code and link are called in its expiry sentence. */
function codeAndLinkName(context: EmailTemplateContext): string {
  if (context.code !== undefined && context.url !== undefined) return "The code and the link";
  return context.code !== undefined ? "The code" : "The link";
}

/** The words of each type (review 15 section 5, PRD/mockups/REQ-0163.html states E2 to E5). */
function wordsOf(context: EmailTemplateContext): Words {
  const app = context.siteName;
  const coded = context.code !== undefined;
  const expiring = codeAndLinkName(context);
  switch (context.type) {
    case "sign_in": {
      const needs = coded && context.url !== undefined ? "the code or the link" : coded ? "the code" : "the link";
      return {
        subject: coded ? `Your ${app} sign-in code` : `Sign in to ${app}`,
        heading: coded ? `Your ${app} sign-in code` : `Your ${app} sign-in link`,
        lead: coded ? `Enter this code on the ${app} sign-in page to finish signing in.` : `Open this link in the browser where you asked to sign in to ${app}.`,
        button: `Sign in to ${app}`,
        expiring,
        closing: `${IGNORE} Nobody can sign in without ${needs}.`,
      };
    }
    case "sign_up":
      return {
        subject: `Your ${app} sign-up code`,
        heading: `Finish creating your ${app} account`,
        lead: coded ? `Enter this code on the ${app} sign-in page to finish creating your account.` : `Open this link in the browser where you asked to create your ${app} account.`,
        button: "Finish creating your account",
        expiring,
        closing: IGNORE,
      };
    case "verify_address":
      return {
        subject: `Confirm your email address for ${app}`,
        heading: "Confirm your email address",
        lead: coded ? `Enter this code in ${app} to confirm this address is yours.` : `Open this link in the browser where you added this address to ${app}, to confirm it is yours.`,
        button: "Confirm this address",
        expiring,
        closing: IGNORE,
      };
    case "reset_password":
      return {
        subject: `Reset your ${app} password`,
        heading: `Reset your ${app} password`,
        lead: coded ? `Enter this code on the ${app} sign-in page to choose a new password.` : `Open this link in the browser where you asked to reset your ${app} password.`,
        button: "Choose a new password",
        expiring,
        closing: `${IGNORE} Your password stays as it is.`,
      };
    case "existing_account_notice":
      return {
        subject: `Your ${app} account already exists`,
        heading: "You already have an account",
        // No article before the app's name: it reads right whatever the name starts with.
        lead: `Someone tried to sign up for ${app} with this address. There is already an account for it, so nothing was created.`,
        linkIntro: "To use it, sign in:",
        button: `Sign in to ${app}`,
        closing: "If this wasn’t you, you can ignore this email. Nothing has changed on your account.",
      };
    case "password_disabled":
      // The words of review 15 section 5, the five points found while the screens of gap 1 were drawn, point 3, in order.
      return {
        subject: `Your ${app} password was turned off`,
        heading: "Your password was turned off",
        lead: `We turned off your ${app} password after 100 failed attempts in a row to sign in with it. None of those attempts signed in.`,
        linkIntro: "To use a password again, reset it from the sign-in page.",
        button: "Open the sign-in page",
        closing: "Resetting it also signs out your other devices.",
      };
    case "reverify":
      // The words of review 15 section 5, the third security review of gap 1, point 1: only a signed-in session can ask
      // for this code, so an unexpected one is evidence someone else is signed in, and the closing says so.
      return {
        subject: `Confirm it’s you in ${app}`,
        heading: "Confirm it’s you",
        lead: `Enter this code in ${app} to confirm it’s you.`,
        button: `Go to ${app}`,
        expiring,
        closing: "If you didn’t ask for this, someone else may be signed in to your account. Don’t share this code, and sign out your other devices from your account page.",
      };
    case "second_factor_enabled": {
      // The words of review 16 section 13 point 3; the heading is the subject line (section 15 point 4); no link.
      const subject = `Two-step sign-in is on for your ${app} account`;
      return {
        subject,
        heading: subject,
        lead: `Two-step sign-in was turned on for your ${app} account. Signing in now asks for a code from your authenticator app. If you didn’t do this, reset your password and contact whoever runs ${app}.`,
        button: SIGN_IN_PAGE,
        closing: "",
      };
    }
    case "second_factor_removed": {
      // Review 16 section 13 point 3 and section 14 points 14 and 15: the person's own removal, or an administrator's or
      // the command line's, which says so and that every device was signed out.
      const subject = `Two-step sign-in was turned off for your ${app} account`;
      const statement =
        context.wording === "admin"
          ? `Two-step sign-in was turned off for your ${app} account by an administrator. You were signed out on every device.`
          : `Two-step sign-in was turned off for your ${app} account. Your other devices were signed out.`;
      const lead = `${statement} If you didn’t expect this, reset your password and turn two-step sign-in on again.`;
      return { subject, heading: subject, lead, button: SIGN_IN_PAGE, closing: "" };
    }
    case "backup_code_used": {
      // Review 16 section 13 point 3 and section 14 point 13; the count is the one when the code was used (section 15 point 5).
      const subject = `A backup code was used for your ${app} account`;
      return {
        subject,
        heading: subject,
        lead: `A backup code was used to sign in to your ${app} account or confirm it’s you. ${codesLeftSentence(context.codesLeft ?? 0)} If this wasn’t you, reset your password and create new backup codes.`,
        button: SIGN_IN_PAGE,
        closing: "",
      };
    }
    case "second_factor_changed": {
      // Review 16 section 14 point 17, with the link of section 15 point 4.
      const subject = `Two-step sign-in was changed for your ${app} account`;
      return {
        subject,
        heading: subject,
        lead: `${context.wording === "backup_codes" ? "New backup codes were made; the old ones no longer work." : "Your authenticator app was replaced."} If this wasn’t you, reset your password and contact whoever runs ${app}.`,
        button: SIGN_IN_PAGE,
        closing: "",
      };
    }
    case "invitation": {
      const organization = context.organizationName ?? "an organisation";
      const inviter = context.inviterName?.trim() ? context.inviterName : null;
      const invited = inviter === null ? `You’ve been invited to join ${organization} on ${app}.` : `${inviter} invited you to join ${organization} on ${app}.`;
      return {
        subject: `You’re invited to join ${organization} on ${app}`,
        heading: `Join ${organization}`,
        lead: `${invited} Open the invitation, then sign in to join.`,
        button: "Open the invitation",
        expiring: "The invitation",
        closing: "If you weren’t expecting this, you can ignore this email.",
      };
    }
  }
}

/** The expiry sentence, relative because the server does not know the reader's time zone (review 15 section 5). */
function expirySentence(context: EmailTemplateContext, words: Words): string | null {
  if (words.expiring === undefined || context.expiresInMinutes === undefined) return null;
  const verb = words.expiring.includes(" and ") ? "work" : "works";
  return `${words.expiring} ${verb} once, for ${duration(context.expiresInMinutes)} after this email was sent.`;
}

/** A number of minutes in words: minutes up to two hours, then hours up to two days, then days, rounded down. */
function duration(minutes: number): string {
  const unit = (count: number, name: string): string => `${count} ${name}${count === 1 ? "" : "s"}`;
  if (minutes < 120) return unit(minutes, "minute");
  if (minutes < 2_880) return unit(Math.floor(minutes / 60), "hour");
  return unit(Math.floor(minutes / 1_440), "day");
}

/** The line above the button: after a code, the link is the other way in; without one, the type's own line, if any. */
function linkIntroOf(context: EmailTemplateContext, words: Words): string | undefined {
  return context.code !== undefined ? "Or open this link in the same browser:" : words.linkIntro;
}

/** The line above the address written out. A sign-in style link works only in the browser that asked for it. */
function fallbackOf(context: EmailTemplateContext): string {
  const where = context.type === "invitation" || NOTICE_TYPES.includes(context.type) ? "your browser" : "that browser";
  return `If the button doesn’t work, copy this into ${where}:`;
}

function builtInText(context: EmailTemplateContext, words: Words): string {
  const out: string[] = [context.siteName, "", words.heading, "", words.lead];
  if (context.code !== undefined) out.push("", context.code);
  if (context.url !== undefined) out.push("", linkIntroOf(context, words) ?? `${words.button}:`, context.url);
  const expiry = expirySentence(context, words);
  if (expiry !== null) out.push("", expiry);
  if (words.closing !== "") out.push("", words.closing);
  return `${out.join("\n")}\n`;
}

// The frame every type is drawn in (review 15 section 5): inline styles only and a table layout, because several mail
// clients drop style blocks and Outlook draws only tables reliably; light only, in colours whose contrast survives a
// mail client's own dark inversion; at most 560 px wide. The colours are the approved look's light tokens, the button
// the primary button's colour. Each piece escapes what it is given.

const FONT = "'Segoe UI',system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif";
const MONO = "'Cascadia Mono',Consolas,'SF Mono',Menlo,monospace";
const INK = "#1b1a18";
const MUTED = "#5f5d57";
const RULE = "#e6e4df";
const WELL = "#f7f6f4";
const PAPER = "#ffffff";
const PRIMARY = "#2f48c9";
const ON_PRIMARY = "#ffffff";
const LINK = "#2a40b4";
const TEXT = `font-family:${FONT};color:${INK};`;
const QUIET = `margin:12px 0 0;font-family:${FONT};font-size:14px;line-height:21px;color:${MUTED};overflow-wrap:anywhere;`;
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

/** One row of the frame's column. */
function row(content: string, style = ""): string {
  return style === "" ? `<tr><td>${content}</td></tr>` : `<tr><td style="${style}">${content}</td></tr>`;
}

function header(appName: string): string {
  return row(escapeHtml(appName), `${TEXT}font-size:15px;line-height:22px;font-weight:700;padding:0 0 16px;border-bottom:1px solid ${RULE};overflow-wrap:anywhere;`);
}

function heading(text: string): string {
  return row(`<h1 style="margin:20px 0 0;${TEXT}font-size:20px;line-height:26px;font-weight:700;letter-spacing:-0.01em;overflow-wrap:anywhere;">${escapeHtml(text)}</h1>`);
}

function paragraph(text: string, top = 12): string {
  return row(`<p style="margin:${top}px 0 0;${TEXT}font-size:15px;line-height:23px;overflow-wrap:anywhere;">${escapeHtml(text)}</p>`);
}

function quiet(text: string): string {
  return row(`<p style="${QUIET}">${escapeHtml(text)}</p>`);
}

function codeBox(code: string): string {
  // The left padding balances the letter spacing after the last digit, so the code sits in the middle.
  const cell = `padding:12px 0 10px 10px;background-color:${WELL};border:1px solid ${RULE};border-radius:10px;font-family:${MONO};font-size:30px;line-height:38px;font-weight:700;letter-spacing:10px;color:${INK};`;
  return row(`<table ${TABLE} width="100%" style="margin-top:16px;border-collapse:separate;"><tr><td align="center" style="${cell}">${escapeHtml(code)}</td></tr></table>`);
}

function button(text: string, url: string): string {
  const link = `<a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 20px;font-family:${FONT};font-size:14px;line-height:20px;font-weight:700;color:${ON_PRIMARY};text-decoration:none;border-radius:8px;">${escapeHtml(text)}</a>`;
  return row(`<table ${TABLE} style="margin-top:10px;"><tr><td style="background-color:${PRIMARY};border-radius:8px;">${link}</td></tr></table>`);
}

function fallback(text: string, url: string): string {
  const address = `<a href="${escapeHtml(url)}" style="display:block;margin-top:6px;font-family:${MONO};font-size:12px;line-height:18px;color:${LINK};text-decoration:none;word-break:break-all;overflow-wrap:anywhere;">${escapeHtml(url)}</a>`;
  return row(`<p style="${QUIET}">${escapeHtml(text)}${address}</p>`);
}

function footer(text: string): string {
  const rule = `padding:14px 0 0;border-top:1px solid ${RULE};font-family:${FONT};font-size:13px;line-height:20px;color:${MUTED};overflow-wrap:anywhere;`;
  return `${row("", "height:20px;font-size:0;line-height:0;")}${row(escapeHtml(text), rule)}`;
}

function builtInHtml(context: EmailTemplateContext, words: Words): string {
  const rows = [header(context.siteName), heading(words.heading), paragraph(words.lead)];
  if (context.code !== undefined) rows.push(codeBox(context.code));
  if (context.url !== undefined) {
    const intro = linkIntroOf(context, words);
    if (intro !== undefined) rows.push(paragraph(intro, 20));
    rows.push(button(words.button, context.url), fallback(fallbackOf(context), context.url));
  }
  const expiry = expirySentence(context, words);
  if (expiry !== null) rows.push(quiet(expiry));
  if (words.closing !== "") rows.push(footer(words.closing));
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"></head>',
    `<body style="margin:0;padding:0;background-color:${PAPER};">`,
    `<table ${TABLE} width="100%" style="background-color:${PAPER};"><tr><td align="center" style="padding:28px 32px 24px;">`,
    `<table ${TABLE} width="100%" style="max-width:496px;">`,
    ...rows,
    "</table>",
    "</td></tr></table>",
    "</body></html>",
  ].join("\n");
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
  // A notice has no code or link, so nothing of it expires; every other type has an expiry.
  const notice = NOTICE_TYPES.includes(input.type);
  if (notice ? input.expiresAt !== undefined : typeof input.expiresAt !== "number") {
    throw new TypeError("buildEmailMessage: expiresAt is given for every type but the notices, which carry nothing that expires");
  }
  const worded = input.type === "second_factor_removed" || input.type === "second_factor_changed";
  const wordings: readonly SecondFactorNoticeWording[] = input.type === "second_factor_removed" ? ["self", "admin"] : ["authenticator", "backup_codes"];
  if (worded ? input.wording === undefined || !wordings.includes(input.wording) : input.wording !== undefined) {
    throw new TypeError("buildEmailMessage: wording is given for second_factor_removed and second_factor_changed only, as one of theirs");
  }
  const counted = input.type === "backup_code_used";
  if (counted ? !Number.isSafeInteger(input.codesLeft) || (input.codesLeft as number) < 0 : input.codesLeft !== undefined) {
    throw new TypeError("buildEmailMessage: codesLeft is given for backup_code_used only, as a whole number from 0");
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
    ...(input.inviterName === undefined ? {} : { inviterName: input.inviterName }),
    ...(input.wording === undefined ? {} : { wording: input.wording }),
    ...(input.codesLeft === undefined ? {} : { codesLeft: input.codesLeft }),
  });
  const words = wordsOf(context);
  const override = templates?.[input.type];
  let subject = override?.subject === undefined ? words.subject : String(override.subject(context));
  // The code never goes in the subject, which a locked screen shows.
  if (input.code !== undefined && subject.includes(input.code)) subject = words.subject;
  let text = override?.text === undefined ? builtInText(context, words) : String(override.text(context));
  if (text.trim() === "") text = builtInText(context, words);
  const html = override?.html === undefined ? builtInHtml(context, words) : String(override.html(context));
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

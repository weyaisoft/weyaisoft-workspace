// TST-0156: the sender and the content rules. Every message type has a text and an HTML part; no subject holds the
// code; HTML escapes what it is given; links are the ones the caller built; no image or tracking pixel; a template
// replaces only the parts it names; expiresAt is absent only on existing_account_notice; memorySender keeps what it is
// given; and a config that turns on email sign-in without email.sender is refused. The second block is review 15
// section 5: the subjects, the expiry sentence, the frame, the text part and the escaping of every name each type shows.

import { describe, expect, it } from "vitest";
import { checkConfig } from "../../src/config/index.js";
import { EMAIL_MESSAGE_TYPES, type EmailMessageType, buildEmailMessage, siteNameOf } from "../../src/email/index.js";
import { memorySender } from "../../src/testing/index.js";

const NOW = 1_800_000_000_000;
const CODE = "482913";
const SIGN_IN_LINK = "https://app.example.com/sign-in?evo_email_link=abc";
const INVITATION_LINK = "https://app.example.com/invite?evo_invitation=xyz";

/** The notices: no code and nothing that expires. second_factor_enabled carries no link either. */
const NOTICES: readonly EmailMessageType[] = ["existing_account_notice", "password_disabled", "second_factor_enabled", "second_factor_removed", "backup_code_used", "second_factor_changed"];
const SIGN_IN_PAGE = "https://app.example.com/sign-in";

function input(type: EmailMessageType) {
  if (type === "second_factor_enabled") return { type, to: "ada@example.com", siteName: "app.example.com", now: NOW };
  if (type === "second_factor_removed") return { type, to: "ada@example.com", siteName: "app.example.com", url: SIGN_IN_PAGE, wording: "self" as const, now: NOW };
  if (type === "second_factor_changed") return { type, to: "ada@example.com", siteName: "app.example.com", url: SIGN_IN_PAGE, wording: "authenticator" as const, now: NOW };
  if (type === "backup_code_used") return { type, to: "ada@example.com", siteName: "app.example.com", url: SIGN_IN_PAGE, codesLeft: 4, now: NOW };
  if (type === "existing_account_notice" || type === "password_disabled") return { type, to: "ada@example.com", siteName: "app.example.com", url: SIGN_IN_PAGE, now: NOW };
  if (type === "invitation") {
    return { type, to: "ada@example.com", siteName: "app.example.com", url: INVITATION_LINK, expiresAt: NOW + 7 * 86_400_000, now: NOW, organizationName: "Acme <Labs> & \"Co\"" };
  }
  return { type, to: "ada@example.com", siteName: "app.example.com", code: CODE, url: SIGN_IN_LINK, expiresAt: NOW + 600_000, now: NOW };
}

describe("TST-0156: email messages and the sender", () => {
  it("gives every type a subject, a text part and an HTML part, with no code in the subject and no image", () => {
    for (const type of EMAIL_MESSAGE_TYPES) {
      const message = buildEmailMessage(input(type), null);
      expect(message.type).toBe(type);
      expect(message.subject.length, type).toBeGreaterThan(0);
      expect(message.subject, type).not.toContain(CODE);
      expect(message.subject, type).not.toMatch(/[\r\n]/);
      expect(message.text.trim().length, type).toBeGreaterThan(0);
      expect(message.html, type).toMatch(/^<!doctype html>/);
      expect(message.html, type).not.toMatch(/<img|<picture|background=|url\(/i);
      // The only link is the one the caller built, the sign-in page's or the invitation page's: on the button and on
      // the address written out under it.
      const hrefs = [...message.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]?.replaceAll("&amp;", "&"));
      const url = (input(type) as { readonly url?: string }).url;
      expect(hrefs, type).toEqual(url === undefined ? [] : [url, url]);
      // Inline styles only, with no style block or stylesheet a mail client would drop, and nothing loaded from elsewhere.
      expect(message.html, type).not.toMatch(/<style|<link|<script|@media|src=/i);
      if (url !== undefined) expect(message.text, type).toContain(url);
    }
  });

  it("carries expiresAt on every type but the notices, and refuses it given the wrong way", () => {
    for (const type of EMAIL_MESSAGE_TYPES) {
      const message = buildEmailMessage(input(type), null);
      if (NOTICES.includes(type)) expect("expiresAt" in message, type).toBe(false);
      else expect(message.expiresAt, type).toBe((input(type) as { readonly expiresAt?: number }).expiresAt);
    }
    for (const type of NOTICES) expect(() => buildEmailMessage({ ...input(type), expiresAt: NOW + 1 }, null), type).toThrow(TypeError);
    expect(() => buildEmailMessage({ ...input("existing_account_notice"), expiresAt: NOW + 1 }, null)).toThrow(TypeError);
    expect(() => buildEmailMessage({ ...input("password_disabled"), expiresAt: NOW + 1 }, null)).toThrow(TypeError);
    const { expiresAt: _dropped, ...noExpiry } = input("sign_in");
    expect(() => buildEmailMessage(noExpiry, null)).toThrow(TypeError);
  });

  it("puts the code in the text and HTML, says how long it lasts, and escapes HTML", () => {
    const signIn = buildEmailMessage(input("sign_in"), null);
    expect(signIn.code).toBe(CODE);
    expect(signIn.text).toContain(CODE);
    expect(signIn.html).toContain(CODE);
    expect(signIn.text).toContain("10 minutes");
    const invitation = buildEmailMessage(input("invitation"), null);
    expect(invitation.html).toContain("Acme &lt;Labs&gt; &amp; &quot;Co&quot;");
    expect(invitation.html).not.toContain("<Labs>");
    expect(invitation.text).toContain("7 days");
  });

  it("lets a template replace only the parts it names, never with the code in the subject or an empty text", () => {
    const built = buildEmailMessage(input("sign_in"), null);
    const subjectOnly = buildEmailMessage(input("sign_in"), { sign_in: { subject: (context) => `Your ${context.siteName} sign-in` } });
    expect(subjectOnly.subject).toBe("Your app.example.com sign-in");
    expect([subjectOnly.text, subjectOnly.html]).toEqual([built.text, built.html]);
    const html = buildEmailMessage(input("sign_in"), { sign_in: { html: (context) => `<p>${context.code}</p>` } });
    expect(html.html).toBe(`<p>${CODE}</p>`);
    expect([html.subject, html.text]).toEqual([built.subject, built.text]);
    // Another type's template leaves sign_in alone.
    expect(buildEmailMessage(input("sign_in"), { invitation: { subject: () => "x" } })).toEqual(built);
    expect(buildEmailMessage(input("sign_in"), { sign_in: { subject: (context) => `Code ${context.code}` } }).subject).toBe(built.subject);
    expect(buildEmailMessage(input("sign_in"), { sign_in: { text: () => "  " } }).text).toBe(built.text);
    expect(buildEmailMessage(input("sign_in"), { sign_in: { subject: () => "a\r\nBcc: x" } }).subject).toBe("a Bcc: x");
  });

  it("memorySender keeps every message, finds the newest to an address and forgets on clear", async () => {
    const mail = memorySender();
    await mail(buildEmailMessage(input("sign_in"), null));
    await mail(buildEmailMessage({ ...input("sign_in"), code: "111111" }, null));
    await mail(buildEmailMessage({ ...input("sign_in"), to: "bob@example.com" }, null));
    expect(mail.messages).toHaveLength(3);
    expect(mail.lastTo("ada@example.com")?.code).toBe("111111");
    expect(mail.lastTo("nobody@example.com")).toBeUndefined();
    mail.clear();
    expect(mail.messages).toHaveLength(0);
  });

  it("refuses email sign-in without email.sender and accepts it with one; nothing changes for a config without either", () => {
    const fn = (): undefined => undefined;
    const github = { id: "github", kind: "oauth2", label: "GitHub", authorizationUrl: fn, exchangeCode: fn, fetchProfile: fn };
    const base = { publicUrl: "https://app.example.com/auth", providers: [github] };
    for (const name of ["code", "link", "signUp", "password"] as const) {
      const result = checkConfig({ ...base, emailAuth: { [name]: true } });
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.issues).toEqual([{ setting: `emailAuth.${name}`, problem: "needs email.sender, the function that sends the email" }]);
    }
    expect(checkConfig({ ...base, email: { sender: memorySender() }, emailAuth: { code: true, link: true, signUp: true } }).ok).toBe(true);
    expect(checkConfig(base).ok).toBe(true);
    expect(checkConfig({ ...base, email: { sender: memorySender(), templates: { sign_in: { subject: "not a function" } } } }).ok).toBe(false);
    expect(checkConfig({ ...base, email: { sender: memorySender(), templates: { no_such_type: {} } } }).ok).toBe(false);
  });
});

describe("review 15 section 5: the built-in emails in the mockup's design, with the app's name", () => {
  const APP = "Fernhill";
  const named = (type: EmailMessageType, extra: Record<string, unknown> = {}) => buildEmailMessage({ ...input(type), siteName: APP, ...extra }, null);
  const { url: _url, ...codeOnly } = input("sign_in");
  const { code: _code, ...linkOnly } = input("sign_in");

  it("names the app with appName, and with publicUrl's host name while it is unset", () => {
    expect(siteNameOf("https://app.example.com/auth", "Fernhill")).toBe("Fernhill");
    expect(siteNameOf("https://app.example.com/auth", null)).toBe("app.example.com");
    expect(siteNameOf("https://app.example.com/auth")).toBe("app.example.com");
  });

  it("gives each type its ruled subject, none holding the code", () => {
    const subjects = Object.fromEntries(EMAIL_MESSAGE_TYPES.map((type) => [type, named(type).subject]));
    expect(subjects).toEqual({
      sign_in: "Your Fernhill sign-in code",
      sign_up: "Your Fernhill sign-up code",
      verify_address: "Confirm your email address for Fernhill",
      reset_password: "Reset your Fernhill password",
      existing_account_notice: "Your Fernhill account already exists",
      password_disabled: "Your Fernhill password was turned off",
      reverify: "Confirm it’s you in Fernhill",
      invitation: "You’re invited to join Acme <Labs> & \"Co\" on Fernhill",
      second_factor_enabled: "Two-step sign-in is on for your Fernhill account",
      second_factor_removed: "Two-step sign-in was turned off for your Fernhill account",
      backup_code_used: "A backup code was used for your Fernhill account",
      second_factor_changed: "Two-step sign-in was changed for your Fernhill account",
    });
    expect(buildEmailMessage({ ...codeOnly, siteName: APP }, null).subject).toBe("Your Fernhill sign-in code");
    expect(buildEmailMessage({ ...linkOnly, siteName: APP }, null).subject).toBe("Sign in to Fernhill");
  });

  it("says how long the code and the link last after sending, with no clock time, in each form", () => {
    const cases: readonly [string, ReturnType<typeof buildEmailMessage>][] = [
      ["The code and the link work once, for 10 minutes after this email was sent.", named("sign_in")],
      ["The code works once, for 10 minutes after this email was sent.", buildEmailMessage({ ...codeOnly, siteName: APP }, null)],
      ["The link works once, for 10 minutes after this email was sent.", buildEmailMessage({ ...linkOnly, siteName: APP }, null)],
      ["The invitation works once, for 7 days after this email was sent.", named("invitation")],
    ];
    for (const [sentence, message] of cases) {
      expect(message.text, sentence).toContain(sentence);
      expect(message.html, sentence).toContain(sentence);
      expect(`${message.text}${message.html}`, sentence).not.toMatch(/\b\d{1,2}:\d{2}\b/);
    }
    expect(named("existing_account_notice").text).not.toMatch(/works? once/);
    expect(named("password_disabled").text).not.toMatch(/works? once/);
  });

  it("draws the app's name over a rule, the heading, the code in a box, the button and the address written out", () => {
    const message = named("sign_in");
    const order = [
      ">Fernhill</td>",
      ">Your Fernhill sign-in code</h1>",
      "Enter this code on the Fernhill sign-in page",
      `>${CODE}</td>`,
      "Or open this link in the same browser:",
      ">Sign in to Fernhill</a>",
      `>${SIGN_IN_LINK}</a>`,
      "The code and the link work once",
    ];
    const at = order.map((piece) => message.html.indexOf(piece));
    for (const [index, position] of at.entries()) expect(position, order[index]).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The button is the approved look's primary colour; the address under it is monospace and wraps anywhere.
    expect(message.html).toContain("background-color:#2f48c9");
    expect(message.html).toMatch(/<a href="[^"]+" style="display:block;[^"]*monospace;[^"]*word-break:break-all;/);
    // Light only and at most 560 px wide: no dark styles, and no width over 560.
    expect(message.html).not.toMatch(/prefers-color-scheme|color-scheme" content="[^"]*dark/);
    for (const match of message.html.matchAll(/(?:max-width:|width=")(\d+)/g)) expect(Number(match[1])).toBeLessThanOrEqual(560);
  });

  it("carries the same content in the text part, with the address written out in full", () => {
    expect(named("sign_in").text).toBe(
      [
        "Fernhill",
        "",
        "Your Fernhill sign-in code",
        "",
        "Enter this code on the Fernhill sign-in page to finish signing in.",
        "",
        CODE,
        "",
        "Or open this link in the same browser:",
        SIGN_IN_LINK,
        "",
        "The code and the link work once, for 10 minutes after this email was sent.",
        "",
        "If you didn’t ask for this, you can ignore this email. Nobody can sign in without the code or the link.",
        "",
      ].join("\n"),
    );
    const link = buildEmailMessage({ ...linkOnly, siteName: APP }, null).text;
    expect(link).toContain(`Open this link in the browser where you asked to sign in to Fernhill.\n\nSign in to Fernhill:\n${SIGN_IN_LINK}`);
    expect(buildEmailMessage({ ...codeOnly, siteName: APP }, null).text).not.toContain("http");
  });

  it("names the inviter in the invitation's body, and reads well without one", () => {
    const invited = (extra: Record<string, unknown>) => named("invitation", { organizationName: "Tidewater", ...extra }).text;
    expect(invited({ inviterName: "Isla Moreno" })).toContain("Isla Moreno invited you to join Tidewater on Fernhill. Open the invitation, then sign in to join.");
    expect(invited({})).toContain("You’ve been invited to join Tidewater on Fernhill.");
    expect(invited({ inviterName: "  " })).toContain("You’ve been invited to join Tidewater on Fernhill.");
  });

  it("escapes every name it shows in every type: the app's, the organisation's and the inviter's", () => {
    const names = { siteName: `Zq's <b>App</b> & "Co"`, organizationName: "Zq <i>Org</i>", inviterName: "Zq <u>Inviter</u>" };
    const escaped = { siteName: "Zq&#39;s &lt;b&gt;App&lt;/b&gt; &amp; &quot;Co&quot;", organizationName: "Zq &lt;i&gt;Org&lt;/i&gt;", inviterName: "Zq &lt;u&gt;Inviter&lt;/u&gt;" };
    for (const type of EMAIL_MESSAGE_TYPES) {
      const shown = type === "invitation" ? (["siteName", "organizationName", "inviterName"] as const) : (["siteName"] as const);
      const message = buildEmailMessage({ ...input(type), ...names }, null);
      expect(message.html, type).not.toMatch(/<\/?[biu]>/);
      for (const name of shown) {
        expect(message.html, `${type} ${name}`).toContain(escaped[name]);
        expect(message.text, `${type} ${name}`).toContain(names[name]);
      }
    }
  });
});

describe("TST-0198: the four second-factor notices (review 16 sections 13 to 15, REQ-0159)", () => {
  const APP = "Fernhill";
  const notice = (type: EmailMessageType, extra: Record<string, unknown> = {}) => buildEmailMessage({ ...input(type), siteName: APP, ...extra }, null);
  /** The text part's words with the lines joined, so a body the frame draws as lead and closing reads as one. */
  const words = (text: string) => text.replace(/\s+/g, " ").trim();
  const headingOf = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];

  it("words second_factor_enabled as ruled, its heading its subject, with no link, no code and no expiry", () => {
    const message = notice("second_factor_enabled");
    expect(message.subject).toBe("Two-step sign-in is on for your Fernhill account");
    expect(headingOf(message.html)).toBe(message.subject);
    expect(words(message.text)).toContain(
      "Two-step sign-in was turned on for your Fernhill account. Signing in now asks for a code from your authenticator app. If you didn’t do this, reset your password and contact whoever runs Fernhill.",
    );
    expect(message.html).not.toMatch(/href=/);
    expect(["code" in message, "url" in message, "expiresAt" in message]).toEqual([false, false, false]);
  });

  it("words second_factor_removed in the person's own wording and an administrator's, each linking to the sign-in page", () => {
    const own = notice("second_factor_removed", { wording: "self" });
    const admin = notice("second_factor_removed", { wording: "admin" });
    for (const message of [own, admin]) {
      expect(message.subject).toBe("Two-step sign-in was turned off for your Fernhill account");
      expect(headingOf(message.html)).toBe(message.subject);
      expect(message.url).toBe(SIGN_IN_PAGE);
      expect([...message.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([SIGN_IN_PAGE, SIGN_IN_PAGE]);
    }
    expect(words(own.text)).toContain(
      "Two-step sign-in was turned off for your Fernhill account. Your other devices were signed out. If you didn’t expect this, reset your password and turn two-step sign-in on again.",
    );
    expect(words(admin.text)).toContain(
      "Two-step sign-in was turned off for your Fernhill account by an administrator. You were signed out on every device. If you didn’t expect this, reset your password and turn two-step sign-in on again.",
    );
    expect(own.text).not.toContain("administrator");
  });

  it("words backup_code_used with each count form, linking to the sign-in page", () => {
    const lead = "A backup code was used to sign in to your Fernhill account or confirm it’s you.";
    const closing = "If this wasn’t you, reset your password and create new backup codes.";
    const cases: readonly [number, string][] = [
      [4, "4 codes are left."],
      [1, "1 code is left."],
      [0, "No codes are left. Create new backup codes from your account page."],
    ];
    for (const [codesLeft, count] of cases) {
      const message = notice("backup_code_used", { codesLeft });
      expect(message.subject).toBe("A backup code was used for your Fernhill account");
      expect(headingOf(message.html)).toBe(message.subject);
      expect(words(message.text), count).toContain(`${lead} ${count} ${closing}`);
      expect(message.url).toBe(SIGN_IN_PAGE);
    }
    expect(() => notice("backup_code_used", { codesLeft: undefined })).toThrow(TypeError);
    expect(() => notice("backup_code_used", { codesLeft: -1 })).toThrow(TypeError);
    expect(() => notice("second_factor_enabled", { codesLeft: 3 })).toThrow(TypeError);
  });

  it("words second_factor_changed with its line for a replaced authenticator and for new backup codes, linking to the sign-in page", () => {
    const closing = "If this wasn’t you, reset your password and contact whoever runs Fernhill.";
    const replaced = notice("second_factor_changed", { wording: "authenticator" });
    const regenerated = notice("second_factor_changed", { wording: "backup_codes" });
    expect(words(replaced.text)).toContain(`Your authenticator app was replaced. ${closing}`);
    expect(words(regenerated.text)).toContain(`New backup codes were made; the old ones no longer work. ${closing}`);
    for (const message of [replaced, regenerated]) {
      expect(message.subject).toBe("Two-step sign-in was changed for your Fernhill account");
      expect(headingOf(message.html)).toBe(message.subject);
      expect(message.url).toBe(SIGN_IN_PAGE);
    }
    expect(() => notice("second_factor_changed", { wording: "self" })).toThrow(TypeError);
    expect(() => notice("second_factor_removed", { wording: undefined })).toThrow(TypeError);
    expect(() => notice("password_disabled", { wording: "admin" })).toThrow(TypeError);
  });

  it("names the app by the hostname with no appName, and escapes it in the html", () => {
    for (const type of ["second_factor_enabled", "second_factor_removed", "backup_code_used", "second_factor_changed"] as const) {
      expect(buildEmailMessage(input(type), null).subject, type).toContain("app.example.com");
      const message = notice(type, { siteName: "<b>Zq</b>" });
      expect(message.html, type).not.toContain("<b>Zq</b>");
      expect(message.html, type).toContain("&lt;b&gt;Zq&lt;/b&gt;");
    }
  });
});

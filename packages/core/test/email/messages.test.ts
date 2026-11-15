// TST-0156: the sender and the content rules. Every message type has a text and an HTML part; no subject holds the
// code; HTML escapes what it is given; links are the ones the caller built; no image or tracking pixel; a template
// replaces only the parts it names; expiresAt is absent only on existing_account_notice; memorySender keeps what it is
// given; and a config that turns on email sign-in without email.sender is refused.

import { describe, expect, it } from "vitest";
import { checkConfig } from "../../src/config/index.js";
import { EMAIL_MESSAGE_TYPES, type EmailMessageType, buildEmailMessage } from "../../src/email/index.js";
import { memorySender } from "../../src/testing/index.js";

const NOW = 1_800_000_000_000;
const CODE = "482913";
const SIGN_IN_LINK = "https://app.example.com/sign-in?evo_email_link=abc";
const INVITATION_LINK = "https://app.example.com/invite?evo_invitation=xyz";

function input(type: EmailMessageType) {
  if (type === "existing_account_notice") return { type, to: "ada@example.com", siteName: "app.example.com", url: "https://app.example.com/sign-in", now: NOW };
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
      // The only link is the one the caller built: the sign-in page's or the invitation page's.
      const hrefs = [...message.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]?.replaceAll("&amp;", "&"));
      expect(hrefs, type).toEqual([input(type).url]);
      expect(message.text, type).toContain(input(type).url);
    }
  });

  it("carries expiresAt on every type but existing_account_notice, and refuses it given the wrong way", () => {
    for (const type of EMAIL_MESSAGE_TYPES) {
      const message = buildEmailMessage(input(type), null);
      if (type === "existing_account_notice") expect("expiresAt" in message).toBe(false);
      else expect(message.expiresAt, type).toBe(input(type).expiresAt);
    }
    expect(() => buildEmailMessage({ ...input("existing_account_notice"), expiresAt: NOW + 1 }, null)).toThrow(TypeError);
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
    for (const name of ["code", "link", "signUp"] as const) {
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

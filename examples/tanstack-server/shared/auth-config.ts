// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The one auth config of the example: the object validateConfig returned, which the Evo Auth server (evo-auth.server.mjs)
// and the app server (the proxy and getAuth) both use. publicUrl is the app's own origin plus /auth: the browser only
// ever talks to the app, which relays /auth/* to the Evo Auth server. The development cookie mode is on, which is right
// only for http://localhost. It reads no environment variable.

import { validateConfig } from "@evo-auth/core";
import { devMailboxSender } from "./dev-mailbox.js";
import { passwordBreachCheck, providers } from "./providers.js";

export const authConfig = validateConfig({
  publicUrl: "http://localhost:3010/auth",
  cookies: { devMode: true },
  // The app's name, as the header shows it: the emails and the page a sign-in link opens name the app with it.
  appName: "Example app",
  providers,
  // Passkeys: a signed-in user adds one from Profile, then signs in or confirms it is them with it. The relying party id
  // is publicUrl's host name, localhost, which browsers accept on http. signUp: a new person can also sign up with an
  // address and a passkey and no password, from the sign-up card's first screen; the address is proved by the emailed
  // code or link first, so it needs the email sender and an email method below.
  passkeys: { enabled: true, signUp: true },
  // Signing in by email: a six-digit code, a link or a password; an address with no account yet signs up. The sender
  // is the development mailbox (shared/dev-mailbox.ts), which sends nothing and hands each message to the app's Mailbox
  // page (/mailbox, development only). An app that sends real email gives email.sender a function that calls its mail
  // service.
  email: { sender: devMailboxSender("http://localhost:3010") },
  // Passwords too: sign-in with the address and a password, sign-up at /sign-up, the reset by email, and the profile's
  // Password section. The hashes are keyed by EVO_AUTH_PASSWORD_PEPPER, which `evo-auth init` writes beside
  // EVO_AUTH_SECRET; the auth side refuses to start without it.
  emailAuth: { password: true, code: true, link: true, signUp: true },
  // Usernames: a signed-in user chooses one in Profile and then signs in with it and the password instead of the address,
  // so the sign-in card's field reads "Email or username". It needs the password above.
  usernames: { enabled: true },
  password: { breachCheck: passwordBreachCheck },
  // Two-step sign-in: a signed-in user turns it on from Profile with an authenticator app, and signing in then asks for
  // a code from it, a backup code or a passkey after the password, the emailed code or the provider. Not required, so
  // a user who has not turned it on signs in as before. The authenticator secrets are sealed under
  // EVO_AUTH_SECOND_FACTOR_KEY; the auth side refuses to start without it.
  secondFactor: { enabled: true },
  // The admins: user ids, one per person who may open the admin page (/admin). Empty, the admin routes do not exist and
  // the page shows "Not available". To add yourself, sign in, open Profile, copy the id under your name, put it in this
  // list as a string, and restart the Evo Auth server.
  admins: { userIds: [] },
});

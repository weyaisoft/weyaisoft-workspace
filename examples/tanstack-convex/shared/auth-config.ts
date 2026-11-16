// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 REQ-0036 ARC-0013 ARC-0024 IMP-0023 ARC-0004
// The one auth config of the example (ARC-0004, ARC-0024): the object validateConfig returned, which is the only
// config the Convex side and the Start side accept. publicUrl is the app's own origin plus /auth, and the development
// cookie mode is on, which is right only for http://localhost. It reads no environment variable. The admins list
// starts empty.

import { validateConfig } from "@evo-auth/core";
import { internal } from "../convex/_generated/api.js";
import { passwordBreachCheck, providers } from "./providers.js";

export const authConfig = validateConfig({
  publicUrl: "http://localhost:3000/auth",
  cookies: { devMode: true },
  // The app's name, as the header shows it: the emails and the page a sign-in link opens name the app with it.
  appName: "Example app",
  providers,
  // Passkeys: a signed-in user adds one from Profile, then signs in or confirms it is them with it. The relying party id
  // is publicUrl's host name, localhost, which browsers accept on http. signUp: a new person can also sign up with an
  // address and a passkey and no password, from the sign-up card's first screen; the address is proved by the emailed
  // code or link first, so it needs the email sender and an email method below.
  passkeys: { enabled: true, signUp: true },
  // Organisations: a signed-in user creates one from the switcher in the header, invites people with a link they copy
  // from the organisation page and send themselves, and gives each member a role. The roles are the defaults: admin,
  // who may do everything, and member, who may see the members. A link opens /accept-invitation, the page that renders
  // AcceptInvitation.
  organizations: { enabled: true, invitationUrl: "http://localhost:3000/accept-invitation" },
  // Signing in by email: a six-digit code, a link or a password; an address with no account yet signs up. The sender is
  // the development mailbox (convex/devMailbox.ts), which sends nothing and keeps each message for the Mailbox page
  // (/mailbox, development only); it works only on a local Convex backend in the development cookie mode. An app that sends real email gives
  // email.sender its own action, which calls its mail service. The same sender delivers an invitation to the address
  // typed on the invitation form.
  email: { sender: internal.devMailbox.send },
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
  // list as a string, and deploy.
  admins: { userIds: [] },
});

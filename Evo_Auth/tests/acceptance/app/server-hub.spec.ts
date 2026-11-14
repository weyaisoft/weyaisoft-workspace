// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// A hub on the server (TST-0119, REQ-0120, ARC-0066): the second example lists evoHub({ url }) beside its own GitHub,
// pointed at a second evo-auth-server in hub mode on 127.0.0.1:3012. A person signs in to the app through the hub, which
// signs them in with its own GitHub, and lands signed in on the app with the app's own cookies; the app's account for
// the hub is keyed by the hub user, and the app's users table has the person by webhook.

import { COOKIES, fakeUser } from "./fixtures.js";
import { HUB_SERVER_URL } from "./server-stack.js";
import { expect, meOf, signInWith, test, untilUsersPage, userRow } from "./server-fixtures.js";

test("server: signing in through a hub on the server lands signed in on the app", async ({ page, context, server }) => {
  test.setTimeout(120_000);
  const user = fakeUser(9401);
  const asked = server.hubGithub.authorizeRequests.length;
  const appAsked = server.github.authorizeRequests.length;

  await signInWith(page, server, user, "Evo");

  // The hub's GitHub signed the person in, with the hub's own callback; the app's GitHub was not asked.
  expect(server.hubGithub.authorizeRequests.length).toBe(asked + 1);
  expect(server.hubGithub.authorizeRequests.at(-1)?.redirectUri).toBe(`${HUB_SERVER_URL}/github/callback`);
  expect(server.github.authorizeRequests.length).toBe(appAsked);

  // The app's own session on the app's own origin, and the hub's on the hub's.
  const appCookies = (await context.cookies()).filter((cookie) => cookie.domain === "localhost").map((cookie) => cookie.name).sort();
  const hubCookies = (await context.cookies()).filter((cookie) => cookie.domain === "127.0.0.1").map((cookie) => cookie.name).sort();
  expect(appCookies).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);
  expect(hubCookies).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);

  const me = await meOf(page);
  expect(me.user.displayName).toBe(user.name);
  expect(me.accounts).toEqual([expect.objectContaining({ provider: "evo", login: user.login })]);

  // The app's users table has the person, by the server's webhook.
  const row = userRow(page, user.name);
  await untilUsersPage(page, async () => (await row.count()) === 1, "the user.created webhook reached the app");
});

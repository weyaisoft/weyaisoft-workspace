// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// The second example on evo-auth-server (TST-0119, REQ-0122, REQ-0118): a person signs in through the app's sign-in page
// and the fake GitHub, and sees themselves on the users page, a row the app's own table holds only because the server
// sent the user.created webhook to the app's receiver; and the server-rendered page loads through the handshake once the
// access token's cookie has gone.

import { COOKIES, cookieValue, fakeUser, settle, watchTraffic } from "./fixtures.js";
import { accountMenu, expect, meOf, signInWith, test, untilUsersPage, userRow } from "./server-fixtures.js";

test.describe("server: the second example", () => {
  test("server: signing in shows you on the users page, delivered by webhook", async ({ page, server }) => {
    const user = fakeUser(9101);
    await signInWith(page, server, user);
    await expect(page.getByText("You are signed in.")).toBeVisible();
    expect(server.github.authorizeRequests.at(-1)?.redirectUri).toBe(`${server.origin}/auth/github/callback`);
    const me = await meOf(page);
    expect(me.user.displayName).toBe(user.name);
    expect(me.accounts).toEqual([expect.objectContaining({ provider: "github", providerUserId: String(user.id), login: user.login })]);

    // The users page lists the person, marked "You": the app's table has the row from the user.created webhook.
    const row = userRow(page, user.name);
    await untilUsersPage(page, async () => (await row.count()) === 1, "the user.created webhook reached the app's users table");
    await expect(row.getByText("You", { exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Last update" })).toBeVisible();
  });

  test("server: a server-rendered page loads through one handshake once the access token's cookie is gone", async ({ page, context, server }) => {
    const user = fakeUser(9102);
    await signInWith(page, server, user, "GitHub", "/users");

    // The users page rendered on the server, signed in, with no handshake while the session cookie is there.
    const raw = await context.request.get("/users", { maxRedirects: 0 });
    expect(raw.status()).toBe(200);
    const html = await raw.text();
    expect(html).toContain(`Account menu for ${user.name}`);
    expect(html).toContain('<h1 class="page-title">Users</h1>');

    // The access token has expired (the browser drops the session cookie at its Max-Age): one handshake, then signed in.
    await context.clearCookies({ name: COOKIES.session });
    expect(await cookieValue(context, COOKIES.uat), "uat still names the session").not.toBeNull();
    const traffic = watchTraffic(page);
    await page.goto("/users");
    await expect(accountMenu(page, user)).toBeVisible();
    await settle(page);
    await expect.poll(() => traffic.paths(), { message: "the page, the one handshake, the page again" }).toEqual(["/users", "/auth/handshake?redirect=%2Fusers", "/users?evo_hs=1"]);
    expect(traffic.handshakes()).toHaveLength(1);
    expect(traffic.documents.at(-1)?.status).toBe(200);
    expect(await cookieValue(context, COOKIES.session), "the handshake set a new session cookie").not.toBeNull();
    await expect(userRow(page, user.name)).toHaveCount(1);
  });
});

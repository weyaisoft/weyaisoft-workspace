// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0107 REQ-0108 REQ-0109 REQ-0110 REQ-0111 REQ-0112 ARC-0051 ARC-0056 TST-0104
// The shared sign-in server, the path a person takes (TST-0104), against a real hub on 127.0.0.1:3001 and an app on
// localhost:3000 whose only provider is evoHub({ url }) and whose deployment has no provider variable. The hub answers
// its discovery document; a person signs in to the app through the hub and lands with the app's own cookies on the
// app's own origin, the account's providerUserId being the hub user's id; signing in again does not ask the hub's
// GitHub; a second app, on localhost:3002, signs the same hub user in without asking the hub's GitHub again, with its
// own cookies and its own user; and signing out on the hub leaves the app signed in.

import { COOKIES, expect, fakeUser, fetchAccessToken, settle } from "./fixtures.js";
import { HUB_BUTTON, cookiesOn, expectSignedIn, idTokenClaimsFor, meOf, signInThroughHub, signOutHere, test, tokenStatus } from "./hub-fixtures.js";
import { HUB_ORIGIN, HUB_PROVIDER, HUB_URL, SECOND_APP_COOKIE_PREFIX, SECOND_APP_ORIGIN } from "./hub-stack.js";

test.use({ hubApp: "hub-only" });

test.describe("hub: the path a person takes", () => {
  test("the hub publishes its discovery document, and its pages and routes are never framed", async ({ page, hub }) => {
    const response = await page.goto(`${HUB_URL}/.well-known/openid-configuration`);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
    const document = (await response?.json()) as Record<string, unknown>;
    expect(document["issuer"]).toBe(HUB_URL);
    expect(document["authorization_endpoint"]).toBe(`${HUB_URL}/oidc/authorize`);
    expect(document["token_endpoint"]).toBe(`${HUB_URL}/oidc/token`);
    expect(document["jwks_uri"]).toBe(`${HUB_URL}/.well-known/jwks.json`);
    expect(document["token_endpoint_auth_methods_supported"]).toEqual(["none"]);
    expect(document["code_challenge_methods_supported"]).toEqual(["S256"]);
    // Request objects are not supported, and the document says so for both (review 14 section 17.2).
    expect(document["request_parameter_supported"]).toBe(false);
    expect(document["request_uri_parameter_supported"]).toBe(false);

    // The hub's own pages are the example's, whose policy forbids framing.
    const home = await page.goto(`${HUB_ORIGIN}/sign-in`);
    expect(home?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    await settle(page);
    expect(hub.hubOrigin).toBe(HUB_ORIGIN);
  });

  test("a person signs in to the app through the hub, and signing in again does not ask GitHub", async ({ page, context, hub }) => {
    test.setTimeout(180_000);
    const user = fakeUser(8101);

    // The app's sign-in card lists the hub's button and nothing else.
    await page.goto("/sign-in?redirect=%2F");
    await expect(page.getByRole("button", { name: HUB_BUTTON })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Sign in with / })).toHaveCount(1);
    await settle(page);

    // Through the hub, which signs the person in with its GitHub, and back to the app signed in.
    const asked = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(page, hub, user);
    expect(hub.hubGithub.authorizeRequests.length).toBe(asked + 1);
    expect(hub.hubGithub.authorizeRequests.at(-1)?.redirectUri).toBe(`${HUB_URL}/github/callback`);

    // The app's own cookies on the app's own origin, the hub's only on the hub's; they are not the same session.
    const appCookies = await cookiesOn(context, "localhost");
    const hubCookies = await cookiesOn(context, "127.0.0.1");
    expect([...appCookies.keys()].sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);
    expect([...hubCookies.keys()].sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);
    expect(appCookies.get(COOKIES.session)).not.toBe(hubCookies.get(COOKIES.session));

    // The app's account for the hub is keyed by the hub user's id: one subject for every app (REQ-0108).
    const appMe = await meOf(page);
    const hubPage = await context.newPage();
    await hubPage.goto(`${HUB_ORIGIN}/`);
    await expectSignedIn(hubPage, user);
    const hubMe = await meOf(hubPage);
    expect(appMe.accounts).toEqual([expect.objectContaining({ provider: HUB_PROVIDER.id, providerUserId: hubMe.user.id, login: user.login })]);
    expect(appMe.user.id).not.toBe(hubMe.user.id);
    expect(appMe.user.displayName).toBe(user.name);
    await hubPage.close();

    // The app's own access token works on its own deployment, and is the app's, not the hub's.
    expect((await fetchAccessToken(page)).split(".")).toHaveLength(3);

    // Sign out of the app, then sign in again: the hub's session answers, and its GitHub is not asked.
    await signOutHere(page, user);
    const before = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(page, hub, user);
    expect(hub.hubGithub.authorizeRequests.length).toBe(before);
    expect((await meOf(page)).user.id).toBe(appMe.user.id);
  });

  test("a second app on another origin signs the same hub user in without asking GitHub again", async ({ page, context, hub }) => {
    test.setTimeout(180_000);
    const user = fakeUser(8103);
    expect(hub.secondOrigin).toBe(SECOND_APP_ORIGIN);

    // The first app, through the hub and its GitHub.
    const asked = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(page, hub, user);
    expect(hub.hubGithub.authorizeRequests.length).toBe(asked + 1);
    const firstMe = await meOf(page);
    const hubPage = await context.newPage();
    await hubPage.goto(`${HUB_ORIGIN}/`);
    await expectSignedIn(hubPage, user);
    const hubUserId = (await meOf(hubPage)).user.id;
    await hubPage.close();

    // The second app: its card lists only the hub's button, and its sign-in does not reach the hub's GitHub.
    const second = await context.newPage();
    await second.goto(`${SECOND_APP_ORIGIN}/sign-in?redirect=%2F`);
    await expect(second.getByRole("button", { name: /^Sign in with / })).toHaveCount(1);
    await settle(second);
    const before = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(second, hub, user, "/", SECOND_APP_ORIGIN);
    expect(hub.hubGithub.authorizeRequests.length).toBe(before);

    // The same hub user: both apps' accounts carry the hub user's id. Each app has its own user and its own session.
    const secondMe = await meOf(second);
    expect(secondMe.accounts).toEqual([expect.objectContaining({ provider: HUB_PROVIDER.id, providerUserId: hubUserId, login: user.login })]);
    expect(firstMe.accounts.map((account) => account.providerUserId)).toEqual([hubUserId]);
    expect(secondMe.user.id).not.toBe(firstMe.user.id);

    // The second app's own cookies, named by its own prefix, beside the first app's, which still work.
    const cookies = await cookiesOn(context, "localhost");
    for (const name of ["session", "refresh", "uat"]) {
      expect(cookies.has(`${SECOND_APP_COOKIE_PREFIX}_${name}`), `${SECOND_APP_COOKIE_PREFIX}_${name}`).toBe(true);
      expect(cookies.has(`evo_${name}`), `evo_${name}`).toBe(true);
    }
    expect(await tokenStatus(page)).toBe(200);
    expect((await meOf(page)).user.id).toBe(firstMe.user.id);

    // What the hub gives the second app's origin: an id_token whose audience is that origin and whose subject is the hub
    // user, asked for by the test as that client would ask, with this browser's hub session.
    const claims = await idTokenClaimsFor(context, SECOND_APP_ORIGIN);
    expect(claims["aud"]).toBe(SECOND_APP_ORIGIN);
    expect(claims["sub"]).toBe(hubUserId);
    expect(claims["iss"]).toBe(HUB_URL);
    await second.close();
  });

  test("signing out on the hub ends only the hub's session; the app stays signed in", async ({ page, context, hub }) => {
    test.setTimeout(180_000);
    const user = fakeUser(8102);
    await signInThroughHub(page, hub, user);
    const appMe = await meOf(page);

    // Sign out on the hub, on its own page.
    const hubPage = await context.newPage();
    await hubPage.goto(`${HUB_ORIGIN}/`);
    await expectSignedIn(hubPage, user);
    await signOutHere(hubPage, user);
    // The page may still be finishing a navigation after the sign-out, which would end a check made in it: asked again.
    await expect.poll(() => tokenStatus(hubPage).catch(() => -1)).toBe(401);
    await hubPage.close();

    // The app is still signed in, after a reload too.
    await page.reload();
    await expectSignedIn(page, user);
    expect(await tokenStatus(page)).toBe(200);
    expect((await meOf(page)).user.id).toBe(appMe.user.id);

    // With the hub's session gone, the next sign-in through the hub asks its GitHub again.
    await signOutHere(page, user);
    const before = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(page, hub, user);
    expect(hub.hubGithub.authorizeRequests.length).toBe(before + 1);
    expect(hub.hubGithub.authorizeRequests.at(-1)?.redirectUri).toBe(`${HUB_URL}/github/callback`);
  });
});

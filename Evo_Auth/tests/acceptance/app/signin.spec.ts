// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 REQ-0036 REQ-0071 ARC-0024 ARC-0025 IMP-0024 TST-0022
// Acceptance 1 (TST-0022): sign in through the sign-in page and the fake GitHub, see the profile picture in UserButton,
// and read the identity Convex gives a function for the token (user id, name and the picture field).

import { expect, fakeUser, fetchAccessToken, signIn, test } from "./fixtures.js";
import { AVATAR_URL } from "./stack.js";

function claimsOf(token: string): { sub: string; sid: string; name: string; picture: string; vat?: number } {
  const payload = token.split(".")[1] ?? "";
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub: string; sid: string; name: string; picture: string; vat?: number };
}

test("signing in shows the fake profile picture and Convex reads the identity", async ({ page, stack }) => {
  const user = fakeUser(1001);
  await signIn(page, stack, user);

  // The user is signed in after the redirect: the header shows the account menu and the home page says so.
  await expect(page.getByText("You are signed in.")).toBeVisible();

  // The avatar is the fake's profile picture, and it loaded.
  const avatar = page.getByRole("button", { name: `Account menu for ${user.name}` }).locator("img");
  await expect(avatar).toHaveAttribute("src", AVATAR_URL);
  await expect.poll(() => avatar.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);

  // The authorize request the fake saw named the app's own callback.
  const authorize = stack.fake.authorizeRequests.at(-1);
  expect(authorize?.redirectUri).toBe(`${stack.origin}/auth/github/callback`);

  // Convex, asked as the holder of the token, answers with the token's own user id, name and picture, and no
  // organisation: a new user has none active (ARC-0088 added the field). verifiedAt is the token's vat in milliseconds,
  // null when the token has none (IMP-0113, review 16 section 9 and point 5 of its rulings on the build).
  const token = await fetchAccessToken(page);
  const claims = claimsOf(token);
  const identity = (await stack.query(token, "whoami:whoami")) as { userId: string; sessionId: string; name: string; picture: string; organization: unknown; verifiedAt: unknown };
  expect(identity.userId).toBe(claims.sub);
  expect(identity.sessionId).toBe(claims.sid);
  expect(identity.name).toBe(user.name);
  expect(identity.picture).toBe(AVATAR_URL);
  expect(identity.organization).toBeNull();
  expect(identity.verifiedAt).toBe(claims.vat === undefined ? null : claims.vat * 1000);
  expect(Object.keys(identity).sort()).toEqual(["name", "organization", "picture", "sessionId", "userId", "verifiedAt"]);

  // The same query through the page's own Convex client, over its WebSocket.
  await page.goto("/protected");
  await expect(page.getByRole("heading", { name: "Protected" })).toBeVisible();
  const facts = page.locator("dl.facts");
  await expect(facts).toContainText(user.name);
  await expect(facts).toContainText(claims.sub);
});

test("signing in asks GitHub which account: the fake receives prompt=select_account on the sign-in's authorize request", async ({ page, stack }) => {
  // Review 14 section 15.4: github() sends the account picker's parameter on every sign-in, not only on reverification.
  const asked = stack.fake.authorizeRequests.length;
  await signIn(page, stack, fakeUser(1002));
  expect(stack.fake.authorizeRequests.length).toBe(asked + 1);
  expect(stack.fake.authorizeRequests.at(-1)).toMatchObject({ redirectUri: `${stack.origin}/auth/github/callback`, prompt: "select_account" });
});

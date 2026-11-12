// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0103 TST-0085
// Acceptance, goal 1 (TST-0085): a second sign-in provider added by configuration alone. The stack's copy of the example
// differs from it in shared/providers.ts only, which lists githubForTesting() and an oidc() provider pointed at the fake
// OpenID Connect provider. The sign-in page lists both by label; signing in with the second shows its avatar and name
// in UserButton and Convex reads the identity; a reload renders signed in; after signing out, signing in with GitHub
// makes a different user.

import { clickWhenHydrated, expect, fakeUser, fetchAccessToken, settle, signIn, test } from "./fixtures.js";
import { EXAMPLE_DIR, OIDC_AVATAR_URL, OIDC_PROVIDER, SWAPPED_FILE, differingFiles } from "./stack.js";

/** The router plugin's output, written from src/routes when the dev server starts. */
const GENERATED_ROUTE_TREE = "src/routeTree.gen.ts";

function claimsOf(token: string): { sub: string; sid: string; name: string; picture: string } {
  const payload = token.split(".")[1] ?? "";
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub: string; sid: string; name: string; picture: string };
}

test("a second provider added by configuration signs a user in, survives a reload, and is a different user from GitHub's", async ({ page, stack }) => {
  // The copy the app runs from differed from the example in the providers file only when it was made. Since then the
  // dev server's router plugin may have written its generated route tree again; nothing else has changed.
  expect(stack.copyDiffering).toEqual([SWAPPED_FILE]);
  expect(differingFiles(EXAMPLE_DIR, stack.copyDir).filter((file) => file !== GENERATED_ROUTE_TREE)).toEqual([SWAPPED_FILE]);

  // The sign-in page lists both providers by their labels.
  await page.goto("/sign-in?redirect=%2F");
  const github = page.getByRole("button", { name: "Sign in with GitHub" });
  const second = page.getByRole("button", { name: `Sign in with ${OIDC_PROVIDER.label}` });
  await expect(github).toBeVisible();
  await expect(second).toBeVisible();

  // Sign in with the second provider.
  const user = { sub: "acme-user-5001", preferred_username: "user5001", name: "Acme User 5001", picture: OIDC_AVATAR_URL };
  stack.oidc.setUser(user);
  await clickWhenHydrated(second);
  await page.waitForURL((url) => url.pathname === "/", { timeout: 60_000 });
  const menu = page.getByRole("button", { name: `Account menu for ${user.name}` });
  await expect(menu).toBeVisible({ timeout: 30_000 });
  await settle(page);

  // The fake saw the app's own callback for this provider, and a nonce.
  const authorize = stack.oidc.authorizeRequests.at(-1);
  expect(authorize?.redirectUri).toBe(`${stack.origin}/auth/${OIDC_PROVIDER.id}/callback`);
  expect(authorize?.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);

  // UserButton shows the second provider's avatar, loaded, and the name.
  const avatar = menu.locator("img");
  await expect(avatar).toHaveAttribute("src", OIDC_AVATAR_URL);
  await expect.poll(() => avatar.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);

  // A Convex query, as the holder of the token, reads the identity.
  const token = await fetchAccessToken(page);
  const claims = claimsOf(token);
  const identity = (await stack.query(token, "whoami:whoami")) as { userId: string; name: string; picture: string };
  expect(identity.userId).toBe(claims.sub);
  expect(identity.name).toBe(user.name);
  expect(identity.picture).toBe(OIDC_AVATAR_URL);

  // A reload renders signed in.
  await page.reload();
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("You are signed in.")).toBeVisible();
  await settle(page);

  // Sign out through the account menu.
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${user.name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await settle(page);

  // Signing in with GitHub makes a different user.
  const githubUser = fakeUser(5002);
  await signIn(page, stack, githubUser);
  const githubClaims = claimsOf(await fetchAccessToken(page));
  expect(githubClaims.sub).not.toBe(claims.sub);
  expect(githubClaims.name).toBe(githubUser.name);
});

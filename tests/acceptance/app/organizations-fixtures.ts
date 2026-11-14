// The steps the organisation cases share, each as a person does it in the example app: create an organisation from
// the switcher in the header, invite by a link copied from the organisation page, open the link and accept, switch, and
// read what the admin page and the backend say. Nothing here prints a token or a link.

import type { Page } from "@playwright/test";

import { clickWhenHydrated, expect, fetchAccessToken, settle } from "./fixtures.js";

/** An organisation as the cases name it. */
export interface Organisation {
  readonly name: string;
  readonly slug: string;
}

/** The switcher's button in the header, whatever is active. */
export function switcher(page: Page) {
  return page.locator(".site-account").getByRole("button", { name: /^Switch organisation\. Now: / });
}

/** Waits until the switcher says this is active: an organisation's name, or Personal. */
export async function expectActive(page: Page, name: string): Promise<void> {
  await expect(page.locator(".site-account").getByRole("button", { name: `Switch organisation. Now: ${name}` })).toBeVisible({ timeout: 30_000 });
}

/** Creates the organisation from the switcher on the home page; it becomes active. */
export async function createOrganisation(page: Page, organisation: Organisation): Promise<void> {
  await page.goto("/");
  await settle(page);
  await clickWhenHydrated(switcher(page));
  await page.getByRole("menuitem", { name: "Create organisation" }).click();
  const dialog = page.getByRole("dialog", { name: "Create organisation" });
  await dialog.getByLabel("Name").fill(organisation.name);
  await dialog.getByLabel("Slug").fill(organisation.slug);
  await dialog.getByRole("button", { name: "Create organisation" }).click();
}

/** Opens the organisation page from the switcher's Manage, on the given tab. */
export async function openOrganisationPage(page: Page, organisation: Organisation, tab: "Members" | "Invitations" | "Settings"): Promise<void> {
  await page.goto("/");
  await settle(page);
  await clickWhenHydrated(switcher(page));
  await page.getByRole("menuitem", { name: `Manage ${organisation.name}` }).click();
  await page.waitForURL((url) => url.pathname === "/organization", { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: organisation.name })).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await clickWhenHydrated(page.getByRole("tab", { name: tab }));
}

/** Creates an invitation for the role on the organisation page and returns the link the page shows once. */
export async function createInvitationLink(page: Page, organisation: Organisation, roleLabel: string): Promise<string> {
  await openOrganisationPage(page, organisation, "Invitations");
  await page.getByRole("button", { name: "Create invitation" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Create invitation" });
  await dialog.getByLabel("Role").selectOption({ label: roleLabel });
  await dialog.getByRole("button", { name: "Create link" }).click();
  const shown = page.getByRole("dialog", { name: "Invitation link" });
  await expect(shown.getByText("Copy it now. It's shown only once.")).toBeVisible({ timeout: 30_000 });
  const link = ((await shown.locator("output").textContent()) ?? "").trim();
  expect(link).toMatch(/^http:\/\/localhost:3000\/accept-invitation\?evo_invitation=[A-Za-z0-9_-]{43}$/);
  await shown.getByRole("button", { name: "Done" }).click();
  await expect(shown).toHaveCount(0);
  return link;
}

/** Opens an invitation link signed in, sees what it offers, accepts, and lands on the home page with it active. */
export async function acceptInvitation(page: Page, link: string, organisation: Organisation, roleLabel: string): Promise<void> {
  await page.goto(link);
  await expect(page.getByRole("heading", { name: `Join ${organisation.name}` })).toBeVisible({ timeout: 30_000 });
  // The token left the address bar as soon as the page read it.
  expect(new URL(page.url()).search).toBe("");
  await expect(page.locator(".evo-invitation")).toContainText(roleLabel);
  await clickWhenHydrated(page.getByRole("button", { name: "Accept invitation" }));
  await page.waitForURL((url) => url.pathname === "/", { timeout: 60_000 });
  await expectActive(page, organisation.name);
  await expect(page.getByText(`You're working in ${organisation.name}.`)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Switches through the header's switcher to an organisation by name, or to Personal. */
export async function switchTo(page: Page, name: string): Promise<void> {
  await clickWhenHydrated(switcher(page));
  // Personal's row holds the person's own name and each organisation's row its name, so the text picks one row.
  await page.getByRole("menuitemradio").filter({ hasText: name }).click();
  await expectActive(page, name);
}

/** The claims of the access token the context's cookies fetch now. Read only for the o claim. */
export async function tokenClaims(page: Page): Promise<{ readonly token: string; readonly o?: { readonly id: string; readonly slg: string; readonly rol: string } }> {
  const token = await fetchAccessToken(page);
  const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { o?: { id: string; slg: string; rol: string } };
  return payload.o === undefined ? { token } : { token, o: payload.o };
}

/** Opens the organisation on the admin page, from the Organisations section's list. */
export async function openOnAdminPage(page: Page, organisation: Organisation, memberCount: number): Promise<void> {
  await page.goto("/admin");
  await settle(page);
  await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 30_000 });
  await clickWhenHydrated(page.getByRole("button", { name: "Organisations", exact: true }));
  const row = page.getByRole("row", { name: `Open ${organisation.name}` });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText(organisation.slug);
  await expect(row.locator("td[data-evo-numeric]").first()).toHaveText(String(memberCount));
  await row.click();
  await expect(page.locator("section[data-evo-organization]")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-evo-org-members] > li")).toHaveCount(memberCount, { timeout: 30_000 });
}

/** The admin page's member row of a person, on an organisation's page there. */
export function adminMemberRow(page: Page, name: string) {
  return page.locator("[data-evo-org-members] > li").filter({ hasText: name });
}

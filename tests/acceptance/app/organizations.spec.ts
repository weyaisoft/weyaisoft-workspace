// Organisations in three browsers (TST-0134; REQ-0141, REQ-0142, REQ-0143, REQ-0148, REQ-0152; ARC-0083, ARC-0090):
// two people, each signed in in their own browser context, take the example app's whole trip. The first, who is also an
// app admin (the stack's copy lists their id, as an operator would), creates an organisation from the switcher and
// invites the second by a link copied from the organisation page. The second opens the link, accepts and is a member
// who does not see the settings. The first makes them admin, and after a refresh the second sees the settings. Each
// switches between their personal account and the organisation, and the page follows. The first removes the second,
// whose access goes. After each step the admin page's Organisations section shows it, and the settings query, run on
// the deployment as each person, answers as the page does: Protect only hides, and convex/settings.ts is what refuses.

import type { Page } from "@playwright/test";

import { type Stack } from "./stack.js";
import { clickWhenHydrated, expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import {
  type Organisation,
  acceptInvitation,
  adminMemberRow,
  createInvitationLink,
  createOrganisation,
  expectActive,
  openOnAdminPage,
  openOrganisationPage,
  switchTo,
  switcher,
  tokenClaims,
} from "./organizations-fixtures.js";

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

const SETTINGS_HIDDEN = (name: string): string => `Only members who can manage ${name} see its settings.`;

/** The signed-in user's own id, as UserProfile shows it under the name. */
async function ownId(page: Page): Promise<string> {
  await page.goto("/profile");
  const line = page.locator(".evo-profile-id");
  await expect(line).toBeVisible();
  await settle(page);
  return (await line.locator("span").nth(1).textContent()) ?? "";
}

/** The settings query as this context's person, run on the deployment: the note, or the refusal's text. */
async function settingsAs(page: Page, stack: Stack, organizationId: string): Promise<string> {
  const { token } = await tokenClaims(page);
  try {
    const value = (await stack.query(token, "settings:get", { organizationId })) as { note: string };
    return `note: ${value.note}`;
  } catch (error) {
    return /forbidden/.test(String(error)) ? "forbidden" : `failed: ${String(error)}`;
  }
}

/** The settings page as a member without the permission sees it: no form, and who can see it. */
async function expectSettingsHidden(page: Page, organisation: Organisation): Promise<void> {
  await page.goto("/settings");
  await expect(page.getByText(SETTINGS_HIDDEN(organisation.name))).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Note for managers")).toHaveCount(0);
  await settle(page);
}

/** The settings page as a manager sees it: the form, holding the saved note. */
async function expectSettingsShown(page: Page, organisation: Organisation, note: string): Promise<void> {
  await page.goto("/settings");
  await expect(page.getByText(`The settings of ${organisation.name}.`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Note for managers")).toHaveValue(note, { timeout: 30_000 });
  await expect(page.getByText(SETTINGS_HIDDEN(organisation.name))).toHaveCount(0);
  await settle(page);
}

test("create an organisation, invite by link, change a role, switch and remove, each step on the admin page", async ({ page, newContext, stack, guards }) => {
  test.setTimeout(900_000);
  const owner = fakeUser(9201);
  const invitee = fakeUser(9202);
  const organisation: Organisation = { name: "Saltmarsh Press", slug: `saltmarsh-press-${test.info().project.name.replace("acceptance-", "")}` };
  const note = "Proofs go out on Fridays.";
  const others: Page[] = [];
  // Listing the admins rewrites the copy's config, and the development server then reloads every open page: each page is
  // parked on about:blank first, so no reload cuts a load short (as the admin case does).
  const park = async (): Promise<void> => {
    for (const each of others) await each.goto("about:blank");
    await settle(page);
    await page.goto("about:blank");
  };

  await signIn(page, stack, owner, "/profile");
  const ownerId = await ownId(page);
  try {
    await park();
    await stack.listAdmins([ownerId]);

    const inviteeContext = await newContext();
    // Once removed, the second person's page asks for an organisation that is no longer theirs: the 404 it gets is the
    // product's answer to a non-member.
    guards.at(-1)?.allowed.push(/status of 404\b/);
    const second = await inviteeContext.newPage();
    others.push(second);
    await signIn(second, stack, invitee, "/");
    await expect(second.getByText("You're working in your personal account.")).toBeVisible({ timeout: 30_000 });

    // 1. The first person creates the organisation. It becomes active: in the switcher, on the home page, in the token.
    await createOrganisation(page, organisation);
    await expect(page.getByRole("status").filter({ hasText: `${organisation.name} created. You're its Admin.` })).toBeVisible({ timeout: 30_000 });
    await expectActive(page, organisation.name);
    await expect(page.getByText(`You're working in ${organisation.name}.`)).toBeVisible({ timeout: 30_000 });
    await settle(page);
    const claims = await tokenClaims(page);
    expect(claims.o?.slg).toBe(organisation.slug);
    expect(claims.o?.rol).toBe("admin");
    const organizationId = claims.o?.id ?? "";
    // In the backend: the admin page lists it with one member, the creator, as Admin, and the settings answer the creator.
    await openOnAdminPage(page, organisation, 1);
    await expect(adminMemberRow(page, owner.name).getByRole("button", { name: `Role of ${owner.name}: Admin` })).toBeVisible();
    expect(await settingsAs(page, stack, organizationId)).toBe("note: ");

    // The creator keeps a note in the settings.
    await page.goto("/settings");
    await settle(page);
    const field = page.getByLabel("Note for managers");
    await expect(field).toBeVisible({ timeout: 30_000 });
    await clickWhenHydrated(field);
    await field.fill(note);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible({ timeout: 30_000 });
    await settle(page);

    // 2. The first person invites the second as a member, by a link copied from the screen.
    const link = await createInvitationLink(page, organisation, "Member");
    await expect(page.getByRole("list", { name: "Invitations" }).getByRole("listitem")).toHaveCount(1);
    await settle(page);

    // 3. The second opens the link, accepts and is a member, who does not see the settings, and the server agrees.
    await acceptInvitation(second, link, organisation, "Member");
    await expectSettingsHidden(second, organisation);
    expect(await settingsAs(second, stack, organizationId)).toBe("forbidden");
    await openOnAdminPage(page, organisation, 2);
    await expect(adminMemberRow(page, invitee.name).getByRole("button", { name: `Role of ${invitee.name}: Member` })).toBeVisible();

    // 4. The first makes them admin; after a refresh the second sees the settings, and the server answers them.
    await openOrganisationPage(page, organisation, "Members");
    await clickWhenHydrated(page.getByRole("button", { name: `Role of ${invitee.name}: Member` }));
    await page.getByRole("menu", { name: "Role" }).getByRole("menuitemradio", { name: "Admin" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${invitee.name}'s role is now Admin.` })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await expectSettingsShown(second, organisation, note);
    expect(await settingsAs(second, stack, organizationId)).toBe(`note: ${note}`);
    await openOnAdminPage(page, organisation, 2);
    await expect(adminMemberRow(page, invitee.name).getByRole("button", { name: `Role of ${invitee.name}: Admin` })).toBeVisible();

    // 5. Each switches to their personal account and back, and the pages follow.
    for (const [who, person] of [
      [page, owner],
      [second, invitee],
    ] as const) {
      await who.goto("/");
      await settle(who);
      await switchTo(who, "Personal");
      await expect(who.getByText("You're working in your personal account.")).toBeVisible({ timeout: 30_000 });
      expect((await tokenClaims(who)).o).toBeUndefined();
      await who.goto("/settings");
      await expect(who.getByText("Choose an organisation in the header to see its settings.")).toBeVisible({ timeout: 30_000 });
      await settle(who);
      await switchTo(who, organisation.name);
      await expectSettingsShown(who, organisation, note);
      expect((await tokenClaims(who)).o?.id, person.name).toBe(organizationId);
    }

    // 6. The first removes the second, whose access goes: no settings, nothing to switch to, and the server refuses.
    await openOrganisationPage(page, organisation, "Members");
    await clickWhenHydrated(page.getByRole("button", { name: `Remove ${invitee.name}` }));
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByRole("heading", { name: `Remove ${invitee.name}?` })).toBeVisible();
    await confirm.getByRole("button", { name: "Remove member" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${invitee.name} removed.` })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("list", { name: "Members" }).getByRole("listitem")).toHaveCount(1);
    await settle(page);
    expect(await settingsAs(second, stack, organizationId)).toBe("forbidden");
    await second.goto("/settings");
    await expect(second.getByText("Choose an organisation in the header to see its settings.")).toBeVisible({ timeout: 30_000 });
    await expect(second.getByLabel("Note for managers")).toHaveCount(0);
    await settle(second);
    await clickWhenHydrated(switcher(second));
    await expect(second.getByRole("menuitemradio")).toHaveCount(1);
    await expect(second.getByRole("menu")).toContainText("No organisations yet");
    await second.keyboard.press("Escape");
    await openOnAdminPage(page, organisation, 1);
    await expect(adminMemberRow(page, invitee.name)).toHaveCount(0);
  } finally {
    await park();
    await stack.listAdmins([]);
  }
});

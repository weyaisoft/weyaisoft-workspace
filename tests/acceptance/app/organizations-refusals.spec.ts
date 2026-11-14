// The refusals a person meets on the organisation trip in normal use (TST-0134, REQ-0143), in three browsers: creating
// an organisation with a slug someone else already took, and opening an invitation link that was already used. Each
// person is signed in in their own browser context.

import { expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import { type Organisation, acceptInvitation, createInvitationLink, createOrganisation, expectActive } from "./organizations-fixtures.js";

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

test("a slug someone else already took is refused under the slug, and another slug is accepted", async ({ page, newContext, stack, guards }) => {
  test.setTimeout(300_000);
  const first: Organisation = { name: "Harbour Lights", slug: "harbour-lights" };
  await signIn(page, stack, fakeUser(9301), "/");
  await createOrganisation(page, first);
  await expectActive(page, first.name);
  await settle(page);

  const otherContext = await newContext();
  // The refused creation answers 400, which the browser writes as a console error: expected here.
  guards.at(-1)?.allowed.push(/status of 400\b/);
  const other = await otherContext.newPage();
  await signIn(other, stack, fakeUser(9302), "/");
  await createOrganisation(other, { name: "Harbour Lights", slug: first.slug });
  const dialog = other.getByRole("dialog", { name: "Create organisation" });
  await expect(dialog).toContainText(`${first.slug} is already taken. Try another slug.`, { timeout: 30_000 });
  // Nothing was created: the second person is still in their personal account.
  await expectActive(other, "Personal");

  await dialog.getByLabel("Slug").fill("harbour-lights-north");
  await dialog.getByRole("button", { name: "Create organisation" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Harbour Lights created. You're its Admin." })).toBeVisible({ timeout: 30_000 });
  await expectActive(other, "Harbour Lights");
});

test("an invitation link works once: the next person to open it is told it doesn't work", async ({ page, newContext, stack, guards }) => {
  test.setTimeout(300_000);
  const organisation: Organisation = { name: "Fenland Choir", slug: "fenland-choir" };
  await signIn(page, stack, fakeUser(9311), "/");
  await createOrganisation(page, organisation);
  await expectActive(page, organisation.name);
  await settle(page);
  const link = await createInvitationLink(page, organisation, "Member");

  const joinerContext = await newContext();
  const joiner = await joinerContext.newPage();
  await signIn(joiner, stack, fakeUser(9312), "/");
  await acceptInvitation(joiner, link, organisation, "Member");

  // The used link's preview answers the generic 404, which the browser writes as a console error: expected here.
  const lateContext = await newContext();
  guards.at(-1)?.allowed.push(/status of 404\b/);
  const late = await lateContext.newPage();
  await signIn(late, stack, fakeUser(9313), "/");
  await late.goto(link);
  await expect(late.getByRole("heading", { name: "This invitation link doesn't work" })).toBeVisible({ timeout: 30_000 });
  await expect(late.getByText("Ask the person who sent it for a new link.")).toBeVisible();
  expect(new URL(late.url()).search).toBe("");
  await expect(late.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);
  await settle(late);
  await late.goto("/");
  await expect(late.getByText("You're working in your personal account.")).toBeVisible({ timeout: 30_000 });
  await expectActive(late, "Personal");
});

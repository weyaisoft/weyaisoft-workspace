// TST-0193, the admin page's two-step block (REQ-0190; review 16 sections 8 and 14 point 20): while two-step sign-in is
// on, a user's page shows whether they have it, with the authenticator, when it was turned on and the backup codes
// left, and Remove behind a confirmation through POST /admin/user/second-factor/remove. An admin with an authenticator
// confirms identity with its code or a backup code inside that dialog, and the removal is sent again. No block while
// two-step sign-in is off, and no Remove on another admin.

import { describe, expect, it } from "vitest";

import { act } from "react";
import { $$, ADA, ADMIN_CONFIG, ADA_ENTRY, KJ, KJ_ENTRY, ME, ME_ENTRY, NOW, SID_1, adaDetail, adminContext, button, detail, installAdmin, mountPanel, ok, refused, routes, sessions, usersPage } from "./fixtures.js";
import { click, settle } from "../components/setup.js";

installAdmin();

const ON = { ...ADMIN_CONFIG, secondFactor: { enabled: true, required: false } };
const FACTOR = { authenticator: true, backupCodesRemaining: 7, enabledAt: NOW - 86_400_000 * 30 };
const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");

function withFactor(reply: ReturnType<typeof adaDetail>, secondFactor: unknown): ReturnType<typeof adaDetail> {
  return { ...(reply as { status: number; body: Record<string, unknown> }), body: { ...(reply as { body: Record<string, unknown> }).body, secondFactor } };
}

/** The signed-in admin's GET /me, with an authenticator when asked. */
function me(authenticator: boolean) {
  return ok({
    user: { id: ME, displayName: "Grace Hopper", avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 300 },
    accounts: [{ provider: "github", login: "ghopper", providerUserId: "github-ghopper", linkedAt: NOW - 86_400_000 * 300 }],
    session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
    secondFactor: authenticator ? FACTOR : { authenticator: false, backupCodesRemaining: 0 },
  });
}

async function openUser(reply: ReturnType<typeof adaDetail>, config = ON, entry = ADA_ENTRY, mine = false): Promise<HTMLElement> {
  routes.current.on("GET", "/me", me(mine));
  routes.current.on("GET", "/admin/users", usersPage([entry]));
  const tab = await mountPanel({}, adminContext({ publicConfig: config }).value);
  routes.current.on("GET", "/admin/user", reply);
  routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
  await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
  return tab.container;
}

const card = (root: HTMLElement): HTMLElement | undefined => $$(root, ".evo-admin-card").find((element) => text(element.querySelector("h3")) === "Two-step sign-in");

async function type(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("type: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

describe("the two-step block", () => {
  it("shows the authenticator, when it was turned on and the codes left, with Remove", async () => {
    const root = await openUser(withFactor(adaDetail(), FACTOR));
    const block = card(root) as HTMLElement;
    expect(text(block.querySelector(".evo-admin-badge"))).toBe("On");
    expect(text(block)).toContain("Authenticator app");
    expect(text(block)).toContain("7 backup codes left");
    expect(text(block)).toMatch(/On since /);
    expect(button(block, "Remove").getAttribute("aria-label")).toBe("Remove Ada Lovelace's two-step sign-in");
  });

  it("is not there while two-step sign-in is off", async () => {
    const root = await openUser(adaDetail(), ADMIN_CONFIG);
    expect(card(root)).toBeUndefined();
  });

  it("says Off with no Remove for a user who has none", async () => {
    const root = await openUser(withFactor(adaDetail(), { authenticator: false, backupCodesRemaining: 0 }));
    const block = card(root) as HTMLElement;
    expect(text(block.querySelector(".evo-admin-badge"))).toBe("Off");
    expect(block.querySelector("button")).toBeNull();
  });

  it("offers no Remove on another admin", async () => {
    const root = await openUser(withFactor(detail(KJ, "Katherine Johnson", [{ provider: "github", login: "kj", linkedAt: NOW }], { isAdmin: true }), FACTOR), ON, KJ_ENTRY);
    expect((card(root) as HTMLElement).querySelector("button")).toBeNull();
  });

  it("removes it after the confirmation, with the toast and the removed line", async () => {
    const root = await openUser(withFactor(adaDetail(), FACTOR));
    await click(button(card(root) as HTMLElement, "Remove"));
    const box = dialog() as HTMLElement;
    expect(text(box.querySelector("h2"))).toBe("Remove Ada Lovelace's two-step sign-in?");
    expect(text(box)).toContain("They'll be signed out everywhere.");
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", "/admin/user/second-factor/remove", ok({ done: true }));
    routes.current.on("GET", "/admin/user", withFactor(adaDetail(), { authenticator: false, backupCodesRemaining: 0 }));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click(button(box, "Remove two-step sign-in"));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/user/second-factor/remove", { userId: ADA }]]);
    expect(dialog()).toBeNull();
    expect(text(root.querySelector(".evo-admin-toast"))).toBe("Two-step sign-in removed");
    expect(text(card(root))).toContain("Removed. Ada Lovelace was signed out everywhere.");
  });

  it("an admin with an authenticator confirms with its code inside the dialog, and the removal is sent again", async () => {
    const root = await openUser(withFactor(adaDetail(), FACTOR), ON, ADA_ENTRY, true);
    await click(button(card(root) as HTMLElement, "Remove"));
    routes.current.on("POST", "/admin/user/second-factor/remove", refused(403, "reverification_required"));
    await click(button(dialog() as HTMLElement, "Remove two-step sign-in"));
    const choices = $$(dialog() as HTMLElement, "[data-evo-choices] .evo-provider-button");
    expect(choices.map(text)).toEqual(["Use your authenticator app", "Use a backup code"]);
    await click(choices[0] as HTMLElement);
    await type((dialog() as HTMLElement).querySelector("input[autocomplete=one-time-code]"), "123456");
    routes.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: "a.b.c", expiresAt: NOW }));
    routes.current.on("POST", "/admin/user/second-factor/remove", ok({ done: true }));
    routes.current.on("GET", "/admin/user", withFactor(adaDetail(), { authenticator: false, backupCodesRemaining: 0 }));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click((dialog() as HTMLElement).querySelector(".evo-dialog-footer button[type=submit]"));
    expect(routes.current.posts().map((call) => call.path)).toEqual(["/admin/user/second-factor/remove", "/second-factor/reverify", "/admin/user/second-factor/remove"]);
    expect(routes.current.posts()[1]?.body).toEqual({ method: "authenticator", code: "123456" });
    expect(dialog()).toBeNull();
  });
  it("offers no Remove on the admin's own account", async () => {
    const root = await openUser(withFactor(detail(ME, "Grace Hopper", [{ provider: "github", login: "ghopper", linkedAt: NOW }], { isAdmin: true }), FACTOR), ON, ME_ENTRY, true);
    expect((card(root) as HTMLElement).querySelector("button")).toBeNull();
  });

  it("says they'll get an email only for a user with an address while email is sent", async () => {
    const emailAccount = { provider: "email", login: "ada@example.test", linkedAt: NOW };
    const withEmail = withFactor(detail(ADA, "Ada Lovelace", [emailAccount]), FACTOR);
    const sending = await openUser(withEmail, { ...ON, emailDelivery: true });
    await click(button(card(sending) as HTMLElement, "Remove"));
    expect(text(dialog())).toContain("They'll get an email.");
  });

  it("says nothing of an email while none is sent", async () => {
    const emailAccount = { provider: "email", login: "ada@example.test", linkedAt: NOW };
    const root = await openUser(withFactor(detail(ADA, "Ada Lovelace", [emailAccount]), FACTOR), { ...ON, emailDelivery: false });
    await click(button(card(root) as HTMLElement, "Remove"));
    expect(text(dialog())).not.toContain("They'll get an email.");
  });
});

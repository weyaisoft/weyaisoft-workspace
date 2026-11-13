// TST-0127, the admin page's passkeys block (REQ-0133, ARC-0079): the user's passkeys from GET /admin/user while
// passkeys are on, with name, added, last used and Synced or This device only; removal behind a confirmation through
// POST /admin/user/passkeys/remove, asking no reverification; the refusal of the user's last way to sign in, which
// points to ban or delete; no block while passkeys are off; no remove control on another admin; the passkey events'
// labels; and "Use a passkey" in the ban confirmation when the signed-in admin has one.

import { describe, expect, it } from "vitest";

import { assign, click } from "../components/setup.js";
import { REVERIFY_OPTIONS, assertion, fake, removePasskeys, supportPasskeys } from "../components/webauthn.js";
import { $$, ADA, ADMIN_CONFIG, DONE, ME, NOW, SID_1, adaDetail, adminContext, button, detail, installAdmin, meReply, mountPanel, ok, refused, routes, sessions, usersPage, ADA_ENTRY, KJ } from "./fixtures.js";

installAdmin();

const ON = { ...ADMIN_CONFIG, passkeys: true };
const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");

const PASSKEYS = [
  { id: "pk_home", name: "MacBook at home", createdAt: NOW - 86_400_000 * 39, lastUsedAt: NOW - 3_600_000, synced: true },
  { id: "pk_work", name: "Work desktop", createdAt: NOW - 86_400_000 * 10, lastUsedAt: null, synced: false },
];

/** Ada's detail with passkeys, as GET /admin/user answers while they are on. */
function withPasskeys(reply: ReturnType<typeof adaDetail>, passkeys: readonly unknown[] = PASSKEYS): ReturnType<typeof adaDetail> {
  return { ...(reply as { status: number; body: Record<string, unknown> }), body: { ...((reply as { body: Record<string, unknown> }).body), passkeys } };
}

/** Opens a user's page from the list, with passkeys on unless told otherwise. */
async function openUser(reply: ReturnType<typeof adaDetail>, config = ON, myPasskeys: readonly unknown[] | null = null): Promise<HTMLElement> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage([ADA_ENTRY]));
  if (config.passkeys) routes.current.on("GET", "/passkeys", ok({ passkeys: myPasskeys ?? [] }));
  const tab = await mountPanel({}, adminContext({ publicConfig: config }).value);
  routes.current.on("GET", "/admin/user", reply);
  routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
  await click($$(tab.container, "tr.evo-admin-user-row")[0] as HTMLElement);
  return tab.container;
}

const card = (root: HTMLElement): HTMLElement | undefined =>
  $$(root, ".evo-admin-card").find((element) => text(element.querySelector("h3")) === "Passkeys");

describe("the passkeys block", () => {
  it("lists each passkey's name, kind, added and last used, with a remove control, between linked accounts and sessions", async () => {
    const root = await openUser(withPasskeys(adaDetail()));
    const block = card(root) as HTMLElement;
    const titles = $$(root, ".evo-admin-card h3").map(text);
    expect(titles.indexOf("Passkeys")).toBe(titles.indexOf("Linked accounts") + 1);
    expect(titles.indexOf("Sessions")).toBe(titles.indexOf("Passkeys") + 1);
    const rows = $$(block, "[data-evo-passkey]");
    expect(rows.map((row) => text(row.querySelector("b")))).toEqual(["MacBook at home", "Work desktop"]);
    expect(rows.map((row) => text(row.querySelector(".evo-admin-badge")))).toEqual([
      "Synced. Works on every device signed in to the same password manager.",
      "This device only. Works only on the device it was made on.",
    ]);
    expect(text(rows[0])).toMatch(/Added .*Last used /);
    expect(text(rows[1])).toContain("Never used");
    expect(rows.map((row) => row.querySelector("button")?.getAttribute("aria-label"))).toEqual(["Remove MacBook at home", "Remove Work desktop"]);
    expect(text(block.querySelector("[data-evo-note]"))).toBe("Only Ada Lovelace can add or rename passkeys.");
  });

  it("removes one after its confirmation, with no reverification, and shows the toast and the list again", async () => {
    const root = await openUser(withPasskeys(adaDetail()));
    await click($$(card(root) as HTMLElement, "[data-evo-passkey] button")[1] as HTMLElement);
    const box = dialog() as HTMLElement;
    expect(text(box.querySelector("h2"))).toBe("Remove Ada Lovelace's passkey?");
    expect(text(box.querySelector(".evo-dialog-body > p"))).toBe("This passkey will stop working for sign-in. Ada Lovelace's other passkey and linked accounts still work.");
    expect(routes.current.posts()).toEqual([]);
    routes.current.on("POST", "/admin/user/passkeys/remove", DONE);
    routes.current.on("GET", "/admin/user", withPasskeys(adaDetail(), [PASSKEYS[0]]));
    routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
    await click(button(box, "Remove passkey"));
    expect(routes.current.posts().map((call) => [call.path, call.body])).toEqual([["/admin/user/passkeys/remove", { userId: ADA, passkeyId: "pk_work" }]]);
    expect(dialog()).toBeNull();
    expect(text(root.querySelector(".evo-admin-toast"))).toBe("Passkey removed");
    expect($$(card(root) as HTMLElement, "[data-evo-passkey]")).toHaveLength(1);
  });

  it("the user's last way to sign in is refused, and the dialog points to ban or delete", async () => {
    const lone = detail(ADA, "Ada Lovelace", []);
    const root = await openUser(withPasskeys(lone, [PASSKEYS[0]]));
    await click($$(card(root) as HTMLElement, "[data-evo-passkey] button")[0] as HTMLElement);
    routes.current.on("POST", "/admin/user/passkeys/remove", refused(400, "invalid_request"));
    await click(button(dialog() as HTMLElement, "Remove passkey"));
    expect(text(dialog()?.querySelector('[role="alert"]'))).toBe(
      "This is Ada Lovelace's only way to sign in, so it can't be removed. To stop them signing in, ban them instead, or delete the user.",
    );
  });

  it("while passkeys are off there is no block", async () => {
    const root = await openUser(adaDetail(), ADMIN_CONFIG);
    expect(card(root)).toBeUndefined();
  });

  it("another admin's passkeys are listed with no remove control", async () => {
    const root = await openUser(withPasskeys(detail(KJ, "Katherine Johnson", [{ provider: "github", login: "kj", linkedAt: NOW }], { isAdmin: true })));
    expect($$(card(root) as HTMLElement, "[data-evo-passkey]")).toHaveLength(2);
    expect((card(root) as HTMLElement).querySelector("button")).toBeNull();
  });

  it("names the passkey events", async () => {
    const root = await openUser(withPasskeys(adaDetail()));
    routes.current.on("GET", "/admin/events", ok({ events: [{ type: "passkey_removed", at: NOW, userId: ADA, actorUserId: ME }, { type: "passkey_added", at: NOW - 1000, userId: ADA }], users: { [ME]: { displayName: "Grace Hopper" } }, nextCursor: null }));
    await click(button(root, "Events"));
    expect($$(root, ".evo-admin-event-row b").map(text)).toEqual(["Passkey removed", "Passkey added"]);
  });
});

describe("ban, unban and delete with the admin's own passkey", () => {
  it("a ban answered reverification_required offers the passkey beside the provider; confirming with it sends the ban again", async () => {
    supportPasskeys();
    const root = await openUser(withPasskeys(adaDetail()), ON, [PASSKEYS[0]]);
    await click(button(root, "Ban"));
    routes.current.on("POST", "/admin/user/ban", refused(403, "reverification_required"), DONE);
    await click(button(dialog() as HTMLElement, "Ban user"));
    expect($$(dialog() as HTMLElement, "[data-evo-choices] .evo-provider-button").map(text)).toEqual(["Use a passkey", "Continue with GitHub"]);
    routes.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    routes.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
    routes.current.on("GET", "/admin/user", withPasskeys(adaDetail({ bannedAt: NOW })));
    routes.current.on("GET", "/admin/user/sessions", sessions([]));
    fake.gets.push(assertion());
    await click(button(dialog() as HTMLElement, "Use a passkey"));
    expect(routes.current.posts().map((call) => call.path)).toEqual(["/admin/user/ban", "/passkeys/reverify/options", "/passkeys/reverify/verify", "/admin/user/ban"]);
    expect(dialog()).toBeNull();
  });

  it("without a passkey the ban keeps the provider-only path", async () => {
    removePasskeys();
    const root = await openUser(withPasskeys(adaDetail()), ON, [PASSKEYS[0]]);
    await click(button(root, "Ban"));
    routes.current.on("POST", "/admin/user/ban", refused(403, "reverification_required"));
    await click(button(dialog() as HTMLElement, "Ban user"));
    expect(dialog()?.querySelector("[data-evo-choices]")).toBeNull();
    expect(String(assign.mock.calls[0]?.[0])).toMatch(/^\/api\/auth\/github\/start\?intent=reverify&/);
  });
});

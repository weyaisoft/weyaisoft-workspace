// TST-0167, the admin page's email account (REQ-0171; review 15 section 5): the account shows as "Email" with its
// address once, and whether a password is set, not set or turned off, never a hash; the list shows the address as an
// email-only user's login, and "No login" only for a user with no account.

import { describe, expect, it } from "vitest";

import { click } from "../components/setup.js";
import { $$, ADA, NOW, SID_1, adminContext, detail, entry, installAdmin, meReply, mountPanel, routes, sessions, usersPage, type DetailAccount, type ListEntry } from "./fixtures.js";

installAdmin();

const ADDRESS = "ada@example.test";
const text = (element: Element | null | undefined): string => element?.textContent ?? "";

const emailAccount = (over: Partial<DetailAccount> = {}): DetailAccount => ({
  provider: "email",
  login: ADDRESS,
  linkedAt: NOW - 86_400_000 * 20,
  email: ADDRESS,
  emailVerified: true,
  passwordSet: true,
  passwordDisabled: false,
  ...over,
});

const EMAIL_ONLY = entry(ADA, "Ada Lovelace", { login: ADDRESS, providers: ["email"], email: ADDRESS });

async function openList(users: readonly ListEntry[]): Promise<HTMLElement> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage(users));
  const tab = await mountPanel({}, adminContext().value);
  return tab.container;
}

/** Opens the email-only user's page and returns their email account's row. */
async function emailRow(account: DetailAccount): Promise<HTMLElement> {
  const root = await openList([EMAIL_ONLY]);
  routes.current.on("GET", "/admin/user", detail(ADA, "Ada Lovelace", [account]));
  routes.current.on("GET", "/admin/user/sessions", sessions([SID_1]));
  await click($$(root, "tr.evo-admin-user-row")[0] as HTMLElement);
  const row = root.querySelector<HTMLElement>("[data-evo-accounts] li");
  if (row === null) throw new Error("no account row");
  return row;
}

describe("the admin page's email account", () => {
  it("is labelled Email, shows the address once, and says the password is set", async () => {
    const row = await emailRow(emailAccount());
    expect(text(row.querySelector("[data-evo-account-top] b"))).toBe("Email");
    expect(text(row).split(ADDRESS)).toHaveLength(2);
    expect(text(row.querySelector("[data-evo-password-state]"))).toBe("Password set");
    expect(row.querySelector("[data-evo-password-state]")?.getAttribute("data-evo-password-state")).toBe("set");
  });

  it("says when there is no password", async () => {
    const row = await emailRow(emailAccount({ passwordSet: false }));
    expect(text(row.querySelector("[data-evo-password-state]"))).toBe("No password");
  });

  it("says when the password is turned off, and that the person resets it by email", async () => {
    const row = await emailRow(emailAccount({ passwordDisabled: true }));
    expect(row.querySelector("[data-evo-password-state]")?.getAttribute("data-evo-password-state")).toBe("off");
    expect(text(row.querySelector("[data-evo-password-state]"))).toBe("Password turned off");
    expect(text(row.querySelector("[data-evo-account-note]"))).toBe("Turned off after 100 failed sign-ins in a row. No admin control turns it back on: Ada resets it by email.");
  });

  it("shows nothing about passwords when the read carries no password state", async () => {
    const { passwordSet: _set, passwordDisabled: _disabled, ...older } = emailAccount();
    const row = await emailRow(older);
    expect(row.querySelector("[data-evo-password-state]")).toBeNull();
  });
});

describe("the admin list", () => {
  it("shows the address as an email-only user's login, and No login only for a user with no account", async () => {
    const { login: _login, ...noAccount } = entry("k5no4ac2co8un1t3x7z9q2w4e6r8t0y1", "Nobody Here", { providers: [] });
    const root = await openList([EMAIL_ONLY, noAccount]);
    const logins = $$(root, "tr.evo-admin-user-row").map((row) => text(row.querySelector(".evo-admin-person-login")));
    expect(logins[0]).toContain(ADDRESS);
    expect(logins[1]).toBe("No login");
  });
});

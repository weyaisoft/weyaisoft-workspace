// TST-0213, usernames in React, step 1 (review 18 section 7 and section 12 points 3 and 8): the sign-in card's field and
// password step with their refusals, and UserProfile's Username section, whose Change and Remove post first and open the
// confirm-identity dialog only on a 403 reverification_required. The strings come from the localization object; the
// localization test's states (usernameStates.tsx) show that no string is hard-coded and every one is shown.

import { act } from "react";
import { describe, expect, it } from "vitest";

import { defaultLocalization as en } from "../../src/localization/index.js";
import { EP_EMAIL, EP_PASSWORD } from "./emailPasswordStates.js";
import { ENGLISH_DATA, type StateData } from "./states.js";
import {
  UN_HELD,
  UN_NEW,
  UN_SHORT,
  continuedWith,
  resetFromUsername,
  typeInto,
  usernameCard,
  usernameEditor,
  usernameProfile,
  usernameRemoved,
  usernameRemoving,
  usernameSaved,
  usernameSection,
  usernameTried,
  withUsernames,
  queueUsernameProfile,
} from "./usernameStates.js";
import { withPassword } from "./emailPasswordStates.js";
import { type ApiReply, NOW, api, assign, click, installComponents, locate, ok, pendingReturn, refused } from "./setup.js";

installComponents();

const DATA: StateData = withUsernames(ENGLISH_DATA);
const OFF: StateData = withPassword(ENGLISH_DATA);
const ASKS = refused(403, "reverification_required");
const SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: NOW });
const DONE = ok({ done: true });
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });

const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const buttonByText = (root: ParentNode, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) => text(button).trim() === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};
const posts = (): { path: string; body: unknown }[] =>
  api.current.calls.filter((call) => call.method === "POST").map((call) => ({ path: call.path, body: JSON.parse(call.body ?? "null") }));
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const field = (root: ParentNode): HTMLInputElement => q(root, "[data-evo-email-form] input") as HTMLInputElement;
const alertText = (root: ParentNode): string => text(root.querySelector("[role=alert]"));

describe("SignIn's field while usernames are on", () => {
  it("is \"Email or username\", type text, autocomplete \"username webauthn\", no placeholder; while off it is as before", async () => {
    const on = await usernameCard(DATA);
    expect(text(q(on.container, `label[for="${field(on.container).id}"]`))).toBe(en.emailOrUsernameLabel);
    expect(field(on.container).type).toBe("text");
    expect(field(on.container).getAttribute("autocomplete")).toBe("username webauthn");
    // Review 18 section 14 point C8: an address-only example under "Email or username" would say a name won't work.
    expect(field(on.container).placeholder).toBe("");
    await on.unmount();
    const off = await usernameCard(OFF);
    expect(text(q(off.container, `label[for="${field(off.container).id}"]`))).toBe(en.emailLabel);
    expect(field(off.container).type).toBe("email");
    expect(field(off.container).getAttribute("autocomplete")).toBe("email webauthn");
    expect(field(off.container).placeholder).toBe(en.emailPlaceholder);
  });

  it("trims what was typed, lower-cases its capitals and goes to the password step with nothing sent", async () => {
    const tab = await continuedWith(DATA, `  ${UN_HELD.toUpperCase()}X  `.replace("X", "Ab"));
    expect(api.current.calls).toEqual([]);
    expect(text(q(tab.container, "[data-evo-who]"))).toBe(`${UN_HELD}ab`);
    const hidden = q(tab.container, "input[autocomplete=username]") as HTMLInputElement;
    expect([hidden.type, hidden.name, hidden.value]).toEqual(["text", "username", `${UN_HELD}ab`]);
    expect(text(tab.container)).not.toContain(en.emailMeCode);
    expect(text(tab.container)).not.toContain(en.emailMeLink);
  });

  it("refuses a name the rule refuses under the field, with the refusal string, and sends nothing", async () => {
    for (const typed of [UN_SHORT, "a..b", "12345", "adé", ""]) {
      const tab = await continuedWith(DATA, typed);
      expect(api.current.calls).toEqual([]);
      expect(tab.container.querySelector("input[autocomplete=current-password]")).toBeNull();
      expect(text(q(tab.container, "[data-evo-email-form] [data-evo-error]"))).toBe(en.usernameSignInRefused);
      expect(field(tab.container).getAttribute("aria-invalid")).toBe("true");
      await tab.unmount();
    }
  });

  it("gives a value with @ the address check and the address's password step", async () => {
    const bad = await continuedWith(DATA, "ada@");
    expect(text(q(bad.container, "[data-evo-email-form] [data-evo-error]"))).toBe(en.emailInvalid);
    await bad.unmount();
    const tab = await continuedWith(DATA, `  ${EP_EMAIL} `);
    expect(text(q(tab.container, "[data-evo-who]"))).toBe(EP_EMAIL);
    expect((q(tab.container, "input[autocomplete=username]") as HTMLInputElement).type).toBe("email");
    expect(buttonByText(tab.container, en.emailMeCode)).toBeTruthy();
    expect(api.current.calls).toEqual([]);
  });
});

describe("SignIn's password step reached with a username", () => {
  it("posts { username, password } to /username/sign-in and lands where a sign-in lands", async () => {
    await usernameTried(DATA, SIGNED_IN);
    expect(posts()).toEqual([{ path: "/username/sign-in", body: { username: UN_HELD, password: EP_PASSWORD } }]);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("shows the one refusal for a refused name, with the reset still beside the field", async () => {
    const tab = await usernameTried(DATA, reason("invalid_credentials"));
    expect(alertText(tab.container)).toBe(en.usernameSignInRefused);
    expect(text(q(tab.container, "[data-evo-label-row]"))).toContain(en.forgotPassword);
  });

  it("shows the same refusal for an address while usernames are on, and the existing one while they are off", async () => {
    const on = await continuedWith(DATA, EP_EMAIL);
    await typeInto(on.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
    api.current.on("POST", "/email/sign-in/password", reason("invalid_credentials"));
    await click(q(on.container, "[data-evo-password-form] button[type=submit]"));
    expect(alertText(on.container)).toBe(en.usernameSignInRefused);
    await on.unmount();
    const off = await continuedWith(OFF, EP_EMAIL);
    await typeInto(off.container.querySelector("input[autocomplete=current-password]"), EP_PASSWORD);
    api.current.on("POST", "/email/sign-in/password", reason("invalid_credentials"));
    await click(q(off.container, "[data-evo-password-form] button[type=submit]"));
    expect(alertText(off.container)).toContain(en.passwordRefusedReset);
    expect(alertText(off.container)).not.toBe(en.usernameSignInRefused);
  });

  it("names an email or a username in its back link while usernames are on, whatever was typed", async () => {
    const named = await continuedWith(DATA, UN_HELD);
    expect(buttonByText(named.container, en.usernameDifferentEntry)).toBeDefined();
    expect(text(named.container)).not.toContain(en.emailDifferentAddress);
    await named.unmount();
    const typed = await continuedWith(DATA, EP_EMAIL);
    expect(buttonByText(typed.container, en.usernameDifferentEntry)).toBeDefined();
    expect(text(typed.container)).not.toContain(en.emailDifferentAddress);
  });

  it("keeps \"Use a different address\" in its back link while usernames are off", async () => {
    const off = await continuedWith(OFF, EP_EMAIL);
    expect(buttonByText(off.container, en.emailDifferentAddress)).toBeDefined();
    expect(text(off.container)).not.toContain(en.usernameDifferentEntry);
  });

  it("shows the existing rate-limited line for a 429", async () => {
    const tab = await usernameTried(DATA, { status: 429, body: { error: "rate_limited" } });
    expect(alertText(tab.container)).toBe(en.passwordRateLimited);
  });

  it("goes on to the second step the server asks for", async () => {
    const pending = { step: "verify", methods: ["authenticator"], expiresAt: NOW + 300_000, account: UN_HELD };
    const tab = await usernameTried(DATA, ok({ secondFactor: pending }));
    expect(text(tab.container)).toContain(en.secondStepTitle);
    expect(assign).not.toHaveBeenCalled();
  });

  it("opens the reset with the field empty under its own line; from an address the address and the existing line stay", async () => {
    const named = await resetFromUsername(DATA);
    expect(text(q(named.container, "[data-evo-lede]"))).toBe(en.resetLedeUsername);
    expect((q(named.container, "[data-evo-password-form] input") as HTMLInputElement).value).toBe("");
    await named.unmount();
    const typed = await continuedWith(DATA, EP_EMAIL);
    await click(q(typed.container, "[data-evo-label-row] [data-evo-text-button]"));
    expect(text(q(typed.container, "[data-evo-lede]"))).toBe(en.resetLede);
    expect((q(typed.container, "[data-evo-password-form] input") as HTMLInputElement).value).toBe(EP_EMAIL);
  });
});

describe("UserProfile's Username section", () => {
  it("is not there while usernames are off", async () => {
    const tab = await usernameProfile(OFF);
    expect(text(tab.container)).not.toContain(en.usernameTitle);
  });

  it("with an address and no name: \"No username yet\" and \"Add a username\", which asks for nothing and saves", async () => {
    const tab = await usernameProfile(DATA);
    const section = usernameSection(tab.container);
    expect(text(q(section, "h3"))).toBe(en.usernameTitle);
    expect(text(section)).toContain(en.usernameEmptyTitle);
    expect(text(section)).toContain(en.usernameEmptyBody);
    await click(buttonByText(section, en.usernameAdd));
    expect(text(q(section, ".evo-passkey-edit label"))).toBe(en.usernameField);
    expect(text(section)).toContain(en.usernameHint);
    await typeInto(q(section, ".evo-passkey-edit input"), ` ${UN_NEW.toUpperCase()}Q `);
    api.current.on("POST", "/account/username", ok({ username: `${UN_NEW}q` }));
    queueUsernameProfile(DATA, { username: `${UN_NEW}q` }, true);
    await click(q(section, ".evo-passkey-edit button[type=submit]"));
    expect(posts()).toEqual([{ path: "/account/username", body: { username: `${UN_NEW}q` } }]);
    expect(dialog()).toBeNull();
    expect(text(usernameSection(tab.container))).toContain(`${UN_NEW}q`);
    expect(document.activeElement).toBe(buttonByText(usernameSection(tab.container), en.nameChange));
  });

  it("with a name: the name, Change and Remove; with no password set, the line under it", async () => {
    const set = await usernameProfile(DATA, { username: UN_HELD });
    const section = usernameSection(set.container);
    expect(text(q(section, ".evo-row-label"))).toBe(UN_HELD);
    expect(buttonByText(section, en.nameChange)).toBeTruthy();
    expect(buttonByText(section, en.emailRemove)).toBeTruthy();
    expect(text(section)).not.toContain(en.usernameNoPassword);
    await set.unmount();
    const none = await usernameProfile(DATA, { username: UN_HELD, email: "none" });
    expect(text(usernameSection(none.container))).toContain(en.usernameNoPassword);
  });

  it("with no email account: the line, plain as Password's, and a held name keeps Remove only", async () => {
    const empty = await usernameProfile(DATA, { email: false });
    expect(text(usernameSection(empty.container))).toContain(en.usernameNoEmail);
    expect(usernameSection(empty.container).querySelector("button")).toBeNull();
    // P2: a plain line like the Password section's, with no icon and no shaded box.
    expect(text(usernameSection(empty.container).querySelector("[data-evo-quiet-row]"))).toBe(en.usernameNoEmail);
    expect(usernameSection(empty.container).querySelector("[data-evo-halo], svg")).toBeNull();
    await empty.unmount();
    const held = await usernameProfile(DATA, { username: UN_HELD, email: false });
    const section = usernameSection(held.container);
    expect(text(section)).toContain(UN_HELD);
    expect(text(section)).toContain(en.usernameNoEmail);
    expect([...section.querySelectorAll("button")].map((button) => text(button))).toEqual([en.emailRemove]);
  });

  it("refuses a name the rule refuses on the spot, sending nothing", async () => {
    const tab = await usernameSaved(DATA, UN_SHORT);
    expect(posts()).toEqual([]);
    expect(text(q(usernameSection(tab.container), "[data-evo-error]"))).toBe(en.usernameInvalid);
  });

  it.each([
    ["username_reserved", reason("username_reserved"), en.usernameReserved],
    ["username_taken", reason("username_taken"), en.usernameTaken],
    ["username_invalid", reason("username_invalid"), en.usernameInvalid],
    ["a 429", { status: 429, body: { error: "rate_limited" } } as ApiReply, en.orgRefusedRateLimited],
    ["a 503", refused(503, "unavailable"), en.usernameFailed],
  ])("shows the refusal for %s under the field", async (_name, reply, line) => {
    const tab = await usernameSaved(DATA, UN_NEW, reply);
    expect(text(q(usernameSection(tab.container), "[data-evo-error]"))).toBe(line);
    expect(dialog()).toBeNull();
  });

  it("Change posts first; a 403 opens the confirm-identity dialog, and once confirmed the request is sent again once", async () => {
    const tab = await usernameSaved(DATA, UN_NEW, ASKS, { username: UN_HELD });
    expect(posts().map((call) => call.path)).toEqual(["/account/username"]);
    expect(text(dialog()?.querySelector("h2"))).toBe(en.passkeyReverifyTitle);
    // Confirm with the password, then the retry.
    await click(document.querySelectorAll<HTMLElement>("dialog[open] [data-evo-choices] .evo-provider-button")[0] as HTMLElement);
    await typeInto(document.querySelector("dialog [data-evo-via] input[autocomplete=current-password]"), EP_PASSWORD);
    api.current.on("POST", "/email/reverify/password", DONE);
    api.current.on("POST", "/account/username", ok({ username: UN_NEW }));
    queueUsernameProfile(DATA, { username: UN_NEW }, true);
    await click(q(dialog() as HTMLElement, ".evo-dialog-footer button[type=submit]"));
    expect(posts().map((call) => call.path)).toEqual(["/account/username", "/email/reverify/password", "/account/username"]);
    expect(posts()[2]?.body).toEqual({ username: UN_NEW });
    expect(dialog()).toBeNull();
    expect(text(usernameSection(tab.container))).toContain(UN_NEW);
  });

  it("Change that the server takes at once (a recent confirmation) opens no dialog", async () => {
    queueUsernameProfile(DATA, { username: UN_NEW }, true);
    await usernameSaved(DATA, UN_NEW, ok({ username: UN_NEW }), { username: UN_HELD });
    expect(posts().map((call) => call.path)).toEqual(["/account/username"]);
    expect(dialog()).toBeNull();
  });

  it("Remove opens its dialog, posts { username: null } and, on 200, closes with no confirmation asked", async () => {
    const tab = await usernameRemoving(DATA);
    expect(text(dialog()?.querySelector("h2"))).toBe(en.usernameRemoveTitle);
    expect(text(dialog())).toContain(en.usernameRemoveBody);
    api.current.on("POST", "/account/username", ok({ username: null }));
    queueUsernameProfile(DATA, { username: null }, true);
    await click(q(dialog() as HTMLElement, ".evo-dialog-footer .evo-confirm-button"));
    expect(posts()).toEqual([{ path: "/account/username", body: { username: null } }]);
    expect(dialog()).toBeNull();
    expect(text(usernameSection(tab.container))).toContain(en.usernameEmptyTitle);
    expect(document.activeElement).toBe(buttonByText(usernameSection(tab.container), en.usernameAdd));
  });

  it("Remove answered 403 switches the dialog to the confirm choices, then sends the removal again", async () => {
    const tab = await usernameRemoved(DATA, ASKS);
    expect(text(dialog())).toContain(en.confirmIdentityNeeded);
    await click(document.querySelectorAll<HTMLElement>("dialog[open] [data-evo-choices] .evo-provider-button")[0] as HTMLElement);
    await typeInto(document.querySelector("dialog [data-evo-via] input[autocomplete=current-password]"), EP_PASSWORD);
    api.current.on("POST", "/email/reverify/password", DONE);
    api.current.on("POST", "/account/username", ok({ username: null }));
    queueUsernameProfile(DATA, { username: null }, true);
    await click(q(dialog() as HTMLElement, ".evo-dialog-footer button[type=submit]"));
    expect(posts().map((call) => call.path)).toEqual(["/account/username", "/email/reverify/password", "/account/username"]);
    expect(dialog()).toBeNull();
    expect(text(usernameSection(tab.container))).toContain(en.usernameEmptyTitle);
  });

  it("the remove dialog names the username with the attribute that keeps it on one line (review 18 section 15 P4)", async () => {
    await usernameRemoving(DATA);
    expect(text(q(dialog() as HTMLElement, "b[data-evo-username]"))).toBe(UN_HELD);
  });

  it("Cancel in the remove dialog returns the focus to Remove", async () => {
    const tab = await usernameRemoving(DATA);
    await click(buttonByText(dialog() as HTMLElement, en.cancel));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(buttonByText(usernameSection(tab.container), en.emailRemove));
    expect(posts()).toEqual([]);
  });

  it("back from the provider's confirmation, a change opens the editor and a removal its dialog, sending nothing", async () => {
    const provider = DATA.config.providers[0]?.label ?? "";
    locate(`/account?${pendingReturn("username-change")}`);
    const changing = await usernameProfile(DATA, { username: UN_HELD });
    expect(usernameSection(changing.container).querySelector(".evo-passkey-edit input")).not.toBeNull();
    expect(text(usernameSection(changing.container))).toContain(provider);
    expect(posts()).toEqual([]);
    await changing.unmount();
    locate(`/account?${pendingReturn("username-remove")}`);
    await usernameProfile(DATA, { username: UN_HELD });
    expect(text(dialog()?.querySelector("h2"))).toBe(en.usernameRemoveTitle);
    expect(text(dialog())).toContain(en.usernameRemoveReturned.replace("{provider}", provider));
    expect(posts()).toEqual([]);
  });

  it("Cancel in the editor returns the focus to the control that opened it", async () => {
    const tab = await usernameEditor(DATA, { username: UN_HELD });
    await act(async () => buttonByText(usernameSection(tab.container), en.cancel).click());
    expect(document.activeElement).toBe(buttonByText(usernameSection(tab.container), en.nameChange));
  });
});

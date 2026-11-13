// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, localization (REQ-0067): every string a user can see or hear comes from the localization object. Each key is
// overridden with a marker and the user's data contains no Latin letters, so any Latin letter left in the text or the
// accessible names, once the markers are removed, is a hard-coded string. Every key's marker must appear in some state.

import { describe, expect, it } from "vitest";

import { type LocalizationKey, defaultLocalization } from "../../src/localization/index.js";
import { ENGLISH_DATA, STATES, STATE_NAMES, type StateData } from "./states.js";
import { CONFIG, installComponents } from "./setup.js";

installComponents();

const KEYS = Object.keys(defaultLocalization) as LocalizationKey[];
const marker = (key: string): string => `⟦${key}⟧`;
const MARKED = Object.fromEntries(KEYS.map((key) => [key, marker(key)]));

const DATA: StateData = {
  name: "李 小龙",
  login: "логин-пользователя",
  rawAgent: "Клиент/7 (сборка 2210)",
  picture: "https://avatars.example.com/u/1",
  config: { ...CONFIG, providers: [{ id: "github", label: "Гитхаб" }, { id: "gitlab", label: "Гитлаб" }] },
  localization: MARKED,
  userId: "2026-1112-0042",
  passkeyNames: ["Рабочий ноутбук", "Личный телефон"],
  // Role keys and slugs in digits, so an option's value or a slug shown is not taken for a hard-coded string. The link is
  // the server's, shown as it is; it is removed before the check below.
  organizations: {
    roles: [
      { key: "1", label: "Администратор" },
      { key: "2", label: "Участник" },
      { key: "3", label: "Бухгалтерия" },
    ],
    names: ["Огни гавани", "Жилищная ассоциация северных рек"],
    slugs: ["2026-42", "2026-43"],
    members: ["Томаш Брандт", "Прия Раман", "Оуэн Ахтерберг"],
    rename: "Огни",
    inviteUrl: "https://пример.рф/приглашение",
  },
};
const INVITE_URL = DATA.organizations?.inviteUrl ?? "";

// value: the text a field shows, such as the name offered for a new passkey.
const ACCESSIBLE_ATTRIBUTES = ["aria-label", "aria-description", "aria-valuetext", "alt", "title", "placeholder", "value"];

/** The text and accessible-name attributes of everything rendered. */
function visible(root: HTMLElement): string[] {
  const out = [root.textContent ?? ""];
  for (const element of root.querySelectorAll("*")) {
    for (const name of ACCESSIBLE_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value !== null) out.push(value);
    }
  }
  return out;
}

const shown = new Set<string>();

describe("every visible string comes from the localization object", () => {
  it.each(STATE_NAMES)("%s: no Latin letter left once the markers are removed", async (name) => {
    const tab = await (STATES[name] as (typeof STATES)[string])(DATA);
    const texts = visible(tab.container);
    for (const key of KEYS) if (texts.some((text) => text.includes(marker(key)))) shown.add(key);
    const leftover = texts.map((text) => text.split(INVITE_URL).join("").replace(/⟦[A-Za-z]+⟧/g, "")).filter((text) => /[A-Za-z]/.test(text));
    expect(leftover).toEqual([]);
    await tab.unmount();
  });

  it("every localization key is shown in at least one state", () => {
    expect(KEYS.filter((key) => !shown.has(key))).toEqual([]);
  });

  it("with no localization the same states render English", async () => {
    const tab = await (STATES["UserProfile, loaded with three sessions, truncated"] as (typeof STATES)[string])(ENGLISH_DATA);
    expect(tab.container.textContent).toContain("Linked accounts");
    expect(tab.container.textContent).toContain("Showing your 100 most recent sessions");
    expect(tab.container.textContent).toContain("Sign out everywhere");
    await tab.unmount();
  });

  it("a partial override changes only its own keys", async () => {
    const tab = await (STATES["UserProfile, loaded with three sessions, truncated"] as (typeof STATES)[string])({ ...ENGLISH_DATA, localization: { sessionsTitle: "Sitzungen" } });
    expect(tab.container.textContent).toContain("Sitzungen");
    expect(tab.container.textContent).toContain("Linked accounts");
    await tab.unmount();
  });
});

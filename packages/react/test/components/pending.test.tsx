// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0028 ARC-0018 IMP-0071 TST-0108
// TST-0108, UserProfile's pending actions are bound to a click in this tab (REQ-0028, ARC-0018): delete, Connect and
// Disconnect, on a page of their own and inside UserButton's dialog. A first confirm answered 403 stores the user's id,
// the action and a nonce in this tab's sessionStorage and sends the browser to reverification with a marker that
// carries only the nonce. Back on the page, a marker that matches the stored entry opens that confirmation once, with
// its "You confirmed with ..." line, and nothing is sent until confirm is clicked; the entry and the marker are gone.
// Anything else is a plain visit: no entry, a wrong nonce, another user's entry, an expired entry, an entry that does
// not parse or has another shape, the old marker values, an action the profile does not offer now, and a tab whose
// storage refused the entry. The "Connected" line after a link names GET /me's most recently linked account, whatever
// the address names.

import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { UserButton, UserProfile } from "../../src/components/index.js";
import { PROFILE_PENDING_KEY } from "../../src/components/reverify.js";
import type { PublicConfig } from "../../src/provider/index.js";
import {
  Api,
  CONFIG,
  NONCE,
  NOW,
  api,
  assign,
  byText,
  click,
  currentPath,
  installComponents,
  locate,
  makeContext,
  meReply,
  mountWith,
  ok,
  pendingReturn,
  refused,
  sessionsReply,
  storedMarker,
  storedPending,
  THREE_SESSIONS,
  withConfig,
} from "./setup.js";

installComponents();

const TWO: PublicConfig = { ...CONFIG, providers: [...CONFIG.providers, { id: "gitlab", label: "GitLab" }] };
const AUTHORIZE = "https://gitlab.example/oauth/authorize?state=s";
const OTHER_NONCE = "Ab3xN0_aYb-7c8D9e1F2gH";
const startUrl = (redirect: string): string => `/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(redirect)}`;

const GITHUB = { provider: "github", login: "ada-lovelace", providerUserId: "gh-1", linkedAt: NOW - 86_400_000 * 300 };
const GITLAB = { provider: "gitlab", login: "ada-gl", providerUserId: "gl-9", linkedAt: NOW - 86_400_000 };

type Accounts = readonly (typeof GITHUB)[];

/** Queues GET /me with these accounts and GET /sessions, `times` times each. */
function load(accounts: Accounts, times = 1): void {
  for (let i = 0; i < times; i++) {
    api.current.on("GET", "/me", meReply(accounts));
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS));
  }
}

interface Case {
  readonly name: string;
  /** The action as the profile stores it. */
  readonly action: string;
  /** The value earlier versions put in the address for it. */
  readonly old: string;
  readonly accounts: Accounts;
  /** The button on the profile that opens this confirmation. */
  readonly opener: (root: ParentNode) => HTMLElement;
  readonly title: string;
  readonly banner: string;
  readonly post: string;
  /** Queues the answers after the confirm's 200, and checks what it did. */
  readonly done: () => { readonly reply: ReturnType<typeof ok>; readonly after: () => void };
}

const CASES: readonly Case[] = [
  {
    name: "delete",
    action: "delete",
    old: "delete",
    accounts: [GITHUB],
    opener: (root) => root.querySelector("button.evo-delete-button") as HTMLElement,
    title: "Delete your account?",
    banner: "You confirmed with GitHub. Confirm once more to delete your account.",
    post: "/account/delete",
    done: () => ({ reply: ok({ deleted: true }), after: () => expect(assign.mock.calls).toEqual([["/goodbye"]]) }),
  },
  {
    name: "Connect",
    action: "link.gitlab",
    old: "link.gitlab",
    accounts: [GITHUB],
    opener: (root) => byText(root, "button", "Connect"),
    title: "Connect an account on GitLab?",
    banner: "You confirmed with GitHub. Confirm once more to connect a GitLab account.",
    post: "/gitlab/link",
    done: () => ({ reply: ok({ url: AUTHORIZE }), after: () => expect(assign.mock.calls).toEqual([[AUTHORIZE]]) }),
  },
  {
    name: "Disconnect",
    action: "unlink.gitlab",
    old: "unlink.gitlab",
    accounts: [GITHUB, GITLAB],
    opener: (root) => root.querySelector('button[aria-label="Disconnect ada-gl on GitLab"]') as HTMLElement,
    title: "Disconnect ada-gl on GitLab?",
    banner: "You confirmed with GitHub. Confirm once more to disconnect ada-gl.",
    post: "/account/unlink",
    done: () => {
      api.current.on("GET", "/me", meReply([GITHUB]));
      // The unlink signs the other devices out, so the session list is loaded again.
      api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS.slice(0, 1)));
      return { reply: ok({ done: true }), after: () => expect(assign).not.toHaveBeenCalled() };
    },
  },
];

interface Place {
  readonly name: string;
  readonly path: string;
  /** The address with these markers, in the place's shape. */
  readonly at: (markers: string) => string;
  /** Mounts the component for this place, and for the menu opens the profile by hand when `open` is set. */
  readonly mount: (accounts: Accounts, open?: boolean, strict?: boolean) => Promise<{ readonly root: HTMLElement; readonly unmount: () => Promise<void> }>;
}

const PLACES: readonly Place[] = [
  {
    name: "on the profile page",
    path: "/account?tab=1",
    at: (markers) => `/account?tab=1&${markers}`,
    mount: async (accounts, _open, strict = false) => {
      load(accounts, strict ? 2 : 1);
      const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile), undefined, strict);
      return { root: tab.container, unmount: tab.unmount };
    },
  },
  {
    name: "in UserButton's menu",
    path: "/home?tab=1",
    at: (markers) => `/home?tab=1&${markers}&evo_profile=menu`,
    mount: async (accounts, open = false, strict = false) => {
      load(accounts, strict ? 2 : 1);
      const tab = await mountWith(withConfig(TWO).value, () => createElement(UserButton), undefined, strict);
      if (open) {
        await click(tab.container.querySelector("button.evo-trigger"));
        await click(byText(tab.container, '[role="menuitem"]', "Profile"));
      }
      return { root: tab.container, unmount: tab.unmount };
    },
  },
];

const titles = (): string[] => [...document.querySelectorAll("dialog h2")].map((title) => title.textContent ?? "");
const posts = (): string[] => api.current.calls.filter((call) => call.method === "POST").map((call) => call.path);
const confirmIn = (root: ParentNode): Promise<void> => click([...root.querySelectorAll("button.evo-confirm-button")].at(-1) ?? null);

/** No confirmation, no "You confirmed" line, nothing sent, no navigation, the marker gone and the entry gone. */
function expectPlain(place: Place, title: string): void {
  expect(titles()).not.toContain(title);
  expect(document.querySelector("button.evo-confirm-button")).toBeNull();
  expect(document.body.textContent).not.toContain("You confirmed");
  expect(posts()).toEqual([]);
  expect(assign).not.toHaveBeenCalled();
  expect(currentPath()).toBe(place.path);
  expect(storedPending()).toBeNull();
}

describe.each(PLACES)("$name", (place) => {
  describe.each(CASES)("$name", (entry) => {
    it("a first confirm answered 403 stores {me, action, nonce, expiresAt} in this tab and goes to reverification with a marker carrying only the nonce", async () => {
      locate(place.path);
      const { root } = await place.mount(entry.accounts, true);
      await click(entry.opener(root));
      expect(titles()).toContain(entry.title);
      expect(posts()).toEqual([]);
      api.current.on("POST", entry.post, refused(403, "reverification_required"));
      await confirmIn(root);
      expect(posts()).toEqual([entry.post]);
      const stored = storedPending();
      expect(Object.keys(stored ?? {}).sort()).toEqual(["action", "expiresAt", "me", "nonce"]);
      expect(stored).toMatchObject({ me: "user_a", action: entry.action, expiresAt: Date.now() + 600_000 });
      expect(stored?.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
      const back = `${place.path}&${storedMarker()}${place.name.startsWith("in") ? "&evo_profile=menu" : ""}`;
      expect(assign.mock.calls).toEqual([[startUrl(back)]]);
      // The address names neither the action nor the provider it is for.
      const sent = decodeURIComponent(assign.mock.calls[0]?.[0] as string);
      expect(sent).not.toMatch(/delete|link\.|gitlab/);
    });

    it("a return matching the stored entry opens the confirmation once with its banner, the entry and the marker are gone, and nothing is sent until confirm is clicked", async () => {
      locate(place.at(pendingReturn(entry.action)));
      const { root } = await place.mount(entry.accounts);
      expect(titles()).toContain(entry.title);
      expect(byText(document.body, "p", entry.banner)).toBeDefined();
      expect(storedPending()).toBeNull();
      expect(currentPath()).toBe(place.path);
      expect(posts()).toEqual([]);
      const { reply, after } = entry.done();
      api.current.on("POST", entry.post, reply);
      await confirmIn(root);
      expect(posts()).toEqual([entry.post]);
      after();
    });

    it("cancelling the reopened confirmation sends nothing, and it does not open again", async () => {
      locate(place.at(pendingReturn(entry.action)));
      const { root } = await place.mount(entry.accounts);
      await click(byText(root, "button", "Cancel"));
      expect(titles()).not.toContain(entry.title);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(titles()).not.toContain(entry.title);
      expect(posts()).toEqual([]);
    });

    it("a well-formed marker with no stored entry opens nothing and shows no banner", async () => {
      locate(place.at(`evo_reverified=profile-${NONCE}`));
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("a marker whose nonce differs from the stored entry's opens nothing, and the entry is gone", async () => {
      pendingReturn(entry.action, { nonce: OTHER_NONCE });
      locate(place.at(`evo_reverified=profile-${NONCE}`));
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("an entry another user stored opens nothing, and the entry is gone", async () => {
      locate(place.at(pendingReturn(entry.action, { me: "user_b" })));
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("an expired entry opens nothing, and the entry is gone", async () => {
      locate(place.at(pendingReturn(entry.action, { expiresAt: Date.now() - 1 })));
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("an entry that does not parse, or has a field the profile does not write, opens nothing", async () => {
      sessionStorage.setItem(PROFILE_PENDING_KEY, "{not json");
      locate(place.at(`evo_reverified=profile-${NONCE}`));
      const first = await place.mount(entry.accounts);
      expectPlain(place, entry.title);
      await first.unmount();
      sessionStorage.setItem(PROFILE_PENDING_KEY, JSON.stringify({ me: "user_a", action: entry.action, nonce: NONCE, expiresAt: Date.now() + 600_000, token: "x" }));
      locate(place.at(`evo_reverified=profile-${NONCE}`));
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("the old marker value opens nothing, even with a stored entry, and leaves the address", async () => {
      pendingReturn(entry.action);
      locate(place.at(`evo_reverified=${entry.old}`));
      await place.mount(entry.accounts);
      expect(titles()).not.toContain(entry.title);
      expect(document.body.textContent).not.toContain("You confirmed");
      expect(posts()).toEqual([]);
      expect(currentPath()).toBe(place.path);
    });

    it("when sessionStorage refuses the entry, reverification still starts, nothing is logged, and the return opens nothing", async () => {
      locate(place.path);
      const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("refused", "QuotaExceededError");
      });
      const first = await place.mount(entry.accounts, true);
      await click(entry.opener(first.root));
      api.current.on("POST", entry.post, refused(403, "reverification_required"));
      await confirmIn(first.root);
      expect(assign).toHaveBeenCalledTimes(1);
      const back = new URL(assign.mock.calls[0]?.[0] as string, "http://localhost").searchParams.get("redirect") as string;
      expect(back).toMatch(/[?&]evo_reverified=profile-[A-Za-z0-9_-]{22}(&|$)/);
      setItem.mockRestore();
      expect(storedPending()).toBeNull();
      await first.unmount();
      assign.mockClear();
      api.current = new Api();
      vi.stubGlobal("fetch", api.current.fetch);
      locate(back);
      await place.mount(entry.accounts);
      expectPlain(place, entry.title);
    });

    it("under StrictMode a matching return still opens the confirmation once, and the entry and marker are gone", async () => {
      locate(place.at(pendingReturn(entry.action)));
      await place.mount(entry.accounts, false, true);
      expect(titles().filter((title) => title === entry.title)).toHaveLength(1);
      expect(byText(document.body, "p", entry.banner)).toBeDefined();
      expect(storedPending()).toBeNull();
      expect(currentPath()).toBe(place.path);
      expect(posts()).toEqual([]);
    });
  });

  describe("an action the profile does not offer now opens nothing", () => {
    it.each([
      ["Connect for a provider the user already holds an account at", "link.gitlab", [GITHUB, GITLAB], "Connect an account on GitLab?"],
      ["Connect for a provider the public config does not list", "link.elsewhere", [GITHUB], "Connect an account on elsewhere?"],
      ["Disconnect of the last account", "unlink.github", [GITHUB], "Disconnect ada-lovelace on GitHub?"],
      ["Disconnect of an account the user does not hold", "unlink.gitlab", [GITHUB], "Disconnect  on GitLab?"],
      ["an action the profile never stores", "promote", [GITHUB], "Delete your account?"],
    ] as const)("%s", async (_name, action, accounts, title) => {
      locate(place.at(pendingReturn(action)));
      await place.mount(accounts);
      expectPlain(place, title);
    });
  });
});

describe("one reader for the stored entry", () => {
  it("with evo_profile=menu only the profile in UserButton's dialog reads the entry, once; a profile on the page reads nothing and opens nothing", async () => {
    locate(`/home?${pendingReturn("delete")}&evo_profile=menu`);
    load([GITHUB], 2);
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const tab = await mountWith(withConfig(TWO).value, () => createElement("div", null, createElement(UserButton), createElement("main", null, createElement(UserProfile))));
    expect(getItem.mock.calls.filter(([key]) => key === PROFILE_PENDING_KEY)).toHaveLength(1);
    const menu = tab.container.querySelector(".evo-user-button > dialog") as HTMLElement;
    expect(menu.querySelector('dialog[role="alertdialog"] h2')?.textContent).toBe("Delete your account?");
    expect((tab.container.querySelector("main") as HTMLElement).querySelector("dialog")).toBeNull();
    expect(currentPath()).toBe("/home");
  });

  it("without evo_profile only the profile on the page reads the entry; UserButton stays closed", async () => {
    locate(`/home?${pendingReturn("delete")}`);
    load([GITHUB]);
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const tab = await mountWith(withConfig(TWO).value, () => createElement("div", null, createElement(UserButton), createElement("main", null, createElement(UserProfile))));
    expect(getItem.mock.calls.filter(([key]) => key === PROFILE_PENDING_KEY)).toHaveLength(1);
    expect(tab.container.querySelector(".evo-user-button > dialog")).toBeNull();
    expect((tab.container.querySelector("main") as HTMLElement).querySelector('dialog[role="alertdialog"] h2')?.textContent).toBe("Delete your account?");
  });

  it("the admin panel's marker is not the profile's: the profile opens nothing and leaves it in the address", async () => {
    locate(`/account?evo_reverified=admin-${NONCE}`);
    pendingReturn("delete");
    load([GITHUB]);
    await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    expect(titles()).toEqual([]);
    expect(currentPath()).toBe(`/account?evo_reverified=admin-${NONCE}`);
  });

  it("a stored entry is read only by the first user this tab showed: after a switch of user, nothing opens", async () => {
    locate(`/account?${pendingReturn("delete", { me: "user_b" })}&evo_profile=menu`);
    load([GITHUB]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    load([GITHUB]);
    await tab.setContext(makeContext({ publicConfig: TWO, userId: "user_b", user: { id: "user_b", name: "Name of user_b", picture: null } }).value);
    expect(titles()).toEqual([]);
    expect(posts()).toEqual([]);
  });
});

describe("the Connected line names GET /me's most recently linked account", () => {
  const status = (root: ParentNode): string | null => root.querySelector('[role="status"]')?.textContent ?? null;

  it.each([
    ["evo_connect naming an older account", "evo_connect=github&evo_linked=1"],
    ["evo_linked alone", "evo_linked=1"],
    ["evo_connect naming a provider the user holds no account at", "evo_connect=elsewhere&evo_linked=1"],
  ])("%s: the line names the most recently linked account only, and the markers leave the address", async (_name, markers) => {
    locate(`/account?tab=1&${markers}`);
    load([GITHUB, GITLAB]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    expect(status(tab.container)).toContain("Connected ada-gl on GitLab");
    expect(status(tab.container)).not.toContain("ada-lovelace");
    expect(currentPath()).toBe("/account?tab=1");
  });

  it("the most recently linked account is chosen by linkedAt, not by its place in the list", async () => {
    locate("/account?evo_connect=gitlab&evo_linked=1");
    load([GITLAB, { ...GITHUB, linkedAt: NOW - 1_000 }]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    expect(status(tab.container)).toContain("Connected ada-lovelace on GitHub");
  });

  it("two accounts linked at the same moment: no line, since neither is known to be the one just linked", async () => {
    locate("/account?evo_connect=gitlab&evo_linked=1");
    load([GITHUB, { ...GITLAB, linkedAt: GITHUB.linkedAt }]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    expect(status(tab.container)).toBeNull();
    expect(currentPath()).toBe("/account");
  });

  it("evo_connect without evo_linked shows no line and leaves the address", async () => {
    locate("/account?evo_connect=gitlab");
    load([GITHUB, GITLAB]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserProfile));
    expect(status(tab.container)).toBeNull();
    expect(currentPath()).toBe("/account");
  });

  it("in UserButton's menu, a crafted evo_connect still shows only the most recently linked account", async () => {
    locate("/home?evo_connect=github&evo_profile=menu&evo_linked=1");
    load([GITHUB, GITLAB]);
    const tab = await mountWith(withConfig(TWO).value, () => createElement(UserButton));
    const dialog = tab.container.querySelector("dialog") as HTMLElement;
    expect(status(dialog)).toContain("Connected ada-gl on GitLab");
    expect(status(dialog)).not.toContain("ada-lovelace");
    expect(currentPath()).toBe("/home");
  });
});

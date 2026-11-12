// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, UserButton: each state, the picture rule, the menu-button pattern key by key, sign out and its failure,
// and the profile dialog: focus moved in, kept inside, Escape and focus returned to the button.

import { act } from "react";
import { describe, expect, it } from "vitest";

import { UserButton } from "../../src/components/index.js";
import { initials } from "../../src/components/avatar.js";
import { api, byText, click, focus, installComponents, loadedProfile, makeContext, modalDialogs, mount, press, settle } from "./setup.js";

installComponents();

const signedIn = (picture: string | null = null): ReturnType<typeof makeContext> =>
  makeContext({ user: { id: "user_a", name: "Ada Lovelace", picture } });

async function mountButton(picture: string | null = null): Promise<{ tab: Awaited<ReturnType<typeof mount>>; context: ReturnType<typeof makeContext> }> {
  const context = signedIn(picture);
  const tab = await mount(UserButton, context.value);
  return { tab, context };
}

const trigger = (root: ParentNode): HTMLButtonElement => root.querySelector<HTMLButtonElement>("button.evo-trigger") as HTMLButtonElement;
const items = (root: ParentNode): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const menu = (root: ParentNode): Element | null => root.querySelector('[role="menu"]');

describe("UserButton states", () => {
  it("renders nothing while the provider is loading", async () => {
    const tab = await mount(UserButton, makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(tab.container.innerHTML).toBe("");
  });

  it("renders nothing when signed out", async () => {
    const tab = await mount(UserButton, makeContext({ isSignedIn: false }).value);
    expect(tab.container.innerHTML).toBe("");
  });

  it("signed in: a closed menu button named for the user, showing initials, and no request", async () => {
    const { tab } = await mountButton();
    const button = trigger(tab.container);
    expect(button.getAttribute("aria-label")).toBe("Account menu for Ada Lovelace");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.querySelector(".evo-avatar-initials")?.textContent).toBe("AL");
    expect(menu(tab.container)).toBeNull();
    expect(api.current.calls).toEqual([]);
  });

  it("an https picture is shown without a referrer and with an empty alt", async () => {
    const { tab } = await mountButton("https://avatars.example.com/u/1");
    const image = tab.container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://avatars.example.com/u/1");
    expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(image?.getAttribute("alt")).toBe("");
    expect(tab.container.querySelector(".evo-avatar-initials")).toBeNull();
  });

  it.each(["http://avatars.example.com/u/1", "//avatars.example.com/u/1", "javascript:alert(1)", "data:image/png;base64,AAAA", " https://x.example/a", "HTTPS://x.example/a"])(
    "a picture that does not start with https:// is not rendered: %s",
    async (picture) => {
      const { tab } = await mountButton(picture);
      expect(tab.container.querySelector("img")).toBeNull();
      expect(tab.container.querySelector(".evo-avatar-initials")?.textContent).toBe("AL");
    },
  );

  it("a picture that fails to load falls back to initials", async () => {
    const { tab } = await mountButton("https://avatars.example.com/u/1");
    await act(async () => tab.container.querySelector("img")?.dispatchEvent(new Event("error")));
    expect(tab.container.querySelector("img")).toBeNull();
    expect(tab.container.querySelector(".evo-avatar-initials")?.textContent).toBe("AL");
  });

  it("initials: first and last word, one letter for one word, none for a blank name", () => {
    expect(initials("Ada King Lovelace")).toBe("AL");
    expect(initials("  grace  ")).toBe("G");
    expect(initials("   ")).toBe("");
    expect(initials("élodie Ünal")).toBe("ÉÜ");
  });

  it("a blank name shows a drawn figure instead of letters", async () => {
    const tab = await mount(UserButton, makeContext({ user: { id: "user_a", name: " ", picture: null } }).value);
    expect(tab.container.querySelector("svg.evo-avatar-initials")).not.toBeNull();
  });
});

describe("UserButton menu by keyboard", () => {
  it.each(["Enter", " ", "ArrowDown"])("%j on the button opens the menu on its first item", async (key) => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press(key);
    expect(trigger(tab.container).getAttribute("aria-expanded")).toBe("true");
    expect(trigger(tab.container).getAttribute("aria-controls")).toBe(menu(tab.container)?.id);
    expect(document.activeElement).toBe(items(tab.container)[0]);
    expect(items(tab.container).map((item) => item.textContent)).toEqual(["Profile", "Sign out"]);
  });

  it("ArrowUp on the button opens the menu on its last item", async () => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("ArrowUp");
    expect(document.activeElement).toBe(items(tab.container)[1]);
  });

  it("ArrowDown and ArrowUp move through the items and wrap at both ends", async () => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("ArrowDown");
    const [first, last] = items(tab.container);
    await press("ArrowDown");
    expect(document.activeElement).toBe(last);
    await press("ArrowDown");
    expect(document.activeElement).toBe(first);
    await press("ArrowUp");
    expect(document.activeElement).toBe(last);
    await press("ArrowUp");
    expect(document.activeElement).toBe(first);
  });

  it("Home and End jump to the first and last item", async () => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("Enter");
    await press("End");
    expect(document.activeElement).toBe(items(tab.container)[1]);
    await press("Home");
    expect(document.activeElement).toBe(items(tab.container)[0]);
  });

  it("Escape closes the menu and gives focus back to the button", async () => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("Enter");
    await press("Escape");
    expect(menu(tab.container)).toBeNull();
    expect(trigger(tab.container).getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger(tab.container));
  });

  it("Tab closes the menu", async () => {
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("Enter");
    await press("Tab");
    expect(menu(tab.container)).toBeNull();
  });

  it("a press outside closes the menu; a press inside does not", async () => {
    const { tab } = await mountButton();
    const outside = document.createElement("button");
    document.body.append(outside);
    await click(trigger(tab.container));
    expect(document.activeElement).toBe(items(tab.container)[0]);
    await act(async () => items(tab.container)[1]?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(menu(tab.container)).not.toBeNull();
    await act(async () => outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(menu(tab.container)).toBeNull();
    outside.remove();
  });

  it("a click on the open button closes the menu", async () => {
    const { tab } = await mountButton();
    await click(trigger(tab.container));
    await click(trigger(tab.container));
    expect(menu(tab.container)).toBeNull();
  });

  it("Enter on Sign out calls signOut once and gives focus back to the button", async () => {
    const { tab, context } = await mountButton();
    await focus(trigger(tab.container));
    await press("ArrowDown");
    await press("End");
    await press("Enter");
    expect(context.signOut).toHaveBeenCalledTimes(1);
    expect(menu(tab.container)).toBeNull();
    expect(document.activeElement).toBe(trigger(tab.container));
  });

  it("Space on Sign out calls signOut once", async () => {
    const { tab, context } = await mountButton();
    await focus(trigger(tab.container));
    await press("ArrowUp");
    await press(" ");
    expect(context.signOut).toHaveBeenCalledTimes(1);
  });

  it("a failed sign out shows a short message, which goes when the menu opens again", async () => {
    const { tab, context } = await mountButton();
    context.signOut.mockRejectedValueOnce(new Error("signOut: the server answered 503"));
    await focus(trigger(tab.container));
    await press("ArrowUp");
    await press("Enter");
    await settle();
    expect(tab.container.querySelector('[role="alert"]')?.textContent).toBe("Could not sign out. Try again.");
    await press("Enter");
    expect(tab.container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("UserButton profile dialog", () => {
  async function openProfileByKeys(): Promise<{ tab: Awaited<ReturnType<typeof mount>>; dialog: HTMLDialogElement }> {
    loadedProfile();
    const { tab } = await mountButton();
    await focus(trigger(tab.container));
    await press("Enter");
    await press("Enter");
    const dialog = tab.container.querySelector("dialog") as HTMLDialogElement;
    return { tab, dialog };
  }

  it("Enter on Profile opens UserProfile in a modal dialog with a title and a close control, focus inside", async () => {
    const { tab, dialog } = await openProfileByKeys();
    expect(menu(tab.container)).toBeNull();
    expect(modalDialogs).toEqual([dialog]);
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.querySelector("h2")?.textContent).toBe("Profile");
    expect(dialog.getAttribute("aria-labelledby")).toBe(dialog.querySelector("h2")?.id);
    expect(dialog.querySelector(".evo-dialog-close")?.getAttribute("aria-label")).toBe("Close");
    expect(dialog.querySelector(".evo-profile")).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("Tab and Shift+Tab stay inside the dialog and wrap", async () => {
    const { dialog } = await openProfileByKeys();
    const inside = [...dialog.querySelectorAll<HTMLElement>("button")];
    expect(inside.length).toBeGreaterThan(2);
    const visited: Element[] = [];
    for (let i = 0; i < inside.length + 2; i++) {
      await press("Tab");
      expect(dialog.contains(document.activeElement)).toBe(true);
      visited.push(document.activeElement as Element);
    }
    expect(new Set(visited)).toEqual(new Set(inside));
    for (let i = 0; i < inside.length + 2; i++) {
      await press("Tab", { shiftKey: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it("Shift+Tab from the first control goes to the last, Tab from the last to the first", async () => {
    const { dialog } = await openProfileByKeys();
    const inside = [...dialog.querySelectorAll<HTMLElement>("button")];
    await focus(inside[0] as HTMLElement);
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(inside[inside.length - 1]);
    await press("Tab");
    expect(document.activeElement).toBe(inside[0]);
  });

  it("Escape closes the dialog and focus returns to the button", async () => {
    const { tab, dialog } = await openProfileByKeys();
    await press("Escape");
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger(tab.container));
  });

  it("the close control, by Enter, closes the dialog and focus returns to the button", async () => {
    const { tab, dialog } = await openProfileByKeys();
    await focus(dialog.querySelector(".evo-dialog-close"));
    await press("Enter");
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger(tab.container));
  });

  it("the browser's own cancel request closes the dialog through the component", async () => {
    const { tab, dialog } = await openProfileByKeys();
    const cancel = new Event("cancel", { cancelable: true });
    await act(async () => dialog.dispatchEvent(cancel));
    expect(cancel.defaultPrevented).toBe(true);
    expect(tab.container.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger(tab.container));
  });

  it("the profile in the dialog loads once and shows the user", async () => {
    const { dialog } = await openProfileByKeys();
    expect(dialog.querySelector(".evo-profile-name")?.textContent).toBe("Ada Lovelace");
    expect(api.current.count("GET", "/me")).toBe(1);
    expect(api.current.count("GET", "/sessions")).toBe(1);
    expect(byText(dialog, ".evo-row-text", "ada-lovelace")).toBeDefined();
  });

  it("the dialog goes when the user signs out in another tab", async () => {
    const { tab } = await openProfileByKeys();
    await tab.setContext(makeContext({ isSignedIn: false }).value);
    expect(tab.container.innerHTML).toBe("");
  });
});

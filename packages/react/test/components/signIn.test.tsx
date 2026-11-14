// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, SignIn: the card in each provider state, one button per provider, the redirect prop, and the keyboard.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { SignIn } from "../../src/components/index.js";
import { CONFIG, assign, focus, installComponents, locate, makeContext, mount, mountWith, press, tabOrder } from "./setup.js";

installComponents();

const TWO = { ...CONFIG, providers: [...CONFIG.providers, { id: "gitlab", label: "GitLab" }] };

describe("SignIn", () => {
  it("renders nothing while the provider is loading", async () => {
    const tab = await mount(SignIn, makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(tab.container.innerHTML).toBe("");
  });

  it("renders nothing when signed in", async () => {
    const tab = await mount(SignIn, makeContext().value);
    expect(tab.container.innerHTML).toBe("");
  });

  it("signed out: a card with a title and one full button per provider", async () => {
    const tab = await mount(SignIn, makeContext({ isSignedIn: false, publicConfig: TWO }).value);
    const card = tab.container.querySelector(".evo-card");
    expect(card?.classList.contains("evo-root")).toBe(true);
    expect(card?.querySelector("h2.evo-title")?.textContent).toBe("Sign in");
    expect(card?.getAttribute("aria-labelledby")).toBe(card?.querySelector("h2")?.id);
    const buttons = [...tab.container.querySelectorAll<HTMLButtonElement>("button.evo-provider-button")];
    expect(buttons.map((button) => button.textContent)).toEqual(["Sign in with GitHub", "Sign in with GitLab"]);
    expect(buttons.every((button) => button.type === "button")).toBe(true);
  });

  it("follows the provider from signed out to signed in", async () => {
    const tab = await mount(SignIn, makeContext({ isSignedIn: false }).value);
    expect(tab.container.querySelector(".evo-card")).not.toBeNull();
    await tab.setContext(makeContext().value);
    expect(tab.container.innerHTML).toBe("");
  });

  it("passes redirect to each provider button", async () => {
    const tab = await mountWith(makeContext({ isSignedIn: false, publicConfig: TWO }).value, () => createElement(SignIn, { redirect: "/after?x=1" }));
    const buttons = tab.container.querySelectorAll<HTMLButtonElement>("button.evo-provider-button");
    buttons[1]?.click();
    expect(assign).toHaveBeenCalledWith(`/api/auth/gitlab/start?redirect=${encodeURIComponent("/after?x=1")}`);
  });

  it("back from a sign-in that did not finish, the card says so once in its own refusal line", async () => {
    locate("/sign-in?error=oauth_failed");
    const tab = await mount(SignIn, makeContext({ isSignedIn: false }).value);
    const lines = [...tab.container.querySelectorAll('.evo-card [role="alert"][data-evo-refusal]')].map((line) => line.textContent);
    expect(lines).toEqual(["Sign-in did not finish. Try again."]);
  });

  it("without redirect, each button sends the current page", async () => {
    locate("/pricing?plan=pro");
    const tab = await mount(SignIn, makeContext({ isSignedIn: false }).value);
    tab.container.querySelector<HTMLButtonElement>("button.evo-provider-button")?.click();
    expect(assign).toHaveBeenCalledWith(`/api/auth/github/start?redirect=${encodeURIComponent("/pricing?plan=pro")}`);
  });

  it("every provider button is reached by Tab and started by Enter or Space alone", async () => {
    const tab = await mount(SignIn, makeContext({ isSignedIn: false, publicConfig: TWO }).value);
    const buttons = [...tab.container.querySelectorAll<HTMLButtonElement>("button.evo-provider-button")];
    expect(tabOrder(tab.container)).toEqual(buttons);
    await focus(buttons[0] as HTMLButtonElement);
    await press("Enter");
    await focus(buttons[1] as HTMLButtonElement);
    await press(" ");
    expect(assign.mock.calls.map((call) => call[0])).toEqual([
      `/api/auth/github/start?redirect=${encodeURIComponent("/")}`,
      `/api/auth/gitlab/start?redirect=${encodeURIComponent("/")}`,
    ]);
  });
});

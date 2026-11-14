// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0028 REQ-0029 REQ-0067 REQ-0077 REQ-0096 ARC-0018 ARC-0019 ARC-0048 TST-0093
// TST-0093, the React half: UserProfile's Connect account and Disconnect (ARC-0048, review 11 section F). Each runs the
// reverification round trip and a confirm click before its request: a first confirm answered 403 goes to the reverify
// start, the return reopens the confirmation and sends nothing, and only the next confirm sends the link start or the
// unlink. The reverification's return reopens a confirmation only when it matches the pending action stored for this
// tab. A link start's 200 {url} sends the browser to that address; the return with evo_linked=1 says which account was
// connected: the most recently linked one. An address alone never sends a request.

import { describe, expect, it } from "vitest";

import { UserButton, UserProfile } from "../../src/components/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import {
  CONFIG,
  api,
  assign,
  byText,
  click,
  currentPath,
  installComponents,
  locate,
  maybeByText,
  meReply,
  mount,
  NOW,
  ok,
  pendingReturn,
  refused,
  sessionsReply,
  storedMarker,
  THREE_SESSIONS,
  withConfig,
} from "./setup.js";

installComponents();

const TWO: PublicConfig = { ...CONFIG, providers: [...CONFIG.providers, { id: "gitlab", label: "GitLab" }] };
const REVERIFY = "reverification_required";
const AUTHORIZE = "https://gitlab.example/oauth/authorize?state=s";
const startUrl = (redirect: string): string => `/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(redirect)}`;
const dialogOf = (root: ParentNode): HTMLDialogElement | null => root.querySelector("dialog");
const confirm = (root: ParentNode): Promise<void> => click(root.querySelector("button.evo-confirm-button"));
const links = (): number => api.current.count("POST", "/gitlab/link");
const unlinks = (): number => api.current.count("POST", "/account/unlink");
const bodyOf = (path: string): unknown => JSON.parse(api.current.calls.find((call) => call.path === path)?.body ?? "null");

function oneAccount(): void {
  api.current.on("GET", "/me", meReply([{ provider: "github", login: "ada-lovelace", providerUserId: "gh-1" }]));
  api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS));
}

function twoAccounts(): void {
  api.current.on(
    "GET",
    "/me",
    meReply([
      { provider: "github", login: "ada-lovelace", providerUserId: "gh-1" },
      { provider: "gitlab", login: "ada-gl", providerUserId: "gl-9", linkedAt: NOW - 86_400_000 },
    ]),
  );
  api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS));
}

async function profile(): Promise<HTMLElement> {
  return (await mount(UserProfile, withConfig(TWO).value)).container;
}

const connectButton = (root: ParentNode): HTMLElement => byText(root, "button", "Connect");
const disconnectButton = (root: ParentNode, label: string): HTMLButtonElement =>
  root.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

describe("Connect account", () => {
  it("is offered for each configured provider the user holds no account at, and Disconnect only while another account remains", async () => {
    oneAccount();
    const root = await profile();
    expect(root.querySelectorAll('button[aria-label^="Connect an account on "]')).toHaveLength(1);
    expect(root.querySelector('button[aria-label="Connect an account on GitLab"]')).not.toBeNull();
    expect(root.querySelector('button[aria-label^="Disconnect"]')).toBeNull();
  });

  it("the click opens a confirmation and sends nothing; the confirm sends the link start, and a 403 goes to reverification", async () => {
    locate("/account?tab=linked#top");
    oneAccount();
    const root = await profile();
    await click(connectButton(root));
    expect(dialogOf(root)?.querySelector("h2")?.textContent).toBe("Connect an account on GitLab?");
    expect(links()).toBe(0);
    api.current.on("POST", "/gitlab/link", refused(403, REVERIFY));
    await confirm(root);
    expect(links()).toBe(1);
    expect(api.current.calls.find((call) => call.path === "/gitlab/link")?.authorization).toMatch(/^Bearer token-\d+$/);
    expect(bodyOf("/gitlab/link")).toEqual({ redirect: "/account?tab=linked&evo_connect=gitlab" });
    expect(assign.mock.calls).toEqual([[startUrl(`/account?tab=linked&${storedMarker()}`)]]);
  });

  it("back from reverification the confirmation reopens with the markers removed and nothing sent; the confirm click sends the link start and goes to the provider", async () => {
    locate(`/account?tab=linked&${pendingReturn("link.gitlab")}`);
    oneAccount();
    const root = await profile();
    expect(dialogOf(root)?.querySelector("h2")?.textContent).toBe("Connect an account on GitLab?");
    expect(byText(root, "p", "You confirmed with GitHub. Confirm once more to connect a GitLab account.")).toBeDefined();
    expect(currentPath()).toBe("/account?tab=linked");
    expect(links()).toBe(0);
    api.current.on("POST", "/gitlab/link", ok({ url: AUTHORIZE }));
    await confirm(root);
    expect(links()).toBe(1);
    expect(assign.mock.calls).toEqual([[AUTHORIZE]]);
  });

  it("a second 403 after the return shows a control and does not navigate by itself; the control does, on a click", async () => {
    locate(`/account?${pendingReturn("link.gitlab")}`);
    oneAccount();
    const root = await profile();
    api.current.on("POST", "/gitlab/link", refused(403, REVERIFY));
    await confirm(root);
    expect(assign).not.toHaveBeenCalled();
    await click(byText(root, "button.evo-reverify-button", "Continue with GitHub"));
    expect(assign.mock.calls).toEqual([[startUrl(`/account?${storedMarker()}`)]]);
  });

  it("a 200 whose url is not an http or https address navigates nowhere and says so", async () => {
    oneAccount();
    const root = await profile();
    await click(connectButton(root));
    api.current.on("POST", "/gitlab/link", ok({ url: "javascript:alert(1)" }));
    await confirm(root);
    expect(assign).not.toHaveBeenCalled();
    expect(byText(root, '[role="alert"]', "Could not connect the account. Try again.")).toBeDefined();
  });

  it("a marker naming a provider the public config does not list opens nothing and sends nothing", async () => {
    locate(`/account?${pendingReturn("link.elsewhere")}`);
    oneAccount();
    const root = await profile();
    expect(dialogOf(root)).toBeNull();
    expect(links()).toBe(0);
  });

  it("back from a completed link, says which account was connected and removes the markers", async () => {
    locate("/account?tab=linked&evo_connect=gitlab&evo_linked=1");
    twoAccounts();
    const root = await profile();
    const status = root.querySelector('[role="status"]');
    // The account's avatar, hidden from assistive technology, then the line naming the account.
    expect(status?.querySelector('.evo-avatar[aria-hidden="true"]')).not.toBeNull();
    expect(status?.textContent).toContain("Connected ada-gl on GitLab");
    expect(currentPath()).toBe("/account?tab=linked");
  });
});

describe("from UserButton's dialog", () => {
  async function menuProfile(): Promise<HTMLElement> {
    const root = (await mount(UserButton, withConfig(TWO).value)).container;
    await click(root.querySelector("button.evo-trigger"));
    await click(byText(root, '[role="menuitem"]', "Profile"));
    return root;
  }

  it("Connect's link start and its reverification both come back with evo_profile=menu", async () => {
    locate("/dashboard");
    oneAccount();
    const root = await menuProfile();
    await click(connectButton(root));
    api.current.on("POST", "/gitlab/link", refused(403, REVERIFY));
    await confirm(root);
    expect(bodyOf("/gitlab/link")).toEqual({ redirect: "/dashboard?evo_connect=gitlab&evo_profile=menu" });
    expect(assign.mock.calls).toEqual([[startUrl(`/dashboard?${storedMarker()}&evo_profile=menu`)]]);
  });

  it("back from a completed link started in the dialog, the dialog reopens on the profile with the Connected line, and the markers are removed", async () => {
    locate("/dashboard?tab=1&evo_connect=gitlab&evo_profile=menu&evo_linked=1");
    twoAccounts();
    const root = (await mount(UserButton, withConfig(TWO).value)).container;
    const dialog = root.querySelector("dialog");
    expect(dialog).not.toBeNull();
    const status = dialog?.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Connected ada-gl on GitLab");
    expect(currentPath()).toBe("/dashboard?tab=1");
  });

  it("back from a disconnect's reverification started in the dialog, the dialog reopens on that confirmation and sends nothing", async () => {
    locate(`/dashboard?${pendingReturn("unlink.gitlab")}&evo_profile=menu`);
    twoAccounts();
    const root = (await mount(UserButton, withConfig(TWO).value)).container;
    expect(root.querySelector('dialog[role="alertdialog"] h2')?.textContent).toBe("Disconnect ada-gl on GitLab?");
    expect(currentPath()).toBe("/dashboard");
    expect(unlinks()).toBe(0);
  });

  it("a link return without evo_profile=menu does not open the dialog", async () => {
    locate("/dashboard?evo_connect=gitlab&evo_linked=1");
    const root = (await mount(UserButton, withConfig(TWO).value)).container;
    expect(root.querySelector("dialog")).toBeNull();
  });
});

describe("Disconnect", () => {
  it("the click opens a confirmation; the confirm sends the unlink with provider and providerUserId; a 403 goes to reverification", async () => {
    locate("/account");
    twoAccounts();
    const root = await profile();
    await click(disconnectButton(root, "Disconnect ada-gl on GitLab"));
    expect(dialogOf(root)?.getAttribute("role")).toBe("alertdialog");
    expect(dialogOf(root)?.querySelector("h2")?.textContent).toBe("Disconnect ada-gl on GitLab?");
    expect(unlinks()).toBe(0);
    api.current.on("POST", "/account/unlink", refused(403, REVERIFY));
    await confirm(root);
    expect(unlinks()).toBe(1);
    expect(bodyOf("/account/unlink")).toEqual({ provider: "gitlab", providerUserId: "gl-9" });
    expect(assign.mock.calls).toEqual([[startUrl(`/account?${storedMarker()}`)]]);
  });

  it("back from reverification the confirmation reopens and sends nothing; the confirm's 200 closes it and loads the accounts again", async () => {
    locate(`/account?${pendingReturn("unlink.gitlab")}`);
    twoAccounts();
    const root = await profile();
    expect(dialogOf(root)?.querySelector("h2")?.textContent).toBe("Disconnect ada-gl on GitLab?");
    expect(byText(root, "p", "You confirmed with GitHub. Confirm once more to disconnect ada-gl.")).toBeDefined();
    expect(unlinks()).toBe(0);
    api.current.on("POST", "/account/unlink", ok({ done: true }));
    api.current.on("GET", "/me", meReply([{ provider: "github", login: "ada-lovelace", providerUserId: "gh-1" }]));
    // The unlink signs the other devices out (review 14 section 16.2), so the session list is loaded again.
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS.slice(0, 1)));
    await confirm(root);
    expect(unlinks()).toBe(1);
    expect(dialogOf(root)).toBeNull();
    expect(api.current.count("GET", "/me")).toBe(2);
    expect(api.current.count("GET", "/sessions")).toBe(2);
    expect(maybeByText(root, ".evo-row-text", "ada-gl")).toBeUndefined();
    expect(root.querySelector('button[aria-label^="Disconnect"]')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("a refusal other than reverification leaves the dialog open with a message and navigates nowhere", async () => {
    twoAccounts();
    const root = await profile();
    await click(disconnectButton(root, "Disconnect ada-gl on GitLab"));
    api.current.on("POST", "/account/unlink", refused(400, "invalid_request"));
    await confirm(root);
    expect(byText(root, '[role="alert"]', "Could not disconnect the account. Try again.")).toBeDefined();
    expect(dialogOf(root)).not.toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });
});

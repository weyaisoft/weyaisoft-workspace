// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// TST-0018, UserProfile: loading, loaded, a failed load with its retry, revoke and a failed revoke, signed out, dates
// in <time>, the user-agent helper, and every control reached by Tab and operated by keys alone.

import { describe, expect, it } from "vitest";

import { UserProfile } from "../../src/components/index.js";
import { deviceText } from "../../src/components/userProfile.js";
import { describeUserAgent } from "../../src/components/userAgent.js";
import { defaultLocalization } from "../../src/localization/index.js";
import {
  NOW,
  SID_2,
  THREE_SESSIONS,
  UA_CHROME_WINDOWS,
  UA_SAFARI_IPHONE,
  UA_UNKNOWN,
  api,
  byText,
  focus,
  installComponents,
  loadedProfile,
  makeContext,
  meReply,
  mount,
  press,
  refused,
  sessionsReply,
  settle,
  tabOrder,
} from "./setup.js";

installComponents();

const rows = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".evo-session-row")];
const revokeButtons = (root: ParentNode): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>(".evo-session-row button.evo-revoke-button")];

describe("UserProfile states", () => {
  it("renders nothing while the provider is loading and when signed out, and asks for nothing", async () => {
    const loading = await mount(UserProfile, makeContext({ isLoaded: false, isSignedIn: false, userId: null, sessionId: null, user: null }).value);
    expect(loading.container.innerHTML).toBe("");
    const out = await mount(UserProfile, makeContext({ isSignedIn: false }).value);
    expect(out.container.innerHTML).toBe("");
    expect(api.current.calls).toEqual([]);
  });

  it("loading: the name at once and a loading line in each section, not a spinner", async () => {
    const holdMe = api.current.hold("GET", "/me");
    const holdSessions = api.current.hold("GET", "/sessions");
    const tab = await mount(UserProfile);
    expect(tab.container.querySelector(".evo-profile-name")?.textContent).toBe("Ada Lovelace");
    const notices = [...tab.container.querySelectorAll(".evo-section .evo-notice")].map((element) => element.textContent);
    expect(notices).toEqual(["Loading…", "Loading…"]);
    expect(tab.container.querySelector(".evo-delete-button")?.textContent).toBe("Delete account");
    holdMe(meReply());
    holdSessions(sessionsReply(THREE_SESSIONS));
    await settle();
    expect(tab.container.querySelectorAll(".evo-section .evo-notice")).toHaveLength(0);
  });

  it("loaded: linked accounts with label, login and date; three sessions; this device marked in words", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const account = tab.container.querySelector(".evo-account-row") as HTMLElement;
    expect(account.querySelector(".evo-row-label")?.textContent).toBe("GitHub");
    expect(account.querySelector(".evo-row-text")?.textContent).toBe("ada-lovelace");
    const linked = account.querySelector("time");
    expect(linked?.getAttribute("datetime")).toBe(new Date(NOW - 86_400_000 * 300).toISOString());
    expect(linked?.textContent).toBe(`Linked ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(NOW - 86_400_000 * 300)}`);

    const list = rows(tab.container);
    expect(list.map((row) => row.querySelector(".evo-row-label")?.textContent)).toEqual(["Chrome on Windows", "Safari on iOS", UA_UNKNOWN]);
    expect(list[0]?.querySelector(".evo-current-badge")?.textContent).toBe("This device");
    expect(list.slice(1).every((row) => row.querySelector(".evo-current-badge") === null)).toBe(true);
    const active = list[1]?.querySelector("time");
    expect(active?.getAttribute("datetime")).toBe(new Date(NOW - 3_600_000 * 2).toISOString());
    expect(active?.textContent).toBe(`Last active ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(NOW - 3_600_000 * 2)}`);
    expect(tab.container.textContent).not.toContain("Showing your 100 most recent sessions");
  });

  it("a revoke control on every other session and none on this one, each named for its device", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    expect(rows(tab.container)[0]?.querySelector("button")).toBeNull();
    expect(revokeButtons(tab.container).map((button) => [button.textContent, button.getAttribute("aria-label")])).toEqual([
      ["Revoke", "Revoke the session on Safari on iOS"],
      ["Revoke", `Revoke the session on ${UA_UNKNOWN}`],
    ]);
  });

  it("a truncated list says it shows the 100 most recent sessions", async () => {
    loadedProfile(THREE_SESSIONS, true);
    const tab = await mount(UserProfile);
    expect(byText(tab.container, ".evo-notice", "Showing your 100 most recent sessions")).toBeDefined();
  });

  it("an account whose provider is not in the public config shows the provider id", async () => {
    api.current.on("GET", "/me", meReply([{ provider: "gitlab", login: "ada" }]));
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS));
    const tab = await mount(UserProfile);
    expect(tab.container.querySelector(".evo-account-row .evo-row-label")?.textContent).toBe("gitlab");
  });

  it("a failed load shows a could-not-load line with a retry control that loads again", async () => {
    api.current.on("GET", "/me", refused(503, "unavailable"));
    api.current.on("GET", "/sessions", "network-error");
    const tab = await mount(UserProfile);
    const failed = [...tab.container.querySelectorAll<HTMLElement>('.evo-section [role="alert"]')];
    expect(failed.map((line) => line.firstChild?.textContent)).toEqual(["Could not load this section.", "Could not load this section."]);
    expect(tab.container.querySelectorAll(".evo-section .evo-notice:not([role])")).toHaveLength(0);

    api.current.on("GET", "/me", meReply());
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS));
    const retries = [...tab.container.querySelectorAll<HTMLButtonElement>("button.evo-retry-button")];
    expect(retries.map((button) => button.textContent)).toEqual(["Retry", "Retry"]);
    await focus(retries[0] as HTMLButtonElement);
    await press("Enter");
    await focus(retries[1] as HTMLButtonElement);
    await press(" ");
    expect(api.current.count("GET", "/me")).toBe(2);
    expect(api.current.count("GET", "/sessions")).toBe(2);
    expect(tab.container.querySelector('[role="alert"]')).toBeNull();
    expect(rows(tab.container)).toHaveLength(3);
  });

  it("revoke by keys: POST /sessions/revoke for that session, then the list loads again", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    api.current.on("POST", "/sessions/revoke", { status: 200, body: { revoked: true } });
    api.current.on("GET", "/sessions", sessionsReply(THREE_SESSIONS.filter((session) => session.id !== SID_2)));
    await focus(revokeButtons(tab.container)[0] as HTMLButtonElement);
    await press("Enter");
    expect(api.current.count("POST", "/sessions/revoke")).toBe(1);
    expect(api.current.count("GET", "/sessions")).toBe(2);
    expect(rows(tab.container).map((row) => row.querySelector(".evo-row-label")?.textContent)).toEqual(["Chrome on Windows", UA_UNKNOWN]);
  });

  it("a failed revoke shows a short message and leaves the list unchanged", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const before = tab.container.querySelector(".evo-list:last-of-type")?.outerHTML;
    api.current.on("POST", "/sessions/revoke", refused(429, "rate_limited"));
    await focus(revokeButtons(tab.container)[1] as HTMLButtonElement);
    await press(" ");
    expect(byText(tab.container, '[role="alert"]', "Could not revoke the session. Try again.")).toBeDefined();
    expect(rows(tab.container)).toHaveLength(3);
    expect(api.current.count("GET", "/sessions")).toBe(1);
    expect(tab.container.querySelector(".evo-list:last-of-type")?.outerHTML).toBe(before);
  });

  it("a second press while a revoke is in flight sends nothing more", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const release = api.current.hold("POST", "/sessions/revoke");
    const button = revokeButtons(tab.container)[0] as HTMLButtonElement;
    await focus(button);
    await press("Enter");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await press("Enter");
    expect(api.current.count("POST", "/sessions/revoke")).toBe(1);
    release(refused(503, "unavailable"));
    await settle();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("every control is reached by Tab in a sensible order", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    const order = tabOrder(tab.container);
    expect(order[0]?.getAttribute("aria-label")).toBe("Copy user id");
    expect(order.slice(1).map((element) => element.textContent)).toEqual(["Change", "Revoke", "Revoke", "Sign out everywhere", "Delete account"]);
  });

  it("goes when the user signs out", async () => {
    loadedProfile();
    const tab = await mount(UserProfile);
    await tab.setContext(makeContext({ isSignedIn: false }).value);
    expect(tab.container.innerHTML).toBe("");
  });
});

describe("describeUserAgent", () => {
  const cases: readonly [string, string | null, string | null][] = [
    [UA_CHROME_WINDOWS, "Chrome", "Windows"],
    [UA_SAFARI_IPHONE, "Safari", "iOS"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15", "Safari", "macOS"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0", "Edge", "Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0", "Firefox", "Linux"],
    ["Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36", "Chrome", "Android"],
    ["Mozilla/5.0 (Linux; Android 16; SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36", "Samsung Internet", "Android"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 OPR/125.0.0.0", "Opera", "Windows"],
    ["Mozilla/5.0 (iPad; CPU OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1", "Chrome", "iPadOS"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/144.0 Mobile/15E148 Safari/605.1.15", "Firefox", "iOS"],
    ["Mozilla/5.0 (X11; CrOS x86_64 16433.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36", "Chrome", "ChromeOS"],
    [UA_UNKNOWN, null, null],
    ["", null, null],
  ];

  it.each(cases)("%s", (userAgent, browser, system) => {
    expect(describeUserAgent(userAgent)).toEqual({ browser, system });
  });

  it("deviceText: both names, one name, the raw text, or unknown for a blank agent", () => {
    expect(deviceText(UA_CHROME_WINDOWS, defaultLocalization)).toBe("Chrome on Windows");
    expect(deviceText("Mozilla/5.0 (Windows NT 10.0) SomethingElse/1", defaultLocalization)).toBe("Windows");
    expect(deviceText("Firefox/144.0", defaultLocalization)).toBe("Firefox");
    expect(deviceText(`  ${UA_UNKNOWN}  `, defaultLocalization)).toBe(UA_UNKNOWN);
    expect(deviceText("   ", defaultLocalization)).toBe("Unknown device");
  });
});

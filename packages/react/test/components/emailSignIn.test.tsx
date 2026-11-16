// TST-0159, SignIn's email screens: the address field and the steps only as publicConfig's emailAuth says, the code
// step, the link-only and code-only steps, and the link's page, whose token leaves the address bar on load and is sent
// only in the body of the button's POST.

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { SignIn } from "../../src/components/index.js";
import { EMAIL_LIFETIME_MS } from "../../src/email/address.js";
import { defaultLocalization as en, formatMessage } from "../../src/localization/index.js";
import { checkPublicConfig } from "../../src/provider/config.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { type ApiReply, CONFIG, api, assign, click, currentPath, installComponents, locate, makeContext, mountWith, ok, settle } from "./setup.js";

installComponents();

const BOTH: PublicConfig = { ...CONFIG, emailAuth: { password: false, code: true, link: true, signUp: true }, emailDelivery: true };
const LINK_ONLY: PublicConfig = { ...BOTH, emailAuth: { password: false, code: false, link: true, signUp: true } };
const CODE_ONLY: PublicConfig = { ...BOTH, emailAuth: { password: false, code: true, link: false, signUp: true } };
const ADDRESS = "maren.holloway@example.test";
const ADDRESS_KEY = "evo-auth:email-address";
// A made-up link token in the shape core writes: 43 base64url characters.
const TOKEN = `${"Vq7n".repeat(10)}R2x`;
const SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: 1 });
const REFUSED: ApiReply = { status: 400, body: { error: "invalid_request" } };
const OTHER_BROWSER: ApiReply = { status: 400, body: { error: "invalid_request", reason: "email_other_browser" } };

const q = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T => {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const bodies = (path: string): unknown[] => api.current.calls.filter((call) => call.method === "POST" && call.path === path).map((call) => JSON.parse(call.body ?? "null"));
const alerts = (root: ParentNode): string[] => [...root.querySelectorAll('[role="alert"]')].map((element) => element.textContent ?? "");
const buttonByText = (root: ParentNode, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === label);
  if (found === undefined) throw new Error(`no button ${label}`);
  return found;
};

async function type(element: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

async function signedOut(config: PublicConfig) {
  return mountWith(makeContext({ isSignedIn: false, publicConfig: config }).value, () => createElement(SignIn));
}

/** The card with the address typed and sent, now on the step after it. */
async function sentTo(config: PublicConfig) {
  const tab = await signedOut(config);
  await type(q<HTMLInputElement>(tab.container, "input[type=email]"), ADDRESS);
  api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
  await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
  return tab;
}

async function typeCode(root: ParentNode, code: string): Promise<void> {
  await type(q<HTMLInputElement>(root, "input[autocomplete=one-time-code]"), code);
}

describe("SignIn's email field", () => {
  it("is not there while emailAuth is off, and an older publicConfig without emailAuth reads as off", async () => {
    const { emailAuth: _emailAuth, emailDelivery: _emailDelivery, ...older } = BOTH;
    const read = checkPublicConfig(older);
    expect(read.emailAuth).toEqual({ password: false, code: false, link: false, signUp: false });
    expect(read.emailDelivery).toBe(false);
    const tab = await signedOut(read);
    expect(tab.container.querySelector("input")).toBeNull();
    expect(tab.container.querySelector("[data-evo-divider]")).toBeNull();
    expect([...tab.container.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Sign in with GitHub"]);
  });

  it("follows the provider buttons after an 'or' and asks for nothing until Continue", async () => {
    const tab = await signedOut(BOTH);
    expect(q(tab.container, "[data-evo-divider]").textContent).toBe(en.emailOr);
    const field = q<HTMLInputElement>(tab.container, "input[type=email]");
    expect(q(tab.container, `label[for="${field.id}"]`).textContent).toBe(en.emailLabel);
    // "email webauthn" since passkey autofill (REQ-0195): the browser may offer saved passkeys in the field's list.
    expect(field.getAttribute("autocomplete")).toBe("email webauthn");
    expect(api.current.calls).toEqual([]);
  });

  it("refuses a half-typed address in its own line and sends nothing", async () => {
    const tab = await signedOut(BOTH);
    const field = q<HTMLInputElement>(tab.container, "input[type=email]");
    await type(field, "maren.holloway@");
    await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
    expect(api.current.calls).toEqual([]);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(q(tab.container, `#${CSS.escape(field.getAttribute("aria-describedby") ?? "")}`).textContent).toBe(en.emailInvalid);
  });

  it("says too many were asked for, on the card, when the server answers 429", async () => {
    const tab = await signedOut(BOTH);
    await type(q<HTMLInputElement>(tab.container, "input[type=email]"), ADDRESS);
    api.current.on("POST", "/email/sign-in/code", { status: 429, body: { error: "rate_limited" } });
    await click(q(tab.container, "[data-evo-email-form] button[type=submit]"));
    expect(alerts(tab.container)).toEqual([en.emailRateLimited]);
    expect(tab.container.querySelector("input[type=email]")).not.toBeNull();
  });
});

describe("the code step", () => {
  it("sends the address, then the six digits, and goes on once signed in", async () => {
    const tab = await sentTo(BOTH);
    expect(bodies("/email/sign-in/code")).toEqual([{ email: ADDRESS }]);
    expect(q(tab.container, "h2").textContent).toBe(en.emailCheckTitle);
    expect(q(tab.container, "[data-evo-lede]").textContent).toBe(formatMessage(en.emailCodeSent, { address: ADDRESS }));
    expect(q(tab.container, "[data-evo-hint]").textContent).toBe(en.emailCodeLinkHint);
    await typeCode(tab.container, "48 29a13");
    expect([...tab.container.querySelectorAll("[data-evo-otp-cell]")].map((cell) => cell.textContent).join("")).toBe("482913");
    api.current.on("POST", "/email/verify", SIGNED_IN);
    await click(buttonByText(tab.container, en.emailSignIn));
    expect(bodies("/email/verify")).toEqual([{ code: "482913" }]);
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("says a wrong code is wrong, and after the fifth refusal that the code no longer works", async () => {
    const tab = await sentTo(BOTH);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await typeCode(tab.container, "000000");
      api.current.on("POST", "/email/verify", REFUSED);
      await click(buttonByText(tab.container, en.emailSignIn));
      if (attempt < 5) {
        expect(alerts(tab.container)).toEqual([en.emailCodeWrong]);
        // The cursor is back in the code, ready for the next try (B3).
        expect(document.activeElement).toBe(tab.container.querySelector("input[autocomplete=one-time-code]"));
        expect(tab.container.querySelector("[data-evo-otp-cell][data-evo-at]")).not.toBeNull();
      }
    }
    expect(alerts(tab.container)).toEqual([en.emailCodeVoid]);
    expect(tab.container.querySelector("[data-evo-hint]")).toBeNull();
    expect(buttonByText(tab.container, en.emailResendCode).type).toBe("button");
    expect(assign).not.toHaveBeenCalled();
  });

  it("with only the code on, says nothing about a link", async () => {
    const tab = await sentTo(CODE_ONLY);
    expect(tab.container.querySelector("input[autocomplete=one-time-code]")).not.toBeNull();
    expect(tab.container.querySelector("[data-evo-hint]")).toBeNull();
    expect(tab.container.textContent).not.toContain("link");
  });

  it("sends a new code for the same address, and Use a different address goes back to the field with it", async () => {
    const tab = await sentTo(BOTH);
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await click(buttonByText(tab.container, en.emailResendCode));
    expect(bodies("/email/sign-in/code")).toEqual([{ email: ADDRESS }, { email: ADDRESS }]);
    expect(q(tab.container, "[data-evo-sent-note]").textContent).toBe(en.emailCodeResent);
    await click(buttonByText(tab.container, en.emailDifferentAddress));
    expect(q<HTMLInputElement>(tab.container, "input[type=email]").value).toBe(ADDRESS);
  });
});

describe("the link-only step", () => {
  it("has no code input, says a link was sent, and has the resend and different-address controls", async () => {
    const tab = await sentTo(LINK_ONLY);
    expect(tab.container.querySelector("input")).toBeNull();
    expect(q(tab.container, "[data-evo-landing] > p").textContent).toBe(formatMessage(en.emailLinkSent, { address: ADDRESS }));
    expect(buttonByText(tab.container, en.emailResendLink)).toBeDefined();
    expect(buttonByText(tab.container, en.emailDifferentAddress)).toBeDefined();
  });
});

describe("the link's page", () => {
  it("removes the token from the address on load, sends nothing until the button, then sends it in the POST body only", async () => {
    locate(`/sign-in?evo_email_link=${TOKEN}&from=mail#top`);
    const tab = await signedOut(BOTH);
    expect(currentPath()).toBe("/sign-in?from=mail#top");
    expect(api.current.calls).toEqual([]);
    expect(tab.container.innerHTML).not.toContain(TOKEN);
    api.current.on("POST", "/email/verify-link", SIGNED_IN);
    await click(buttonByText(tab.container, en.emailLinkFinish));
    expect(api.current.calls.map((call) => call.path)).toEqual(["/email/verify-link"]);
    expect(bodies("/email/verify-link")).toEqual([{ token: TOKEN }]);
    expect(assign).toHaveBeenCalledWith("/sign-in?from=mail");
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(TOKEN);
  });

  it("is titled with the app's name, and with the page's host name while publicConfig has none", async () => {
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const named = await signedOut({ ...BOTH, appName: "Fernhill" });
    expect(q(named.container, "[data-evo-landing] h2").textContent).toBe("Sign in to Fernhill");
    await named.unmount();
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const unnamed = await signedOut(BOTH);
    expect(q(unnamed.container, "[data-evo-landing] h2").textContent).toBe(`Sign in to ${window.location.hostname}`);
  });

  it("names the address typed in this browser when it is still live", async () => {
    const tab = await sentTo(BOTH);
    await tab.unmount();
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const page = await signedOut(BOTH);
    expect(q(page.container, "[data-evo-who] b").textContent).toBe(ADDRESS);
  });

  it("forgets the kept address once the link signs the person in, and once it says the link no longer works", async () => {
    for (const reply of [SIGNED_IN, REFUSED]) {
      const tab = await sentTo(BOTH);
      await tab.unmount();
      expect(localStorage.getItem(ADDRESS_KEY)).toContain(ADDRESS);
      locate(`/sign-in?evo_email_link=${TOKEN}`);
      const page = await signedOut(BOTH);
      api.current.on("POST", "/email/verify-link", reply);
      await click(buttonByText(page.container, en.emailLinkFinish));
      expect(localStorage.getItem(ADDRESS_KEY)).toBeNull();
      await page.unmount();
    }
  });

  it("forgets the kept address when the page reads it after its ten minutes, and does not name it", async () => {
    const tab = await sentTo(BOTH);
    await tab.unmount();
    vi.setSystemTime(Date.now() + EMAIL_LIFETIME_MS + 1);
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const page = await signedOut(BOTH);
    expect(page.container.querySelector("[data-evo-who]")).toBeNull();
    expect(page.container.textContent).toContain(en.emailLinkBodyNoAddress);
    expect(localStorage.getItem(ADDRESS_KEY)).toBeNull();
  });

  it("opened in another browser, says to open it where the address was entered, and signs nobody in", async () => {
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const tab = await signedOut(BOTH);
    api.current.on("POST", "/email/verify-link", OTHER_BROWSER);
    await click(buttonByText(tab.container, en.emailLinkFinish));
    expect(q(tab.container, "h2").textContent).toBe(en.emailLinkOtherTitle);
    expect(tab.container.textContent).toContain(en.emailLinkOtherBody);
    expect(assign).not.toHaveBeenCalled();
    await click(buttonByText(tab.container, en.emailLinkOtherBack));
    expect(tab.container.querySelector("input[type=email]")).not.toBeNull();
  });

  it("a used or expired link says it no longer works", async () => {
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const tab = await signedOut(BOTH);
    api.current.on("POST", "/email/verify-link", REFUSED);
    await click(buttonByText(tab.container, en.emailLinkFinish));
    expect(q(tab.container, "h2").textContent).toBe(en.emailLinkDeadTitle);
    expect(assign).not.toHaveBeenCalled();
  });

  it("with links off, the token still leaves the address and the card shows as usual", async () => {
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const tab = await signedOut(CODE_ONLY);
    expect(currentPath()).toBe("/sign-in");
    expect(tab.container.querySelector("input[type=email]")).not.toBeNull();
    expect(api.current.calls).toEqual([]);
  });
});

describe("TST-0217: state U1 from the link's page", () => {
  const SIGN_UP_LINK: PublicConfig = { ...BOTH, emailAuth: { password: true, code: false, link: true, signUp: true }, usernames: true };
  const NAME = "2026.42";
  const remembered = (username?: string) =>
    localStorage.setItem(ADDRESS_KEY, JSON.stringify({ address: ADDRESS, ...(username === undefined ? {} : { username }), until: Date.now() + EMAIL_LIFETIME_MS }));
  const pressed = async (reply: ApiReply) => {
    locate(`/sign-in?evo_email_link=${TOKEN}`);
    const tab = await signedOut(SIGN_UP_LINK);
    api.current.on("POST", "/email/verify-link", reply);
    await click(buttonByText(tab.container, en.emailLinkFinish));
    return tab;
  };

  it("shows U1 with the name kept beside the address when the link's completion says it was taken, and Skip follows the redirect", async () => {
    remembered(NAME);
    const tab = await pressed(ok({ accessToken: "a.b.c", expiresAt: 1, usernameTaken: true }));
    expect(assign).not.toHaveBeenCalled();
    expect(q(tab.container, "h2").textContent).toBe(en.usernameTakenTitle);
    expect(q(tab.container, "[data-evo-lede]").textContent).toBe(formatMessage(en.usernameTakenBody, { username: NAME }));
    expect(localStorage.getItem(ADDRESS_KEY)).toBeNull();
    await click(buttonByText(tab.container, en.usernameSkip));
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("a link completion with no taken name follows the redirect", async () => {
    remembered(NAME);
    const free = await pressed(SIGNED_IN);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(free.container.textContent).not.toContain(en.usernameTakenTitle);
  });

  // Review 18 section 15 A3: a taken name this browser cannot recall still shows U1, without naming it.
  const TAKEN = ok({ accessToken: "a.b.c", expiresAt: 1, usernameTaken: true });
  const unnamed = (root: ParentNode) => {
    expect(assign).not.toHaveBeenCalled();
    expect(q(root, "h2").textContent).toBe(en.usernameTakenTitle);
    expect(q(root, "[data-evo-lede]").textContent).toBe(en.usernameTakenBodyUnnamed);
    expect(root.querySelector("[data-evo-lede] b")).toBeNull();
    expect(root.querySelector("[data-evo-username-form] input")).not.toBeNull();
  };

  it("the link opened in another browser, which kept nothing, shows U1 without the name, and Skip follows the redirect", async () => {
    const tab = await pressed(TAKEN);
    unnamed(tab.container);
    await click(buttonByText(tab.container, en.usernameSkip));
    expect(assign).toHaveBeenCalledWith("/sign-in");
  });

  it("with an address kept and no name beside it, U1 shows without the name", async () => {
    remembered();
    const tab = await pressed(TAKEN);
    unnamed(tab.container);
  });

  it("with storage blocked, U1 shows without the name", async () => {
    remembered(NAME);
    const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });
    try {
      const tab = await pressed(TAKEN);
      unnamed(tab.container);
    } finally {
      blocked.mockRestore();
    }
  });

  it("with a second step first, U1 shows once the step is passed", async () => {
    remembered(NAME);
    const step = { step: "verify", methods: ["authenticator"], expiresAt: Date.now() + 600_000, account: "m•••@example.test", usernameTaken: true };
    const tab = await pressed(ok({ secondFactor: step }));
    expect(q(tab.container, "h2").textContent).toBe(en.secondStepTitle);
    await type(q<HTMLInputElement>(tab.container, "[data-evo-code-form] input[autocomplete=one-time-code]"), "123456");
    api.current.on("POST", "/signin/second-factor/verify", ok({ accessToken: "a.b.c", expiresAt: 1, redirect: null }));
    await click(q(tab.container, "[data-evo-code-form] button[type=submit]"));
    expect(assign).not.toHaveBeenCalled();
    expect(q(tab.container, "h2").textContent).toBe(en.usernameTakenTitle);
    expect(q(tab.container, "[data-evo-lede] b").textContent).toBe(NAME);
  });
});

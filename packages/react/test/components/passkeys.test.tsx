// TST-0127, passkeys in React (REQ-0135, REQ-0136, ARC-0079): SignIn's passkey button with passkeys on and off and with
// and without PublicKeyCredential; the sign-in ceremony; the profile's Passkeys section with its list, add, rename and
// remove through a fake navigator.credentials; the confirm-identity choices with and without a passkey; the three
// browser outcomes; base64url converted by hand, with the browser's JSON helpers never called; and usePasskeys. TST-0202:
// passkey sign-up's card, S1 to S4 with every string and refusal, and SignIn's landing for its emailed link. TST-0205
// on the card: passkey autofill on SignIn's email field, its autocomplete, where it runs, and every other way to sign
// in stopping it before it sends anything.

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { SignIn, SignUp, UserProfile } from "../../src/components/index.js";
import { rememberAddress } from "../../src/email/address.js";
import { defaultLocalization as en } from "../../src/localization/index.js";
import { usePasskeys } from "../../src/hooks/index.js";
import { base64urlToBytes, bytesToBase64url } from "../../src/passkeys/webauthn.js";
import { PROFILE_PENDING_KEY } from "../../src/components/reverify.js";
import { mountHook } from "../hooks/harness.js";
import { CONFIG, NOW, api, assign, click, installComponents, locate, makeContext, meReply, mountWith, ok, pendingReturn, refused, sessionsReply, settle } from "./setup.js";
import {
  CREDENTIAL_ID_TEXT,
  REGISTER_OPTIONS,
  REVERIFY_OPTIONS,
  SIGN_IN_OPTIONS,
  assertion,
  fake,
  held,
  list,
  registration,
  removePasskeys,
  supportPasskeys,
  throws,
} from "./webauthn.js";

installComponents();

const ON = { ...CONFIG, passkeys: true };
const REVERIFY = refused(403, "reverification_required");
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const posts = (): { path: string; body: unknown }[] =>
  api.current.calls.filter((call) => call.method === "POST").map((call) => ({ path: call.path, body: call.body === undefined ? undefined : (JSON.parse(call.body) as unknown) }));

function buttonIn(root: ParentNode, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent === label || element.getAttribute("aria-label") === label);
  if (found === undefined) throw new Error(`no button ${JSON.stringify(label)}`);
  return found;
}

function useAgent(agent: string): void {
  Object.defineProperty(navigator, "userAgent", { configurable: true, get: () => agent });
}

const PASSKEYS = [
  { id: "pk_1", name: "Work laptop", createdAt: NOW - 86_400_000 * 20, lastUsedAt: NOW - 3_600_000, synced: false },
  { id: "pk_2", name: "Personal phone", createdAt: NOW - 86_400_000 * 3, lastUsedAt: null, synced: true },
];

// ---- SignIn ----------------------------------------------------------------------------------------------------------

async function signIn(config = ON, redirect?: string): Promise<HTMLElement> {
  const tab = await mountWith(makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, publicConfig: config }).value, () => createElement(SignIn, redirect === undefined ? {} : { redirect }));
  return tab.container;
}

const passkeyButton = (root: HTMLElement): HTMLButtonElement | undefined =>
  [...root.querySelectorAll<HTMLButtonElement>("button.evo-provider-button")].find((element) => element.querySelector("[data-evo-passkey-tile]") !== null);

describe("SignIn's passkey button", () => {
  it("shows only with passkeys on and a browser that has PublicKeyCredential and navigator.credentials", async () => {
    supportPasskeys();
    const on = await signIn();
    expect(text(passkeyButton(on))).toBe("Sign in with a passkey");
    expect([...on.querySelectorAll("button.evo-provider-button")].at(-1)).toBe(passkeyButton(on));

    expect(passkeyButton(await signIn(CONFIG))).toBeUndefined();

    removePasskeys();
    expect(passkeyButton(await signIn())).toBeUndefined();
  });

  it("signs in: options, the browser's prompt with the challenge decoded by hand, verify with exactly the members the route reads, then the redirect", async () => {
    supportPasskeys();
    const root = await signIn(ON, "/notes?x=1");
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/passkeys/signin/verify", ok({ accessToken: "token-new", expiresAt: NOW + 900_000 }));
    fake.gets.push(assertion());
    await click(passkeyButton(root) as HTMLElement);
    expect(list(fake.getOptions[0]?.challenge)).toEqual([255, 239]);
    expect(fake.getOptions[0]?.allowCredentials).toEqual([]);
    expect(fake.getOptions[0]?.userVerification).toBe("required");
    expect(posts()).toEqual([
      { path: "/passkeys/signin/options", body: undefined },
      {
        path: "/passkeys/signin/verify",
        body: {
          credential: {
            id: CREDENTIAL_ID_TEXT,
            rawId: CREDENTIAL_ID_TEXT,
            type: "public-key",
            response: {
              clientDataJSON: bytesToBase64url(new TextEncoder().encode('{"type":"webauthn.get"}')),
              authenticatorData: "SZYN5Q",
              signature: "MEUCIQ",
              userHandle: "dXNlcl9h",
            },
          },
        },
      },
    ]);
    expect(assign.mock.calls).toEqual([["/notes?x=1"]]);
    expect(fake.calls).toEqual([]);
  });

  it("without a redirect lands on the page the user is on, as a provider sign-in does", async () => {
    supportPasskeys();
    locate("/pricing?plan=pro");
    const root = await signIn();
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/passkeys/signin/verify", ok({ accessToken: "token-new", expiresAt: NOW + 900_000 }));
    fake.gets.push(assertion());
    await click(passkeyButton(root) as HTMLElement);
    expect(assign.mock.calls).toEqual([["/pricing?plan=pro"]]);
  });

  it("a cancelled prompt returns the card to its normal state with no error and no verify request", async () => {
    supportPasskeys();
    const root = await signIn();
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    await click(passkeyButton(root) as HTMLElement);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(text(passkeyButton(root))).toBe("Sign in with a passkey");
    expect(passkeyButton(root)?.getAttribute("aria-busy")).toBeNull();
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/signin/options"]);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ["another browser error", throws("SecurityError"), null],
    ["the server's refusal", assertion(), refused(400, "invalid_request")],
  ])("%s shows the refusal line and stays signed out", async (_name, browser, verify) => {
    supportPasskeys();
    const root = await signIn();
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    if (verify !== null) api.current.on("POST", "/passkeys/signin/verify", verify);
    fake.gets.push(browser);
    await click(passkeyButton(root) as HTMLElement);
    expect(text(root.querySelector('[role="alert"]'))).toBe("Couldn't sign you in with a passkey. Try again, or use another way to sign in.");
    expect(assign).not.toHaveBeenCalled();
  });
});

// ---- SignIn's passkey autofill (TST-0205, ARC-0131) ------------------------------------------------------------------

const AUTOFILL = { ...ON, emailAuth: { password: false, code: true, link: false, signUp: false }, emailDelivery: true };
const AUTOFILL_BODY = '{"conditional":true}';
const optionBodies = (): (string | undefined)[] => api.current.calls.filter((call) => call.path === "/passkeys/signin/options").map((call) => call.body);
const emailField = (root: ParentNode): HTMLInputElement => root.querySelector<HTMLInputElement>("[data-evo-email-form] input[name=email]") as HTMLInputElement;

/** Autofill's options and a browser request the test settles later. */
function autofillRequest(): ReturnType<typeof held> {
  api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
  const request = held();
  fake.gets.push(request.promise);
  return request;
}

/** Records, for each request the card sends from now, whether autofill's first request had been aborted by then. */
function abortedWhenSent(): { path: string; aborted: boolean | undefined }[] {
  const seen: { path: string; aborted: boolean | undefined }[] = [];
  const inner = api.current.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ path: String(input).slice(CONFIG.basePath.length), aborted: fake.getRequests[0]?.signal?.aborted });
    return inner(input, init);
  });
  return seen;
}

async function typeAddress(field: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

describe("SignIn's passkey autofill on the email field", () => {
  it("the field's autocomplete is \"email webauthn\", and with passkeys on and a browser that can, it asks with { conditional: true } and mediation conditional", async () => {
    supportPasskeys(true);
    autofillRequest();
    const root = await signIn(AUTOFILL);
    expect(emailField(root).getAttribute("autocomplete")).toBe("email webauthn");
    expect(optionBodies()).toEqual([AUTOFILL_BODY]);
    expect(fake.getRequests.map((request) => request.mediation)).toEqual(["conditional"]);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(text(passkeyButton(root))).toBe("Sign in with a passkey");
  });

  it("does not run with passkeys off, without an email field, or in a browser that cannot", async () => {
    supportPasskeys(true);
    const off = await signIn({ ...AUTOFILL, passkeys: false });
    expect(emailField(off).getAttribute("autocomplete")).toBe("email webauthn");
    const noField = await signIn({ ...ON, emailAuth: { password: false, code: false, link: false, signUp: false } });
    expect(noField.querySelector("input[name=email]")).toBeNull();
    expect(passkeyButton(noField)).toBeDefined();
    supportPasskeys(false);
    await signIn(AUTOFILL);
    expect(optionBodies()).toEqual([]);
    expect(fake.getRequests).toEqual([]);
  });

  it("does not run while a second step is on screen", async () => {
    supportPasskeys(true);
    locate("/sign-in?evo_step=second_factor");
    api.current.on("GET", "/signin/second-factor", ok({ step: "verify", methods: ["authenticator", "passkey"], expiresAt: NOW + 600_000, account: "a•••@example.test" }));
    const root = await signIn({ ...AUTOFILL, secondFactor: { enabled: true, required: false } });
    expect(text(root.querySelector("h2"))).toBe(en.secondStepTitle);
    expect(optionBodies()).toEqual([]);
  });

  it("a picked passkey is verified and lands where the passkey button lands", async () => {
    supportPasskeys(true);
    const request = autofillRequest();
    api.current.on("POST", "/passkeys/signin/verify", ok({ accessToken: "token-new", expiresAt: NOW + 900_000 }));
    await signIn(AUTOFILL, "/notes?x=1");
    await act(async () => request.resolve(assertion()));
    await settle();
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/signin/options", "/passkeys/signin/verify"]);
    expect(assign.mock.calls).toEqual([["/notes?x=1"]]);
  });

  it("a refusal shows the passkey refusal line and autofill starts again quietly", async () => {
    supportPasskeys(true);
    const first = autofillRequest();
    api.current.on("POST", "/passkeys/signin/verify", refused(400, "invalid_request"));
    const root = await signIn(AUTOFILL);
    autofillRequest();
    await act(async () => first.resolve(assertion()));
    await settle();
    expect(text(root.querySelector('[role="alert"]'))).toBe("Couldn't sign you in with a passkey. Try again, or use another way to sign in.");
    expect(optionBodies()).toEqual([AUTOFILL_BODY, AUTOFILL_BODY]);
    expect(fake.getRequests[1]?.signal?.aborted).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("the passkey button aborts autofill before its own options, and autofill starts again after a cancelled prompt", async () => {
    supportPasskeys(true);
    autofillRequest();
    const root = await signIn(AUTOFILL);
    const seen = abortedWhenSent();
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    autofillRequest();
    await click(passkeyButton(root) as HTMLElement);
    expect(seen[0]).toEqual({ path: "/passkeys/signin/options", aborted: true });
    expect(optionBodies()).toEqual([AUTOFILL_BODY, undefined, AUTOFILL_BODY]);
    expect(fake.getRequests.map((request) => request.mediation)).toEqual(["conditional", undefined, "conditional"]);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("the address's Continue aborts autofill before it asks for the code, and the code step runs none", async () => {
    supportPasskeys(true);
    autofillRequest();
    const root = await signIn(AUTOFILL);
    const seen = abortedWhenSent();
    api.current.on("POST", "/email/sign-in/code", ok({ sent: true }));
    await typeAddress(emailField(root), "ada@example.test");
    await click(root.querySelector("[data-evo-email-form] button[type=submit]"));
    expect(seen).toEqual([{ path: "/email/sign-in/code", aborted: true }]);
    expect(root.querySelector("input[autocomplete=one-time-code]")).not.toBeNull();
    expect(optionBodies()).toEqual([AUTOFILL_BODY]);
  });

  it("Continue with a malformed address, pressed from the focused field, leaves autofill running", async () => {
    supportPasskeys(true);
    autofillRequest();
    const root = await signIn(AUTOFILL);
    const field = emailField(root);
    await act(async () => field.focus());
    await typeAddress(field, "ada@");
    await act(async () => {
      root.querySelector("[data-evo-email-form]")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(fake.getRequests.length).toBe(1);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(false);
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/signin/options"]);
  });

  it("a provider's button aborts autofill before it leaves", async () => {
    supportPasskeys(true);
    autofillRequest();
    const root = await signIn(AUTOFILL);
    await click([...root.querySelectorAll<HTMLButtonElement>("button.evo-provider-button")].find((button) => text(button) === "Sign in with GitHub") as HTMLElement);
    expect(fake.getRequests[0]?.signal?.aborted).toBe(true);
    expect(assign.mock.calls).toEqual([["/api/auth/github/start?redirect=%2F"]]);
  });
});

// ---- SignIn on a hub's sign-in page ------------------------------------------------------------------------------------

const AUTHORIZE = "/auth/oidc/authorize?client_id=http%3A%2F%2Flocalhost%3A3000&state=s1";
const hubLink = (query: string): string => `/sign-in?${query}`;
const back = `redirect=${encodeURIComponent(AUTHORIZE)}`;

async function hubPage(path: string, signedIn: boolean, config = ON): Promise<HTMLElement> {
  locate(path);
  const context = signedIn ? makeContext({ publicConfig: config }) : makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, publicConfig: config });
  const tab = await mountWith(context.value, () => createElement(SignIn));
  await settle();
  return tab.container;
}

describe("SignIn and the hub chooser's link", () => {
  it("signed out with ?redirect: a passkey sign-in goes to that path with a full-page navigation", async () => {
    supportPasskeys();
    const root = await hubPage(hubLink(back), false);
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/passkeys/signin/verify", ok({ accessToken: "token-new", expiresAt: NOW + 900_000 }));
    fake.gets.push(assertion());
    await click(passkeyButton(root) as HTMLElement);
    expect(assign.mock.calls).toEqual([[AUTHORIZE]]);
  });

  it.each([
    ["an absolute address", "https://evil.example/auth/oidc/authorize"],
    ["a protocol-relative address", "//evil.example/x"],
    ["a backslash path", "/\\evil.example"],
  ])("ignores %s as redirect: the passkey sign-in lands on the page the user is on", async (_name, value) => {
    supportPasskeys();
    const path = hubLink(`redirect=${encodeURIComponent(value)}`);
    const root = await hubPage(path, false);
    api.current.on("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    api.current.on("POST", "/passkeys/signin/verify", ok({ accessToken: "token-new", expiresAt: NOW + 900_000 }));
    fake.gets.push(assertion());
    await click(passkeyButton(root) as HTMLElement);
    expect(assign.mock.calls).toEqual([[path]]);
  });

  it("intent=reverify, signed in: confirms with the passkey, never signs in, then goes to the redirect", async () => {
    supportPasskeys();
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
    fake.gets.push(assertion());
    await hubPage(hubLink(`intent=reverify&${back}`), true);
    expect(list(fake.getOptions[0]?.allowCredentials?.[0]?.id)).toEqual([251, 255, 191, 1, 2, 3]);
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/reverify/options", "/passkeys/reverify/verify"]);
    expect(assign.mock.calls).toEqual([[AUTHORIZE]]);
  });

  it("intent=reverify, a cancelled prompt: no refusal line, Try again runs it again, Cancel goes back unconfirmed", async () => {
    supportPasskeys();
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS), ok(REVERIFY_OPTIONS));
    fake.gets.push(throws("NotAllowedError"), throws("NotAllowedError"));
    const root = await hubPage(hubLink(`intent=reverify&${back}`), true);
    expect(text(root.querySelector("h2"))).toBe("Confirm it's you");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    await click(buttonIn(root, "Try again"));
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/reverify/options", "/passkeys/reverify/options"]);
    await click(buttonIn(root, "Cancel"));
    expect(assign.mock.calls).toEqual([[AUTHORIZE]]);
  });

  it("intent=reverify, the server refuses: the refusal line, with Try again and Cancel", async () => {
    supportPasskeys();
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", refused(400, "invalid_request"));
    fake.gets.push(assertion());
    const root = await hubPage(hubLink(`intent=reverify&${back}`), true);
    expect(text(root.querySelector('[role="alert"]'))).toBe("Couldn't confirm it's you with a passkey. Try again.");
    expect(buttonIn(root, "Try again")).toBeDefined();
    expect(buttonIn(root, "Cancel")).toBeDefined();
    expect(assign).not.toHaveBeenCalled();
  });

  it("intent=reverify with nobody signed in goes to the redirect as it is, with nothing sent", async () => {
    supportPasskeys();
    await hubPage(hubLink(`intent=reverify&${back}`), false);
    expect(posts()).toEqual([]);
    expect(assign.mock.calls).toEqual([[AUTHORIZE]]);
  });

  it("intent=reverify with a redirect the rule refuses is ignored: a signed-in person sees nothing and nothing runs", async () => {
    supportPasskeys();
    const root = await hubPage(hubLink(`intent=reverify&redirect=${encodeURIComponent("https://evil.example/")}`), true);
    expect(root.innerHTML).toBe("");
    expect(posts()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });
});

// ---- the profile -----------------------------------------------------------------------------------------------------

async function profile(passkeys: readonly unknown[] = PASSKEYS, accounts: Parameters<typeof meReply>[0] = [{ provider: "github", login: "ada-lovelace" }], config = ON): Promise<HTMLElement> {
  api.current.on("GET", "/me", meReply(accounts));
  api.current.on("GET", "/sessions", sessionsReply([]));
  if (config.passkeys) api.current.on("GET", "/passkeys", ok({ passkeys }));
  const tab = await mountWith(makeContext({ publicConfig: config }).value, () => createElement(UserProfile));
  return tab.container;
}

const section = (root: HTMLElement): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>(".evo-section")].find((element) => text(element.querySelector("h3")) === "Passkeys");

describe("UserProfile's Passkeys section", () => {
  it("with passkeys off nothing changes: no section and no request for the list", async () => {
    supportPasskeys();
    const root = await profile([], undefined, CONFIG);
    expect(section(root)).toBeUndefined();
    expect(api.current.count("GET", "/passkeys")).toBe(0);
  });

  it("lists each passkey's name, when it was added, when it was last used, and Synced or This device only", async () => {
    supportPasskeys();
    const root = await profile();
    const rows = [...(section(root) as HTMLElement).querySelectorAll<HTMLElement>(".evo-passkey-row")];
    expect(rows.map((row) => text(row.querySelector(".evo-row-label")))).toEqual(["Work laptop", "Personal phone"]);
    expect(rows.map((row) => text(row.querySelector(".evo-passkey-badge")))).toEqual([
      "This device only. Works only on the device it was made on.",
      "Synced. Works on every device signed in to the same password manager.",
    ]);
    const dates = rows.map((row) => [...row.querySelectorAll("[data-evo-passkey-dates] > *")].map(text));
    expect(dates[0]?.[0]).toMatch(/^Added /);
    expect(dates[0]?.[1]).toMatch(/^Last used /);
    expect(dates[1]?.[1]).toBe("Never used");
    expect(buttonIn(root, "Rename Work laptop")).toBeDefined();
    expect(buttonIn(root, "Remove Personal phone")).toBeDefined();
  });

  it("holds Remove on the only way to sign in, with the line that says why", async () => {
    supportPasskeys();
    const root = await profile([PASSKEYS[0]], []);
    const remove = buttonIn(root, "Remove Work laptop");
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    expect(text(document.getElementById(remove.getAttribute("aria-describedby") as string))).toBe(
      "You can't remove your only way to sign in. Add another passkey or connect an account first.",
    );
    await click(remove);
    expect(dialog()).toBeNull();
  });

  it("counts a passkey as a way in: one account beside a passkey can be disconnected; no account shows its empty row", async () => {
    supportPasskeys();
    const one = await profile([PASSKEYS[0]]);
    expect(buttonIn(one, "Disconnect ada-lovelace on GitHub")).toBeDefined();
    const none = await profile([PASSKEYS[0]], []);
    expect(text(none.querySelector(".evo-account-row, [data-evo-quiet-row]"))).toBe("No linked accounts");
  });

  it("adds a passkey: the name offered from the browser's system, then options, the prompt with the bytes decoded by hand, and verify with the name and the credential", async () => {
    supportPasskeys();
    useAgent(WINDOWS);
    const root = await profile();
    api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS), ok(REGISTER_OPTIONS));
    await click(buttonIn(root, "Add a passkey"));
    const field = root.querySelector<HTMLInputElement>(".evo-passkey-field") as HTMLInputElement;
    expect(field.value).toBe("Passkey on Windows");
    expect(dialog()).toBeNull();
    api.current.on("POST", "/passkeys/register/verify", ok({ id: "pk_3" }));
    api.current.on("GET", "/passkeys", ok({ passkeys: [...PASSKEYS, { id: "pk_3", name: "Passkey on Windows", createdAt: NOW, lastUsedAt: null, synced: false }] }));
    fake.creates.push(registration());
    await click(buttonIn(root, "Continue"));
    const options = fake.createOptions[0] as PublicKeyCredentialCreationOptions;
    expect(list(options.challenge)).toEqual([...Array(32).keys()]);
    expect(new TextDecoder().decode(options.user.id as ArrayBuffer)).toBe("user_a");
    expect(options.excludeCredentials?.map((entry) => list(entry.id))).toEqual([[1, 2, 3]]);
    expect(options.pubKeyCredParams.map((entry) => entry.alg)).toEqual([-7, -257]);
    expect(posts().at(-1)).toEqual({
      path: "/passkeys/register/verify",
      body: {
        name: "Passkey on Windows",
        credential: {
          id: CREDENTIAL_ID_TEXT,
          rawId: CREDENTIAL_ID_TEXT,
          type: "public-key",
          response: { clientDataJSON: bytesToBase64url(new TextEncoder().encode('{"type":"webauthn.create"}')), attestationObject: "o2NmbXQ", transports: ["internal", "hybrid"] },
        },
      },
    });
    expect(text(section(root)?.querySelector('[role="status"]'))).toBe("Passkey added. You can sign in with it now.");
    expect(text(section(root)?.querySelector("[data-evo-fresh] .evo-row-label"))).toBe("Passkey on Windows");
    expect(fake.calls).toEqual([]);
  });

  it("offers 'Passkey' when the browser's system cannot be read, and sends the name the person edited", async () => {
    supportPasskeys();
    useAgent("ExampleTerminalClient/7.3");
    const root = await profile();
    api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS), ok(REGISTER_OPTIONS));
    await click(buttonIn(root, "Add a passkey"));
    const field = root.querySelector<HTMLInputElement>(".evo-passkey-field") as HTMLInputElement;
    expect(field.value).toBe("Passkey");
    const { act } = await import("react");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(field, "  Desk key  ");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    api.current.on("POST", "/passkeys/register/verify", { status: 400, body: { error: "invalid_request", reason: "passkey_name" } });
    fake.creates.push(registration());
    await click(buttonIn(root, "Continue"));
    expect(posts().at(-1)?.body).toMatchObject({ name: "Desk key" });
    expect(text(section(root)?.querySelector('[role="alert"]'))).toBe("Give the passkey a name of up to 64 characters, with no line breaks.");
  });

  it("a cancelled prompt while adding leaves the naming row with no error and sends nothing more", async () => {
    supportPasskeys();
    const root = await profile();
    api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS), ok(REGISTER_OPTIONS));
    await click(buttonIn(root, "Add a passkey"));
    fake.creates.push(throws("NotAllowedError"));
    await click(buttonIn(root, "Continue"));
    expect(section(root)?.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector(".evo-passkey-field")).not.toBeNull();
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/register/options", "/passkeys/register/options"]);
  });

  it.each([
    ["InvalidStateError", throws("InvalidStateError"), null, "This device already has a passkey for your account."],
    ["another browser error", throws("NotSupportedError"), null, "Couldn't add the passkey. Try again."],
    ["passkey_exists", registration(), { status: 400, body: { error: "invalid_request", reason: "passkey_exists" } }, "This passkey is already registered to an account."],
    ["passkey_limit", registration(), { status: 400, body: { error: "invalid_request", reason: "passkey_limit" } }, "You already have 20 passkeys. Remove one before adding another."],
  ] as const)("adding: %s gets its own line", async (_name, browser, verify, line) => {
    supportPasskeys();
    const root = await profile();
    api.current.on("POST", "/passkeys/register/options", ok(REGISTER_OPTIONS), ok(REGISTER_OPTIONS));
    await click(buttonIn(root, "Add a passkey"));
    if (verify !== null) api.current.on("POST", "/passkeys/register/verify", verify);
    fake.creates.push(browser);
    await click(buttonIn(root, "Continue"));
    expect(text(section(root)?.querySelector('[role="alert"]'))).toBe(line);
  });

  it("adding without a recent confirmation, with a passkey: the dialog offers it beside the provider, and confirming opens the naming row", async () => {
    supportPasskeys();
    const root = await profile();
    api.current.on("POST", "/passkeys/register/options", REVERIFY);
    await click(buttonIn(root, "Add a passkey"));
    const box = dialog() as HTMLElement;
    expect(text(box.querySelector("h2"))).toBe("Add a passkey");
    expect([...box.querySelectorAll("[data-evo-choices] .evo-provider-button")].map(text)).toEqual(["Use a passkey", "Continue with GitHub"]);
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
    fake.gets.push(assertion());
    await click(buttonIn(box, "Use a passkey"));
    expect(list(fake.getOptions[0]?.allowCredentials?.[0]?.id)).toEqual([251, 255, 191, 1, 2, 3]);
    expect(dialog()).toBeNull();
    expect(text(root.querySelector("[data-evo-confirmed]"))).toBe("Confirmed with a passkey");
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/register/options", "/passkeys/reverify/options", "/passkeys/reverify/verify"]);
  });

  it("adding without a recent confirmation and no passkey: the provider alone, through the pending-action round trip", async () => {
    supportPasskeys();
    locate("/account");
    const root = await profile([]);
    api.current.on("POST", "/passkeys/register/options", REVERIFY);
    await click(buttonIn(root, "Add a passkey"));
    const box = dialog() as HTMLElement;
    expect(box.querySelector("[data-evo-choices]")).toBeNull();
    expect(text(box.querySelector(".evo-dialog-body p"))).toBe("First you confirm it's you with GitHub. Then your browser asks you to create the passkey.");
    await click(buttonIn(box, "Continue with GitHub"));
    const entry = JSON.parse(sessionStorage.getItem(PROFILE_PENDING_KEY) as string) as Record<string, unknown>;
    expect(entry).toMatchObject({ me: "user_a", action: "passkey-add" });
    expect(assign.mock.calls).toEqual([[`/api/auth/github/start?intent=reverify&redirect=${encodeURIComponent(`/account?evo_reverified=profile-${entry.nonce as string}`)}`]]);
  });

  it("back from the provider to add: the naming row opens, and the browser's prompt waits for Continue", async () => {
    supportPasskeys();
    locate(`/account?${pendingReturn("passkey-add")}`);
    const root = await profile();
    expect(root.querySelector(".evo-passkey-field")).not.toBeNull();
    expect(text(root.querySelector("[data-evo-confirmed]"))).toBe("Confirmed with GitHub");
    expect(posts()).toEqual([]);
    expect(fake.createOptions).toEqual([]);
  });

  it("renames: POST /passkeys/rename with the id and the new name", async () => {
    supportPasskeys();
    const root = await profile();
    await click(buttonIn(root, "Rename Personal phone"));
    const field = root.querySelector<HTMLInputElement>(".evo-passkey-field") as HTMLInputElement;
    expect(field.value).toBe("Personal phone");
    api.current.on("POST", "/passkeys/rename", ok({ done: true }));
    api.current.on("GET", "/passkeys", ok({ passkeys: PASSKEYS }));
    await click(buttonIn(root, "Save"));
    expect(posts()).toEqual([{ path: "/passkeys/rename", body: { id: "pk_2", name: "Personal phone" } }]);
    expect(text(section(root)?.querySelector('[role="status"]'))).toBe("Passkey renamed.");
  });

  it("removes after its confirmation: POST /passkeys/remove with the id", async () => {
    supportPasskeys();
    const root = await profile();
    await click(buttonIn(root, "Remove Work laptop"));
    const box = dialog() as HTMLElement;
    expect(box.getAttribute("role")).toBe("alertdialog");
    expect(text(box.querySelector("h2"))).toBe("Remove “Work laptop”?");
    api.current.on("POST", "/passkeys/remove", ok({ done: true }));
    api.current.on("GET", "/passkeys", ok({ passkeys: [PASSKEYS[1]] }));
    // The removal signs the other devices out (review 14 section 16.2), so the session list is loaded again.
    api.current.on("GET", "/sessions", sessionsReply([]));
    await click(buttonIn(box, "Remove passkey"));
    expect(posts()).toEqual([{ path: "/passkeys/remove", body: { id: "pk_1" } }]);
    expect(dialog()).toBeNull();
    expect(api.current.count("GET", "/sessions")).toBe(2);
    expect(text(section(root)?.querySelector('[role="status"]'))).toBe("Passkey removed.");
  });

  it("a removal answered reverification_required offers the passkey; confirming with it sends the removal again", async () => {
    supportPasskeys();
    const root = await profile();
    await click(buttonIn(root, "Remove Work laptop"));
    api.current.on("POST", "/passkeys/remove", REVERIFY, ok({ done: true }));
    api.current.on("GET", "/sessions", sessionsReply([]));
    await click(buttonIn(dialog() as HTMLElement, "Remove passkey"));
    expect(text(dialog()?.querySelector("[data-evo-choices] p"))).toBe("Confirm it's you to continue.");
    expect(assign).not.toHaveBeenCalled();
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
    api.current.on("GET", "/passkeys", ok({ passkeys: [PASSKEYS[1]] }));
    fake.gets.push(assertion());
    await click(buttonIn(dialog() as HTMLElement, "Use a passkey"));
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/remove", "/passkeys/reverify/options", "/passkeys/reverify/verify", "/passkeys/remove"]);
    expect(dialog()).toBeNull();
  });

  it("a cancelled passkey confirmation returns the dialog to its choices with no error", async () => {
    supportPasskeys();
    const root = await profile();
    await click(buttonIn(root, "Remove Work laptop"));
    api.current.on("POST", "/passkeys/remove", REVERIFY);
    await click(buttonIn(dialog() as HTMLElement, "Remove passkey"));
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    fake.gets.push(throws("NotAllowedError"));
    await click(buttonIn(dialog() as HTMLElement, "Use a passkey"));
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    expect(text(buttonIn(dialog() as HTMLElement, "Use a passkey"))).toBe("Use a passkey");
    expect(posts().map((call) => call.path)).toEqual(["/passkeys/remove", "/passkeys/reverify/options"]);
  });
});

describe("the confirm-identity choices on the other confirmed actions", () => {
  it("deleting the account, with a passkey: offered beside the provider, and a passkey confirmation sends the delete again", async () => {
    supportPasskeys();
    const root = await profile();
    await click(root.querySelector("button.evo-delete-button"));
    api.current.on("POST", "/account/delete", REVERIFY, ok({ done: true }));
    await click(buttonIn(dialog() as HTMLElement, "Delete my account"));
    expect([...(dialog() as HTMLElement).querySelectorAll("[data-evo-choices] .evo-provider-button")].map(text)).toEqual(["Use a passkey", "Continue with GitHub"]);
    expect(assign).not.toHaveBeenCalled();
    api.current.on("POST", "/passkeys/reverify/options", ok(REVERIFY_OPTIONS));
    api.current.on("POST", "/passkeys/reverify/verify", ok({ done: true }));
    fake.gets.push(assertion());
    await click(buttonIn(dialog() as HTMLElement, "Use a passkey"));
    expect(posts().map((call) => call.path)).toEqual(["/account/delete", "/passkeys/reverify/options", "/passkeys/reverify/verify", "/account/delete"]);
    expect(assign.mock.calls).toEqual([[CONFIG.afterSignOutUrl]]);
  });

  it("deleting the account with no passkey keeps the provider-only path", async () => {
    supportPasskeys();
    locate("/account");
    const root = await profile([]);
    await click(root.querySelector("button.evo-delete-button"));
    api.current.on("POST", "/account/delete", REVERIFY);
    await click(buttonIn(dialog() as HTMLElement, "Delete my account"));
    expect(dialog()?.querySelector("[data-evo-choices]")).toBeNull();
    expect(String(assign.mock.calls[0]?.[0])).toMatch(/^\/api\/auth\/github\/start\?intent=reverify&redirect=/);
  });

  it("a browser without passkey support keeps the provider-only path even when the user has one", async () => {
    removePasskeys();
    locate("/account");
    const root = await profile();
    await click(root.querySelector("button.evo-delete-button"));
    api.current.on("POST", "/account/delete", REVERIFY);
    await click(buttonIn(dialog() as HTMLElement, "Delete my account"));
    expect(dialog()?.querySelector("[data-evo-choices]")).toBeNull();
    expect(assign).toHaveBeenCalledTimes(1);
  });
});

// ---- the hook and the encoding ---------------------------------------------------------------------------------------

describe("usePasskeys", () => {
  it("gives the list, and with passkeys off loads nothing and refuses every action without a request", async () => {
    api.current.on("GET", "/passkeys", ok({ passkeys: PASSKEYS }));
    const on = await mountHook(makeContext({ publicConfig: ON }).value, usePasskeys);
    await settle();
    expect(on.last().isLoaded).toBe(true);
    expect(on.last().passkeys.map((entry) => entry.name)).toEqual(["Work laptop", "Personal phone"]);

    const off = await mountHook(makeContext({ publicConfig: CONFIG }).value, usePasskeys);
    expect(off.last().passkeys).toEqual([]);
    expect(await off.last().remove("pk_1")).toEqual({ ok: false, error: "refused" });
    expect(await off.last().reverify()).toEqual({ ok: false, error: "refused" });
    expect(api.current.count("GET", "/passkeys")).toBe(1);
    expect(posts()).toEqual([]);
  });

  it("a malformed list is a failed load", async () => {
    api.current.on("GET", "/passkeys", ok({ passkeys: [{ id: "pk_1", name: "x", createdAt: NOW, lastUsedAt: "yesterday", synced: true }] }));
    const tab = await mountHook(makeContext({ publicConfig: ON }).value, usePasskeys);
    await settle();
    expect(tab.last().failed).toBe(true);
    expect(tab.last().passkeys).toEqual([]);
  });
});

describe("base64url by hand", () => {
  it("round-trips every length and the - and _ characters, and refuses text outside the alphabet", () => {
    for (let length = 0; length < 70; length++) {
      const input = Uint8Array.from({ length }, (_, i) => (i * 37 + length) & 0xff);
      const encoded = bytesToBase64url(input);
      expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/);
      expect(list(base64urlToBytes(encoded) as Uint8Array)).toEqual([...input]);
    }
    expect(bytesToBase64url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
    expect(base64urlToBytes("a+b/")).toBeNull();
    expect(base64urlToBytes("abcde")).toBeNull();
    expect(base64urlToBytes("YQ==")).toBeNull();
  });
});

// ---- passkey sign-up (TST-0202) -------------------------------------------------------------------------------------

const ADA = "ada@example.test";
const SIGN_UP_TOKEN = "T".repeat(43);
const SIGN_UP_OPTIONS = { ...REGISTER_OPTIONS, user: { id: "QUJDREVGR0hJSktMTU5PUFFSU1RVVg", name: ADA, displayName: "ada" }, excludeCredentials: [] };
const signUpReason = (value: string) => ({ status: 400, body: { error: "invalid_request", reason: value } });
const SIGNED_UP = ok({ accessToken: "a.b.c", expiresAt: NOW });

/** A public config with sign-up on, passkey sign-up as given, and passwords as given. */
function signUpConfig(passkeySignUp: boolean | undefined, password = false, extra: Record<string, unknown> = {}) {
  const base = { ...CONFIG, passkeys: true, emailAuth: { password, code: true, link: true, signUp: true }, ...extra };
  if (passkeySignUp === undefined) {
    const { passkeySignUp: _absent, ...without } = base as typeof base & { passkeySignUp?: boolean };
    return without as typeof CONFIG;
  }
  return { ...base, passkeySignUp } as typeof CONFIG;
}

async function signUpCard(config: typeof CONFIG): Promise<HTMLElement> {
  const tab = await mountWith(makeContext({ isSignedIn: false, userId: null, sessionId: null, user: null, publicConfig: config }).value, () => createElement(SignUp));
  return tab.container;
}

async function typeInto(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("typeInto: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** S1 to S2: the address typed and "Continue with a passkey" pressed, with start answering `reply`. */
async function toCode(root: HTMLElement, reply = ok({ sent: true })): Promise<void> {
  api.current.on("POST", "/passkeys/sign-up/start", reply);
  await typeInto(root.querySelector("input[type=email]"), ADA);
  await click(buttonIn(root, "Continue with a passkey"));
}

/** S2 to S3: the code typed and Continue pressed, with options answering `reply`. */
async function toName(root: HTMLElement, reply = ok(SIGN_UP_OPTIONS)): Promise<void> {
  api.current.on("POST", "/passkeys/sign-up/options", reply);
  await typeInto(root.querySelector("input[autocomplete=one-time-code]"), "482913");
  await click(root.querySelector("[data-evo-code-form] button[type=submit]"));
}

const refusalLine = (root: HTMLElement): string => text(root.querySelector("[data-evo-refusal]"));
const title = (root: HTMLElement): string => text(root.querySelector("h2"));

describe("Passkey sign-up's card (S1 to S4)", () => {
  it("shows while (password || passkeySignUp) && signUp, with passkeySignUp true, false and absent, and SignIn's Create an account with it", async () => {
    supportPasskeys();
    for (const [passkeySignUp, password, shown] of [
      [true, false, true],
      [false, false, false],
      [undefined, false, false],
      [true, true, true],
      [false, true, true],
    ] as const) {
      const root = await signUpCard(signUpConfig(passkeySignUp, password));
      expect(root.innerHTML === "", `${passkeySignUp} ${password}`).toBe(!shown);
      const signInRoot = await signIn(signUpConfig(passkeySignUp, password));
      expect(text(signInRoot).includes("Create an account"), `${passkeySignUp} ${password}`).toBe(shown);
    }
    expect((await signUpCard(signUpConfig(true, false, { emailAuth: { password: false, code: true, link: true, signUp: false } }))).innerHTML).toBe("");
  });

  it("S1: the passkey-only and the with-password ledes, with and without an app name, the hint, and start posted with { email }", async () => {
    supportPasskeys();
    expect(text(await signUpCard(signUpConfig(true)))).toContain("Sign up with your email address and a passkey.");
    expect(text(await signUpCard(signUpConfig(true, false, { appName: "Notes" })))).toContain("Sign up for Notes with your email address and a passkey.");
    expect(text(await signUpCard(signUpConfig(true, true)))).toContain("Sign up with your email address.");
    const root = await signUpCard(signUpConfig(true, true, { appName: "Notes" }));
    expect(title(root)).toBe("Create an account");
    expect(text(root)).toContain("Sign up for Notes with your email address.");
    expect(text(root.querySelector("[data-evo-hint]"))).toBe("A passkey lets you sign in with your fingerprint, face or screen lock. There's no password to remember.");
    expect(text(root.querySelector("label"))).toBe("Email address");
    await toCode(root);
    expect(posts()).toEqual([{ path: "/passkeys/sign-up/start", body: { email: ADA } }]);
  });

  it("S1's address refusal, and a rate limit with the wait in whole minutes", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true));
    await toCode(root, signUpReason("email_address"));
    expect(text(root)).toContain(en.emailInvalid);
    await toCode(root, { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "150" } });
    expect(refusalLine(root)).toBe("Too many requests. Wait 3 minutes, then try again.");
  });

  it("S2: the sent line with the address, the link line only while emailAuth.link is on, and each refusal", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true));
    await toCode(root);
    expect(title(root)).toBe("Check your email");
    expect(text(root.querySelector("[data-evo-lede]"))).toBe(`We sent a code to ${ADA}. Enter it to continue creating your account. It works for 10 minutes.`);
    expect(text(root.querySelector("[data-evo-hint]"))).toBe("The email also holds a link. Opening it in this browser works too.");
    expect(text(root.querySelector("[data-evo-code-form] button[type=submit]"))).toBe("Continue");
    expect(text(root)).toContain("Send a new code");
    expect(text(root)).toContain("Use a different address");
    await toName(root, signUpReason("wrong_code"));
    expect(text(root.querySelector("[data-evo-error]"))).toBe("That code isn't right. Check it and try again.");
    await toName(root, signUpReason("too_many_attempts"));
    expect(refusalLine(root)).toBe(en.emailCodeVoid);
    expect(posts().at(-1)).toEqual({ path: "/passkeys/sign-up/options", body: { code: "482913" } });

    const noLink = await signUpCard(signUpConfig(true, false, { emailAuth: { password: false, code: true, link: false, signUp: true } }));
    await toCode(noLink);
    expect(noLink.querySelector("[data-evo-hint]")).toBeNull();
    api.current.on("POST", "/passkeys/sign-up/start", { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "60" } });
    await click(buttonIn(noLink, "Send a new code"));
    expect(refusalLine(noLink)).toBe("Too many requests. Wait 1 minutes, then try again.");
    await toName(noLink, signUpReason("challenge_expired"));
    expect(refusalLine(noLink)).toBe(en.emailCodeExpired);
  });

  it("S3 and S4: the title, body, default name, hint; the name checked before options; fresh options with {} before create(); then the redirect", async () => {
    supportPasskeys();
    useAgent(WINDOWS);
    const root = await signUpCard(signUpConfig(true));
    await toCode(root);
    await toName(root);
    expect(title(root)).toBe("Create your passkey");
    expect(text(root)).toContain("Your address is confirmed. Name your passkey, then your browser asks you to create it.");
    const field = root.querySelector<HTMLInputElement>("[data-evo-passkey-form] input");
    expect([text(root.querySelector("[data-evo-passkey-form] label")), field?.value]).toEqual(["Name your new passkey", "Passkey on Windows"]);
    expect(text(root)).toContain("Only you see this name.");

    const before = api.current.calls.length;
    await typeInto(field as HTMLInputElement, "bad\u0007name");
    await click(buttonIn(root, "Create passkey"));
    expect(refusalLine(root)).toBe(en.passkeyNameRefused);
    expect(api.current.calls.length).toBe(before);

    await typeInto(field as HTMLInputElement, "Laptop");
    const pending = held();
    fake.creates.push(pending.promise);
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS));
    api.current.on("POST", "/passkeys/sign-up/verify", SIGNED_UP);
    await click(buttonIn(root, "Create passkey"));
    // S4 while the browser asks.
    expect(text(root)).toContain("Waiting for your passkey…");
    expect(text(root)).toContain("Your browser is asking for your passkey. Use your fingerprint, face or screen lock to continue.");
    expect(posts().at(-1)).toEqual({ path: "/passkeys/sign-up/options", body: {} });
    expect(list(fake.createOptions.at(-1)?.user.id)).toEqual([..."ABCDEFGHIJKLMNOPQRSTUV"].map((character) => character.charCodeAt(0)));
    pending.resolve(registration());
    await settle();
    expect(posts().at(-1)).toMatchObject({ path: "/passkeys/sign-up/verify", body: { name: "Laptop", credential: { rawId: CREDENTIAL_ID_TEXT } } });
    expect(assign).toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });

  it("a cancelled prompt goes back to S3 quietly, and the next press fetches fresh options", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true));
    await toCode(root);
    await toName(root);
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS), ok(SIGN_UP_OPTIONS));
    fake.creates.push(throws("NotAllowedError"));
    await click(buttonIn(root, "Create passkey"));
    expect([title(root), root.querySelector("[data-evo-refusal]")]).toEqual(["Create your passkey", null]);
    fake.creates.push(registration());
    api.current.on("POST", "/passkeys/sign-up/verify", SIGNED_UP);
    await click(buttonIn(root, "Create passkey"));
    expect(posts().filter((call) => call.path === "/passkeys/sign-up/options").map((call) => call.body)).toEqual([{ code: "482913" }, {}, {}]);
    expect(assign).toHaveBeenCalled();
  });

  it("after passkey_failed it fetches fresh options once more and tries again, then shows the generic refusal", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true));
    await toCode(root);
    await toName(root);
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS), ok(SIGN_UP_OPTIONS));
    api.current.on("POST", "/passkeys/sign-up/verify", signUpReason("passkey_failed"), signUpReason("passkey_failed"));
    fake.creates.push(registration(), registration());
    await click(buttonIn(root, "Create passkey"));
    expect(api.current.count("POST", "/passkeys/sign-up/verify")).toBe(2);
    expect(refusalLine(root)).toBe("Couldn't create your passkey. Try again.");
    // passkey_exists is S3's generic refusal too, with no second try.
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS));
    api.current.on("POST", "/passkeys/sign-up/verify", signUpReason("passkey_exists"));
    fake.creates.push(registration());
    await click(buttonIn(root, "Create passkey"));
    expect([api.current.count("POST", "/passkeys/sign-up/verify"), refusalLine(root)]).toEqual([3, "Couldn't create your passkey. Try again."]);
  });

  it("address_taken shows its line with Sign in instead; an expired sign-up shows its line with Start again, back to S1", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true));
    await toCode(root);
    await toName(root);
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS));
    api.current.on("POST", "/passkeys/sign-up/verify", signUpReason("address_taken"));
    fake.creates.push(registration());
    await click(buttonIn(root, "Create passkey"));
    expect(refusalLine(root)).toBe("This address already has an account.");
    await click(buttonIn(root, "Sign in instead"));
    expect(assign).toHaveBeenCalledWith("/sign-in");

    const again = await signUpCard(signUpConfig(true));
    await toCode(again);
    await toName(again);
    api.current.on("POST", "/passkeys/sign-up/options", signUpReason("challenge_expired"));
    await click(buttonIn(again, "Create passkey"));
    expect(refusalLine(again)).toBe("This sign-up has expired.");
    await click(buttonIn(again, "Start again"));
    expect(text(again)).toContain("Continue with a passkey");
  });

  it("Use a password instead and Use a passkey instead switch between the two, keeping the address", async () => {
    supportPasskeys();
    const root = await signUpCard(signUpConfig(true, true));
    await typeInto(root.querySelector("input[type=email]"), ADA);
    await click(buttonIn(root, "Use a password instead"));
    expect(root.querySelector("input[autocomplete=new-password]")).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>("input[type=email]")?.value).toBe(ADA);
    await click(buttonIn(root, "Use a passkey instead"));
    expect(root.querySelector("input[autocomplete=new-password]")).toBeNull();
    expect(root.querySelector<HTMLInputElement>("input[type=email]")?.value).toBe(ADA);
  });
});

describe("Passkey sign-up's link landing", () => {
  it("takes evo_passkey_sign_up out of the address bar, names the remembered address, posts { token } on Continue and opens S3", async () => {
    supportPasskeys();
    rememberAddress(ADA);
    locate(`/sign-in?x=1&evo_passkey_sign_up=${SIGN_UP_TOKEN}`);
    const root = await signIn(signUpConfig(true));
    expect(window.location.search).toBe("?x=1");
    expect(title(root)).toBe("Finish creating your account");
    expect(text(root)).toContain(`Continue to confirm ${ADA} and create your passkey.`);
    expect(api.current.calls).toEqual([]);
    api.current.on("POST", "/passkeys/sign-up/options", ok(SIGN_UP_OPTIONS));
    await click(buttonIn(root, "Continue"));
    expect(posts()).toEqual([{ path: "/passkeys/sign-up/options", body: { token: SIGN_UP_TOKEN } }]);
    expect(title(root)).toBe("Create your passkey");
  });

  it("without the address, in another browser, and for a dead link", async () => {
    supportPasskeys();
    locate(`/sign-in?evo_passkey_sign_up=${SIGN_UP_TOKEN}`);
    const other = await signIn(signUpConfig(true));
    expect(text(other)).toContain("Continue to confirm your address and create your passkey.");
    api.current.on("POST", "/passkeys/sign-up/options", signUpReason("email_other_browser"));
    await click(buttonIn(other, "Continue"));
    expect(title(other)).toBe(en.emailLinkOtherTitle);

    locate(`/sign-in?evo_passkey_sign_up=${SIGN_UP_TOKEN}`);
    const dead = await signIn(signUpConfig(true));
    api.current.on("POST", "/passkeys/sign-up/options", { status: 400, body: { error: "invalid_request" } });
    await click(buttonIn(dead, "Continue"));
    expect([title(dead), text(dead).includes(en.emailLinkDeadBody)]).toEqual([en.emailLinkDeadTitle, true]);
  });
});

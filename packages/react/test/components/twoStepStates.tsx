// TST-0193's states (REQ-0189, REQ-0190; PRD/mockups/REQ-0189.html and REQ-0190.html): every state of SignIn's second
// step and set-up during sign-in, UserProfile's Two-step sign-in section with its dialogs, and the confirm-identity
// dialog useReverification opens, rendered one by one for the scans every component's states pass (no style attribute
// or inline script, classNames beside every default, every visible string from the localization).
//
// What the server sends is in the user's script or in digits (the address, the app's name, the key, the codes), so no
// Latin letter of it is taken for a hard-coded string. The key is base32 in its digits only, an obviously made-up one.

import { type ReactNode, act, createElement } from "react";
import { vi } from "vitest";

import { SignIn, UserProfile } from "../../src/components/index.js";
import { useReverification } from "../../src/index.js";
import { type Localization, defaultLocalization as en } from "../../src/localization/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { mountProvided } from "../hooks/harness.js";
import { makeToken, signedIn } from "../provider/fakes.js";
import { EP_APP, EP_EMAIL, passwordTried, resetTried, withPassword } from "./emailPasswordStates.js";
import type { Rendered, StateData } from "./states.js";
import { type ApiReply, NOW, SID_1, UA_CHROME_WINDOWS, api, click, makeContext, mountWith, ok, refused, sessionsReply, settle } from "./setup.js";
import { SIGN_IN_OPTIONS, fake, held, supportPasskeys } from "./webauthn.js";

const SECOND_FACTOR = { enabled: true, required: false } as const;
const MASKED = "п•••@пример.рф";
const VERIFY = { step: "verify", methods: ["authenticator", "backup_code"], expiresAt: NOW + 600_000, account: MASKED } as const;
const WITH_PASSKEY = { ...VERIFY, methods: ["authenticator", "backup_code", "passkey"] } as const;
const PASSKEY_ONLY = { ...VERIFY, methods: ["passkey"] } as const;
const SET_UP = { step: "set_up", methods: ["authenticator"], expiresAt: NOW + 600_000, account: MASKED } as const;
const DIGIT_KEY = "2345672345672345";
const URI = `otpauth://totp/${encodeURIComponent(EP_APP)}:${encodeURIComponent(EP_EMAIL)}?issuer=${encodeURIComponent(EP_APP)}`;
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><path d="M4 4h1v1H4z"/></svg>';
const STARTED = ok({ secret: DIGIT_KEY, uri: URI, qrSvg: QR });
const CODES = ["10234-56789", "21345-67890", "32456-78901", "43567-89012", "54678-90123", "65789-01234", "76890-12345", "87901-23456", "98012-34567", "09123-45678"];
const CODE = "654321";
const SIGNED_IN = ok({ accessToken: "a.b.c", expiresAt: NOW + 900_000, redirect: "/" });
const REVERIFIED = ok({ done: true, accessToken: "a.b.c", expiresAt: NOW + 300_000 });
const NEEDS_CONFIRMING = refused(403, "reverification_required");
const FAILED = refused(500, "server_error");
const reason = (value: string): ApiReply => ({ status: 400, body: { error: "invalid_request", reason: value } });

/** The string a key shows with the data's localization: the marker in the localization scan, English otherwise. */
const t = (data: StateData, key: keyof Localization): string => (data.localization?.[key] as string | undefined) ?? en[key];

const q = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`twoStepStates: no ${selector}`);
  return found;
};

const button = (root: ParentNode, label: string): HTMLElement => {
  const found = [...root.querySelectorAll<HTMLElement>("button")].find((element) => (element.textContent ?? "").includes(label));
  if (found === undefined) throw new Error(`twoStepStates: no button ${label}`);
  return found;
};

const choice = (root: ParentNode, index: number): HTMLElement => root.querySelectorAll<HTMLElement>("dialog[open] [data-evo-choices] .evo-provider-button")[index] as HTMLElement;

async function typeInto(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("twoStepStates: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** fetch answering a 429 with Retry-After, which the shared fake does not set. */
function retryAfter(seconds: number): void {
  const inner = api.current.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await inner(input, init);
    if (response.status !== 429) return response;
    return new Response(await response.text(), { status: 429, headers: { "Retry-After": String(seconds) } });
  });
}

const answer = (method: "GET" | "POST", path: string, reply: ApiReply | "hold"): void => {
  if (reply === "hold") api.current.hold(method, path);
  else api.current.on(method, path, reply);
};

// ---- SignIn --------------------------------------------------------------------------------------------------------

const signInData = (data: StateData, email = true): StateData => withPassword(data, {}, { secondFactor: SECOND_FACTOR, appName: EP_APP, emailDelivery: email });

/** The password step answered with this pending step: SignIn shows it with no second request. */
const step = (data: StateData, pending: unknown = VERIFY, email = true): Promise<Rendered> => passwordTried(signInData(data, email), ok({ secondFactor: pending }));

const codeInput = (root: ParentNode): Element | null => root.querySelector("[data-evo-code-form] input");
const submitCode = (root: ParentNode): Promise<void> => click(q(root, "[data-evo-code-form] button[type=submit]"));

async function stepAnswered(data: StateData, reply: ApiReply, pending: unknown = VERIFY): Promise<Rendered> {
  const tab = await step(data, pending);
  await typeInto(codeInput(tab.container), "123456");
  answer("POST", "/signin/second-factor/verify", reply);
  await submitCode(tab.container);
  return tab;
}

async function backupCode(data: StateData, email: boolean): Promise<Rendered> {
  const tab = await step(data, VERIFY, email);
  await click(button(tab.container, t(data, "useBackupCode")));
  return tab;
}

async function setUpAtSignIn(data: StateData): Promise<Rendered> {
  answer("POST", "/second-factor/totp/start", STARTED);
  return step(data, SET_UP);
}

async function setUpConfirmed(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const tab = await setUpAtSignIn(data);
  await typeInto(q(tab.container, "[data-evo-setup] input"), CODE);
  answer("POST", "/second-factor/totp/confirm", reply);
  await click(q(tab.container, "[data-evo-setup-form] button[type=submit]"));
  return tab;
}

const codesAtSignIn = (data: StateData): Promise<Rendered> =>
  setUpConfirmed(data, ok({ enabled: true, backupCodes: CODES, accessToken: "a.b.c", expiresAt: NOW + 900_000, redirect: "/" }));

/** Presses "Download as .txt" and shows the file it makes beside the codes, so its text is scanned as the screen is. */
async function withDownloadedFile(tab: Rendered, data: StateData): Promise<Rendered> {
  let file: Blob | undefined;
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const follow = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = (blob: Blob | MediaSource): string => {
    file = blob as Blob;
    return "blob:file";
  };
  URL.revokeObjectURL = (): void => undefined;
  HTMLAnchorElement.prototype.click = function (): void {};
  try {
    await click(button(tab.container, t(data, "codesDownload")));
  } finally {
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    HTMLAnchorElement.prototype.click = follow;
  }
  if (file === undefined) throw new Error("twoStepStates: no file was made");
  const shown = document.createElement("pre");
  shown.textContent = await file.text();
  tab.container.append(shown);
  return tab;
}

// ---- UserProfile ---------------------------------------------------------------------------------------------------

const ON = { authenticator: true, backupCodesRemaining: 8, enabledAt: NOW - 86_400_000 * 20 };
const OFF = { authenticator: false, backupCodesRemaining: 0 };

function profileConfig(data: StateData, required = false, passkeys = false): PublicConfig {
  return { ...data.config, appName: EP_APP, secondFactor: { enabled: true, required }, passkeys, emailDelivery: true };
}

/** GET /me with the second factor given, and the sessions; queued for the first load and for a reload. */
function queueProfile(data: StateData, secondFactor: unknown): void {
  const provider = data.config.providers[0]?.id ?? "github";
  api.current.on(
    "GET",
    "/me",
    ok({
      user: { id: data.userId ?? "user_a", displayName: data.name, avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 },
      accounts: [{ provider, providerUserId: `${provider}-1`, login: data.login, linkedAt: NOW - 86_400_000 * 300 }],
      session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
      secondFactor,
    }),
  );
  api.current.on("GET", "/sessions", sessionsReply([{ id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true }]));
}

async function profile(data: StateData, secondFactor: unknown, required = false, passkey = false): Promise<Rendered> {
  queueProfile(data, secondFactor);
  if (passkey) {
    supportPasskeys();
    const name = data.passkeyNames?.[0] ?? "MacBook at home";
    api.current.on("GET", "/passkeys", ok({ passkeys: [{ id: "pk_home", name, createdAt: NOW - 86_400_000, lastUsedAt: null, synced: true }] }));
  }
  const user = { id: data.userId ?? "user_a", name: data.name, picture: null };
  const context = makeContext({ userId: user.id, user, publicConfig: profileConfig(data, required, passkey), appearance: data.appearance, localization: data.localization });
  return mountWith(context.value, () => createElement(UserProfile));
}

// The profile has one of each of these controls, so they are looked for in the whole profile.
const section = (tab: Rendered): HTMLElement => tab.container;
const submitEditor = (tab: Rendered): Promise<void> => click(q(section(tab), "[data-evo-two-step-editor] button[type=submit]"));
const submitDialog = (tab: Rendered): Promise<void> => click(q(tab.container, "dialog[open] .evo-dialog-footer button[type=submit]"));

/** The set-up editor open from the profile, the code typed. */
async function settingUp(data: StateData): Promise<Rendered> {
  const tab = await profile(data, OFF);
  answer("POST", "/second-factor/totp/start", STARTED);
  await click(button(section(tab), t(data, "twoStepSetUp")));
  await typeInto(q(section(tab), "[data-evo-setup] input"), CODE);
  return tab;
}

async function setUpSent(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const tab = await settingUp(data);
  answer("POST", "/second-factor/totp/confirm", reply);
  if (reply !== "hold") queueProfile(data, { ...ON, backupCodesRemaining: 10 });
  await submitEditor(tab);
  return tab;
}

/** Replace pressed while a confirmation is needed: the dialog's choices. */
async function replaceAsks(data: StateData): Promise<Rendered> {
  const tab = await profile(data, ON);
  answer("POST", "/second-factor/totp/start", NEEDS_CONFIRMING);
  await click(button(section(tab), t(data, "setupReplace")));
  return tab;
}

/** Replace confirmed in the dialog with the authenticator (0) or a backup code (1): the set-up view for the new one. */
async function replaceConfirmed(data: StateData, which: 0 | 1): Promise<Rendered> {
  const tab = await replaceAsks(data);
  await click(choice(tab.container, which));
  await typeInto(q(tab.container, "dialog[open] [data-evo-code-form] input, dialog[open] input[autocomplete=one-time-code]"), which === 0 ? "123456" : CODES[0] as string);
  answer("POST", "/second-factor/reverify", REVERIFIED);
  answer("POST", "/second-factor/totp/start", STARTED);
  await submitDialog(tab);
  return tab;
}

async function newCodes(data: StateData, reply: ApiReply): Promise<Rendered> {
  const tab = await profile(data, ON);
  answer("POST", "/second-factor/backup-codes/regenerate", reply);
  if (reply !== NEEDS_CONFIRMING) queueProfile(data, { ...ON, backupCodesRemaining: 10 });
  await click(button(section(tab), t(data, "twoStepNewCodes")));
  return tab;
}

async function turnOffDialog(data: StateData, required = false, passkey = false): Promise<Rendered> {
  const tab = await profile(data, ON, required, passkey);
  await click(button(section(tab), t(data, "twoStepTurnOff")));
  return tab;
}

async function turnOffSent(data: StateData, reply: ApiReply | "hold"): Promise<Rendered> {
  const tab = await turnOffDialog(data);
  answer("POST", "/second-factor/remove", reply);
  if (reply !== "hold") queueProfile(data, OFF);
  await click(button(q(tab.container, "dialog[open]"), t(data, "twoStepTurnOff")));
  return tab;
}

// ---- useReverification's dialog ------------------------------------------------------------------------------------

async function reverificationDialog(data: StateData): Promise<Rendered> {
  let wrapped: (() => Promise<unknown>) | undefined;
  const refused = Object.freeze({ ok: false, error: "reverification_required", maxAgeSeconds: 300 });
  function Probe(): ReactNode {
    wrapped = useReverification(async () => refused);
    return null;
  }
  const tab = await mountProvided(() => createElement(Probe), {
    publicConfig: { ...data.config, appName: EP_APP, secondFactor: SECOND_FACTOR },
    initialState: signedIn(makeToken({ sub: data.userId ?? "user_a", ttl: 300 }), data.userId ?? "user_a"),
    appearance: data.appearance,
    localization: data.localization,
  });
  queueProfile(data, ON);
  await act(async () => {
    void wrapped?.();
  });
  await settle();
  return tab;
}

export const TWO_STEP_STATES: Readonly<Record<string, (data: StateData) => Promise<Rendered>>> = {
  "Two-step, SignIn's second step: the authenticator's code, a passkey offered": (data) => step(data, WITH_PASSKEY),
  "Two-step, SignIn's second step: a backup code, an email on use": (data) => backupCode(data, true),
  "Two-step, SignIn's second step: a backup code refused, no email": async (data) => {
    const tab = await backupCode(data, false);
    await typeInto(q(tab.container, "[data-evo-code-form] input"), CODES[0] as string);
    answer("POST", "/signin/second-factor/verify", reason("wrong_code"));
    await submitCode(tab.container);
    return tab;
  },
  "Two-step, SignIn's second step: a wait of minutes": async (data) => {
    retryAfter(125);
    return stepAnswered(data, refused(429, "rate_limited"));
  },
  "Two-step, SignIn's second step: a wait of a minute, the passkey held too": async (data) => {
    supportPasskeys();
    retryAfter(60);
    return stepAnswered(data, refused(429, "rate_limited"), WITH_PASSKEY);
  },
  "Two-step, SignIn's second step: waiting for the passkey": async (data) => {
    supportPasskeys();
    const tab = await step(data, WITH_PASSKEY);
    answer("POST", "/passkeys/signin/options", ok(SIGN_IN_OPTIONS));
    fake.gets.push(held().promise);
    await click(button(tab.container, t(data, "usePasskey")));
    return tab;
  },
  "Two-step, SignIn's second step: ended, timed out": (data) => stepAnswered(data, reason("challenge_expired")),
  "Two-step, SignIn's second step: ended, too many tries": (data) => stepAnswered(data, reason("too_many_attempts")),
  "Two-step, SignIn's second step: the passkey only": (data) => step(data, PASSKEY_ONLY),
  "Two-step, SignIn's second step: after a password reset": (data) => resetTried(signInData(data), ok({ secondFactor: VERIFY })),
  "Two-step, set-up during sign-in: the QR code": (data) => setUpAtSignIn(data),
  "Two-step, set-up during sign-in: the key as text": async (data) => {
    const tab = await setUpAtSignIn(data);
    await click(button(tab.container, t(data, "setupCantScan")));
    return tab;
  },
  "Two-step, set-up during sign-in: the key copied": async (data) => {
    const tab = await setUpAtSignIn(data);
    await click(button(tab.container, t(data, "setupCantScan")));
    await click(q(tab.container, "[data-evo-secret] button"));
    return tab;
  },
  "Two-step, set-up during sign-in: a wrong code": (data) => setUpConfirmed(data, reason("wrong_code")),
  "Two-step, set-up during sign-in: turning on": (data) => setUpConfirmed(data, "hold"),
  "Two-step, set-up during sign-in: failed": (data) => setUpConfirmed(data, FAILED),
  "Two-step, set-up during sign-in: the backup codes": (data) => codesAtSignIn(data),
  "Two-step, set-up during sign-in: the codes copied and their file": async (data) => {
    const tab = await codesAtSignIn(data);
    await click(button(tab.container, t(data, "codesCopy")));
    return withDownloadedFile(tab, data);
  },

  "Two-step, UserProfile: off": (data) => profile(data, OFF),
  "Two-step, UserProfile: set up asks to confirm": async (data) => {
    const tab = await profile(data, OFF);
    answer("POST", "/second-factor/totp/start", NEEDS_CONFIRMING);
    await click(button(section(tab), t(data, "twoStepSetUp")));
    return tab;
  },
  "Two-step, UserProfile: setting up": (data) => settingUp(data),
  "Two-step, UserProfile: set-up timed out": (data) => setUpSent(data, reason("challenge_expired")),
  "Two-step, UserProfile: the first backup codes": (data) => setUpSent(data, ok({ enabled: true, backupCodes: CODES })),
  "Two-step, UserProfile: on": (data) => profile(data, ON),
  "Two-step, UserProfile: two codes left": (data) => profile(data, { ...ON, backupCodesRemaining: 2 }),
  "Two-step, UserProfile: one code left": (data) => profile(data, { ...ON, backupCodesRemaining: 1 }),
  "Two-step, UserProfile: no codes left": (data) => profile(data, { ...ON, backupCodesRemaining: 0 }),
  "Two-step, UserProfile: replace asks to confirm": (data) => replaceAsks(data),
  "Two-step, UserProfile: replacing, confirmed with the authenticator": (data) => replaceConfirmed(data, 0),
  "Two-step, UserProfile: replacing, confirmed with a backup code, checking": async (data) => {
    const tab = await replaceConfirmed(data, 1);
    await typeInto(q(section(tab), "[data-evo-setup] input"), CODE);
    answer("POST", "/second-factor/totp/confirm", "hold");
    await submitEditor(tab);
    return tab;
  },
  "Two-step, UserProfile: replaced": async (data) => {
    const tab = await replaceConfirmed(data, 0);
    await typeInto(q(section(tab), "[data-evo-setup] input"), CODE);
    answer("POST", "/second-factor/totp/confirm", ok({ replaced: true }));
    queueProfile(data, ON);
    await submitEditor(tab);
    return tab;
  },
  "Two-step, UserProfile: new codes ask to confirm": (data) => newCodes(data, NEEDS_CONFIRMING),
  "Two-step, UserProfile: new codes, confirming with a backup code": async (data) => {
    const tab = await newCodes(data, NEEDS_CONFIRMING);
    await click(choice(tab.container, 1));
    return tab;
  },
  "Two-step, UserProfile: new codes": (data) => newCodes(data, ok({ backupCodes: CODES })),
  "Two-step, UserProfile: new codes failed": (data) => newCodes(data, FAILED),
  "Two-step, UserProfile: the turn-off dialog": (data) => turnOffDialog(data),
  "Two-step, UserProfile: turning off": (data) => turnOffSent(data, "hold"),
  "Two-step, UserProfile: turning off failed": (data) => turnOffSent(data, FAILED),
  "Two-step, UserProfile: turned off": (data) => turnOffSent(data, ok({ done: true })),
  "Two-step, UserProfile: required, turning off with a passkey": (data) => turnOffDialog(data, true, true),
  "Two-step, UserProfile: required, turning off with no passkey": (data) => turnOffDialog(data, true),
  "Two-step, UserProfile: required, a passkey and no authenticator": (data) => profile(data, OFF, true, true),

  "Two-step, useReverification's confirm-identity dialog": (data) => reverificationDialog(data),
};

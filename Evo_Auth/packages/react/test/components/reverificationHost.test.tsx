// TST-0193, the host's half of TST-0192 (ARC-0121, REQ-0187; review 16 section 17 points 7 and 11): AuthProvider renders
// the confirm-identity dialog once for useReverification. It opens with the app's title and description as plain text,
// or the default strings; for a person with an authenticator it offers the authenticator code and a backup code; a code
// confirmation hands its answered token to the provider, so no refresh is made, and the action is called once more.
// Closing the dialog returns the first refusal unchanged.

import { type ReactNode, act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { useReverification } from "../../src/index.js";
import { defaultLocalization as en, formatMessage } from "../../src/localization/index.js";
import type { PublicConfig } from "../../src/provider/index.js";
import { SID_B, makeToken, signedIn } from "../provider/fakes.js";
import { mountProvided } from "../hooks/harness.js";
import { CONFIG, NOW, SID_1, api, click, installComponents, ok, settle } from "./setup.js";

installComponents();

const REFUSED = Object.freeze({ ok: false, error: "reverification_required", maxAgeSeconds: 300 });
const NOTES: PublicConfig = { ...CONFIG, appName: "Notes", secondFactor: { enabled: true, required: false } };
const MARKUP = "<b>Delete</b> the <i>notebook</i>";

const text = (element: Element | null | undefined): string => element?.textContent ?? "";
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>("dialog[open]");
const choiceButtons = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("dialog[open] [data-evo-choices] .evo-provider-button")];

function me(secondFactor: unknown): { status: number; body: unknown } {
  return ok({
    user: { id: "user_a", displayName: "Ada Lovelace", avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 },
    accounts: [{ provider: "github", providerUserId: "github-1", login: "ada-lovelace", linkedAt: NOW - 86_400_000 }],
    session: { id: SID_1, expiresAt: NOW + 86_400_000 },
    secondFactor,
  });
}

async function type(element: Element | null, value: string): Promise<void> {
  if (!(element instanceof HTMLInputElement)) throw new Error("type: not an input");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** The real provider around a component that wraps fn; returns the wrapped call. */
async function provided<Result>(fn: () => Promise<Result>, options: Parameters<typeof useReverification>[1] = {}, publicConfig: PublicConfig = NOTES): Promise<() => Promise<Result>> {
  let wrapped: (() => Promise<Result>) | undefined;
  function Probe(): ReactNode {
    wrapped = useReverification(fn, options);
    return null;
  }
  await mountProvided(() => createElement(Probe), { publicConfig, initialState: signedIn(makeToken({ ttl: 300 })) });
  if (wrapped === undefined) throw new Error("test: the hook did not run");
  return wrapped;
}

describe("the provider's confirm-identity dialog", () => {
  it("opens once with the default strings, offers the authenticator and a backup code, and adopts the answered token", async () => {
    const fn = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(REFUSED).mockResolvedValueOnce({ ok: true, value: "done" });
    const wrapped = await provided(fn);
    api.current.on("GET", "/me", me({ authenticator: true, backupCodesRemaining: 9, enabledAt: NOW - 86_400_000 }));
    let result: unknown;
    let finished = false;
    await act(async () => {
      void wrapped().then((value) => {
        result = value;
        finished = true;
      });
    });
    await settle();
    expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(text(dialog()?.querySelector("h2"))).toBe(en.reverifyTitle);
    expect(text(dialog())).toContain(formatMessage(en.reverifyBody, { app: "Notes" }));
    expect(choiceButtons().map((button) => text(button))).toEqual([en.useAuthenticatorApp, en.useBackupCode]);

    await click(choiceButtons()[0] as HTMLElement);
    await type(dialog()?.querySelector("input[autocomplete=one-time-code]") ?? null, "123456");
    api.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: makeToken({ ttl: 300 }), expiresAt: NOW + 300_000 }));
    await click(dialog()?.querySelector(".evo-dialog-footer button[type=submit]") ?? null);
    await settle();
    expect(finished).toBe(true);
    expect(result).toEqual({ ok: true, value: "done" });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(api.current.count("POST", "/token")).toBe(0);
    expect(dialog()).toBeNull();
  });

  it("shows the app's title and description as text, and closing returns the first refusal unchanged", async () => {
    const fn = vi.fn(async () => REFUSED);
    const wrapped = await provided(fn, { title: MARKUP, description: "Deleting needs a fresh check." });
    api.current.on("GET", "/me", me({ authenticator: true, backupCodesRemaining: 9 }));
    let result: unknown;
    await act(async () => {
      void wrapped().then((value) => (result = value));
    });
    await settle();
    expect(text(dialog()?.querySelector("h2"))).toBe(MARKUP);
    expect(dialog()?.querySelector("h2 b")).toBeNull();
    expect(text(dialog())).toContain("Deleting needs a fresh check.");
    await click([...(dialog()?.querySelectorAll("button") ?? [])].find((button) => text(button) === en.cancel) ?? null);
    await settle();
    expect(result).toBe(REFUSED);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  // Regression: a leftover factor with two-step sign-in off offered only the authenticator and a backup code, whose
  // route is not mounted then, so the person could not confirm (review 16 section 17 point 13).
  it("with two-step sign-in off, a leftover authenticator restricts nothing: the provider is offered", async () => {
    const fn = vi.fn(async () => REFUSED);
    const { secondFactor: _off, ...off } = NOTES;
    const wrapped = await provided(fn, {}, off);
    api.current.on("GET", "/me", me({ authenticator: true, backupCodesRemaining: 9, enabledAt: NOW - 86_400_000 }));
    await act(async () => {
      void wrapped();
    });
    await settle();
    const offered = choiceButtons().map((button) => text(button));
    expect(offered).not.toContain(en.useAuthenticatorApp);
    expect(offered.some((label) => label.includes("GitHub"))).toBe(true);
  });

  it("does not take a token for another session from the answer, and refreshes instead", async () => {
    const fn = vi.fn<() => Promise<unknown>>().mockResolvedValueOnce(REFUSED).mockResolvedValueOnce({ ok: true, value: "done" });
    const wrapped = await provided(fn);
    api.current.on("GET", "/me", me({ authenticator: true, backupCodesRemaining: 9 }));
    let result: unknown;
    await act(async () => {
      void wrapped().then((value) => (result = value));
    });
    await settle();
    await click(choiceButtons()[0] as HTMLElement);
    await type(dialog()?.querySelector("input[autocomplete=one-time-code]") ?? null, "123456");
    api.current.on("POST", "/second-factor/reverify", ok({ done: true, accessToken: makeToken({ ttl: 300, sid: SID_B }), expiresAt: NOW + 300_000 }));
    const fresh = makeToken({ ttl: 300 });
    api.current.on("POST", "/token", ok({ accessToken: fresh, expiresAt: NOW + 300_000 }));
    await click(dialog()?.querySelector(".evo-dialog-footer button[type=submit]") ?? null);
    await settle();
    expect(api.current.count("POST", "/token")).toBe(1);
    expect(result).toEqual({ ok: true, value: "done" });
  });
});

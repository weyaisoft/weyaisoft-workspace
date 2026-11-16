// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019 TST-0018
// Helpers for TST-0018: a fake of the self-service routes keyed by method and path, the native dialog methods jsdom
// lacks, key presses that follow the browser's activation rules for buttons, and the mounting of each component.

import { type ReactNode, act, createElement } from "react";
import { type MockInstance, afterEach, beforeEach, expect, vi } from "vitest";

import { PROFILE_PENDING_KEY } from "../../src/components/reverify.js";
import { navigation } from "../../src/controls/navigate.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import { removePasskeys, resetWebAuthn } from "./webauthn.js";
import { CONFIG, type Mounted, SID_1, SID_2, SID_3, installEnvironment, makeContext, mountWith, settle } from "../hooks/harness.js";

export { CONFIG, SID_1, SID_2, SID_3, makeContext, mountWith, settle };

// ---- the native dialog --------------------------------------------------------------------------------------------

/** Every dialog opened with showModal, in order. jsdom has no showModal or close, so they are given the browser's effect on `open`. */
export const modalDialogs: HTMLDialogElement[] = [];

function installDialog(): void {
  const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, "open", {
    configurable: true,
    get(this: HTMLDialogElement) {
      return this.hasAttribute("open");
    },
  });
  Object.defineProperty(proto, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (this.hasAttribute("open")) throw new DOMException("already open", "InvalidStateError");
      this.setAttribute("open", "");
      modalDialogs.push(this);
    },
  });
  Object.defineProperty(proto, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
}

// ---- the self-service routes --------------------------------------------------------------------------------------

export type ApiReply = { readonly status: number; readonly body?: unknown; readonly headers?: Readonly<Record<string, string>> } | "network-error";

export interface ApiCall {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  /** The request body as sent, when there is one. */
  readonly body?: string;
}

/** The routes under CONFIG.basePath, each answering from its own queue. A request with nothing queued is recorded and fails. */
export class Api {
  readonly calls: ApiCall[] = [];
  readonly unexpected: string[] = [];
  readonly #queues = new Map<string, (ApiReply | Promise<ApiReply>)[]>();

  on(method: "GET" | "POST", path: string, ...replies: ApiReply[]): void {
    const key = `${method} ${path}`;
    this.#queues.set(key, [...(this.#queues.get(key) ?? []), ...replies]);
  }

  /** Queues a reply the test sends later. */
  hold(method: "GET" | "POST", path: string): (reply: ApiReply) => void {
    let resolve!: (reply: ApiReply) => void;
    const key = `${method} ${path}`;
    this.#queues.set(key, [...(this.#queues.get(key) ?? []), new Promise<ApiReply>((r) => (resolve = r))]);
    return (reply) => resolve(reply);
  }

  count(method: string, path: string): number {
    return this.calls.filter((call) => call.method === method && call.path === path).length;
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const path = url.startsWith(CONFIG.basePath) ? url.slice(CONFIG.basePath.length) : url;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    this.calls.push({ method, path, authorization: headers.Authorization, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
    const next = this.#queues.get(`${method} ${path}`)?.shift();
    if (next === undefined) {
      this.unexpected.push(`${method} ${path}`);
      throw new TypeError(`no reply queued for ${method} ${path}`);
    }
    const reply = await next;
    if (reply === "network-error") throw new TypeError("Failed to fetch");
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status, ...(reply.headers === undefined ? {} : { headers: reply.headers }) });
  };
}

export const api = { current: new Api() };

export const ok = (body: unknown): ApiReply => ({ status: 200, body });
export const refused = (status: number, error: string): ApiReply => ({ status, body: { error } });

// ---- data ---------------------------------------------------------------------------------------------------------

export const NOW = new Date("2026-11-12T12:00:00.000Z").getTime();

export const UA_CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
export const UA_SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
export const UA_UNKNOWN = "ExampleTerminalClient/7.3 (build 2210; long-identifier-without-any-spaces-at-all-1234567890abcdef)";

export interface SessionSpec {
  readonly id: string;
  readonly userAgent: string;
  readonly current?: boolean;
  readonly lastActiveAt?: number;
}

export function sessionsReply(specs: readonly SessionSpec[], truncated = false): ApiReply {
  return ok({
    sessions: specs.map((spec, index) => ({
      id: spec.id,
      createdAt: NOW - 86_400_000 * (index + 2),
      lastActiveAt: spec.lastActiveAt ?? NOW - 3_600_000 * (index + 1),
      expiresAt: NOW + 86_400_000 * 30,
      userAgent: spec.userAgent,
      current: spec.current === true,
    })),
    truncated,
  });
}

export const THREE_SESSIONS: readonly SessionSpec[] = [
  { id: SID_1, userAgent: UA_CHROME_WINDOWS, current: true },
  { id: SID_2, userAgent: UA_SAFARI_IPHONE },
  { id: SID_3, userAgent: UA_UNKNOWN },
];

export function meReply(
  accounts: readonly { provider: string; login: string; linkedAt?: number; providerUserId?: string }[] = [{ provider: "github", login: "ada-lovelace" }],
  sub = "user_a",
): ApiReply {
  return ok({
    user: { id: sub, displayName: "Ada Lovelace", avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 400 },
    accounts: accounts.map((account) => ({
      provider: account.provider,
      providerUserId: account.providerUserId ?? `${account.provider}-${account.login}`,
      login: account.login,
      linkedAt: account.linkedAt ?? NOW - 86_400_000 * 300,
    })),
    session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
  });
}

// ---- the profile's pending action ---------------------------------------------------------------------------------

/** A well-formed nonce, as newNonce makes one. */
export const NONCE = "Zq3xN0_aYb-7c8D9e1F2gH";

/**
 * Stores a pending action as UserProfile does before it leaves for reverification (by default user_a's, unexpired, with
 * NONCE), and returns the return marker that matches it.
 */
export function pendingReturn(action: string, over: { readonly me?: string; readonly nonce?: string; readonly expiresAt?: number } = {}): string {
  const nonce = over.nonce ?? NONCE;
  sessionStorage.setItem(PROFILE_PENDING_KEY, JSON.stringify({ me: over.me ?? "user_a", action, nonce, expiresAt: over.expiresAt ?? Date.now() + 600_000 }));
  return `evo_reverified=profile-${nonce}`;
}

/** The profile's stored pending action, parsed, or null when there is none. */
export function storedPending(): Record<string, unknown> | null {
  const raw = sessionStorage.getItem(PROFILE_PENDING_KEY);
  return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>);
}

/** The return marker for the stored pending action's nonce. */
export function storedMarker(): string {
  return `evo_reverified=profile-${String(storedPending()?.nonce)}`;
}

/** Queues a loaded profile: GET /me and GET /sessions. */
export function loadedProfile(sessions: readonly SessionSpec[] = THREE_SESSIONS, truncated = false): void {
  api.current.on("GET", "/me", meReply());
  api.current.on("GET", "/sessions", sessionsReply(sessions, truncated));
}

// ---- environment --------------------------------------------------------------------------------------------------

export let assign: MockInstance<typeof navigation.assign>;

/** The shared TST-0050 environment (fake timers, console and storage checks), plus this file's fakes. */
export function installComponents(): void {
  installEnvironment();
  installDialog();
  beforeEach(() => {
    vi.setSystemTime(NOW);
    modalDialogs.length = 0;
    api.current = new Api();
    vi.stubGlobal("fetch", api.current.fetch);
    assign = vi.spyOn(navigation, "assign").mockImplementation(() => undefined);
    resetWebAuthn();
  });
  afterEach(() => {
    removePasskeys();
    expect(api.current.unexpected).toEqual([]);
  });
}

// ---- mounting -----------------------------------------------------------------------------------------------------

export function signedInContext(over: Partial<AuthContextValue> = {}): ReturnType<typeof makeContext> {
  return makeContext(over);
}

export async function mount(component: (props: Record<string, never>) => ReactNode, context: AuthContextValue = makeContext().value): Promise<Mounted<undefined>> {
  return mountWith(context, () => createElement(component));
}

export function withConfig(config: PublicConfig, over: Partial<AuthContextValue> = {}): ReturnType<typeof makeContext> {
  return makeContext({ publicConfig: config, ...over });
}

/** Moves the browser's address, as a page load at that path would. */
export function locate(path: string): void {
  history.replaceState(null, "", `${window.location.origin}${path}`);
}

export function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

// ---- interaction --------------------------------------------------------------------------------------------------

function focused(): HTMLElement {
  return (document.activeElement as HTMLElement | null) ?? document.body;
}

function isButton(element: Element): element is HTMLButtonElement {
  return element instanceof HTMLButtonElement && !element.disabled;
}

/**
 * One key press on the focused element: keydown, then keyup on whatever is focused then. Where the browser would
 * activate a button (Enter on key down, Space on key up, each unless the page cancelled that event), a click follows.
 */
export async function press(key: string, init: KeyboardEventInit = {}): Promise<void> {
  const downTarget = focused();
  let downAllowed = true;
  await act(async () => {
    downAllowed = downTarget.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
  if (key === "Enter" && downAllowed && isButton(downTarget) && downTarget.isConnected) {
    await act(async () => downTarget.click());
  }
  const upTarget = focused();
  let upAllowed = true;
  await act(async () => {
    upAllowed = upTarget.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true, ...init }));
  });
  if (key === " " && downAllowed && upAllowed && upTarget === downTarget && isButton(upTarget) && upTarget.isConnected) {
    await act(async () => upTarget.click());
  }
  await settle();
}

export async function click(element: Element | null): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("click: no element");
  await act(async () => element.click());
  await settle();
}

export async function focus(element: Element | null): Promise<void> {
  if (!(element instanceof HTMLElement)) throw new Error("focus: no element");
  await act(async () => element.focus());
}

const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The elements Tab reaches in root, in document order. */
export function tabOrder(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)];
}

export function byText(root: ParentNode, selector: string, text: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>(selector)].find((element) => element.textContent === text);
  if (found === undefined) throw new Error(`no ${selector} with text ${JSON.stringify(text)}`);
  return found;
}

export function maybeByText(root: ParentNode, selector: string, text: string): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>(selector)].find((element) => element.textContent === text);
}

/** Every element carrying a style attribute, an inline event-handler attribute, or a script element. */
export function inlineCode(root: ParentNode): string[] {
  const found: string[] = [];
  for (const element of root.querySelectorAll("*")) {
    if (element.tagName === "SCRIPT") found.push("<script>");
    for (const attribute of element.attributes) {
      if (attribute.name === "style" || /^on/i.test(attribute.name)) found.push(`${element.tagName.toLowerCase()}[${attribute.name}]`);
    }
  }
  return found;
}

/** The same scan over server-rendered HTML text. */
export function inlineCodeInHtml(html: string): string[] {
  const found: string[] = [];
  if (/<script\b/i.test(html)) found.push("<script>");
  for (const match of html.matchAll(/<[a-z][^>]*>/gi)) {
    if (/\sstyle\s*=/i.test(match[0])) found.push(`style in ${match[0]}`);
    if (/\son[a-z]+\s*=/i.test(match[0])) found.push(`handler in ${match[0]}`);
  }
  return found;
}

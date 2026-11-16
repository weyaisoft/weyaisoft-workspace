// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 TST-0017
// Fakes and helpers for TST-0017: a fake Web Locks manager, a fake BroadcastChannel, a scripted fake server behind
// fetch, unsigned access tokens with the real claim shape, and a scan of every place a script could read a token later.

import { act, createElement, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { expect, vi } from "vitest";

import { AuthProvider, type AuthContextValue, type AuthProviderProps, type PublicConfig, useAuthContext } from "../../src/provider/index.js";
import { type AcceptAnsweredToken, TokenAnswerContext } from "../../src/provider/tokenAnswer.js";

export const CONFIG: PublicConfig = Object.freeze({
  basePath: "/api/auth",
  signInUrl: "/sign-in",
  afterSignOutUrl: "/goodbye",
  uatCookieName: "evo_uat",
  loopGuardParam: "evo_hs",
  providers: Object.freeze([Object.freeze({ id: "github", label: "GitHub" })]),
  passkeys: false,
  organizations: Object.freeze({ enabled: false, roles: Object.freeze([]) }),
  emailAuth: Object.freeze({ password: false, code: false, link: false, signUp: false }),
  emailDelivery: false,
  appName: null,
  passkeySignUp: false,
  usernames: false,
});

export const START = new Date("2026-11-12T12:00:00.000Z").getTime();
export const SID_A = "A".repeat(11) + "a".repeat(11);
export const SID_B = "B".repeat(11) + "b".repeat(11);
export const SIGNED_IN_SECONDS = 1_794_000_000;

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

// ---- tokens ------------------------------------------------------------------------------------------------------

const issued = new Set<string>();

const b64url = (text: string): string => Buffer.from(text, "utf8").toString("base64url");
const randomPart = (bytes: number): string => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");

export interface TokenClaims {
  readonly sub?: string;
  readonly sid?: string;
  /** Seconds of life left from now. */
  readonly ttl?: number;
  /** Seconds the server's clock is ahead of the browser's (negative: behind); iat and exp are on the server's clock. */
  readonly skew?: number;
  readonly name?: string;
  /** The active organisation claim, as core writes it. */
  readonly o?: { readonly id: string; readonly slg: string; readonly rol: string };
  /** The vat claim: the session's last confirmation of identity, in seconds. */
  readonly vat?: number;
}

/** An unsigned access token with core's claim shape. Every token made is scanned for after each test. */
export function makeToken({ sub = "user_a", sid = SID_A, ttl = 300, name = "Ada Lovelace", skew = 0, o, vat }: TokenClaims = {}): string {
  const iat = nowSeconds() + skew;
  const header = b64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "k".repeat(43) }));
  const payload = b64url(
    JSON.stringify({ iss: "http://localhost:3000/api/auth", aud: "app", sub, sid, iat, nbf: iat, exp: iat + ttl, jti: randomPart(16), v: 1, name, ...(o === undefined ? {} : { o }), ...(vat === undefined ? {} : { vat }) }),
  );
  const token = `${header}.${payload}.${randomPart(64)}`;
  issued.add(token);
  return token;
}

export function expOf(token: string): number {
  return (JSON.parse(Buffer.from(token.split(".")[1] as string, "base64url").toString("utf8")) as { exp: number }).exp;
}

export function signedIn(token: string, sub = "user_a"): NonNullable<AuthProviderProps["initialState"]> {
  return { state: "signed-in", accessToken: token, expiresAt: expOf(token) * 1000, user: { id: sub, name: "Ada Lovelace", picture: null } };
}

// ---- Web Locks -----------------------------------------------------------------------------------------------------

/** One exclusive lock per name, granted in request order; the next waiter is granted on a later microtask. */
export class FakeLockManager {
  readonly names: string[] = [];
  held = false;
  readonly #queue: (() => void)[] = [];

  request<T>(name: string, callback: (lock: null) => T | Promise<T>): Promise<T> {
    this.names.push(name);
    return new Promise<T>((resolve, reject) => {
      const release = (): void => {
        this.held = false;
        const next = this.#queue.shift();
        if (next !== undefined) queueMicrotask(next);
      };
      const grant = (): void => {
        this.held = true;
        Promise.resolve()
          .then(() => callback(null))
          .then(
            (value) => {
              release();
              resolve(value);
            },
            (error: unknown) => {
              release();
              reject(error);
            },
          );
      };
      if (this.held) this.#queue.push(grant);
      else grant();
    });
  }
}

export function installLocks(): FakeLockManager {
  const locks = new FakeLockManager();
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true, writable: true });
  return locks;
}

export function removeLocks(): void {
  Reflect.deleteProperty(navigator, "locks");
}

// ---- BroadcastChannel ----------------------------------------------------------------------------------------------

const channels = new Set<FakeBroadcastChannel>();
/** Every message posted on any fake channel, in order. */
export const channelLog: unknown[] = [];

/** Delivers a structured clone to every other open channel of the same name, on a later microtask. */
export class FakeBroadcastChannel extends EventTarget {
  readonly name: string;
  closed = false;

  constructor(name: string) {
    super();
    this.name = name;
    channels.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new DOMException("closed", "InvalidStateError");
    channelLog.push(data);
    for (const other of channels) {
      if (other === this || other.name !== this.name) continue;
      const copy = structuredClone(data);
      queueMicrotask(() => {
        if (!other.closed) other.dispatchEvent(new MessageEvent("message", { data: copy }));
      });
    }
  }

  close(): void {
    this.closed = true;
    channels.delete(this);
  }
}

export function openChannels(): number {
  return channels.size;
}

export function resetChannels(): void {
  for (const channel of channels) channel.close();
  channelLog.length = 0;
}

/** Another tab's channel, for posting messages the provider receives. */
export function otherTab(): FakeBroadcastChannel {
  return new FakeBroadcastChannel("evo-auth");
}

// ---- server --------------------------------------------------------------------------------------------------------

export type Reply = { readonly status: number; readonly body?: unknown; readonly headers?: Record<string, string> } | "network-error";

export interface Held {
  readonly resolve: (reply: Reply) => void;
}

export interface Call {
  readonly url: string;
  readonly init: RequestInit | undefined;
  readonly at: number;
  /** Whether the fake lock was held when fetch was called; null without Web Locks. */
  readonly lockHeld: boolean | null;
}

/** A scripted server behind fetch: each call takes the next queued reply. */
export class FakeServer {
  readonly calls: Call[] = [];
  inFlight = 0;
  maxInFlight = 0;
  readonly #queue: (Reply | Promise<Reply> | (() => Reply))[] = [];

  /** Queues replies; a function is called when its request arrives, so it can mint a token at that moment. */
  reply(...replies: (Reply | (() => Reply))[]): void {
    this.#queue.push(...replies);
  }

  /** Queues a reply the test sends later. */
  hold(): Held {
    let resolve!: (reply: Reply) => void;
    this.#queue.push(new Promise<Reply>((r) => (resolve = r)));
    return { resolve };
  }

  tokenCalls(): Call[] {
    return this.calls.filter((call) => call.url === `${CONFIG.basePath}/token`);
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const locks = (navigator as { locks?: unknown }).locks;
    this.calls.push({
      url: String(input),
      init,
      at: Date.now(),
      lockHeld: locks instanceof FakeLockManager ? locks.held : null,
    });
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const next = this.#queue.shift();
      if (next === undefined) throw new Error(`unexpected request ${String(input)}`);
      const reply = typeof next === "function" ? next() : await next;
      if (reply === "network-error") throw new TypeError("Failed to fetch");
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status, headers: reply.headers });
    } finally {
      this.inFlight--;
    }
  };
}

export function tokenReply(token: string): Reply {
  return { status: 200, body: { accessToken: token, expiresAt: expOf(token) * 1000 } };
}

// ---- cookies and visibility ----------------------------------------------------------------------------------------

export function setUat(value: string, path = "/"): void {
  document.cookie = `evo_uat=${value}; path=${path}`;
}

export function clearCookies(): void {
  for (const path of ["/", "/app"]) document.cookie = `evo_uat=; path=${path}; max-age=0`;
}

export function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

// ---- rendering -----------------------------------------------------------------------------------------------------

/** Lets queued microtasks and zero-delay work run. */
export async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  });
}

/** Moves the fake clock on, running due timers and the promise chains they start. */
export async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await settle();
}

export interface Mounted {
  /** The latest context value. */
  value(): AuthContextValue;
  /** Every context value rendered, first to last. */
  readonly renders: AuthContextValue[];
  /** Hands the provider a token a route answered, as its own screens do (TokenAnswerContext). */
  accept(accessToken: unknown): boolean;
  unmount(): Promise<void>;
}

const mounted = new Set<() => Promise<void>>();

export async function mount(props: Partial<AuthProviderProps> = {}): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.append(container);
  const root: Root = createRoot(container);
  const renders: AuthContextValue[] = [];
  let accept: AcceptAnsweredToken | null = null;
  function Probe(): null {
    renders.push(useAuthContext());
    accept = useContext(TokenAnswerContext);
    return null;
  }
  await act(async () => {
    root.render(createElement(AuthProvider, { publicConfig: CONFIG, ...props }, createElement(Probe)));
  });
  await settle();
  let done = false;
  const unmount = async (): Promise<void> => {
    if (done) return;
    done = true;
    mounted.delete(unmount);
    await act(async () => root.unmount());
    container.remove();
  };
  mounted.add(unmount);
  return {
    value: () => renders[renders.length - 1] as AuthContextValue,
    renders,
    accept: (accessToken) => {
      const take = accept;
      if (take === null) throw new Error("the provider gave no TokenAnswerContext");
      let taken = false;
      act(() => {
        taken = take(accessToken);
      });
      return taken;
    },
    unmount,
  };
}

export async function unmountAll(): Promise<void> {
  for (const unmount of mounted) await unmount();
}

/** Runs an async operation inside act and returns its result (or rethrows its error). */
export async function inAct<T>(operation: () => Promise<T>): Promise<T> {
  let ok = false;
  let value: T | undefined;
  let failure: unknown = new Error("not run");
  await act(async () => {
    try {
      value = await operation();
      ok = true;
    } catch (error) {
      failure = error;
    }
  });
  if (!ok) throw failure;
  return value as T;
}

// ---- the storage scan ------------------------------------------------------------------------------------------------

/** Text a console method was called with during the test. */
export const consoleLines: string[] = [];

/**
 * Fails if any token made in this test, or its payload segment, is in localStorage, sessionStorage, document.cookie,
 * location.href, history.state, a string-valued global or a console line.
 */
export function expectNoTokenStored(): void {
  const places: [string, string][] = [];
  for (const [name, storage] of [
    ["localStorage", localStorage],
    ["sessionStorage", sessionStorage],
  ] as const) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i) as string;
      places.push([name, `${key}=${storage.getItem(key) ?? ""}`]);
    }
  }
  places.push(["document.cookie", document.cookie], ["location.href", location.href], ["history.state", JSON.stringify(history.state) ?? ""]);
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    try {
      const value: unknown = (globalThis as Record<string, unknown>)[name];
      if (typeof value === "string") places.push([`globalThis.${name}`, value]);
    } catch {
      // A getter that throws holds nothing.
    }
  }
  for (const line of consoleLines) places.push(["console", line]);
  for (const token of issued) {
    const payload = token.split(".")[1] as string;
    for (const [where, text] of places) {
      expect(text.includes(token) || text.includes(payload), `an access token was found in ${where}`).toBe(false);
    }
  }
}

export function forgetTokens(): void {
  issued.clear();
}

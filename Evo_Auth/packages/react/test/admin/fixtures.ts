// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 IMP-0062 TST-0091
// Helpers for TST-0091: a stub of the admin routes (and GET /me, which the panel reads for the admin's own provider)
// keyed by method and path, recording each request's query, JSON body and Authorization header; response bodies in the
// routes' final shapes; and the mounting of AdminPanel at /admin.

import { createElement } from "react";
import { beforeEach, vi } from "vitest";

import { AdminPanel, type AdminPanelProps } from "../../src/admin/index.js";
import type { AuthContextValue, PublicConfig } from "../../src/provider/index.js";
import { type Mounted } from "../hooks/harness.js";
import { CONFIG, NOW, SID_1, SID_2, SID_3, installComponents, locate, makeContext, mountWith } from "../components/setup.js";

export { NOW, SID_1, SID_2, SID_3 };

/** The admin, signed in: makeContext's user_a. */
export const ME = "user_a";
export const ADA = "k7ad4l9v2c6e8q1w5r3t7y0u4i8o2p6x";
export const KJ = "k2kj6o0h4n8s2o6n0k4a8t6h2e4r6i8n";
export const TURING = "k91tz4r8w2q6m0n3b7v5c1x9l4k8j2hg";
export const GONE = "jd71x9q2r4c8w6e0t3y5u7i9o1p3a5s7";

/** github is configured, lumen is configured with its own label, harbor is not in the config. */
export const ADMIN_CONFIG: PublicConfig = Object.freeze({ ...CONFIG, providers: Object.freeze([...CONFIG.providers, Object.freeze({ id: "lumen", label: "Lumen ID" })]) });

export type Reply = { readonly status: number; readonly body?: unknown } | "network-error";

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: unknown;
  readonly authorization: string | undefined;
  readonly url: string;
  /** The request's AbortSignal, when it was given one. */
  readonly signal: AbortSignal | undefined;
}

/** The routes under ADMIN_CONFIG.basePath, each answering from its own queue by method and path (the query aside). */
export class Routes {
  readonly calls: Call[] = [];
  readonly unexpected: string[] = [];
  readonly #queues = new Map<string, (Reply | Promise<Reply>)[]>();

  on(method: "GET" | "POST", path: string, ...replies: Reply[]): void {
    const key = `${method} ${path}`;
    this.#queues.set(key, [...(this.#queues.get(key) ?? []), ...replies]);
  }

  hold(method: "GET" | "POST", path: string): (reply: Reply) => void {
    let resolve!: (reply: Reply) => void;
    const key = `${method} ${path}`;
    this.#queues.set(key, [...(this.#queues.get(key) ?? []), new Promise<Reply>((r) => (resolve = r))]);
    return (reply) => resolve(reply);
  }

  to(method: string, path: string): Call[] {
    return this.calls.filter((call) => call.method === method && call.path === path);
  }

  posts(): Call[] {
    return this.calls.filter((call) => call.method === "POST");
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = init?.method ?? "GET";
    const url = String(input);
    const parsed = new URL(url, "http://localhost");
    const path = parsed.pathname.startsWith(ADMIN_CONFIG.basePath) ? parsed.pathname.slice(ADMIN_CONFIG.basePath.length) : parsed.pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    this.calls.push({ method, path, query: parsed.searchParams, body, authorization: headers.Authorization, url, signal: init?.signal ?? undefined });
    const next = this.#queues.get(`${method} ${path}`)?.shift();
    if (next === undefined) {
      this.unexpected.push(`${method} ${path}${parsed.search}`);
      throw new TypeError(`no reply queued for ${method} ${path}`);
    }
    const reply = await next;
    if (reply === "network-error") throw new TypeError("Failed to fetch");
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  };
}

export const routes = { current: new Routes() };

export const ok = (body: unknown): Reply => ({ status: 200, body });
export const refused = (status: number, error: string): Reply => ({ status, body: { error } });
export const DONE: Reply = ok({ done: true });
export const NOT_FOUND: Reply = refused(404, "not_found");

/** TST-0018's environment and fakes, with fetch answered by the admin route stub. */
export function installAdmin(): void {
  installComponents();
  beforeEach(() => {
    routes.current = new Routes();
    vi.stubGlobal("fetch", routes.current.fetch);
    locate("/admin");
    sessionStorage.clear();
  });
}

// ---- bodies in the routes' shapes -----------------------------------------------------------------------------------

export interface ListEntry {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly bannedAt: number | null;
  readonly login?: string;
  readonly providers: readonly string[];
  readonly isAdmin: boolean;
  readonly email?: string | null;
  readonly username?: string | null;
}

export const entry = (id: string, displayName: string, over: Partial<ListEntry> = {}): ListEntry => ({
  id,
  displayName,
  avatarUrl: null,
  createdAt: NOW - 86_400_000 * 10,
  bannedAt: null,
  login: displayName.split(" ")[0]?.toLowerCase(),
  providers: ["github"],
  isAdmin: false,
  ...over,
});

export const ADA_ENTRY = entry(ADA, "Ada Lovelace", { login: "ada", providers: ["lumen", "github"], email: "ada@example.com" });
export const TURING_ENTRY = entry(TURING, "Alan Turing", { login: "aturing", bannedAt: NOW - 3_600_000 });
export const KJ_ENTRY = entry(KJ, "Katherine Johnson", { login: "k.johnson@harbor.example", providers: ["harbor"], isAdmin: true, email: null });
export const ME_ENTRY = entry(ME, "Grace Hopper", { login: "ghopper", isAdmin: true });

export const usersPage = (users: readonly ListEntry[], nextCursor: string | null = null): Reply => ok({ users, nextCursor });
export const searchPage = (users: readonly ListEntry[], nextCursor: string | null = null): Reply => ok({ users, nextCursor });

export interface DetailAccount {
  readonly provider: string;
  readonly login: string;
  readonly linkedAt: number;
  readonly email?: string | null;
  readonly emailVerified?: boolean;
  /** The email account's password state; core sends these for the email account only. */
  readonly passwordSet?: boolean;
  readonly passwordDisabled?: boolean;
}

export function detail(id: string, displayName: string, accounts: readonly DetailAccount[], over: { bannedAt?: number | null; isAdmin?: boolean; publicMetadata?: Record<string, unknown> } = {}): Reply {
  return ok({
    user: { id, displayName, avatarUrl: null, createdAt: NOW - 86_400_000 * 59, bannedAt: over.bannedAt ?? null, publicMetadata: over.publicMetadata ?? {} },
    accounts,
    isAdmin: over.isAdmin ?? false,
  });
}

export const ADA_ACCOUNTS: readonly DetailAccount[] = [
  { provider: "lumen", login: "ada", linkedAt: NOW - 86_400_000 * 59, email: "ada@example.com", emailVerified: true },
  { provider: "github", login: "adalovelace", linkedAt: NOW - 86_400_000 * 40, email: null, emailVerified: false },
];

export const adaDetail = (over: Parameters<typeof detail>[3] = {}): Reply => detail(ADA, "Ada Lovelace", ADA_ACCOUNTS, { publicMetadata: { plan: "team", seats: 12, beta: ["notes-v2"], invitedBy: null }, ...over });

export const UA_FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
export const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";

export function sessions(ids: readonly string[], truncated = false): Reply {
  return ok({
    sessions: ids.map((sessionId, index) => ({ sessionId, createdAt: NOW - 86_400_000 * (index + 1), expiresAt: NOW + 86_400_000 * 29, userAgent: index % 2 === 0 ? UA_FIREFOX : UA_IPHONE })),
    truncated,
  });
}

export const meReply = (accounts: readonly { provider: string; login: string }[] = [{ provider: "github", login: "ghopper" }]): Reply =>
  ok({
    user: { id: ME, displayName: "Grace Hopper", avatarUrl: null, publicMetadata: {}, createdAt: NOW - 86_400_000 * 300 },
    accounts: accounts.map((account) => ({ ...account, providerUserId: `${account.provider}-${account.login}`, linkedAt: NOW - 86_400_000 * 300 })),
    session: { id: SID_1, expiresAt: NOW + 86_400_000 * 30 },
  });

// ---- mounting --------------------------------------------------------------------------------------------------------

export function adminContext(over: Partial<AuthContextValue> = {}): ReturnType<typeof makeContext> {
  return makeContext({ publicConfig: ADMIN_CONFIG, user: { id: ME, name: "Grace Hopper", picture: null }, ...over });
}

/** Mounts AdminPanel; the caller has queued GET /me and the first list. */
export function mountPanel(props: AdminPanelProps = {}, context: AuthContextValue = adminContext().value): Promise<Mounted<undefined>> {
  return mountWith(context, () => createElement(AdminPanel, props));
}

/** Queues GET /me and a first page of the list, and mounts the panel. */
export async function openPanel(users: readonly ListEntry[] = [ADA_ENTRY, TURING_ENTRY, KJ_ENTRY, ME_ENTRY], props: AdminPanelProps = {}): Promise<Mounted<undefined>> {
  routes.current.on("GET", "/me", meReply());
  routes.current.on("GET", "/admin/users", usersPage(users));
  return mountPanel(props);
}

export const $ = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};

export const $$ = (root: ParentNode, selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)];

/** The button whose visible text is exactly `label`. */
export function button(root: ParentNode, label: string): HTMLButtonElement {
  const found = $$(root, "button").find((element) => element.textContent === label);
  if (found === undefined) throw new Error(`no button ${JSON.stringify(label)}`);
  return found as HTMLButtonElement;
}

export const maybeButton = (root: ParentNode, label: string): HTMLButtonElement | undefined => $$(root, "button").find((element) => element.textContent === label) as HTMLButtonElement | undefined;

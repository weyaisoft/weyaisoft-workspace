// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0062
// The Playwright fixtures every acceptance spec shares. One real stack per browser project (stack.ts), started before
// the project's first test and stopped after its last; every browser context the tests make fails its test on a page
// error, a Content-Security-Policy violation or a console error that is not one of the few the product causes on purpose.

import { type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page, type Request, type WebSocketRoute, test as base, expect } from "@playwright/test";
import { AVATAR_URL, OIDC_AVATAR_URL, PORT_WAIT_LIMIT_MS, type Stack, startStack } from "./stack.js";

export { expect };

// A 1x1 transparent PNG, the avatar the browser is given in place of a request to an outside host.
const AVATAR_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

// The browser console lines the product causes on purpose and nothing else (the 401 of POST /auth/token once the session
// has ended, the 403 reverification_required, the 404 the admin routes answer to anyone not listed as an admin, the 400
// of the hub's refused-site page at its authorize route, and requests a navigation aborts).
function expectedConsoleLine(text: string, url: string): boolean {
  if (/\b401\b/.test(text) && /\/auth\/token(\?|$)/.test(url)) return true;
  if (/\b403\b/.test(text) && /\/auth\//.test(url)) return true;
  if (/\b404\b/.test(text) && /\/auth\/admin\//.test(url)) return true;
  if (/\b400\b/.test(text) && /\/auth\/oidc\/authorize(\?|$)/.test(url)) return true;
  return /ERR_ABORTED|NS_BINDING_ABORTED|NS_ERROR_ABORT|\baborted\b|\bcancell?ed\b/i.test(text);
}

// How each engine names a request that ended before any answer because the page navigated away (or stopped).
const CUT_SHORT = /^(?:net::ERR_ABORTED|NS_BINDING_ABORTED|Load request cancelled)$/;

/** Whether a URL is on one of the stack's loopback hosts (the app, the hub, a second app, a Convex backend). */
function onLoopback(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return /^(?:https?|wss?):$/.test(protocol) && (hostname === "localhost" || hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/**
 * The page errors an engine reports when a navigation cuts a load short, told from the real failures with the same words
 * (tests/acceptance/app/guard.spec.ts shows both):
 * - Firefox, a dynamic import whose module, or a module it imports, was still loading: "TypeError: error loading
 *   dynamically imported module: <url>". A module that is missing, answers an error or has its connection reset gets
 *   the same words, so the line is expected only when the request for that very module ended cut short, before any
 *   answer (cutShort).
 * - WebKit, a fetch a page starts once it is navigating away: "Fetch API cannot load <url> due to access control
 *   checks.". A cross-origin request the server does not allow gets the same line, and also "Origin <origin> is not
 *   allowed by Access-Control-Allow-Origin. …" as a console error, which stays a problem.
 */
function navigationAbort(text: string, cutShort: ReadonlySet<string>): boolean {
  const imported = /^TypeError: error loading dynamically imported module: (\S+)$/.exec(text)?.[1];
  if (imported !== undefined) return onLoopback(imported) && cutShort.has(imported);
  const fetched = /^Fetch API cannot load (\S+) due to access control checks\.$/.exec(text)?.[1];
  return fetched !== undefined && onLoopback(fetched);
}

/**
 * Firefox's console error "The connection to <ws url> was interrupted while the page was loading." means the server
 * reset the socket, and a navigation causes it when the server answers the page's close with a reset. It is expected
 * only for the Convex client's sync socket to a loopback backend (ws:, /api/<version>/sync): that socket belongs to
 * Convex's client and backend, not this product, the client reconnects by itself, and a backend that is really down
 * fails the test's own steps. The same line for any other socket stays a problem.
 */
function convexSyncReset(text: string): boolean {
  const url = /^\[JavaScript Error: "The connection to (\S+) was interrupted while the page was loading\."/.exec(text)?.[1];
  if (url === undefined || !onLoopback(url)) return false;
  const { protocol, pathname } = new URL(url);
  return protocol === "ws:" && /^\/api\/\d+(?:\.\d+)*\/sync$/.test(pathname);
}

/**
 * The text of a page error as the engine wrote it. Playwright's WebKit driver turns a console line WebKit writes as a
 * script error into a page error by splitting it at its first colon and dropping the character after it; when that colon
 * is a URL's, the name ends with the scheme and the message holds the rest of the URL, so the line is put back together.
 */
function pageErrorText(error: Error): string {
  if (/\b(?:https?|wss?)$/.test(error.name) && error.message.startsWith("/")) return `${error.name}:/${error.message}`;
  return error.name === "" ? error.message : `${error.name}: ${error.message}`;
}

/** What the browser reported during one test, in the order it happened. */
export interface Guard {
  readonly problems: string[];
  /** Console lines a test causes itself (by answering a request with an error) and names here, so they are not problems. */
  readonly allowed: RegExp[];
  /** Every console error line the browser wrote that the product causes on purpose, and every page error a navigation caused, for the report. */
  readonly expected: string[];
}

const CSP_LISTENER = `
  document.addEventListener("securitypolicyviolation", (event) => {
    window.__evoReport("csp", event.violatedDirective + " blocked " + (event.blockedURI || "inline"));
  });
`;

/**
 * Passkey autofill off unless a case asks for it (allowPasskeyAutofill). Playwright's virtual authenticator answers a
 * conditional request at once with the first passkey it holds, with no list and no person, so with autofill on every
 * page that shows the sign-in card's email field would sign in before a case could click anything. The browser's
 * isConditionalMediationAvailable answers false instead; whatever is assigned to it later (the authenticator's
 * credentials.install()) is kept and answered once the case has asked for autofill.
 */
const AUTOFILL_OFF = `
  (() => {
    const constructor = globalThis.PublicKeyCredential;
    if (typeof constructor !== "function") return;
    let given = constructor.isConditionalMediationAvailable;
    Object.defineProperty(constructor, "isConditionalMediationAvailable", {
      configurable: true,
      get() {
        return globalThis.__evoPasskeyAutofill === true ? given : async () => false;
      },
      set(value) {
        given = value;
      },
    });
  })();
`;

/** Lets the sign-in card's passkey autofill run in this context's pages (passkey-autofill-cases.ts). */
export async function allowPasskeyAutofill(context: BrowserContext): Promise<void> {
  await context.addInitScript("globalThis.__evoPasskeyAutofill = true;");
}

/** Makes the context report page errors, CSP violations and unexpected console errors into the returned guard. */
export async function instrument(context: BrowserContext): Promise<Guard> {
  const guard: Guard = { problems: [], allowed: [], expected: [] };
  await context.exposeBinding("__evoReport", (_source, kind: string, detail: string) => {
    guard.problems.push(`${kind}: ${detail}`);
  });
  await context.addInitScript(CSP_LISTENER);
  await context.addInitScript(AUTOFILL_OFF);
  // The URLs whose latest request ended cut short (each engine reports that before the page error it causes).
  const cutShort = new Set<string>();
  const answered = new WeakSet<Request>();
  context.on("request", (request) => cutShort.delete(request.url()));
  context.on("response", (response) => answered.add(response.request()));
  context.on("requestfailed", (request) => {
    if (!answered.has(request) && CUT_SHORT.test(request.failure()?.errorText ?? "")) cutShort.add(request.url());
  });
  context.on("weberror", (error) => {
    const text = pageErrorText(error.error());
    if (navigationAbort(text, cutShort)) guard.expected.push(`page error: ${text}`);
    else guard.problems.push(`page error: ${text}`);
  });
  context.on("console", (message) => {
    if (message.type() !== "error") return;
    const location = message.location().url;
    if (expectedConsoleLine(message.text(), location) || convexSyncReset(message.text()) || guard.allowed.some((pattern) => pattern.test(message.text()))) guard.expected.push(`${message.text()} (${location})`);
    else guard.problems.push(`console error: ${message.text()} (${location || "no url"})`);
  });
  // The fakes' avatars are https addresses on a reserved host: the browser gets a picture without any outside request.
  for (const url of [AVATAR_URL, OIDC_AVATAR_URL]) await context.route(url, (route) => route.fulfill({ status: 200, contentType: "image/png", body: AVATAR_PNG }));
  return guard;
}

interface TestFixtures {
  /** A function that makes another instrumented context of this project's browser, closed at the end of the test. */
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guards: Guard[];
  /** Empties the stack's rate-limit buckets before each case (Stack.clearRateLimits). */
  freshRateLimits: void;
}

interface WorkerFixtures {
  stack: Stack;
}

async function warmUp(browser: Browser, stack: Stack): Promise<void> {
  // Vite optimises its dependencies when a page first asks for them and can reload that page once; two passes over every
  // page settle it before a test starts.
  const context = await browser.newContext({ baseURL: stack.origin });
  try {
    const page = await context.newPage();
    for (let pass = 0; pass < 2; pass++) {
      for (const path of ["/", "/sign-in", "/protected", "/profile"]) {
        await page.goto(path, { waitUntil: "networkidle", timeout: 120_000 });
      }
    }
  } finally {
    await context.close();
  }
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  stack: [
    async ({ browser }, use) => {
      const stack = await startStack();
      try {
        await warmUp(browser, stack);
        console.log(`acceptance stack: started in ${JSON.stringify(stack.timings)} s; ${stack.bindCheck}`);
        await use(stack);
      } finally {
        await stack.stop();
      }
    },
    { scope: "worker", timeout: 600_000 + PORT_WAIT_LIMIT_MS },
  ],

  baseURL: async ({ stack }, use) => {
    await use(stack.origin);
  },

  // Every case reaches the app from 127.0.0.1, so the buckets counted per client address are shared by a worker's cases:
  // 10 sign-ups an hour (email_sign_up) are used up long before a run ends. Each case starts with them empty, as it would
  // alone on a new stack; a case that meets a limit meets it within itself.
  freshRateLimits: [
    async ({ stack }, use) => {
      await stack.clearRateLimits();
      await use();
    },
    { auto: true },
  ],

  guards: async ({ stack }, use, testInfo) => {
    const guards: Guard[] = [];
    await use(guards);
    // The app server's own log (it names settings, never a value) goes with a test that did not pass.
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach("app-server-output", { body: stack.appOutput().slice(-8_000), contentType: "text/plain" });
    }
    const expected = guards.flatMap((guard) => guard.expected);
    if (expected.length > 0) await testInfo.attach("expected-console-lines", { body: expected.join("\n"), contentType: "text/plain" });
    const problems = guards.flatMap((guard) => guard.problems);
    expect(problems, "the browser reported something the product does not cause on purpose").toEqual([]);
  },

  context: async ({ context, guards }, use) => {
    guards.push(await instrument(context));
    await use(context);
  },

  newContext: async ({ browser, stack, guards, viewport, userAgent, deviceScaleFactor }, use) => {
    const made: BrowserContext[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({ baseURL: stack.origin, viewport, userAgent, deviceScaleFactor, ...options });
      guards.push(await instrument(context));
      made.push(context);
      return context;
    });
    for (const context of made) await context.close();
  },
});

// ---- helpers the specs share ----

/** A fake GitHub user, by number: each test signs in as its own so no test sees another's sessions. */
export interface FakeUser {
  readonly id: number;
  readonly login: string;
  readonly name: string;
}

export function fakeUser(id: number): FakeUser {
  return { id, login: `user${id}`, name: `Test User ${id}` };
}

/**
 * Clicks an element of a server-rendered page once React has attached its handlers to it: a click before that is
 * swallowed, because the server's markup has no handler yet.
 */
export async function clickWhenHydrated(target: Locator): Promise<void> {
  await expect.poll(() => target.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")))).toBe(true);
  await target.click();
}

/** Signs the context's page in through the sign-in page and the fake GitHub, and waits for the signed-in header. */
export async function signIn(page: Page, stack: Stack, user: FakeUser, to = "/"): Promise<void> {
  stack.fake.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL });
  await page.goto(`/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.waitForURL((url) => url.pathname === to, { timeout: 60_000 });
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/**
 * Waits until the page has stopped loading. The development server serves the app as many small modules, and WebKit
 * reports a page error when a navigation cuts one of those loads short, so a test that navigates again straight after a
 * load lets the load finish first.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
}

/** The access token this context's cookies can fetch now, through the app's own refresh endpoint. */
export async function fetchAccessToken(page: Page): Promise<string> {
  const result = await page.evaluate(async () => {
    const response = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    return { status: response.status, body: response.status === 200 ? ((await response.json()) as { accessToken?: string }) : null };
  });
  if (result.status !== 200 || typeof result.body?.accessToken !== "string") throw new Error(`POST /auth/token answered ${result.status}`);
  return result.body.accessToken;
}

/** The cookie names of the example's config: the development cookie mode with the default prefix. */
export const COOKIES = { session: "evo_session", refresh: "evo_refresh", uat: "evo_uat", oauth: "evo_oauth" } as const;

/** The value of one cookie of the context, or null. */
export async function cookieValue(context: BrowserContext, name: string): Promise<string | null> {
  return (await context.cookies()).find((cookie) => cookie.name === name)?.value ?? null;
}

/** The session id uat names ({signedInSeconds}.{sessionId}), or null. */
export async function sessionIdOf(context: BrowserContext): Promise<string | null> {
  const uat = await cookieValue(context, COOKIES.uat);
  return uat === null ? null : (/^[1-9][0-9]*\.([A-Za-z0-9_-]{22})$/.exec(uat)?.[1] ?? null);
}

/** What the browser did on the wire while a page was watched. */
export interface Traffic {
  /**
   * Every main-frame document request of a navigation, redirect hops included, in order, with the status it was answered
   * with: null for a hop the engine does not report an answer for (Firefox reports none for a redirect).
   */
  readonly documents: { readonly status: number | null; readonly url: string }[];
  /** The path and query of each entry of documents. */
  paths(): string[];
  /** Every POST to the app's /auth/token the page made, in order, with whether more than one was in flight. */
  readonly tokenPosts: { readonly status: number | null }[];
  /** The most POSTs to /auth/token that were in flight at once. */
  maxInFlight: number;
  /** How many POSTs to /auth/token have been sent and not yet answered (or failed) right now. */
  inFlight(): number;
  /** The paths of the document responses that were the handshake. */
  handshakes(): string[];
}

/** Starts watching a page's main-frame documents and its POSTs to /auth/token. Call it before the first navigation. */
export function watchTraffic(page: Page): Traffic {
  const documents: Traffic["documents"][number][] = [];
  const tokenPosts: Traffic["tokenPosts"][number][] = [];
  let inFlight = 0;
  const traffic: Traffic = {
    documents,
    tokenPosts,
    maxInFlight: 0,
    inFlight: () => inFlight,
    paths: () => documents.map(({ url }) => `${new URL(url).pathname}${new URL(url).search}`),
    handshakes: () => documents.filter(({ url }) => new URL(url).pathname === "/auth/handshake").map(({ url }) => url),
  };
  const isTokenPost = (method: string, url: string): boolean => method === "POST" && new URL(url).pathname === "/auth/token";
  const open = new Map<unknown, { status: number | null }>();
  page.on("request", (request) => {
    if (!isTokenPost(request.method(), request.url())) return;
    const entry = { status: null as number | null };
    open.set(request, entry);
    tokenPosts.push(entry);
    inFlight += 1;
    traffic.maxInFlight = Math.max(traffic.maxInFlight, inFlight);
  });
  const finish = (request: unknown, status: number | null): void => {
    const entry = open.get(request);
    if (entry === undefined) return;
    entry.status = status;
    open.delete(request);
    inFlight -= 1;
  };
  page.on("requestfailed", (request) => finish(request, null));
  // Every document request of the main frame is an entry, each hop of a redirect included: the engines differ in whether
  // they report an answer for a hop, but all report the request.
  const entries = new Map<unknown, { status: number | null; url: string }>();
  page.on("request", (request) => {
    if (request.resourceType() !== "document" || request.frame() !== page.mainFrame()) return;
    const entry = { status: null as number | null, url: request.url() };
    entries.set(request, entry);
    documents.push(entry);
  });
  page.on("response", (response) => {
    const request = response.request();
    // A response is reported before the page's script can read it, so the next POST never starts before this one is closed.
    finish(request, response.status());
    const entry = entries.get(request);
    if (entry !== undefined) entry.status = response.status();
  });
  return traffic;
}

/** The kinds of message the page's Convex client sent over its WebSocket, in order, never their contents. */
export interface ConvexFrames {
  readonly types: string[];
  count(type: string): number;
  /**
   * Sends the page the keep-alive message the Convex server sends on its own every few seconds. The client reconnects when
   * it has heard nothing for 60 s of its own time; Playwright's clock moves that time on faster than the server's real
   * messages arrive, so the test delivers one for each step of the clock, as real time would have.
   */
  heartbeat(): void;
}

/**
 * Passes the page's Convex WebSocket through to the real deployment and counts the client's outgoing messages by type.
 * Call it before the page opens the connection.
 */
export async function watchConvex(page: Page, stack: Stack): Promise<ConvexFrames> {
  const types: string[] = [];
  const open = new Set<WebSocketRoute>();
  const port = new URL(stack.convexUrl).port;
  await page.routeWebSocket(
    (url) => url.port === port && url.pathname.includes("/sync"),
    (socket) => {
      const server = socket.connectToServer();
      open.add(socket);
      socket.onClose(() => open.delete(socket));
      socket.onMessage((message) => {
        try {
          const parsed = JSON.parse(typeof message === "string" ? message : message.toString("utf8")) as { type?: unknown };
          if (typeof parsed.type === "string") types.push(parsed.type);
        } catch {
          // Not a JSON text frame: not one of the client's messages.
        }
        server.send(message);
      });
      server.onMessage((message) => socket.send(message));
    },
  );
  return {
    types,
    count: (type) => types.filter((each) => each === type).length,
    heartbeat() {
      for (const socket of open) socket.send(JSON.stringify({ type: "Ping" }));
    },
  };
}

/**
 * Counts, in the page, how many times the provider has started: each start opens exactly one BroadcastChannel. A page
 * served by the development server starts it twice, because React runs an effect, undoes it and runs it again; a built
 * page starts it once. Add it to the context before the first navigation; read it with providerStarts.
 */
export const PROVIDER_START_COUNTER = `
  (() => {
    const Original = window.BroadcastChannel;
    if (typeof Original !== "function") return;
    window.__evoStarts = 0;
    window.BroadcastChannel = class extends Original {
      constructor(name) {
        super(name);
        if (name === "evo-auth") window.__evoStarts += 1;
      }
    };
  })();
`;

/**
 * Counts, in the page, the tokens its provider has taken and timed. The provider takes a token from a POST /token answer,
 * sets the timer of its next refresh from it, and then tells the other tabs on the BroadcastChannel "evo-auth" with a
 * "token" message: that message is the point at which the page has done with the answer. Install it before the first
 * navigation.
 */
export const TOKEN_ADOPTION_COUNTER = `
  (() => {
    const original = window.BroadcastChannel && window.BroadcastChannel.prototype.postMessage;
    if (typeof original !== "function") return;
    window.__evoTokensTaken = 0;
    window.BroadcastChannel.prototype.postMessage = function (message) {
      if (this.name === "evo-auth" && message && message.type === "token") window.__evoTokensTaken += 1;
      return original.call(this, message);
    };
  })();
`;

/** How many tokens the page's provider has taken since TOKEN_ADOPTION_COUNTER was installed. */
export function tokensTaken(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __evoTokensTaken?: number }).__evoTokensTaken ?? 0);
}

/** How many times the page's provider has started since PROVIDER_START_COUNTER was installed. */
export function providerStarts(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __evoStarts?: number }).__evoStarts ?? 0);
}

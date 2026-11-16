// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0024 ARC-0025 IMP-0024 TST-0022 TST-0023 TST-0024 TST-0025 TST-0026 TST-0062
// The browser guard of fixtures.ts (no stack): what an engine reports when a navigation cuts a load short is expected,
// and the real failures each of those reports could be mistaken for are still problems. Each case loads a small page
// from a server on loopback that this file starts, makes the engine report one thing, and reads the guard.

import { createHash } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { Socket } from "node:net";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { type Guard, instrument } from "./fixtures.js";

/** A host outside loopback; the browser never reaches it, because each case that names it answers it itself. */
const OUTSIDE = "http://guard.evo-auth.invalid";

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

interface Site {
  /** The page origin, http://127.0.0.1:{port}. */
  readonly origin: string;
  /** Another loopback origin, which answers without Access-Control-Allow-Origin. */
  readonly otherOrigin: string;
  /** A WebSocket server on 127.0.0.2, a loopback address that is none of the stack's hosts. */
  readonly elsewhereWs: string;
  /** A loopback port nothing listens on. */
  readonly refusedPort: number;
  /** Serves a page at {origin}/page/{name} whose body is this markup. */
  page(name: string, body: string): string;
  /** Resolves once the server has received a request (or WebSocket upgrade) for this path. */
  received(path: string): Promise<void>;
  close(): Promise<void>;
}

async function listen(server: Server, host = "127.0.0.1"): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the guard's test server has no port");
  return address.port;
}

/**
 * The loopback server the cases load: /slow/* is never answered, /missing.js answers 404, /broken.js 500, /reset/*
 * closes the connection without an answer, /parent.js imports /slow/child.js, /slow-doc answers after 1.5 s, /data
 * answers 200 without Access-Control-Allow-Origin. WebSockets complete the handshake and stay open; /ws-reset, or any
 * path with ?then=reset, resets the connection 300 ms after it opens, and /ws-reset-on-close, or ?then=reset-on-close,
 * resets it when the browser sends anything (the close a navigation sends). A third server, on 127.0.0.2, takes only
 * WebSockets.
 */
async function startSite(): Promise<Site> {
  const pages = new Map<string, string>();
  const seen = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const sockets = new Set<Socket>();
  const mark = (path: string): void => {
    seen.add(path);
    for (const resolve of waiting.get(path) ?? []) resolve();
    waiting.delete(path);
  };
  const script = (response: ServerResponse, status: number, body: string): void => void response.writeHead(status, { "content-type": "text/javascript" }).end(body);
  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    const path = new URL(request.url ?? "/", "http://loopback").pathname;
    mark(path);
    if (path.startsWith("/slow/")) return;
    if (path.startsWith("/reset/")) return void request.socket.destroy();
    if (path === "/missing.js") return void response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    if (path === "/broken.js") return script(response, 500, "export {};");
    if (path === "/parent.js") return script(response, 200, 'import "/slow/child.js";\nexport {};');
    if (path === "/data") return void response.writeHead(200, { "content-type": "application/json" }).end("{}");
    if (path === "/slow-doc") return void setTimeout(() => response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>next</title><p>next</p>"), 1_500);
    const body = path.startsWith("/page/") ? pages.get(path.slice("/page/".length)) : undefined;
    if (body === undefined) return void response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>guard</title>${body}`);
  };
  const servers = [createServer(handle), createServer(handle), createServer(handle)];
  for (const server of servers) {
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    server.on("upgrade", (request: IncomingMessage, socket: Socket) => {
      const url = new URL(request.url ?? "/", "http://loopback");
      const path = url.pathname;
      const then = url.searchParams.get("then");
      socket.on("error", () => undefined);
      const accept = createHash("sha1").update(`${String(request.headers["sec-websocket-key"])}${WEBSOCKET_GUID}`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      if (path === "/ws-reset" || then === "reset") setTimeout(() => socket.resetAndDestroy(), 300);
      if (path === "/ws-reset-on-close" || then === "reset-on-close") socket.once("data", () => socket.resetAndDestroy());
      mark(path);
    });
  }
  const [port, otherPort] = [await listen(servers[0] as Server), await listen(servers[1] as Server)];
  const elsewherePort = await listen(servers[2] as Server, "127.0.0.2");
  const probe = createServer();
  const refusedPort = await listen(probe);
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    otherOrigin: `http://127.0.0.1:${otherPort}`,
    elsewhereWs: `ws://127.0.0.2:${elsewherePort}`,
    refusedPort,
    page(name, body) {
      pages.set(name, body);
      return `${origin}/page/${name}`;
    },
    received: (path) => (seen.has(path) ? Promise.resolve() : new Promise((resolve) => waiting.set(path, [...(waiting.get(path) ?? []), resolve]))),
    async close() {
      for (const socket of sockets) socket.destroy();
      await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
    },
  };
}

const inModule = (code: string): string => `<script type="module">${code}</script>`;
const OPEN_SOCKET = (url: string): string => inModule(`window.__socket = new WebSocket(${JSON.stringify(url)}); window.__socket.onopen = () => { window.__open = true; };`);

async function socketOpen(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __open?: boolean }).__open === true);
}

interface Watched {
  readonly guard: Guard;
  /** Every console error and page error the engine reported, whatever the guard made of it. */
  readonly reports: string[];
  readonly page: Page;
}

let site: Site;

test.beforeAll(async () => {
  site = await startSite();
});

test.afterAll(async () => {
  await site.close();
});

async function watched(context: BrowserContext): Promise<Watched> {
  const guard = await instrument(context);
  const reports: string[] = [];
  context.on("console", (message) => {
    if (message.type() === "error") reports.push(`console error: ${message.text()}`);
  });
  context.on("weberror", (error) => reports.push(`page error: ${error.error().name}: ${error.error().message}`));
  return { guard, reports, page: await context.newPage() };
}

/** Lets reports that arrive after a navigation reach the guard before it is read. */
async function quiet(page: Page): Promise<void> {
  await page.waitForTimeout(1_500);
}

/** What the engine of this project writes for the load a navigation cuts short, by case; nothing where not listed. */
const NAVIGATION_LINE: Record<string, Partial<Record<string, RegExp>>> = {
  import: { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/127\.0\.0\.1:\d+\/slow\/module\.js$/ },
  child: { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/127\.0\.0\.1:\d+\/slow\/child\.js$/ },
  fetch: { webkit: /^page error: Fetch API cannot load http:\/\/127\.0\.0\.1:\d+\/data due to access control checks\.$/ },
  syncClose: { firefox: /^\[JavaScript Error: "The connection to ws:\/\/127\.0\.0\.1:\d+\/api\/1\.49\.0\/sync\?then=reset-on-close was interrupted while the page was loading\."/ },
  syncReset: { firefox: /^\[JavaScript Error: "The connection to ws:\/\/127\.0\.0\.1:\d+\/api\/1\.49\.0\/sync\?then=reset was interrupted while the page was loading\."/ },
};

/** Checks that the guard took the engine's report of a cut-short load as expected, and holds no problem. */
async function expectAllowed(seen: Watched, kind: keyof typeof NAVIGATION_LINE, browserName: string): Promise<void> {
  const line = NAVIGATION_LINE[kind]?.[browserName];
  if (line !== undefined) await expect.poll(() => seen.guard.expected.some((each) => line.test(each)), { message: `the guard took ${String(line)} as expected` }).toBe(true);
  await quiet(seen.page);
  expect(seen.guard.problems).toEqual([]);
  test.info().annotations.push({ type: "expected", description: seen.guard.expected.join("\n") || "the engine reported nothing" });
}

/**
 * The controls an engine reports nothing about at all, so the guard has nothing to fail on: Chromium writes no line when
 * a server resets an open WebSocket, Chromium and WebKit none when the server answers a navigation's close with a reset,
 * and only Firefox reports an import a navigation cut short.
 */
const SILENT: Record<string, readonly string[]> = {
  chromium: ["websocket reset", "close answered by a reset", "outside import", "sync elsewhere"],
  firefox: [],
  webkit: ["close answered by a reset", "outside import"],
};

/**
 * The problem that proves a control, where the engine writes the same words as for a cut-short load: the guard must hold
 * that very line as a problem, not only some other line.
 */
const SAME_WORDS: Record<string, Partial<Record<string, RegExp>>> = {
  "missing module": { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/127\.0\.0\.1:\d+\/missing\.js$/ },
  "broken module": { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/127\.0\.0\.1:\d+\/broken\.js$/ },
  "reset module": { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/127\.0\.0\.1:\d+\/reset\/module\.js$/ },
  "outside import": { firefox: /^page error: TypeError: error loading dynamically imported module: http:\/\/guard\.evo-auth\.invalid\/module\.js$/ },
  "websocket reset": { firefox: /^console error: .*The connection to ws:\/\/127\.0\.0\.1:\d+\/ws-reset was interrupted while the page was loading\./ },
  "close answered by a reset": { firefox: /^console error: .*The connection to ws:\/\/127\.0\.0\.1:\d+\/ws-reset-on-close was interrupted while the page was loading\./ },
  "cross-origin fetch": { webkit: /^console error: Origin http:\/\/127\.0\.0\.1:\d+ is not allowed by Access-Control-Allow-Origin\./ },
  // WebKit's words for the reset depend on its network layer: curl's receive error (56) on Windows, libsoup's on Linux.
  "sync reset": { webkit: /^console error: WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/api\/1\.49\.0\/sync\?then=reset' failed: (WebSocket network error: error code 56|Error receiving data: Connection reset by peer)/ },
  "sync elsewhere": { firefox: /^console error: .*The connection to ws:\/\/127\.0\.0\.2:\d+\/api\/1\.49\.0\/sync\?then=reset was interrupted while the page was loading\./ },
  "outside fetch": { webkit: /^page error: Fetch API cannot load http:\/\/guard\.evo-auth\.invalid\/data due to access control checks\.$/ },
};

/** Checks that the guard holds a problem for a real failure, or that the engine reported nothing at all. */
async function expectProblem(seen: Watched, control: string, browserName: string): Promise<void> {
  if (SILENT[browserName]?.includes(control) === true) {
    await quiet(seen.page);
    expect(seen.reports, `${browserName} reports nothing for ${control}`).toEqual([]);
    test.info().annotations.push({ type: "silent", description: `${browserName} reports nothing for ${control}` });
    return;
  }
  const line = SAME_WORDS[control]?.[browserName];
  if (line === undefined) await expect.poll(() => seen.guard.problems.length, { message: `the guard holds a problem for ${control}`, timeout: 20_000 }).toBeGreaterThan(0);
  else await expect.poll(() => seen.guard.problems.some((each) => line.test(each)), { message: `the guard holds ${String(line)} as a problem`, timeout: 20_000 }).toBe(true);
  test.info().annotations.push({ type: "problems", description: seen.guard.problems.join("\n") });
}

test.describe("the browser guard: a navigation that cuts a load short is expected", () => {
  test("a dynamic import a navigation cuts short", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("import", inModule('import("/slow/module.js");')), { waitUntil: "commit" });
    await site.received("/slow/module.js");
    await seen.page.goto(`${site.origin}/data`);
    await expectAllowed(seen, "import", browserName);
  });

  test("a module that a dynamically imported module imports, cut short by a navigation", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("child", inModule('import("/parent.js");')), { waitUntil: "commit" });
    await site.received("/slow/child.js");
    await seen.page.goto("about:blank");
    await expectAllowed(seen, "child", browserName);
  });

  test("a fetch a page starts after it began navigating away", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("assign", inModule('location.assign("/slow-doc"); setTimeout(() => fetch("/data", { method: "POST" }).catch(() => {}), 300);')));
    await seen.page.waitForURL(`${site.origin}/slow-doc`);
    await expectAllowed(seen, "fetch", browserName);
  });

  test("a fetch a test starts in a page that is navigating", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("idle", "<p>idle</p>"));
    const going = seen.page.goto(`${site.origin}/slow-doc`);
    await site.received("/slow-doc");
    // The fetch either runs in the page being left or is refused because that page is going: either is the navigation's.
    await seen.page.evaluate(() => fetch("/data", { method: "POST" }).then((response) => response.status)).catch(() => -1);
    await going;
    await expectAllowed(seen, "fetch", browserName);
  });

  test("a navigation whose Convex sync socket close the loopback server answers with a reset", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("sync-close", OPEN_SOCKET(`${site.origin.replace("http:", "ws:")}/api/1.49.0/sync?then=reset-on-close`)));
    await socketOpen(seen.page);
    await seen.page.goto("about:blank");
    await expectAllowed(seen, "syncClose", browserName);
  });

  test("a loopback server that resets an open Convex sync socket (WebKit's own line for it stays a problem)", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("sync-reset", OPEN_SOCKET(`${site.origin.replace("http:", "ws:")}/api/1.49.0/sync?then=reset`)));
    // Only Firefox's line is the Convex socket's expected reset; WebKit writes a line of its own, which the guard keeps.
    if (browserName === "webkit") await expectProblem(seen, "sync reset", browserName);
    else await expectAllowed(seen, "syncReset", browserName);
  });
});

test.describe("the browser guard: the real failures with the same words are still problems", () => {
  test("a dynamic import of a module that is missing", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("missing", inModule('import("/missing.js");')));
    await expectProblem(seen, "missing module", browserName);
  });

  test("a dynamic import of a module that answers 500", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("broken", inModule('import("/broken.js");')));
    await expectProblem(seen, "broken module", browserName);
  });

  test("a dynamic import whose connection is closed without an answer", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("reset-module", inModule('import("/reset/module.js");')));
    await expectProblem(seen, "reset module", browserName);
  });

  test("a dynamic import from a host outside loopback, cut short by a navigation", async ({ context, browserName }) => {
    const seen = await watched(context);
    // The request is held by the test and never reaches the network; the navigation cuts it short.
    await context.route(`${OUTSIDE}/**`, () => undefined);
    const requested = seen.page.waitForRequest(`${OUTSIDE}/module.js`);
    await seen.page.goto(site.page("outside-import", inModule(`import(${JSON.stringify(`${OUTSIDE}/module.js`)});`)), { waitUntil: "commit" });
    await requested;
    await seen.page.goto(`${site.origin}/data`);
    await expectProblem(seen, "outside import", browserName);
  });

  test("a WebSocket to a port that refuses connections", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("refused", inModule(`new WebSocket("ws://127.0.0.1:${site.refusedPort}/sync");`)));
    await expectProblem(seen, "refused websocket", browserName);
  });

  test("a WebSocket the server resets while it is open", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("ws-reset", OPEN_SOCKET(`${site.origin.replace("http:", "ws:")}/ws-reset`)));
    await expectProblem(seen, "websocket reset", browserName);
  });

  test("a navigation whose WebSocket close the server answers with a reset (it reads as a server reset)", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("close-reset", OPEN_SOCKET(`${site.origin.replace("http:", "ws:")}/ws-reset-on-close`)));
    await socketOpen(seen.page);
    await seen.page.goto("about:blank");
    await expectProblem(seen, "close answered by a reset", browserName);
  });

  test("a socket at the Convex sync path on 127.0.0.2, none of the stack's hosts, that the server resets", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("sync-elsewhere", OPEN_SOCKET(`${site.elsewhereWs}/api/1.49.0/sync?then=reset`)));
    await expectProblem(seen, "sync elsewhere", browserName);
  });

  test("a cross-origin fetch the server does not allow, its rejection handled", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("cors", inModule(`fetch(${JSON.stringify(`${site.otherOrigin}/data`)}, { method: "POST" }).catch(() => {});`)));
    await expectProblem(seen, "cross-origin fetch", browserName);
  });

  test("a same-origin fetch whose connection is closed without an answer", async ({ context, browserName }) => {
    const seen = await watched(context);
    await seen.page.goto(site.page("reset-fetch", inModule('fetch("/reset/data");')));
    await expectProblem(seen, "reset fetch", browserName);
  });

  test("a fetch to a host outside loopback that a page starts after it began navigating away", async ({ context, browserName }) => {
    const seen = await watched(context);
    await context.route(`${OUTSIDE}/**`, (route) => route.abort("failed"));
    await seen.page.goto(site.page("outside-fetch", inModule(`location.assign("/slow-doc"); setTimeout(() => fetch(${JSON.stringify(`${OUTSIDE}/data`)}).catch(() => {}), 300);`)));
    await seen.page.waitForURL(`${site.origin}/slow-doc`);
    await expectProblem(seen, "outside fetch", browserName);
  });
});

/**
 * A headless Chrome or Edge, driven through its DevTools protocol with Node's own WebSocket: no new package (the visual
 * design's V0, docs/design/visual-atlas.md §5: Chrome and Edge are on this PC, and Node 22+ has a WebSocket client).
 *
 * The browser starts hidden in a fresh profile under temp, says which port it listens on in DevToolsActivePort, and is
 * closed (its profile removed) when the capture ends, whatever happened.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where Chromium browsers usually live, by platform, Chrome first (checked, 2026-11-25: both on this PC). */
const KNOWN: Record<string, string[]> = {
  win32: [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  ],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"],
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"],
};

/** The browser to use: the setting's path when given, else the first known one present; null when there is none. */
export function findBrowser(setting: string, platform: string = process.platform): string | null {
  if (setting) return existsSync(setting) ? setting : null;
  return (KNOWN[platform] ?? []).find((p) => existsSync(p)) ?? null;
}

interface Pending {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  method: string;
}

/** One page in a running browser, and the protocol calls to it. */
export interface Page {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Resolves on the next event of this name on the page (or rejects when `ms` pass first). */
  next(event: string, ms: number): Promise<Record<string, unknown>>;
  /** The browser's own name and version (Browser.getVersion). */
  version: { product: string; userAgent: string };
  close(): Promise<void>;
}

/** Starts the browser hidden and opens one page. `waitMs` bounds the start and each awaited event (setting load_wait_ms). */
export async function openPage(browser: string, waitMs: number): Promise<Page> {
  const profile = mkdtempSync(join(tmpdir(), "sieve-visual-"));
  const child: ChildProcess = spawn(
    browser,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--mute-audio",
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let exited = false;
  child.on("exit", () => (exited = true));
  const cleanup = () => {
    try {
      if (!exited) child.kill();
    } catch {
      // already gone
    }
    // The profile can stay locked for a moment after the browser exits on Windows.
    setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }), 300).unref?.();
  };
  try {
    const port = await activePort(profile, waitMs, () => exited);
    const ws = new WebSocket(`ws://127.0.0.1:${port.port}${port.path}`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("the browser's DevTools socket refused the connection")), { once: true });
    });
    let id = 0;
    const pending = new Map<number, Pending>();
    const waiters: { event: string; session: string; resolve: (p: Record<string, unknown>) => void }[] = [];
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(String(m.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
      if (msg.id !== undefined) {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result ?? {});
        return;
      }
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i]!;
        if (w.event === msg.method && w.session === (msg.sessionId ?? "")) {
          waiters.splice(i, 1);
          w.resolve(msg.params ?? {});
        }
      }
    });
    ws.addEventListener("close", () => {
      for (const p of pending.values()) p.reject(new Error(`${p.method}: the browser closed its DevTools socket`));
      pending.clear();
    });
    const call = (method: string, params: Record<string, unknown> = {}, sessionId = "") =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject, method });
        ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    const version = (await call("Browser.getVersion")) as { product: string; userAgent: string };
    const { targetId } = (await call("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const { sessionId } = (await call("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    return {
      version: { product: version.product, userAgent: version.userAgent },
      send: (method, params = {}) => call(method, params, sessionId),
      next: (event, ms) =>
        new Promise((resolve, reject) => {
          const w = { event, session: sessionId, resolve: (p: Record<string, unknown>) => (clearTimeout(timer), resolve(p)) };
          const timer = setTimeout(() => {
            const at = waiters.indexOf(w);
            if (at >= 0) waiters.splice(at, 1);
            reject(new Error(`no ${event} within ${ms} ms`));
          }, ms);
          waiters.push(w);
        }),
      close: async () => {
        try {
          await Promise.race([call("Browser.close"), new Promise((r) => setTimeout(r, 2000))]);
        } catch {
          // closing anyway
        }
        try {
          ws.close();
        } catch {
          // gone
        }
        cleanup();
      },
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** The port and browser path the browser wrote to DevToolsActivePort in its profile. */
async function activePort(profile: string, waitMs: number, gone: () => boolean): Promise<{ port: number; path: string }> {
  const file = join(profile, "DevToolsActivePort");
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (gone()) throw new Error("the browser exited before it opened its DevTools port");
    if (existsSync(file)) {
      const [port, path] = readFileSync(file, "utf8").split(/\r?\n/);
      if (port && path) return { port: Number(port), path };
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`the browser didn't open its DevTools port within ${waitMs} ms`);
}

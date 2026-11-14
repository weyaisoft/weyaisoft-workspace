// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0026 REQ-0030 ARC-0017 ARC-0020 IMP-0020 TST-0019
// Stand-in Convex clients for TST-0019: one that only records setAuth and clearAuth, and one that runs Convex's own
// AuthenticationManager and LocalSyncState (loaded from the installed package) with the server's answers played by the
// test. No socket, deployment or network is involved.

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type { ConvexProviderWithEvoAuthProps } from "../../src/convex/index.js";

export type Fetcher = (args: { forceRefreshToken: boolean }) => Promise<string | null | undefined>;

/** The Convex client's two methods the provider uses, recording every call. */
export class StandInClient {
  readonly setAuthCalls: { readonly fetchToken: Fetcher; readonly onChange: (isAuthenticated: boolean) => void }[] = [];
  clearAuthCount = 0;

  setAuth(fetchToken: Fetcher, onChange: (isAuthenticated: boolean) => void): void {
    this.setAuthCalls.push({ fetchToken, onChange });
  }

  clearAuth(): void {
    this.clearAuthCount++;
  }

  /** The function Convex was given by the first setAuth. */
  fetcher(): Fetcher {
    const call = this.setAuthCalls[0];
    if (call === undefined) throw new Error("setAuth was never called");
    return call.fetchToken;
  }
}

type Client = ConvexProviderWithEvoAuthProps["client"];

export const asClient = (client: Client): Client => client;

// ---- Convex's own authentication manager ----------------------------------------------------------------------------

interface Logger {
  logVerbose(...args: unknown[]): void;
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

interface SyncState {
  setAuth(value: string): { readonly baseVersion: number };
  clearAuth(): unknown;
  hasAuth(): boolean;
}

interface Manager {
  setConfig(fetchToken: Fetcher, onChange: (isAuthenticated: boolean) => void, onRefreshChange?: (isRefreshing: boolean) => void): Promise<void>;
  onTransition(message: unknown): void;
  onAuthError(message: unknown): void;
}

interface Callbacks {
  authenticate(token: string): number;
  stopSocket(): Promise<void>;
  tryRestartSocket(): void;
  pauseSocket(): void;
  resumeSocket(): void;
  clearAuth(): void;
}

const syncDirectory = join(dirname(createRequire(import.meta.url).resolve("convex/package.json")), "dist", "esm", "browser", "sync");

async function loadSync<T>(file: string): Promise<T> {
  return (await import(/* @vite-ignore */ pathToFileURL(join(syncDirectory, file)).href)) as T;
}

const { AuthenticationManager } = await loadSync<{
  AuthenticationManager: new (
    state: SyncState,
    callbacks: Callbacks,
    config: { refreshTokenLeewaySeconds: number; logger: Logger; initialAuthTokenReuse: boolean },
  ) => Manager;
}>("authentication_manager.js");
const { LocalSyncState } = await loadSync<{ LocalSyncState: new () => SyncState }>("local_state.js");

/**
 * A client whose setAuth and clearAuth are Convex's own: setAuth hands the fetcher to a real AuthenticationManager, which
 * decides when to fetch, which token to send and when to report signed out. The server's side is played by confirm()
 * (the server accepts the token last sent) and reject() (it refuses it).
 */
export class RealConvexClient {
  readonly #state: SyncState = new LocalSyncState();
  readonly #manager: Manager;
  #lastBase = -1;
  /** Every fetcher setAuth received, in order. */
  readonly setAuthCalls: Fetcher[] = [];
  /** Every token Convex sent to the server, in order. */
  readonly sent: string[] = [];
  /** Every value Convex reported to the app as isAuthenticated, in order. */
  readonly changes: boolean[] = [];
  /** Every line Convex logged. */
  readonly logLines: string[] = [];
  clearAuthCount = 0;
  /** How many times Convex stopped its socket to re-authenticate. */
  stops = 0;

  constructor() {
    const record = (...args: unknown[]): void => {
      this.logLines.push(args.map(String).join(" "));
    };
    this.#manager = new AuthenticationManager(
      this.#state,
      {
        authenticate: (token) => {
          const message = this.#state.setAuth(token);
          this.sent.push(token);
          this.#lastBase = message.baseVersion;
          return message.baseVersion;
        },
        stopSocket: async () => {
          this.stops++;
        },
        tryRestartSocket: () => undefined,
        pauseSocket: () => undefined,
        resumeSocket: () => undefined,
        clearAuth: () => {
          this.#state.clearAuth();
        },
      },
      { refreshTokenLeewaySeconds: 10, initialAuthTokenReuse: false, logger: { logVerbose: record, log: record, warn: record, error: record } },
    );
  }

  setAuth(fetchToken: Fetcher, onChange: (isAuthenticated: boolean) => void, onRefreshChange?: (isRefreshing: boolean) => void): void {
    this.setAuthCalls.push(fetchToken);
    void this.#manager.setConfig(
      fetchToken,
      (isAuthenticated) => {
        this.changes.push(isAuthenticated);
        onChange(isAuthenticated);
      },
      onRefreshChange,
    );
  }

  clearAuth(): void {
    this.clearAuthCount++;
    this.#state.clearAuth();
  }

  /** Whether Convex still holds a token to send. */
  hasAuth(): boolean {
    return this.#state.hasAuth();
  }

  /** The server accepts the token Convex sent last. */
  confirm(): void {
    this.#manager.onTransition({
      type: "Transition",
      startVersion: { querySet: 0, identity: this.#lastBase, ts: "0" },
      endVersion: { querySet: 0, identity: this.#lastBase + 1, ts: "0" },
      modifications: [],
    });
  }

  /** The server refuses the token Convex sent last, as it does for an expired or revoked one. */
  reject(): void {
    this.#manager.onAuthError({ type: "AuthError", error: "token refused", baseVersion: this.#lastBase, authUpdateAttempted: false });
  }
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// The fetch guard (ARC-0025): globalThis.fetch is replaced by a wrapper that refuses any request to a host that is not
// loopback (127.0.0.0/8, ::1, localhost) before a connection is made, whatever the argument is (a string, a URL or a
// Request), and otherwise calls the fetch that was there. A refusal is a rejected promise, like any failed fetch; the
// error names the host and nothing else of the request.

/** A request the guard refused. */
export class FetchGuardError extends Error {
  readonly host: string;

  constructor(host: string) {
    super(`fetch guard: refused a request to ${host}; tests may call only loopback hosts (the fake GitHub)`);
    this.name = "FetchGuardError";
    this.host = host;
  }
}

const GUARDED = Symbol.for("evo-auth.fetch-guard");
const UNREADABLE = "(an address that could not be read)";

/** The hostname of a fetch argument, lower case, or null when it is not an absolute URL. */
function hostnameOf(input: unknown): string | null {
  try {
    if (input instanceof URL) return input.hostname.toLowerCase();
    if (typeof Request !== "undefined" && input instanceof Request) return new URL(input.url).hostname.toLowerCase();
    if (typeof input === "string") return new URL(input).hostname.toLowerCase();
  } catch {
    return null;
  }
  return null;
}

/** Whether a hostname (as URL.hostname writes it) is loopback: localhost, 127.0.0.0/8 or ::1. */
export function isLoopbackHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  return octets !== null && octets[1] === "127" && octets.slice(1).every((octet) => Number(octet) <= 255);
}

/** Wraps a fetch so it refuses non-loopback hosts. An argument that is not an absolute URL is refused too. */
export function guardFetch(inner: typeof fetch): typeof fetch {
  const guarded = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const host = hostnameOf(input);
    if (host === null || !isLoopbackHost(host)) throw new FetchGuardError(host ?? UNREADABLE);
    return inner(input, init);
  }) as typeof fetch;
  Object.defineProperty(guarded, GUARDED, { value: true });
  return guarded;
}

/** Puts the guard on globalThis.fetch once; a second call changes nothing. */
export function installFetchGuard(): void {
  if ((globalThis.fetch as unknown as Record<symbol, unknown>)[GUARDED] === true) return;
  globalThis.fetch = guardFetch(globalThis.fetch.bind(globalThis));
}

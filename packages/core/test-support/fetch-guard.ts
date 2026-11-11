// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// The fetch guard (ARC-0025): globalThis.fetch is replaced by a wrapper that refuses any request to a host that is not
// loopback (127.0.0.0/8, ::1, localhost) before a connection is made, whatever the argument is (a string, a URL or a
// Request), and otherwise calls the fetch that was there. Redirects are decided hop by hop: the inner fetch is always
// called with redirect "manual", and the guard follows a redirect itself only after the next host has passed the same
// check, so no request is ever sent to a host the guard would refuse directly. A refusal is a rejected promise, like
// any failed fetch; the error names the host and nothing else of the request.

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

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

/** Whether a body can be sent a second time: not a stream, which the first send consumed. */
function canResend(body: unknown): boolean {
  return body === undefined || body === null || typeof body === "string" || body instanceof URLSearchParams ||
    body instanceof Blob || body instanceof FormData || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
}

/**
 * Wraps a fetch so it refuses non-loopback hosts, on the first request and on every redirect hop. An argument that is
 * not an absolute URL is refused too. Redirects follow fetch's own rules: 303, and 301 or 302 after a POST, become a GET
 * with no body; 307 and 308 keep the method and body (a body that cannot be sent again rejects); at most 20 hops.
 */
export function guardFetch(inner: typeof fetch): typeof fetch {
  const guarded = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const first = hostnameOf(input);
    if (first === null || !isLoopbackHost(first)) throw new FetchGuardError(first ?? UNREADABLE);
    const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
    const mode = init?.redirect ?? request?.redirect ?? "follow";
    let url = request === null ? String(input) : request.url;
    let next: { input: Parameters<typeof fetch>[0]; init: RequestInit } = { input, init: { ...init, redirect: "manual" } };
    let method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    // A Request's own body is a stream, so it cannot be sent twice; an init body overrides it.
    let body: unknown = init?.body ?? (request?.body ?? undefined);

    for (let hops = 0; ; hops += 1) {
      const response = await inner(next.input, next.init);
      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.has(response.status) || location === null || mode === "manual") return response;
      if (mode === "error") throw new TypeError("fetch failed: the response redirected and redirect is \"error\"");
      if (hops >= MAX_REDIRECTS) throw new TypeError("fetch failed: too many redirects");
      let target: URL;
      try {
        target = new URL(location, url);
      } catch {
        throw new TypeError("fetch failed: the redirect location is not a URL");
      }
      if (!isLoopbackHost(target.hostname.toLowerCase())) throw new FetchGuardError(target.hostname.toLowerCase());
      const toGet = response.status === 303 ? method !== "HEAD" : (response.status === 301 || response.status === 302) && method === "POST";
      if (toGet) {
        method = "GET";
        body = undefined;
      } else if (!canResend(body)) {
        throw new TypeError("fetch failed: the request body cannot be sent again for this redirect");
      }
      url = target.href;
      next = {
        input: url,
        init: {
          method,
          redirect: "manual",
          headers: init?.headers ?? request?.headers,
          signal: init?.signal ?? request?.signal,
          ...(body === undefined ? {} : { body: body as BodyInit }),
        },
      };
    }
  }) as typeof fetch;
  Object.defineProperty(guarded, GUARDED, { value: true });
  return guarded;
}

/** Puts the guard on globalThis.fetch once; a second call changes nothing. */
export function installFetchGuard(): void {
  if ((globalThis.fetch as unknown as Record<symbol, unknown>)[GUARDED] === true) return;
  globalThis.fetch = guardFetch(globalThis.fetch.bind(globalThis));
}

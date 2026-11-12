// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// Reads identity and expiry from an access token (ARC-0017). The payload is decoded with no signature check: the
// server verifies every token it receives, and the browser uses these claims only to schedule refreshes, to show who
// is signed in and to decide whether a token from another tab belongs to this tab's user and session.
//
// The browser's clock and the server's need not agree, so a token is timed on the browser's clock from when this tab
// received it: its deadline is the receipt time plus the token's life, exp - iat. exp and iat are compared only with
// each other, never with the browser's clock.

/** An access token held in memory with the claims the provider reads from it. */
export interface HeldToken {
  readonly value: string;
  readonly sub: string;
  readonly sid: string;
  /** Seconds since the epoch, on the server's clock. */
  readonly iat: number;
  /** Seconds since the epoch, on the server's clock. */
  readonly exp: number;
  /** When this tab treats the token as expired: milliseconds on the browser's clock. */
  readonly deadline: number;
  readonly name: string;
  readonly picture: string | null;
}

const SEGMENT = /^[A-Za-z0-9_-]+$/;

/** One base64url segment as JSON, or undefined when it is not base64url, not UTF-8 or not JSON. */
function decodeSegment(segment: string): unknown {
  if (!SEGMENT.test(segment)) return undefined;
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  try {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

const isSeconds = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * The token and its claims when value is a three-part JWT whose payload is a JSON object carrying a non-empty
 * string sub, a non-empty string sid, a whole-number exp and a whole-number iat not later than exp; otherwise null.
 * name falls back to "" and picture to null when they are not strings. receivedAt is the browser's clock when the
 * token arrived; the deadline is receivedAt plus the token's life.
 */
export function decodeAccessToken(value: unknown, receivedAt: number): HeldToken | null {
  const claims = readClaims(value);
  return claims === null ? null : Object.freeze({ ...claims, deadline: receivedAt + (claims.exp - claims.iat) * 1000 });
}

/**
 * The initialState token, which the server minted at a time the page cannot know: its deadline is exp on the
 * browser's clock, but never later than now plus the token's life. A browser clock that runs ahead makes it look
 * nearer expiry, which costs one early refresh; one that runs behind can leave it in use past its real expiry by at
 * most its age when the page loaded. Every later token is timed from receipt.
 */
export function decodeInitialToken(value: unknown, now: number): HeldToken | null {
  const claims = readClaims(value);
  if (claims === null) return null;
  return Object.freeze({ ...claims, deadline: Math.min(claims.exp * 1000, now + (claims.exp - claims.iat) * 1000) });
}

function readClaims(value: unknown): Omit<HeldToken, "deadline"> | null {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3 || !SEGMENT.test(parts[0] as string) || !SEGMENT.test(parts[2] as string)) return null;
  const payload = decodeSegment(parts[1] as string);
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  const { sub, sid, iat, exp, name, picture } = payload as Record<string, unknown>;
  if (typeof sub !== "string" || sub === "" || typeof sid !== "string" || sid === "") return null;
  if (!isSeconds(exp) || !isSeconds(iat) || iat > exp) return null;
  return {
    value,
    sub,
    sid,
    iat,
    exp,
    name: typeof name === "string" ? name : "",
    picture: typeof picture === "string" ? picture : null,
  };
}

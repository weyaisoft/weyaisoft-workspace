// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// Reads identity and expiry from an access token (ARC-0017). The payload is decoded with no signature check: the
// server verifies every token it receives, and the browser uses these claims only to schedule refreshes, to show who
// is signed in and to decide whether a token from another tab belongs to this tab's user and session.

/** An access token held in memory with the claims the provider reads from it. */
export interface HeldToken {
  readonly value: string;
  readonly sub: string;
  readonly sid: string;
  /** Seconds since the epoch. */
  readonly exp: number;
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

/**
 * The token and its claims when value is a three-part JWT whose payload is a JSON object carrying a non-empty
 * string sub, a non-empty string sid and a whole-number exp; otherwise null. name falls back to "" and picture to
 * null when they are not strings.
 */
export function decodeAccessToken(value: unknown): HeldToken | null {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3 || !SEGMENT.test(parts[0] as string) || !SEGMENT.test(parts[2] as string)) return null;
  const payload = decodeSegment(parts[1] as string);
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  const { sub, sid, exp, name, picture } = payload as Record<string, unknown>;
  if (typeof sub !== "string" || sub === "" || typeof sid !== "string" || sid === "") return null;
  if (typeof exp !== "number" || !Number.isSafeInteger(exp) || exp < 0) return null;
  return Object.freeze({
    value,
    sub,
    sid,
    exp,
    name: typeof name === "string" ? name : "",
    picture: typeof picture === "string" ? picture : null,
  });
}

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0043 ARC-0033 IMP-0032
// The redirect rule of REQ-0016 in the one function shared by start and the handshake (ARC-0033). A value is kept
// only when it is a relative path on this site or an absolute http or https URL on an exactly listed origin;
// anything else gives afterSignInUrl and a flag, so the caller can record redirect_fallback. The function never
// throws and never hands back any part of a refused value.
import type { AuthConfig } from "../config/index.js";

/** The two validated settings the rule reads. A validated AuthConfig can be passed as it is. */
export type RedirectConfig = Pick<AuthConfig, "allowedRedirectOrigins" | "afterSignInUrl">;

export interface RedirectOptions {
  /** The validated configuration (validateConfig's result). */
  readonly config: RedirectConfig;
  /** True for the handshake, which takes relative paths only (REQ-0043). */
  readonly relativeOnly?: boolean;
}

export interface RedirectResult {
  /** The value as validated, or afterSignInUrl when it fell back. */
  readonly target: string;
  /** True when the value was refused and target is afterSignInUrl; the caller records redirect_fallback. */
  readonly fellBack: boolean;
}

const MAX_REDIRECT_LENGTH = 2_048;

/** Whitespace of any kind (JavaScript's \s, which covers ASCII and Unicode spaces and line breaks). */
const WHITESPACE = /\s/u;

/** True when the text holds a C0 control character or DEL. */
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

/**
 * A relative path starts with exactly one / and holds no backslash anywhere: browsers read \ as /, so /\host would
 * become //host. Percent-encoded forms such as /%2F and /%5C stay paths to a browser and are accepted. Every code
 * unit must be visible ASCII (U+0021 to U+007E), so the value, returned exactly as written, is always a legal
 * Location header; a path with other characters must arrive percent-encoded, as a browser's location gives it.
 */
function isRelativePath(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x21 || unit > 0x7e) return false;
  }
  return true;
}

/**
 * Parses an absolute value once and returns its serialised form when it may be used, otherwise undefined. The value
 * must be written exactly as the URL standard serialises it (lower-case scheme and host, no default port, no empty
 * user information, no dot segments), so a spelling that differs from the listed origin in case, port or form is
 * refused rather than normalised; a bare origin without the final / is accepted as written.
 */
function checkAbsolute(value: string, allowedOrigins: readonly string[]): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  if (!allowedOrigins.includes(url.origin)) return undefined;
  if (value === url.href) return url.href;
  if (url.href === `${url.origin}/` && value === url.origin) return url.origin;
  return undefined;
}

/**
 * Returns a safe redirect target, or afterSignInUrl with fellBack set. Refused: anything that is not a string, a
 * value over 2,048 characters, any whitespace or ASCII control character (checked on the raw text, because URL
 * parsing drops tabs and newlines silently), a path starting with // or /\ or holding a backslash or any character
 * outside visible ASCII, and an absolute URL that is not http or https, carries user information, is not on an
 * origin in allowedRedirectOrigins, or is not written in its serialised form. With relativeOnly, every absolute URL
 * is refused.
 */
export function validateRedirect(value: unknown, options: RedirectOptions): RedirectResult {
  const { config, relativeOnly = false } = options;
  const fallback: RedirectResult = { target: config.afterSignInUrl, fellBack: true };
  if (typeof value !== "string") return fallback;
  if (value.length > MAX_REDIRECT_LENGTH) return fallback;
  if (hasControl(value) || WHITESPACE.test(value)) return fallback;
  if (value.startsWith("/")) {
    return isRelativePath(value) ? { target: value, fellBack: false } : fallback;
  }
  if (relativeOnly) return fallback;
  const target = checkAbsolute(value, config.allowedRedirectOrigins);
  return target === undefined ? fallback : { target, fellBack: false };
}

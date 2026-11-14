// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0043 REQ-0055 ARC-0004 ARC-0033 IMP-0032
// The one rule for the text of a redirect target (REQ-0016, ARC-0033), shared by validateRedirect and the config
// validator's afterSignInUrl, afterSignOutUrl and signInUrl (ARC-0004). It imports nothing, so both modules can use
// it without an import cycle. Whether an absolute target's origin is listed is the caller's check: the function
// hands back the origin for that. Every value it accepts is a legal Location header value, written exactly as given.

/** The longest redirect target accepted, in characters. */
const MAX_REDIRECT_LENGTH = 2_048;

/**
 * The outcome of checkRedirectTarget. An accepted relative path has no origin; an accepted absolute URL carries its
 * origin for the caller's allowedRedirectOrigins check. A refusal says what is wrong in words that never include the
 * value.
 */
export type RedirectTargetCheck =
  | { readonly ok: true; readonly origin: string | undefined }
  | { readonly ok: false; readonly problem: string };

/** Whitespace of any kind (JavaScript's \s, which covers ASCII and Unicode spaces and line breaks). */
const WHITESPACE = /\s/u;

const NOT_A_TARGET = "must be a relative path starting with one / or an absolute http or https URL";

/** True when the text holds a C0 control character or DEL. */
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return true;
  }
  return false;
}

/** A path segment that is . or .., each dot written plainly or as %2e or %2E. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** True when the path, the part before any ? or #, holds a dot segment. */
function hasDotSegment(value: string): boolean {
  const end = value.search(/[?#]/);
  const path = end < 0 ? value : value.slice(0, end);
  return path.split("/").some((segment) => DOT_SEGMENT.test(segment));
}

/**
 * A relative path starts with exactly one / and holds no backslash anywhere: browsers read \ as /, so /\host would
 * become //host. Percent-encoded forms such as /%2F and /%5C stay paths to a browser and are accepted. Every code
 * unit must be visible ASCII (U+0021 to U+007E), so the value, returned exactly as written, is always a legal
 * Location header; a path with other characters must arrive percent-encoded, as a browser's location gives it. Its
 * path holds no dot segment, a segment that is . or .., plain or with %2e or %2E for a dot, as the absolute form
 * holds none (ARC-0033); /a/.../b, /a/.b and a /../ after ? or # are not dot segments of the path.
 */
function checkRelative(value: string): RedirectTargetCheck {
  if (value.startsWith("//") || value.startsWith("/\\")) {
    return { ok: false, problem: "must start with exactly one / (not // or /\\)" };
  }
  if (value.includes("\\")) return { ok: false, problem: "must not contain a backslash" };
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x21 || unit > 0x7e) {
      return {
        ok: false,
        problem: "must use only visible ASCII characters in a relative path; percent-encode any other character",
      };
    }
  }
  if (hasDotSegment(value)) {
    return { ok: false, problem: "must not contain a . or .. path segment, written plainly or percent-encoded" };
  }
  return { ok: true, origin: undefined };
}

/**
 * An absolute value must be an http or https URL without user information, written exactly as the URL standard
 * serialises it (lower-case scheme and host, the host in ASCII xn-- form, no default port, no empty user
 * information, no dot segments, a / before any ? or #, non-ASCII percent-encoded), so a
 * spelling that differs from a listed origin in case, port or form is refused rather than normalised. A bare origin
 * without the final / is accepted as written.
 */
function checkAbsolute(value: string): RedirectTargetCheck {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, problem: NOT_A_TARGET };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, problem: NOT_A_TARGET };
  if (url.username !== "" || url.password !== "") {
    return { ok: false, problem: "must not contain a user name or password" };
  }
  if (value === url.href || (url.href === `${url.origin}/` && value === url.origin)) {
    return { ok: true, origin: url.origin };
  }
  return {
    ok: false,
    problem:
      "must be written as a URL parser writes it back: lower-case scheme and host, the host in its ASCII (xn--) form, no default port, no dot segments, a / before any ? or #, and non-ASCII characters in the path, query and fragment percent-encoded (a bare origin may leave out the final /)",
  };
}

/**
 * Checks the text of a redirect target. Refused: a value over 2,048 characters, any whitespace or ASCII control
 * character (checked on the raw text, because URL parsing drops tabs and newlines silently), a path starting with //
 * or /\ or holding a backslash, any character outside visible ASCII or a dot segment in its path, and an absolute value that is not an http or
 * https URL, carries user information or is not written in its serialised form.
 */
export function checkRedirectTarget(value: string): RedirectTargetCheck {
  if (value.length > MAX_REDIRECT_LENGTH) return { ok: false, problem: "must be at most 2,048 characters" };
  if (hasControl(value)) return { ok: false, problem: "must not contain control characters" };
  if (WHITESPACE.test(value)) return { ok: false, problem: "must not contain spaces or other whitespace" };
  return value.startsWith("/") ? checkRelative(value) : checkAbsolute(value);
}

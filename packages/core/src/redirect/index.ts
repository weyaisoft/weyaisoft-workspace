// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0043 ARC-0033 IMP-0032
// The redirect rule of REQ-0016 in the one function shared by start and the handshake (ARC-0033). A value is kept
// only when it is a relative path on this site or an absolute http or https URL on an exactly listed origin;
// anything else gives afterSignInUrl and a flag, so the caller can record redirect_fallback. The function never
// throws and never hands back any part of a refused value. The rule for the text itself is checkRedirectTarget,
// which the config validator also applies to afterSignInUrl, afterSignOutUrl and signInUrl.
import type { AuthConfig } from "../config/index.js";
import { checkRedirectTarget } from "./target.js";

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

/**
 * Returns a safe redirect target, or afterSignInUrl with fellBack set. Refused: anything that is not a string, any
 * value checkRedirectTarget refuses (over 2,048 characters; whitespace or an ASCII control character; a path starting
 * with // or /\ or holding a backslash or any character outside visible ASCII; an absolute URL that is not http or
 * https, carries user information or is not written in its serialised form), and an absolute URL whose origin is not
 * in allowedRedirectOrigins. With relativeOnly, every absolute URL is refused. A kept value is returned exactly as
 * written.
 */
export function validateRedirect(value: unknown, options: RedirectOptions): RedirectResult {
  const { config, relativeOnly = false } = options;
  const fallback: RedirectResult = { target: config.afterSignInUrl, fellBack: true };
  if (typeof value !== "string") return fallback;
  const check = checkRedirectTarget(value);
  if (!check.ok) return fallback;
  if (check.origin !== undefined && (relativeOnly || !config.allowedRedirectOrigins.includes(check.origin))) {
    return fallback;
  }
  return { target: value, fellBack: false };
}

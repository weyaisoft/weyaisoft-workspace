// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// The redirect value the controls send to the server (REQ-0016): the page the user is on, as a relative path the
// server's redirect rule accepts. The rule is written out here, not imported, so the browser bundle stays free of core.

const MAX_LENGTH = 2_048;

/**
 * True when text is a relative path the redirect rule accepts: at most 2,048 characters, one leading / and not // or /\,
 * no backslash anywhere, and only visible ASCII (U+0021 to U+007E), which leaves out control characters and whitespace.
 */
export function isRelativeRedirect(text: string): boolean {
  if (text.length > MAX_LENGTH || !text.startsWith("/") || text.startsWith("//") || text.startsWith("/\\")) return false;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x21 || unit > 0x7e || unit === 0x5c) return false;
  }
  return true;
}

/** The current path and query, without the fragment, or null when that is not a value the rule accepts. */
export function currentRedirect(): string | null {
  const { pathname, search } = window.location;
  const value = `${pathname}${search}`;
  return isRelativeRedirect(value) ? value : null;
}

/** url with redirect added to its query, which is kept; a fragment stays last. With no redirect, url as it is. */
export function withRedirect(url: string, redirect: string | null): string {
  if (redirect === null) return url;
  const hash = url.indexOf("#");
  const base = hash < 0 ? url : url.slice(0, hash);
  const fragment = hash < 0 ? "" : url.slice(hash);
  const separator = !base.includes("?") ? "?" : base.endsWith("?") || base.endsWith("&") ? "" : "&";
  return `${base}${separator}redirect=${encodeURIComponent(redirect)}${fragment}`;
}

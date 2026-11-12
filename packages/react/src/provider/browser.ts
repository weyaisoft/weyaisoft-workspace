// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0043 REQ-0047 REQ-0090 ARC-0017 IMP-0018
// The two things the provider reads from the address bar and the cookie string: the session named in uat
// (ARC-0032's strict form) and the query without the markers it removes: the loop-guard marker (ARC-0027), and the
// reverification markers once it settles signed out (ARC-0037). Pure functions of their inputs.

// {signedInSeconds}.{sessionId}: a whole number with no sign or leading zero, one dot, a 22-character base64url id.
// A signedInSeconds of 0 names no session, as getAuth reads it.
const UAT = /^([1-9][0-9]*)\.([A-Za-z0-9_-]{22})$/;

// Trims ASCII space and tab only, as core's cookie reader does.
function trimSpaceTab(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && (text[start] === " " || text[start] === "\t")) start++;
  while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
  return text.slice(start, end);
}

/**
 * The session id uat names in a document.cookie string, or null when uat is absent, 0, malformed or present more
 * than once. Names compare byte for byte.
 */
export function uatSession(cookies: string, name: string): string | null {
  let value: string | null = null;
  let count = 0;
  for (const pair of cookies.split(";")) {
    const eq = pair.indexOf("=");
    if (eq < 0 || trimSpaceTab(pair.slice(0, eq)) !== name) continue;
    count++;
    value = trimSpaceTab(pair.slice(eq + 1));
  }
  if (count !== 1 || value === null) return null;
  const match = UAT.exec(value);
  if (match === null || !Number.isSafeInteger(Number(match[1]))) return null;
  return match[2] as string;
}

/** One query name decoded as a form component; null when its percent-encoding is broken. */
function decodeComponent(text: string): string | null {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/**
 * The two markers the reverification round trip puts on the page's address: UserProfile and UserButton read them back
 * on a signed-in page. The same names as the components' REVERIFIED_PARAM and PROFILE_PARAM.
 */
export const REVERIFY_MARKERS: readonly string[] = Object.freeze(["evo_reverified", "evo_profile"]);

/**
 * The search string (with its leading ?, or "" when nothing is left) with every parameter named one of params removed
 * and every other piece kept exactly as written and in order; null when the search carries none of them.
 */
export function searchWithoutMarker(search: string, ...params: readonly string[]): string | null {
  if (search === "" || search === "?") return null;
  const pieces = search.slice(1).split("&");
  const kept = pieces.filter((piece) => {
    const eq = piece.indexOf("=");
    const name = decodeComponent(eq < 0 ? piece : piece.slice(0, eq));
    return name === null || !params.includes(name);
  });
  if (kept.length === pieces.length) return null;
  return kept.length === 0 ? "" : `?${kept.join("&")}`;
}

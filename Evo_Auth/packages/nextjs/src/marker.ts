// SPDX-License-Identifier: MIT
// The loop-guard marker's removal from a query, shared by the server entry (requireAuth's redirect= value) and the
// client entry (AuthRefresh's strip of the address bar). The same removal core's handshake and the React provider make:
// every parameter whose decoded name is the marker's goes, whatever its value, and every other piece is kept exactly as
// written and in order.

/** One query name decoded as a form component; null when its percent-encoding is broken. */
function decodeComponent(text: string): string | null {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/**
 * The search string (with its leading ?, or "" when nothing is left) without any parameter named `name`, every other
 * piece kept exactly as written and in order; null when the search carries no such parameter.
 */
export function searchWithoutParam(search: string, name: string): string | null {
  if (search === "" || search === "?") return null;
  const pieces = search.slice(1).split("&");
  const kept = pieces.filter((piece) => {
    const eq = piece.indexOf("=");
    return decodeComponent(eq < 0 ? piece : piece.slice(0, eq)) !== name;
  });
  if (kept.length === pieces.length) return null;
  return kept.length === 0 ? "" : `?${kept.join("&")}`;
}

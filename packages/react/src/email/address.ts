// SPDX-License-Identifier: MIT
// The check the email fields make before asking the server: the sign-in card's address and the invitation forms'.
//
// And the address SignIn keeps in this browser's localStorage while a code or link it asked for is live, so the link's
// page, usually opened in a new tab (which sessionStorage does not reach), can name it. The code and the token are never
// stored. So that it does not linger on a shared computer, the entry is removed when a sign-in by email finishes, when
// the link is used up, when the person chooses another address, when it is read after its ten minutes, and on sign-out.

/** What a field takes as an address before asking the server: something@something.something, with no spaces. */
const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True when text looks like a whole address. The server decides; this only catches a half-typed one early. */
export function looksLikeAddress(text: string): boolean {
  return ADDRESS.test(text.trim());
}

/** How long a code or a link works, as core's flows set it: ten minutes. */
export const EMAIL_LIFETIME_MS = 600_000;

/** The provider id of the email account in GET /me and the admin read. */
export const EMAIL_PROVIDER = "email";
const ADDRESS_KEY = "evo-auth:email-address";

/**
 * Keeps the address for the life of the code or link just sent, and with a password sign-up the username chosen on the
 * card (its lower-cased form), so the link's page can name it in state U1 if the name was taken (review 18 section 12
 * point 7). Both go when the entry does.
 */
export function rememberAddress(address: string, username?: string): void {
  try {
    const entry = { address, ...(username === undefined ? {} : { username }), until: Date.now() + EMAIL_LIFETIME_MS };
    window.localStorage.setItem(ADDRESS_KEY, JSON.stringify(entry));
  } catch {
    // The link's page then simply does not name the address.
  }
}

/** The username kept beside a live address by rememberAddress, or null. */
export function recalledUsername(): string | null {
  if (recalledAddress() === null) return null;
  try {
    const entry = JSON.parse(window.localStorage.getItem(ADDRESS_KEY) as string) as { username?: unknown };
    return typeof entry.username === "string" ? entry.username : null;
  } catch {
    return null;
  }
}

/** The address kept by rememberAddress while it is live, or null. */
export function recalledAddress(): string | null {
  try {
    const raw = window.localStorage.getItem(ADDRESS_KEY);
    if (raw === null) return null;
    const entry = JSON.parse(raw) as { address?: unknown; until?: unknown };
    if (typeof entry.address === "string" && typeof entry.until === "number" && entry.until > Date.now()) return entry.address;
    window.localStorage.removeItem(ADDRESS_KEY);
  } catch {
    // Unreadable storage holds nothing usable.
  }
  return null;
}

/** Removes the kept address. */
export function forgetAddress(): void {
  try {
    window.localStorage.removeItem(ADDRESS_KEY);
  } catch {
    // Nothing to remove.
  }
}

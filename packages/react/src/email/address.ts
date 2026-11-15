// SPDX-License-Identifier: MIT
// The check the email fields make before asking the server: the sign-in card's address and the invitation forms'.

/** What a field takes as an address before asking the server: something@something.something, with no spaces. */
const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True when text looks like a whole address. The server decides; this only catches a half-typed one early. */
export function looksLikeAddress(text: string): boolean {
  return ADDRESS.test(text.trim());
}

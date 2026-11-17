// SPDX-License-Identifier: MIT
// The protected page's "Export my data": how recent a confirmation of identity the export needs, and the words of the
// confirm-identity dialog it opens when the confirmation is older, which the app supplies in place of the neutral
// default (useReverification's title and description).

/** The export runs only within 5 minutes of the person's last confirmation that it was them. */
export const EXPORT_MAX_AGE_SECONDS = 300;

export const EXPORT_CONFIRM = Object.freeze({
  title: "Confirm it's you to export your data",
  description: "The export holds your name and user id. Confirm it's you to see it.",
});

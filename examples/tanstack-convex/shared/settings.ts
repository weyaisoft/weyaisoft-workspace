// SPDX-License-Identifier: MIT
// The organisation settings page's rule, shared by the page and the Convex functions behind it: who may see and change
// an organisation's settings, and how long its note may be. With the default roles, admin holds the permission and
// member does not. The page hides the settings from anyone else with <Protect>, which only hides; convex/settings.ts
// checks the same permission on every read and write.

/** The permission a member's role must hold to see and change the organisation's settings. */
export const SETTINGS_PERMISSION = "org:profile:manage";

/** The longest note, in characters. */
export const NOTE_MAX = 280;

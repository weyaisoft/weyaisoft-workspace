// SPDX-License-Identifier: MIT
// What OrganizationSwitcher tells the OrganizationProfile inside its dialog: that it is there, so a confirmation of
// identity started from it comes back to the dialog, and whether the dialog was opened by such a return.

import { createContext } from "react";

export interface OrganizationProfileHost {
  readonly returned: boolean;
}

/** Null for an OrganizationProfile on a page of its own. */
export const OrganizationProfileHostContext = createContext<OrganizationProfileHost | null>(null);
OrganizationProfileHostContext.displayName = "EvoOrganizationProfileHost";

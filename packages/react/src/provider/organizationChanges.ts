// SPDX-License-Identifier: MIT
// One signal per provider that the user's organisations changed on this page: an organisation was created, renamed,
// deleted or left. The component that made the change calls changed(); every organisation list and the active
// organisation's detail load again, once, so each OrganizationSwitcher on the page shows the right list and names with no
// reload. Nothing is loaded on a timer. Outside an AuthProvider (a test mounting the context itself) the page shares one.

import { createContext, useContext } from "react";

export interface OrganizationChanges {
  /** Calls listener after each change until the returned function is called. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Says the user's organisations changed. */
  readonly changed: () => void;
}

export function createOrganizationChanges(): OrganizationChanges {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    changed: () => {
      for (const listener of listeners) listener();
    },
  };
}

export const OrganizationChangesContext = createContext<OrganizationChanges>(createOrganizationChanges());
OrganizationChangesContext.displayName = "EvoOrganizationChanges";

export function useOrganizationChanges(): OrganizationChanges {
  return useContext(OrganizationChangesContext);
}

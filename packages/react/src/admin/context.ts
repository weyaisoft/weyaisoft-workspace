// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0047 IMP-0062
// What the panel's views share: the routes, the text, the part classes, the signed-in admin's id, the configured
// providers, and the panel's own actions (a toast, opening a user, the not-available state).

import { createContext, useContext } from "react";

import type { PartClass } from "../appearance/index.js";
import type { ResolvedLocalization } from "../localization/index.js";
import type { PublicConfig } from "../provider/index.js";
import type { AdminApi } from "./api.js";
import type { AdminPartClass } from "./parts.js";
import type { AdminText } from "./strings.js";

export interface PanelContextValue {
  readonly api: AdminApi;
  readonly text: AdminText;
  /** The main localization: the strings the panel shares with UserProfile. */
  readonly base: ResolvedLocalization;
  readonly part: AdminPartClass;
  readonly basePart: PartClass;
  /** The signed-in admin's user id. */
  readonly me: string;
  readonly config: PublicConfig;
  /** Shows a short confirmation at the foot of the page. */
  notify(message: string): void;
  /** The admin check failed: the panel shows only the not-available state from now on. */
  lost(): void;
  openUser(userId: string): void;
  backToUsers(): void;
  openOrganization(organizationId: string): void;
  backToOrganizations(): void;
}

/** The panel's sections: Organisations is shown only while the server has organisations on. */
export type PanelSection = "users" | "organizations" | "events";

export const PanelContext = createContext<PanelContextValue | null>(null);
PanelContext.displayName = "EvoAdminPanel";

export function usePanel(): PanelContextValue {
  const value = useContext(PanelContext);
  if (value === null) throw new Error("the admin views render inside AdminPanel");
  return value;
}

/** A provider's label from the public config by id, or the id when the config does not list it. */
export function labelOf(config: PublicConfig, id: string): string {
  return config.providers.find((provider) => provider.id === id)?.label ?? id;
}

/**
 * The name an account's provider is shown by: the configured label, "Email" (the admin text's emailAccount) for the
 * email account, which no provider entry lists, and otherwise the id.
 */
export function accountLabelOf(config: PublicConfig, id: string, emailLabel: string): string {
  return id === "email" && !config.providers.some((provider) => provider.id === id) ? emailLabel : labelOf(config, id);
}

/** A provider's place in the public config, which picks its tile colour; -1 when the config does not list it. */
export function placeOf(config: PublicConfig, id: string): number {
  return config.providers.findIndex((provider) => provider.id === id);
}

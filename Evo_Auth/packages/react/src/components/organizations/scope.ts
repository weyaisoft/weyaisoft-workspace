// SPDX-License-Identifier: MIT
// What OrganizationProfile's tabs share: the organisation as loaded, what the person may do, the calls and the screen's
// own actions.

import { createContext } from "react";

import type { PartClass } from "../../appearance/index.js";
import type { GetToken } from "../../hooks/request.js";
import type { ResolvedLocalization } from "../../localization/index.js";
import type { InvitationList, OrganizationDetailData, OrganizationFailure, OrganizationMemberData, OrganizationProfileData } from "../../organizations/api.js";
import type { PublicConfig } from "../../provider/index.js";

export interface ProfileScope {
  readonly organizationId: string;
  /** The signed-in user's id. */
  readonly me: string;
  readonly detail: OrganizationDetailData;
  /** Every member, oldest first; null until loaded, and while the person may not read them. */
  readonly members: readonly OrganizationMemberData[] | null;
  /** The open invitations; null until loaded, and while the person may not manage them. */
  readonly invitations: InvitationList | null;
  /** What the role's permissions allow, as the server listed them. */
  readonly can: { readonly read: boolean; readonly manageMembers: boolean; readonly invite: boolean; readonly edit: boolean; readonly remove: boolean };
  readonly call: GetToken;
  readonly basePath: string;
  readonly config: PublicConfig;
  readonly text: ResolvedLocalization;
  readonly part: PartClass;
  notify(message: string): void;
  /** The sentence for a refusal, after doing what it calls for (forbidden reloads the permissions). */
  refusal(error: OrganizationFailure, fallback: string, slug?: string): string;
  reloadDetail(): void;
  reloadMembers(): void;
  reloadInvitations(): void;
  /** The organisation's profile as an update answered it. */
  changed(organization: OrganizationProfileData): void;
  /** The person left, or deleted the organisation: the page says so, and it is no longer active. */
  ended(kind: "left" | "deleted"): void;
}

export const ProfileScopeContext = createContext<ProfileScope | null>(null);
ProfileScopeContext.displayName = "EvoOrganizationProfileScope";

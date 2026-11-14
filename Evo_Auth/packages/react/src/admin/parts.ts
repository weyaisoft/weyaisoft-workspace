// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0019 ARC-0047 IMP-0062
// AdminPanel's named parts and their default classes (ARC-0019, ARC-0047). appearance.classNames is keyed by these
// names, as by the other components' part names, and the app's class is added beside the default. A variant of a part
// (a button's kind, a badge's tone) is a data attribute, so one class name styles every variant.

import { useCallback } from "react";

import { partClassOf, useAppearance } from "../appearance/index.js";

export const adminParts = Object.freeze({
  /** The panel's root element. */
  adminPanel: "evo-admin",
  adminHeader: "evo-admin-header",
  adminTitle: "evo-admin-title",
  adminDescription: "evo-admin-description",
  /** A group of segmented buttons: the Users and Events switch, and the banned filter. */
  segmented: "evo-admin-segmented",
  segment: "evo-admin-segment",
  /** A card: the list, a section of the user page, the not-available state. */
  surface: "evo-admin-surface",
  toolbar: "evo-admin-toolbar",
  search: "evo-admin-search",
  searchInput: "evo-admin-search-input",
  searchClear: "evo-admin-search-clear",
  /** The button choosing the field the search matches: id, login or email. */
  searchScope: "evo-admin-search-scope",
  scopeMenu: "evo-admin-scope-menu",
  scopeMenuLabel: "evo-admin-scope-menu-label",
  scopeMenuItem: "evo-admin-scope-menu-item",
  resultBar: "evo-admin-result-bar",
  table: "evo-admin-table",
  /** A row of the user list, which opens the user. */
  userRow: "evo-admin-user-row",
  person: "evo-admin-person",
  personName: "evo-admin-person-name",
  personLogin: "evo-admin-person-login",
  badge: "evo-admin-badge",
  providerChip: "evo-admin-provider-chip",
  idChip: "evo-admin-id-chip",
  copyButton: "evo-admin-copy-button",
  /** The line at the foot of a list: its order, and the page buttons. */
  footer: "evo-admin-footer",
  button: "evo-admin-button",
  breadcrumb: "evo-admin-breadcrumb",
  userHeader: "evo-admin-user-header",
  userName: "evo-admin-user-name",
  userMeta: "evo-admin-user-meta",
  userActions: "evo-admin-user-actions",
  /** The line shown in place of the write controls for yourself and another admin. */
  lockLine: "evo-admin-lock-line",
  tabs: "evo-admin-tabs",
  tab: "evo-admin-tab",
  banner: "evo-admin-banner",
  adminCard: "evo-admin-card",
  cardHeader: "evo-admin-card-header",
  cardTitle: "evo-admin-card-title",
  details: "evo-admin-details",
  metadata: "evo-admin-metadata",
  account: "evo-admin-account",
  adminSessionRow: "evo-admin-session-row",
  adminRevokeButton: "evo-admin-revoke-button",
  eventRow: "evo-admin-event-row",
  eventDay: "evo-admin-event-day",
  /** A centred message with its icon: no matches, no sessions, a failed load, not available. */
  emptyState: "evo-admin-empty-state",
  skeleton: "evo-admin-skeleton",
  /** The user a confirmation is about, inside the dialog. */
  dialogUser: "evo-admin-dialog-user",
  consequence: "evo-admin-consequence",
  /** A short error line. */
  adminMessage: "evo-admin-message",
  toast: "evo-admin-toast",
  /** A row of the organisation list, which opens the organisation. */
  orgListRow: "evo-admin-org-list-row",
  /** A member of an organisation, on its page. */
  orgMemberRow: "evo-admin-org-member-row",
  /** An open invitation, on the organisation's page. */
  orgInvitationRow: "evo-admin-org-invitation-row",
  /** A member's role as a menu button. */
  roleMenuButton: "evo-admin-role-menu-button",
});

export type AdminPart = keyof typeof adminParts;

export type AdminPartClass = (part: AdminPart) => string;

/** The class of each admin part with the app's classNames added beside the defaults. */
export function useAdminPartClass(): AdminPartClass {
  const classNames = useAppearance()?.classNames;
  return useCallback((part: AdminPart): string => partClassOf(classNames, part, adminParts[part]), [classNames]);
}

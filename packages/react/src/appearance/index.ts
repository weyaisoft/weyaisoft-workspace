// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0028 REQ-0029 REQ-0067 REQ-0077 ARC-0018 ARC-0019 IMP-0019
// The appearance option of the styled components (ARC-0019, REQ-0067): every named part with its default class, the
// classNames slots added beside those defaults, and the --evo-* variables applied after mount through the CSSOM, which a
// strict style-src does not block. Nothing here renders a style attribute: with no variables, no element gets one.

import { createContext, useCallback, useContext, useEffect, useState } from "react";

import { type Appearance, useAuthContext } from "../provider/index.js";

/** Every named part of the styled components and its default class. appearance.classNames is keyed by these names. */
export const parts = Object.freeze({
  /** SignIn's card: its root element. */
  card: "evo-card",
  header: "evo-header",
  title: "evo-title",
  providerList: "evo-provider-list",
  providerButton: "evo-provider-button",
  /** UserButton's root element. */
  userButton: "evo-user-button",
  /** The button that opens UserButton's menu. */
  trigger: "evo-trigger",
  avatar: "evo-avatar",
  avatarImage: "evo-avatar-image",
  avatarInitials: "evo-avatar-initials",
  menu: "evo-menu",
  menuItem: "evo-menu-item",
  /** A short status or error line. */
  message: "evo-message",
  dialog: "evo-dialog",
  dialogHeader: "evo-dialog-header",
  dialogTitle: "evo-dialog-title",
  dialogClose: "evo-dialog-close",
  dialogBody: "evo-dialog-body",
  dialogFooter: "evo-dialog-footer",
  /** UserProfile's root element. */
  profile: "evo-profile",
  profileHeader: "evo-profile-header",
  profileName: "evo-profile-name",
  /** The signed-in user's own id under the name, with its copy control. */
  profileId: "evo-profile-id",
  copyButton: "evo-copy-button",
  section: "evo-section",
  sectionTitle: "evo-section-title",
  list: "evo-list",
  accountRow: "evo-account-row",
  sessionRow: "evo-session-row",
  /** The first line of an account or session row: the provider or the device. */
  rowLabel: "evo-row-label",
  /** A row's second piece of text, such as the account's login. */
  rowText: "evo-row-text",
  /** A row's date line. */
  meta: "evo-meta",
  currentBadge: "evo-current-badge",
  /** A loading, failed-load or incomplete-list line. */
  notice: "evo-notice",
  retryButton: "evo-retry-button",
  revokeButton: "evo-revoke-button",
  dangerZone: "evo-danger-zone",
  deleteButton: "evo-delete-button",
  cancelButton: "evo-cancel-button",
  confirmButton: "evo-confirm-button",
  reverifyButton: "evo-reverify-button",
  /** A passkey's row in UserProfile's Passkeys section. */
  passkeyRow: "evo-passkey-row",
  /** The row that names a new passkey or renames one. */
  passkeyEdit: "evo-passkey-edit",
  passkeyField: "evo-passkey-field",
  /** Synced or This device only, beside a passkey's name. */
  passkeyBadge: "evo-passkey-badge",
  /** The Passkeys section with no passkey yet. */
  passkeyEmpty: "evo-passkey-empty",
  /** An organisation's picture, or its initials. */
  orgMark: "evo-org-mark",
  /** OrganizationSwitcher's root element. */
  orgSwitcher: "evo-org-switcher",
  /** The button that opens the switcher's menu. */
  orgTrigger: "evo-org-trigger",
  orgMenu: "evo-org-menu",
  /** Personal or one organisation in the switcher's menu. */
  orgItem: "evo-org-item",
  /** Manage or Create at the foot of the switcher's menu. */
  orgAction: "evo-org-action",
  /** A labelled form field: its label, control and help line. */
  field: "evo-field",
  fieldLabel: "evo-field-label",
  input: "evo-input",
  /** A field's help, count or error line. */
  fieldHelp: "evo-field-help",
  /** A primary or secondary button of the organisation screens; its kind is data-evo-kind. */
  button: "evo-button",
  /** OrganizationProfile's root element. */
  orgProfile: "evo-org-profile",
  orgHeader: "evo-org-header",
  orgTabs: "evo-org-tabs",
  orgTab: "evo-org-tab",
  memberRow: "evo-member-row",
  /** A role shown as a small label. */
  roleBadge: "evo-role-badge",
  /** The button that opens a member's role menu. */
  roleButton: "evo-role-button",
  invitationRow: "evo-invitation-row",
  /** The invitation link shown once, with its copy control. */
  linkBox: "evo-link-box",
  /** A warning, notice or success line with its icon. */
  banner: "evo-banner",
  /** AcceptInvitation's card. */
  invitation: "evo-invitation",
});

/** The name of a styled component's part: a key of appearance.classNames. */
export type AppearancePart = keyof typeof parts;

/** The class every styled component's root element carries; the --evo-* tokens are declared on it. */
export const ROOT_CLASS = "evo-root";

/** A function giving a part's class attribute: its default class, then the app's class for that part if it gave one. */
export type PartClass = (part: AppearancePart) => string;

/**
 * An appearance that replaces the provider's for the components below it: a component that takes its own appearance
 * option (AdminPanel) puts the provider's with its own merged over it here, so the dialog and avatar it renders follow it.
 */
export const AppearanceScopeContext = createContext<Appearance | undefined>(undefined);
AppearanceScopeContext.displayName = "EvoAppearanceScope";

/** The appearance in force: the nearest scope's, otherwise the provider's. */
export function useAppearance(): Appearance | undefined {
  const scoped = useContext(AppearanceScopeContext);
  const { appearance } = useAuthContext();
  return scoped ?? appearance;
}

/**
 * The class attribute of one part: `own`, then the app's class for `part` in classNames when it gave a non-blank string.
 * Unknown names and non-strings are ignored.
 */
export function partClassOf(classNames: unknown, part: string, own: string): string {
  if (classNames === null || typeof classNames !== "object" || !Object.hasOwn(classNames, part)) return own;
  const extra: unknown = (classNames as Record<string, unknown>)[part];
  if (typeof extra !== "string") return own;
  const trimmed = extra.trim();
  return trimmed === "" ? own : `${own} ${trimmed}`;
}

/** The class of each part with the app's classNames added beside the defaults. Unknown names and non-strings are ignored. */
export function usePartClass(): PartClass {
  const classNames = useAppearance()?.classNames;
  return useCallback((part: AppearancePart): string => partClassOf(classNames, part, parts[part]), [classNames]);
}

/**
 * A ref callback for a component's root element. After mount it sets each appearance.variables entry whose name starts
 * with --evo- through element.style.setProperty; any other name, or a value that is not a string, is ignored. When the
 * variables change or the element goes, the ones it set are removed, and an emptied style attribute is removed too.
 */
export function useVariablesRef(): (element: HTMLElement | null) => void {
  const variables = useAppearance()?.variables;
  const [element, setElement] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (element === null || variables === null || typeof variables !== "object") return;
    const applied: string[] = [];
    for (const [name, value] of Object.entries(variables as Record<string, unknown>)) {
      if (!name.startsWith("--evo-") || typeof value !== "string") continue;
      element.style.setProperty(name, value);
      applied.push(name);
    }
    return () => {
      for (const name of applied) element.style.removeProperty(name);
      if (applied.length > 0 && element.style.length === 0) element.removeAttribute("style");
    };
  }, [element, variables]);

  return setElement;
}

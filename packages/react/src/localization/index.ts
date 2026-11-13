// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043
// The English text of the components, the merge of an app's override over it, and the {name} placeholder formatter
// (REQ-0067, ARC-0018). Every string a user can see comes from defaultLocalization. Adding a string is one line in the
// object below; its key type follows. A provider's sign-in button can also be given its own string, keyed by provider
// id (signInWithText), with core's label for that provider as the default.

import { createContext, useContext, useMemo } from "react";

import { type Localization, useAuthContext } from "../provider/index.js";

/** The English defaults, one entry per string the components show. A {name} marks a value the component fills in. */
export const defaultLocalization = Object.freeze({
  signInWith: "Sign in with {provider}",
  signOut: "Sign out",
  signInTitle: "Sign in",
  userButtonLabel: "Account menu for {name}",
  profileTitle: "Profile",
  signOutFailed: "Could not sign out. Try again.",
  close: "Close",
  loading: "Loading…",
  loadFailed: "Could not load this section.",
  retry: "Retry",
  accountsTitle: "Linked accounts",
  accountLinked: "Linked {date}",
  sessionsTitle: "Sessions",
  sessionDevice: "{browser} on {system}",
  sessionUnknown: "Unknown device",
  sessionThisDevice: "This device",
  sessionLastActive: "Last active {date}",
  sessionsTruncated: "Showing your 100 most recent sessions",
  revokeSession: "Revoke",
  revokeSessionLabel: "Revoke the session on {device}",
  revokeFailed: "Could not revoke the session. Try again.",
  revoking: "Revoking…",
  revokingSessionLabel: "Revoking the session on {device}…",
  signOutEverywhere: "Sign out everywhere",
  signingOutEverywhere: "Signing out everywhere…",
  signOutEverywhereFailed: "Could not sign out everywhere. Try again.",
  deleteDescription: "Delete your account and end every session. This cannot be undone.",
  deleteAccount: "Delete account",
  deleteConfirmTitle: "Delete your account?",
  deleteConfirmBody: "Your account and its data will be deleted and you will be signed out everywhere. This cannot be undone.",
  deleteConfirm: "Delete my account",
  deleting: "Deleting…",
  cancel: "Cancel",
  deleteReturned: "You confirmed with {provider}. Confirm once more to delete your account.",
  deleteFailed: "Could not delete the account. Try again.",
  deleteReverifyAgain: "{provider} needs to confirm it's you again.",
  reverifyStart: "Continue with {provider}",
  deleteUnavailable: "Your account can't be deleted from this page.",
  userIdLabel: "ID",
  copyUserId: "Copy user id",
  copiedUserId: "Copied",
  connectTitle: "Connect another account",
  connectAccount: "Connect",
  connectAccountLabel: "Connect an account on {provider}",
  connectConfirmTitle: "Connect an account on {provider}?",
  connectConfirmBody: "You will go to {provider} to choose the account. After that you can sign in with either account.",
  connectConfirm: "Continue to {provider}",
  connecting: "Connecting…",
  connectReturned: "You confirmed with {provider}. Confirm once more to connect a {target} account.",
  connectFailed: "Could not connect the account. Try again.",
  accountConnected: "Connected {login} on {provider}",
  unlinkAccount: "Disconnect",
  unlinkAccountLabel: "Disconnect {login} on {provider}",
  unlinkConfirmTitle: "Disconnect {login} on {provider}?",
  unlinkConfirmBody: "You will no longer be able to sign in with this account. You can connect it again later.",
  unlinkConfirm: "Disconnect",
  unlinking: "Disconnecting…",
  unlinkReturned: "You confirmed with {provider}. Confirm once more to disconnect {login}.",
  unlinkFailed: "Could not disconnect the account. Try again.",
  accountActionUnavailable: "This can't be done from this page.",
  noLinkedAccounts: "No linked accounts",
  signInWithPasskey: "Sign in with a passkey",
  passkeyWaiting: "Waiting for your passkey…",
  passkeyWaitNote: "Your browser is asking for your passkey. Use your fingerprint, face or screen lock to continue.",
  passkeySignInFailed: "Couldn't sign you in with a passkey. Try again, or use another way to sign in.",
  passkeysTitle: "Passkeys",
  passkeysEmptyTitle: "No passkeys yet",
  passkeysEmptyBody: "A passkey lets you sign in with your fingerprint, face or screen lock.",
  addPasskey: "Add a passkey",
  passkeySynced: "Synced",
  passkeySyncedHelp: "Works on every device signed in to the same password manager.",
  passkeyDeviceOnly: "This device only",
  passkeyDeviceOnlyHelp: "Works only on the device it was made on.",
  passkeyCreated: "Added {date}",
  passkeyLastUsed: "Last used {date}",
  passkeyNeverUsed: "Never used",
  passkeyJustAdded: "Just added",
  renamePasskey: "Rename",
  renamePasskeyLabel: "Rename {name}",
  removePasskey: "Remove",
  removePasskeyLabel: "Remove {name}",
  renamePasskeyField: "Rename this passkey",
  passkeyNameHint: "Only you see this name.",
  passkeyNameCount: "{count} / {max}",
  savePasskeyName: "Save",
  savingPasskeyName: "Saving…",
  namePasskeyField: "Name your new passkey",
  passkeyCreateHint: "Next, your browser asks you to create the passkey.",
  createPasskey: "Continue",
  passkeyConfirmedWith: "Confirmed with {provider}",
  passkeyConfirmedWithPasskey: "Confirmed with a passkey",
  passkeyDefaultName: "Passkey on {system}",
  passkeyDefaultNameUnknown: "Passkey",
  passkeyAddedLine: "Passkey added. You can sign in with it now.",
  passkeyRenamedLine: "Passkey renamed.",
  passkeyRemovedLine: "Passkey removed.",
  passkeyOnlyWay: "You can't remove your only way to sign in. Add another passkey or connect an account first.",
  addPasskeyTitle: "Add a passkey",
  addPasskeyBodyChoices: "Confirm it's you first. Then your browser asks you to create the new passkey.",
  addPasskeyBodyProvider: "First you confirm it's you with {provider}. Then your browser asks you to create the passkey.",
  confirmIdentityNeeded: "Confirm it's you to continue.",
  confirmWith: "Confirm with",
  usePasskey: "Use a passkey",
  passkeyReverifyFailed: "Couldn't confirm it's you with a passkey. Try again.",
  passkeyReverifyTitle: "Confirm it's you",
  passkeyTryAgain: "Try again",
  removePasskeyTitle: "Remove “{name}”?",
  removePasskeyBody: "This passkey will stop working for sign-in. Your device may still list it until you delete it there.",
  passkeySummary: "{kind}, added {date}",
  removePasskeyConfirm: "Remove passkey",
  removingPasskey: "Removing…",
  removePasskeyReturned: "You confirmed with {provider}. Confirm once more to remove this passkey.",
  passkeyAddFailed: "Couldn't add the passkey. Try again.",
  passkeyAlreadyOnDevice: "This device already has a passkey for your account.",
  passkeyNameRefused: "Give the passkey a name of up to 64 characters, with no line breaks.",
  passkeyExistsRefused: "This passkey is already registered to an account.",
  passkeyLimitRefused: "You already have 20 passkeys. Remove one before adding another.",
  passkeyRenameFailed: "Couldn't rename the passkey. Try again.",
  passkeyRemoveFailed: "Couldn't remove the passkey. Try again.",
});

/** A key of the localization object. */
export type LocalizationKey = keyof typeof defaultLocalization;

/** Every key's text: the defaults with the app's overrides merged over them. */
export type ResolvedLocalization = Readonly<Record<LocalizationKey, string>>;

/**
 * The defaults with an override merged over them. A key the defaults do not have is ignored, and so is a value that is
 * not a string, so a partial or sloppy override can never remove or break a string.
 */
export function mergeLocalization(override: unknown): ResolvedLocalization {
  return mergeStrings(defaultLocalization, override);
}

/**
 * Any set of default strings with an override merged over it, by the rule of mergeLocalization: only the defaults' keys,
 * and only string values.
 */
export function mergeStrings<K extends string>(defaults: Readonly<Record<K, string>>, override: unknown): Readonly<Record<K, string>> {
  const merged: Record<string, string> = { ...defaults };
  if (override !== null && typeof override === "object") {
    for (const key of Object.keys(defaults)) {
      if (!Object.hasOwn(override, key)) continue;
      const value: unknown = (override as Record<string, unknown>)[key];
      if (typeof value === "string") merged[key] = value;
    }
  }
  return Object.freeze(merged) as Readonly<Record<K, string>>;
}

/**
 * A localization that replaces the provider's for the components below it: a component that takes its own
 * localization option (AdminPanel) puts the provider's with its own merged over it here, so the dialog it renders
 * follows it.
 */
export const LocalizationScopeContext = createContext<Localization | undefined>(undefined);
LocalizationScopeContext.displayName = "EvoLocalizationScope";

/** The overrides in force: the nearest scope's, otherwise the provider's. */
export function useLocalizationOverride(): Localization | undefined {
  const scoped = useContext(LocalizationScopeContext);
  const { localization } = useAuthContext();
  return scoped ?? localization;
}

/** The text to show: the provider's localization merged over the English defaults. */
export function useLocalization(): ResolvedLocalization {
  const localization = useLocalizationOverride();
  return useMemo(() => mergeLocalization(localization), [localization]);
}

/**
 * The localization key of one provider's sign-in button text: signInWith.{provider id}, such as signInWith.github. An
 * app sets it to change that provider's button alone; it is not one of the keys mergeLocalization keeps.
 */
export function signInWithKey(providerId: string): string {
  return `signInWith.${providerId}`;
}

/**
 * A provider's sign-in button text (ARC-0018): the app's string under signInWith.{id} when it set one, otherwise
 * signInWith with the provider's label, which core publishes, as {provider}. A key naming a provider the public config
 * does not list is never read, and a value that is not a string keeps the default.
 */
export function signInWithText(override: unknown, text: ResolvedLocalization, provider: { readonly id: string; readonly label: string }): string {
  if (override !== null && typeof override === "object") {
    const key = signInWithKey(provider.id);
    if (Object.hasOwn(override, key)) {
      const value: unknown = (override as Record<string, unknown>)[key];
      if (typeof value === "string") return value;
    }
  }
  return formatMessage(text.signInWith, { provider: provider.label });
}

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/**
 * Fills each {name} in text from values. A name with no value stays as written, and a value is inserted as it is, never
 * read again for placeholders of its own.
 */
export function formatMessage(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(values, name) ? (values[name] as string) : whole));
}

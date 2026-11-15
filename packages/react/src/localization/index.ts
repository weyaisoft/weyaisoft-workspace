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
  otherDevicesSignedOut: "Your other devices will be signed out.",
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
  signInFailed: "Sign-in did not finish. Try again.",
  // Signing in by email: the card's field, the code step, the link-only step and the link's page.
  emailOr: "or",
  emailLabel: "Email address",
  emailPlaceholder: "name@example.com",
  emailContinue: "Continue",
  emailSendingCode: "Sending code…",
  emailSendingLink: "Sending link…",
  emailInvalid: "Enter a full address, like name@example.com.",
  emailRateLimited: "Too many codes asked for. Try again later, or sign in another way.",
  emailSendFailed: "Couldn't send the email. Try again.",
  emailCheckTitle: "Check your email",
  emailCodeSent: "We sent a code to {address}. It works for 10 minutes.",
  emailNewCodeSent: "We sent a new code to {address}. It works for 10 minutes.",
  emailCodeSentDead: "We sent a code to {address}.",
  emailCodeLabel: "Code",
  emailSignIn: "Sign in",
  emailSigningIn: "Signing in…",
  emailCodeWrong: "That code isn't right. Check it and try again.",
  emailCodeVoid: "Too many wrong codes, so this code no longer works. Send a new one.",
  emailCodeExpired: "This code has expired. Send a new one.",
  emailCodeLinkHint: "The email also holds a link. Opening it in this browser signs you in too.",
  emailDifferentAddress: "Use a different address",
  emailResendCode: "Send a new code",
  emailCodeResent: "New code sent",
  emailLinkSent: "We sent a link to {address}. Open it to finish signing in.",
  emailNewLinkSent: "We sent a new link to {address}. Open it to finish signing in.",
  emailLinkWorksFor: "It works for 10 minutes.",
  emailLinkThisBrowser: "It only works in this browser, so open the email on this device.",
  emailResendLink: "Send a new link",
  emailLinkResent: "New link sent",
  emailLinkTitle: "Sign in to {site}",
  emailLinkBody: "Press the button to finish signing in with this email address.",
  emailLinkBodyNoAddress: "Press the button to finish signing in.",
  emailLinkFinish: "Finish signing in",
  emailLinkFine: "Didn't ask to sign in? Close this page; nothing has happened.",
  emailLinkOtherTitle: "Open the link where you asked",
  emailLinkOtherBody: "This link only works in the browser where the email address was entered. Open the email there, or type the code from the email on that sign-in page.",
  emailLinkOtherBodyNoCode: "This link only works in the browser where the email address was entered. Open the email there.",
  emailLinkOtherBack: "Sign in on this device instead",
  emailLinkDeadTitle: "This link no longer works",
  emailLinkDeadBody: "It has already been used, or it has expired.",
  emailLinkBack: "Back to sign in",
  // Email and password: SignIn's password step (PRD/mockups/REQ-0170.html, states A).
  passwordStepTitle: "Enter your password",
  passwordLabel: "Password",
  forgotPassword: "Forgot password?",
  showPassword: "Show password",
  hidePassword: "Hide password",
  passwordRefused: "That email address and password didn't work. Try again, or {reset}.",
  passwordRefusedReset: "reset your password",
  passwordRateLimited: "Too many sign-in attempts. Try again later, or sign in another way.",
  emailMeCode: "Email me a code",
  emailMeLink: "Email me a link",
  signUpPrompt: "New to {app}?",
  signUpPromptNoApp: "New here?",
  createAccountLink: "Create an account",
  // SignUp (states B).
  signUpTitle: "Create an account",
  signUpLede: "Sign up for {app} with your email address and a password.",
  signUpLedeNoApp: "Sign up with your email address and a password.",
  createAccount: "Create account",
  creatingAccount: "Creating account…",
  signInPrompt: "Already have an account?",
  signInLink: "Sign in",
  signUpCodeSent: "We sent a code to {address} to finish creating your account. It works for 10 minutes.",
  signUpCodeLinkHint: "The email also holds a link. Opening it in this browser finishes it too.",
  // A new password's rules, wherever one is chosen.
  passwordRuleLength: "At least {min} characters",
  passwordRuleCount: "{count} of {min}",
  passwordRuleBreach: "Checked for data breaches before it's saved",
  passwordRuleBreached: "Found in a known data breach",
  passwordTooShort: "Use at least {min} characters. This password has {count}.",
  passwordTooLong: "Use at most 128 characters. This password has {count}.",
  passwordBreached: "This password has appeared in a data breach on another site, so attackers may try it. Choose a different one.",
  // The reset (states C).
  resetTitle: "Reset your password",
  resetLede: "Enter the email address you sign in with. We'll email you a code to choose a new password.",
  resetSend: "Send code",
  resetBack: "Back to sign in",
  resetChooseTitle: "Choose a new password",
  resetCodeSent: "If {address} has an account with {app}, we sent a code to it. It works for 10 minutes.",
  resetCodeSentNoApp: "If {address} has an account here, we sent a code to it. It works for 10 minutes.",
  newPasswordLabel: "New password",
  savePassword: "Save password",
  savingPassword: "Saving…",
  resetDoneTitle: "Password saved",
  resetDoneBody: "You're signed in to {app} with your new password.",
  resetDoneBodyNoApp: "You're signed in with your new password.",
  resetDoneOthers: "Other devices that were signed in to your account have been signed out.",
  resetContinue: "Continue to {app}",
  resetContinueNoApp: "Continue",
  // UserProfile's Name, Email address and Password sections (PRD/mockups/REQ-0171.html).
  nameTitle: "Name",
  nameHint: "The name people see in {app}.",
  nameHintNoApp: "The name people see.",
  nameField: "Your name",
  nameChange: "Change",
  nameChangeLabel: "Change your name",
  nameSave: "Save",
  nameSaving: "Saving…",
  nameCount: "{count} / {max}",
  nameSaved: "Name saved.",
  nameEmpty: "Enter a name.",
  nameTooLong: "Use at most 128 characters.",
  nameCharacters: "Use a name without line breaks or other control characters.",
  nameFailed: "Couldn't save the name. Try again.",
  emailSectionTitle: "Email address",
  emailRowText: "Codes and password resets are sent here.",
  emailChangeAddress: "Change address",
  emailRemove: "Remove",
  emailRemoveLabel: "Remove {address}",
  emailNoneTitle: "No email address yet",
  emailNoneBody: "Add one to sign in with a code sent to it, and to set a password.",
  emailNoneBodyNoPassword: "Add one to sign in with a code sent to it.",
  emailAdd: "Add an address",
  emailNewField: "New email address",
  emailAddField: "Email address",
  emailSendCode: "Send code",
  emailChangeNote: "Once it's confirmed, the new address replaces {address}, and other devices signed in to your account are signed out.",
  emailAddNote: "We'll send a code to this address to confirm it's yours.",
  emailCodeFor: "Enter the code we sent to {address}",
  emailConfirm: "Confirm",
  emailConfirming: "Confirming…",
  emailChangeCodeHint: "The code works for 10 minutes. Until you confirm, {address} stays your address.",
  emailAddCodeHint: "The code works for 10 minutes.",
  emailTaken: "This address belongs to another account. Sign in to that account instead, or use a different address.",
  emailChanged: "Address changed. Other devices signed in to your account were signed out.",
  emailAdded: "Address added. You can sign in with it now.",
  emailRemoved: "Address removed. Other devices signed in to your account were signed out.",
  emailChangeFailed: "Couldn't change the address. Try again.",
  justChanged: "Just changed",
  emailRemoveTitle: "Remove {address}?",
  emailRemoveBody: "You won't be able to sign in with this address, with a code sent to it, or with your password.",
  emailRemoveBodyNoPassword: "You won't be able to sign in with this address or with a code sent to it.",
  emailAddedOn: "Added {date}",
  emailAddedOnWithPassword: "Added {date}, with a password",
  emailRemoveOthers: "Other devices signed in to your account will be signed out.",
  emailRemoveConfirm: "Remove address",
  emailRemoving: "Removing…",
  emailRemoveFailed: "Couldn't remove the address. Try again.",
  emailRemoveReturned: "You confirmed with {provider}. Confirm once more to remove this address.",
  passwordTitle: "Password",
  passwordRowText: "Sign in with {address} and your password.",
  passwordLastChanged: "Last changed {date}",
  passwordChange: "Change password",
  passwordNoneTitle: "No password yet",
  passwordNoneBody: "Set one to sign in with {address} and a password, without waiting for a code.",
  passwordSetAction: "Set a password",
  passwordNeedsEmail: "To set a password, add an email address first.",
  passwordOffBadge: "Turned off",
  passwordOffText: "Your password was turned off after too many failed attempts.",
  passwordSetNew: "Set a new password",
  passwordOthersNote: "Other devices signed in to your account will be signed out. This one stays signed in.",
  passwordChanged: "Password changed. Other devices signed in to your account were signed out.",
  passwordSaved: "Password set. Other devices signed in to your account were signed out.",
  passwordChangeFailed: "Couldn't save the password. Try again.",
  // The confirm-identity dialog: what the person has, in the ruled order (passkey, password, providers, email code).
  confirmedWithPassword: "Confirmed with your password",
  confirmedWithCode: "Confirmed with a code",
  changeEmailTitle: "Change your email address",
  addEmailTitle: "Add an email address",
  changePasswordTitle: "Change your password",
  setPasswordTitle: "Set a password",
  setNewPasswordTitle: "Set a new password",
  confirmFirstEmail: "Confirm it's you first. Then enter the new address.",
  confirmFirstPassword: "Confirm it's you first. Then choose the new password.",
  confirmAgainEmail: "Confirm it's you again to send the code. Each confirmation covers one change.",
  confirmAgainPassword: "Confirm it's you again to save the password. Each confirmation covers one change.",
  useYourPassword: "Use your password",
  otherWays: "Other ways to confirm",
  confirmPasswordBody: "Enter the password you sign in with as {address}.",
  confirmPasswordRefused: "That password didn't work. Try again, or confirm another way.",
  confirmCodeBody: "We sent a code to {address}. It works for 10 minutes.",
  confirmAction: "Confirm",
  confirmChecking: "Checking…",
  confirmRateLimited: "Too many attempts. Try again later, or confirm another way.",
  confirmFailed: "Couldn't confirm it's you. Try again.",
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
  // Organisations: the switcher.
  orgSwitcherLabel: "Switch organisation. Now: {name}",
  orgPersonal: "Personal",
  orgManage: "Manage {name}",
  orgManageGeneric: "Manage organisation",
  orgCreate: "Create organisation",
  orgNoneTitle: "No organisations yet",
  orgNoneBody: "Create one, or open an invitation link someone sent you.",
  orgListFailed: "Couldn't load your organisations.",
  orgSwitchFailed: "Couldn't switch organisation. Try again.",
  orgProfileTitle: "Organisation",
  // Organisations: creating one.
  orgCreateTitle: "Create organisation",
  orgCreateLede: "You'll be its first member, and can invite people once it's created.",
  orgNameField: "Name",
  orgNameRule: "Give it a name of up to 64 characters.",
  orgSlugField: "Slug",
  orgSlugHelp: "A short, unique name the app can use in web addresses.",
  orgSlugChangeHelp: "A short, unique name the app can use in web addresses. Changing it can break links that use the old one.",
  orgSlugCount: "{count} / {max}",
  orgSlugRule: "Use lower-case letters, digits and hyphens only, such as saltmarsh-press.",
  orgSlugTaken: "{slug} is already taken. Try another slug.",
  orgImageField: "Image address",
  orgOptional: "Optional",
  orgImageHelp: "The address of a picture, such as your logo. Without one, the initials are shown.",
  orgImageRule: "Use an https:// address.",
  orgImagePlaceholder: "https://",
  orgCreateSubmit: "Create organisation",
  orgCreating: "Creating…",
  orgCreated: "{name} created. You're its {role}.",
  orgCreateFailed: "Couldn't create the organisation. Try again.",
  // Organisations: the organisation's page.
  orgMembersTab: "Members",
  orgInvitationsTab: "Invitations",
  orgSettingsTab: "Settings",
  orgSlugLabel: "Slug",
  orgMemberCountOne: "{count} member",
  orgMemberCountMany: "{count} members",
  orgCreatedOn: "Created {date}",
  orgYou: "You",
  orgJoined: "Joined {date}",
  orgRoleOf: "Role of {name}: {role}",
  orgRoleMenu: "Role",
  orgRoleChanged: "{name}'s role is now {role}.",
  orgRemove: "Remove",
  orgRemoveLabel: "Remove {name}",
  orgReadOnly: "Your role doesn't let you change roles, remove members or invite people.",
  orgLeaveTitle: "Leave organisation",
  orgLeaveBody: "You'll lose access to {name} and need a new invitation to join again.",
  orgLeave: "Leave",
  orgLeaveConfirmTitle: "Leave {name}?",
  orgLeaveConfirmBody: "You lose access to it straight away, and need a new invitation to join again.",
  orgLeaveConfirm: "Leave organisation",
  orgLeaving: "Leaving…",
  orgLeft: "You left {name}.",
  orgRemoveConfirmTitle: "Remove {name}?",
  orgRemoveConfirmBody: "They lose access to {organization} and would need a new invitation to join again.",
  orgRemoveSummary: "{role}, joined {date}",
  orgRemoveConfirm: "Remove member",
  orgRemoving: "Removing…",
  orgRemoved: "{name} removed.",
  orgInvitationsIntro: "Each link works once and lets whoever opens it join with its role.",
  orgCreateInvitation: "Create invitation",
  orgJoinsAs: "Joins as",
  orgInvitedBy: "{name}, {date}",
  orgFormerMember: "A former member",
  orgExpires: "Expires",
  orgExpiresAt: "{date}",
  orgRevoke: "Revoke",
  orgRevokeLabel: "Revoke the {role} invitation made by {name}",
  orgInvitationsFoot: "A link is shown only when it's created. If one is lost, revoke it and create another.",
  orgInvitationsTruncated: "Showing the 100 oldest open invitations.",
  orgNoInvitationsTitle: "No pending invitations",
  orgNoInvitationsBody: "Create a link to invite someone. You choose their role; the link works once, and you send it yourself.",
  orgJustCreated: "Just created",
  orgInviteTitle: "Create invitation",
  orgInviteLede: "You get a link to send yourself. The first person to open it and sign in joins {name} with this role.",
  orgInviteRole: "Role",
  orgInviteExpiry: "Link expires after",
  orgExpiryOneDay: "1 day",
  orgExpiryDays: "{count} days",
  orgInviteExpiryHelp: "If no one uses it, the link stops working on {date}.",
  orgInviteLedeEmail: "You get a link to share. The first person to open it and sign in joins {name} with this role.",
  orgInviteTo: "Send the invitation to",
  orgInviteToOptional: "Optional",
  orgInviteToHelp: "We email the link to this address as well as showing it to you. Whoever opens the link can join, whatever address they sign in with.",
  orgInviteToInvalid: "Enter a full address, like name@example.com, or leave it empty.",
  orgLinkSentTitle: "Sent to {address}",
  orgLinkSentBody: "The email holds this link. It's also shown here once, so copy it now if you want to send it another way.",
  orgSentTo: "Sent to",
  orgInviteSubmit: "Create link",
  orgInviting: "Creating…",
  orgInviteFailed: "Couldn't create the invitation. Try again.",
  orgLinkTitle: "Invitation link",
  orgLinkWarnTitle: "Copy it now. It's shown only once.",
  orgLinkWarnBody: "After you close this, the link can't be shown again. Send it to the person yourself, by email or chat.",
  orgLinkField: "Link",
  orgCopyLink: "Copy link",
  orgCopied: "Copied",
  orgWorks: "Works",
  orgWorksOnce: "Once",
  orgDone: "Done",
  orgRevokeTitle: "Revoke this invitation?",
  orgRevokeBody: "Its link stops working. Anyone you sent it to will need a new one.",
  orgRevokeSummary: "Expires {date}",
  orgRevokeConfirm: "Revoke invitation",
  orgRevoking: "Revoking…",
  orgRevoked: "Invitation revoked.",
  orgSave: "Save changes",
  orgSaving: "Saving…",
  orgSaveNote: "Members see changes the next time their page loads.",
  orgSaved: "Changes saved.",
  orgSaveFailed: "Couldn't save the changes. Try again.",
  orgDeleteTitle: "Delete organisation",
  orgDeleteBody: "Delete {name} for everyone, with its memberships and pending invitations. This cannot be undone.",
  orgDelete: "Delete organisation",
  orgDeleteConfirmTitle: "Delete {name}?",
  orgDeleteConfirmBody: "It's deleted for every member, with its pending invitations. This cannot be undone.",
  orgDeleteReturned: "You confirmed with {provider}. Confirm once more to delete {name}.",
  orgDeleting: "Deleting…",
  orgDeleteFailed: "Couldn't delete the organisation. Try again.",
  orgDeleted: "{name} deleted.",
  orgUnavailableTitle: "This organisation isn't available",
  orgUnavailableBody: "You're not a member of it, or it no longer exists.",
  orgNoneActive: "Choose an organisation to see it here.",
  // Organisations: the plain refusals.
  orgRefusedForbidden: "Your permissions here changed. The page now shows what you can do.",
  orgRefusedRoleAboveOwn: "You can only give roles, and change members, whose permissions your own role also has.",
  orgRefusedUnknownRole: "That role no longer exists in this app. Choose another.",
  orgRefusedNotMember: "They're no longer a member.",
  orgRefusedLastManager: "This would leave nobody who can manage members. Give another member that role first.",
  orgRefusedCreationNotAllowed: "Only the app's admins can create organisations.",
  orgRefusedRateLimited: "Too many attempts. Wait a moment and try again.",
  // Organisations: accepting an invitation.
  inviteJoin: "Join {name}",
  inviteAs: "You're invited as",
  inviteSignInHint: "Sign in to accept. You come back here afterwards.",
  inviteSignedInAs: "Signed in as",
  inviteNotYou: "Not you? Sign out",
  inviteAccept: "Accept invitation",
  inviteAccepting: "Joining…",
  inviteFine: "This link works once. Accepting uses it up.",
  inviteInvalidTitle: "This invitation link doesn't work",
  inviteInvalidBody: "Ask the person who sent it for a new link.",
  inviteAlreadyTitle: "You're already a member",
  inviteAlreadyBody: "You're in {name} already, so there's nothing to accept.",
  inviteContinue: "Continue",
  inviteFailed: "Couldn't accept the invitation. Try again.",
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

// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0027 REQ-0067 ARC-0017 ARC-0018 IMP-0043 TST-0050
// TST-0050, localization: the English defaults, a partial override changing only its own key, the placeholder
// formatter, and a provider's sign-in button text keyed by provider id with core's label as its default. Strings reach
// the components through the provider's localization.

import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { SignInButton } from "../../src/controls/index.js";
import {
  defaultLocalization,
  formatMessage,
  mergeLocalization,
  signInWithKey,
  signInWithText,
  useLocalization,
} from "../../src/localization/index.js";
import type { Localization, PublicConfig } from "../../src/provider/index.js";
import { CONFIG, installEnvironment, makeContext, mountHook, mountWith, signedOutContext } from "./harness.js";

installEnvironment();

const asLocalization = (value: unknown): Localization => value as Localization;

describe("defaultLocalization", () => {
  it("is one frozen object of English text", () => {
    expect(Object.isFrozen(defaultLocalization)).toBe(true);
    expect(defaultLocalization).toEqual({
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
      emailLinkOtherBody: "This link only works in the browser where the email address was entered. Open the email there, or type the code from the email on the page where you entered it.",
      emailLinkOtherBodyNoCode: "This link only works in the browser where the email address was entered. Open the email there.",
      emailLinkOtherBack: "Sign in on this device instead",
      emailLinkDeadTitle: "This link no longer works",
      emailLinkDeadBody: "It has already been used, or it has expired.",
      emailLinkBack: "Back to sign in",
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
      orgRefusedForbidden: "Your permissions here changed. The page now shows what you can do.",
      orgRefusedRoleAboveOwn: "You can only give roles, and change members, whose permissions your own role also has.",
      orgRefusedUnknownRole: "That role no longer exists in this app. Choose another.",
      orgRefusedNotMember: "They're no longer a member.",
      orgRefusedLastManager: "This would leave nobody who can manage members. Give another member that role first.",
      orgRefusedCreationNotAllowed: "Only the app's admins can create organisations.",
      orgRefusedRateLimited: "Too many attempts. Wait a moment and try again.",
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
      signUpTitle: "Create an account",
      signUpLede: "Sign up for {app} with your email address and a password.",
      signUpLedeNoApp: "Sign up with your email address and a password.",
      createAccount: "Create account",
      creatingAccount: "Creating account…",
      signInPrompt: "Already have an account?",
      signInLink: "Sign in",
      signUpCodeSent: "We sent a code to {address} to finish creating your account. It works for 10 minutes.",
      signUpCodeLinkHint: "The email also holds a link. Opening it in this browser finishes it too.",
      passkeySignUpLede: "Sign up for {app} with your email address and a passkey.",
      passkeySignUpLedeNoApp: "Sign up with your email address and a passkey.",
      passkeySignUpLedeEither: "Sign up for {app} with your email address.",
      passkeySignUpLedeEitherNoApp: "Sign up with your email address.",
      continueWithPasskey: "Continue with a passkey",
      passkeySignUpHint: "A passkey lets you sign in with your fingerprint, face or screen lock. There's no password to remember.",
      usePasswordInstead: "Use a password instead",
      usePasskeyInstead: "Use a passkey instead",
      passkeySignUpCodeSent: "We sent a code to {address}. Enter it to continue creating your account. It works for 10 minutes.",
      passkeySignUpLinkHint: "The email also holds a link. Opening it in this browser works too.",
      passkeySignUpWait: "Too many requests. Wait {minutes} minutes, then try again.",
      passkeySignUpNameTitle: "Create your passkey",
      passkeySignUpNameBody: "Your address is confirmed. Name your passkey, then your browser asks you to create it.",
      passkeySignUpCreate: "Create passkey",
      passkeySignUpFailed: "Couldn't create your passkey. Try again.",
      passkeySignUpTaken: "This address already has an account.",
      passkeySignUpSignIn: "Sign in instead",
      passkeySignUpExpired: "This sign-up has expired.",
      passkeySignUpStartAgain: "Start again",
      passkeySignUpLandingTitle: "Finish creating your account",
      passkeySignUpLandingBody: "Continue to confirm {address} and create your passkey.",
      passkeySignUpLandingBodyNoAddress: "Continue to confirm your address and create your passkey.",
      passwordRuleLength: "At least {min} characters",
      passwordRuleCount: "{count} of {min}",
      passwordRuleBreach: "Checked for data breaches before it's saved",
      passwordRuleBreached: "Found in a known data breach",
      passwordTooShort: "Use at least {min} characters. This password has {count}.",
      passwordTooLong: "Use at most 128 characters. This password has {count}.",
      passwordBreached: "This password has appeared in a data breach on another site, so attackers may try it. Choose a different one.",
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
      emailOrUsernameLabel: "Email or username",
      usernameSignInRefused: "That username, email address or password isn't right.",
      resetLedeUsername: "Enter the email address for your account.",
      usernameDifferentEntry: "Use a different email or username",
      usernameTitle: "Username",
      usernameNoEmail: "Add an email address to choose a username.",
      usernameEmptyTitle: "No username yet",
      usernameEmptyBody: "Sign in with your username and password instead of your email address.",
      usernameAdd: "Add a username",
      usernameNoPassword: "Set a password to sign in with your username.",
      usernameField: "Username",
      usernameHint: "3 to 30 letters, numbers, dots, dashes or underscores. You can sign in with it instead of your email address.",
      usernameInvalid: "Use 3 to 30 letters, numbers, dots, dashes or underscores. Start and end with a letter or number.",
      usernameReserved: "That username isn't available. Choose another.",
      usernameTaken: "That username is taken. Choose another.",
      usernameFailed: "Couldn't save the username. Try again.",
      usernameRemoveTitle: "Remove your username?",
      usernameRemoveBody: "You'll sign in with your email address instead. Someone else can then take this username.",
      usernameRemoveReturned: "You confirmed with {provider}. Confirm once more to remove this username.",
      usernameOptionalLabel: "Username (optional)",
      usernameTakenTitle: "Choose another username",
      usernameTakenBody: "Your account is ready, but {username} was taken. Choose another, or skip and add one later from your account page.",
      usernameTakenBodyUnnamed: "The username you chose is already taken. Choose another, or skip. You can add one in your profile.",
      usernameSkip: "Skip",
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
      // Two-step sign-in (IMP-0115).
      backupCodeLabel: "Backup code",
      backupCodeNote: "Each backup code works once.",
      backupCodeNoteEmail: "Each backup code works once. Using one sends you an email.",
      backupCodePlaceholder: "xxxxx-xxxxx",
      backupCodeWrong: "That backup code isn't right, or it has been used. Check it and try again.",
      codesContinue: "Continue",
      codesCopied: "Copied",
      codesCopy: "Copy",
      codesDone: "Done",
      codesDownload: "Download as .txt",
      codesFileHeading: "{app} backup codes for {account}",
      codesFileNote: "Each code works once.",
      codesKeep: "Keep them somewhere other than your phone, such as your password manager or a printed copy.",
      codesLede: "If you lose your authenticator app, each code signs you in once. They won't be shown again.",
      codesListLabel: "Backup codes",
      codesNewTitle: "Your new backup codes",
      codesOldStop: "Your old backup codes no longer work.",
      codesOn: "Two-step sign-in is on.",
      codesOnChip: "Two-step sign-in is on",
      codesProfileKeep: "If you lose your authenticator app, each code signs you in once. They won't be shown again, so keep them somewhere other than your phone.",
      codesTitle: "Save your backup codes",
      reverifyBody: "{app} needs a recent confirmation that it's you before this.",
      reverifyTitle: "Confirm it's you to continue",
      secondStepAfterReset: "Password saved. One more step to sign in.",
      secondStepBack: "Back to sign in",
      secondStepBackupLede: "Enter one of the backup codes you saved when you set up two-step sign-in.",
      secondStepCodeLabel: "Code",
      secondStepCodeLede: "Enter the 6-digit code from your authenticator app.",
      secondStepEndedTitle: "This sign-in has ended",
      secondStepExpired: "The 10 minutes for the second step ran out.",
      secondStepLost: "Lost your authenticator and backup codes? Contact whoever runs {app} to remove two-step sign-in from your account.",
      secondStepPasskeyLost: "Can't use your passkey? Contact whoever runs {app}.",
      secondStepPasskeyOnly: "{app} asks everyone for a second step. Use your passkey to finish signing in.",
      secondStepPasskeyWait: "Your browser is asking for your passkey. Finish there, or cancel it to use a code instead.",
      secondStepSigningInAs: "Signing in as",
      secondStepStartAgain: "Start again",
      secondStepTitle: "Two-step sign-in",
      secondStepTooMany: "A wrong code was entered five times, so the second step ended.",
      secondStepWait: "Too many tries. Wait {minutes} minutes, then try again.",
      secondStepWaitOne: "Too many tries. Wait 1 minute, then try again.",
      setupAnyApp: "Any authenticator app that shows 6-digit codes works.",
      setupCantScan: "Can't scan?",
      setupCopyKey: "Copy the key",
      setupEnterCode: "Enter the 6-digit code it shows",
      setupFailed: "Couldn't set up two-step sign-in. Try again.",
      setupKeyCopied: "Key copied",
      setupKeyLabel: "Key: {key}",
      setupQrLabel: "QR code for your authenticator app",
      setupReplace: "Replace authenticator",
      setupReplaceNote: "Your current authenticator keeps working until you confirm the new one. Your backup codes stay as they are.",
      setupReplaceTitle: "Replace your authenticator app",
      setupReplacing: "Replacing…",
      setupRequiredLede: "{app} asks everyone to turn on two-step sign-in. Set it up to finish signing in.",
      setupScan: "Scan the code with your authenticator app",
      setupShowsAs: "Shows in your app as {app} ({account})",
      setupTimedOut: "This set-up ran out of time. Start it again.",
      setupTitle: "Set up two-step sign-in",
      setupTurnOn: "Turn on",
      setupTurnOnSignIn: "Turn on two-step sign-in",
      setupTurningOn: "Turning on…",
      setupTypeKey: "Type this key into your app instead. If it asks, choose a time-based code.",
      setupWrongCode: "That code isn't right. Check the app shows {app}, then try the newest code.",
      twoStepAuthenticator: "Authenticator app",
      twoStepBackupCodes: "Backup codes",
      twoStepChangeFailed: "Couldn't change two-step sign-in. Try again.",
      twoStepCodesLeft: "{count} backup codes left",
      twoStepCodesLeftOne: "1 backup code left",
      twoStepCodesLow: "Only {count} backup codes left. Make new ones so you can still sign in if you lose your authenticator app.",
      twoStepCodesLowOne: "Only 1 backup code left. Make new ones so you can still sign in if you lose your authenticator app.",
      twoStepCodesNone: "No backup codes left",
      twoStepCodesNoneLine: "No backup codes left. If you lose your authenticator app, only whoever runs {app} can let you back in.",
      twoStepConfirmedWithAuthenticator: "Confirmed with your authenticator app",
      twoStepConfirmedWithBackupCode: "Confirmed with a backup code",
      twoStepJustReplaced: "Just replaced",
      twoStepNewCodes: "New backup codes",
      twoStepNewCodesConfirm: "Confirm it's you first. Then we make 10 new codes, and your old ones stop working.",
      twoStepNewCodesTitle: "Make new backup codes",
      twoStepOffBody: "After your password or a linked account, also ask for a code from an authenticator app on your phone.",
      twoStepOffDialogBody: "Signing in will stop asking for a code from your authenticator app, and your backup codes will stop working.",
      twoStepOffDialogTitle: "Turn off two-step sign-in?",
      twoStepOffRequiredPasskey: "You'll be asked for your passkey after your password.",
      twoStepOffRequiredSetUp: "{app} asks everyone to use two-step sign-in, so you'll set it up again the next time you sign in.",
      twoStepOffSummary: "On since {date}, {codes}",
      twoStepOffTitle: "Two-step sign-in is off",
      twoStepOn: "On",
      twoStepOnSince: "On since {date}",
      twoStepReplaceConfirm: "Confirm it's you first. Then you scan a new code with your authenticator app.",
      twoStepReplaced: "Authenticator replaced.",
      twoStepRequired: "{app} asks everyone to use two-step sign-in.",
      twoStepSetUp: "Set up",
      twoStepSetUpAuthenticator: "Set up an authenticator app",
      twoStepSetUpConfirm: "Confirm it's you first. Then you scan a code with your authenticator app.",
      twoStepTitle: "Two-step sign-in",
      twoStepTurnOff: "Turn off",
      twoStepTurnOffFailed: "Couldn't turn off two-step sign-in. Try again.",
      twoStepTurnedOff: "Two-step sign-in turned off. Your other devices were signed out.",
      twoStepTurningOff: "Turning off…",
      useAuthenticator: "Use your authenticator",
      useAuthenticatorApp: "Use your authenticator app",
      useBackupCode: "Use a backup code",
    });
  });
});

describe("useLocalization", () => {
  it("with no override returns the defaults", async () => {
    const tab = await mountHook(makeContext().value, useLocalization);
    expect(tab.last()).toEqual(defaultLocalization);
  });

  it("a partial override changes only its own key", async () => {
    const tab = await mountHook(makeContext({ localization: { signOut: "Abmelden" } }).value, useLocalization);
    expect(tab.last()).toEqual({ ...defaultLocalization, signOut: "Abmelden" });
    expect(tab.last().signInWith).toBe(defaultLocalization.signInWith);
  });

  it("an override does not replace the whole object", async () => {
    const tab = await mountHook(makeContext({ localization: { signInWith: "Anmelden mit {provider}" } }).value, useLocalization);
    expect(Object.keys(tab.last()).sort()).toEqual(Object.keys(defaultLocalization).sort());
    expect(tab.last().signOut).toBe("Sign out");
  });

  it("an unknown key is ignored", async () => {
    const tab = await mountHook(makeContext({ localization: { notAKey: "x", signOut: "Out" } }).value, useLocalization);
    expect(tab.last()).toEqual({ ...defaultLocalization, signOut: "Out" });
    expect("notAKey" in tab.last()).toBe(false);
  });

  it("a value that is not a string keeps the default", async () => {
    const override = asLocalization({ signOut: 5, signInWith: null });
    const tab = await mountHook(makeContext({ localization: override }).value, useLocalization);
    expect(tab.last()).toEqual(defaultLocalization);
  });

  it("follows a changed override", async () => {
    const tab = await mountHook(makeContext().value, useLocalization);
    await tab.setContext(makeContext({ localization: { signOut: "Salir" } }).value);
    expect(tab.last().signOut).toBe("Salir");
  });

  it("returns the same object while the override is the same", async () => {
    const override = { signOut: "Salir" };
    const context = makeContext({ localization: override }).value;
    const tab = await mountHook(context, useLocalization);
    await tab.setContext({ ...context });
    expect(tab.results[tab.results.length - 1]).toBe(tab.results[0]);
  });
});

describe("mergeLocalization", () => {
  it.each([undefined, null, "text", 5, ["signOut"]])("treats %j as no override", (override) => {
    expect(mergeLocalization(override)).toEqual(defaultLocalization);
  });

  it("returns a frozen object and never changes the defaults", () => {
    const merged = mergeLocalization({ signOut: "Out" });
    expect(Object.isFrozen(merged)).toBe(true);
    expect(defaultLocalization.signOut).toBe("Sign out");
  });

  it("reads own keys only", () => {
    const inherited = Object.create({ signOut: "inherited" }) as object;
    expect(mergeLocalization(inherited).signOut).toBe("Sign out");
    expect(mergeLocalization(JSON.parse('{"__proto__":{"signOut":"x"}}')).signOut).toBe("Sign out");
    expect(({} as { signOut?: string }).signOut).toBeUndefined();
  });
});

describe("formatMessage", () => {
  it("fills each {name} from the values", () => {
    expect(formatMessage("Sign in with {provider}", { provider: "GitHub" })).toBe("Sign in with GitHub");
    expect(formatMessage("{a} and {b} and {a}", { a: "1", b: "2" })).toBe("1 and 2 and 1");
  });

  it("leaves a name with no value as written", () => {
    expect(formatMessage("Hello {name}", {})).toBe("Hello {name}");
    expect(formatMessage("Hello {constructor}", {})).toBe("Hello {constructor}");
  });

  it("inserts a value as it is: no placeholder in it is read again, and $ patterns are plain text", () => {
    expect(formatMessage("{a}", { a: "{b}", b: "no" })).toBe("{b}");
    expect(formatMessage("[{a}]", { a: "$& $1 $$" })).toBe("[$& $1 $$]");
  });

  it("returns text with no placeholder unchanged", () => {
    expect(formatMessage("Sign out", { provider: "x" })).toBe("Sign out");
    expect(formatMessage("{ spaced } {1} {}", { spaced: "x" })).toBe("{ spaced } {1} {}");
  });
});

describe("a provider's sign-in button text", () => {
  // Labels that differ from the ids, so a test can tell which one the text came from.
  const TWO: PublicConfig = { ...CONFIG, providers: [{ id: "github", label: "GitHub Enterprise" }, { id: "gitlab", label: "GitLab" }] };

  async function buttonTexts(localization?: Localization): Promise<string[]> {
    const tab = await mountWith(signedOutContext({ publicConfig: TWO, localization }).value, () =>
      createElement(
        "div",
        null,
        TWO.providers.map((provider) => createElement(SignInButton, { key: provider.id, provider: provider.id })),
      ),
    );
    return [...tab.container.querySelectorAll("button")].map((button) => button.textContent ?? "");
  }

  it("is keyed signInWith.{provider id}", () => {
    expect(signInWithKey("github")).toBe("signInWith.github");
    expect(signInWithKey("my-idp")).toBe("signInWith.my-idp");
  });

  it("defaults to signInWith with the label core publishes for that provider", async () => {
    expect(await buttonTexts()).toEqual(["Sign in with GitHub Enterprise", "Sign in with GitLab"]);
  });

  it("an override for one provider id changes that button alone", async () => {
    expect(await buttonTexts({ "signInWith.gitlab": "Continue with GitLab SSO" })).toEqual(["Sign in with GitHub Enterprise", "Continue with GitLab SSO"]);
  });

  it("a partial localization leaves the buttons it does not name on their defaults", async () => {
    expect(await buttonTexts({ signOut: "Abmelden" })).toEqual(["Sign in with GitHub Enterprise", "Sign in with GitLab"]);
    // A changed template still fills each provider's own label; a per-provider string wins over it for its id.
    expect(await buttonTexts({ signInWith: "Anmelden mit {provider}", "signInWith.github": "Firmen-Login" })).toEqual(["Firmen-Login", "Anmelden mit GitLab"]);
  });

  it("an override for an id the public config does not list is ignored", async () => {
    const localization = { "signInWith.bitbucket": "Sign in with Bitbucket" };
    expect(await buttonTexts(localization)).toEqual(["Sign in with GitHub Enterprise", "Sign in with GitLab"]);
    const tab = await mountHook(makeContext({ localization }).value, useLocalization);
    expect(tab.last()).toEqual(defaultLocalization);
  });

  it("a value that is not a string, or one inherited rather than own, keeps the default", () => {
    const text = mergeLocalization(undefined);
    const provider = { id: "github", label: "GitHub" };
    expect(signInWithText(asLocalization({ "signInWith.github": 5 }), text, provider)).toBe("Sign in with GitHub");
    expect(signInWithText(asLocalization({ "signInWith.github": null }), text, provider)).toBe("Sign in with GitHub");
    expect(signInWithText(Object.create({ "signInWith.github": "inherited" }) as object, text, provider)).toBe("Sign in with GitHub");
    expect(signInWithText(undefined, text, provider)).toBe("Sign in with GitHub");
    expect(signInWithText({ "signInWith.github": "" }, text, provider)).toBe("");
  });
});

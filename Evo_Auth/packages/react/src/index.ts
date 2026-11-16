// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0034 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 REQ-0004 REQ-0005 REQ-0006 REQ-0048 REQ-0063 REQ-0073 ARC-0002 ARC-0028 IMP-0005
// The entry point of @evo-auth/react.

export { AuthProvider } from "./provider/index.js";
export type {
  Appearance,
  AuthProviderProps,
  AuthUser,
  GetTokenOptions,
  HandshakeInitialState,
  InitialState,
  Localization,
  PublicConfig,
  PublicProvider,
  PublicProviderIcon,
  SignedInInitialState,
  SignedOutInitialState,
} from "./provider/index.js";

export { AuthLoading, RedirectToSignIn, SignedIn, SignedOut, SignInButton, SignOutButton } from "./controls/index.js";
export type { GateProps, SignInButtonProps, SignOutButtonProps } from "./controls/index.js";
export {
  RevokeError,
  isUnauthenticated,
  useAuth,
  useAuthTransitions,
  useForceRefresh,
  useOrganization,
  useOrganizationList,
  usePasskeys,
  useReverification,
  useSessions,
  useUser,
} from "./hooks/index.js";
export type {
  UseOrganizationListResult,
  UseOrganizationResult,
  PasskeyActionResult,
  SessionEntry,
  UseAuthResult,
  UsePasskeysResult,
  UserAccount,
  UserPasskey,
  UserResource,
  UseReverificationOptions,
  UseSessionsResult,
  UseUserResult,
} from "./hooks/index.js";
export { defaultLocalization } from "./localization/index.js";
export type { LocalizationKey, ResolvedLocalization } from "./localization/index.js";
export { AcceptInvitation, CreateOrganization, OrganizationProfile, OrganizationSwitcher, Protect, SignIn, SignUp, UserButton, UserProfile } from "./components/index.js";
export type {
  AcceptInvitationProps,
  CreatedOrganizationSummary,
  CreateOrganizationProps,
  OrganizationProfileProps,
  OrganizationSwitcherProps,
  ProtectProps,
  SignInProps,
  SignUpProps,
  UserButtonProps,
  UserProfileProps,
} from "./components/index.js";
export type { AppearancePart } from "./appearance/index.js";

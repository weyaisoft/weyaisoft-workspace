"use client";
// SPDX-License-Identifier: MIT
// The entry point @evo-auth/nextjs/client (ARC-0147, ARC-0151): a client module, so a server component can render the
// provider and the components directly. Named re-exports only, never export *: export * in a "use client" module of an
// installed package fails under webpack (review 19 section 12 point 9). It holds @evo-auth/react's components, hooks and
// types; that package's two other values, defaultLocalization and RevokeError, are imported from @evo-auth/react itself.
// Its own two are AuthRefresh and useFreshSession.

export {
  AcceptInvitation,
  AuthLoading,
  AuthProvider,
  CreateOrganization,
  OrganizationProfile,
  OrganizationSwitcher,
  Protect,
  RedirectToSignIn,
  SignIn,
  SignInButton,
  SignOutButton,
  SignUp,
  SignedIn,
  SignedOut,
  UserButton,
  UserProfile,
  useAuth,
  useOrganization,
  useOrganizationList,
  usePasskeys,
  useReverification,
  useSessions,
  useUser,
} from "@evo-auth/react";
export type {
  AcceptInvitationProps,
  Appearance,
  AppearancePart,
  AuthProviderProps,
  AuthUser,
  CreateOrganizationProps,
  CreatedOrganizationSummary,
  GateProps,
  GetTokenOptions,
  HandshakeInitialState,
  InitialState,
  Localization,
  LocalizationKey,
  OrganizationProfileProps,
  OrganizationSwitcherProps,
  PasskeyActionResult,
  ProtectProps,
  PublicConfig,
  PublicProvider,
  PublicProviderIcon,
  ResolvedLocalization,
  SessionEntry,
  SignInButtonProps,
  SignInProps,
  SignOutButtonProps,
  SignUpProps,
  SignedInInitialState,
  SignedOutInitialState,
  UseAuthResult,
  UseOrganizationListResult,
  UseOrganizationResult,
  UsePasskeysResult,
  UseReverificationOptions,
  UseSessionsResult,
  UseUserResult,
  UserAccount,
  UserButtonProps,
  UserPasskey,
  UserProfileProps,
  UserResource,
} from "@evo-auth/react";

export { AuthRefresh } from "./client/auth-refresh.js";
export type { AuthRefreshProps } from "./client/auth-refresh.js";
export { useFreshSession } from "./client/use-fresh-session.js";

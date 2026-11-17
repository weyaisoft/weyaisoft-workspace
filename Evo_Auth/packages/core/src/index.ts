// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0005 REQ-0006 REQ-0015 REQ-0017 REQ-0018 REQ-0033 REQ-0044 REQ-0048 REQ-0057 REQ-0063 REQ-0073 REQ-0081 REQ-0090 ARC-0002 ARC-0010 ARC-0026 ARC-0028 IMP-0005 IMP-0013
// The entry point @evo-auth/core (ARC-0002): the factories an app calls, the types it needs to call them, the two
// public-key functions (publicSetOf reads only the public set), the error table and class, the listUsers page
// bound, publicConfig(), which gives the browser its six config fields, github(), which takes no options, oauth2() and
// oidc(), which make a provider from configuration, evoHub(), the preset for the shared sign-in server (ARC-0054),
// google(), the preset for Google (ARC-0072), the six OpenID Connect presets microsoft(), apple(), gitlab(), slack(),
// twitch() and linkedin() (ARC-0107), and
// the public Provider type with the input and result types it names,
// so an app can write a provider of its own (ARC-0040), and verifyWebhook with WebhookError, which a receiver of
// signed webhooks checks a delivery with (ARC-0064), and validateRedirect, the redirect rule, which a framework helper
// checks a way back with before it puts one in a redirect= parameter (ARC-0150).
// No route function, no secret helper, no client-address recipe, nothing host-specific and nothing from the
// rate limiter is exported here; route code inside core imports those by path.

export { type Auth, type AuthExtras, createAuth } from "./create-auth.js";
export type { AuthHandler, AuthHandlerContext } from "./handler/index.js";
export type { ConnectionAddress } from "./address/index.js";

export { github } from "./providers/github.js";
export { apple } from "./providers/apple.js";
export { gitlab } from "./providers/gitlab.js";
export { google } from "./providers/google.js";
export { linkedin } from "./providers/linkedin.js";
export { microsoft } from "./providers/microsoft.js";
export { slack } from "./providers/slack.js";
export { twitch } from "./providers/twitch.js";
export { oauth2 } from "./providers/oauth2.js";
export { evoHub, oidc } from "./providers/oidc.js";
export { discord } from "./providers/discord.js";
export { facebook } from "./providers/facebook.js";
export { spotify } from "./providers/spotify.js";
export { x } from "./providers/x.js";
export type {
  AuthorizationUrlInput,
  ExchangeCodeInput,
  ExchangeCodeResult,
  FetchProfileContext,
  FetchProfileResult,
  Provider,
  ProviderFailure,
  ProviderIcon,
  ProviderProfile,
  ProviderTokens,
} from "./providers/index.js";

export { EMAIL_MESSAGE_TYPES, devConsoleSender, normalizeEmail } from "./email/index.js";
// The reserved-name check of the username rule (ARC-0134), for evo-auth-server check's warning and an app's own screens.
export { isReservedUsername } from "./usernames/rule.js";
export type { EmailJob, EmailJobContext, EmailMessage, EmailMessageType, EmailSender, EmailTemplate, EmailTemplateContext, EmailTemplates } from "./email/index.js";

export { publicConfig } from "./public-config/index.js";
export type { PublicConfig } from "./public-config/index.js";

export { fromEnv } from "./secrets/index.js";
// The reseal after EVO_AUTH_SECOND_FACTOR_KEY is replaced (REQ-0212, ARC-0145): the server's command and the Convex action run it.
export { resealSecondFactors } from "./second-factor/reseal.js";
export type {
  AuthSecrets,
  ProviderCredentials,
  ProxySecrets,
  RenderSecrets,
  SecretsEnv,
  SecretsError,
  SecretsIssue,
} from "./secrets/index.js";

export { isValidatedConfig, validateConfig } from "./config/index.js";
export type { AuthConfig, AuthConfigInput, ConfigError, ConfigIssue, ConfigProvider, EmailSenderSetting, RateLimitInput } from "./config/index.js";

export { createAccessTokenVerifier } from "./tokens/index.js";
export type {
  AccessTokenClaims,
  AccessTokenFailure,
  AccessTokenVerifier,
  AccessTokenVerifierOptions,
  VerifyAccessTokenResult,
} from "./tokens/index.js";
export { jwksDataUri, publicSetOf } from "./keys/index.js";
export type { PublicKeyRecord, PublicKeySet } from "./keys/index.js";

export { PAGE_HEADERS, createGetAuth, hasPermission } from "./server/index.js";
export type { AuthOrganization, AuthState, AuthUser, GetAuth, GetAuthExtras, HandshakeState, PageHeaders, SignedInState, SignedOutState } from "./server/index.js";
export { createNonce, pagePolicy } from "./server/page-policy.js";
export type { PagePolicyOptions } from "./server/page-policy.js";
export { UNAUTHENTICATED, signInLocation } from "./server/sign-in-location.js";
export type { Unauthenticated } from "./server/sign-in-location.js";
export { requireRecentVerification } from "./server/recent-verification.js";
export type { RecentVerificationOptions, RecentVerificationResult, VerificationHolder } from "./server/recent-verification.js";

export { validateRedirect } from "./redirect/index.js";
export type { RedirectOptions, RedirectResult } from "./redirect/index.js";

export { createAuthProxy } from "./proxy/index.js";
export type { AuthProxy, AuthProxyExtras, AuthProxyOptions, ClientAddress } from "./proxy/index.js";

export { LIST_USERS_PAGE_LIMIT, createAuthApi } from "./api/index.js";
export type {
  AuthApi,
  AuthApiInvitation,
  AuthApiMembership,
  AuthApiOrganization,
  AuthApiStorage,
  AuthApiUser,
  AuthUserPage,
  ListUsersOptions,
  PublicUser,
} from "./api/index.js";

export type { Logger, LogSink } from "./log/index.js";
export { AuthError, ERROR_CODES } from "./errors/index.js";
export type { ErrorCode } from "./errors/index.js";

export { WebhookError, verifyWebhook } from "./webhooks/index.js";
export type { OrganizationChangeEvent, SignedDeliveryInput, UserChangeEvent, WebhookEvent, WebhookMembership, WebhookOrganization } from "./webhooks/index.js";

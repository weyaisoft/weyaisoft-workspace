// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0005 REQ-0006 REQ-0011 REQ-0026 REQ-0045 REQ-0048 REQ-0051 REQ-0063 REQ-0072 REQ-0073 ARC-0002 ARC-0012 ARC-0015 ARC-0028 IMP-0005 IMP-0040
// The entry point @evo-auth/convex (ARC-0015): what an app's Convex code calls. registerRoutes mounts the auth
// endpoints in convex/http.ts, authConfigProvider gives the entry for convex/auth.config.ts, getEvoIdentity reads the
// signed-in user in an app function with hasPermission and requireMembership for its organisation, createAuthApi gives the server API, createEmailJob and
// createSecondFactorReseal make the app's email job and second-factor reseal actions, convexClientAddress states the
// development-mode address, and evoUserValidator, evoSessionIdValidator and evoOrganizationValidator validate the arguments of the app's hook
// mutations. The convex storage adapter is not exported from here or from any other entry (ARC-0015 condition 2).

export { createEmailJob, createSecondFactorReseal, registerRoutes, type EmailJobOptions, type RegisterRoutesOptions } from "./http-actions.js";
export { evoEmailMessageValidator, evoOrganizationValidator, evoSessionIdValidator, evoUserValidator } from "./hook-validators.js";
export { authConfigProvider, type CustomJwtProvider } from "./auth-config.js";
export {
  getEvoIdentity,
  hasPermission,
  requireMembership,
  requireRecentVerification,
  type EvoIdentity,
  type EvoMembership,
  type IdentityCtx,
  type MembershipCtx,
} from "./identity.js";
export { createAuthApi, type AuthApiCtx, type CreateAuthApiOptions } from "./server-api.js";
export { convexClientAddress } from "./address.js";
export type { EvoAuthComponent, EvoAuthOptions, HookReferences } from "./component.js";
